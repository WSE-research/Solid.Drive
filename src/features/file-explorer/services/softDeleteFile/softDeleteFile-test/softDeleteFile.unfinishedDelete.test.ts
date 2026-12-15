/**
 * A move to the Recycle Bin either finishes or can be finished. Runs
 * softDeleteFile against an in-memory pod with the real copy, delete,
 * catalog, and restore code: a catalog row that could not be removed is
 * reported, and a delete that stopped half-way, after the binary was
 * deleted, is finished by deleting the item again, or by a restore that
 * replaces what is left, without a second Recycle Bin entry.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFile } from '../softDeleteFile-file/softDeleteFile';
import { CATALOG_ENTRY_NOT_REMOVED } from '@/features/file-explorer/services/deleteResource';
import { restoreTrashedFile } from '@/features/file-explorer/services/restoreTrashedFile';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { writeTombstone } from '@/infrastructure/solid/tombstone';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const container = `${root}docs/report.txt/`;
const binary = `${container}report.txt`;
const index = `${container}index.ttl`;
const REPORT = 'the report';
const DOCUMENT = 'http://schema.org/DigitalDocument';

// The row as My Files passes it for a catalogued file.
const entry: SharedEntry = {
  metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: REPORT.length,
  title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: `${root}docs/`,
};

async function seed(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(binary, REPORT);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: `${root}docs/`, mediaType: 'text/plain',
    byteSize: REPORT.length, title: 'report.txt', description: '', modified: entry.modified, publisherWebId: owner, fetch: pod.fetch,
  });
  return pod;
}

const moveToBin = (pod: FakePod, id: string, rowEntry: SharedEntry = entry) =>
  softDeleteFile({ containerUri: container, storageRootUri: root, catalogUri, entry: rowEntry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: id });

const hasRow = (pod: FakePod) => parseCatalog(pod.body(catalogUri) ?? '', catalogUri).some((row) => row.uri === index);
const trashRows = (pod: FakePod) => parseCatalog(pod.body(trashCatalogUri) ?? '', trashCatalogUri);

/** The catalog answers 503 to the check that removing a row starts with. */
const catalogUnavailable = (pod: FakePod) => {
  pod.intercept = (request) =>
    request.method === 'HEAD' && request.url === catalogUri ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;
};

/** The connection drops right after the binary's DELETE reached the server. */
const offlineAfterBinaryDelete = (pod: FakePod) => {
  let offline = false;
  pod.intercept = (request) => {
    if (offline) return new TypeError('Failed to fetch');
    if (request.method === 'DELETE' && request.url === binary) offline = true;
    return undefined;
  };
};

describe('softDeleteFile when the catalog row cannot be removed', () => {
  it('does not report success, but that the entry is still listed, while the file is in the Recycle Bin', async () => {
    const pod = await seed();
    catalogUnavailable(pod);

    const result = await moveToBin(pod, 'item-1');

    expect(result).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED, partlyMoved: true });
    expect(pod.has(binary)).toBe(false);
    expect(pod.body(`${root}trash/item-1/payload`)).toBe(REPORT);
    expect(hasRow(pod)).toBe(true);
  });

  it('removes the row left behind when the file is deleted again, and keeps the file in the Recycle Bin once', async () => {
    const pod = await seed();
    catalogUnavailable(pod);
    await moveToBin(pod, 'item-1');
    pod.intercept = () => undefined;

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(hasRow(pod)).toBe(false);
    expect(pod.has(container)).toBe(false);
    expect(trashRows(pod).map((row) => row.uri)).toEqual([`${root}trash/item-1/index.ttl`]);
    expect(pod.has(`${root}trash/item-2/`)).toBe(false);
    expect(pod.urlsWithBody(REPORT)).toEqual([`${root}trash/item-1/payload`]);
  });
});

describe('restoreTrashedFile when only the row of the trashed file is left at its location', () => {
  it('restores the file, since nothing is in the way', async () => {
    const pod = await seed();
    catalogUnavailable(pod);
    await moveToBin(pod, 'item-1');
    pod.intercept = () => undefined;
    const row = trashRows(pod)[0];
    const trashEntry: SharedEntry = {
      metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType, byteSize: row.byteSize,
      title: row.title, description: row.description, modified: row.modified,
    };

    const restored = await restoreTrashedFile({
      trashItemContainerUri: `${root}trash/item-1/`, storageRootUri: root, catalogUri, entry: trashEntry, ownerWebId: owner, fetch: pod.fetch, resolution: 'replace',
    });

    expect(restored).toMatchObject({ ok: true, restoredContainerUri: container });
    expect(pod.body(binary)).toBe(REPORT);
    expect(hasRow(pod)).toBe(true);
  });
});

describe('softDeleteFile after a delete that stopped right after the binary was deleted', () => {
  async function interrupted(): Promise<FakePod> {
    const pod = await seed();
    offlineAfterBinaryDelete(pod);
    const first = await moveToBin(pod, 'item-1');
    expect(first.ok).toBe(false);
    // What is left: the description and the row; the file itself is in the Recycle Bin.
    expect(pod.has(binary)).toBe(false);
    expect(pod.has(index)).toBe(true);
    expect(hasRow(pod)).toBe(true);
    expect(pod.body(`${root}trash/item-1/payload`)).toBe(REPORT);
    pod.intercept = () => undefined;
    return pod;
  }

  it('finishes the cleanup when the item is deleted again', async () => {
    const pod = await interrupted();

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect({ indexLeft: pod.has(index), containerLeft: pod.has(container), rowLeft: hasRow(pod) }).toEqual({
      indexLeft: false,
      containerLeft: false,
      rowLeft: false,
    });
    expect(pod.has(`${root}trash/item-2/`)).toBe(false);
    expect(trashRows(pod)).toHaveLength(1);
  });

  it('finishes the cleanup also when the row does not name the binary, as the classic layout passes it', async () => {
    const pod = await interrupted();

    const retry = await moveToBin(pod, 'item-2', { ...entry, binaryUri: index });

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(pod.has(container)).toBe(false);
    expect(hasRow(pod)).toBe(false);
  });

  it('passes over rows of other items, and rows that name something outside the Recycle Bin, to find the entry', async () => {
    const pod = await seed();
    const addTrashRow = (instanceUri: string, title: string) =>
      appendToCatalog({
        catalogUri: trashCatalogUri, instanceUri, binaryUri: `${instanceUri}#payload`, classUri: DOCUMENT, parentUri: '',
        mediaType: 'text/plain', byteSize: 1, title, description: '', modified: entry.modified, publisherWebId: owner, fetch: pod.fetch,
      });
    // Listed before the entry of the interrupted delete.
    await addTrashRow(`${root}trash/0-other/index.ttl`, 'other.txt');
    // A row of the same name that points at the item itself, not into the Recycle Bin.
    await addTrashRow(index, 'report.txt');
    offlineAfterBinaryDelete(pod);
    await moveToBin(pod, 'item-1');
    pod.intercept = () => undefined;

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(hasRow(pod)).toBe(false);
    // Neither the other row nor the one that names the item made the delete read a tombstone there.
    expect(pod.requests.some(({ url }) => url === `${root}trash/0-other/tombstone.ttl` || url === `${container}tombstone.ttl`)).toBe(false);
  });

  it('lets a restore with "Replace" bring the file back over what is left', async () => {
    const pod = await interrupted();
    const row = trashRows(pod)[0];
    const trashEntry: SharedEntry = {
      metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType, byteSize: row.byteSize,
      title: row.title, description: row.description, modified: row.modified,
    };

    const restored = await restoreTrashedFile({
      trashItemContainerUri: `${root}trash/item-1/`, storageRootUri: root, catalogUri, entry: trashEntry, ownerWebId: owner, fetch: pod.fetch, resolution: 'replace',
    });

    expect(restored).toMatchObject({ ok: true, restoredContainerUri: container });
    expect(pod.body(binary)).toBe(REPORT);
    expect(pod.has(index)).toBe(true);
    expect(parseCatalog(pod.body(catalogUri) ?? '', catalogUri).filter((catalogRow) => catalogRow.uri === index)).toHaveLength(1);
    expect(pod.has(`${root}trash/item-1/`)).toBe(false);
    expect(trashRows(pod)).toEqual([]);
  });
});

describe('softDeleteFile on what is left of a file without an entry in the Recycle Bin', () => {
  it('removes nothing when another app deleted the binary, since nothing would keep a copy of the description', async () => {
    const pod = await seed();
    await pod.fetch(binary, { method: 'DELETE' });
    const before = pod.descendants(root);

    const result = await moveToBin(pod, 'item-1');

    expect(result).toEqual({ ok: false, reason: 'File is not present in the active area' });
    expect(pod.descendants(root)).toEqual(before);
    expect(hasRow(pod)).toBe(true);
  });

  it('removes nothing when the Recycle Bin only holds an entry of the same name from another place', async () => {
    const pod = await seed();
    await pod.fetch(binary, { method: 'DELETE' });
    const elsewhere = `${root}trash/elsewhere/`;
    pod.write(`${elsewhere}payload`, 'ANOTHER REPORT');
    await writeTombstone(`${elsewhere}tombstone.ttl`, {
      kind: 'file', originalContainerUri: `${root}archive/report.txt/`, originalParentUri: `${root}archive/`, originalCatalogUri: catalogUri,
      originalInstanceUri: `${root}archive/report.txt/index.ttl`, originalBinaryName: 'report.txt', originalClassUri: DOCUMENT,
      hasAclSnapshot: false, deletedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-31T00:00:00.000Z',
    }, pod.fetch);
    await appendToCatalog({
      catalogUri: trashCatalogUri, instanceUri: `${elsewhere}index.ttl`, binaryUri: `${elsewhere}payload`, classUri: DOCUMENT, parentUri: '',
      mediaType: 'text/plain', byteSize: 14, title: 'report.txt', description: '', modified: entry.modified, publisherWebId: owner, fetch: pod.fetch,
    });

    const result = await moveToBin(pod, 'item-1');

    expect(result).toEqual({ ok: false, reason: 'File is not present in the active area' });
    expect(pod.has(index)).toBe(true);
    expect(hasRow(pod)).toBe(true);
  });

  it('finds the earlier entry in a Recycle Bin catalog stored as JSON-LD, which it reads as the file list does', async () => {
    const pod = await seed();
    catalogUnavailable(pod);
    await moveToBin(pod, 'item-1');
    pod.intercept = () => undefined;
    const [row] = trashRows(pod);
    pod.write(trashCatalogUri, JSON.stringify({
      '@context': { dcat: 'http://www.w3.org/ns/dcat#', dcterms: 'http://purl.org/dc/terms/' },
      '@graph': [
        { '@id': trashCatalogUri, '@type': 'dcat:Catalog', 'dcat:dataset': { '@id': row.uri } },
        { '@id': row.uri, '@type': 'dcat:Dataset', 'dcterms:title': row.title },
      ],
    }), 'application/ld+json');

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(hasRow(pod)).toBe(false);
    expect(pod.has(`${root}trash/item-2/`)).toBe(false);
  });

  it('removes nothing when the Recycle Bin cannot be read', async () => {
    const pod = await seed();
    await pod.fetch(binary, { method: 'DELETE' });
    pod.intercept = (request) =>
      request.url === trashCatalogUri ? new Response(null, { status: 500, statusText: 'Internal Server Error' }) : undefined;

    const result = await moveToBin(pod, 'item-1');

    expect(result).toEqual({ ok: false, reason: `Could not read ${trashCatalogUri}: 500 Internal Server Error` });
    expect(pod.has(index)).toBe(true);
    expect(hasRow(pod)).toBe(true);
  });
});

describe('softDeleteFile when a step of finishing an earlier delete fails', () => {
  async function interrupted(): Promise<FakePod> {
    const pod = await seed();
    offlineAfterBinaryDelete(pod);
    await moveToBin(pod, 'item-1');
    pod.intercept = () => undefined;
    return pod;
  }

  it('keeps the row and says so when it still cannot be removed', async () => {
    const pod = await interrupted();
    catalogUnavailable(pod);

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    expect(pod.has(container)).toBe(false);
    expect(hasRow(pod)).toBe(true);
  });

  it('keeps the row when the description cannot be deleted', async () => {
    const pod = await interrupted();
    pod.intercept = (request) =>
      request.method === 'DELETE' && request.url === index ? new Response(null, { status: 403, statusText: 'Forbidden' }) : undefined;

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: false, reason: `${index}: 403 Forbidden` });
    expect(pod.has(index)).toBe(true);
    expect(hasRow(pod)).toBe(true);
  });

  it('deletes nothing when the binary is written again while the delete is finished', async () => {
    const pod = await interrupted();
    let listings = 0;
    pod.intercept = (request) => {
      // The second listing of the container in this attempt, right before the description is deleted.
      if (request.method === 'GET' && request.url === container && ++listings === 2) pod.write(binary, 'NEW VERSION');
      return undefined;
    };

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: false, reason: expect.stringContaining('Someone else changed the file') });
    expect(pod.body(binary)).toBe('NEW VERSION');
    expect(pod.has(index)).toBe(true);
    expect(hasRow(pod)).toBe(true);
  });

  it('removes nothing when the tombstone of a candidate entry cannot be read', async () => {
    const pod = await interrupted();
    pod.intercept = (request) =>
      request.url === `${root}trash/item-1/tombstone.ttl` ? new Response(null, { status: 500, statusText: 'Internal Server Error' }) : undefined;

    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: false, reason: expect.stringContaining(`${root}trash/item-1/tombstone.ttl`) });
    expect(pod.has(index)).toBe(true);
    expect(hasRow(pod)).toBe(true);
  });
});

describe('softDeleteFile when the binary cannot be checked', () => {
  it.each([
    ['answers 403', () => new Response(null, { status: 403, statusText: 'Forbidden' }), `${binary}: 403 Forbidden`],
    ['answers 503', () => new Response(null, { status: 503, statusText: 'Service Unavailable' }), `${binary}: 503 Service Unavailable`],
    ['fails on the network', () => new TypeError('Failed to fetch'), 'Failed to fetch'],
  ])('reports the failed check and writes nothing when the check %s', async (_label, answer, reason) => {
    const pod = await seed();
    const before = pod.descendants(root);
    const writesBefore = pod.writes().length;
    pod.intercept = (request) => (request.method === 'HEAD' && request.url === binary ? answer() : undefined);

    const result = await moveToBin(pod, 'item-1');

    expect(result).toEqual({ ok: false, reason });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.descendants(root)).toEqual(before);
  });
});

describe('softDeleteFile on a container that holds more than the file, when the catalog is unavailable', () => {
  it('moves the container as a folder, says that it is still listed, and removes the row when deleted again', async () => {
    const pod = await seed();
    pod.write(`${container}notes-of-another-app.ttl`, 'EXTRA', 'text/turtle');
    catalogUnavailable(pod);

    const first = await moveToBin(pod, 'item-1');

    expect(first).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    expect(pod.has(container)).toBe(false);
    expect(pod.body(`${root}trash/item-1/payload/notes-of-another-app.ttl`)).toBe('EXTRA');
    expect(hasRow(pod)).toBe(true);

    pod.intercept = () => undefined;
    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(hasRow(pod)).toBe(false);
    expect(trashRows(pod).map((row) => row.uri)).toEqual([`${root}trash/item-1/`]);
  });
});

describe('softDeleteFile on the row of a file whose folder went to the Recycle Bin without its rows', () => {
  it('removes the row, since the folder entry holds the file', async () => {
    const pod = await seed();
    catalogUnavailable(pod);
    const folderMove = await softDeleteFolder({
      containerUri: `${root}docs/`, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'folder-1',
    });
    expect(folderMove).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED, partlyMoved: true });
    expect(pod.body(`${root}trash/folder-1/payload/report.txt/report.txt`)).toBe(REPORT);
    expect(hasRow(pod)).toBe(true);
    pod.intercept = () => undefined;

    // The row is still found by search, and deleted from there.
    const retry = await moveToBin(pod, 'item-2');

    expect(retry).toEqual({ ok: true, trashItemContainerUri: `${root}trash/folder-1/` });
    expect(hasRow(pod)).toBe(false);
    expect(pod.has(`${root}trash/item-2/`)).toBe(false);
  });
});
