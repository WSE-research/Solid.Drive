import { describe, it, expect, vi } from "vitest";
import { Store, DataFactory, Parser } from "n3";
import { RDF_NAMESPACES } from "@/config";
import { readFileMetadata, readResourceModified, setFileDescription } from "../fileMetadata-file/fileMetadata";

const { namedNode, literal, quad } = DataFactory;

const SCHEMA = "http://schema.org/";
const INDEX = "https://alice.example/my-solid-app/report/index.ttl";
const OTHER_DOC = "https://other.example/profile";
const FOLDER = "https://alice.example/my-solid-app/photos/";

/** Adds `<subject> <predicate> <object>` to the graph of `document`. */
function state(store: Store, document: string, subject: string, predicate: string, object: string | ReturnType<typeof literal>) {
  store.addQuad(
    quad(
      namedNode(subject),
      namedNode(predicate),
      typeof object === "string" ? namedNode(object) : object,
      namedNode(document),
    ),
  );
}

describe("readFileMetadata", () => {
  it("returns undefined without a metadata URI or for one that is not an http(s) URL", () => {
    expect(readFileMetadata(new Store(), undefined)).toBeUndefined();
    expect(readFileMetadata(new Store(), null)).toBeUndefined();
    expect(readFileMetadata(new Store(), "")).toBeUndefined();
    expect(readFileMetadata(new Store(), "urn:uuid:1234")).toBeUndefined();
  });

  it("returns metadata without any field while the document is not loaded", () => {
    expect(readFileMetadata(new Store(), INDEX)).toEqual({
      metadataUri: INDEX,
      name: undefined,
      description: undefined,
      encodingFormat: undefined,
      contentSize: undefined,
      uploadDate: undefined,
      dateModified: undefined,
      publisher: undefined,
      isPartOf: undefined,
    });
  });

  it("reads every field a file card uses from the file's own metadata document", () => {
    const store = new Store();
    state(store, INDEX, INDEX, `${SCHEMA}name`, literal("report.pdf"));
    state(store, INDEX, INDEX, `${SCHEMA}description`, literal("Quarterly report"));
    state(store, INDEX, INDEX, `${SCHEMA}encodingFormat`, literal("application/pdf"));
    state(store, INDEX, INDEX, `${SCHEMA}contentSize`, literal("1000"));
    state(store, INDEX, INDEX, `${SCHEMA}uploadDate`, literal("2026-01-01T00:00:00Z"));
    state(store, INDEX, INDEX, `${SCHEMA}dateModified`, literal("2026-02-01T00:00:00Z"));
    state(store, INDEX, INDEX, `${SCHEMA}publisher`, "https://alice.example/profile/card#me");
    state(store, INDEX, INDEX, `${SCHEMA}isPartOf`, "https://alice.example/my-solid-app/");

    expect(readFileMetadata(store, INDEX)).toEqual({
      metadataUri: INDEX,
      name: "report.pdf",
      description: "Quarterly report",
      encodingFormat: "application/pdf",
      contentSize: "1000",
      uploadDate: "2026-01-01T00:00:00Z",
      dateModified: "2026-02-01T00:00:00Z",
      publisher: "https://alice.example/profile/card#me",
      isPartOf: "https://alice.example/my-solid-app/",
    });
  });

  it("ignores every statement another document makes about the file", () => {
    const store = new Store();
    state(store, INDEX, INDEX, `${SCHEMA}name`, literal("report.pdf"));
    state(store, INDEX, INDEX, `${SCHEMA}encodingFormat`, literal("application/pdf"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}name`, literal("invoice.html"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}encodingFormat`, literal("text/html"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}description`, literal("planted description"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}contentSize`, literal("1"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}uploadDate`, literal("1999-01-01T00:00:00Z"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}dateModified`, literal("1999-01-01T00:00:00Z"));
    state(store, OTHER_DOC, INDEX, `${SCHEMA}publisher`, "https://other.example/profile#me");
    state(store, OTHER_DOC, INDEX, `${SCHEMA}isPartOf`, "https://other.example/files/");

    const metadata = readFileMetadata(store, INDEX);

    expect(metadata?.name).toBe("report.pdf");
    expect(metadata?.encodingFormat).toBe("application/pdf");
    expect(metadata?.description).toBeUndefined();
    expect(metadata?.contentSize).toBeUndefined();
    expect(metadata?.uploadDate).toBeUndefined();
    expect(metadata?.dateModified).toBeUndefined();
    expect(metadata?.publisher).toBeUndefined();
    expect(metadata?.isPartOf).toBeUndefined();
  });

  it("accepts only literals for text fields and only IRIs for publisher and isPartOf", () => {
    const store = new Store();
    state(store, INDEX, INDEX, `${SCHEMA}name`, "https://alice.example/a-name");
    state(store, INDEX, INDEX, `${SCHEMA}publisher`, literal("https://alice.example/profile/card#me"));
    state(store, INDEX, INDEX, `${SCHEMA}isPartOf`, literal("https://alice.example/my-solid-app/"));

    const metadata = readFileMetadata(store, INDEX);

    expect(metadata?.name).toBeUndefined();
    expect(metadata?.publisher).toBeUndefined();
    expect(metadata?.isPartOf).toBeUndefined();
  });

  it("takes the first value of a field that is stated more than once", () => {
    const store = new Store();
    state(store, INDEX, INDEX, `${SCHEMA}name`, literal("report.pdf"));
    state(store, INDEX, INDEX, `${SCHEMA}name`, literal("report (copy).pdf"));
    expect(readFileMetadata(store, INDEX)?.name).toBe("report.pdf");
  });
});

describe("readResourceModified", () => {
  function folderStating(predicate: string, value: string): Store {
    const store = new Store();
    state(store, FOLDER, FOLDER, predicate, literal(value));
    return store;
  }

  it("reads dcterms:modified as an ISO timestamp", () => {
    const store = folderStating(`${RDF_NAMESPACES.DCTERMS}modified`, "2026-05-01T12:00:00Z");
    expect(readResourceModified(store, FOLDER)).toBe("2026-05-01T12:00:00Z");
  });

  it("falls back to POSIX mtime (unix seconds) converted to ISO", () => {
    const store = folderStating(`${RDF_NAMESPACES.POSIX}mtime`, "1700000000");
    expect(readResourceModified(store, FOLDER)).toBe(new Date(1700000000 * 1000).toISOString());
  });

  it("prefers dcterms:modified over mtime when both are present", () => {
    const store = folderStating(`${RDF_NAMESPACES.DCTERMS}modified`, "2026-05-01T12:00:00Z");
    state(store, FOLDER, FOLDER, `${RDF_NAMESPACES.POSIX}mtime`, literal("1700000000"));
    expect(readResourceModified(store, FOLDER)).toBe("2026-05-01T12:00:00Z");
  });

  it("returns undefined when the resource has no modified metadata", () => {
    expect(readResourceModified(new Store(), FOLDER)).toBeUndefined();
  });

  it("returns undefined when mtime is not a number", () => {
    const store = folderStating(`${RDF_NAMESPACES.POSIX}mtime`, "not-a-number");
    expect(readResourceModified(store, FOLDER)).toBeUndefined();
  });

  it("returns undefined without a resource URI", () => {
    expect(readResourceModified(new Store(), undefined)).toBeUndefined();
    expect(readResourceModified(new Store(), null)).toBeUndefined();
  });

  it("ignores a date another document, or the default graph, states for the resource", () => {
    const store = new Store();
    state(store, OTHER_DOC, FOLDER, `${RDF_NAMESPACES.DCTERMS}modified`, literal("1999-01-01T00:00:00Z"));
    state(store, OTHER_DOC, FOLDER, `${RDF_NAMESPACES.POSIX}mtime`, literal("1"));
    store.addQuad(quad(namedNode(FOLDER), namedNode(`${RDF_NAMESPACES.DCTERMS}modified`), literal("1999-01-01T00:00:00Z")));
    expect(readResourceModified(store, FOLDER)).toBeUndefined();

    state(store, FOLDER, FOLDER, `${RDF_NAMESPACES.DCTERMS}modified`, literal("2026-05-01T12:00:00Z"));
    expect(readResourceModified(store, FOLDER)).toBe("2026-05-01T12:00:00Z");
  });
});

describe("setFileDescription", () => {
  const indexWith = (description: string) => `
    @prefix schema: <http://schema.org/> .
    <${INDEX}> schema:name "report.pdf" ; schema:contentSize "10" ${description} .
  `;

  interface Request {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: string;
  }

  /**
   * One stored document. GET carries a strong ETag and, for `acceptsN3Patch`,
   * `Accept-Patch: text/n3`; PUT replaces the document unless `putStatus`
   * says otherwise; PATCH is answered 205 without applying it.
   */
  function pod(document: string | null, options: { acceptsN3Patch?: boolean; getStatus?: number; putStatus?: number } = {}) {
    let stored = document;
    const requests: Request[] = [];
    const fetch = vi.fn(async (input: RequestInfo, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ method, url: String(input), headers, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "GET") {
        if (options.getStatus) return new Response(null, { status: options.getStatus });
        if (stored === null) return new Response(null, { status: 404 });
        const responseHeaders: Record<string, string> = { "Content-Type": "text/turtle", ETag: '"v1"' };
        if (options.acceptsN3Patch) responseHeaders["Accept-Patch"] = "text/n3";
        return new Response(stored, { status: 200, headers: responseHeaders });
      }
      if (method === "PUT") {
        if (options.putStatus) return new Response(null, { status: options.putStatus });
        stored = String(init?.body);
        return new Response(null, { status: 205 });
      }
      return new Response(null, { status: 205 });
    });
    return { fetch, requests, document: () => stored ?? "" };
  }

  const objects = (turtle: string, predicate: string) =>
    new Store(new Parser({ baseIRI: INDEX }).parse(turtle)).getObjects(INDEX, predicate, null).map((term) => term.value);

  it("replaces the description in the file's own index.ttl and keeps its other statements", async () => {
    const { fetch, document } = pod(indexWith(`; schema:description "Old text"`));
    const result = await setFileDescription({ metadataUri: INDEX, description: "New text", fetch });

    expect(result).toEqual({ updated: true });
    expect(objects(document(), `${SCHEMA}description`)).toEqual(["New text"]);
    expect(objects(document(), `${SCHEMA}name`)).toEqual(["report.pdf"]);
    expect(objects(document(), `${SCHEMA}contentSize`)).toEqual(["10"]);
  });

  it("replaces every description the document states, so exactly one is left", async () => {
    const { fetch, document } = pod(indexWith(`; schema:description "One", "Two"`));
    await setFileDescription({ metadataUri: INDEX, description: "Only this", fetch });
    expect(objects(document(), `${SCHEMA}description`)).toEqual(["Only this"]);
  });

  it("adds a description to a document that had none, without surrounding whitespace", async () => {
    const { fetch, document } = pod(indexWith(""));
    await setFileDescription({ metadataUri: INDEX, description: "  First text  ", fetch });
    expect(objects(document(), `${SCHEMA}description`)).toEqual(["First text"]);
  });

  it("removes the description for a blank text", async () => {
    const { fetch, document } = pod(indexWith(`; schema:description "Old text"`));
    const result = await setFileDescription({ metadataUri: INDEX, description: "  ", fetch });

    expect(result).toEqual({ updated: true });
    expect(objects(document(), `${SCHEMA}description`)).toEqual([]);
    expect(objects(document(), `${SCHEMA}name`)).toEqual(["report.pdf"]);
  });

  it("writes only to the metadata document, conditioned on the version it read", async () => {
    const { fetch, requests } = pod(indexWith(`; schema:description "Old text"`));
    await setFileDescription({ metadataUri: INDEX, description: "New text", fetch });

    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([`GET ${INDEX}`, `PUT ${INDEX}`]);
    expect(requests[1].headers["If-Match"]).toBe('"v1"');
  });

  it("sends only the change as an N3 Patch when the server takes one", async () => {
    const { fetch, requests } = pod(indexWith(`; schema:description "Old text"`), { acceptsN3Patch: true });
    await setFileDescription({ metadataUri: INDEX, description: "New text", fetch });

    expect(requests.map((request) => request.method)).toEqual(["GET", "PATCH"]);
    const patch = requests[1].body ?? "";
    expect(patch).toMatch(/solid:deletes \{[^}]*"Old text"[^}]*\}/);
    expect(patch).toMatch(/solid:inserts \{[^}]*"New text"[^}]*\}/);
    expect(patch).not.toContain("report.pdf");
  });

  it("does not create a metadata document that does not exist", async () => {
    const { fetch, requests } = pod(null);
    const result = await setFileDescription({ metadataUri: INDEX, description: "Text", fetch });

    expect(result).toEqual({ updated: false });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("leaves a document alone that says nothing about the file", async () => {
    const { fetch, requests } = pod(`<https://alice.example/elsewhere/index.ttl> <${SCHEMA}name> "other" .`);
    const result = await setFileDescription({ metadataUri: INDEX, description: "Text", fetch });

    expect(result).toEqual({ updated: false });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("throws, writing nothing, when the document does not parse", async () => {
    const { fetch, requests } = pod(`<${INDEX}> <${SCHEMA}name> "unterminated .`);
    await expect(setFileDescription({ metadataUri: INDEX, description: "Text", fetch })).rejects.toThrow();
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("throws when the document cannot be read", async () => {
    const { fetch } = pod(indexWith(""), { getStatus: 403 });
    await expect(setFileDescription({ metadataUri: INDEX, description: "Text", fetch })).rejects.toThrow(`Failed to read ${INDEX}`);
  });

  it("throws when the document cannot be written", async () => {
    const { fetch } = pod(indexWith(""), { putStatus: 403 });
    await expect(setFileDescription({ metadataUri: INDEX, description: "Text", fetch })).rejects.toThrow(`Failed to write ${INDEX}`);
  });
});
