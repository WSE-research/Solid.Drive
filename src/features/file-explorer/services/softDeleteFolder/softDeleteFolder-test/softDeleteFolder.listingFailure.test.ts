/**
 * A container listing that fails is not an empty folder. Runs
 * softDeleteFolder against an in-memory pod with the real copy, delete,
 * and catalog code, and lets one listing fail the way an overloaded
 * server or proxy does.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { restoreTrashedFolder } from '@/features/file-explorer/services/restoreTrashedFolder';
import { appendFolderToCatalog, appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { FakePod } from './fakePod';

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
const TOP = 'top-level report: the only copy';
const NESTED = 'nested notes: the only copy';
const DOCUMENT = 'http://schema.org/DigitalDocument';

async function seedFolderWithSubfolder(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(topFile, TOP);
  pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(nestedFile, NESTED);
  pod.write(`${sub}notes.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  const common = { catalogUri, modified: '2026-01-01T00:00:00.000Z', publisherWebId: ownerWebId, fetch: pod.fetch };
  await appendFolderToCatalog({ ...common, folderUri: folder, parentUri: root, title: 'docs' });
  await appendFolderToCatalog({ ...common, folderUri: sub, parentUri: folder, title: 'sub' });
  await appendToCatalog({
    ...common, instanceUri: `${folder}report.txt/index.ttl`, binaryUri: topFile, classUri: DOCUMENT, parentUri: folder,
    mediaType: 'text/plain', byteSize: TOP.length, title: 'report.txt', description: '',
  });
  await appendToCatalog({
    ...common, instanceUri: `${sub}notes.txt/index.ttl`, binaryUri: nestedFile, classUri: DOCUMENT, parentUri: sub,
    mediaType: 'text/plain', byteSize: NESTED.length, title: 'notes.txt', description: '',
  });
  return pod;
}

/** Answers the first `GET` of `url` with `response`; every later request reaches the pod. */
function failFirstListing(pod: FakePod, url: string, response: () => Response): void {
  pod.intercept = (request, nth) => (request.method === 'GET' && request.url === url && nth === 1 ? response() : undefined);
}

const moveDocsToBin = (pod: FakePod) =>
  softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, uniqueSuffix: 'item-1' });

const mainCatalogRows = (pod: FakePod) => parseCatalog(pod.body(catalogUri)!, catalogUri).map((row) => row.uri).sort();
const trashCatalogRows = (pod: FakePod) => parseCatalog(pod.body(trashCatalogUri) ?? '', trashCatalogUri).map((row) => row.uri);

describe('softDeleteFolder when a container listing fails', () => {
  it('moves the whole folder to the trash when every listing answers', async () => {
    const pod = await seedFolderWithSubfolder();

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(pod.urlsWithBody(NESTED)).toEqual([`${root}trash/item-1/payload/sub/notes.txt/notes.txt`]);
    expect(pod.urlsWithBody(TOP)).toEqual([`${root}trash/item-1/payload/report.txt/report.txt`]);
    expect(pod.has(folder)).toBe(false);
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [429, 'Too Many Requests'],
    [502, 'Bad Gateway'],
    [503, 'Service Unavailable'],
    [504, 'Gateway Timeout'],
  ])('fails and keeps every file in place when a subfolder listing answers %i once during the copy', async (status, statusText) => {
    const pod = await seedFolderWithSubfolder();
    const rowsBefore = mainCatalogRows(pod);
    failFirstListing(pod, sub, () => new Response(null, { status, statusText }));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: `Failed to list ${sub}: ${status} ${statusText}` });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    expect(pod.urlsWithBody(TOP)).toEqual([topFile]);
    expect(mainCatalogRows(pod)).toEqual(rowsBefore);
    // The partial trash copy was rolled back, and the trash lists nothing.
    expect(pod.descendants(`${root}trash/item-1/`)).toEqual([]);
    expect(pod.has(`${root}trash/item-1/`)).toBe(false);
    expect(trashCatalogRows(pod)).toEqual([]);
  });

  it('fails and keeps the whole folder when the listing of the folder itself fails once', async () => {
    const pod = await seedFolderWithSubfolder();
    failFirstListing(pod, folder, () => new Response(null, { status: 503, statusText: 'Service Unavailable' }));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: `Failed to list ${folder}: 503 Service Unavailable` });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    expect(pod.urlsWithBody(TOP)).toEqual([topFile]);
    expect(pod.has(`${root}trash/item-1/`)).toBe(false);
  });

  it('fails before it deletes anything when a listing is not valid Turtle', async () => {
    const pod = await seedFolderWithSubfolder();
    failFirstListing(pod, sub, () => new Response('<html><body>Bad gateway</body></html>', { status: 200 }));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: `Failed to list ${sub}: the listing is not valid Turtle` });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    expect(pod.urlsWithBody(TOP)).toEqual([topFile]);
    expect(pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(folder))).toEqual([]);
  });

  it('deletes nothing and removes its trash copy again when a listing fails while the original is checked before the delete', async () => {
    const pod = await seedFolderWithSubfolder();
    const rowsBefore = mainCatalogRows(pod);
    // The copy lists docs/sub/ first; the check before the delete lists it a second time.
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === sub && nth === 2
        ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
        : undefined;

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: `Failed to list ${sub}: 503 Service Unavailable` });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    expect(pod.urlsWithBody(TOP)).toEqual([topFile]);
    expect(pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(folder))).toEqual([]);
    expect(mainCatalogRows(pod)).toEqual(rowsBefore);
    expect(pod.has(`${root}trash/item-1/`)).toBe(false);
    expect(trashCatalogRows(pod)).toEqual([]);
  });

  it('does not say that part of the folder was moved when the listing of the folder fails before anything of it is deleted', async () => {
    const pod = await seedFolderWithSubfolder();
    // The copy lists docs/ first, the check before the delete second, and the delete of the original a third time.
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === folder && nth === 3
        ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
        : undefined;

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: `Failed to list ${folder}: 503 Service Unavailable` });
    expect(pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(folder))).toEqual([]);
    expect(pod.urlsWithBody(TOP)).toEqual([`${root}trash/item-1/payload/report.txt/report.txt`, topFile].sort());
  });

  it('keeps what was not deleted, and the complete trash copy, when a listing fails during the delete of the original', async () => {
    const pod = await seedFolderWithSubfolder();
    // The copy lists docs/sub/ first, the check before the delete second, and the delete of the original a third time.
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === sub && nth === 3
        ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
        : undefined;

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: `Failed to list ${sub}: 503 Service Unavailable`, partlyMoved: true });
    // The subfolder was not taken for empty: nothing in it, and not its access rule, was deleted.
    expect(pod.urlsWithBody(NESTED)).toEqual([`${root}trash/item-1/payload/sub/notes.txt/notes.txt`, nestedFile].sort());
    expect(pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(sub))).toEqual([]);
    expect(trashCatalogRows(pod)).toEqual([`${root}trash/item-1/`]);
  });

  it('leaves no trash entry that anything lists or restores when the rollback cannot finish either', async () => {
    const pod = await seedFolderWithSubfolder();
    const trashItem = `${root}trash/item-1/`;
    // The copy fails on docs/sub/, and the server then refuses to list the trash copy for the rollback.
    pod.intercept = (request) => {
      if (request.method !== 'GET') return undefined;
      if (request.url === sub || request.url === trashItem) return new Response(null, { status: 503, statusText: 'Service Unavailable' });
      return undefined;
    };

    const result = await moveDocsToBin(pod);
    pod.intercept = () => undefined;

    expect(result).toEqual({ ok: false, reason: `Failed to list ${sub}: 503 Service Unavailable` });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    // The half-written copy is still on the pod, but it has no tombstone and no trash-catalog row.
    expect(pod.has(`${trashItem}payload/`)).toBe(true);
    expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(false);
    expect(trashCatalogRows(pod)).toEqual([]);
    const restored = await restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch });
    expect(restored).toEqual({ ok: false, reason: 'missing-tombstone' });
  });
});
