import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAclTurtle } from "@/infrastructure/wac/aclManager";
import { findRowsToCarryOver } from "../sharedCatalogCarryOver-file/sharedCatalogCarryOver";

const ROOT = "https://owner.example/";
const OWNER = `${ROOT}profile/card#me`;
const APP = `${ROOT}my-solid-app/`;
const ME = "https://pod.example/profile/card#me";
const BOT = "https://pod.example/profile/card#bot";
const CURRENT = `${APP}.shared-https_3a_2f_2fpod.example_2fprofile_2fcard_23me.ttl`;
const OLD = `${APP}.shared-${encodeURIComponent("https://pod.example/profile/card")}.ttl`;
const OLD_WITH_FRAGMENT = `${APP}.shared-${encodeURIComponent(ME)}.ttl`;
const REPORT = `${APP}report.pdf/`;
const PHOTO = `${APP}photo.jpg/`;

function catalog(uri: string, rows: string[]): string {
  return `@prefix dcat: <http://www.w3.org/ns/dcat#> .
<${uri}> a dcat:Catalog ${rows.map((row) => `; dcat:dataset <${row}>`).join(" ")} .
${rows.map((row) => `<${row}> a dcat:Dataset ; <http://purl.org/dc/terms/title> "${row}" .`).join("\n")}`;
}

let documents: Map<string, string>;
let failing: Set<string>;
const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (failing.has(url)) return new Response(null, { status: 500 });
  const known = documents.has(url);
  if ((init?.method ?? "GET") === "HEAD") {
    return known ? new Response(null, { status: 200, headers: { Link: `<${url}.acl>; rel="acl"` } }) : new Response(null, { status: 404 });
  }
  return known ? new Response(documents.get(url), { status: 200, headers: { "Content-Type": "text/turtle" } }) : new Response(null, { status: 404 });
});

/** A file's container, holding its index.ttl and binary, readable by `readers`. */
function file(container: string, readers: string[]) {
  documents.set(container, `<> <http://www.w3.org/ns/ldp#contains> <index.ttl>, <file.bin> .`);
  documents.set(`${container}.acl`, buildAclTurtle(container, OWNER, readers));
}

const find = () => findRowsToCarryOver({ appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch });

describe("findRowsToCarryOver", () => {
  beforeEach(() => {
    fetch.mockClear();
    documents = new Map();
    failing = new Set();
  });

  it("finds nothing to do when the catalog under the current name exists, and reads no old one", async () => {
    documents.set(CURRENT, catalog(CURRENT, []));
    documents.set(OLD, catalog(OLD, [`${REPORT}index.ttl`]));
    file(REPORT, [ME]);

    expect(await find()).toBeNull();
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([CURRENT]);
  });

  it("finds nothing to do when no old catalog holds a row", async () => {
    documents.set(OLD, catalog(OLD, []));

    expect(await find()).toBeNull();
  });

  it("returns the rows of both old names whose file the agent can read, each once", async () => {
    documents.set(OLD, catalog(OLD, [`${REPORT}index.ttl`, `${PHOTO}index.ttl`]));
    documents.set(OLD_WITH_FRAGMENT, catalog(OLD_WITH_FRAGMENT, [`${REPORT}index.ttl`]));
    file(REPORT, [ME]);
    file(PHOTO, [BOT]);

    const rows = await find();

    expect(rows?.map(({ entry }) => entry.uri)).toEqual([`${REPORT}index.ttl`]);
    expect(rows?.[0].target).toMatchObject({ kind: "file", containerUri: REPORT });
  });

  it("returns an empty list when old rows exist but none is the agent's, so the catalog is still created", async () => {
    documents.set(OLD, catalog(OLD, [`${PHOTO}index.ttl`]));
    file(PHOTO, [BOT]);

    expect(await find()).toEqual([]);
  });

  it("leaves out a row that is no file of the owner's storage, without a request for it", async () => {
    const elsewhere = "https://elsewhere.example/doc/index.ttl";
    const folder = `${ROOT}holiday/`;
    documents.set(OLD, catalog(OLD, [elsewhere, folder]));

    expect(await find()).toEqual([]);
    expect(fetch.mock.calls.map(([url]) => String(url))).not.toContain(elsewhere);
    expect(fetch.mock.calls.map(([url]) => String(url))).not.toContain(folder);
  });

  it("leaves out a row whose container is gone or holds more than the file", async () => {
    documents.set(OLD, catalog(OLD, [`${REPORT}index.ttl`, `${PHOTO}index.ttl`]));
    file(PHOTO, [ME]);
    documents.set(PHOTO, `<> <http://www.w3.org/ns/ldp#contains> <index.ttl>, <file.bin>, <other.bin> .`);

    expect(await find()).toEqual([]);
  });

  it.each([
    ["the current catalog", CURRENT],
    ["an old catalog", OLD],
    ["a file's container", REPORT],
  ])("throws when %s cannot be read", async (_what, unreadable) => {
    documents.set(OLD, catalog(OLD, [`${REPORT}index.ttl`]));
    file(REPORT, [ME]);
    failing.add(unreadable);

    await expect(find()).rejects.toThrow();
  });
});
