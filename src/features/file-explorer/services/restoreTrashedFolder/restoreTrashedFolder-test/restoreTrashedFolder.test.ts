import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CATALOG_ENTRY_NOT_REMOVED } from '@/features/file-explorer/services/deleteResource';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { buildTombstoneTurtle, type Tombstone } from '@/infrastructure/solid/tombstone';
import type { FetchFn } from '@/types/solid';

const mockAppendToCatalog = vi.fn().mockResolvedValue(undefined);
const mockAppendFolderToCatalog = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/infrastructure/solid/catalog')>();
  return {
    ...actual,
    appendToCatalog: (...args: unknown[]) => mockAppendToCatalog(...args),
    appendFolderToCatalog: (...args: unknown[]) => mockAppendFolderToCatalog(...args),
  };
});

const mockRestoreAclFromSnapshot = vi.fn().mockResolvedValue(true);
const mockWriteOwnerOnlyAcl = vi.fn().mockResolvedValue(undefined);
// The owner-only rule a folder with saved rules gets while it is restored.
const mockKeepPrivateWhileRestoring = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/wac/aclSnapshot', () => ({
  restoreAclFromSnapshot: (...args: unknown[]) => mockRestoreAclFromSnapshot(...args),
  writeOwnerOnlyAcl: (...args: unknown[]) => mockKeepPrivateWhileRestoring(...args),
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

const mockSoftDeleteFolder = vi.fn().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/trash/occupant/' });
vi.mock('@/features/file-explorer/services/softDeleteFolder', () => ({
  softDeleteFolder: (...args: unknown[]) => mockSoftDeleteFolder(...args),
}));

const storageRootUri = 'https://pod.example/';
const trashItemContainerUri = 'https://pod.example/trash/abc123/';
const trashCatalogUri = 'https://pod.example/trash/catalog.ttl';
const tombstoneUri = `${trashItemContainerUri}tombstone.ttl`;
const snapshotUri = `${trashItemContainerUri}catalog-snapshot.ttl`;
const trashPayloadContainerUri = `${trashItemContainerUri}payload/`;

const originalContainerUri = 'https://pod.example/my-solid-app/photos/';
const originalParentUri = 'https://pod.example/my-solid-app/';
const originalCatalogUri = 'https://pod.example/catalog.ttl';
const subFolderUri = `${originalContainerUri}vacation/`;
const fileInstanceUri = `${originalContainerUri}beach.jpg/index.ttl`;
const fileBinaryUri = `${originalContainerUri}beach.jpg/beach.jpg`;
const subFileInstanceUri = `${subFolderUri}sunset.jpg/index.ttl`;
const subFileBinaryUri = `${subFolderUri}sunset.jpg/sunset.jpg`;

const trashFileContainerUri = `${trashPayloadContainerUri}beach.jpg/`;
const trashFileInstanceUri = `${trashFileContainerUri}index.ttl`;
const trashFileBinaryUri = `${trashFileContainerUri}beach.jpg`;
const trashSubFolderUri = `${trashPayloadContainerUri}vacation/`;
const trashSubFileContainerUri = `${trashSubFolderUri}sunset.jpg/`;
const trashSubFileInstanceUri = `${trashSubFileContainerUri}index.ttl`;
const trashSubFileBinaryUri = `${trashSubFileContainerUri}sunset.jpg`;

const baseTombstone: Tombstone = {
  kind: 'folder',
  originalContainerUri,
  originalParentUri,
  originalCatalogUri,
  originalInstanceUri: originalContainerUri,
  originalBinaryName: '',
  originalClassUri: 'https://purl.org/solid-drive/catalog#Folder',
  hasAclSnapshot: true,
  deletedAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2026-01-31T00:00:00.000Z',
};

const DCAT = 'http://www.w3.org/ns/dcat#';
const DCTERMS = 'http://purl.org/dc/terms/';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const HAS_PARENT = 'https://purl.org/solid-drive/catalog#hasParent';
const FOLDER_CLASS = 'https://purl.org/solid-drive/catalog#Folder';

interface FixtureEntry {
  uri: string;
  kind: 'folder' | 'file';
  title: string;
  modified: string;
  parentUri?: string;
  classUri?: string;
  mediaType?: string;
  byteSize?: number;
  accessURL?: string;
  description?: string;
}

function snapshotTurtle(entries: FixtureEntry[]): string {
  const lines: string[] = [];
  for (const entry of entries) {
    lines.push(`<${snapshotUri}> <${DCAT}dataset> <${entry.uri}> .`);
    lines.push(`<${entry.uri}> <${DCTERMS}title> "${entry.title}" .`);
    lines.push(`<${entry.uri}> <${DCTERMS}modified> "${entry.modified}"^^<${XSD}dateTime> .`);
    lines.push(`<${entry.uri}> <${DCTERMS}publisher> <https://owner.example/#me> .`);
    if (entry.parentUri) lines.push(`<${entry.uri}> <${HAS_PARENT}> <${entry.parentUri}> .`);
    if (entry.kind === 'folder') {
      lines.push(`<${entry.uri}> <${DCTERMS}conformsTo> <${FOLDER_CLASS}> .`);
    } else {
      lines.push(`<${entry.uri}> <${DCTERMS}conformsTo> <${entry.classUri}> .`);
      lines.push(`<${entry.uri}> <${DCTERMS}description> "${entry.description ?? ''}" .`);
      lines.push(`<${entry.uri}> <${DCAT}distribution> <${entry.uri}#dist> .`);
      lines.push(`<${entry.uri}#dist> <${DCAT}accessURL> <${entry.accessURL}> .`);
      lines.push(`<${entry.uri}#dist> <${DCAT}mediaType> "${entry.mediaType}" .`);
      lines.push(`<${entry.uri}#dist> <${DCAT}byteSize> "${entry.byteSize}"^^<${XSD}integer> .`);
    }
  }
  return lines.join('\n');
}

const snapshotEntries: FixtureEntry[] = [
  { uri: originalContainerUri, kind: 'folder', title: 'Photos', modified: '2026-01-10T00:00:00.000Z', parentUri: originalParentUri },
  { uri: subFolderUri, kind: 'folder', title: 'Vacation', modified: '2026-01-05T00:00:00.000Z', parentUri: originalContainerUri },
  {
    uri: fileInstanceUri, kind: 'file', title: 'beach.jpg', modified: '2026-01-08T00:00:00.000Z', parentUri: originalContainerUri,
    classUri: 'http://schema.org/ImageObject', mediaType: 'image/jpeg', byteSize: 1024, accessURL: fileBinaryUri, description: 'a beach',
  },
  {
    uri: subFileInstanceUri, kind: 'file', title: 'sunset.jpg', modified: '2026-01-06T00:00:00.000Z', parentUri: subFolderUri,
    classUri: 'http://schema.org/ImageObject', mediaType: 'image/jpeg', byteSize: 2048, accessURL: subFileBinaryUri, description: '',
  },
];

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

function makeFetch(overrides: Record<string, Response> = {}, tombstone: Tombstone | null = baseTombstone): ReturnType<typeof vi.fn<FetchFn>> {
  return vi.fn<FetchFn>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = `${method} ${url}`;
    if (overrides[key]) return overrides[key];
    if (overrides[url]) return overrides[url];
    if (url === tombstoneUri) {
      return tombstone ? okResponse(buildTombstoneTurtle(tombstoneUri, tombstone), 'text/turtle') : errorResponse(404, 'Not Found');
    }
    if (method === 'HEAD' && url === originalContainerUri) return errorResponse(404, 'Not Found');
    if (method === 'PUT') return okResponse('', undefined);
    if (url === snapshotUri) return okResponse(snapshotTurtle(snapshotEntries), 'text/turtle');
    if (url === trashPayloadContainerUri) return okResponse(turtleWithChildren(trashPayloadContainerUri, [trashFileContainerUri, trashSubFolderUri]), 'text/turtle');
    if (url === trashFileContainerUri) return okResponse(turtleWithChildren(trashFileContainerUri, [trashFileInstanceUri, trashFileBinaryUri]), 'text/turtle');
    if (url === trashSubFolderUri) return okResponse(turtleWithChildren(trashSubFolderUri, [trashSubFileContainerUri]), 'text/turtle');
    if (url === trashSubFileContainerUri) return okResponse(turtleWithChildren(trashSubFileContainerUri, [trashSubFileInstanceUri, trashSubFileBinaryUri]), 'text/turtle');
    if (url === trashFileInstanceUri || url === trashSubFileInstanceUri) return okResponse('<> a <#Dataset> .', 'text/turtle');
    if (url === trashFileBinaryUri || url === trashSubFileBinaryUri) return okResponse('binary-data', 'image/jpeg');
    return errorResponse(404, 'Not Found');
  });
}

function restoreArgs(overrides: Partial<Parameters<typeof restoreTrashedFolder>[0]> = {}) {
  return {
    trashItemContainerUri,
    storageRootUri,
    // The signed-in user's catalog; here the same one the tombstone names.
    catalogUri: originalCatalogUri,
    ownerWebId: 'https://owner.example/#me',
    fetch: makeFetch(),
    ...overrides,
  };
}

describe('restoreTrashedFolder', () => {
  beforeEach(() => {
    mockAppendToCatalog.mockClear().mockResolvedValue(undefined);
    mockAppendFolderToCatalog.mockClear().mockResolvedValue(undefined);
    mockRestoreAclFromSnapshot.mockClear().mockResolvedValue(true);
    mockWriteOwnerOnlyAcl.mockClear().mockResolvedValue(undefined);
    mockKeepPrivateWhileRestoring.mockClear().mockResolvedValue(undefined);
    mockDeleteResource.mockClear().mockResolvedValue({ ok: true });
    mockNotifyCatalogChanged.mockClear();
    mockNotifyAclChanged.mockClear();
    mockSoftDeleteFolder.mockClear().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/trash/occupant/' });
  });

  it('restores the folder to its original location and reports its ACL as restored', async () => {
    const result = await restoreTrashedFolder(restoreArgs());
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: true });
  });

  it('mirrors the trash payload back onto the original subtree', async () => {
    const fetchFn = makeFetch();
    await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    const puts = fetchFn.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
      .map(([url]) => String(url));
    expect(puts).toEqual(expect.arrayContaining([
      originalContainerUri,
      `${originalContainerUri}beach.jpg/`,
      fileInstanceUri,
      fileBinaryUri,
      subFolderUri,
      `${subFolderUri}sunset.jpg/`,
      subFileInstanceUri,
      subFileBinaryUri,
    ]));
  });

  it('restores the ACL from the snapshot when the tombstone says one was captured', async () => {
    await restoreTrashedFolder(restoreArgs());
    expect(mockRestoreAclFromSnapshot).toHaveBeenCalledWith({
      snapshotUri: `${trashItemContainerUri}acl-snapshot.ttl`,
      originalResourceUri: originalContainerUri,
      targetResourceUri: originalContainerUri,
      ownerWebId: 'https://owner.example/#me',
      fetch: expect.any(Function),
    });
  });

  it('keepBoth: restores the ACL to the new location and names the original one, so the rule can be rewritten', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));
    expect(mockRestoreAclFromSnapshot).toHaveBeenCalledWith({
      snapshotUri: `${trashItemContainerUri}acl-snapshot.ttl`,
      originalResourceUri: originalContainerUri,
      targetResourceUri: 'https://pod.example/my-solid-app/photos%20(restored)/',
      ownerWebId: 'https://owner.example/#me',
      fetch: expect.any(Function),
    });
  });

  it('reports the ACL as not restored, restores the folder, and admits only the owner to it, when the saved rule was skipped', async () => {
    mockRestoreAclFromSnapshot.mockResolvedValueOnce(false);
    const result = await restoreTrashedFolder(restoreArgs());
    expect(result).toEqual({
      ok: true, restoredContainerUri: originalContainerUri, aclRestored: false, accessRulesNotRestored: [originalContainerUri],
    });
    expect(mockWriteOwnerOnlyAcl).toHaveBeenCalledWith(originalContainerUri, 'https://owner.example/#me', expect.any(Function));
  });

  it('skips restoring the ACL, and reports it as not restored, when the tombstone says none was captured', async () => {
    const tombstone = { ...baseTombstone, hasAclSnapshot: false };
    const result = await restoreTrashedFolder(restoreArgs({ fetch: makeFetch({}, tombstone) }));
    expect(mockRestoreAclFromSnapshot).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: false });
  });

  it('fails, rolls back, and keeps the trash entry with its saved rule when the folder\'s rule cannot be read or written', async () => {
    mockRestoreAclFromSnapshot.mockRejectedValueOnce(new Error('acl write failed'));
    const result = await restoreTrashedFolder(restoreArgs());
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'acl write failed' });
    expect(mockAppendFolderToCatalog).not.toHaveBeenCalled();
    // Only the rollback of what it wrote: nothing of the trash entry is deleted.
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith(expect.objectContaining({ containerUri: originalContainerUri }));
  });

  it('replays every snapshot entry into the original catalog, unchanged', async () => {
    await restoreTrashedFolder(restoreArgs());

    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({
      catalogUri: originalCatalogUri, folderUri: originalContainerUri, parentUri: originalParentUri, title: 'Photos',
    }));
    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({
      catalogUri: originalCatalogUri, folderUri: subFolderUri, parentUri: originalContainerUri, title: 'Vacation',
    }));
    expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({
      catalogUri: originalCatalogUri, instanceUri: fileInstanceUri, parentUri: originalContainerUri, title: 'beach.jpg',
    }));
    expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({
      catalogUri: originalCatalogUri, instanceUri: subFileInstanceUri, parentUri: subFolderUri, title: 'sunset.jpg',
    }));
  });

  it('restores a folder with no catalogued descendants when the snapshot is missing', async () => {
    const fetchFn = makeFetch({ [`GET ${snapshotUri}`]: errorResponse(404, 'Not Found') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(true);
    expect(mockAppendFolderToCatalog).not.toHaveBeenCalled();
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
  });

  it('removes the trash copy, targeting the trash catalog and the trash item\'s own URI', async () => {
    await restoreTrashedFolder(restoreArgs());
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri: trashItemContainerUri,
      fetch: expect.any(Function),
      catalogUri: trashCatalogUri,
      metadataUri: trashItemContainerUri,
    });
  });

  it('notifies listeners that both the catalog and the ACL changed at the original location', async () => {
    await restoreTrashedFolder(restoreArgs());
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(originalCatalogUri);
    expect(mockNotifyAclChanged).toHaveBeenCalledWith(originalContainerUri);
  });

  it('reports a missing tombstone and writes nothing when there is no tombstone to restore from', async () => {
    const fetchFn = makeFetch({}, null);
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'missing-tombstone' });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('reports a missing tombstone for a file\'s tombstone, since restoring a file is a different service\'s job', async () => {
    const fileTombstone = { ...baseTombstone, kind: 'file' as const, originalBinaryName: 'beach.jpg' };
    const fetchFn = makeFetch({}, fileTombstone);
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'missing-tombstone' });
  });

  it('reports the location as occupied and writes nothing when something is already there', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ reason: 'occupied' });
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('treats a location that answers 410 Gone as free', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: errorResponse(410, 'Gone') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));
    expect(result).toMatchObject({ ok: true, restoredContainerUri: originalContainerUri });
  });

  it('describes the trashed folder\'s own modified time in the conflict, not just the current occupant\'s', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, trashedModified: '2026-01-05T00:00:00.000Z' }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.trashed).toEqual({ modified: '2026-01-05T00:00:00.000Z' });
  });

  it('describes the occupant from its own catalog row when it has one, instead of guessing from response headers', async () => {
    const occupantCatalog = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix dcterms: <http://purl.org/dc/terms/> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      <${originalCatalogUri}> dcat:dataset <${originalContainerUri}> .
      <${originalContainerUri}> a dcat:Dataset ;
        dcterms:title "Occupant Folder" ;
        dcterms:modified "2026-02-01T00:00:00.000Z"^^xsd:dateTime .
    `.trim();
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}`]: okResponse(''),
      [`GET ${originalCatalogUri}`]: okResponse(occupantCatalog, 'text/turtle'),
    });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.current).toEqual({ modified: '2026-02-01T00:00:00.000Z', byteSize: undefined });
  });

  it('falls back to the occupant\'s response headers for its date when it has no catalog row', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}`]: new Response('', {
        status: 200,
        headers: { 'Last-Modified': 'Sun, 01 Feb 2026 00:00:00 GMT' },
      }),
    });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'occupied') throw new Error('expected an occupied conflict');
    expect(result.conflict.current).toEqual({ modified: new Date('Sun, 01 Feb 2026 00:00:00 GMT').toISOString() });
  });

  it('reports "Unknown error" when reading the tombstone rejects with a non-Error value', async () => {
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (String(input) === tombstoneUri) throw 'plain string failure';
      return base(input, init);
    });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Unknown error' });
  });

  it('reports "Unknown error" when the occupancy check rejects with a non-Error value', async () => {
    const base = makeFetch();
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'HEAD' && String(input) === originalContainerUri) throw 'plain string failure';
      return base(input, init);
    });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Unknown error' });
  });

  it('keepBoth: rebases an entry with no parent and no access url without erroring', async () => {
    const rootOnlySnapshot = `
      @prefix dcat: <http://www.w3.org/ns/dcat#> .
      @prefix dcterms: <http://purl.org/dc/terms/> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      <${snapshotUri}> dcat:dataset <${originalContainerUri}> .
      <${originalContainerUri}> a dcat:Dataset ;
        dcterms:conformsTo <${FOLDER_CLASS}> ;
        dcterms:title "Photos" ;
        dcterms:modified "2026-01-01T00:00:00.000Z"^^xsd:dateTime .
    `.trim();
    const fetchFn = makeFetch({
      [`HEAD ${originalContainerUri}`]: okResponse(''),
      [`GET ${snapshotUri}`]: okResponse(rootOnlySnapshot, 'text/turtle'),
    });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));

    expect(result.ok).toBe(true);
    const [[rootCall]] = mockAppendFolderToCatalog.mock.calls;
    expect(rootCall.parentUri).toBe('');
  });

  it('replace: moves the folder in the way to the Recycle Bin, then restores into the freed location', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(mockSoftDeleteFolder).toHaveBeenCalledWith(
      expect.objectContaining({ containerUri: originalContainerUri, catalogUri: originalCatalogUri }),
    );
    expect(result).toEqual({ ok: true, restoredContainerUri: originalContainerUri, aclRestored: true });
  });

  it('replace: reports failure instead of restoring when moving the folder in the way fails', async () => {
    mockSoftDeleteFolder.mockResolvedValueOnce({ ok: false, reason: 'Missing permission' });
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('Missing permission') });
  });

  it('replace: flags occupantMovedToTrash when the restore itself fails after the folder in the way was already moved', async () => {
    mockAppendFolderToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'replace' }));

    expect(mockSoftDeleteFolder).toHaveBeenCalled();
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline', occupantMovedToTrash: true });
  });

  it('replace: reports failure without acting when no owner is given to attribute the move', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'replace', ownerWebId: undefined }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Not logged in' });
    expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
  });

  it('keepBoth: restores the folder and its whole subtree under a new location instead of replacing what is already there', async () => {
    const fetchFn = makeFetch({ [`HEAD ${originalContainerUri}`]: okResponse('') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn, resolution: 'keepBoth' }));

    expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the restore to succeed');
    expect(result.restoredContainerUri).not.toBe(originalContainerUri);
    expect(result.restoredContainerUri.startsWith(originalContainerUri.replace(/\/$/, ''))).toBe(true);
    expect(result.restoredContainerUri).toBe('https://pod.example/my-solid-app/photos%20(restored)/');

    const [rootCall] = mockAppendFolderToCatalog.mock.calls.map(([call]) => call);
    expect(rootCall.folderUri).toBe(result.restoredContainerUri);
    const subFolderCall = mockAppendFolderToCatalog.mock.calls.map(([call]) => call).find((call) => call.title === 'Vacation');
    expect(subFolderCall.folderUri.startsWith(result.restoredContainerUri)).toBe(true);
    expect(subFolderCall.parentUri).toBe(result.restoredContainerUri);
    const fileCall = mockAppendToCatalog.mock.calls.map(([call]) => call).find((call) => call.title === 'beach.jpg');
    expect(fileCall.instanceUri.startsWith(result.restoredContainerUri)).toBe(true);
  });

  it('bypasses cached responses when checking occupancy', async () => {
    const fetchFn = makeFetch();
    await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    const occupancyChecks = fetchFn.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'HEAD');
    expect(occupancyChecks).toHaveLength(1);
    expect((occupancyChecks[0][1] as RequestInit).cache).toBe('no-store');
  });

  it('returns a failed result instead of throwing when reading the tombstone errors out', async () => {
    const fetchFn = makeFetch({ [`GET ${tombstoneUri}`]: errorResponse(500, 'Server Error') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('500') });
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  const allRestoredContainers = new Set([
    originalContainerUri,
    `${originalContainerUri}beach.jpg/`,
    subFolderUri,
    `${subFolderUri}sunset.jpg/`,
  ]);

  it('rolls back the partial restore and leaves the trash copy intact when the subtree copy fails', async () => {
    const fetchFn = makeFetch({ [`GET ${trashFileBinaryUri}`]: errorResponse(500, 'Server Error') });
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: expect.stringContaining('500') });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    // Only what the restore created: the containers so far. This mock pod
    // does not serve the documents written, so none counts as the restore's own.
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri: originalContainerUri,
      catalogUri: originalCatalogUri,
      metadataUri: originalContainerUri,
      fetch: fetchFn,
      onlyCopied: { uris: new Set([originalContainerUri, `${originalContainerUri}beach.jpg/`]), versions: new Map() },
    });
  });

  it('rolls back the partial restore when replaying a snapshot entry fails, undoing whatever was already replayed into the catalog', async () => {
    mockAppendFolderToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch();
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    // catalogUri/metadataUri are what let the rollback strip any catalog
    // rows a partial replay already wrote, not just the physical copy.
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri: originalContainerUri,
      catalogUri: originalCatalogUri,
      metadataUri: originalContainerUri,
      fetch: fetchFn,
      onlyCopied: { uris: allRestoredContainers, versions: new Map() },
    });
  });

  it('rolls back and strips already-replayed catalog rows when a later entry in the same restore fails', async () => {
    // The root folder's own replay succeeds; its first descendant fails.
    // Rollback must still target the catalog, not just the physical copy,
    // since the root's row genuinely made it into the original catalog.
    mockAppendFolderToCatalog.mockResolvedValueOnce(undefined);
    mockAppendFolderToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch();
    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
    expect(mockAppendFolderToCatalog).toHaveBeenCalledTimes(2);
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri: originalContainerUri,
      catalogUri: originalCatalogUri,
      metadataUri: originalContainerUri,
      fetch: fetchFn,
      onlyCopied: { uris: allRestoredContainers, versions: new Map() },
    });
  });

  it('writes nothing, removes nothing, and reports a failure when the place is taken after the check and what is there cannot be read', async () => {
    let taken = false;
    const base = makeFetch({ [`PUT ${originalContainerUri}`]: errorResponse(409, 'Conflict') });
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'PUT' && String(input) === originalContainerUri) taken = true;
      if (taken && init?.method === 'HEAD' && String(input) === originalContainerUri) throw new TypeError('network down');
      return base(input, init);
    });

    const result = await restoreTrashedFolder(restoreArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'failed', detail: `${originalContainerUri} already exists.` });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    expect(mockDeleteResource).not.toHaveBeenCalled();
  });

  it('does not say that restored items were left when the rollback removed them all but a catalog row', async () => {
    mockAppendFolderToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    mockDeleteResource.mockResolvedValueOnce({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    const result = await restoreTrashedFolder(restoreArgs());
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline' });
  });

  it('still reports the failure, and that restored items may be left, when the rollback delete fails', async () => {
    mockAppendFolderToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    mockDeleteResource.mockRejectedValueOnce(new Error('rollback network down'));
    const result = await restoreTrashedFolder(restoreArgs());
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'catalog offline', restoredCopiesLeft: true });
  });

  it('falls back to a generic error message when the failure is not a real Error object', async () => {
    mockAppendFolderToCatalog.mockRejectedValueOnce('plain string failure');
    const result = await restoreTrashedFolder(restoreArgs());
    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'Unknown error' });
  });
});
