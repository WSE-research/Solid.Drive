/**
 * One shared catalog per agent (#273), below the UI: the real sharing
 * hook, catalog writer, catalog parser, and ACL writer against an
 * in-memory pod.
 *
 * Two agents described in the same profile document, `card#me` and
 * `card#bot`, used to get one shared catalog, named after the document.
 * These tests hold that each agent now gets a catalog of its own, that the
 * first write of that catalog carries over from an old one exactly the
 * files the agent can read, and that the old catalog is left in place.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { Parser } from "n3";
import { buildAclTurtle } from "@/infrastructure/wac/aclManager";
import type { SharedEntry } from "@/types";

const ACL = "http://www.w3.org/ns/auth/acl#";
const DCAT = "http://www.w3.org/ns/dcat#";
const SD = "https://purl.org/solid-drive/catalog#";
const ROOT = "https://owner.example/";
const OWNER = `${ROOT}profile/card#me`;
const APP = `${ROOT}my-solid-app/`;
const CATALOG = `${ROOT}catalog.ttl`;

const ME = "https://pod.example/profile/card#me";
const BOT = "https://pod.example/profile/card#bot";
const SHARED_ME = `${APP}.shared-https_3a_2f_2fpod.example_2fprofile_2fcard_23me.ttl`;
const SHARED_BOT = `${APP}.shared-https_3a_2f_2fpod.example_2fprofile_2fcard_23bot.ttl`;
// The name up to #273: the WebID without its fragment, the same for both agents.
const SHARED_OLD = `${APP}.shared-${encodeURIComponent("https://pod.example/profile/card")}.ttl`;

const REPORT = `${APP}report.pdf/`;
const PHOTO = `${APP}photo.jpg/`;
const NOTES = `${APP}notes.txt/`;
const FILES: Record<string, { name: string; title: string; mediaType: string }> = {
  [REPORT]: { name: "report.pdf", title: "Report", mediaType: "application/pdf" },
  [PHOTO]: { name: "photo.jpg", title: "Photo", mediaType: "image/jpeg" },
  [NOTES]: { name: "notes.txt", title: "Notes", mediaType: "text/plain" },
};

/** The catalog row of a file, as an upload writes it. */
function rowTurtle(container: string): string {
  const { name, title, mediaType } = FILES[container];
  return `
<${container}index.ttl> a dcat:Dataset, sd:File ; dcterms:conformsTo <http://schema.org/DigitalDocument> ;
  dcterms:title "${title}" ; sd:hasParent <${APP}> ; dcterms:publisher <${OWNER}> ;
  dcat:distribution <${container}index.ttl#dist> .
<${container}index.ttl#dist> a dcat:Distribution ; dcat:accessURL <${container}${name}> ;
  dcat:mediaType "${mediaType}" ; dcat:byteSize 10 .`;
}

/** A catalog of an earlier version with the rows of `containers`. */
function catalogTurtle(uri: string, containers: string[]): string {
  return `
@prefix dcat: <${DCAT}> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <${SD}> .
<${uri}> a dcat:Catalog ${containers.map((container) => `; dcat:dataset <${container}index.ttl>`).join(" ")} .
${containers.map(rowTurtle).join("\n")}`;
}

function sharedEntryOf(container: string): SharedEntry {
  const { name, title, mediaType } = FILES[container];
  return {
    metadataUri: `${container}index.ttl`,
    binaryUri: `${container}${name}`,
    classUri: "http://schema.org/DigitalDocument",
    mediaType,
    byteSize: 10,
    title,
    description: "",
    modified: "2026-12-01T00:00:00Z",
  };
}

/** One request the pod received that changes something. */
type Write = { method: string; url: string };

/**
 * An in-memory pod. Like any server it never sees the fragment of a URL,
 * and it gives every document an entity tag, so a write can be conditional.
 */
function makePod() {
  const documents = new Map<string, string>([
    [`${ROOT}profile/card`, `<#me> a <http://xmlns.com/foaf/0.1/Person> .`],
    [CATALOG, catalogTurtle(CATALOG, [REPORT, PHOTO, NOTES])],
    ...Object.entries(FILES).map(([container, { name }]): [string, string] => [
      container,
      `<> <http://www.w3.org/ns/ldp#contains> <index.ttl>, <${name}> .`,
    ]),
  ]);
  const writes: Write[] = [];
  const failing = new Set<string>();
  let version = 0;
  const etags = new Map<string, string>();
  const etagOf = (url: string) => {
    if (!etags.has(url)) etags.set(url, `"v${(version += 1)}"`);
    return etags.get(url)!;
  };

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(String(input));
    parsed.hash = "";
    const url = parsed.href;
    const method = (init?.method ?? "GET").toUpperCase();
    if (failing.has(url)) return new Response(null, { status: 500 });

    const exists = documents.has(url) || (url.endsWith("/") && url.startsWith(ROOT));
    if (method === "HEAD") {
      return exists
        ? new Response(null, { status: 200, headers: { Link: `<${url}.acl>; rel="acl"` } })
        : new Response(null, { status: 404 });
    }
    if (method === "GET") {
      return documents.has(url)
        ? new Response(documents.get(url), { status: 200, headers: { "Content-Type": "text/turtle", ETag: etagOf(url) } })
        : new Response(null, { status: 404 });
    }
    writes.push({ method, url });
    if (method === "PUT") {
      const headers = new Headers(init?.headers);
      if (headers.get("If-None-Match") === "*" && documents.has(url)) return new Response(null, { status: 412 });
      const ifMatch = headers.get("If-Match");
      if (ifMatch && (!documents.has(url) || ifMatch !== etagOf(url))) return new Response(null, { status: 412 });
      documents.set(url, String(init?.body));
      etags.delete(url);
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") {
      documents.delete(url);
      etags.delete(url);
    }
    return new Response(null, { status: 205 });
  });

  return { fetch, documents, writes, failing };
}

let pod: ReturnType<typeof makePod>;

vi.mock("@ldo/solid-react", () => ({
  useSolidAuth: () => ({ fetch: pod.fetch }),
}));

import { useAclManager } from "@/features/sharing/hooks/useAclManager";
import { carryOverOldSharedCatalogs } from "@/features/sharing/services/sharedCatalogWriter";

/** The files a shared catalog lists, by container. */
function filesListedIn(catalogUri: string): string[] {
  const quads = new Parser({ baseIRI: catalogUri }).parse(pod.documents.get(catalogUri) ?? "");
  return quads
    .filter((quad) => quad.subject.value === catalogUri && quad.predicate.value === `${DCAT}dataset`)
    .map((quad) => quad.object.value.replace(/index\.ttl$/, ""))
    .sort();
}

/** The agents an ACL document grants read access, besides the owner. */
function readersIn(aclUri: string): string[] {
  const quads = new Parser({ baseIRI: aclUri }).parse(pod.documents.get(aclUri) ?? "");
  const readers = new Set<string>();
  for (const subject of new Set(quads.map((quad) => quad.subject.value))) {
    const own = quads.filter((quad) => quad.subject.value === subject);
    if (!own.some((quad) => quad.predicate.value === `${ACL}mode` && quad.object.value === `${ACL}Read`)) continue;
    own.filter((quad) => quad.predicate.value === `${ACL}agent`).forEach((quad) => readers.add(quad.object.value));
  }
  readers.delete(OWNER);
  return [...readers].sort();
}

/** Gives `readers` read access to a file's container, as sharing does. */
function grantRead(container: string, readers: string[]) {
  pod.documents.set(`${container}.acl`, buildAclTurtle(container, OWNER, readers));
}

function renderSharing(container: string) {
  return renderHook(() =>
    useAclManager(container, CATALOG, APP, OWNER, sharedEntryOf(container), ROOT, {
      uri: `${container}index.ttl`,
      accessURL: sharedEntryOf(container).binaryUri,
    }),
  );
}

async function share(container: string, agent: string) {
  const { result } = renderSharing(container);
  await act(async () => { await result.current.loadAcl(); });
  await act(async () => { await result.current.grant(agent); });
  expect(result.current.error).toBeNull();
}

async function revoke(container: string, agent: string) {
  const { result } = renderSharing(container);
  await act(async () => { await result.current.loadAcl(); });
  await act(async () => { await result.current.revoke(agent); });
  expect(result.current.error).toBeNull();
}

describe("one shared catalog per agent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pod = makePod();
  });

  it("gives two agents described in one document a catalog each, readable by that agent only", async () => {
    await share(REPORT, ME);
    await share(PHOTO, BOT);

    expect(filesListedIn(SHARED_ME)).toEqual([REPORT]);
    expect(filesListedIn(SHARED_BOT)).toEqual([PHOTO]);
    expect(readersIn(`${SHARED_ME}.acl`)).toEqual([ME]);
    expect(readersIn(`${SHARED_BOT}.acl`)).toEqual([BOT]);
    expect(pod.documents.has(SHARED_OLD)).toBe(false);
  });

  describe("with a catalog of the old name that holds what was shared with both agents", () => {
    beforeEach(() => {
      pod.documents.set(SHARED_OLD, catalogTurtle(SHARED_OLD, [REPORT, PHOTO]));
      grantRead(REPORT, [ME]);
      grantRead(PHOTO, [BOT]);
    });

    it("carries over, on the first share, only the files the agent can read", async () => {
      await share(NOTES, ME);

      expect(filesListedIn(SHARED_ME)).toEqual([NOTES, REPORT]);
      expect(readersIn(`${SHARED_ME}.acl`)).toEqual([ME]);
    });

    it("carries the other agent's files over into that agent's own catalog when it is written", async () => {
      await share(NOTES, ME);
      await share(NOTES, BOT);

      expect(filesListedIn(SHARED_BOT)).toEqual([NOTES, PHOTO]);
      expect(readersIn(`${SHARED_BOT}.acl`)).toEqual([BOT]);
    });

    it("leaves the old catalog as it was", async () => {
      const before = pod.documents.get(SHARED_OLD);

      await share(NOTES, ME);

      expect(pod.documents.get(SHARED_OLD)).toBe(before);
      expect(pod.writes.map((write) => write.url)).not.toContain(SHARED_OLD);
    });

    it("does not carry a share over that is revoked before the catalog was first written", async () => {
      await revoke(REPORT, ME);

      expect(pod.documents.has(SHARED_ME)).toBe(true);
      expect(filesListedIn(SHARED_ME)).toEqual([]);
      expect(readersIn(`${SHARED_ME}.acl`)).toEqual([ME]);
    });

    it("carries nothing over a second time once the catalog exists", async () => {
      await share(NOTES, ME);
      grantRead(PHOTO, [BOT, ME]);

      await carryOverOldSharedCatalogs({ appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch: pod.fetch });

      expect(filesListedIn(SHARED_ME)).toEqual([NOTES, REPORT]);
    });

    it("writes nothing when a file's container cannot be listed, so a later write tries again", async () => {
      pod.failing.add(PHOTO);

      await expect(
        carryOverOldSharedCatalogs({ appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch: pod.fetch }),
      ).rejects.toThrow();

      expect(pod.writes).toEqual([]);
      pod.failing.delete(PHOTO);
      await carryOverOldSharedCatalogs({ appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch: pod.fetch });
      expect(filesListedIn(SHARED_ME)).toEqual([REPORT]);
    });

    it("skips a file whose container is gone", async () => {
      pod.documents.delete(REPORT);
      pod.documents.delete(`${REPORT}.acl`);

      await carryOverOldSharedCatalogs({ appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch: pod.fetch });

      expect(pod.documents.has(SHARED_ME)).toBe(true);
      expect(filesListedIn(SHARED_ME)).toEqual([]);
    });
  });

  it("carries over the catalog named after the full WebID with its fragment, the name before the fragment was dropped", async () => {
    const raw = `${APP}.shared-${encodeURIComponent(ME)}.ttl`;
    pod.documents.set(raw, catalogTurtle(raw, [REPORT]));
    grantRead(REPORT, [ME]);

    await share(NOTES, ME);

    expect(filesListedIn(SHARED_ME)).toEqual([NOTES, REPORT]);
  });

  it("creates no catalog when no old catalog holds a row", async () => {
    await carryOverOldSharedCatalogs({ appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch: pod.fetch });

    expect(pod.writes).toEqual([]);
  });
});
