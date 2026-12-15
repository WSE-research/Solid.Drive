/**
 * A listing of the trash payload that fails is not an empty folder: the
 * restore would otherwise bring back an empty folder and then delete the
 * trash entry that holds the only copy. Runs restoreTrashedFolder against
 * an in-memory pod with the real copy, delete, and catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const ownerWebId = `${root}profile/card#me`;
const folder = `${root}docs/`;
const sub = `${folder}sub/`;
const topFile = `${folder}report.txt/report.txt`;
const nestedFile = `${sub}notes.txt/notes.txt`;
const trashItem = `${root}trash/item-1/`;
const trashedSub = `${trashItem}payload/sub/`;
const trashedTopFile = `${trashItem}payload/report.txt/report.txt`;
const trashedNestedFile = `${trashedSub}notes.txt/notes.txt`;
const TOP = 'top-level report: the only copy';
const NESTED = 'nested notes: the only copy';
const DOCUMENT = 'http://schema.org/DigitalDocument';

/** A pod whose folder `docs/` (one file, one subfolder with a file) has been moved to the trash. */
async function seedTrashedFolder(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(topFile, TOP);
  pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(nestedFile, NESTED);
  pod.write(`${sub}notes.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendFolderToCatalog({
    catalogUri, folderUri: folder, parentUri: root, title: 'docs', modified: '2026-01-01T00:00:00.000Z',
    publisherWebId: ownerWebId, fetch: pod.fetch,
  });
  const deleted = await softDeleteFolder({
    containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  expect(pod.urlsWithBody(NESTED)).toEqual([trashedNestedFile]);
  return pod;
}

const restoreDocs = (pod: FakePod, resolution?: 'replace' | 'keepBoth') =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, resolution });

const trashCatalogRows = (pod: FakePod) => parseCatalog(pod.body(trashCatalogUri) ?? '', trashCatalogUri).map((row) => row.uri);

describe('restoreTrashedFolder when a listing of the trash payload fails', () => {
  it.each([
    ['answers 503 once', () => new Response(null, { status: 503, statusText: 'Service Unavailable' }), `Failed to list ${trashedSub}: 503 Service Unavailable`],
    ['answers 403 once', () => new Response(null, { status: 403, statusText: 'Forbidden' }), `Failed to list ${trashedSub}: 403 Forbidden`],
    ['is not valid Turtle', () => new Response('<html><body>Bad gateway</body></html>', { status: 200 }), `Failed to list ${trashedSub}: the listing is not valid Turtle`],
  ])('fails and keeps the whole trash entry when the listing of a payload subfolder %s', async (_label, response, detail) => {
    const pod = await seedTrashedFolder();
    pod.intercept = (request, nth) => (request.method === 'GET' && request.url === trashedSub && nth === 1 ? response() : undefined);

    const result = await restoreDocs(pod);

    expect(result).toEqual({ ok: false, reason: 'failed', detail });
    // The trash entry still holds every file, its tombstone, and its row.
    expect(pod.urlsWithBody(NESTED)).toEqual([trashedNestedFile]);
    expect(pod.urlsWithBody(TOP)).toEqual([trashedTopFile]);
    expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
    expect(trashCatalogRows(pod)).toEqual([trashItem]);
    // The half-restored copy was rolled back, so a second attempt is not "occupied".
    expect(pod.has(folder)).toBe(false);

    pod.intercept = () => undefined;
    expect(await restoreDocs(pod)).toMatchObject({ ok: true, restoredContainerUri: folder });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    expect(pod.urlsWithBody(TOP)).toEqual([topFile]);
  });
});
