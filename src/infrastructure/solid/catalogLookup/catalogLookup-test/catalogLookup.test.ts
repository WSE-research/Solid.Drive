import { describe, it, expect, vi } from "vitest";
import { findCatalogEntry } from "../catalogLookup-file/catalogLookup";

const catalogUri = "https://pod.example/catalog.ttl";
const instanceUri = "https://pod.example/my-app/photo/index.ttl";

const turtle = `
  @prefix dcat: <http://www.w3.org/ns/dcat#> .
  @prefix dcterms: <http://purl.org/dc/terms/> .
  <${catalogUri}> dcat:dataset <${instanceUri}> .
  <${instanceUri}> a dcat:Dataset ; dcterms:title "Summer Photo" .
`.trim();

function mockFetch(response: { status: number; body?: string; contentType?: string }) {
  return vi.fn(async () => ({
    ok: response.status < 400,
    status: response.status,
    headers: new Headers(response.contentType ? { "Content-Type": response.contentType } : {}),
    text: async () => response.body ?? "",
  })) as unknown as typeof fetch;
}

describe("findCatalogEntry", () => {
  it("returns the entry whose uri matches, ignoring every other row", async () => {
    const fetch = mockFetch({ status: 200, body: turtle });
    const entry = await findCatalogEntry(catalogUri, instanceUri, fetch);
    expect(entry?.title).toBe("Summer Photo");
  });

  it("returns null when no entry has that uri", async () => {
    const fetch = mockFetch({ status: 200, body: turtle });
    const entry = await findCatalogEntry(catalogUri, "https://pod.example/my-app/other/index.ttl", fetch);
    expect(entry).toBeNull();
  });

  it("returns null when the catalog can't be read", async () => {
    const fetch = mockFetch({ status: 404 });
    const entry = await findCatalogEntry(catalogUri, instanceUri, fetch);
    expect(entry).toBeNull();
  });

  it("reads the catalog as the file list does: asking for Turtle first and accepting JSON-LD", async () => {
    const fetch = mockFetch({ status: 200, body: turtle });
    await findCatalogEntry(catalogUri, instanceUri, fetch);
    expect(fetch).toHaveBeenCalledWith(
      catalogUri,
      expect.objectContaining({ headers: { Accept: "text/turtle, application/ld+json;q=0.9, */*;q=0.1" } }),
    );
  });

  it("finds the entry in a catalog stored as JSON-LD", async () => {
    const jsonLd = JSON.stringify({
      "@context": { dcat: "http://www.w3.org/ns/dcat#", dcterms: "http://purl.org/dc/terms/" },
      "@graph": [
        { "@id": catalogUri, "dcat:dataset": { "@id": instanceUri } },
        { "@id": instanceUri, "@type": "dcat:Dataset", "dcterms:title": "Summer Photo" },
      ],
    });
    const fetch = mockFetch({ status: 200, body: jsonLd, contentType: "application/ld+json" });
    const entry = await findCatalogEntry(catalogUri, instanceUri, fetch);
    expect(entry?.title).toBe("Summer Photo");
  });

  it("does not take a row of another subject in the same document for a row of the catalog", async () => {
    const other = `<https://pod.example/other.ttl> <http://www.w3.org/ns/dcat#dataset> <${instanceUri}> .\n<${instanceUri}> <http://purl.org/dc/terms/title> "Summer Photo" .`;
    const fetch = mockFetch({ status: 200, body: other });
    expect(await findCatalogEntry(catalogUri, instanceUri, fetch)).toBeNull();
  });

  it("bypasses cached responses, so a document that changed since the last read is seen immediately", async () => {
    const fetch = mockFetch({ status: 200, body: turtle });
    await findCatalogEntry(catalogUri, instanceUri, fetch);
    expect(fetch).toHaveBeenCalledWith(catalogUri, expect.objectContaining({ cache: "no-store" }));
  });
});
