import { describe, it, expect, vi, beforeEach } from 'vitest';
import { softDeleteFile } from '../softDeleteFile-file/softDeleteFile';
import { CATALOG_ENTRY_NOT_REMOVED } from '@/features/file-explorer/services/deleteResource';
import { parseTombstone } from '@/infrastructure/solid/tombstone';
import { ROW_TARGET_REASONS } from '@/infrastructure/solid/catalogRowTarget';
import type { FetchFn } from '@/types/solid';
import type { SharedEntry } from '@/types/sharing';

const mockAppendToCatalog = vi.fn().mockResolvedValue(undefined);
const mockRemoveFromCatalog = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/infrastructure/solid/catalog')>();
  return {
    ...actual,
    appendToCatalog: (...args: unknown[]) => mockAppendToCatalog(...args),
    removeFromCatalog: (...args: unknown[]) => mockRemoveFromCatalog(...args),
  };
});

const mockSnapshotAcl = vi.fn().mockResolvedValue(true);
vi.mock('@/infrastructure/wac/aclSnapshot', () => ({
  snapshotAcl: (...args: unknown[]) => mockSnapshotAcl(...args),
}));

const mockCheckHasPermission = vi.fn().mockResolvedValue(true);
vi.mock('@/infrastructure/wac/wacAllow', () => ({
  checkHasPermission: (...args: unknown[]) => mockCheckHasPermission(...args),
}));

// Only the rollback of the trash copy still goes through the recursive delete.
const mockDeleteResource = vi.fn().mockResolvedValue({ ok: true });
vi.mock('@/features/file-explorer/services/deleteResource', async (importOriginal) => ({
  CATALOG_ENTRY_NOT_REMOVED: (await importOriginal<typeof import('@/features/file-explorer/services/deleteResource')>()).CATALOG_ENTRY_NOT_REMOVED,
  deleteResource: (...args: unknown[]) => mockDeleteResource(...args),
  deleteResourceQuietly: (...args: unknown[]) => mockDeleteResource(...args).catch(() => {}),
}));

const mockSoftDeleteFolder = vi.fn().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/trash/abc123/' });
vi.mock('@/features/file-explorer/services/softDeleteFolder', () => ({
  softDeleteFolder: (...args: unknown[]) => mockSoftDeleteFolder(...args),
}));

const mockNotifyCatalogChanged = vi.fn();
vi.mock('@/shared/hooks/useCatalogVersion', () => ({
  notifyCatalogChanged: (...args: unknown[]) => mockNotifyCatalogChanged(...args),
}));

const containerUri = 'https://pod.example/my-solid-app/photo-2024/';
const storageRootUri = 'https://pod.example/';
const catalogUri = 'https://pod.example/catalog.ttl';
const ownerWebId = 'https://owner.example/#me';
const trashItemContainerUri = 'https://pod.example/trash/abc123/';
const trashCatalogUri = 'https://pod.example/trash/catalog.ttl';
const sourceBinaryUri = `${containerUri}photo.jpg`;

const baseEntry: SharedEntry = {
  metadataUri: `${containerUri}index.ttl`,
  binaryUri: sourceBinaryUri,
  classUri: 'http://schema.org/ImageObject',
  mediaType: 'image/jpeg',
  byteSize: 12345,
  title: 'photo',
  description: 'a photo',
  modified: '2026-01-01T00:00:00.000Z',
};

const turtleWithChildren = (base: string, children: string[]): string =>
  [
    '@prefix ldp: <http://www.w3.org/ns/ldp#> .',
    `<${base}> ${children.map((child) => `ldp:contains <${child}>`).join(' ; ')} .`,
  ].join('\n');

function okResponse(body = '', contentType?: string): Response {
  return new Response(body, { status: 200, headers: contentType ? { 'Content-Type': contentType } : undefined });
}

function errorResponse(status: number, statusText: string): Response {
  return new Response('', { status, statusText });
}

function makeFetch(overrides: Record<string, Response> = {}): ReturnType<typeof vi.fn<FetchFn>> {
  // An ordinary file: its container holds the binary and index.ttl, nothing
  // else. A successful DELETE takes a resource out of the listing again.
  const inContainer = new Set([sourceBinaryUri, `${containerUri}index.ttl`]);
  return vi.fn<FetchFn>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key].clone();
    if (overrides[url]) return overrides[url].clone();
    if (method === 'HEAD' && (url === sourceBinaryUri || url === containerUri)) return okResponse();
    if (method === 'DELETE') inContainer.delete(url);
    if (method === 'PUT' || method === 'DELETE') return okResponse('', undefined);
    if (url === containerUri) {
      return okResponse(inContainer.size > 0 ? turtleWithChildren(containerUri, [...inContainer]) : '', 'text/turtle');
    }
    if (url === sourceBinaryUri) return okResponse('binary-data', 'image/jpeg');
    if (url === `${containerUri}index.ttl`) return okResponse('<> a <#Dataset> .', 'text/turtle');
    return errorResponse(404, 'Not Found');
  });
}

const deletesOf = (fetchFn: ReturnType<typeof makeFetch>): string[] =>
  fetchFn.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE').map(([url]) => String(url));

function softDeleteArgs(overrides: Partial<Parameters<typeof softDeleteFile>[0]> = {}) {
  return {
    containerUri,
    storageRootUri,
    catalogUri,
    entry: baseEntry,
    ownerWebId,
    fetch: makeFetch(),
    now: new Date('2026-01-15T00:00:00.000Z'),
    uniqueSuffix: 'abc123',
    ...overrides,
  };
}

describe('softDeleteFile', () => {
  beforeEach(() => {
    mockAppendToCatalog.mockClear().mockResolvedValue(undefined);
    mockSnapshotAcl.mockClear().mockResolvedValue(true);
    mockCheckHasPermission.mockClear().mockResolvedValue(true);
    mockDeleteResource.mockClear().mockResolvedValue({ ok: true });
    mockRemoveFromCatalog.mockClear().mockResolvedValue(undefined);
    mockSoftDeleteFolder.mockClear().mockResolvedValue({ ok: true, trashItemContainerUri });
    mockNotifyCatalogChanged.mockClear();
  });

  it('follows the copy-then-delete sequence and returns the trash container URI', async () => {
    const fetchFn = makeFetch();
    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: true, trashItemContainerUri });

    const puts = fetchFn.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
      .map(([url]) => String(url));
    expect(puts).toEqual([
      'https://pod.example/trash/',
      trashItemContainerUri,
      `${trashItemContainerUri}payload`,
      `${trashItemContainerUri}index.ttl`,
      `${trashItemContainerUri}tombstone.ttl`,
    ]);
  });

  it('checks the file is present and the agent has permission before touching anything', async () => {
    const fetchFn = makeFetch();
    await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(fetchFn).toHaveBeenCalledWith(sourceBinaryUri, { method: 'HEAD' });
    expect(mockCheckHasPermission).toHaveBeenCalledWith(sourceBinaryUri, containerUri, expect.any(Function));
  });

  it('fails cleanly without writing anything when the file is no longer present', async () => {
    const fetchFn = makeFetch({ [`HEAD ${sourceBinaryUri}`]: errorResponse(404, 'Not Found') });
    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'File is not present in the active area' });
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
  });

  it('fails cleanly without writing anything when the agent lacks permission', async () => {
    mockCheckHasPermission.mockResolvedValueOnce(false);
    const fetchFn = makeFetch();
    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'Missing permission to delete this file' });
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
  });

  it('snapshots the ACL of the original container into the trash item container', async () => {
    await softDeleteFile(softDeleteArgs());
    expect(mockSnapshotAcl).toHaveBeenCalledWith(
      containerUri,
      `${trashItemContainerUri}acl-snapshot.ttl`,
      expect.any(Function),
      // A server that announces no rule has none to lose.
      { noAclLinkMeansNoAcl: true },
    );
  });

  it('appends the trash catalog entry pointing at the fixed-name payload copy', async () => {
    await softDeleteFile(softDeleteArgs());
    expect(mockAppendToCatalog).toHaveBeenCalledWith({
      catalogUri: trashCatalogUri,
      instanceUri: `${trashItemContainerUri}index.ttl`,
      binaryUri: `${trashItemContainerUri}payload`,
      classUri: baseEntry.classUri,
      parentUri: "",
      mediaType: baseEntry.mediaType,
      byteSize: baseEntry.byteSize,
      title: baseEntry.title,
      description: baseEntry.description,
      modified: baseEntry.modified,
      publisherWebId: ownerWebId,
      fetch: expect.any(Function),
    });
  });

  it('removes exactly the two resources it copied and then the container, each with one DELETE, and then the catalog row', async () => {
    const fetchFn = makeFetch();
    await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    // Each resource, followed by a best-effort delete of an access rule of its own. Nothing is deleted recursively.
    expect(deletesOf(fetchFn)).toEqual([
      sourceBinaryUri,
      `${sourceBinaryUri}.acl`,
      `${containerUri}index.ttl`,
      `${containerUri}index.ttl.acl`,
      containerUri,
      `${containerUri}.acl`,
    ]);
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith(catalogUri, baseEntry.metadataUri, expect.any(Function));
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(catalogUri);
  });

  it('does not mind an access rule that cannot be deleted, since most resources have none', async () => {
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE' && String(input).endsWith('.acl')) throw new Error('offline');
      return base(input, init);
    });

    expect(await softDeleteFile(softDeleteArgs({ fetch: fetchFn }))).toEqual({ ok: true, trashItemContainerUri });
  });

  it('does not report success, but that the file is still listed, when the catalog row cannot be removed', async () => {
    mockRemoveFromCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch();

    expect(await softDeleteFile(softDeleteArgs({ fetch: fetchFn }))).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED, partlyMoved: true });
    // The file itself was moved all the same, and both lists are told to refresh.
    expect(deletesOf(fetchFn)).toContain(sourceBinaryUri);
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(catalogUri);
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(trashCatalogUri);
  });

  it('leaves the container, and its access rule, in place when something else appeared in it since the copy', async () => {
    const stranger = `${containerUri}added-by-another-client.txt`;
    let listings = 0;
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url === containerUri) {
        listings += 1;
        // Before the copy: the file. After the binary is gone: index.ttl and the stranger. After index.ttl is gone: the stranger.
        const listed = [[sourceBinaryUri, `${containerUri}index.ttl`], [`${containerUri}index.ttl`, stranger], [stranger]][listings - 1];
        return okResponse(turtleWithChildren(containerUri, listed), 'text/turtle');
      }
      if (method === 'DELETE' && url === containerUri) return errorResponse(409, 'Conflict');
      return base(input, init);
    });

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    // The file itself was moved; the container stays because it is not empty.
    expect(result).toEqual({ ok: true, trashItemContainerUri });
    const deletes = fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url));
    expect(deletes).toEqual([sourceBinaryUri, `${sourceBinaryUri}.acl`, `${containerUri}index.ttl`, `${containerUri}index.ttl.acl`, containerUri]);
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith(catalogUri, baseEntry.metadataUri, expect.any(Function));
  });

  it('stops, keeping index.ttl and the trash copy, when the binary is listed again after its delete', async () => {
    let listings = 0;
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if ((init?.method ?? 'GET') === 'GET' && String(input) === containerUri) {
        listings += 1;
        return okResponse(turtleWithChildren(containerUri, [sourceBinaryUri, `${containerUri}index.ttl`]), 'text/turtle');
      }
      return base(input, init);
    });

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: expect.stringContaining('Someone else changed the file'), partlyMoved: true });
    expect(listings).toBe(2);
    const deletes = fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url));
    expect(deletes).toEqual([sourceBinaryUri, `${sourceBinaryUri}.acl`]);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it.each([
    ['index.ttl cannot be deleted', 'index.ttl', `${containerUri}index.ttl: 403 Forbidden`],
    ['the empty container cannot be deleted', '', `${containerUri}: 403 Forbidden`],
  ])('leaves the trash copy intact and returns the failure when %s', async (_label, name, reason) => {
    let listings = 0;
    const base = makeFetch({ [`DELETE ${containerUri}${name}`]: errorResponse(403, 'Forbidden') });
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if ((init?.method ?? 'GET') === 'GET' && String(input) === containerUri) {
        listings += 1;
        // After the binary is gone only index.ttl is left; after index.ttl is gone, nothing.
        const listed = [[sourceBinaryUri, `${containerUri}index.ttl`], [`${containerUri}index.ttl`], []][listings - 1];
        return okResponse(listed.length > 0 ? turtleWithChildren(containerUri, listed) : '', 'text/turtle');
      }
      return base(input, init);
    });

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason, partlyMoved: true });
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
    expect(mockNotifyCatalogChanged).not.toHaveBeenCalled();
  });

  it('removes an empty container that the server only lets go once its access rule is gone', async () => {
    const base = makeFetch();
    let aclGone = false;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url === `${containerUri}.acl`) aclGone = true;
      if (init?.method === 'DELETE' && url === containerUri && !aclGone) return errorResponse(409, 'Conflict');
      return base(input, init);
    });

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: true, trashItemContainerUri });
    const deletes = fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url));
    // The access rule goes only after the container was found empty.
    expect(deletes.slice(-3)).toEqual([containerUri, `${containerUri}.acl`, containerUri]);
  });

  it('returns the failure when the container cannot be listed after the binary is gone', async () => {
    let listings = 0;
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if ((init?.method ?? 'GET') === 'GET' && String(input) === containerUri) {
        listings += 1;
        if (listings === 2) throw new Error('offline');
      }
      return base(input, init);
    });

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'offline', partlyMoved: true });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url))).toEqual([
      sourceBinaryUri, `${sourceBinaryUri}.acl`,
    ]);
  });

  it('writes a tombstone recording the original binary name, not "payload"', async () => {
    const fetchFn = makeFetch();
    await softDeleteFile(softDeleteArgs({ fetch: fetchFn, retentionDays: 10 }));

    const tombstonePut = fetchFn.mock.calls.find(
      ([url, init]) => url === `${trashItemContainerUri}tombstone.ttl` && (init as RequestInit | undefined)?.method === 'PUT',
    );
    const body = String((tombstonePut![1] as RequestInit).body);
    expect(body).toContain('2026-01-15T00:00:00.000Z');
    expect(body).toContain('2026-01-25T00:00:00.000Z');
    expect(body).toContain(containerUri);
    expect(body).toContain(catalogUri);
    expect(body).toContain(baseEntry.metadataUri);
    expect(body).toContain('photo.jpg');
    expect(body).toContain(baseEntry.classUri);
  });

  it('records the entry\'s parent folder in the tombstone, so restore can put it back where it was', async () => {
    const entry: SharedEntry = { ...baseEntry, parentUri: 'https://pod.example/my-solid-app/' };
    const fetchFn = makeFetch();
    await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn }));

    const tombstonePut = fetchFn.mock.calls.find(
      ([url, init]) => url === `${trashItemContainerUri}tombstone.ttl` && (init as RequestInit | undefined)?.method === 'PUT',
    );
    const body = String((tombstonePut![1] as RequestInit).body);
    expect(body).toContain(entry.parentUri);
  });

  it('notifies listeners that the trash catalog changed, on success', async () => {
    await softDeleteFile(softDeleteArgs());
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(trashCatalogUri);
  });

  it('still succeeds and records no ACL snapshot when the resource has none to begin with', async () => {
    mockSnapshotAcl.mockResolvedValueOnce(false);
    const fetchFn = makeFetch();
    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(true);
    const tombstonePut = fetchFn.mock.calls.find(
      ([url, init]) => url === `${trashItemContainerUri}tombstone.ttl` && (init as RequestInit | undefined)?.method === 'PUT',
    );
    const tombstone = parseTombstone(String((tombstonePut![1] as RequestInit).body), `${trashItemContainerUri}tombstone.ttl`);
    expect(tombstone?.hasAclSnapshot).toBe(false);
  });

  it('rolls back the trash copy and does not touch the original when the file\'s own access rule cannot be read', async () => {
    mockSnapshotAcl.mockRejectedValueOnce(new Error('acl unreadable'));
    const fetchFn = makeFetch();

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    // Restored without its rule, the file would fall under its folder's rule, which can admit more people.
    expect(result).toEqual({ ok: false, reason: 'acl unreadable' });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
  });

  it('rolls back the trash copy and does not touch the original when the binary copy fails', async () => {
    const fetchFn = makeFetch({ [`GET ${sourceBinaryUri}`]: errorResponse(500, 'Server Error') });
    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: expect.stringContaining('500') });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
  });

  it('rolls back the trash copy and does not touch the original when saving the trash catalog entry fails', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch();
    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'catalog offline' });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
  });

  describe('a container that holds more than the file', () => {
    const listing = (children: string[]) =>
      makeFetch({ [`GET ${containerUri}`]: okResponse(turtleWithChildren(containerUri, children), 'text/turtle') });

    it.each([
      ['a subfolder', [`${containerUri}sub/`, sourceBinaryUri, `${containerUri}index.ttl`], baseEntry],
      ['a second file', [sourceBinaryUri, `${containerUri}index.ttl`, `${containerUri}notes.txt`], baseEntry],
      ['two data files and no binary named by a row', [`${containerUri}index.ttl`, `${containerUri}people.ttl`, `${containerUri}groups.ttl`], { ...baseEntry, binaryUri: containerUri }],
      ['a file the app would hide', [sourceBinaryUri, `${containerUri}index.ttl`, `${containerUri}README`], baseEntry],
      ['another file where the row\'s binary should be', [`${containerUri}index.ttl`, `${containerUri}photo`], baseEntry],
    ])('moves the whole container to the Recycle Bin as a folder when it also holds %s', async (_label, children, entry) => {
      const fetchFn = listing(children);

      const result = await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn, retentionDays: 10 }));

      expect(result).toEqual({ ok: true, trashItemContainerUri });
      expect(mockSoftDeleteFolder).toHaveBeenCalledWith({
        containerUri,
        storageRootUri,
        catalogUri,
        ownerWebId,
        fetch: fetchFn,
        retentionDays: 10,
        now: new Date('2026-01-15T00:00:00.000Z'),
        uniqueSuffix: 'abc123',
        title: entry.title,
      });
      // The file delete itself copies and deletes nothing.
      expect(fetchFn.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${String(url)}`)).toEqual([
        `GET ${containerUri}`,
      ]);
      expect(mockCheckHasPermission).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      // The folder delete does not know the row keyed by this container's index.ttl.
      expect(mockRemoveFromCatalog).toHaveBeenCalledWith(catalogUri, entry.metadataUri, fetchFn);
      expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(catalogUri);
    });

    it('returns the folder delete\'s failure and leaves the catalog row alone when the folder could not be moved', async () => {
      mockSoftDeleteFolder.mockResolvedValueOnce({ ok: false, reason: 'Missing permission to delete this folder' });
      const fetchFn = listing([`${containerUri}sub/`, sourceBinaryUri, `${containerUri}index.ttl`]);

      const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: 'Missing permission to delete this folder' });
      expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
      expect(deletesOf(fetchFn)).toEqual([]);
    });

    it('reports that the item is still listed when its own catalog row cannot be removed after the move', async () => {
      mockRemoveFromCatalog.mockRejectedValueOnce(new Error('catalog offline'));
      const fetchFn = listing([`${containerUri}sub/`, sourceBinaryUri, `${containerUri}index.ttl`]);

      expect(await softDeleteFile(softDeleteArgs({ fetch: fetchFn }))).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
      expect(mockSoftDeleteFolder).toHaveBeenCalledTimes(1);
    });
  });

  it('locates the binary by listing the container when the entry has no binary URL', async () => {
    const entry: SharedEntry = { ...baseEntry, binaryUri: '' };
    const fetchFn = makeFetch();

    const result = await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn }));

    expect(result).toEqual({ ok: true, trashItemContainerUri });
    expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
    expect(fetchFn).toHaveBeenCalledWith(sourceBinaryUri, { cache: 'no-store' });
    expect(mockAppendToCatalog).toHaveBeenCalledWith(
      expect.objectContaining({
        catalogUri: trashCatalogUri,
        instanceUri: expect.any(String),
        binaryUri: `${trashItemContainerUri}payload`,
        fetch: expect.any(Function),
      }),
    );
  });

  it('treats a row whose binary is written with another percent-encoding as the listed file, not as a second one', async () => {
    const listed = `${containerUri}my%20photo(1).jpg`;
    const entry: SharedEntry = { ...baseEntry, binaryUri: `${containerUri}my%20photo%281%29.jpg` };
    const base = makeFetch();
    let binaryDeleted = false;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === entry.binaryUri) {
        if (method === 'DELETE') binaryDeleted = true;
        return method === 'GET' ? okResponse('binary-data', 'image/jpeg') : okResponse('');
      }
      // The server lists the binary in its own spelling.
      if (method === 'GET' && url === containerUri && !binaryDeleted) {
        return okResponse(turtleWithChildren(containerUri, [listed, `${containerUri}index.ttl`]), 'text/turtle');
      }
      return base(input, init);
    });

    const result = await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn }));

    expect(result).toEqual({ ok: true, trashItemContainerUri });
    expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
  });

  it('does not ask a plain file, which has no container of its own, for a listing', async () => {
    const fileUri = 'https://pod.example/notes/todo.txt';
    const entry: SharedEntry = { ...baseEntry, metadataUri: `${fileUri}index.ttl`, binaryUri: fileUri };
    const fetchFn = makeFetch();

    const result = await softDeleteFile(softDeleteArgs({ containerUri: fileUri, entry, fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: "Could not locate the file's binary payload" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('falls back to listing the container\'s contents when the entry\'s binary URL is actually the container itself', async () => {
    const entry: SharedEntry = { ...baseEntry, binaryUri: containerUri };
    const fetchFn = makeFetch();

    const result = await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn }));

    expect(result).toEqual({ ok: true, trashItemContainerUri });
    expect(mockAppendToCatalog).toHaveBeenCalledWith(
      expect.objectContaining({
        catalogUri: trashCatalogUri,
        instanceUri: expect.any(String),
        binaryUri: `${trashItemContainerUri}payload`,
        fetch: expect.any(Function),
      }),
    );
  });

  it('fails cleanly when no binary payload can be located', async () => {
    const entry: SharedEntry = { ...baseEntry, binaryUri: '' };
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'PUT') return okResponse('', undefined);
      if (url === containerUri) return okResponse(turtleWithChildren(containerUri, [`${containerUri}index.ttl`]), 'text/turtle');
      return errorResponse(404, 'Not Found');
    });

    const result = await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: "Could not locate the file's binary payload" });
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  describe('a catalog row that does not stand for this file', () => {
    it.each([
      ['a row for a plain file in the folder', 'https://pod.example/private/', 'https://pod.example/private/diary.txt', ROW_TARGET_REASONS.notInLayout],
      ['the index.ttl of another container', containerUri, 'https://pod.example/my-solid-app/other-2024/index.ttl', ROW_TARGET_REASONS.notInLayout],
      ['a folder row', 'https://pod.example/private/', 'https://pod.example/private/', ROW_TARGET_REASONS.notInLayout],
      ['a row in the inbox', 'https://pod.example/inbox/note/', 'https://pod.example/inbox/note/index.ttl', ROW_TARGET_REASONS.inbox],
      ['a row for an access rule', 'https://pod.example/docs/', 'https://pod.example/docs/.acl', ROW_TARGET_REASONS.accessRule],
    ])('moves nothing for %s, without a request', async (_label, rowContainerUri, rowUri, reason) => {
      const fetchFn = makeFetch();

      const result = await softDeleteFile(softDeleteArgs({ containerUri: rowContainerUri, entry: { ...baseEntry, metadataUri: rowUri }, catalogRow: { uri: rowUri }, fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    const fileRow = { uri: `${containerUri}index.ttl`, accessURL: sourceBinaryUri };
    const listing = (children: string[]) =>
      makeFetch({ [`GET ${containerUri}`]: okResponse(turtleWithChildren(containerUri, children), 'text/turtle') });

    it.each([
      ['no index.ttl of its own', [sourceBinaryUri, `${containerUri}notes.txt`]],
      ['a subfolder', [`${containerUri}sub/`, sourceBinaryUri, `${containerUri}index.ttl`]],
      ['a second file', [sourceBinaryUri, `${containerUri}index.ttl`, `${containerUri}notes.txt`]],
      ['another file where the row\'s binary should be', [`${containerUri}index.ttl`, `${containerUri}photo`]],
      ['the data files of another app', [`${containerUri}index.ttl`, `${containerUri}people.ttl`, `${containerUri}groups.ttl`]],
    ])('moves nothing for a file row whose container lists %s, and only reads its listing', async (_label, children) => {
      const fetchFn = listing(children);

      const result = await softDeleteFile(softDeleteArgs({ catalogRow: fileRow, fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: ROW_TARGET_REASONS.notOneFile });
      expect(fetchFn.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url)}`)).toEqual([`GET ${containerUri}`]);
      expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
    });

    it.each([
      ['the binary the row names', fileRow],
      ['one binary, when the row names none', { uri: fileRow.uri }],
    ])('moves a file row whose container holds its index.ttl and %s', async (_label, catalogRow) => {
      const fetchFn = makeFetch();

      const result = await softDeleteFile(softDeleteArgs({ catalogRow, fetch: fetchFn }));

      expect(result).toEqual({ ok: true, trashItemContainerUri });
      expect(deletesOf(fetchFn)).toContain(sourceBinaryUri);
      expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
    });
  });

  it('moves a container picked from the listing without a catalog row as the folder it is, also when it lists no index.ttl', async () => {
    const fetchFn = makeFetch({ [`GET ${containerUri}`]: okResponse(turtleWithChildren(containerUri, [sourceBinaryUri, `${containerUri}notes.txt`]), 'text/turtle') });

    const result = await softDeleteFile(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: true, trashItemContainerUri });
    expect(mockSoftDeleteFolder).toHaveBeenCalledWith(expect.objectContaining({ containerUri }));
  });

  describe('resources the Pod or the app needs', () => {
    const podWebId = 'https://pod.example/profile/card#me';

    it.each([
      ['the folder of the WebID document', 'https://pod.example/profile/', 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
      ['the WebID document itself, selected as a plain file', 'https://pod.example/profile/card', 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
      ['the app\'s own folder', 'https://pod.example/my-solid-app/', 'Solid.drive keeps its own data here. It cannot be deleted.'],
      ['the Recycle Bin', 'https://pod.example/trash/', 'This is the Recycle bin itself. It cannot be deleted.'],
      ['the storage root', 'https://pod.example/', 'This is the root of your Pod storage. It cannot be deleted.'],
    ])('refuses %s without reading, copying, or deleting anything', async (_label, protectedUri, reason) => {
      const fetchFn = makeFetch();

      const result = await softDeleteFile(softDeleteArgs({ containerUri: protectedUri, ownerWebId: podWebId, fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(mockCheckHasPermission).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it.each([
      ['the WebID document', 'https://pod.example/profile/card'],
      ['a file of another folder', 'https://pod.example/my-solid-app/other-2024/other.jpg'],
      ['a file reached by climbing out of the container', `${containerUri}../../profile/card`],
    ])('ignores a catalog row that names %s as the binary, and moves the file\'s own binary instead', async (_label, namedBinary) => {
      const entry: SharedEntry = { ...baseEntry, binaryUri: namedBinary };
      const fetchFn = makeFetch();

      const result = await softDeleteFile(softDeleteArgs({ entry, ownerWebId: podWebId, fetch: fetchFn }));

      expect(result).toEqual({ ok: true, trashItemContainerUri });
      // No request of any kind went to the resource the row named.
      expect(fetchFn.mock.calls.map(([url]) => String(url)).filter((url) => !url.startsWith(containerUri) && !url.startsWith('https://pod.example/trash/'))).toEqual([]);
      expect(deletesOf(fetchFn)).toContain(sourceBinaryUri);
    });
  });

  it('reports the failed listing, not a missing payload, when the container cannot be listed to locate the binary', async () => {
    const entry: SharedEntry = { ...baseEntry, binaryUri: '' };
    const fetchFn = makeFetch({ [`GET ${containerUri}`]: errorResponse(503, 'Service Unavailable') });

    const result = await softDeleteFile(softDeleteArgs({ entry, fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: `Failed to list ${containerUri}: 503 Service Unavailable` });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('still succeeds when no clock or trash-item ID is explicitly given', async () => {
    const result = await softDeleteFile({
      containerUri,
      storageRootUri,
      catalogUri,
      entry: baseEntry,
      ownerWebId,
      fetch: makeFetch(),
    });
    expect(result.ok).toBe(true);
  });

  it('reports "Unknown error" when a non-Error value is thrown mid-sequence', async () => {
    mockAppendToCatalog.mockRejectedValueOnce('plain string failure');
    const result = await softDeleteFile(softDeleteArgs());
    expect(result).toEqual({ ok: false, reason: 'Unknown error' });
  });

  it('falls back to the folder name and the given timestamp when the title, type, format, and modified date are all empty', async () => {
    const entry: SharedEntry = { ...baseEntry, classUri: '', mediaType: '', title: '', modified: '' };
    await softDeleteFile(softDeleteArgs({ entry }));

    expect(mockAppendToCatalog).toHaveBeenCalledWith({
      catalogUri: trashCatalogUri,
      instanceUri: expect.any(String),
      binaryUri: expect.any(String),
      classUri: 'http://schema.org/DigitalDocument',
      parentUri: "",
      mediaType: 'application/octet-stream',
      byteSize: baseEntry.byteSize,
      title: 'photo-2024',
      description: baseEntry.description,
      modified: '2026-01-15T00:00:00.000Z',
      publisherWebId: ownerWebId,
      fetch: expect.any(Function),
    });
  });
});
