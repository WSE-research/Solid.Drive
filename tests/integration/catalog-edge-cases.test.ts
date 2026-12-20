/**
 * Edge cases of recognising, reading, and keeping the catalog (#247),
 * against the in-memory pod: the address as the profile spells it, a
 * JSON-LD catalog that needs a remote context or holds values the parser
 * would drop, damage that reaches the start of the document (a broken
 * prefix line, cut-off JSON-LD), and catalogs of earlier versions with
 * more statements than the marker rule first allowed.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Parser } from 'n3';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, readCatalog, resolveCatalogUri } from '@/infrastructure/solid/catalog';
import type { ProfileFacts } from '@/infrastructure/solid/profileFacts';

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const DCAT = 'http://www.w3.org/ns/dcat#';
const DCTERMS = 'http://purl.org/dc/terms/';
const SD = 'https://purl.org/solid-drive/catalog#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';

const instanceOf = (name: string) => `${root}files/${name}/index.ttl`;

function upload(pod: FakePod, name: string, uri = catalogUri) {
  return appendToCatalog({
    catalogUri: uri,
    instanceUri: instanceOf(name),
    binaryUri: `${root}files/${name}/${name}`,
    classUri: 'http://schema.org/ImageObject',
    parentUri: root,
    mediaType: 'image/png',
    byteSize: 1,
    title: name,
    description: '',
    modified: '2026-12-15T00:00:00.000Z',
    publisherWebId: owner,
    fetch: pod.fetch,
  });
}

const profileLinking = (catalog: string): ProfileFacts => ({
  webId: owner,
  documentUri: `${root}profile/card`,
  knows: [],
  storage: [root],
  catalog,
});

afterEach(() => vi.restoreAllMocks());

describe('The catalog address is used in normal form, as Solid.Sync uses it', () => {
  it.each([
    ['the host in capital letters', 'https://POD.example/catalog.ttl'],
    ['an explicit default port', 'https://pod.example:443/catalog.ttl'],
    ['dot segments', 'https://pod.example/files/../catalog.ttl'],
  ])('returns the normal form of a profile link with %s', (_label, link) => {
    expect(resolveCatalogUri(profileLinking(link), root)).toBe(catalogUri);
  });

  it('returns the normal form of a storage root spelled with capital letters', () => {
    expect(resolveCatalogUri(undefined, 'https://POD.example/')).toBe(catalogUri);
  });

  it('keeps the catalog statements under the normal address when the owner uploads into a catalog the profile links in capital letters', async () => {
    const pod = new FakePod(root);
    const resolved = resolveCatalogUri(profileLinking('https://POD.example/catalog.ttl'), root)!;

    await upload(pod, 'photo.png', resolved);

    const subjects = new Parser({ baseIRI: catalogUri }).parse(pod.body(catalogUri)!).map((statement) => statement.subject.value);
    expect(subjects).toContain(catalogUri);
    expect(subjects).not.toContain('https://POD.example/catalog.ttl');
    // What Solid.Sync's `DELETE WHERE { <catalog> dcat:dataset <row> . ... }` matches.
    const rows = new Parser({ baseIRI: catalogUri }).parse(pod.body(catalogUri)!)
      .filter((statement) => statement.subject.value === catalogUri && statement.predicate.value === `${DCAT}dataset`);
    expect(rows.map((statement) => statement.object.value)).toEqual([instanceOf('photo.png')]);
  });
});

describe('A JSON-LD catalog with a remote context', () => {
  const remote = JSON.stringify({
    '@context': 'https://contexts.example/catalog.jsonld',
    '@id': catalogUri,
    '@type': 'dcat:Catalog',
    'dcat:dataset': { '@id': instanceOf('old.png') },
  });

  it('is reported as unreadable, not as foreign, and no context is requested', async () => {
    const outside = vi.spyOn(globalThis, 'fetch');
    const pod = new FakePod(root);
    pod.write(catalogUri, remote, 'application/ld+json');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ exists: true, entries: [], failure: 'unreadable', marked: false });
    expect(read.error?.message).toContain('https://contexts.example/catalog.jsonld');
    expect(outside).not.toHaveBeenCalled();
  });

  it('is not written to', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, remote, 'application/ld+json');

    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'unreadable' });

    expect(pod.body(catalogUri)).toBe(remote);
  });
});

describe('A JSON-LD catalog with a value the parser would drop', () => {
  const withBadLanguage = JSON.stringify({
    '@context': { dcat: DCAT, dcterms: DCTERMS },
    '@id': catalogUri,
    '@type': 'dcat:Catalog',
    'dcterms:title': { '@value': 'My files', '@language': 'not a language!' },
    'dcat:dataset': { '@id': instanceOf('old.png') },
  });

  it('is reported as damaged, with the rows that could be read', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, withBadLanguage, 'application/ld+json');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: 'damaged' });
  });

  it('is not rewritten without the dropped value', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, withBadLanguage, 'application/ld+json');

    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ failure: 'damaged' });

    expect(pod.body(catalogUri)).toBe(withBadLanguage);
  });
});

describe('Damage that reaches the start of the catalog is reported as damaged', () => {
  const rows = `<${catalogUri}> a dcat:Catalog ; dcat:dataset <${instanceOf('old.png')}> .
<${instanceOf('old.png')}> a dcat:Dataset ; dcterms:title "old.png" .
`;
  it.each([
    ['a prefix line without its dot', `@prefix dcat: <${DCAT}>\n@prefix dcterms: <${DCTERMS}> .\n${rows}`],
    ['a prefix line without its dot, last of the declarations', `@prefix dcterms: <${DCTERMS}> .\n@prefix dcat: <${DCAT}>\n${rows}`],
    ['a misspelled @prefix', `@prefx dcat: <${DCAT}> .\n@prefix dcterms: <${DCTERMS}> .\n${rows}`],
    ['an unclosed prefix IRI', `@prefix dcat: <${DCAT} .\n@prefix dcterms: <${DCTERMS}> .\n${rows}`],
  ])('reads %s as damaged and leaves the document alone', async (_label, document) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'damaged' });
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ failure: 'damaged' });
    expect(pod.body(catalogUri)).toBe(document);
  });

  it('reads cut-off JSON-LD of a catalog as damaged', async () => {
    const pod = new FakePod(root);
    const cut = `{"@context": {"dcat": "${DCAT}"}, "@id": "${catalogUri}", "@type": "dcat:Catalog", "dcat:dataset": [{"@id": "${instanceOf('old.png')}"}, {"@i`;
    pod.write(catalogUri, cut, 'application/ld+json');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: 'damaged' });
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ failure: 'damaged' });
    expect(pod.body(catalogUri)).toBe(cut);
  });

  it('still reads a cut-off document of another kind as not a catalog', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, '{"@context": {"vcard": "http://www.w3.org/2006/vcard/ns#"}, "@id": "x", "vcard:fn": "Con', 'application/ld+json');
    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: 'not-a-catalog' });

    pod.write(catalogUri, `@prefix vcard: <http://www.w3.org/2006/vcard/ns#>\n<#me> vcard:fn "A" .\n`, 'text/turtle');
    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: 'not-a-catalog' });
  });
});

describe('More catalogs of earlier versions are used', () => {
  it.each([
    [
      'a comment, a creation time, and a creator on the catalog',
      `<${catalogUri}> a <${DCAT}Catalog> ; <${RDFS}comment> "Index of my files" ; <${DCTERMS}created> "2026-01-01T00:00:00Z" ; <${DCTERMS}creator> <${owner}> ; <${DCAT}dataset> <${root}> .
<${root}> a <${DCAT}Dataset> ; <${DCTERMS}publisher> <${owner}> .
`,
      [root],
    ],
    [
      'no type and an orphaned row besides distributions',
      `<${instanceOf('removed.png')}> a <${DCAT}Dataset> ; <${DCTERMS}title> "removed.png" ; <${DCAT}distribution> <${instanceOf('removed.png')}#dist> .
<${instanceOf('removed.png')}#dist> a <${DCAT}Distribution> ; <${DCAT}accessURL> <${root}files/removed.png/removed.png> .
<${root}old/> a <${DCAT}Dataset>, <${SD}Folder> ; <${SD}hasParent> <${root}> ; <${DCTERMS}title> "old" .
`,
      [],
    ],
  ])('reads a catalog with %s as the catalog', async (_label, document, rows) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ failure: null, marked: false });
    expect(read.entries.map((entry) => entry.uri)).toEqual(rows);
    await upload(pod, 'new.png');
    expect(pod.body(catalogUri)).toContain('conformsTo');
  });

  it.each([
    ['descriptions only', `<${root}x> <${DCTERMS}title> "x" ; <${DCTERMS}publisher> <${owner}> .\n`],
    ['a comment on a catalog that has a publisher of its own', `<${catalogUri}> a <${DCAT}Catalog> ; <${RDFS}comment> "c" ; <${DCTERMS}publisher> <${owner}> ; <${DCAT}dataset> <${root}a> .\n`],
    ['a statement that is no description of the catalog', `<${catalogUri}> a <${DCAT}Catalog> ; <${DCAT}dataset> <${root}a> ; <http://xmlns.com/foaf/0.1/knows> <${owner}> .\n`],
  ])('still reads %s as not a Solid.Drive catalog', async (_label, document) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: 'not-a-catalog' });
  });
});
