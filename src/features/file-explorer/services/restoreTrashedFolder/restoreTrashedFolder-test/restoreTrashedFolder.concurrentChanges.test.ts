/**
 * A folder restore never writes over or into what another client wrote,
 * and its rollback removes only its own writes. Runs restoreTrashedFolder
 * against an in-memory pod with entity tags, strong and weak, and the real
 * copy, delete, and catalog code; "another client" writes at the moments
 * that matter.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod, type RecordedRequest } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const ownerWebId = `${root}profile/card#me`;
const folder = `${root}docs/`;
const sub = `${folder}sub/`;
const topFile = `${folder}report.txt/report.txt`;
const nestedFile = `${sub}notes.txt/notes.txt`;
const trashItem = `${root}trash/3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b/`;
const TOP = 'top-level report';
const NESTED = 'nested notes';
const THEIRS = 'written by another client';
const DOCUMENT = 'http://schema.org/DigitalDocument';

/** A pod whose folder `docs/` (one file, one subfolder with a file) has been moved to the trash. */
async function seedTrashedFolder(weakTags: boolean): Promise<FakePod> {
  const pod = new FakePod(root, { weakTags });
  pod.write(topFile, TOP);
  pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(nestedFile, NESTED);
  pod.write(`${sub}notes.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendFolderToCatalog({
    catalogUri, folderUri: folder, parentUri: root, title: 'docs', modified: '2026-01-01T00:00:00.000Z',
    publisherWebId: ownerWebId, fetch: pod.fetch,
  });
  const deleted = await softDeleteFolder({
    containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, uniqueSuffix: '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

/** Runs `change` once, right before the pod handles the first request that `when` matches. */
function onFirst(pod: FakePod, when: (request: RecordedRequest) => boolean, change: () => Response | undefined): void {
  let done = false;
  const before = pod.intercept;
  pod.intercept = (request, nth) => {
    if (!done && when(request)) {
      done = true;
      const answer = change();
      if (answer) return answer;
    }
    return before?.(request, nth);
  };
}

/** Makes every write to the main catalog fail, so that the restore fails after it wrote the folder. */
const failCatalogWrites = (pod: FakePod) => {
  pod.intercept = (request) =>
    request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD'
      ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
      : undefined;
};

const restoreDocs = (pod: FakePod, resolution?: 'replace' | 'keepBoth') =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, resolution });

/** The DELETE requests of the restore, after the folder was moved to the trash. */
const restoreDeletes = (pod: FakePod, since: number, when: (url: string) => boolean) =>
  pod.requests.slice(since).filter(({ method, url }) => method === 'DELETE' && when(url)).map(({ url }) => url);

const mainCatalogRows = (pod: FakePod) => parseCatalog(pod.body(catalogUri) ?? '', catalogUri).map((row) => row.uri).sort();
const trashStillComplete = (pod: FakePod) => {
  expect(pod.urlsWithBody(TOP)).toContain(`${trashItem}payload/report.txt/report.txt`);
  expect(pod.urlsWithBody(NESTED)).toContain(`${trashItem}payload/sub/notes.txt/notes.txt`);
  expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
};

describe.each([
  ['strong', false],
  ['weak', true],
] as const)('restoreTrashedFolder with %s entity tags', (_kind, weakTags) => {
  it('does not write into a folder that another client creates at the place after the check, and asks again', async () => {
    const pod = await seedTrashedFolder(weakTags);
    const since = pod.requests.length;
    const theirs = `${folder}theirs.txt`;
    onFirst(pod, (request) => request.method === 'PUT' && request.url === folder, () => {
      pod.write(theirs, THEIRS);
      return undefined;
    });

    const result = await restoreDocs(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied', conflict: { current: {} } });
    expect(pod.descendants(folder)).toEqual([theirs]);
    expect(pod.body(theirs)).toBe(THEIRS);
    expect(restoreDeletes(pod, since, (url) => url.startsWith(folder))).toEqual([]);
    trashStillComplete(pod);
  });

  it('does not write over a file that another client writes into the restored folder, and asks again', async () => {
    const pod = await seedTrashedFolder(weakTags);
    onFirst(pod, (request) => request.method === 'PUT' && request.url === nestedFile, () => {
      pod.write(nestedFile, THEIRS);
      return undefined;
    });

    const result = await restoreDocs(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied' });
    expect(pod.body(nestedFile)).toBe(THEIRS);
    trashStillComplete(pod);
  });

  it('removes everything it wrote, rules and catalog rows included, when nobody else wrote and the restore fails', async () => {
    const pod = await seedTrashedFolder(weakTags);
    const rowsBefore = mainCatalogRows(pod);
    failCatalogWrites(pod);

    const result = await restoreDocs(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.has(folder)).toBe(false);
    expect(mainCatalogRows(pod)).toEqual(rowsBefore);
    trashStillComplete(pod);
  });

  it('keeps a file that another client writes over during a failed restore, with the folders that hold it', async () => {
    const pod = await seedTrashedFolder(weakTags);
    const since = pod.requests.length;
    failCatalogWrites(pod);
    onFirst(pod, (request) => request.url === catalogUri && request.method === 'PUT', () => {
      pod.write(nestedFile, THEIRS);
      return undefined;
    });

    const result = await restoreDocs(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.body(nestedFile)).toBe(THEIRS);
    expect(restoreDeletes(pod, since, (url) => url === nestedFile)).toEqual([]);
    trashStillComplete(pod);
  });
  it('says that part of the folder in the way is in the Recycle Bin when another client edits it while "replace" moves it', async () => {
    const pod = await seedTrashedFolder(weakTags);
    // The folder in the way, at the same place.
    pod.write(topFile, 'top file in the way');
    pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
    pod.write(nestedFile, 'nested file in the way');
    pod.write(`${sub}notes.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
    await appendFolderToCatalog({
      catalogUri, folderUri: folder, parentUri: root, title: 'docs', modified: '2026-02-01T00:00:00.000Z',
      publisherWebId: ownerWebId, fetch: pod.fetch,
    });
    // Another client saves the nested file again while "replace" deletes the originals of the folder in the way.
    onFirst(pod, (request) => request.method === 'DELETE' && request.url === nestedFile, () => {
      pod.write(nestedFile, THEIRS);
      return undefined;
    });

    const result = await restoreDocs(pod, 'replace');

    expect(result).toMatchObject({ ok: false, reason: 'failed', occupantPartlyMovedToTrash: true });
    expect(result).not.toHaveProperty('occupantMovedToTrash');
    // What another client saved stays in place; the folder in the way, as it was, is in the Recycle Bin.
    expect(pod.body(nestedFile)).toBe(THEIRS);
    expect(pod.urlsWithBody('top file in the way')).toHaveLength(1);
    expect(pod.urlsWithBody('top file in the way')[0]).toMatch(/^https:\/\/pod\.example\/trash\/.+\/payload\/report\.txt\/report\.txt$/);
    expect(pod.urlsWithBody('nested file in the way')).toHaveLength(1);
    trashStillComplete(pod);
  });
});
