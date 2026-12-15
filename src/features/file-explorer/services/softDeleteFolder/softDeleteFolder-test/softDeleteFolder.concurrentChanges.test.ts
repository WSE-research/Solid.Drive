/**
 * Moving a folder to the Recycle Bin never deletes a version that another
 * client wrote, and never deletes what it did not copy. Runs
 * softDeleteFolder against an in-memory pod with entity tags, strong and
 * weak, and lets "another client" write at the moments that matter.
 */
import { describe, it, expect, vi } from 'vitest';
import { FOLDER_CHANGED_DURING_DELETE, FOLDER_CHANGED_WHILE_MOVED, softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { appendFolderToCatalog, appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { FakePod, type RecordedRequest } from './fakePod';
import type { FetchFn } from '@/types/solid';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const trashItem = `${root}trash/item-1/`;
const ownerWebId = `${root}profile/card#me`;
const folder = `${root}docs/`;
const sub = `${folder}sub/`;
const topContainer = `${folder}report.txt/`;
const topFile = `${topContainer}report.txt`;
const nestedContainer = `${sub}notes.txt/`;
const nestedFile = `${nestedContainer}notes.txt`;
const TOP = 'top-level report';
const NESTED = 'nested notes';
const EDITED = 'a newer version that another client saved';
const ADDED = 'a file that another client added';
const DOCUMENT = 'http://schema.org/DigitalDocument';

const tagKinds = [
  ['strong', false],
  ['weak', true],
] as const;

async function seedFolder(weakTags: boolean): Promise<FakePod> {
  const pod = new FakePod(root, { weakTags });
  pod.write(topFile, TOP);
  pod.write(`${topContainer}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(nestedFile, NESTED);
  pod.write(`${nestedContainer}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  const common = { catalogUri, modified: '2026-01-01T00:00:00.000Z', publisherWebId: ownerWebId, fetch: pod.fetch };
  await appendFolderToCatalog({ ...common, folderUri: folder, parentUri: root, title: 'docs' });
  await appendFolderToCatalog({ ...common, folderUri: sub, parentUri: folder, title: 'sub' });
  await appendToCatalog({
    ...common, instanceUri: `${topContainer}index.ttl`, binaryUri: topFile, classUri: DOCUMENT, parentUri: folder,
    mediaType: 'text/plain', byteSize: TOP.length, title: 'report.txt', description: '',
  });
  await appendToCatalog({
    ...common, instanceUri: `${nestedContainer}index.ttl`, binaryUri: nestedFile, classUri: DOCUMENT, parentUri: sub,
    mediaType: 'text/plain', byteSize: NESTED.length, title: 'notes.txt', description: '',
  });
  return pod;
}

/** Runs `change` once, right before the pod handles the first request that `when` matches. */
function onFirst(pod: FakePod, when: (request: RecordedRequest) => boolean, change: () => void): void {
  let done = false;
  pod.intercept = (request) => {
    if (!done && when(request)) {
      done = true;
      change();
    }
    return undefined;
  };
}

/** The trash entry is complete once its row is written; the originals are still all there then. */
const isTrashRowWrite = (request: RecordedRequest) => request.method === 'PUT' && request.url === trashCatalogUri;

const moveDocsToBin = (pod: FakePod) =>
  softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, uniqueSuffix: 'item-1' });

const mainCatalogRows = (pod: FakePod) => parseCatalog(pod.body(catalogUri)!, catalogUri).map((row) => row.uri).sort();
const trashCatalogRows = (pod: FakePod) => parseCatalog(pod.body(trashCatalogUri) ?? '', trashCatalogUri).map((row) => row.uri);
const deletesBelow = (pod: FakePod, containerUri: string) =>
  pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(containerUri)).map(({ url }) => url);

describe.each(tagKinds)('softDeleteFolder with %s entity tags', (_kind, weakTags) => {
  it('moves the whole folder when nobody else writes to it', async () => {
    const pod = await seedFolder(weakTags);

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.has(folder)).toBe(false);
    expect(pod.urlsWithBody(TOP)).toEqual([`${trashItem}payload/report.txt/report.txt`]);
    expect(pod.urlsWithBody(NESTED)).toEqual([`${trashItem}payload/sub/notes.txt/notes.txt`]);
    expect(mainCatalogRows(pod)).toEqual([]);
  });

  it('deletes every document of the folder only as the version it copied', async () => {
    const pod = await seedFolder(weakTags);

    await moveDocsToBin(pod);

    const documentDeletes = pod.requests.filter(
      ({ method, url }) => method === 'DELETE' && url.startsWith(folder) && !url.endsWith('/') && !url.endsWith('.acl'),
    );
    expect(documentDeletes.map(({ url }) => url).sort()).toEqual(
      [topFile, `${topContainer}index.ttl`, nestedFile, `${nestedContainer}index.ttl`].sort(),
    );
    for (const { headers } of documentDeletes) {
      if (weakTags) expect(headers['if-unmodified-since']).toBeDefined();
      else expect(headers['if-match']).toMatch(/^"v\d+"$/);
    }
  });

  it('keeps a file that another client edited after the copy, deletes nothing, and says that the folder changed', async () => {
    const pod = await seedFolder(weakTags);
    const rowsBefore = mainCatalogRows(pod);
    onFirst(pod, isTrashRowWrite, () => pod.write(nestedFile, EDITED));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_DURING_DELETE });
    expect(pod.body(nestedFile)).toBe(EDITED);
    expect(pod.body(topFile)).toBe(TOP);
    expect(deletesBelow(pod, folder)).toEqual([]);
    expect(mainCatalogRows(pod)).toEqual(rowsBefore);
    // Nothing was moved, so the Recycle Bin does not list a second copy of the folder.
    expect(pod.has(trashItem)).toBe(false);
    expect(trashCatalogRows(pod)).toEqual([]);
  });

  it('keeps a file that another client added after the copy, deletes nothing, and says that the folder changed', async () => {
    const pod = await seedFolder(weakTags);
    const added = `${sub}added.txt/added.txt`;
    onFirst(pod, isTrashRowWrite, () => pod.write(added, ADDED));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_DURING_DELETE });
    expect(pod.body(added)).toBe(ADDED);
    expect(pod.body(nestedFile)).toBe(NESTED);
    expect(deletesBelow(pod, folder)).toEqual([]);
    expect(trashCatalogRows(pod)).toEqual([]);
  });

  it('stops at a file that another client edits while the originals are deleted, and keeps both versions', async () => {
    const pod = await seedFolder(weakTags);
    onFirst(pod, (request) => request.method === 'DELETE' && request.url === nestedFile, () => pod.write(nestedFile, EDITED));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_WHILE_MOVED, partlyMoved: true });
    // The newer version is in place, with its description; the copied one is in the Recycle Bin.
    expect(pod.body(nestedFile)).toBe(EDITED);
    expect(pod.has(`${nestedContainer}index.ttl`)).toBe(true);
    expect(pod.urlsWithBody(NESTED)).toEqual([`${trashItem}payload/sub/notes.txt/notes.txt`]);
    // What was deleted before the change was found has its copy in the Recycle Bin, which lists it.
    expect(pod.urlsWithBody(TOP)).toEqual([`${trashItem}payload/report.txt/report.txt`]);
    expect(trashCatalogRows(pod)).toEqual([trashItem]);
    // The rows of what is still in place stay.
    expect(mainCatalogRows(pod)).toEqual([folder, `${nestedContainer}index.ttl`, sub].sort());
  });

  it('keeps a file that another client adds while the originals are deleted', async () => {
    const pod = await seedFolder(weakTags);
    const added = `${sub}added.txt`;
    onFirst(pod, (request) => request.method === 'DELETE' && request.url === nestedContainer, () => pod.write(added, ADDED));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_WHILE_MOVED, partlyMoved: true });
    expect(pod.body(added)).toBe(ADDED);
    expect(pod.has(sub)).toBe(true);
    expect(pod.urlsWithBody(NESTED)).toEqual([`${trashItem}payload/sub/notes.txt/notes.txt`]);
  });
});

describe('softDeleteFolder when the move is undone', () => {
  it('keeps the trash copy when its Recycle Bin row cannot be removed, so the Recycle Bin lists no entry without content', async () => {
    const pod = await seedFolder(false);
    let rowWritten = false;
    pod.intercept = (request) => {
      if (isTrashRowWrite(request) && !rowWritten) {
        rowWritten = true;
        pod.write(nestedFile, EDITED);
        return undefined;
      }
      return isTrashRowWrite(request) ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;
    };

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_DURING_DELETE });
    expect(pod.body(nestedFile)).toBe(EDITED);
    expect(deletesBelow(pod, folder)).toEqual([]);
    expect(trashCatalogRows(pod)).toEqual([trashItem]);
    expect(pod.urlsWithBody(NESTED)).toEqual([`${trashItem}payload/sub/notes.txt/notes.txt`]);
    expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
  });
});

describe('softDeleteFolder when a listing leaves something out', () => {
  it('deletes nothing when a subfolder was listed empty during the copy, and keeps what was not copied', async () => {
    const pod = await seedFolder(false);
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === sub && nth === 1 ? new Response('', { status: 200 }) : undefined;

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_DURING_DELETE });
    expect(pod.urlsWithBody(NESTED)).toEqual([nestedFile]);
    expect(deletesBelow(pod, folder)).toEqual([]);
  });

  it('stops the removal at the first resource that was not copied, also when only the delete sees it', async () => {
    const pod = await seedFolder(false);
    // The copy and the check before the delete both get an empty listing of sub/; the delete gets the real one.
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === sub && nth <= 2 ? new Response('', { status: 200 }) : undefined;

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: FOLDER_CHANGED_WHILE_MOVED, partlyMoved: true });
    expect(pod.body(nestedFile)).toBe(NESTED);
    expect(pod.has(`${nestedContainer}index.ttl`)).toBe(true);
    expect(deletesBelow(pod, sub)).toEqual([]);
    // What was copied and deleted before is in the Recycle Bin.
    expect(pod.urlsWithBody(TOP)).toEqual([`${trashItem}payload/report.txt/report.txt`]);
    expect(trashCatalogRows(pod)).toEqual([trashItem]);
  });

  it('reads every listing of the folder past the HTTP cache', async () => {
    const pod = await seedFolder(false);
    const listingCacheModes: Array<RequestCache | undefined> = [];
    const fetch: FetchFn = (input, init) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'GET' && url.startsWith(folder) && url.endsWith('/')) listingCacheModes.push(init?.cache);
      return pod.fetch(input, init);
    };

    await softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch, uniqueSuffix: 'item-1' });

    expect(listingCacheModes.length).toBeGreaterThan(0);
    expect(new Set(listingCacheModes)).toEqual(new Set(['no-store']));
  });
});
