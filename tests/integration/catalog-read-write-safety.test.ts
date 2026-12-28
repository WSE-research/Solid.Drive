/**
 * Reading and writing the catalog against the in-memory pod: which rows
 * are listed, and which documents a write leaves alone. The pod answers
 * like Community Solid Server where it matters here (strong entity tags,
 * conditional `PUT`, the `Content-Type` a document was stored with); it
 * has no N3 Patch, so every write is a whole-document `PUT`, the path
 * that could drop rows.
 */
import { describe, it, expect } from 'vitest';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { readWholeCatalog } from '@/infrastructure/solid/catalogSnapshot';
import {
  appendFolderToCatalog,
  appendToCatalog,
  ensureCatalogRootEntry,
  parseCatalog,
  readCatalog,
  removeFromCatalog,
  setCatalogEntryDescription,
} from '@/infrastructure/solid/catalog';

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const DCAT = 'http://www.w3.org/ns/dcat#';
const DCTERMS = 'http://purl.org/dc/terms/';

const fileRow = (name: string, withDistribution = true) => {
  const instance = `${root}files/${name}/index.ttl`;
  const lines = [
    `<${catalogUri}> <${DCAT}dataset> <${instance}> .`,
    `<${instance}> a <${DCAT}Dataset> ; <${DCTERMS}title> "${name}" .`,
  ];
  if (withDistribution) {
    lines.push(
      `<${instance}> <${DCAT}distribution> <${instance}#dist> .`,
      `<${instance}#dist> <${DCAT}accessURL> <${root}files/${name}/${name}> ; <${DCAT}mediaType> "image/png" ; <${DCAT}byteSize> 2048 .`,
    );
  }
  return lines.join('\n');
};
const instanceOf = (name: string) => `${root}files/${name}/index.ttl`;

const catalogHeader = `<${catalogUri}> a <${DCAT}Catalog> .`;

function upload(pod: FakePod, name: string) {
  return appendToCatalog({
    catalogUri,
    instanceUri: instanceOf(name),
    binaryUri: `${root}files/${name}/${name}`,
    classUri: 'http://schema.org/ImageObject',
    parentUri: `${root}files/`,
    mediaType: 'image/png',
    byteSize: 1,
    title: name,
    description: '',
    modified: '2026-12-13T00:00:00.000Z',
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
    modified: '2026-12-13T00:00:00.000Z',
    publisherWebId: owner,
    fetch: pod.fetch,
  });
}

const catalogWrites = (pod: FakePod) => pod.writes().filter((write) => write.endsWith(` ${catalogUri}`));

describe('Only rows of the catalog itself are listed', () => {
  const otherSubject = `${root}notes/reading-list`;
  // Marked, so that the dataset link of another subject does not make the document another app's catalog (#234).
  const document = [
    `${catalogHeader}\n<${catalogUri}> <${DCTERMS}conformsTo> <https://purl.org/solid-drive/spec> .`,
    fileRow('own.png'),
    `<${otherSubject}> <${DCAT}dataset> <${root}private/diary.txt> .`,
    `<${root}private/diary.txt> a <${DCAT}Dataset> ; <${DCTERMS}title> "diary.txt" .`,
  ].join('\n');

  it('lists the dataset links of the catalog subject, not those of another subject in the same document', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read.entries.map((entry) => entry.uri)).toEqual([instanceOf('own.png')]);
    expect(read.failure).toBeNull();
  });

  it('applies the same rule to every reader of the catalog', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, document, 'text/turtle');

    expect(parseCatalog(document, catalogUri).map((entry) => entry.uri)).toEqual([instanceOf('own.png')]);
    expect((await readWholeCatalog(catalogUri, pod.fetch)).map((entry) => entry.uri)).toEqual([instanceOf('own.png')]);
  });

  it('does not take a blank node or a literal linked as a dataset for a row', () => {
    const withOddLinks = `${catalogHeader}\n<${catalogUri}> <${DCAT}dataset> [ <${DCTERMS}title> "anonymous" ], "a literal" .\n${fileRow('own.png')}`;

    expect(parseCatalog(withOddLinks, catalogUri).map((entry) => entry.uri)).toEqual([instanceOf('own.png')]);
  });
});

describe('A row without a distribution shows no file data', () => {
  it('gives a row without a distribution no type, size, or download address of another row', () => {
    const document = [catalogHeader, fileRow('photo.png'), fileRow('bare', false)].join('\n');

    const bare = parseCatalog(document, catalogUri).find((entry) => entry.uri === instanceOf('bare'));

    expect(bare).toMatchObject({ mediaType: '', byteSize: 0, accessURL: '' });
  });

  it('reads the file data of the named distribution of a row that also has a blank-node one', () => {
    const instance = instanceOf('photo.png');
    const document = [
      catalogHeader,
      // Written first, so a reader that takes the first distribution takes this one.
      `<${instance}> <${DCAT}distribution> [ <${DCAT}accessURL> <${root}elsewhere/other.png> ; <${DCAT}mediaType> "text/plain" ] .`,
      fileRow('photo.png'),
    ].join('\n');

    const photo = parseCatalog(document, catalogUri).find((entry) => entry.uri === instance);

    expect(photo).toMatchObject({ mediaType: 'image/png', byteSize: 2048, accessURL: `${root}files/photo.png/photo.png` });
  });

  it('still reads the file data of a row that has a distribution', () => {
    const document = [catalogHeader, fileRow('bare', false), fileRow('photo.png')].join('\n');

    const photo = parseCatalog(document, catalogUri).find((entry) => entry.uri === instanceOf('photo.png'));

    expect(photo).toMatchObject({ mediaType: 'image/png', byteSize: 2048, accessURL: `${root}files/photo.png/photo.png` });
  });
});

describe('An unreadable line does not cost the rows after it', () => {
  const damaged = [catalogHeader, fileRow('before.png'), 'this line is not Turtle at all', fileRow('after.png')].join('\n');

  it('lists the rows before the damaged line and reports the catalog as damaged', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, damaged, 'text/turtle');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read.entries.map((entry) => entry.uri)).toEqual([instanceOf('before.png')]);
    expect(read.failure).toBe('damaged');
    expect(read.error).toMatchObject({ failure: 'damaged', documentUri: catalogUri });
  });

  it.each([
    ['an upload', (pod: FakePod) => upload(pod, 'new.png')],
    ['a new folder', (pod: FakePod) => newFolder(pod, 'projects')],
    ['the startup write of the root row', (pod: FakePod) => ensureCatalogRootEntry({ catalogUri, storageRootUri: root, publisherWebId: owner, fetch: pod.fetch })],
    ['a description change', (pod: FakePod) => setCatalogEntryDescription({ catalogUri, instanceUri: instanceOf('before.png'), description: 'x', fetch: pod.fetch })],
    ['a removal', (pod: FakePod) => removeFromCatalog(catalogUri, instanceOf('before.png'), pod.fetch)],
  ])('refuses %s and leaves every row in the document', async (_label, write) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, damaged, 'text/turtle');

    await expect(write(pod)).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'damaged' });

    expect(pod.body(catalogUri)).toBe(damaged);
    expect(catalogWrites(pod)).toEqual([]);
  });
});

describe('A catalog damaged from its first statement on is reported as damaged', () => {
  it.each([
    ['a broken first statement', `@prefix dcat: <${DCAT}> .\n<${catalogUri}> a dcat:Catalog ; dcat:dataset <${instanceOf('a.png')}> ; ;; broken\n${fileRow('after.png')}`],
    ['a stray line before the catalog', `My catalog, do not touch\n${catalogHeader}\n${fileRow('after.png')}`],
  ])('reports a catalog with %s as damaged, not as a document of another kind, and does not write to it', async (_label, text) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, text, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'damaged' });
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'damaged' });
    expect(pod.body(catalogUri)).toBe(text);
  });

  it('still reports a stray line before a document that says nothing about the catalog as not a catalog', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `My contacts\n<${root}contacts#alice> <http://www.w3.org/2006/vcard/ns#fn> "Alice" .\n`, 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'not-a-catalog' });
  });
});

describe('Text in the catalog document is not overwritten', () => {
  it.each([
    ['only comments', '# My notes about the catalog\n# Do not delete this file.\n'],
    ['Turtle followed by plain text', `${catalogHeader}\n${fileRow('kept.png')}\nRemember to back up the photos before Friday.\n`],
    ['plain text', 'Shopping list: milk, eggs, bread\n'],
  ])('leaves a document with %s byte for byte, through every kind of write', async (_label, text) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, text, 'text/turtle');

    await expect(ensureCatalogRootEntry({ catalogUri, storageRootUri: root, publisherWebId: owner, fetch: pod.fetch })).rejects.toThrow();
    await expect(upload(pod, 'new.png')).rejects.toThrow();
    await expect(newFolder(pod, 'projects')).rejects.toThrow();

    expect(pod.body(catalogUri)).toBe(text);
    expect(catalogWrites(pod)).toEqual([]);
  });

  it('reports a document with only comments as not a catalog', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, '# only a comment\n', 'text/turtle');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ entries: [], failure: 'not-a-catalog' });
  });

  it('writes into a document that holds nothing a write could lose: white space or prefix declarations', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `@prefix dcat: <${DCAT}> .\n\n`, 'text/turtle');

    await upload(pod, 'first.png');

    expect(parseCatalog(pod.body(catalogUri)!, catalogUri).map((entry) => entry.uri)).toEqual([instanceOf('first.png')]);
  });
});

describe('A catalog stored as JSON-LD can be used', () => {
  const jsonLd = JSON.stringify({
    '@context': { dcat: DCAT, dcterms: DCTERMS },
    '@id': catalogUri,
    '@type': 'dcat:Catalog',
    'dcat:dataset': [
      { '@id': instanceOf('holiday.png'), '@type': 'dcat:Dataset', 'dcterms:title': 'Holiday' },
      { '@id': instanceOf('birthday.png'), '@type': 'dcat:Dataset', 'dcterms:title': 'Birthday' },
    ],
  });

  it('asks for Turtle first, accepts JSON-LD, and lists the rows of a JSON-LD catalog', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, jsonLd, 'application/ld+json');

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(pod.requests[0].headers.accept).toBe('text/turtle, application/ld+json;q=0.9, */*;q=0.1');
    expect(read.failure).toBeNull();
    expect(read.entries.map((entry) => entry.title).sort()).toEqual(['Birthday', 'Holiday']);
  });

  it('adds an uploaded file and keeps the rows that were there before', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, jsonLd, 'application/ld+json');

    await upload(pod, 'new.png');

    const titles = (await readCatalog(catalogUri, pod.fetch)).entries.map((entry) => entry.title).sort();
    expect(titles).toEqual(['Birthday', 'Holiday', 'new.png']);
  });

  it('takes JSON-LD that holds only a @context for an empty catalog, and writes to it', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, JSON.stringify({ '@context': { dcat: DCAT, dcterms: DCTERMS } }), 'application/ld+json');

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ exists: true, entries: [], failure: null });
    await upload(pod, 'first.png');
    expect((await readCatalog(catalogUri, pod.fetch)).entries.map((entry) => entry.uri)).toEqual([instanceOf('first.png')]);
  });

  it('reports JSON-LD that is not valid JSON as not a catalog, and does not write to it', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, '{ "@id": ', 'application/ld+json');

    expect((await readCatalog(catalogUri, pod.fetch)).failure).toBe('not-a-catalog');
    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ failure: 'not-a-catalog' });
    expect(pod.body(catalogUri)).toBe('{ "@id": ');
  });
});

describe('A catalog that cannot be loaded is reported', () => {
  it.each([
    ['answers with an error', () => new Response(null, { status: 500, statusText: 'Internal Server Error' })],
    ['cannot be reached', () => new TypeError('Failed to fetch')],
  ])('reports a catalog whose server %s as unreadable, not as an empty catalog', async (_label, answer) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `${catalogHeader}\n${fileRow('kept.png')}`, 'text/turtle');
    pod.intercept = ({ method, url }) => (method === 'GET' && url === catalogUri ? answer() : undefined);

    const read = await readCatalog(catalogUri, pod.fetch);

    expect(read).toMatchObject({ entries: [], failure: 'unreadable' });
    expect(read.error?.message).toContain(catalogUri);
  });

  it('stops an upload with the same reason', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `${catalogHeader}\n${fileRow('kept.png')}`, 'text/turtle');
    pod.intercept = ({ method, url }) =>
      method === 'GET' && url === catalogUri ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;

    await expect(upload(pod, 'new.png')).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'unreadable' });
    expect(catalogWrites(pod)).toEqual([]);
  });

  it('treats a catalog that is not there as empty, not as a problem', async () => {
    const pod = new FakePod(root);

    expect(await readCatalog(catalogUri, pod.fetch)).toEqual({ marked: false, hasComments: false, exists: false, entries: [], failure: null, error: null });
  });

  it('treats a catalog the server reports as gone (410) as not there, when reading and when writing', async () => {
    const pod = new FakePod(root);
    pod.intercept = ({ method, url }) =>
      method === 'GET' && url === catalogUri && pod.body(catalogUri) === undefined ? new Response(null, { status: 410, statusText: 'Gone' }) : undefined;

    expect(await readCatalog(catalogUri, pod.fetch)).toMatchObject({ exists: false, failure: null });
    await upload(pod, 'first.png');

    const put = pod.requests.find(({ method, url }) => method === 'PUT' && url === catalogUri);
    expect(put?.headers['if-none-match']).toBe('*');
    expect((await readCatalog(catalogUri, pod.fetch)).entries.map((entry) => entry.uri)).toEqual([instanceOf('first.png')]);
  });
});

describe('An upload into an unusable catalog says what is wrong', () => {
  it.each([
    ['an upload', (pod: FakePod) => upload(pod, 'new.png')],
    ['a new folder', (pod: FakePod) => newFolder(pod, 'projects')],
  ])('stops %s into plain text at the catalog address with the reason that it is not a catalog', async (_label, write) => {
    const pod = new FakePod(root);
    pod.write(catalogUri, 'Shopping list: milk, eggs, bread\n', 'text/plain');

    await expect(write(pod)).rejects.toMatchObject({ name: 'CatalogReadError', failure: 'not-a-catalog', documentUri: catalogUri });
    expect(pod.body(catalogUri)).toBe('Shopping list: milk, eggs, bread\n');
  });
});

describe('what was already correct stays so', () => {
  it('refuses a catalog with nothing readable byte for byte', async () => {
    const pod = new FakePod(root);
    const unreadable = 'this is not valid turtle {{{ <<< >>>';
    pod.write(catalogUri, unreadable, 'text/turtle');

    await expect(upload(pod, 'new.png')).rejects.toThrow(catalogUri);
    expect(pod.body(catalogUri)).toBe(unreadable);
  });

  it('creates a missing catalog only if nothing is there, with If-None-Match', async () => {
    const pod = new FakePod(root);

    await upload(pod, 'first.png');

    const put = pod.requests.find(({ method, url }) => method === 'PUT' && url === catalogUri);
    expect(put?.headers['if-none-match']).toBe('*');
    expect(parseCatalog(pod.body(catalogUri)!, catalogUri).map((entry) => entry.uri)).toEqual([instanceOf('first.png')]);
  });

  it('writes an existing catalog only on the version it read, with If-Match', async () => {
    const pod = new FakePod(root);
    pod.write(catalogUri, `${catalogHeader}\n${fileRow('kept.png')}`, 'text/turtle');

    await upload(pod, 'new.png');

    const put = pod.requests.find(({ method, url }) => method === 'PUT' && url === catalogUri);
    expect(put?.headers['if-match']).toMatch(/^"v\d+"$/);
    expect(parseCatalog(pod.body(catalogUri)!, catalogUri).map((entry) => entry.uri).sort()).toEqual([instanceOf('kept.png'), instanceOf('new.png')]);
  });
});
