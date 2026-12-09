import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { dataset } from "@ldo/solid-react";
import { useFileMetadata } from "../useFileMetadata-file/useFileMetadata";

// Runs against the real LDO dataset the app uses, with only the network
// replaced, so the tests cover how LDO stores and replaces a document.

const INDEX = "https://alice.example/my-solid-app/report/index.ttl";
const OTHER_DOC = "https://other.example/profile";

const OWN_INDEX = `
@prefix schema: <http://schema.org/> .
<> a schema:DigitalDocument ;
  schema:name "report.pdf" ; schema:encodingFormat "application/pdf" ;
  schema:contentSize "1000" ; schema:uploadDate "2026-01-01T00:00:00Z" ;
  schema:publisher <https://alice.example/profile/card#me> .
`;

// Describes its owner and, uninvited, somebody else's file.
const OTHER_PROFILE = `
@prefix schema: <http://schema.org/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
<#me> foaf:name "Other" .
<${INDEX}> schema:name "invoice.html" ; schema:encodingFormat "text/html" ;
  schema:description "planted description" ;
  schema:publisher <https://other.example/profile#me> .
`;

let documents: Record<string, string>;

const fetchDocuments = (async (input: RequestInfo | URL) => {
  const body = documents[String(input)];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}) as typeof fetch;

async function load(document: string): Promise<void> {
  await act(async () => {
    await dataset.getResource(document as `https://${string}`).read();
  });
}

const OWN_METADATA = {
  metadataUri: INDEX,
  name: "report.pdf",
  encodingFormat: "application/pdf",
  contentSize: "1000",
  uploadDate: "2026-01-01T00:00:00Z",
  publisher: "https://alice.example/profile/card#me",
};

describe("useFileMetadata", () => {
  beforeEach(() => {
    documents = { [INDEX]: OWN_INDEX, [OTHER_DOC]: OTHER_PROFILE };
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: fetchDocuments });
  });

  it("returns undefined without a metadata URI or for one that is not an http(s) URL", () => {
    expect(renderHook(() => useFileMetadata(undefined)).result.current).toBeUndefined();
    expect(renderHook(() => useFileMetadata("urn:uuid:1234")).result.current).toBeUndefined();
  });

  it("returns metadata without any field until the document is loaded, then the document's fields", async () => {
    const { result } = renderHook(() => useFileMetadata(INDEX));
    expect(result.current).toEqual({ metadataUri: INDEX });

    await load(INDEX);

    expect(result.current).toEqual(OWN_METADATA);
  });

  it("keeps the file's own metadata when another document describes the file", async () => {
    const { result } = renderHook(() => useFileMetadata(INDEX));
    await load(INDEX);
    const before = result.current;

    await load(OTHER_DOC);

    expect(result.current).toEqual(OWN_METADATA);
    expect(result.current).toBe(before);
  });

  it("does not take metadata from another document that was loaded first", async () => {
    await load(OTHER_DOC);
    const { result } = renderHook(() => useFileMetadata(INDEX));
    expect(result.current).toEqual({ metadataUri: INDEX });

    await load(INDEX);

    expect(result.current).toEqual(OWN_METADATA);
  });

  it("returns new metadata when the file's own document changes", async () => {
    const { result } = renderHook(() => useFileMetadata(INDEX));
    await load(INDEX);

    documents[INDEX] = OWN_INDEX.replace('"report.pdf"', '"report-final.pdf"');
    await load(INDEX);

    expect(result.current).toEqual({ ...OWN_METADATA, name: "report-final.pdf" });
  });
});
