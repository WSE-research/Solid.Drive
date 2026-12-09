/**
 * Runs the file metadata reader against the real LDO dataset, loaded the
 * way the app loads documents: what is known about a file comes from the
 * file's own `index.ttl`, whatever other documents are loaded and in
 * whatever order.
 */
import { describe, it, expect } from "vitest";
import { createSolidLdoDataset } from "@ldo/connected-solid";
import { DataFactory } from "n3";
import { readFileMetadata, readResourceModified } from "../fileMetadata-file/fileMetadata";

const { namedNode } = DataFactory;

const CONTAINER = "https://alice.example/my-solid-app/report/";
const INDEX = `${CONTAINER}index.ttl`;
const OTHER_DOC = "https://other.example/profile";

const SCHEMA_NAME = namedNode("http://schema.org/name");

const DOCUMENTS: Record<string, string> = {
  [INDEX]: `
@prefix schema: <http://schema.org/> .
<> a schema:DigitalDocument ;
  schema:name "report.pdf" ; schema:encodingFormat "application/pdf" ;
  schema:contentSize "1000" ; schema:uploadDate "2026-01-01T00:00:00Z" ;
  schema:publisher <https://alice.example/profile/card#me> .
`,
  [CONTAINER]: `
@prefix ldp: <http://www.w3.org/ns/ldp#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
<> a ldp:Container ; dcterms:modified "2026-03-01T00:00:00Z" ; ldp:contains <index.ttl>, <report.pdf> .
`,
  // A profile the app loads to show a name. Besides describing its owner,
  // it describes somebody else's file and folder.
  [OTHER_DOC]: `
@prefix schema: <http://schema.org/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix dcterms: <http://purl.org/dc/terms/> .
<#me> foaf:name "Other" .
<${INDEX}> schema:name "invoice.html" ; schema:encodingFormat "text/html" ;
  schema:description "planted description" ; schema:contentSize "1" ;
  schema:dateModified "1999-01-01T00:00:00Z" ;
  schema:isPartOf <https://other.example/files/> ;
  schema:publisher <https://other.example/profile#me> .
<${CONTAINER}> dcterms:modified "1999-01-01T00:00:00Z" .
`,
};

async function loadedDataset(...documents: string[]) {
  const dataset = createSolidLdoDataset();
  dataset.setContext("solid", {
    fetch: (async (input: RequestInfo | URL) => {
      const body = DOCUMENTS[String(input)];
      if (body === undefined) return new Response("", { status: 404 });
      return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
    }) as typeof fetch,
  });
  for (const document of documents) {
    await dataset.getResource(document as `https://${string}`).read();
  }
  return dataset;
}

const OWN_METADATA = {
  metadataUri: INDEX,
  name: "report.pdf",
  description: undefined,
  encodingFormat: "application/pdf",
  contentSize: "1000",
  uploadDate: "2026-01-01T00:00:00Z",
  dateModified: undefined,
  publisher: "https://alice.example/profile/card#me",
  isPartOf: undefined,
};

describe("file metadata in a dataset that holds documents from several origins", () => {
  it.each([
    ["the file's own index.ttl first", [INDEX, OTHER_DOC]],
    ["the other document first", [OTHER_DOC, INDEX]],
  ])("name, type, size, dates and publisher come from the file's own index.ttl (%s)", async (_order, documents) => {
    const dataset = await loadedDataset(...documents);

    // The statements about the file are in the dataset: a read that
    // ignores graphs would return them.
    const names = dataset.match(namedNode(INDEX), SCHEMA_NAME, null, null).toArray();
    expect(names.map((statement) => statement.graph.value).sort()).toEqual([INDEX, OTHER_DOC].sort());

    expect(readFileMetadata(dataset, INDEX)).toEqual(OWN_METADATA);
  });

  it("nothing is known about a file while only another document describes it", async () => {
    const dataset = await loadedDataset(OTHER_DOC);
    expect(readFileMetadata(dataset, INDEX)).toEqual({
      ...OWN_METADATA,
      name: undefined,
      encodingFormat: undefined,
      contentSize: undefined,
      uploadDate: undefined,
      publisher: undefined,
    });
  });

  it("a folder's modified date is the one its own listing states", async () => {
    const dataset = await loadedDataset(OTHER_DOC, CONTAINER);
    expect(readResourceModified(dataset, CONTAINER)).toBe("2026-03-01T00:00:00Z");
  });

  it("a folder has no modified date while only another document states one", async () => {
    const dataset = await loadedDataset(OTHER_DOC);
    expect(readResourceModified(dataset, CONTAINER)).toBeUndefined();
  });
});
