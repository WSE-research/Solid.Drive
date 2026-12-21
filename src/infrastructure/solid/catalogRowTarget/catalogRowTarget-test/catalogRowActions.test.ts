import { describe, it, expect, vi } from "vitest";
import { Parser } from "n3";
import { containerHoldsOnlyTheFile, removeCatalogRow } from "../catalogRowTarget-file/catalogRowActions";
import type { FetchFn } from "@/types/solid";

const ROOT = "https://pod.example/";
const CATALOG = `${ROOT}catalog.ttl`;
const FOREIGN = `${ROOT}private/diary.txt`;
const REPORT = `${ROOT}report/index.ttl`;

const CATALOG_TURTLE = `
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <https://purl.org/solid-drive/catalog#> .
<${CATALOG}> a dcat:Catalog ; dcat:dataset <${REPORT}>, <${FOREIGN}> .
<${REPORT}> a dcat:Dataset ; dcterms:title "Report" ; sd:tag "report-tag" ; dcat:distribution <${REPORT}#dist> .
<${REPORT}#dist> a dcat:Distribution ; dcat:accessURL <${ROOT}report/report.pdf> .
<${FOREIGN}> a dcat:Dataset ; dcterms:title "Diary" ; sd:tag "diary-tag" ; sd:hasParent <${ROOT}private/> ;
  dcat:distribution <${FOREIGN}#dist>, <${REPORT}#dist>, [ dcat:accessURL <${FOREIGN}> ] .
<${FOREIGN}#dist> a dcat:Distribution ; dcat:accessURL <${FOREIGN}> .
<${ROOT}private/sub/> sd:hasParent <${FOREIGN}> .
`;

interface Written { method: string; body: string; headers: Record<string, string> }

function catalogPod(options: { body?: string; status?: number; acceptPatch?: boolean } = {}) {
  const written: Written[] = [];
  const fetch = vi.fn<FetchFn>(async (input, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET") {
      if (options.status === 404) return new Response("", { status: 404 });
      return new Response(options.body ?? CATALOG_TURTLE, {
        status: 200,
        headers: { "Content-Type": "text/turtle", ETag: '"v1"', ...(options.acceptPatch ? { "Accept-Patch": "text/n3" } : {}) },
      });
    }
    written.push({ method, body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> });
    expect(String(input)).toBe(CATALOG);
    return new Response(null, { status: 205 });
  });
  return { fetch, written };
}

const subjectsOf = (turtle: string) => new Set(new Parser({ baseIRI: CATALOG }).parse(turtle).map((quad) => quad.subject.value));
const objectsOf = (turtle: string) => new Set(new Parser({ baseIRI: CATALOG }).parse(turtle).map((quad) => quad.object.value));

describe("removeCatalogRow", () => {
  it("removes the row, its link from the catalog, and the distributions only it names, and nothing else", async () => {
    const { fetch, written } = catalogPod();

    await removeCatalogRow(CATALOG, FOREIGN, fetch);

    expect(written).toHaveLength(1);
    expect(written[0].method).toBe("PUT");
    expect(written[0].headers["If-Match"]).toBe('"v1"');
    const subjects = subjectsOf(written[0].body);
    expect(subjects.has(FOREIGN)).toBe(false);
    expect(subjects.has(`${FOREIGN}#dist`)).toBe(false);
    expect(objectsOf(written[0].body).has("diary-tag")).toBe(false);
    // The other row, its distribution (which the removed row also named), and what names the row stay.
    expect(subjects.has(REPORT)).toBe(true);
    expect(subjects.has(`${REPORT}#dist`)).toBe(true);
    expect(subjects.has(`${ROOT}private/sub/`)).toBe(true);
    expect(written[0].body).toContain("report-tag");
    expect(written[0].body).toContain(`${ROOT}report/report.pdf`);
  });

  it("writes no tombstone and no deletion log", async () => {
    const { fetch, written } = catalogPod();

    await removeCatalogRow(CATALOG, FOREIGN, fetch);

    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([CATALOG, CATALOG]);
    expect(written[0].body).not.toMatch(/tombstone|deleted|Deletion/i);
  });

  it("patches the catalog where the server takes N3 Patch", async () => {
    const body = CATALOG_TURTLE.replace(`, [ dcat:accessURL <${FOREIGN}> ]`, "");
    const { fetch, written } = catalogPod({ body, acceptPatch: true });

    await removeCatalogRow(CATALOG, FOREIGN, fetch);

    expect(written).toHaveLength(1);
    expect(written[0].method).toBe("PATCH");
    expect(written[0].body).toContain(FOREIGN);
    expect(written[0].body).not.toContain("report-tag");
  });

  it.each([
    ["a row the catalog does not hold", catalogPod(), `${ROOT}other/index.ttl`],
    ["a catalog that is not there", catalogPod({ status: 404 }), FOREIGN],
  ])("writes nothing for %s", async (_label, pod, rowUri) => {
    await removeCatalogRow(CATALOG, rowUri, pod.fetch);

    expect(pod.written).toEqual([]);
  });

  it("writes nothing back to a catalog that does not parse completely", async () => {
    const { fetch, written } = catalogPod({ body: `${CATALOG_TURTLE}\n<${FOREIGN}> <broken` });

    await expect(removeCatalogRow(CATALOG, FOREIGN, fetch)).rejects.toThrow();
    expect(written).toEqual([]);
  });

  it("refuses a damaged catalog with the catalog's own error, which the app turns into a message", async () => {
    const { fetch, written } = catalogPod({ body: `${CATALOG_TURTLE}\n<${FOREIGN}> <broken` });

    await expect(removeCatalogRow(CATALOG, FOREIGN, fetch)).rejects.toMatchObject({ name: "CatalogReadError", failure: "damaged" });
    expect(written).toEqual([]);
  });

  it("removes the row from a catalog stored as JSON-LD, which the read accepts", async () => {
    const written: Written[] = [];
    const jsonLd = JSON.stringify({
      "@context": { dcat: "http://www.w3.org/ns/dcat#", dcterms: "http://purl.org/dc/terms/" },
      "@graph": [
        { "@id": CATALOG, "@type": "dcat:Catalog", "dcat:dataset": [{ "@id": REPORT }, { "@id": FOREIGN }] },
        { "@id": REPORT, "@type": "dcat:Dataset", "dcterms:title": "Report" },
        { "@id": FOREIGN, "@type": "dcat:Dataset", "dcterms:title": "Diary" },
      ],
    });
    const fetch = vi.fn<FetchFn>(async (_input, init) => {
      const method = init?.method ?? "GET";
      if (method === "GET") {
        return new Response(jsonLd, { status: 200, headers: { "Content-Type": "application/ld+json", ETag: '"v1"', "Accept-Patch": "text/n3" } });
      }
      written.push({ method, body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> });
      return new Response(null, { status: 205 });
    });

    await removeCatalogRow(CATALOG, FOREIGN, fetch);

    expect(written).toHaveLength(1);
    expect(written[0].method).toBe("PATCH");
    expect(written[0].body).toContain(FOREIGN);
    expect(written[0].body).not.toContain(REPORT);
  });
});

describe("containerHoldsOnlyTheFile", () => {
  const FILE = `${ROOT}notes/`;
  const target = { kind: "file" as const, rowUri: `${FILE}index.ttl`, containerUri: FILE, metadataUri: `${FILE}index.ttl` };
  const listing = (children: string[], status = 200) =>
    vi.fn<FetchFn>(async () =>
      new Response(
        status === 200 ? `@prefix ldp: <http://www.w3.org/ns/ldp#> .\n<${FILE}> ${children.map((child) => `ldp:contains <${child}>`).join(" ; ")} .` : "",
        { status, headers: { "Content-Type": "text/turtle" } },
      ),
    );

  it("lists the container, bypassing the cache, and holds for the file's index.ttl and binary", async () => {
    const fetch = listing([`${FILE}index.ttl`, `${FILE}notes.txt`]);

    await expect(containerHoldsOnlyTheFile(target, fetch)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledWith(FILE, expect.objectContaining({ cache: "no-store" }));
  });

  it("does not hold for a folder that holds more", async () => {
    const fetch = listing([`${FILE}index.ttl`, `${FILE}notes.txt`, `${FILE}letters/`]);

    await expect(containerHoldsOnlyTheFile(target, fetch)).resolves.toBe(false);
  });

  it("holds for a file stored under a shortened name, whatever name the row's download link has", async () => {
    // LDO stores `a#b.txt` at `<container>/a`; the row says `a%23b.txt`.
    const fetch = listing([`${FILE}index.ttl`, `${FILE}a`]);

    await expect(containerHoldsOnlyTheFile(target, fetch)).resolves.toBe(true);
  });

  it("does not hold for a container that is gone", async () => {
    await expect(containerHoldsOnlyTheFile(target, listing([], 404))).resolves.toBe(false);
  });

  it("throws when the container cannot be listed", async () => {
    await expect(containerHoldsOnlyTheFile(target, listing([], 503))).rejects.toThrow();
  });

  it("lists nothing for a folder target", async () => {
    const fetch = listing([]);

    await expect(containerHoldsOnlyTheFile({ kind: "folder", rowUri: FILE, containerUri: FILE }, fetch)).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
