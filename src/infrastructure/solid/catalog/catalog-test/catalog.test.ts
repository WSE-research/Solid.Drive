import { describe, it, expect, vi } from "vitest";
import { DataFactory, Parser as N3Parser, Store as N3Store } from "n3";
import {
  appendToCatalog,
  appendFolderToCatalog,
  ensureCatalogRootEntry,
  buildEmptyCatalogTurtle,
  isFolderEntry,
  FOLDER_CLASS_URI,
  FILE_CLASS_URI,
  LEGACY_FOLDER_CLASS_URI,
  removeFromCatalog,
  setCatalogEntryDescription,
  linkCatalogToProfile,
  parseCatalog,
  parseCatalogRecovering,
  resolveCatalogUri,
  readCatalog,
  CatalogReadError,
} from '../catalog-file/catalog';
import { getFileTypeLabel } from "@/infrastructure/validation/fileTypeRegistry";
import { readProfileFacts } from "@/infrastructure/solid/profileFacts";
import type { ProfileFacts } from "@/infrastructure/solid/profileFacts";
import type { CatalogEntry } from "@/types";

// ─── Helpers ───────────────────────────────────────────────────────────────

/**
 * The validator a real server sends with a document: a strong entity tag.
 * Without one (and without N3 Patch or `Last-Modified`) a whole-document
 * write is refused, since it could not be made conditional.
 */
const STRONG_ETAG = new Headers({ ETag: '"v1"' });

type FetchCall = {
  url: string;
  method: string;
  body?: string;
  contentType?: string;
};

/**
 * Mocks a GET/HEAD/PUT round-trip against a single resource: `getResponse`
 * answers every GET/HEAD, and every PUT succeeds unless `putStatus` says
 * otherwise. Callers read back `calls` to assert on what was sent.
 */
function capturingMock(getResponse: { status: number; body?: string }, putStatus = 200) {
  const calls: FetchCall[] = [];

  const mockFetch = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string> | undefined;
    const method = init?.method ?? "GET";
    calls.push({
      url: String(url),
      method,
      body: typeof init?.body === "string" ? init.body : undefined,
      contentType: headers?.["Content-Type"],
    });

    if (method === "PUT") {
      return { ok: putStatus < 400, status: putStatus, statusText: putStatus < 400 ? "OK" : "Error" } as Response;
    }
    return {
      ok: getResponse.status < 400,
      status: getResponse.status,
      statusText: getResponse.status < 400 ? "OK" : "Not Found",
      headers: STRONG_ETAG,
      text: async () => getResponse.body ?? "",
    } as Response;
  });

  return { fetch: mockFetch, calls };
}

const putBody = (calls: FetchCall[]) => calls.find((call) => call.method === "PUT")?.body ?? "";

// ─── appendToCatalog ───────────────────────────────────────────────────────

describe("appendToCatalog", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const instanceUri = "https://pod.example/my-app/photo/index.ttl";
  const binaryUri = "https://pod.example/my-app/photo/photo.jpg";
  const classUri = "http://schema.org/ImageObject";
  const parentUri = "https://pod.example/my-app/";
  const publisherWebId = "https://pod.example/profile/card#me";
  const modified = "2026-03-16T00:00:00.000Z";

  async function runAppend(overrides: Partial<{ description: string; parentUri: string; getResponse: { status: number; body?: string } }> = {}) {
    const { fetch, calls } = capturingMock(overrides.getResponse ?? { status: 404 });
    await appendToCatalog({
      catalogUri, instanceUri, binaryUri, classUri,
      parentUri: overrides.parentUri ?? parentUri,
      mediaType: "image/jpeg", byteSize: 4_500_000, title: "Summer Photo",
      description: overrides.description ?? "", modified, publisherWebId, fetch,
    });
    return { calls };
  }

  it("reads the catalog, then PUTs the whole document back — a single GET/PUT round trip", async () => {
    const { calls } = await runAppend();
    expect(calls).toHaveLength(2);
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe(catalogUri);
    expect(calls[1].method).toBe("PUT");
    expect(calls[1].url).toBe(catalogUri);
  });

  it("PUT uses text/turtle content type", async () => {
    const { calls } = await runAppend();
    expect(calls[1].contentType).toBe("text/turtle");
  });

  it("starts from an empty document when the catalog does not exist yet (GET 404)", async () => {
    const { calls } = await runAppend({ getResponse: { status: 404 } });
    expect(putBody(calls)).toContain(`<${instanceUri}>`);
  });

  it("declares the catalog itself as a dcat:Catalog when creating it for the first time", async () => {
    const { calls } = await runAppend({ getResponse: { status: 404 } });
    expect(putBody(calls)).toMatch(new RegExp(`<${catalogUri}>\\s+a\\s+dcat:Catalog`));
  });

  it("does not re-declare dcat:Catalog when appending to an existing catalog", async () => {
    const existingTurtle = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <${catalogUri}> a dcat:Catalog .
    `.trim();
    const { calls } = await runAppend({ getResponse: { status: 200, body: existingTurtle } });
    expect(putBody(calls).match(/a\s+dcat:Catalog/g)).toHaveLength(1);
  });

  it("preserves an existing entry in the catalog when appending a new one", async () => {
    const existingUri = "https://pod.example/my-app/other/index.ttl";
    const existingTurtle = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix dcterms: <http://purl.org/dc/terms/> .
      <${catalogUri}> dcat:dataset <${existingUri}> .
      <${existingUri}> a dcat:Dataset ; dcterms:title "Existing File" .
    `.trim();
    const { calls } = await runAppend({ getResponse: { status: 200, body: existingTurtle } });

    const entries = parseCatalog(putBody(calls), catalogUri);
    expect(entries.map((entry) => entry.title).sort()).toEqual(["Existing File", "Summer Photo"]);
  });

  it("marks the new entry as a file, not just a generic catalog dataset", async () => {
    const { calls } = await runAppend();
    expect(putBody(calls)).toContain(`<${instanceUri}> a dcat:Dataset, <${FILE_CLASS_URI}>`);
  });

  it("links the entry to its folder via sd:hasParent, readable back from the written document", async () => {
    const { calls } = await runAppend();
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.parentUri).toBe(parentUri);
  });

  it("leaves out the parent-folder link when no parent is given", async () => {
    const { calls } = await runAppend({ parentUri: "" });
    expect(putBody(calls)).not.toContain("hasParent");
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.parentUri).toBe("");
  });

  it("dcterms:conformsTo references the schema.org class URI resolved from MIME type", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendToCatalog({
      catalogUri, instanceUri, binaryUri,
      classUri: "http://schema.org/TextDigitalDocument", parentUri,
      mediaType: "application/pdf", byteSize: 512000, title: "Report",
      description: "", modified, publisherWebId, fetch,
    });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.conformsTo).toBe("http://schema.org/TextDigitalDocument");
  });

  it("distribution carries accessURL, mediaType, and byteSize", async () => {
    const { calls } = await runAppend();
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.accessURL).toBe(binaryUri);
    expect(entry.mediaType).toBe("image/jpeg");
    expect(entry.byteSize).toBe(4_500_000);
  });

  it("the written entry keeps all its fields when read back", async () => {
    const { calls } = await runAppend({ description: "A sunny day photo" });
    const [entry] = parseCatalog(putBody(calls), catalogUri);

    expect(entry).toMatchObject({
      uri: instanceUri,
      conformsTo: classUri,
      title: "Summer Photo",
      description: "A sunny day photo",
      modified,
      publisher: publisherWebId,
      mediaType: "image/jpeg",
      byteSize: 4_500_000,
      accessURL: binaryUri,
      parentUri,
    });
  });

  it("omits dcterms:description from the written document when description is empty", async () => {
    const { calls } = await runAppend({ description: "" });
    expect(putBody(calls)).not.toContain("dcterms:description");
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.description).toBe("");
  });

  it("round-trips a title containing quotes, backslashes, and newlines", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    const trickyTitle = 'Q1 "Draft"\\report\nfinal';
    await appendToCatalog({
      catalogUri, instanceUri, binaryUri, classUri, parentUri,
      mediaType: "image/jpeg", byteSize: 100, title: trickyTitle,
      description: "", modified, publisherWebId, fetch,
    });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.title).toBe(trickyTitle);
  });

  it("throws when the catalog GET fails for a reason other than 404", async () => {
    const { fetch } = capturingMock({ status: 500 });
    await expect(appendToCatalog({
      catalogUri, instanceUri, binaryUri, classUri, parentUri,
      mediaType: "image/jpeg", byteSize: 100, title: "x",
      description: "", modified, publisherWebId, fetch,
    })).rejects.toThrow(`Failed to read ${catalogUri}`);
  });

  it("throws a message naming the document and pointing at the fix, not N3's bare parser text, when the existing catalog is malformed", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: "this is not valid turtle {{{ <<< >>>" });
    await expect(appendToCatalog({
      catalogUri, instanceUri, binaryUri, classUri, parentUri,
      mediaType: "image/jpeg", byteSize: 100, title: "x",
      description: "", modified, publisherWebId, fetch,
    })).rejects.toThrow(catalogUri);
    // Nothing gets written over the unreadable document.
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("throws when the PUT fails", async () => {
    const { fetch } = capturingMock({ status: 404 }, 500);
    await expect(appendToCatalog({
      catalogUri, instanceUri, binaryUri, classUri, parentUri,
      mediaType: "image/jpeg", byteSize: 100, title: "x",
      description: "", modified, publisherWebId, fetch,
    })).rejects.toThrow(`Failed to write ${catalogUri}`);
  });

  it("refuses to write to a catalog that parses only partway, so the rows after the damaged part are kept", async () => {
    const clean = capturingMock({ status: 404 });
    await appendToCatalog({
      catalogUri, instanceUri, binaryUri, classUri, parentUri,
      mediaType: "image/jpeg", byteSize: 100, title: "existing entry",
      description: "", modified, publisherWebId, fetch: clean.fetch,
    });
    const damaged = `${putBody(clean.calls)}\nthis is not valid turtle {{{ <<< >>>\n<${catalogUri}> <http://www.w3.org/ns/dcat#dataset> <${instanceUri}-after> .`;

    const { fetch, calls } = capturingMock({ status: 200, body: damaged });
    const write = appendToCatalog({
      catalogUri, instanceUri: `${instanceUri}-2`, binaryUri: `${binaryUri}-2`, classUri, parentUri,
      mediaType: "image/jpeg", byteSize: 200, title: "new entry",
      description: "", modified, publisherWebId, fetch,
    });

    await expect(write).rejects.toBeInstanceOf(CatalogReadError);
    await expect(write).rejects.toMatchObject({ failure: "damaged", documentUri: catalogUri });
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });
});

// ─── appendToCatalog: OR-set tag ────────────────────────────────────────────

describe("appendToCatalog: OR-set tag", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const tombstoneLogUri = "https://pod.example/catalog-tombstones.ttl";
  const instanceUri = "https://pod.example/my-app/photo/index.ttl";
  const binaryUri = "https://pod.example/my-app/photo/photo.jpg";
  const explicitTag = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
  const baseParams = {
    catalogUri, instanceUri, binaryUri, classUri: "http://schema.org/ImageObject", parentUri: "",
    mediaType: "image/jpeg", byteSize: 100, title: "Summer Photo",
    description: "", modified: "2026-03-16T00:00:00.000Z", publisherWebId: "https://pod.example/profile/card#me",
  };

  /** A fetch mock keyed by URL, so a test can answer the catalog and the tombstone log differently. */
  function mockByUrl(responses: Record<string, { status: number; body?: string }>) {
    const calls: FetchCall[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: String(url), method, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "PUT") return { ok: true, status: 200, statusText: "OK" } as Response;
      const response = responses[String(url)] ?? { status: 404 };
      return { ok: response.status < 400, status: response.status, statusText: response.status < 400 ? "OK" : "Error", headers: STRONG_ETAG, text: async () => response.body ?? "" } as Response;
    });
    return { fetch: fetchFn, calls };
  }

  it("assigns a fresh tag to an entry added with no explicit one", async () => {
    const { fetch, calls } = mockByUrl({ [catalogUri]: { status: 404 } });
    await appendToCatalog({ ...baseParams, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.tag).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("assigns a different tag to each entry added without one", async () => {
    const { fetch, calls } = mockByUrl({ [catalogUri]: { status: 404 } });
    await appendToCatalog({ ...baseParams, fetch });
    await appendToCatalog({ ...baseParams, instanceUri: `${instanceUri}-2`, fetch });
    const tags = calls
      .filter((call) => call.method === "PUT")
      .flatMap((call) => parseCatalog(call.body ?? "", catalogUri).map((entry) => entry.tag));
    expect(new Set(tags).size).toBe(2);
  });

  it("does not check the tombstone log when no tag is given", async () => {
    const { fetch, calls } = mockByUrl({ [catalogUri]: { status: 404 } });
    await appendToCatalog({ ...baseParams, fetch });
    expect(calls.some((call) => call.url === tombstoneLogUri)).toBe(false);
  });

  it("keeps a given tag unchanged when it isn't tombstoned", async () => {
    const { fetch, calls } = mockByUrl({ [catalogUri]: { status: 404 }, [tombstoneLogUri]: { status: 404 } });
    await appendToCatalog({ ...baseParams, tag: explicitTag, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.tag).toBe(explicitTag);
  });

  it("reports the entry as written when its tag isn't tombstoned", async () => {
    const { fetch } = mockByUrl({ [catalogUri]: { status: 404 } });
    const result = await appendToCatalog({ ...baseParams, fetch });
    expect(result.suppressed).toBe(false);
  });

  it("suppresses the add instead of writing when the given tag is already tombstoned", async () => {
    const tombstoneBody = `
      @prefix as: <https://www.w3.org/ns/activitystreams#> .
      <urn:uuid:${explicitTag}> as:deleted "2026-01-01T00:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .
    `.trim();
    const { fetch, calls } = mockByUrl({ [catalogUri]: { status: 404 }, [tombstoneLogUri]: { status: 200, body: tombstoneBody } });
    const result = await appendToCatalog({ ...baseParams, tag: explicitTag, fetch });
    expect(result.suppressed).toBe(true);
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("rejects a given tag that isn't shaped like a UUID", async () => {
    const { fetch } = mockByUrl({ [catalogUri]: { status: 404 } });
    await expect(appendToCatalog({ ...baseParams, tag: "not-a-uuid", fetch })).rejects.toThrow("not-a-uuid");
  });
});

// ─── appendFolderToCatalog ──────────────────────────────────────────────────

describe("appendFolderToCatalog", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const folderUri = "https://pod.example/my-app/documents/";
  const parentUri = "https://pod.example/my-app/";
  const publisherWebId = "https://pod.example/profile/card#me";
  const modified = "2026-03-16T00:00:00.000Z";

  it("reads the catalog, then PUTs the whole document back — a single GET/PUT round trip", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch });
    expect(calls.map((call) => call.method)).toEqual(["GET", "PUT"]);
    expect(calls[1].contentType).toBe("text/turtle");
  });

  it("links the folder's own URI as the dataset, with no distribution", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.uri).toBe(folderUri);
    expect(entry.accessURL).toBe("");
    expect(entry.mediaType).toBe("");
  });

  it("types the folder as both dcat:Dataset and sd:Folder, so isFolderEntry recognizes it", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.conformsTo).toBe(FOLDER_CLASS_URI);
    expect(isFolderEntry(entry)).toBe(true);
  });

  it("links the folder to its parent via sd:hasParent", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.parentUri).toBe(parentUri);
  });

  it("assigns a fresh tag to a folder added with no explicit one", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.tag).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("leaves out the parent-folder link for a folder with nothing above it, such as a trash item", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri: "", title: "Documents", modified, publisherWebId, fetch });
    expect(putBody(calls)).not.toContain("hasParent");
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.parentUri).toBe("");
  });

  it("round-trips a title containing quotes", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: 'Q1 "Draft"', modified, publisherWebId, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.title).toBe('Q1 "Draft"');
  });

  it("throws when the catalog GET fails for a reason other than 404", async () => {
    const { fetch } = capturingMock({ status: 500 });
    await expect(appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch }))
      .rejects.toThrow(`Failed to read ${catalogUri}`);
  });

  it("throws when the PUT fails", async () => {
    const { fetch } = capturingMock({ status: 404 }, 500);
    await expect(appendFolderToCatalog({ catalogUri, folderUri, parentUri, title: "Documents", modified, publisherWebId, fetch }))
      .rejects.toThrow(`Failed to write ${catalogUri}`);
  });
});

// ─── ensureCatalogRootEntry ─────────────────────────────────────────────────

describe("ensureCatalogRootEntry", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const storageRootUri = "https://pod.example/";
  const publisherWebId = "https://pod.example/profile/card#me";

  it("reads the catalog, then PUTs the whole document back — a single GET/PUT round trip", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await ensureCatalogRootEntry({ catalogUri, storageRootUri, publisherWebId, fetch });
    expect(calls.map((call) => call.method)).toEqual(["GET", "PUT"]);
  });

  it("declares the storage root as dcat:Dataset and sd:Folder, with no parent", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    await ensureCatalogRootEntry({ catalogUri, storageRootUri, publisherWebId, fetch });
    const [entry] = parseCatalog(putBody(calls), catalogUri);
    expect(entry.uri).toBe(storageRootUri);
    expect(entry.conformsTo).toBe(FOLDER_CLASS_URI);
    expect(isFolderEntry(entry)).toBe(true);
    expect(entry.parentUri).toBe("");
  });

  it("is safe to call repeatedly: re-adding the same triples produces the same document, not duplicates", async () => {
    const first = capturingMock({ status: 404 });
    await ensureCatalogRootEntry({ catalogUri, storageRootUri, publisherWebId, fetch: first.fetch });
    const firstBody = putBody(first.calls);

    const second = capturingMock({ status: 200, body: firstBody });
    await ensureCatalogRootEntry({ catalogUri, storageRootUri, publisherWebId, fetch: second.fetch });

    expect(parseCatalog(putBody(second.calls), catalogUri)).toHaveLength(1);
  });

  it("throws when the catalog GET fails for a reason other than 404", async () => {
    const { fetch } = capturingMock({ status: 500 });
    await expect(ensureCatalogRootEntry({ catalogUri, storageRootUri, publisherWebId, fetch }))
      .rejects.toThrow(`Failed to read ${catalogUri}`);
  });

  it("throws when the PUT fails", async () => {
    const { fetch } = capturingMock({ status: 404 }, 500);
    await expect(ensureCatalogRootEntry({ catalogUri, storageRootUri, publisherWebId, fetch }))
      .rejects.toThrow(`Failed to write ${catalogUri}`);
  });
});

// ─── concurrent writes to the same catalog ─────────────────────────────────

describe("concurrent writes to the same catalog", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const publisherWebId = "https://pod.example/profile/card#me";
  const modified = "2026-03-16T00:00:00.000Z";

  async function waitUntil(condition: () => boolean) {
    for (let attempt = 0; attempt < 50 && !condition(); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  /** Lets `times` rounds of already-queued microtasks resolve, without advancing real or fake timers. */
  async function flushMicrotasks(times: number) {
    for (let round = 0; round < times; round += 1) await Promise.resolve();
  }

  /**
   * A stateful mock: GET returns whatever the last PUT stored (404 until
   * the first one), and the *first* PUT stays pending until `releaseFirstPut`
   * is called, long enough for a second write's GET to start racing it if
   * nothing were serializing them.
   */
  function racingMock() {
    let stored = "";
    let putCount = 0;
    let releaseFirstPut: (() => void) | undefined;
    const firstPutGate = new Promise<void>((resolve) => {
      releaseFirstPut = resolve;
    });

    const fetch = vi.fn(async (_url: RequestInfo, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        putCount += 1;
        if (putCount === 1) await firstPutGate;
        stored = init!.body as string;
        return { ok: true, status: 200, statusText: "OK" } as Response;
      }
      if (stored === "") return { ok: false, status: 404, statusText: "Not Found", text: async () => "" } as Response;
      return { ok: true, status: 200, statusText: "OK", headers: STRONG_ETAG, text: async () => stored } as Response;
    });

    return { fetch, releaseFirstPut: releaseFirstPut!, putCountRef: () => putCount, storedRef: () => stored };
  }

  it("keeps both writes instead of the second silently overwriting the first, when they overlap", async () => {
    const { fetch, releaseFirstPut, putCountRef, storedRef } = racingMock();

    const firstWrite = appendFolderToCatalog({
      catalogUri, folderUri: "https://pod.example/new-folder-test/", parentUri: "https://pod.example/",
      title: "new-folder-test", modified, publisherWebId, fetch,
    });
    
    await waitUntil(() => putCountRef() === 1);

    const callsBeforeSecondWrite = fetch.mock.calls.length;
    const secondWrite = appendFolderToCatalog({
      catalogUri, folderUri: "https://pod.example/new-folder-test/folder1/", parentUri: "https://pod.example/new-folder-test/",
      title: "folder1", modified, publisherWebId, fetch,
    });
    
    await flushMicrotasks(5);
    expect(fetch.mock.calls.length).toBe(callsBeforeSecondWrite);

    releaseFirstPut();
    await Promise.all([firstWrite, secondWrite]);

    const entries = parseCatalog(storedRef(), catalogUri);
    expect(entries.map((entry) => entry.title)).toEqual(
      expect.arrayContaining(["new-folder-test", "folder1"])
    );
    const folder1 = entries.find((entry) => entry.title === "folder1");
    expect(folder1?.parentUri).toBe("https://pod.example/new-folder-test/");
  });

  it("does not wedge the queue after a rejected write: a later write to the same catalog still succeeds", async () => {
    let getCount = 0;
    let stored = "";
    const fetch = vi.fn(async (_url: RequestInfo, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        stored = init!.body as string;
        return { ok: true, status: 200, statusText: "OK" } as Response;
      }
      getCount += 1;
      if (getCount === 1) return { ok: false, status: 500, statusText: "Server Error" } as Response;
      if (stored === "") return { ok: false, status: 404, statusText: "Not Found", text: async () => "" } as Response;
      return { ok: true, status: 200, statusText: "OK", headers: STRONG_ETAG, text: async () => stored } as Response;
    });

    await expect(appendFolderToCatalog({
      catalogUri, folderUri: "https://pod.example/first-attempt/", parentUri: "https://pod.example/",
      title: "first-attempt", modified, publisherWebId, fetch,
    })).rejects.toThrow(`Failed to read ${catalogUri}`);

    await appendFolderToCatalog({
      catalogUri, folderUri: "https://pod.example/second-attempt/", parentUri: "https://pod.example/",
      title: "second-attempt", modified, publisherWebId, fetch,
    });

    const entries = parseCatalog(stored, catalogUri);
    expect(entries.map((entry) => entry.title)).toEqual(["second-attempt"]);
  });

  it("does not resurrect an entry: a same-catalog add checking a tag mid-tombstone still sees it once its own turn comes up", async () => {
    const tombstoneLogUri = "https://pod.example/catalog-tombstones.ttl";
    const instanceUri = "https://pod.example/my-app/photo/index.ttl";
    const tag = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
    let catalogBody = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix sdcat: <https://purl.org/solid-drive/catalog#> .
      <${catalogUri}> dcat:dataset <${instanceUri}> .
      <${instanceUri}> a dcat:Dataset ; sdcat:tag "${tag}" .
    `.trim();
    let tombstoneBody: string | null = null;
    let tombstonePatchCount = 0;
    let releaseTombstonePatch: (() => void) | undefined;
    const tombstonePatchGate = new Promise<void>((resolve) => { releaseTombstonePatch = resolve; });

    const fetch = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const key = String(url);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";

      if (key === catalogUri) {
        if (method === "HEAD") return { ok: true, status: 200 } as Response;
        if (method === "PUT") { catalogBody = body; return { ok: true, status: 200 } as Response; }
        return { ok: true, status: 200, statusText: "OK", headers: STRONG_ETAG, text: async () => catalogBody } as Response;
      }

      if (key === tombstoneLogUri) {
        if (method === "PATCH") {
          tombstonePatchCount += 1;
          await tombstonePatchGate;
          if (tombstoneBody === null) return { ok: false, status: 404, statusText: "Not Found" } as Response;
          const insertBlock = /solid:inserts\s*\{([\s\S]*?)\}\s*\.\s*$/.exec(body)?.[1] ?? "";
          tombstoneBody = `${tombstoneBody}\n${insertBlock}`;
          return { ok: true, status: 200, statusText: "OK" } as Response;
        }
        if (method === "PUT") { await tombstonePatchGate; tombstoneBody = body; return { ok: true, status: 201, statusText: "Created" } as Response; }
        return tombstoneBody === null
          ? ({ ok: false, status: 404, statusText: "Not Found" } as Response)
          : ({ ok: true, status: 200, statusText: "OK", text: async () => tombstoneBody as string } as Response);
      }

      throw new Error(`Unexpected request in this test: ${method} ${key}`);
    });

    const removeCall = removeFromCatalog(catalogUri, instanceUri, fetch);
    await waitUntil(() => tombstonePatchCount === 1);

    const addCall = appendToCatalog({
      catalogUri, instanceUri, binaryUri: "https://pod.example/my-app/photo/photo.jpg",
      classUri: "http://schema.org/ImageObject", parentUri: "",
      mediaType: "image/jpeg", byteSize: 100, title: "Summer Photo",
      description: "", modified, publisherWebId, tag, fetch,
    });

    await flushMicrotasks(5);
    releaseTombstonePatch?.();
    const [, addResult] = await Promise.all([removeCall, addCall]);

    expect(addResult.suppressed).toBe(true);
    expect(parseCatalog(catalogBody, catalogUri)).toHaveLength(0);
  });
});

// ─── isFolderEntry ──────────────────────────────────────────────────────────

describe("isFolderEntry", () => {
  const base: Omit<CatalogEntry, "conformsTo"> = {
    uri: "https://pod.example/my-app/documents/",
    title: "Documents", description: "", modified: "", publisher: "",
    mediaType: "", byteSize: 0, accessURL: "",
  };

  it("recognizes an entry using the current Folder type", () => {
    expect(isFolderEntry({ ...base, conformsTo: FOLDER_CLASS_URI })).toBe(true);
  });

  it("also recognizes the older marker folders used before this vocabulary existed, so old pods still list folders correctly", () => {
    expect(isFolderEntry({ ...base, conformsTo: LEGACY_FOLDER_CLASS_URI })).toBe(true);
  });

  it("does not mistake a file's own type for a folder", () => {
    expect(isFolderEntry({ ...base, conformsTo: "http://schema.org/ImageObject" })).toBe(false);
  });
});

// ─── buildEmptyCatalogTurtle ────────────────────────────────────────────────

describe("buildEmptyCatalogTurtle", () => {
  it("gives the empty catalog its own address, so it's understandable even outside its original location", () => {
    const turtle = buildEmptyCatalogTurtle("https://pod.example/catalog.ttl");
    expect(turtle).toContain("@base <https://pod.example/catalog.ttl> .");
  });

  it("marks the empty document as a catalog, and as a Solid.Drive catalog", () => {
    const catalogUri = "https://pod.example/catalog.ttl";
    const store = new N3Store(new N3Parser({ baseIRI: catalogUri }).parse(buildEmptyCatalogTurtle(catalogUri)));
    const catalog = DataFactory.namedNode(catalogUri);
    expect(store.countQuads(catalog, DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"), DataFactory.namedNode("http://www.w3.org/ns/dcat#Catalog"), null)).toBe(1);
    expect(store.countQuads(catalog, DataFactory.namedNode("http://purl.org/dc/terms/conformsTo"), DataFactory.namedNode("https://purl.org/solid-drive/spec"), null)).toBe(1);
    expect(store.size).toBe(2);
  });
});

// ─── setCatalogEntryDescription ────────────────────────────────────────────

describe("setCatalogEntryDescription", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const instanceUri = "https://pod.example/my-app/report/index.ttl";
  const otherUri = "https://pod.example/my-app/other/index.ttl";

  const catalogWith = (description: string) => `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    <${catalogUri}> a dcat:Catalog ; dcat:dataset <${instanceUri}>, <${otherUri}> .
    <${instanceUri}> a dcat:Dataset ; dcterms:title "report.pdf" ${description} ;
      dcat:distribution <${instanceUri}#dist> .
    <${instanceUri}#dist> a dcat:Distribution ; dcat:mediaType "application/pdf" .
    <${otherUri}> a dcat:Dataset ; dcterms:title "other.txt" ; dcterms:description "Other file" .
  `.trim();

  const entry = (turtle: string, uri: string) => parseCatalog(turtle, catalogUri).find((row) => row.uri === uri);
  const descriptionsOf = (turtle: string, uri: string) =>
    new N3Store(new N3Parser({ baseIRI: catalogUri }).parse(turtle))
      .getObjects(uri, "http://purl.org/dc/terms/description", null)
      .map((term) => term.value);

  it("replaces the row's description, so the row reads back with the new text", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: catalogWith(`; dcterms:description "Old text"`) });
    const result = await setCatalogEntryDescription({ catalogUri, instanceUri, description: "New text", fetch });

    expect(result).toEqual({ updated: true });
    expect(entry(putBody(calls), instanceUri)?.description).toBe("New text");
    expect(descriptionsOf(putBody(calls), instanceUri)).toEqual(["New text"]);
  });

  it("replaces every description a row had, not only the first one", async () => {
    const { fetch, calls } = capturingMock({
      status: 200,
      body: catalogWith(`; dcterms:description "One", "Two"`),
    });
    await setCatalogEntryDescription({ catalogUri, instanceUri, description: "Only this", fetch });
    expect(descriptionsOf(putBody(calls), instanceUri)).toEqual(["Only this"]);
  });

  it("adds a description to a row that had none", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: catalogWith("") });
    await setCatalogEntryDescription({ catalogUri, instanceUri, description: "First text", fetch });
    expect(entry(putBody(calls), instanceUri)?.description).toBe("First text");
  });

  it("stores the text without surrounding whitespace", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: catalogWith("") });
    await setCatalogEntryDescription({ catalogUri, instanceUri, description: "  padded  ", fetch });
    expect(descriptionsOf(putBody(calls), instanceUri)).toEqual(["padded"]);
  });

  it("removes the description for a blank text", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: catalogWith(`; dcterms:description "Old text"`) });
    const result = await setCatalogEntryDescription({ catalogUri, instanceUri, description: "   ", fetch });

    expect(result).toEqual({ updated: true });
    expect(descriptionsOf(putBody(calls), instanceUri)).toEqual([]);
  });

  it("leaves every other row and the rest of the row as they were", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: catalogWith(`; dcterms:description "Old text"`) });
    await setCatalogEntryDescription({ catalogUri, instanceUri, description: "New text", fetch });

    const written = putBody(calls);
    expect(entry(written, otherUri)?.description).toBe("Other file");
    expect(entry(written, instanceUri)).toMatchObject({ title: "report.pdf", mediaType: "application/pdf" });
  });

  it("writes nothing and reports it when the catalog does not list the row", async () => {
    const { fetch, calls } = capturingMock({ status: 200, body: catalogWith("") });
    const result = await setCatalogEntryDescription({
      catalogUri,
      instanceUri: "https://pod.example/my-app/gone/index.ttl",
      description: "Late text",
      fetch,
    });

    expect(result).toEqual({ updated: false });
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });

  it("does not create a catalog that does not exist", async () => {
    const { fetch, calls } = capturingMock({ status: 404 });
    const result = await setCatalogEntryDescription({ catalogUri, instanceUri, description: "Text", fetch });

    expect(result).toEqual({ updated: false });
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });

  it("throws when the catalog GET fails for a reason other than 404", async () => {
    const { fetch } = capturingMock({ status: 503 });
    await expect(
      setCatalogEntryDescription({ catalogUri, instanceUri, description: "Text", fetch }),
    ).rejects.toThrow(`Failed to read ${catalogUri}`);
  });

  it("throws when the PUT fails", async () => {
    const { fetch } = capturingMock({ status: 200, body: catalogWith("") }, 403);
    await expect(
      setCatalogEntryDescription({ catalogUri, instanceUri, description: "Text", fetch }),
    ).rejects.toThrow(`Failed to write ${catalogUri}`);
  });
});

// ─── removeFromCatalog ─────────────────────────────────────────────────────

describe("removeFromCatalog", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const instanceUri = "https://pod.example/my-app/photo/index.ttl";
  const keptUri = "https://pod.example/my-app/other/index.ttl";

  const turtleWithBoth = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    <${catalogUri}> dcat:dataset <${instanceUri}>, <${keptUri}> .
    <${instanceUri}> a dcat:Dataset ; dcterms:title "Gone" ; dcat:distribution <${instanceUri}#dist> .
    <${instanceUri}#dist> a dcat:Distribution ; dcat:mediaType "image/jpeg" .
    <${keptUri}> a dcat:Dataset ; dcterms:title "Stays" .
  `.trim();

  function mockWithHead(headStatus: number, getResponse: { status: number; body?: string } = { status: 200, body: turtleWithBoth }) {
    const calls: FetchCall[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({ url: String(url), method, body: typeof init?.body === "string" ? init.body : undefined, contentType: headers?.["Content-Type"] });

      if (method === "HEAD") return { ok: headStatus < 400, status: headStatus } as Response;
      if (method === "PUT") return { ok: true, status: 200 } as Response;
      return { ok: getResponse.status < 400, status: getResponse.status, headers: STRONG_ETAG, text: async () => getResponse.body ?? "" } as Response;
    });
    return { fetch: fetchFn, calls };
  }

  it("does nothing when the catalog does not exist (HEAD 404)", async () => {
    const { fetch, calls } = mockWithHead(404);
    await removeFromCatalog(catalogUri, instanceUri, fetch);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("HEAD");
  });

  it("does nothing when the catalog is gone for good (HEAD 410)", async () => {
    const { fetch, calls } = mockWithHead(410);
    await removeFromCatalog(catalogUri, instanceUri, fetch);
    expect(calls).toHaveLength(1);
  });

  it.each([403, 503])("throws, writing nothing, when the HEAD check answers %i, since the row may still be there", async (status) => {
    const { fetch, calls } = mockWithHead(status);
    await expect(removeFromCatalog(catalogUri, instanceUri, fetch)).rejects.toThrow(`Failed to read ${catalogUri}: ${status}`);
    expect(calls).toHaveLength(1);
  });

  it("removes the dataset via a single GET/PUT round trip after the HEAD check", async () => {
    const { fetch, calls } = mockWithHead(200);
    await removeFromCatalog(catalogUri, instanceUri, fetch);
    expect(calls.map((call) => call.method)).toEqual(["HEAD", "GET", "PUT"]);
  });

  it("drops the target dataset's triples but keeps unrelated entries", async () => {
    const { fetch, calls } = mockWithHead(200);
    await removeFromCatalog(catalogUri, instanceUri, fetch);

    const entries = parseCatalog(putBody(calls), catalogUri);
    expect(entries.map((entry) => entry.title)).toEqual(["Stays"]);
  });

  it("drops the catalog-to-dataset link, the dataset's own triples, and the distribution's triples", async () => {
    const { fetch, calls } = mockWithHead(200);
    await removeFromCatalog(catalogUri, instanceUri, fetch);

    const body = putBody(calls);
    expect(body).not.toContain(instanceUri);
  });

  it("throws when the GET fails for a reason other than 404", async () => {
    const { fetch } = mockWithHead(200, { status: 500 });
    await expect(removeFromCatalog(catalogUri, instanceUri, fetch)).rejects.toThrow(`Failed to read ${catalogUri}`);
  });

  it("throws when the PUT fails", async () => {
    const calls: FetchCall[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: String(url), method });
      if (method === "HEAD") return { ok: true, status: 200 } as Response;
      if (method === "PUT") return { ok: false, status: 500, statusText: "Internal Server Error" } as Response;
      return { ok: true, status: 200, headers: STRONG_ETAG, text: async () => turtleWithBoth } as Response;
    });
    await expect(removeFromCatalog(catalogUri, instanceUri, fetchFn)).rejects.toThrow(`Failed to write ${catalogUri}`);
  });
});

// ─── removeFromCatalog: OR-set tombstoning ─────────────────────────────────

describe("removeFromCatalog: OR-set tombstoning", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const tombstoneLogUri = "https://pod.example/catalog-tombstones.ttl";
  const instanceUri = "https://pod.example/my-app/photo/index.ttl";
  const tag = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

  const turtleWithTag = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    @prefix sdcat: <https://purl.org/solid-drive/catalog#> .
    <${catalogUri}> dcat:dataset <${instanceUri}> .
    <${instanceUri}> a dcat:Dataset ; dcterms:title "Gone" ; sdcat:tag "${tag}" .
  `.trim();

  const turtleWithoutTag = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    <${catalogUri}> dcat:dataset <${instanceUri}> .
    <${instanceUri}> a dcat:Dataset .
  `.trim();

  function mockByUrl(catalogBody: string) {
    const calls: FetchCall[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const key = String(url);
      const method = init?.method ?? "GET";
      calls.push({ url: key, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "HEAD") return { ok: true, status: 200 } as Response;
      if (method === "PUT" || method === "PATCH") return { ok: true, status: 200, statusText: "OK" } as Response;
      if (key === catalogUri) return { ok: true, status: 200, headers: STRONG_ETAG, text: async () => catalogBody } as Response;
      return { ok: false, status: 404, statusText: "Not Found" } as Response;
    });
    return { fetch: fetchFn, calls };
  }

  it("tombstones the removed entry's tag", async () => {
    const { fetch, calls } = mockByUrl(turtleWithTag);
    await removeFromCatalog(catalogUri, instanceUri, fetch);
    const patchCall = calls.find((call) => call.url === tombstoneLogUri && call.method === "PATCH");
    expect(patchCall?.body).toContain(`urn:uuid:${tag}`);
  });

  it("does not touch the tombstone log for an entry that never had a tag", async () => {
    const { fetch, calls } = mockByUrl(turtleWithoutTag);
    await removeFromCatalog(catalogUri, instanceUri, fetch);
    expect(calls.some((call) => call.url === tombstoneLogUri)).toBe(false);
  });
});

// ─── OR-set resurrection prevention (end to end) ───────────────────────────

describe("OR-set resurrection prevention (end to end)", () => {
  /** A fake pod holding two documents by URL, with real GET/HEAD/PUT/PATCH semantics for both. */
  function fakePod() {
    const documents = new Map<string, string>();

    function applyPatch(existing: string, patchBody: string): string {
      const inserted = /solid:inserts\s*\{([\s\S]*?)\}\s*\.\s*$/.exec(patchBody)?.[1] ?? "";
      return `${existing}\n${inserted}`;
    }

    const fetch = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const key = String(url);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";

      if (method === "HEAD") {
        return documents.has(key) ? ({ ok: true, status: 200 } as Response) : ({ ok: false, status: 404 } as Response);
      }
      if (method === "PUT") {
        documents.set(key, body);
        return { ok: true, status: 200, statusText: "OK" } as Response;
      }
      if (method === "PATCH") {
        if (!documents.has(key)) return { ok: false, status: 404, statusText: "Not Found" } as Response;
        documents.set(key, applyPatch(documents.get(key) ?? "", body));
        return { ok: true, status: 200, statusText: "OK" } as Response;
      }
      return documents.has(key)
        ? ({ ok: true, status: 200, statusText: "OK", headers: STRONG_ETAG, text: async () => documents.get(key) ?? "" } as Response)
        : ({ ok: false, status: 404, statusText: "Not Found", text: async () => "" } as Response);
    });

    return { fetch, document: (uri: string) => documents.get(uri) ?? "" };
  }

  it("suppresses a stale re-add of a file that was already deleted, but still allows a genuinely new file", async () => {
    const catalogUri = "https://pod.example/catalog.ttl";
    const instanceUri = "https://pod.example/my-app/photo/index.ttl";
    const uploadArgs = {
      catalogUri, instanceUri,
      binaryUri: "https://pod.example/my-app/photo/photo.jpg",
      classUri: "http://schema.org/ImageObject", parentUri: "",
      mediaType: "image/jpeg", byteSize: 100, title: "Summer Photo",
      description: "", modified: "2026-03-16T00:00:00.000Z",
      publisherWebId: "https://pod.example/profile/card#me",
    };

    const { fetch, document } = fakePod();

    // Device A uploads the file.
    await appendToCatalog({ ...uploadArgs, fetch });
    const [uploaded] = parseCatalog(document(catalogUri), catalogUri);
    const originalTag = uploaded.tag as string;

    // Device B goes offline holding a copy. Device A deletes the file.
    await removeFromCatalog(catalogUri, instanceUri, fetch);
    expect(parseCatalog(document(catalogUri), catalogUri)).toHaveLength(0);

    // Device B reconnects and re-uploads its stale copy, carrying the original tag.
    const staleReupload = await appendToCatalog({ ...uploadArgs, tag: originalTag, fetch });
    expect(staleReupload.suppressed).toBe(true);
    expect(parseCatalog(document(catalogUri), catalogUri)).toHaveLength(0);

    // A genuinely new file, with its own tag, is unaffected.
    const freshUpload = await appendToCatalog({ ...uploadArgs, instanceUri: `${instanceUri}-2`, fetch });
    expect(freshUpload.suppressed).toBe(false);
    expect(parseCatalog(document(catalogUri), catalogUri)).toHaveLength(1);
  });
});

// ─── linkCatalogToProfile ──────────────────────────────────────────────────

describe("linkCatalogToProfile", () => {
  const catalogUri = "https://pod.example/catalog.ttl";
  const webId = "https://pod.example/profile/card#me";

  function mockFetch(status = 200) {
    const calls: FetchCall[] = [];
    const fetchFn = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
        contentType: headers?.["Content-Type"],
      });
      return { ok: status < 400, status, statusText: status < 400 ? "OK" : "Forbidden" } as Response;
    });
    return { fetch: fetchFn, calls };
  }

  it("PATCHes the profile document (fragment stripped from WebID)", async () => {
    const { fetch, calls } = mockFetch();
    await linkCatalogToProfile(catalogUri, webId, fetch);
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toBe("https://pod.example/profile/card");
  });

  it("PATCH uses application/sparql-update content type", async () => {
    const { fetch, calls } = mockFetch();
    await linkCatalogToProfile(catalogUri, webId, fetch);
    expect(calls[0].contentType).toBe("application/sparql-update");
  });

  it("INSERT body contains dcat:catalog pointing to catalog.ttl", async () => {
    const { fetch, calls } = mockFetch();
    await linkCatalogToProfile(catalogUri, webId, fetch);
    const body = calls[0].body ?? "";
    expect(body).toContain("dcat:catalog");
    expect(body).toContain("https://pod.example/catalog.ttl");
  });

  it("states the link about the WebID, the subject resolveCatalogUri reads it back from", async () => {
    const { fetch, calls } = mockFetch();
    await linkCatalogToProfile(catalogUri, webId, fetch);

    const body = calls[0].body ?? "";
    expect(body).toContain(`<${webId}> dcat:catalog <${catalogUri}> .`);
    expect(body).not.toContain("<https://pod.example/profile/card> dcat:catalog");
  });

  it("writes a link that reads back as the profile's catalog", async () => {
    const { fetch, calls } = mockFetch();
    const linked = "https://pod.example/data/my-catalog.ttl";
    await linkCatalogToProfile(linked, webId, fetch);

    // Apply the INSERT DATA block to an empty profile document and read it
    // the way the app does: the WebID's statements in its own document.
    const inserted = /INSERT DATA \{([\s\S]*)\}/.exec(calls[0].body ?? "")?.[1] ?? "";
    const profileDocUri = "https://pod.example/profile/card";
    const store = new N3Store();
    for (const statement of new N3Parser({ baseIRI: profileDocUri }).parse(
      `@prefix dcat: <http://www.w3.org/ns/dcat#> .\n${inserted}`,
    )) {
      store.addQuad(statement.subject, statement.predicate, statement.object, DataFactory.namedNode(profileDocUri));
    }

    const facts = readProfileFacts(store, webId);
    expect(facts?.catalog).toBe(linked);
    expect(resolveCatalogUri(facts, "https://pod.example/")).toBe(linked);
  });

  it("throws when the WebID contains a character that would end the IRI", async () => {
    const { fetch } = mockFetch();
    await expect(linkCatalogToProfile(catalogUri, "https://pod.example/profile/card#me> <urn:x", fetch))
      .rejects.toThrow("Unsafe URI");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("INSERT uses INSERT DATA (not DELETE) — a surgical single-triple patch, not a full rewrite", async () => {
    const { fetch, calls } = mockFetch();
    await linkCatalogToProfile(catalogUri, webId, fetch);
    expect(calls[0].body).toContain("INSERT DATA");
    expect(calls[0].body).not.toContain("DELETE");
    expect(calls).toHaveLength(1);
  });

  it("throws when the profile PATCH fails", async () => {
    const { fetch } = mockFetch(403);
    await expect(linkCatalogToProfile(catalogUri, webId, fetch))
      .rejects.toThrow("Failed to link catalog to profile");
  });

  it("throws when catalogUri contains a '>' character", async () => {
    const { fetch } = mockFetch();
    await expect(linkCatalogToProfile("https://evil.example/><script>", webId, fetch))
      .rejects.toThrow("Unsafe URI");
  });

  it("throws when the WebID's profile document URI contains whitespace", async () => {
    const { fetch } = mockFetch();
    await expect(linkCatalogToProfile(catalogUri, "https://pod.example/my profile/card#me", fetch))
      .rejects.toThrow("Unsafe URI");
  });
});

// ─── parseCatalog ──────────────────────────────────────────────────────────

describe("parseCatalog", () => {
  it("returns empty array for an empty catalog", () => {
    const turtle = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      <> a dcat:Catalog .
    `;
    expect(parseCatalog(turtle, "https://pod.example/catalog.ttl")).toEqual([]);
  });

  it("returns empty array for invalid turtle that causes a parse error", () => {
    const invalidTurtle = "this is not valid turtle {{{ <<< >>>";
    expect(parseCatalog(invalidTurtle, "https://pod.example/catalog.ttl")).toEqual([]);
  });

  it("parses a single entry with a Distribution node", () => {
    const catalogUri = "https://pod.example/my-app/catalog.ttl";
    const instanceUri = "https://pod.example/my-app/photo-jpg/index.ttl";
    const binaryUri = "https://pod.example/my-app/photo-jpg/photo.jpg";

    const turtle = `
    @prefix dcat:    <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    @prefix xsd:     <http://www.w3.org/2001/XMLSchema#> .

    <> a dcat:Catalog .
    <${catalogUri}> dcat:dataset <${instanceUri}> .
    <${instanceUri}> a dcat:Dataset ;
      dcterms:conformsTo <http://schema.org/ImageObject> ;
      dcterms:title "Summer photo" ;
      dcterms:modified "2026-03-16T11:52:13.066Z"^^xsd:dateTime ;
      dcterms:publisher <https://pod.example/profile/card#me> ;
      dcat:distribution <${instanceUri}#dist> .
    <${instanceUri}#dist> a dcat:Distribution ;
      dcat:accessURL <${binaryUri}> ;
      dcat:mediaType "image/jpeg" ;
      dcat:byteSize 4500000 .
    `.trim();

    const entries = parseCatalog(turtle, catalogUri);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      uri: instanceUri,
      conformsTo: "http://schema.org/ImageObject",
      title: "Summer photo",
      description: "",
      modified: "2026-03-16T11:52:13.066Z",
      publisher: "https://pod.example/profile/card#me",
      mediaType: "image/jpeg",
      byteSize: 4500000,
      accessURL: binaryUri,
      parentUri: "",
    });
  });

  it("parses a document entry with schema:TextDigitalDocument", () => {
    const catalogUri = "https://pod.example/my-app/catalog.ttl";
    const instanceUri = "https://pod.example/my-app/report/index.ttl";

    const turtle = `
    @prefix dcat:    <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    @prefix xsd:     <http://www.w3.org/2001/XMLSchema#> .

    <${catalogUri}> dcat:dataset <${instanceUri}> .
    <${instanceUri}> a dcat:Dataset ;
      dcterms:conformsTo <http://schema.org/TextDigitalDocument> ;
      dcterms:title "Q1 Report" ;
      dcterms:description "Quarterly financial summary" ;
      dcterms:modified "2026-03-01T00:00:00.000Z"^^xsd:dateTime ;
      dcterms:publisher <https://pod.example/profile/card#me> ;
      dcat:distribution <${instanceUri}#dist> .
    <${instanceUri}#dist> a dcat:Distribution ;
      dcat:accessURL <https://pod.example/my-app/report/report.pdf> ;
      dcat:mediaType "application/pdf" ;
      dcat:byteSize 512000 .
    `.trim();

    const entries = parseCatalog(turtle, catalogUri);
    expect(entries[0].conformsTo).toBe("http://schema.org/TextDigitalDocument");
    expect(entries[0].description).toBe("Quarterly financial summary");
  });

  it("returns zero byteSize and empty strings for missing optional properties", () => {
    const catalogUri = "https://pod.example/my-app/catalog.ttl";
    const instanceUri = "https://pod.example/my-app/file/index.ttl";
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    <${catalogUri}> dcat:dataset <${instanceUri}> .
    <${instanceUri}> a dcat:Dataset .
    `.trim();
    const entries = parseCatalog(turtle, catalogUri);
    expect(entries).toHaveLength(1);
    expect(entries[0].byteSize).toBe(0);
    expect(entries[0].mediaType).toBe("");
    expect(entries[0].conformsTo).toBe("");
    expect(entries[0].description).toBe("");
    expect(entries[0].accessURL).toBe("");
    expect(entries[0].parentUri).toBe("");
  });

  it("parses catalog with baseUri parameter for resolving relative URIs", () => {
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    <https://pod.example/my-app/catalog.ttl> dcat:dataset <https://pod.example/my-app/entry/index.ttl> .
    <https://pod.example/my-app/entry/index.ttl> a dcat:Dataset ;
       dcterms:title "Relative Entry" .
    `.trim();
    const entries = parseCatalog(turtle, "https://pod.example/my-app/catalog.ttl");
    expect(entries).toHaveLength(1);
    expect(entries[0].uri).toBe("https://pod.example/my-app/entry/index.ttl");
    expect(entries[0].title).toBe("Relative Entry");
  });

  it("excludes internal shared-catalog and system files from the entries", () => {
    const sharedHelperUri =
      "https://pod.example/my-solid-app/.shared-https%3A%2F%2Fcontact.example%2Fprofile%2Fcard.ttl";
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    <https://pod.example/my-solid-app/catalog.ttl> dcat:dataset
      <https://pod.example/my-solid-app/photo/index.ttl> ,
      <${sharedHelperUri}> ,
      <https://pod.example/my-solid-app/catalog.ttl> .
    <https://pod.example/my-solid-app/photo/index.ttl> a dcat:Dataset ;
       dcterms:title "Photo" .
    <${sharedHelperUri}> a dcat:Dataset ;
       dcterms:title "Internal" .
    <https://pod.example/my-solid-app/catalog.ttl> a dcat:Dataset ;
       dcterms:title "Catalog" .
    `.trim();
    const entries = parseCatalog(turtle, "https://pod.example/my-solid-app/catalog.ttl");
    expect(entries.map((entry) => entry.title)).toEqual(["Photo"]);
  });

  it("drops a conformsTo that points at a pod .ttl file instead of a real class", () => {
    const sharedHelperUri =
      "https://pod.example/my-solid-app/.shared-https%3A%2F%2Fcontact.example%2Fprofile%2Fcard.ttl";
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    <https://pod.example/my-solid-app/catalog.ttl> dcat:dataset
      <https://pod.example/my-solid-app/poster/index.ttl> .
    <https://pod.example/my-solid-app/poster/index.ttl> a dcat:Dataset ;
       dcterms:title "Poster" ;
       dcterms:conformsTo <${sharedHelperUri}> .
    `.trim();
    const [entry] = parseCatalog(turtle, "https://pod.example/my-solid-app/catalog.ttl");
    expect(entry.title).toBe("Poster");
    expect(entry.conformsTo).toBe("");
  });

  it("keeps a real schema.org conformsTo class", () => {
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    <https://pod.example/my-solid-app/catalog.ttl> dcat:dataset
      <https://pod.example/my-solid-app/photo/index.ttl> .
    <https://pod.example/my-solid-app/photo/index.ttl> a dcat:Dataset ;
       dcterms:conformsTo <http://schema.org/ImageObject> .
    `.trim();
    const [entry] = parseCatalog(turtle, "https://pod.example/my-solid-app/catalog.ttl");
    expect(entry.conformsTo).toBe("http://schema.org/ImageObject");
  });

  it("reads a folder entry correctly, including which folder it lives in", () => {
    const catalogUri = "https://pod.example/my-app/catalog.ttl";
    const folderUri = "https://pod.example/my-app/documents/";
    const parentUri = "https://pod.example/my-app/";
    const turtle = `
    @prefix dcat:    <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
    @prefix xsd:     <http://www.w3.org/2001/XMLSchema#> .
    @prefix sd:      <${FOLDER_CLASS_URI.slice(0, -"Folder".length)}> .

    <${catalogUri}> dcat:dataset <${folderUri}> .
    <${folderUri}> a dcat:Dataset, sd:Folder ;
      dcterms:conformsTo <${FOLDER_CLASS_URI}> ;
      dcterms:title "Documents" ;
      dcterms:modified "2026-03-16T11:52:13.066Z"^^xsd:dateTime ;
      dcterms:publisher <https://pod.example/profile/card#me> ;
      sd:hasParent <${parentUri}> .
    `.trim();

    const [entry] = parseCatalog(turtle, catalogUri);
    expect(entry).toMatchObject({
      uri: folderUri,
      conformsTo: FOLDER_CLASS_URI,
      title: "Documents",
      mediaType: "",
      byteSize: 0,
      accessURL: "",
      parentUri,
    });
  });

  it("reads the storage root as having no parent folder", () => {
    const catalogUri = "https://pod.example/catalog.ttl";
    const storageRootUri = "https://pod.example/";
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .

    <${catalogUri}> dcat:dataset <${storageRootUri}> .
    <${storageRootUri}> a dcat:Dataset, <${FOLDER_CLASS_URI.slice(0, -"Folder".length)}Folder> ;
      dcterms:conformsTo <${FOLDER_CLASS_URI}> ;
      dcterms:publisher <https://pod.example/profile/card#me> .
    `.trim();

    const [entry] = parseCatalog(turtle, catalogUri);
    expect(entry.parentUri).toBe("");
  });
});

// ─── parseCatalogRecovering ─────────────────────────────────────────────────

describe("parseCatalogRecovering", () => {
  const catalogUri = "https://pod.example/catalog.ttl";

  it("returns the same entries as parseCatalog, with error: null, for well-formed turtle", () => {
    const instanceUri = "https://pod.example/report/index.ttl";
    const turtle = `
    @prefix dcat: <http://www.w3.org/ns/dcat#> .
    @prefix dcterms: <http://purl.org/dc/terms/> .

    <${catalogUri}> dcat:dataset <${instanceUri}> .
    <${instanceUri}> a dcat:Dataset ;
      dcterms:title "Report" .
    `.trim();

    expect(parseCatalogRecovering(turtle, catalogUri)).toEqual({
      entries: parseCatalog(turtle, catalogUri),
      error: null,
    });
  });

  it("recovers every entry that appears before a corrupted tail, and reports the error naming the document", () => {
    const goodUri = "https://pod.example/report/index.ttl";
    const turtle = [
      "@prefix dcat: <http://www.w3.org/ns/dcat#> .",
      "@prefix dcterms: <http://purl.org/dc/terms/> .",
      "",
      `<${catalogUri}> dcat:dataset <${goodUri}> .`,
      `<${goodUri}> a dcat:Dataset ;`,
      '  dcterms:title "Report" .',
      "",
      "this is not valid turtle {{{ <<< >>>",
    ].join("\n");

    const result = parseCatalogRecovering(turtle, catalogUri);

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ uri: goodUri, title: "Report" });
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toContain(catalogUri);
  });

  it("returns no entries and a wrapped error when nothing in the document is recoverable", () => {
    const invalidTurtle = "this is not valid turtle {{{ <<< >>>";

    const result = parseCatalogRecovering(invalidTurtle, catalogUri);

    expect(result.entries).toEqual([]);
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toContain(catalogUri);
  });
});

// ─── getFileTypeLabel ─────────────────────────────────────────────────────────

describe("getFileTypeLabel", () => {
  it("returns labels derived from TBox ontology for known schema.org URIs", () => {
    // Labels now come from the TBox TTL file (rdfs:label)
    // These are the default fallback labels when TBox isn't loaded
    expect(getFileTypeLabel("http://schema.org/ImageObject")).toBe("Image");
    expect(getFileTypeLabel("http://schema.org/VideoObject")).toBe("Video");
    expect(getFileTypeLabel("http://schema.org/AudioObject")).toBe("Audio");
    expect(getFileTypeLabel("http://schema.org/TextDigitalDocument")).toBe("Text digital document");
    expect(getFileTypeLabel("http://schema.org/SpreadsheetDigitalDocument")).toBe("Spreadsheet digital document");
    expect(getFileTypeLabel("http://schema.org/DigitalDocument")).toBe("Digital document");
  });

  it("returns the label when looked up by local ID string", () => {
    expect(getFileTypeLabel("ImageObject")).toBe("Image");
    expect(getFileTypeLabel("TextDigitalDocument")).toBe("Text digital document");
    expect(getFileTypeLabel("SpreadsheetDigitalDocument")).toBe("Spreadsheet digital document");
  });

  it("falls back to the local name for unknown URIs", () => {
    expect(getFileTypeLabel("https://example.com/ontology#CustomType")).toBe("CustomType");
  });

  it("falls back to the full string when no local name can be extracted", () => {
    expect(getFileTypeLabel("just-a-string")).toBe("just-a-string");
  });
});

// ─── resolveCatalogUri ─────────────────────────────────────────────────────

describe("resolveCatalogUri", () => {
  it("returns undefined when storageRoot is empty", () => {
    expect(resolveCatalogUri(undefined, "")).toBeUndefined();
  });

  it("returns undefined when storageRoot is undefined", () => {
    expect(resolveCatalogUri(undefined, undefined)).toBeUndefined();
  });

  it("falls back to storageRoot/catalog.ttl when profile has no catalog", () => {
    expect(resolveCatalogUri(undefined, "https://pod.example/"))
      .toBe("https://pod.example/catalog.ttl");
  });

  const profileLinking = (catalog: string | undefined): ProfileFacts => ({
    webId: "https://pod.example/profile/card#me",
    documentUri: "https://pod.example/profile/card",
    knows: [],
    storage: ["https://pod.example/"],
    catalog,
  });

  it("uses the catalog URI from the profile when it lies inside the storage root", () => {
    expect(resolveCatalogUri(profileLinking("https://pod.example/my-catalog.ttl"), "https://pod.example/"))
      .toBe("https://pod.example/my-catalog.ttl");
    expect(resolveCatalogUri(profileLinking("https://pod.example/alice/data/catalog.ttl"), "https://pod.example/alice/"))
      .toBe("https://pod.example/alice/data/catalog.ttl");
  });

  it("falls back to storageRoot/catalog.ttl when the profile links no catalog", () => {
    expect(resolveCatalogUri(profileLinking(undefined), "https://pod.example/"))
      .toBe("https://pod.example/catalog.ttl");
  });

  it("ignores a profile catalog on another origin", () => {
    expect(resolveCatalogUri(profileLinking("https://other.example/shared-catalog.ttl"), "https://pod.example/"))
      .toBe("https://pod.example/catalog.ttl");
  });

  it("ignores a profile catalog in another Pod of the same server", () => {
    expect(resolveCatalogUri(profileLinking("https://pod.example/bob/catalog.ttl"), "https://pod.example/alice/"))
      .toBe("https://pod.example/alice/catalog.ttl");
    expect(resolveCatalogUri(profileLinking("https://pod.example/alice2/catalog.ttl"), "https://pod.example/alice/"))
      .toBe("https://pod.example/alice/catalog.ttl");
  });

  it("ignores a profile catalog that leaves the storage root through dot segments", () => {
    expect(resolveCatalogUri(profileLinking("https://pod.example/alice/../bob/catalog.ttl"), "https://pod.example/alice/"))
      .toBe("https://pod.example/alice/catalog.ttl");
    expect(resolveCatalogUri(profileLinking("https://pod.example/alice/%2e%2e/bob/catalog.ttl"), "https://pod.example/alice/"))
      .toBe("https://pod.example/alice/catalog.ttl");
  });

  it("ignores a profile catalog that is not an http(s) URL", () => {
    expect(resolveCatalogUri(profileLinking("urn:uuid:9f1c"), "https://pod.example/"))
      .toBe("https://pod.example/catalog.ttl");
  });

  it("returns undefined without a storage root even when the profile links a catalog", () => {
    expect(resolveCatalogUri(profileLinking("https://pod.example/my-catalog.ttl"), undefined)).toBeUndefined();
  });
});

describe("readCatalog: a Pod that cannot be reached", () => {
  const CATALOG = "https://pod.example/catalog.ttl";
  const answer = (status: number) => vi.fn(async () => new Response(null, { status, statusText: "Error" }));

  it("says the Pod could not be reached when the request fails", async () => {
    const read = await readCatalog(CATALOG, vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    expect(read.failure).toBe("unreadable");
    expect(read.unreachable).toBe(true);
  });

  it.each([500, 502, 503])("says the Pod could not be reached when the server answers %s", async (status) => {
    const read = await readCatalog(CATALOG, answer(status));
    expect(read.failure).toBe("unreadable");
    expect(read.unreachable).toBe(true);
  });

  it.each([401, 403])("does not when the server refuses the request with %s", async (status) => {
    const read = await readCatalog(CATALOG, answer(status));
    expect(read.failure).toBe("unreadable");
    expect(read.unreachable).toBeUndefined();
  });

  it("does not for a catalog that is not there", async () => {
    const read = await readCatalog(CATALOG, answer(404));
    expect(read.exists).toBe(false);
    expect(read.unreachable).toBeUndefined();
  });
});
