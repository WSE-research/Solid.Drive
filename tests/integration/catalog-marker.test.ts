/**
 * The Solid.Drive marker on the catalog, and how the catalog is found from
 * the profile (#234), against the in-memory pod. A document is read and
 * written as the catalog only when it carries the marker or is one that an
 * earlier version of Solid.Drive wrote; anything else at the catalog
 * address is left byte for byte. The pod answers like Community Solid
 * Server where it matters here (strong entity tags, conditional `PUT`),
 * without N3 Patch.
 */
import { describe, it, expect } from 'vitest';
import { Parser, Store, DataFactory } from 'n3';
import type { Quad } from 'n3';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { englishTranslate } from '@/features/file-explorer/services/catalogReadFailure/catalogReadFailure-test/englishTranslate';
import { catalogWriteRefusalMessage } from '@/features/file-explorer/services/catalogReadFailure';
import { readWholeCatalog } from '@/infrastructure/solid/catalogSnapshot';
import { readProfileFacts } from '@/infrastructure/solid/profileFacts';
import { removeCatalogRow } from '@/infrastructure/solid/catalogRowTarget';
import {
  appendFolderToCatalog,
  appendToCatalog,
  ensureCatalogRootEntry,
  readCatalog,
  resolveCatalogUri,
} from '@/infrastructure/solid/catalog';

const { namedNode, quad } = DataFactory;

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const profileDocument = `${root}profile/card`;
const owner = `${profileDocument}#me`;
const DCAT = 'http://www.w3.org/ns/dcat#';
const DCTERMS = 'http://purl.org/dc/terms/';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SD = 'https://purl.org/solid-drive/catalog#';
const VCARD = 'http://www.w3.org/2006/vcard/ns#';
/** The marker: the catalog states that it follows the Solid.Drive specification. */
const SPECIFICATION = 'https://purl.org/solid-drive/spec';

const instanceOf = (name: string) => `${root}files/${name}/index.ttl`;

function upload(pod: FakePod, name: string) {
  return appendToCatalog({
    catalogUri,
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

function newFolder(pod: FakePod, name: string) {
  return appendFolderToCatalog({
    catalogUri,
    folderUri: `${root}${name}/`,
    parentUri: root,
    title: name,
    modified: '2026-12-15T00:00:00.000Z',
    publisherWebId: owner,
    fetch: pod.fetch,
  });
}

/** What opening My Files writes: the storage root's row, into a catalog that was read completely. */
const openMyFiles = (pod: FakePod) => ensureCatalogRootEntry({ catalogUri, storageRootUri: root, publisherWebId: owner, fetch: pod.fetch });

const catalogWrites = (pod: FakePod) => pod.writes().filter((write) => write.endsWith(` ${catalogUri}`));

const quadsOf = (body: string): Quad[] => new Parser({ baseIRI: catalogUri }).parse(body);

function isMarked(body: string): boolean {
  return quadsOf(body).some(
    (statement) => statement.subject.value === catalogUri && statement.predicate.value === `${DCTERMS}conformsTo` && statement.object.value === SPECIFICATION,
  );
}

/** Every statement of `before` is still in `after`, compared as RDF. */
function keepsEveryStatement(before: string, after: string): boolean {
  const kept = new Store(quadsOf(after));
  return quadsOf(before).every((statement) => kept.has(statement));
}

describe('A new catalog carries the marker', () => {
  it('marks the catalog that the first upload creates', async () => {
    const pod = new FakePod(root);

    await upload(pod, 'first.png');

    const body = pod.body(catalogUri)!;
    expect(isMarked(body)).toBe(true);
    expect(quadsOf(body).some((statement) => statement.subject.value === catalogUri && statement.predicate.value === RDF_TYPE && statement.object.value === `${DCAT}Catalog`)).toBe(true);
    expect(catalogWrites(pod)).toEqual([`PUT ${catalogUri}`]);
    expect(pod.requests.find((request) => request.method === 'PUT')?.headers['if-none-match']).toBe('*');
  });

  it('marks the catalog that opening My Files creates', async () => {
    const pod = new FakePod(root);

    await openMyFiles(pod);

    expect(isMarked(pod.body(catalogUri)!)).toBe(true);
  });

  it('reads a marked catalog as marked', async () => {
    const pod = new FakePod(root);
    await upload(pod, 'first.png');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ marked: true, failure: null });
    expect(read.entries.map((entry) => entry.uri)).toEqual([instanceOf('first.png')]);
  });

  it('keeps every other statement of a marked catalog, also one about the catalog that Solid.Drive does not write', async () => {
    const pod = new FakePod(root);
    const marked = `<${catalogUri}> a <${DCAT}Catalog> ; <${DCTERMS}conformsTo> <${SPECIFICATION}> ; <${DCTERMS}title> "My files" .\n`;
    pod.write(catalogUri, marked, 'text/turtle');

    await upload(pod, 'photo.png');

    expect(keepsEveryStatement(marked, pod.body(catalogUri)!)).toBe(true);
    expect((await readCatalog(catalogUri, pod.fetch)).entries.map((entry) => entry.uri)).toEqual([instanceOf('photo.png')]);
  });
});

/** Another app's DCAT catalogs, neither carrying the marker. */
const otherAppCatalogs: [string, string][] = [
  [
    'under a subject of its own',
    `@prefix dcat: <${DCAT}> .
@prefix dcterms: <${DCTERMS}> .
<#catalog> a dcat:Catalog ;
  dcterms:title "Open weather data" ;
  dcat:dataset <#rainfall> .
<#rainfall> a dcat:Dataset ;
  dcterms:title "Rainfall 2026" ;
  dcat:distribution [ a dcat:Distribution ; dcat:downloadURL <https://data.example/rainfall.csv> ] .
`,
  ],
  [
    'under the document itself, with a title and a publisher',
    `@prefix dcat: <${DCAT}> .
@prefix dcterms: <${DCTERMS}> .
<> a dcat:Catalog ;
  dcterms:title "Research datasets" ;
  dcterms:publisher <https://lab.example/#us> ;
  dcat:dataset <https://lab.example/data/survey> .
<https://lab.example/data/survey> a dcat:Dataset ;
  dcterms:title "Survey answers" ;
  dcterms:conformsTo <https://lab.example/schema/survey> ;
  dcterms:publisher <https://lab.example/#us> .
`,
  ],
  [
    'next to a catalog of Solid.Drive in the same document',
    `@prefix dcat: <${DCAT}> .
@prefix dcterms: <${DCTERMS}> .
<> a dcat:Catalog ; dcat:dataset <${root}> .
<${root}> a dcat:Dataset ; dcterms:conformsTo <${SD}Folder> ; dcterms:publisher <${owner}> .
<#catalog> a dcat:Catalog ; dcterms:title "Open weather data" ; dcat:dataset <#rainfall> .
<#rainfall> a dcat:Dataset ; dcterms:title "Rainfall 2026" .
`,
  ],
];

/** An address book as SolidOS keeps one, with its people in the same document. */
const addressBook = `@prefix vcard: <${VCARD}> .
@prefix dc: <http://purl.org/dc/elements/1.1/> .
<#this> a vcard:AddressBook ;
  dc:title "Contacts" ;
  vcard:nameEmailIndex <people.ttl> .
<#alice> a vcard:Individual ;
  vcard:fn "Alice Example" ;
  vcard:hasEmail <mailto:alice@example.org> ;
  vcard:inAddressBook <#this> .
`;

describe("Another app's catalog is left alone", () => {
  it.each(otherAppCatalogs)('lists nothing from a catalog %s and reports that it is not a Solid.Drive catalog', async (_label, document) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ exists: true, entries: [], failure: 'not-a-catalog', marked: false });
    expect(read.error?.message).toContain('not a Solid.Drive catalog');
    await expect(readWholeCatalog(catalogUri, pod.fetch)).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'not-a-catalog' });
  });

  it.each(otherAppCatalogs)('leaves a catalog %s byte for byte when My Files opens, and refuses uploads and new folders', async (_label, document) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    await expect(openMyFiles(pod)).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'not-a-catalog' });
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'not-a-catalog' });
    await expect(newFolder(pod, 'projects')).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'not-a-catalog' });

    expect(pod.body(catalogUri)).toBe(document);
    expect(catalogWrites(pod)).toEqual([]);
  });

  it.each(otherAppCatalogs)('refuses to remove a row from a catalog %s, which the delete of a refused row would do', async (_label, document) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    await expect(removeCatalogRow(catalogUri, 'https://lab.example/data/survey', pod.fetch)).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'not-a-catalog' });

    expect(pod.body(catalogUri)).toBe(document);
    expect(catalogWrites(pod)).toEqual([]);
  });

  it('tells the owner that the document is not a Solid.Drive catalog', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, otherAppCatalogs[0][1], 'text/turtle');

    const refusal = await upload(pod, 'new.png').catch((error: unknown) => error);

    expect(catalogWriteRefusalMessage(refusal, englishTranslate)).toContain('is not a Solid.Drive catalog');
    expect(englishTranslate('fileExplorer.catalogProblem.not-a-catalog', { catalog: catalogUri })).toContain('is not a Solid.Drive catalog');
  });
});

describe('A document that is not a catalog is left alone', () => {
  it('lists none of the contents of an address book', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, addressBook, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'not-a-catalog', marked: false });
  });

  it('leaves an address book byte for byte when My Files opens or a file is uploaded', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, addressBook, 'text/turtle');

    await expect(openMyFiles(pod)).rejects.toMatchObject({ failure: 'not-a-catalog' });
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ failure: 'not-a-catalog' });

    expect(pod.body(catalogUri)).toBe(addressBook);
    expect(catalogWrites(pod)).toEqual([]);
  });

  it('leaves alone an address book stored as JSON-LD', async () => {
    const pod = new FakePod(root);
    const jsonLd = JSON.stringify({
      '@context': { vcard: VCARD },
      '@id': catalogUri,
      '@type': 'vcard:AddressBook',
      'vcard:fn': 'Contacts',
    });
    pod.write(catalogUri, jsonLd, 'application/ld+json');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'not-a-catalog' });
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ failure: 'not-a-catalog' });
    expect(pod.body(catalogUri)).toBe(jsonLd);
  });
});

/** Catalogs as earlier versions of Solid.Drive, and Solid.Sync, left them: none carries the marker. */
const earlierCatalogs: [string, string, string[]][] = [
  [
    'version 1.0 on a server that creates a document on PATCH: no type, an orphaned distribution',
    `<${catalogUri}> <${DCAT}dataset> <${instanceOf('old.png')}> .
<${instanceOf('old.png')}> a <${DCAT}Dataset> ;
  <${DCTERMS}conformsTo> <http://schema.org/ImageObject> ;
  <${DCTERMS}title> "old.png" ;
  <${DCTERMS}modified> "2026-06-20T10:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> ;
  <${DCTERMS}publisher> <${owner}> ;
  <${DCAT}distribution> <${instanceOf('old.png')}#dist> .
<${instanceOf('old.png')}#dist> a <${DCAT}Distribution> ; <${DCAT}accessURL> <${root}files/old.png/old.png> ; <${DCAT}mediaType> "image/png" ; <${DCAT}byteSize> 3 .
<${instanceOf('removed.png')}#dist> a <${DCAT}Distribution> ; <${DCAT}accessURL> <${root}files/removed.png/removed.png> .
`,
    [instanceOf('old.png')],
  ],
  [
    'version 2.1 with the root row, a folder, and a tagged file',
    `@base <${catalogUri}> .
@prefix dcat: <${DCAT}> .
@prefix dcterms: <${DCTERMS}> .
@prefix sd: <${SD}> .
<> a dcat:Catalog ; dcat:dataset <${root}>, <${root}projects/>, <${instanceOf('report.pdf')}> .
<${root}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${owner}> .
<${root}projects/> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${owner}> ;
  dcterms:title "Projects" ; sd:hasParent <${root}> ; sd:tag "00000000-0000-4000-8000-000000000001" .
<${instanceOf('report.pdf')}> a dcat:Dataset, sd:File ; dcterms:conformsTo <http://schema.org/TextDigitalDocument> ;
  dcterms:publisher <${owner}> ; dcterms:title "report.pdf" ; sd:hasParent <${root}projects/> ;
  sd:tag "00000000-0000-4000-8000-000000000002" ; dcat:distribution <${instanceOf('report.pdf')}#dist> .
<${instanceOf('report.pdf')}#dist> a dcat:Distribution ; dcat:accessURL <${root}files/report.pdf/report.pdf> ; dcat:mediaType "application/pdf" ; dcat:byteSize 15 .
`,
    [root, `${root}projects/`, instanceOf('report.pdf')],
  ],
  [
    'a new one that no file was added to yet',
    `@base <${catalogUri}> .\n@prefix dcat: <${DCAT}> .\n\n<> a dcat:Catalog .\n`,
    [],
  ],
  [
    'version 1.0 after its last row was removed: no type, only an orphaned distribution',
    `<${instanceOf('removed.png')}#dist> a <${DCAT}Distribution> ; <${DCAT}accessURL> <${root}files/removed.png/removed.png> ; <${DCAT}mediaType> "image/png" ; <${DCAT}byteSize> 3 .
`,
    [],
  ],
  [
    'version 2.1 with a title, a label, a description, and a modification time that SolidOS or a hand edit added',
    `@prefix dcat: <${DCAT}> .
@prefix dcterms: <${DCTERMS}> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
<${catalogUri}> a dcat:Catalog ; dcterms:title "My files" ; rdfs:label "Files" ; dcterms:description "Everything in my Pod" ;
  dcterms:modified "2026-11-30T08:00:00Z" ; dcat:dataset <${root}> .
<${root}> a dcat:Dataset ; dcterms:conformsTo <${SD}Folder> ; dcterms:publisher <${owner}> .
`,
    [root],
  ],
  [
    'Solid.Sync, with a row of its own',
    `<${catalogUri}> a <${DCAT}Catalog> ; <${DCAT}dataset> <${root}sync/notes.txt/index.ttl> .
<${root}sync/notes.txt/index.ttl> a <${DCAT}Dataset>, <${SD}File> ;
  <${DCTERMS}conformsTo> <http://schema.org/DigitalDocument> ; <${DCTERMS}title> "notes.txt" ;
  <${DCTERMS}publisher> <${owner}> ; <${SD}tag> "6f9619ff-8b86-4011-b42d-00c04fc964ff" .
`,
    [`${root}sync/notes.txt/index.ttl`],
  ],
];

describe('A catalog written by an earlier version gets the marker', () => {
  it.each(earlierCatalogs)('reads a catalog of %s as the catalog, with all its rows', async (_label, document, rows) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ failure: null, marked: false });
    expect(read.entries.map((entry) => entry.uri).sort()).toEqual([...rows].sort());
  });

  it.each(earlierCatalogs)('marks a catalog of %s when My Files opens, and keeps every statement', async (_label, document) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    await openMyFiles(pod);

    const body = pod.body(catalogUri)!;
    expect(isMarked(body)).toBe(true);
    expect(keepsEveryStatement(document, body)).toBe(true);
    expect((await readCatalog(catalogUri, pod.fetch)).marked).toBe(true);
  });

  it('marks it when My Files opens even though the catalog already lists the storage root', async () => {
    const pod = new FakePod(root);
    const [, document] = earlierCatalogs[1];
    pod.write(catalogUri, document, 'text/turtle');

    await openMyFiles(pod);

    expect(catalogWrites(pod)).toEqual([`PUT ${catalogUri}`]);
    expect(isMarked(pod.body(catalogUri)!)).toBe(true);
  });

  it('says that a catalog without the marker holds comments, which a write would cost, so My Files does not write it on opening', async () => {
    const pod = new FakePod(root);
    const [, document] = earlierCatalogs[1];
    pod.write(catalogUri, `# My own notes about this catalog. Keep them.\n${document}`, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: null, marked: false, hasComments: true });
  });

  it('does not check a marked catalog or JSON-LD for comments', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `# Notes.\n<${catalogUri}> a <${DCAT}Catalog> ; <${DCTERMS}conformsTo> <${SPECIFICATION}> .\n`, 'text/turtle');
    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ marked: true, hasComments: false });

    pod.write(catalogUri, JSON.stringify({ '@id': catalogUri, '@type': `${DCAT}Catalog` }), 'application/ld+json');
    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ failure: null, marked: false, hasComments: false });
  });

  it('marks it when a refused row is removed from it, keeping every other statement', async () => {
    const pod = new FakePod(root);
    const [, document] = earlierCatalogs[1];
    const foreignRow = `${root}private/diary.txt`;
    pod.write(catalogUri, `${document}<${catalogUri}> <${DCAT}dataset> <${foreignRow}> .\n<${foreignRow}> a <${DCAT}Dataset> .\n`, 'text/turtle');

    await removeCatalogRow(catalogUri, foreignRow, pod.fetch);

    const after = pod.body(catalogUri)!;
    expect(isMarked(after)).toBe(true);
    expect(after).not.toContain(foreignRow);
    const kept = new Set(quadsOf(after).map((statement) => `${statement.subject.value} ${statement.predicate.value} ${statement.object.value}`));
    for (const statement of quadsOf(document)) expect(kept.has(`${statement.subject.value} ${statement.predicate.value} ${statement.object.value}`)).toBe(true);
  });

  it('marks it with the first upload, keeping every row', async () => {
    const pod = new FakePod(root);
    const [, document, rows] = earlierCatalogs[0];
    pod.write(catalogUri, document, 'text/turtle');

    await upload(pod, 'new.png');

    const read = await readCatalog(catalogUri, pod.fetch);
    expect(read.marked).toBe(true);
    expect(read.entries.map((entry) => entry.uri).sort()).toEqual([...rows, instanceOf('new.png')].sort());
  });
});

describe('A catalog whose address is spelled in another way is the catalog', () => {
  const variant = 'https://POD.example:443/catalog.ttl';
  const underVariant = `<${variant}> a <${DCAT}Catalog> ; <${DCAT}dataset> <${instanceOf('old.png')}> .
<${instanceOf('old.png')}> a <${DCAT}Dataset> ; <${DCTERMS}title> "old.png" .
`;

  it('lists the rows of a catalog written under its address in another host case and with the default port', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, underVariant, 'text/turtle');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ failure: null, marked: false });
    expect(read.entries.map((entry) => entry.uri)).toEqual([instanceOf('old.png')]);
  });

  it('moves what the catalog states under the other spelling to its address when it writes, and marks it', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, underVariant, 'text/turtle');

    await upload(pod, 'new.png');

    const statements = quadsOf(pod.body(catalogUri)!);
    expect(statements.filter((statement) => statement.subject.value === variant)).toEqual([]);
    expect(isMarked(pod.body(catalogUri)!)).toBe(true);
    expect((await readCatalog(catalogUri, pod.fetch)).entries.map((entry) => entry.uri).sort()).toEqual([instanceOf('new.png'), instanceOf('old.png')].sort());
  });

  it('reports a catalog under that spelling as damaged when a stray line comes before it', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `My catalog, do not touch\n${underVariant}`, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'damaged' });
  });

  it('does not take a catalog under the http address for the https one', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, underVariant.replace(variant, 'http://pod.example/catalog.ttl'), 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'not-a-catalog' });
  });
});

describe('What the notice tells the owner of a document that is not a Solid.Drive catalog', () => {
  it.each(['catalogProblem', 'trashCatalogProblem'])('names the marker statement and says that moving the document away lets Solid.Drive start a new catalog (%s)', (texts) => {
    const notice = englishTranslate(`fileExplorer.${texts}.not-a-catalog`, { catalog: catalogUri });

    expect(notice).toContain(`<${catalogUri}> <${DCTERMS}conformsTo> <${SPECIFICATION}>`);
    expect(notice).toContain('Move the document to another address');
  });
});

/** The owner's profile document, as LDO keeps it: one graph named after the document. */
function profileWith(...statements: [subject: string, object: string][]): Store {
  const store = new Store();
  for (const [subject, object] of statements) {
    store.addQuad(quad(namedNode(subject), namedNode(`${DCAT}catalog`), namedNode(object), namedNode(profileDocument)));
  }
  store.addQuad(quad(namedNode(owner), namedNode('http://www.w3.org/ns/pim/space#storage'), namedNode(root), namedNode(profileDocument)));
  return store;
}

describe('A link outside the storage is not used', () => {
  it.each([
    ['on the WebID', owner],
    ['on the profile document', profileDocument],
  ])('uses the catalog at the root of the storage when the profile links one elsewhere %s', (_label, subject) => {
    const profile = readProfileFacts(profileWith([subject, 'https://elsewhere.example/catalog.ttl']), owner);

    expect(resolveCatalogUri(profile, root)).toBe(catalogUri);
  });

  it('does not use a link to a document that only starts like the storage', () => {
    const profile = readProfileFacts(profileWith([owner, 'https://pod.example.evil/catalog.ttl']), owner);

    expect(resolveCatalogUri(profile, root)).toBe(catalogUri);
  });
});

describe('The profile does not get a second catalog link', () => {
  it('counts the old link on the profile document as the link, so an upload adds none', () => {
    const profile = readProfileFacts(profileWith([profileDocument, `${root}my-catalog.ttl`]), owner);

    expect(profile?.catalog).toBe(`${root}my-catalog.ttl`);
    expect(resolveCatalogUri(profile, root)).toBe(`${root}my-catalog.ttl`);
  });

  it('uses the link on the WebID when the profile has both, to the same catalog', () => {
    const profile = readProfileFacts(profileWith([owner, catalogUri], [profileDocument, catalogUri]), owner);

    expect(profile?.catalog).toBe(catalogUri);
  });

  it('uses the link on the WebID when the profile has both, to different catalogs', () => {
    const profile = readProfileFacts(profileWith([profileDocument, `${root}old-catalog.ttl`], [owner, `${root}my-catalog.ttl`]), owner);

    expect(resolveCatalogUri(profile, root)).toBe(`${root}my-catalog.ttl`);
  });
});
