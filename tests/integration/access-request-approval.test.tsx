/**
 * Approving an inbox access request, end to end below the UI: the real
 * `useAccessRequests` hook, inbox parser, catalog parser and ACL writer
 * against an in-memory pod.
 *
 * A request is somebody else's document. These tests hold that approving
 * one changes the access rules of the requested file and of nothing else,
 * and that a request which does not name one of the owner's files (or a
 * file type) cannot be approved at all.
 */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Parser } from "n3";

const ACL = "http://www.w3.org/ns/auth/acl#";
const SD = "https://purl.org/solid-drive/catalog#";
const ROOT = "https://owner.example/";
const OWNER = `${ROOT}profile/card#me`;
const APP = `${ROOT}my-solid-app/`;
const CATALOG = `${ROOT}catalog.ttl`;
const INBOX = `${ROOT}inbox/`;
const MESSAGE = `${INBOX}msg-1`;
const REQUESTER = "https://requester.example/profile/card#me";
const PHOTO_CONTAINER = `${APP}holiday.png/`;
const REPORT_CONTAINER = `${APP}report.pdf/`;
const FOLDER = `${ROOT}holiday/`;

const MESSAGE_PREFIXES = `
@prefix acl: <${ACL}> .
@prefix sa: <http://www.w3.org/ns/solid/access#> .
`;

// The catalog as the app writes it: the storage root and a folder as
// folder rows, each file as the index.ttl of a container of its own.
const CATALOG_TTL = `
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <${SD}> .
<${CATALOG}> a dcat:Catalog ; dcat:dataset <${ROOT}>, <${FOLDER}>, <${PHOTO_CONTAINER}index.ttl>, <${REPORT_CONTAINER}index.ttl> .
<${ROOT}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${OWNER}> .
<${FOLDER}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:title "holiday" ;
  sd:hasParent <${ROOT}> ; dcterms:publisher <${OWNER}> .
<${PHOTO_CONTAINER}index.ttl> a dcat:Dataset, sd:File ; dcterms:conformsTo <http://schema.org/ImageObject> ;
  dcterms:title "Holiday photo" ; sd:hasParent <${APP}> ; dcterms:publisher <${OWNER}> ;
  dcat:distribution <${PHOTO_CONTAINER}index.ttl#dist> .
<${PHOTO_CONTAINER}index.ttl#dist> a dcat:Distribution ; dcat:accessURL <${PHOTO_CONTAINER}holiday.png> ;
  dcat:mediaType "image/png" ; dcat:byteSize 10 .
<${REPORT_CONTAINER}index.ttl> a dcat:Dataset, sd:File ; dcterms:conformsTo <http://schema.org/DigitalDocument> ;
  dcterms:title "Report" ; sd:hasParent <${APP}> ; dcterms:publisher <${OWNER}> ;
  dcat:distribution <${REPORT_CONTAINER}index.ttl#dist> .
<${REPORT_CONTAINER}index.ttl#dist> a dcat:Distribution ; dcat:accessURL <${REPORT_CONTAINER}report.pdf> ;
  dcat:mediaType "application/pdf" ; dcat:byteSize 20 .
`;

/** One request the pod received that changes something. */
type Write = { method: string; url: string };

/**
 * An in-memory pod, and any documents `elsewhere` on servers of their own.
 * Like any server it never sees the fragment of a URL.
 */
function makePod(message: string, elsewhere: ReadonlyMap<string, string> = new Map()) {
  const documents = new Map<string, string>([
    [`${ROOT}profile/card`, `<#me> <http://www.w3.org/ns/ldp#inbox> <${INBOX}> .`],
    [INBOX, `<> <http://www.w3.org/ns/ldp#contains> <${MESSAGE}> .`],
    [MESSAGE, message],
    [CATALOG, CATALOG_TTL],
    // Each file's container lists its index.ttl and its binary, as on a
    // real pod; approval lists it before it opens it.
    [PHOTO_CONTAINER, `<> <http://www.w3.org/ns/ldp#contains> <index.ttl>, <holiday.png> .`],
    [REPORT_CONTAINER, `<> <http://www.w3.org/ns/ldp#contains> <index.ttl>, <report.pdf> .`],
    ...elsewhere,
  ]);
  const servedOrigins = new Set([ROOT, ...elsewhere.keys()].map((uri) => new URL(uri).origin));
  const writes: Write[] = [];

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(String(input));
    parsed.hash = "";
    const url = parsed.href;
    const method = (init?.method ?? "GET").toUpperCase();
    if (!servedOrigins.has(parsed.origin)) return new Response(null, { status: 404 });

    const exists = documents.has(url) || url.endsWith("/");
    if (method === "HEAD") {
      return exists
        ? new Response(null, { status: 200, headers: { Link: `<${url}.acl>; rel="acl"` } })
        : new Response(null, { status: 404 });
    }
    if (method === "GET") {
      return documents.has(url) ? new Response(documents.get(url), { status: 200 }) : new Response(null, { status: 404 });
    }
    writes.push({ method, url });
    if (method === "PUT") {
      const createOnly = new Headers(init?.headers).get("If-None-Match") === "*";
      if (createOnly && documents.has(url)) return new Response(null, { status: 412 });
      documents.set(url, String(init?.body));
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") documents.delete(url);
    return new Response(null, { status: 205 });
  });

  return { fetch, documents, writes };
}

let pod: ReturnType<typeof makePod>;

vi.mock("@ldo/solid-react", () => ({
  useSolidAuth: () => ({ fetch: pod.fetch }),
}));

import { useAccessRequests } from "@/features/profile/hooks/useAccessRequests";

/** What `agent` holds on `resource` according to one ACL document: `accessTo:Read`, `default:Read`, … */
function grantsIn(aclUri: string, agent: string, resource: string): string[] {
  const quads = new Parser({ baseIRI: aclUri }).parse(pod.documents.get(aclUri) ?? "");
  const grants = new Set<string>();
  for (const subject of new Set(quads.map((quad) => quad.subject.value))) {
    const own = quads.filter((quad) => quad.subject.value === subject);
    const states = (predicate: string, object: string) =>
      own.some((quad) => quad.predicate.value === `${ACL}${predicate}` && quad.object.value === object);
    if (!states("agent", agent)) continue;
    for (const scope of ["accessTo", "default"]) {
      if (!states(scope, resource)) continue;
      own
        .filter((quad) => quad.predicate.value === `${ACL}mode`)
        .forEach((quad) => grants.add(`${scope}:${quad.object.value.slice(ACL.length)}`));
    }
  }
  return [...grants].sort();
}

const aclWrites = () => pod.writes.filter((write) => write.url.endsWith(".acl")).map((write) => write.url);

async function loadRequests(message: string, catalogUri = CATALOG, elsewhere?: ReadonlyMap<string, string>) {
  pod = makePod(message, elsewhere);
  const rendered = renderHook(() => useAccessRequests(OWNER, ROOT, catalogUri));
  await waitFor(() => expect(rendered.result.current.loading).toBe(false));
  return rendered;
}

describe("approving an access request from the inbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens the requested file to the requester, read-only, and changes no other resource's access", async () => {
    const { result } = await loadRequests(
      `${MESSAGE_PREFIXES} <> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${PHOTO_CONTAINER}> .`,
    );
    expect(result.current.requests).toHaveLength(1);
    await waitFor(() => expect(pod.fetch).toHaveBeenCalledWith(CATALOG, expect.anything()));
    expect(result.current.requests[0].invalidReason).toBeUndefined();

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expect(result.current.error).toBeNull();
    expect(result.current.requests).toEqual([]);
    expect(grantsIn(`${PHOTO_CONTAINER}.acl`, REQUESTER, PHOTO_CONTAINER)).toEqual(["accessTo:Read", "default:Read"]);
    // Besides the file: the requester's own list of shared files and the
    // two documents that let the requester find the owner's files.
    const sharedCatalog = `${APP}.shared-${encodeURIComponent(REQUESTER.split("#")[0])}.ttl`;
    expect(new Set(aclWrites())).toEqual(
      new Set([`${PHOTO_CONTAINER}.acl`, `${sharedCatalog}.acl`, `${CATALOG}.acl`, `${APP}.acl`]),
    );
    expect(grantsIn(`${APP}.acl`, REQUESTER, APP)).toEqual(["accessTo:Read"]);
    expect(pod.documents.has(`${ROOT}.acl`)).toBe(false);
    expect(pod.documents.has(`${REPORT_CONTAINER}.acl`)).toBe(false);
    expect(pod.documents.has(MESSAGE)).toBe(false);
  });

  describe("with the catalog read as the file list reads it", () => {
    const fileRequest = `${MESSAGE_PREFIXES} <> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${PHOTO_CONTAINER}> .`;

    /** Serves the catalog with `body` and `contentType` instead of the Turtle above. */
    function serveCatalog(body: string, contentType: string) {
      pod.documents.set(CATALOG, body);
      const serve = pod.fetch.getMockImplementation()!;
      pod.fetch.mockImplementation(async (input, init) => {
        const response = await serve(input, init);
        const isCatalogRead = String(input) === CATALOG && (init?.method ?? "GET") === "GET" && response.ok;
        return isCatalogRead ? new Response(await response.text(), { status: 200, headers: { "Content-Type": contentType } }) : response;
      });
    }

    it("approves a file request against a catalog stored as JSON-LD", async () => {
      const photo = `${PHOTO_CONTAINER}index.ttl`;
      const jsonLd = JSON.stringify({
        "@context": { dcat: "http://www.w3.org/ns/dcat#", dcterms: "http://purl.org/dc/terms/", sd: SD },
        "@graph": [
          { "@id": CATALOG, "@type": "dcat:Catalog", "dcat:dataset": [{ "@id": ROOT }, { "@id": photo }] },
          { "@id": ROOT, "@type": ["dcat:Dataset", "sd:Folder"], "dcterms:conformsTo": { "@id": "sd:Folder" } },
          {
            "@id": photo,
            "@type": ["dcat:Dataset", "sd:File"],
            "dcterms:conformsTo": { "@id": "http://schema.org/ImageObject" },
            "dcterms:title": "Holiday photo",
            "sd:hasParent": { "@id": APP },
            "dcat:distribution": { "@id": `${photo}#dist` },
          },
          { "@id": `${photo}#dist`, "@type": "dcat:Distribution", "dcat:accessURL": { "@id": `${PHOTO_CONTAINER}holiday.png` }, "dcat:mediaType": "image/png" },
        ],
      });
      pod = makePod(fileRequest);
      serveCatalog(jsonLd, "application/ld+json");
      const { result } = renderHook(() => useAccessRequests(OWNER, ROOT, CATALOG));
      await waitFor(() => expect(result.current.requests).toHaveLength(1));

      await act(async () => { await result.current.approve(result.current.requests[0]); });

      expect(result.current.error).toBeNull();
      expect(grantsIn(`${PHOTO_CONTAINER}.acl`, REQUESTER, PHOTO_CONTAINER)).toEqual(["accessTo:Read", "default:Read"]);
    });

    it("approves nothing against a damaged catalog, and says that the catalog could not be read", async () => {
      pod = makePod(fileRequest);
      serveCatalog(`${CATALOG_TTL}\nthis line is not Turtle\n`, "text/turtle");
      const { result } = renderHook(() => useAccessRequests(OWNER, ROOT, CATALOG));
      await waitFor(() => expect(result.current.requests).toHaveLength(1));

      await act(async () => { await result.current.approve(result.current.requests[0]); });

      expect(result.current.error).toContain("Failed to read catalog");
      expect(aclWrites()).toEqual([]);
      expect(result.current.requests).toHaveLength(1);
    });
  });

  it("creates the requester's list of shared files as a Solid.Drive catalog when a catalog request is approved", async () => {
    const { result } = await loadRequests(`${MESSAGE_PREFIXES} <> a sa:CatalogAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${OWNER}> .`);
    expect(result.current.requests).toHaveLength(1);

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expect(result.current.error).toBeNull();
    const sharedCatalog = `${APP}.shared-${encodeURIComponent(REQUESTER.split("#")[0])}.ttl`;
    const statements = new Parser({ baseIRI: sharedCatalog }).parse(pod.documents.get(sharedCatalog) ?? "");
    expect(statements.some((statement) =>
      statement.subject.value === sharedCatalog &&
      statement.predicate.value === "http://purl.org/dc/terms/conformsTo" &&
      statement.object.value === "https://purl.org/solid-drive/spec")).toBe(true);
  });

  it("opens every file of the requested type, and only files", async () => {
    const { result } = await loadRequests(
      `${MESSAGE_PREFIXES} <> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <http://schema.org/ImageObject> .`,
    );
    expect(result.current.requests).toHaveLength(1);

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expect(result.current.error).toBeNull();
    expect(grantsIn(`${PHOTO_CONTAINER}.acl`, REQUESTER, PHOTO_CONTAINER)).toEqual(["accessTo:Read", "default:Read"]);
    expect(pod.documents.has(`${REPORT_CONTAINER}.acl`)).toBe(false);
    expect(pod.documents.has(`${FOLDER}.acl`)).toBe(false);
    expect(pod.documents.has(`${ROOT}.acl`)).toBe(false);
  });

  it.each([
    ["a file request that names the storage root", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${ROOT}> .`, "target"],
    ["a file request that names a folder", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FOLDER}> .`, "target"],
    ["a file request that names the app folder", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${APP}> .`, "target"],
    ["a file request that names a resource outside the catalog", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${ROOT}private/diary/> .`, "target"],
    ["a file request whose target ends in a fragment", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${ROOT}#${PHOTO_CONTAINER}> .`, "target"],
    ["a type request for the folder class", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <${SD}Folder> .`, "type"],
    ["a type request for a class that is no file type", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <http://www.w3.org/ns/dcat#Dataset> .`, "type"],
    ["a request from a sender without an http(s) WebID", `<> a sa:CatalogAccessRequest ; acl:agent <urn:example:someone> ; acl:accessTo <${OWNER}> .`, "requester"],
  ])("shows %s as invalid, writes nothing when it is approved, and lets it be denied", async (_label, body, reason) => {
    const { result } = await loadRequests(`${MESSAGE_PREFIXES} ${body}`);
    expect(result.current.requests).toHaveLength(1);
    await waitFor(() => expect(result.current.requests[0].invalidReason).toBe(reason));

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expect(pod.writes).toEqual([]);
    expect(result.current.requests).toHaveLength(1);

    await act(async () => { await result.current.deny(result.current.requests[0]); });

    expect(pod.writes).toEqual([{ method: "DELETE", url: MESSAGE }]);
    expect(result.current.requests).toEqual([]);
  });

  it.each([
    [
      "the target",
      `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo "${ROOT}#> ; <${ACL}agent> <${REQUESTER}> ; <${ACL}accessTo> <${ROOT}> ; <${ACL}default> <${ROOT}> ; <urn:x:label> <https://x.example/holiday.png" .`,
    ],
    [
      "the requester",
      `<> a sa:CatalogAccessRequest ; acl:agent "${REQUESTER}> ; <${ACL}mode> <${ACL}Write>, <${ACL}Control> ; <${ACL}default> <${APP}> ; <urn:x:pad> <urn:x:pad" ; acl:accessTo <${OWNER}> .`,
    ],
    ["the class", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass "http://schema.org/ImageObject" .`],
  ])("does not treat a message as a request when %s is text instead of an IRI", async (_label, body) => {
    const { result } = await loadRequests(`${MESSAGE_PREFIXES} ${body}`);

    expect(result.current.requests).toEqual([]);
    expect(pod.writes).toEqual([]);
  });

  describe("with a catalog address outside the owner's storage", () => {
    // A document on another server that claims the app folder holds one
    // file, so a grant on the app folder would pass as a grant on one file.
    const FOREIGN_CATALOG = "https://elsewhere.example/catalog.ttl";
    const FOREIGN_CATALOG_TTL = `
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <${SD}> .
<${FOREIGN_CATALOG}> a dcat:Catalog ; dcat:dataset <${APP}index.ttl> .
<${APP}index.ttl> a dcat:Dataset, sd:File ; dcterms:conformsTo <http://schema.org/ImageObject> ;
  dcterms:title "One file" ; dcterms:publisher <${OWNER}> .
`;

    it.each([
      ["a file request for the app folder", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${APP}> .`],
      ["a type request", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <http://schema.org/ImageObject> .`],
      ["a catalog request", `<> a sa:CatalogAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${OWNER}> .`],
    ])("shows %s as invalid, reads nothing from that address and writes nothing when it is approved", async (_label, body) => {
      const { result } = await loadRequests(
        `${MESSAGE_PREFIXES} ${body}`,
        FOREIGN_CATALOG,
        new Map([[FOREIGN_CATALOG, FOREIGN_CATALOG_TTL]]),
      );
      expect(result.current.requests).toHaveLength(1);
      expect(result.current.requests[0].invalidReason).toBe("catalog");

      await act(async () => { await result.current.approve(result.current.requests[0]); });

      expect(pod.writes).toEqual([]);
      expect(pod.fetch.mock.calls.map(([input]) => String(input)).filter((url) => url.startsWith("https://elsewhere.example/"))).toEqual([]);
      expect(result.current.error).toBeNull();
      expect(result.current.requests).toHaveLength(1);
      expect(result.current.requests[0].invalidReason).toBe("catalog");
    });
  });
});
