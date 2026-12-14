/**
 * A location that could not be checked is not a free location: the
 * restore would otherwise write into a folder that exists, and its
 * rollback would delete it. Runs restoreTrashedFolder against an
 * in-memory pod with the real copy, delete, and catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog } from '@/infrastructure/solid/catalog';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const ownerWebId = `${root}profile/card#me`;
const folder = `${root}docs/`;
const sub = `${folder}sub/`;
const topFile = `${folder}report.txt/report.txt`;
const nestedFile = `${sub}notes.txt/notes.txt`;
const trashItem = `${root}trash/item-1/`;
const trashedSub = `${trashItem}payload/sub/`;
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

describe('restoreTrashedFolder when the original location cannot be checked', () => {
  const NEWER = 'a newer folder that took the old place';

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [500, 'Internal Server Error'],
    [503, 'Service Unavailable'],
  ])('fails before it writes anything when the check answers %i, and leaves the folder that is there alone', async (status, statusText) => {
    const pod = await seedTrashedFolder();
    pod.write(`${folder}newer.txt`, NEWER);
    pod.intercept = (request) =>
      request.method === 'HEAD' && request.url === folder ? new Response(null, { status, statusText }) : undefined;
    const writesBefore = pod.writes().length;

    const result = await restoreDocs(pod);

    expect(result).toEqual({
      ok: false, reason: 'failed', detail: `Could not check whether ${folder} is free: ${status} ${statusText}`,
    });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.descendants(folder)).toEqual([`${folder}newer.txt`]);
    expect(pod.urlsWithBody(NESTED)).toEqual([trashedNestedFile]);
  });

  it('reports the location as occupied when the check succeeds', async () => {
    const pod = await seedTrashedFolder();
    pod.write(`${folder}newer.txt`, NEWER);

    expect(await restoreDocs(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(pod.descendants(folder)).toEqual([`${folder}newer.txt`]);
  });

  it('keep both: fails before it writes anything when a candidate location cannot be checked', async () => {
    const pod = await seedTrashedFolder();
    pod.write(`${folder}newer.txt`, NEWER);
    const candidate = `${root}docs%20(restored)/`;
    pod.intercept = (request) =>
      request.method === 'HEAD' && request.url === candidate ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;
    const writesBefore = pod.writes().length;

    const result = await restoreDocs(pod, 'keepBoth');

    expect(result).toEqual({
      ok: false, reason: 'failed', detail: `Could not check whether ${candidate} is free: 503 Service Unavailable`,
    });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });
});
