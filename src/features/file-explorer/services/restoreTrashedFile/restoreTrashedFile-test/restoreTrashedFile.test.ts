import { describe, it, expect, vi, beforeEach } from 'vitest';
import { restoreTrashedFile } from '../restoreTrashedFile-file/restoreTrashedFile';
import { buildTombstoneTurtle, type Tombstone } from '@/infrastructure/solid/tombstone';
import type { FetchFn } from '@/types/solid';
import type { SharedEntry } from '@/types/sharing';

const mockAppendToCatalog = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/infrastructure/solid/catalog')>();
  return { ...actual, appendToCatalog: (...args: unknown[]) => mockAppendToCatalog(...args) };
});

const mockRestoreAclFromSnapshot = vi.fn().mockResolvedValue(true);
const mockWriteOwnerOnlyAcl = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/wac/aclSnapshot', () => ({
  restoreAclFromSnapshot: (...args: unknown[]) => mockRestoreAclFromSnapshot(...args),
  // As the real one: the saved rule, else a rule that admits only the owner.
  restoreAclOrKeepPrivate: async (args: { targetResourceUri: string; ownerWebId?: string; fetch: unknown }) => {
    if (await mockRestoreAclFromSnapshot(args)) return true;
    await mockWriteOwnerOnlyAcl(args.targetResourceUri, args.ownerWebId, args.fetch);
    return false;
  },
}));

const mockDeleteResource = vi.fn().mockResolvedValue({ ok: true });
vi.mock('@/features/file-explorer/services/deleteResource', async (importOriginal) => ({
  CATALOG_ENTRY_NOT_REMOVED: (await importOriginal<typeof import('@/features/file-explorer/services/deleteResource')>()).CATALOG_ENTRY_NOT_REMOVED,
  deleteResource: (...args: unknown[]) => mockDeleteResource(...args),
  deleteResourceQuietly: (...args: unknown[]) => mockDeleteResource(...args).catch(() => {}),
}));

const mockNotifyCatalogChanged = vi.fn();
vi.mock('@/shared/hooks/useCatalogVersion', () => ({
  notifyCatalogChanged: (...args: unknown[]) => mockNotifyCatalogChanged(...args),
}));

const mockNotifyAclChanged = vi.fn();
vi.mock('@/shared/hooks/useAclVersion', () => ({
  notifyAclChanged: (...args: unknown[]) => mockNotifyAclChanged(...args),
}));

const mockSoftDeleteFile = vi.fn().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/trash/occupant/' });
vi.mock('@/features/file-explorer/services/softDeleteFile', () => ({
  softDeleteFile: (...args: unknown[]) => mockSoftDeleteFile(...args),
}));

const trashItemContainerUri = 'https://pod.example/trash/abc123/';
const tombstoneUri = `${trashItemContainerUri}tombstone.ttl`;
const trashPayloadUri = `${trashItemContainerUri}payload`;
const storageRootUri = 'https://pod.example/';
const originalContainerUri = 'https://pod.example/my-solid-app/photo-2024/';
const ownerWebId = 'https://owner.example/#me';

const baseTombstone: Tombstone = {
  kind: 'file',
  originalContainerUri,
  originalParentUri: 'https://pod.example/my-solid-app/',
  originalCatalogUri: 'https://pod.example/catalog.ttl',
  originalInstanceUri: `${originalContainerUri}index.ttl`,
  originalBinaryName: 'photo.jpg',
  originalClassUri: 'http://schema.org/ImageObject',
  hasAclSnapshot: true,
  deletedAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2026-01-31T00:00:00.000Z',
};

const trashEntry: SharedEntry = {
  metadataUri: `${trashItemContainerUri}index.ttl`,
  binaryUri: trashPayloadUri,
  classUri: 'http://schema.org/ImageObject',
  mediaType: 'image/jpeg',
  byteSize: 12345,
  title: 'photo',
  description: 'a photo',
  modified: '2026-01-01T00:00:00.000Z',
};

function okResponse(body = '', contentType?: string): Response {
  return new Response(body, { status: 200, headers: contentType ? { 'Content-Type': contentType } : undefined });
}

function errorResponse(status: number, statusText: string): Response {
  return new Response('', { status, statusText });
}

function makeFetch(overrides: Record<string, Response> = {}, tombstone: Tombstone | null = baseTombstone) {
  return vi.fn<FetchFn>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = `${method} ${url}`;
    // A clone, so that a response the restore asks for twice can be read twice.
    if (overrides[key]) return overrides[key].clone();
    if (overrides[url]) return overrides[url].clone();
    if (url === tombstoneUri) {
      return tombstone ? okResponse(buildTombstoneTurtle(tombstoneUri, tombstone), 'text/turtle') : errorResponse(404, 'Not Found');
    }
    if (method === 'HEAD' && url === `${originalContainerUri}index.ttl`) return errorResponse(404, 'Not Found');
    if (method === 'PUT') return okResponse('', undefined);
    if (url === trashPayloadUri) return okResponse('binary-data', 'image/jpeg');
    if (url === `${trashItemContainerUri}index.ttl`) return okResponse('<> a <#Dataset> .', 'text/turtle');
    // The restore lists the container it writes into: as the server lists an empty one.
    if (method === 'GET' && url.endsWith('/')) return okResponse('', 'text/turtle');
    return errorResponse(404, 'Not Found');
  });
}

function restoreArgs(overrides: Partial<Parameters<typeof restoreTrashedFile>[0]> = {}) {
  return {
    trashItemContainerUri,
    storageRootUri,
    entry: trashEntry,
    ownerWebId,
    // The signed-in user's catalog; here the same one the tombstone names.
    catalogUri: baseTombstone.originalCatalogUri,
    fetch: makeFetch(),
    ...overrides,
  };
}

describe('restoreTrashedFile', () => {
  beforeEach(() => {
    mockAppendToCatalog.mockClear().mockResolvedValue(undefined);
    mockRestoreAclFromSnapshot.mockClear().mockResolvedValue(true);
    mockWriteOwnerOnlyAcl.mockClear().mockResolvedValue(undefined);
    mockDeleteResource.mockClear().mockResolvedValue({ ok: true });
    mockNotifyCatalogChanged.mockClear();
    mockNotifyAclChanged.mockClear();
    mockSoftDeleteFile.mockClear().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/trash/occupant/' });
  });

  it('restores the file to its original location and returns aclRestored: true', async () => {
    const result = await restoreTrashedFile(restoreArgs());
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: true });
  });

  it('copies the binary and index.ttl from the trash item to the original location', async () => {
    const fetchFn = makeFetch();
    await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    const puts = fetchFn.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
      .map(([url]) => String(url));
    expect(puts).toContain(`${originalContainerUri}photo.jpg`);
    expect(puts).toContain(`${originalContainerUri}index.ttl`);
  });

  it('restores the ACL from the snapshot when the tombstone says one was captured', async () => {
    await restoreTrashedFile(restoreArgs());
    expect(mockRestoreAclFromSnapshot).toHaveBeenCalledWith({
      snapshotUri: `${trashItemContainerUri}acl-snapshot.ttl`,
      originalResourceUri: originalContainerUri,
      targetResourceUri: originalContainerUri,
      ownerWebId,
      fetch: expect.any(Function),
    });
  });

  it('keepBoth: restores the ACL to the new location and names the original one, so the rule can be rewritten', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));
    expect(mockRestoreAclFromSnapshot).toHaveBeenCalledWith({
      snapshotUri: `${trashItemContainerUri}acl-snapshot.ttl`,
      originalResourceUri: originalContainerUri,
      targetResourceUri: 'https://pod.example/my-solid-app/photo-2024%20(restored)/',
      ownerWebId,
      fetch: expect.any(Function),
    });
  });

  it('reports aclRestored: false, restores the file, and admits only the owner to it, when the saved rule was skipped', async () => {
    mockRestoreAclFromSnapshot.mockResolvedValueOnce(false);
    const result = await restoreTrashedFile(restoreArgs());
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: false });
    expect(mockAppendToCatalog).toHaveBeenCalledTimes(1);
    expect(mockWriteOwnerOnlyAcl).toHaveBeenCalledWith(originalContainerUri, ownerWebId, expect.any(Function));
  });

  it('skips ACL restore and reports aclRestored: false when the tombstone says none was captured', async () => {
    const tombstone = { ...baseTombstone, hasAclSnapshot: false };
    const result = await restoreTrashedFile(restoreArgs({ fetch: makeFetch({}, tombstone) }));
    expect(mockRestoreAclFromSnapshot).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: false });
  });

  it('fails, rolls back, and keeps the trash entry with its saved rule when the rule cannot be read or written', async () => {
    mockRestoreAclFromSnapshot.mockRejectedValueOnce(new Error('acl write failed'));
    const result = await restoreTrashedFile(restoreArgs());
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'acl write failed' });
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    // Only the rollback of the container it created: nothing of the trash entry is deleted.
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith(expect.objectContaining({ containerUri: originalContainerUri }));
  });

  it('appends the restored catalog row using the tombstone original catalog/instance URIs, not recomputed ones', async () => {
    await restoreTrashedFile(restoreArgs());
    expect(mockAppendToCatalog).toHaveBeenCalledWith({
      catalogUri: baseTombstone.originalCatalogUri,
      instanceUri: baseTombstone.originalInstanceUri,
      binaryUri: `${originalContainerUri}photo.jpg`,
      classUri: trashEntry.classUri,
      parentUri: 'https://pod.example/my-solid-app/',
      mediaType: trashEntry.mediaType,
      byteSize: trashEntry.byteSize,
      title: trashEntry.title,
      description: trashEntry.description,
      modified: trashEntry.modified,
      publisherWebId: ownerWebId,
      fetch: expect.any(Function),
    });
  });

  it('restores the file\'s catalog parent from the tombstone, not derived from its container URI', async () => {
    const tombstone = { ...baseTombstone, originalParentUri: 'https://pod.example/my-solid-app/vacation/' };
    await restoreTrashedFile(restoreArgs({ fetch: makeFetch({}, tombstone) }));

    expect(mockAppendToCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ parentUri: 'https://pod.example/my-solid-app/vacation/' }),
    );
  });

  it('restores a file that lived at the storage root with no catalog parent', async () => {
    const tombstone = { ...baseTombstone, originalParentUri: '' };
    await restoreTrashedFile(restoreArgs({ fetch: makeFetch({}, tombstone) }));

    expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({ parentUri: '' }));
  });

  it('removes the trash copy, targeting the trash catalog and the trashed item\'s metadata URI', async () => {
    await restoreTrashedFile(restoreArgs());
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri: trashItemContainerUri,
      fetch: expect.any(Function),
      catalogUri: 'https://pod.example/trash/catalog.ttl',
      metadataUri: trashEntry.metadataUri,
    });
  });

  it('notifies listeners that both the catalog and the ACL changed at the original location', async () => {
    await restoreTrashedFile(restoreArgs());
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(baseTombstone.originalCatalogUri);
    expect(mockNotifyAclChanged).toHaveBeenCalledWith(originalContainerUri);
  });

  it('falls back to sensible defaults when the entry\'s type, format, and title are all empty', async () => {
    const entry: SharedEntry = { ...trashEntry, classUri: '', mediaType: '', title: '' };
    await restoreTrashedFile(restoreArgs({ entry }));

    expect(mockAppendToCatalog).toHaveBeenCalledWith({
      catalogUri: baseTombstone.originalCatalogUri,
      instanceUri: baseTombstone.originalInstanceUri,
      binaryUri: `${originalContainerUri}photo.jpg`,
      classUri: 'http://schema.org/DigitalDocument',
      parentUri: 'https://pod.example/my-solid-app/',
      mediaType: 'application/octet-stream',
      byteSize: trashEntry.byteSize,
      title: 'photo-2024',
      description: trashEntry.description,
      modified: trashEntry.modified,
      publisherWebId: ownerWebId,
      fetch: expect.any(Function),
    });
  });

  it('returns missing-tombstone and writes nothing when the tombstone is absent', async () => {
    const fetchFn = makeFetch({}, null);
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'missing-tombstone' });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('returns missing-tombstone for a folder-kind tombstone, which restoreTrashedFolder owns instead', async () => {
    const folderTombstone = { ...baseTombstone, kind: 'folder' as const, originalBinaryName: '' };
    const fetchFn = makeFetch({}, folderTombstone);
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'missing-tombstone' });
  });

  it('returns occupied and writes nothing when the original location is occupied', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}index.ttl`]: okResponse('') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ reason: 'occupied' });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('returns occupied and writes nothing when only the binary path (not index.ttl) is occupied', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ reason: 'occupied' });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it.each([
    ['index.ttl', 401, 'Unauthorized'],
    ['index.ttl', 403, 'Forbidden'],
    ['index.ttl', 503, 'Service Unavailable'],
    ['photo.jpg', 403, 'Forbidden'],
    ['photo.jpg', 500, 'Internal Server Error'],
  ])('fails before it writes anything when the check of %s answers %i, since only "not found" means free', async (name, status, statusText) => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}${name}`]: errorResponse(status, statusText) });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({
      ok: false,
      reason: 'failed',
      detail: `Could not check whether ${originalContainerUri}${name} is free: ${status} ${statusText}`,
    });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    // Neither a rollback over the unchecked location nor a cleanup of the trash copy.
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('treats a location that answers 410 Gone as free', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}index.ttl`]: errorResponse(410, 'Gone'),
      [`HEAD ${originalContainerUri}photo.jpg`]: errorResponse(410, 'Gone'),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));
    expect(result).toMatchObject({ ok: true, restoredContainerUri: originalContainerUri });
  });

  it('keepBoth: fails before it writes anything when a candidate location cannot be checked', async () => {
    const candidate = 'https://pod.example/my-solid-app/photo-2024%20(restored)/';
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg'),
      [`HEAD ${candidate}index.ttl`]: errorResponse(503, 'Service Unavailable'),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));

    expect(result).toEqual({
      ok: false, reason: 'failed', detail: `Could not check whether ${candidate}index.ttl is free: 503 Service Unavailable`,
    });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('describes both versions in the conflict when the location is occupied', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg'),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.trashed).toEqual({ modified: trashEntry.modified, byteSize: trashEntry.byteSize });
  });

  it('leaves the trashed side blank when the trashed entry has no modified date or byte size', async () => {
    const entry: SharedEntry = { ...trashEntry, modified: '', byteSize: 0 };
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, entry }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.trashed).toEqual({ modified: undefined, byteSize: undefined });
  });

  it('describes the occupant from its own catalog row when it has one, instead of guessing from response headers', async () => {
    const occupantCatalog = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix dcterms: <http://purl.org/dc/terms/> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      <${baseTombstone.originalCatalogUri}> dcat:dataset <${baseTombstone.originalInstanceUri}> .
      <${baseTombstone.originalInstanceUri}> a dcat:Dataset ;
        dcterms:title "Occupant" ;
        dcterms:modified "2026-02-01T00:00:00.000Z"^^xsd:dateTime ;
        dcat:distribution <${baseTombstone.originalInstanceUri}#dist> .
      <${baseTombstone.originalInstanceUri}#dist> dcat:byteSize "9999"^^xsd:integer .
    `.trim();
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg'),
      [`GET ${baseTombstone.originalCatalogUri}`]: okResponse(occupantCatalog, 'text/turtle'),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.current).toEqual({ modified: '2026-02-01T00:00:00.000Z', byteSize: 9999 });
  });

  it('falls back to the occupant\'s response headers for its size and date when it has no catalog row', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}photo.jpg`]: new Response('', {
        status: 200,
        headers: { 'Last-Modified': 'Sun, 01 Feb 2026 00:00:00 GMT', 'Content-Length': '4096' },
      }),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.current).toEqual({
      modified: new Date('Sun, 01 Feb 2026 00:00:00 GMT').toISOString(),
      byteSize: 4096,
    });
  });

  it('reports "Unknown error" when reading the tombstone rejects with a non-Error value', async () => {
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (String(input) === tombstoneUri) throw 'plain string failure';
      return base(input, init);
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Unknown error' });
  });

  it('reports "Unknown error" when the occupancy check rejects with a non-Error value', async () => {
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'HEAD' && String(input) === `${originalContainerUri}index.ttl`) throw 'plain string failure';
      return base(input, init);
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Unknown error' });
  });

  it('replace: builds the moved-aside entry from the occupant\'s own catalog row when it has one', async () => {
    const occupantCatalog = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix dcterms: <http://purl.org/dc/terms/> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      <${baseTombstone.originalCatalogUri}> dcat:dataset <${baseTombstone.originalInstanceUri}> .
      <${baseTombstone.originalInstanceUri}> a dcat:Dataset ;
        dcterms:title "Occupant" ;
        dcterms:modified "2026-02-01T00:00:00.000Z"^^xsd:dateTime ;
        dcat:distribution <${baseTombstone.originalInstanceUri}#dist> .
      <${baseTombstone.originalInstanceUri}#dist> dcat:byteSize "9999"^^xsd:integer .
    `.trim();
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg'),
      [`GET ${baseTombstone.originalCatalogUri}`]: okResponse(occupantCatalog, 'text/turtle'),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(mockSoftDeleteFile).toHaveBeenCalledWith(
      expect.objectContaining({ entry: expect.objectContaining({ title: 'Occupant', byteSize: 9999 }) }),
    );
    expect(result.ok).toBe(true);
  });

  it('replace: moves the file in the way to the Recycle Bin, then restores into the freed location', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(mockSoftDeleteFile).toHaveBeenCalledWith(
      expect.objectContaining({ containerUri: originalContainerUri, catalogUri: baseTombstone.originalCatalogUri }),
    );
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: true });
    expect(mockAppendToCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ instanceUri: baseTombstone.originalInstanceUri, binaryUri: `${originalContainerUri}photo.jpg` }),
    );
  });

  it('replace: reports failure instead of restoring when moving the file in the way fails', async () => {
    mockSoftDeleteFile.mockResolvedValueOnce({ ok: false, reason: 'Missing permission' });
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('Missing permission') });
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
  });

  it('replace: flags occupantMovedToTrash when the restore itself fails after the file in the way was already moved', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(mockSoftDeleteFile).toHaveBeenCalled();
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline', occupantMovedToTrash: true });
  });

  it('keepBoth: restores under a new location instead of replacing what is already there', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));

    expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the restore to succeed');
    expect(result.restoredContainerUri).not.toBe(originalContainerUri);
    expect(result.restoredContainerUri.startsWith(originalContainerUri.replace(/\/$/, ''))).toBe(true);
    expect(result.restoredContainerUri).toBe('https://pod.example/my-solid-app/photo-2024%20(restored)/');
  });

  it('keepBoth: counts up to "(restored 2)" when the plain "(restored)" spot is also taken', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg'),
      [`HEAD https://pod.example/my-solid-app/photo-2024%20(restored)/index.ttl`]: okResponse(''),
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the restore to succeed');
    expect(result.restoredContainerUri).toBe('https://pod.example/my-solid-app/photo-2024%20(restored%202)/');
  });

  it('keepBoth: appends the catalog row under the new location\'s own instance uri, not the tombstone\'s original one', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}photo.jpg`]: okResponse('', 'image/jpeg') });
    await restoreTrashedFile(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));

    const [[appendArgs]] = mockAppendToCatalog.mock.calls;
    expect(appendArgs.instanceUri).not.toBe(baseTombstone.originalInstanceUri);
    expect(appendArgs.instanceUri.startsWith(originalContainerUri.replace(/\/$/, ''))).toBe(true);
  });

  it('bypasses cached responses when checking occupancy, so a location freed or claimed by another client is seen immediately', async () => {
    const fetchFn = makeFetch();
    await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    const occupancyChecks = fetchFn.mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === 'HEAD',
    );
    // index.ttl, the binary, and the container itself.
    expect(occupancyChecks.map(([url]) => String(url)).sort()).toEqual([
      originalContainerUri,
      `${originalContainerUri}index.ttl`,
      `${originalContainerUri}photo.jpg`,
    ]);
    for (const [, init] of occupancyChecks) {
      expect((init as RequestInit).cache).toBe('no-store');
    }
  });

  it('returns a failed result instead of throwing when reading the tombstone errors out', async () => {
    const fetchFn = makeFetch({ [`GET ${tombstoneUri}`]: errorResponse(500, 'Server Error') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('500') });
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  const deletesOf = (fetchFn: ReturnType<typeof makeFetch>): string[] =>
    fetchFn.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE').map(([url]) => String(url));

  /**
   * Serves what the restore wrote, with an entity tag, the way a pod does,
   * so that the rollback can tell its own copies; everything else goes to `base`.
   */
  /**
   * The text of a request body, read the way FakePod reads it. Not with
   * `new Response(body).text()`: under jsdom on Node 24 that turns a Blob
   * from `response.blob()` into the string "[object Blob]", so the copy
   * would no longer match its source.
   */
  const bodyText = async (body: BodyInit | null | undefined): Promise<string> =>
    body && typeof body === 'object' && 'text' in body ? (body as Blob).text() : String(body ?? '');

  const servingWrites = (base: FetchFn) => {
    const written = new Map<string, string>();
    return vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const response = await base(input, init);
      if (method === 'PUT' && response.ok) written.set(url, await bodyText(init?.body));
      if (method === 'GET' && written.has(url)) return new Response(written.get(url), { status: 200, headers: { ETag: '"w1"' } });
      return response;
    });
  };

  it('removes the container it created, only while it is empty, and leaves the trash copy intact, when the binary copy fails', async () => {
    const fetchFn = makeFetch({ [`GET ${trashPayloadUri}`]: errorResponse(500, 'Server Error') });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('500') });
    // The binary was never written, so there is nothing of its own to delete but the container.
    expect(deletesOf(fetchFn)).toEqual([]);
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri: originalContainerUri,
      fetch: fetchFn,
      onlyCopied: { uris: new Set(), versions: new Map() },
    });
  });

  it('rolls back the binary, index.ttl, the container it created, and then the access rule it wrote, when saving the catalog entry fails', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const aclUri = `${originalContainerUri}.acl`;
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}`]: errorResponse(404, 'Not Found'),
    });
    // The container answers once it has been created, and names its access rule.
    let created = false;
    const stateful = servingWrites(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'PUT' && url === originalContainerUri) created = true;
      if (method === 'HEAD' && url === originalContainerUri && created) {
        return new Response('', { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } });
      }
      return fetchFn(input, init);
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: stateful }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
    const deletes = stateful.mock.calls.filter(([, init]) => init?.method === 'DELETE');
    expect(deletes.map(([url]) => String(url))).toEqual([`${originalContainerUri}photo.jpg`, `${originalContainerUri}index.ttl`, aclUri]);
    // Each copy only as the version the restore wrote.
    expect(deletes.slice(0, 2).map(([, init]) => new Headers(init?.headers).get('If-Match'))).toEqual(['"w1"', '"w1"']);
    expect(mockDeleteResource).toHaveBeenCalledWith(expect.objectContaining({ containerUri: originalContainerUri }));
  });

  it('leaves a container that existed before in place, without the access rule it wrote onto it, when it rolls back', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    mockRestoreAclFromSnapshot.mockResolvedValueOnce(false);
    const aclUri = `${originalContainerUri}.acl`;
    // An empty container that the server left behind, without a rule of its own: free to restore into, but not this restore's to delete.
    const fetchFn = servingWrites(makeFetch({
      [`HEAD ${originalContainerUri}`]: new Response('', { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } }),
      [`GET ${originalContainerUri}`]: okResponse('', 'text/turtle'),
      [`PUT ${originalContainerUri}`]: errorResponse(409, 'Conflict'),
    }));
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
    expect(deletesOf(fetchFn)).toEqual([`${originalContainerUri}photo.jpg`, `${originalContainerUri}index.ttl`, aclUri]);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  describe('into a container that existed before with an access rule of its own', () => {
    const aclUri = `${originalContainerUri}.acl`;
    const ownRule = '<#owner> a <http://www.w3.org/ns/auth/acl#Authorization> .';
    const existingWithRule = (overrides: Record<string, Response> = {}) => servingWrites(makeFetch({
      [`HEAD ${originalContainerUri}`]: new Response('', { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } }),
      [`GET ${originalContainerUri}`]: okResponse('', 'text/turtle'),
      [`PUT ${originalContainerUri}`]: errorResponse(409, 'Conflict'),
      [`GET ${aclUri}`]: okResponse(ownRule, 'text/turtle'),
      ...overrides,
    }));
    const aclWrites = (fetchFn: ReturnType<typeof makeFetch>) =>
      fetchFn.mock.calls.filter(([url, init]) => String(url) === aclUri && init?.method && init.method !== 'GET' && init.method !== 'HEAD');

    it('puts that rule back, instead of deleting the one it wrote, when it rolls back', async () => {
      mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
      const fetchFn = existingWithRule();

      const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
      expect(aclWrites(fetchFn).map(([, init]) => [init?.method, init?.body])).toEqual([['PUT', ownRule]]);
    });

    it('still reports the failure, without saying that copies were left, when putting that rule back fails', async () => {
      mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
      const fetchFn = existingWithRule({ [`PUT ${aclUri}`]: errorResponse(503, 'Service Unavailable') });

      const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
      expect(aclWrites(fetchFn)).toHaveLength(1);
    });

    it('fails before writing the saved rule while that rule cannot be read, and touches no rule in the rollback', async () => {
      const fetchFn = existingWithRule({ [`GET ${aclUri}`]: errorResponse(503, 'Service Unavailable') });

      const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('503') });
      expect(mockRestoreAclFromSnapshot).not.toHaveBeenCalled();
      expect(mockWriteOwnerOnlyAcl).not.toHaveBeenCalled();
      expect(aclWrites(fetchFn)).toEqual([]);
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
    });
  });

  it('takes back the access rule it wrote, even while the container it created cannot be removed, once none of its copies is left', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    mockDeleteResource.mockRejectedValueOnce(new Error('network down'));
    const aclUri = `${originalContainerUri}.acl`;
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}`]: new Response('', { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } }),
      [`GET ${originalContainerUri}`]: okResponse('', 'text/turtle'),
    });

    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
    expect(deletesOf(fetchFn)).toContain(aclUri);
  });

  it('keeps the access rule it wrote, and says that a copy may be left, while its copy cannot be read', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const aclUri = `${originalContainerUri}.acl`;
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}`]: new Response('', { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } }),
      [`GET ${originalContainerUri}`]: okResponse('', 'text/turtle'),
      [`GET ${originalContainerUri}photo.jpg`]: errorResponse(503, 'Service Unavailable'),
    });

    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline', restoredCopiesLeft: true });
    expect(deletesOf(fetchFn)).toEqual([]);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('still rolls back its copies when the access rule it wrote cannot be found', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    // The container announces no access rule.
    const fetchFn = servingWrites(makeFetch({ [`HEAD ${originalContainerUri}`]: errorResponse(404, 'Not Found') }));

    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
    expect(deletesOf(fetchFn)).toEqual([`${originalContainerUri}photo.jpg`, `${originalContainerUri}index.ttl`]);
  });

  it('reports a failure, and writes nothing over it, when the place is taken after the check and what is there cannot be read', async () => {
    const binaryUri = `${originalContainerUri}photo.jpg`;
    let taken = false;
    const base = makeFetch({ [`PUT ${binaryUri}`]: errorResponse(412, 'Precondition Failed') });
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'PUT' && String(input) === binaryUri) taken = true;
      if (taken && init?.method === 'HEAD' && String(input) === binaryUri) throw new TypeError('network down');
      return base(input, init);
    });

    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: `${binaryUri} already exists.` });
    expect(deletesOf(fetchFn)).not.toContain(binaryUri);
  });

  it('ignores a failing rollback delete so the failure result still surfaces', async () => {
    mockAppendToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') throw new Error('rollback network down');
      return base(input, init);
    });
    const result = await restoreTrashedFile(restoreArgs({ fetch: fetchFn }));
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
  });

  it('reports "Unknown error" as the detail for a non-Error rejection', async () => {
    mockAppendToCatalog.mockRejectedValueOnce('plain string failure');
    const result = await restoreTrashedFile(restoreArgs());
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Unknown error' });
  });
});
