import { describe, it, expect, vi, beforeEach } from 'vitest';
import { softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { CATALOG_NOT_READ_REASONS } from '@/features/file-explorer/services/catalogReadFailure';
import { ROW_TARGET_REASONS } from '@/infrastructure/solid/catalogRowTarget';
import { DELETE_PROTECTION_REASONS } from '@/features/file-explorer/services/deleteProtection';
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

const mockSnapshotAcl = vi.fn().mockResolvedValue(true);
vi.mock('@/infrastructure/wac/aclSnapshot', () => ({
  snapshotAcl: (...args: unknown[]) => mockSnapshotAcl(...args),
}));

const mockCheckHasPermission = vi.fn().mockResolvedValue(true);
vi.mock('@/infrastructure/wac/wacAllow', () => ({
  checkHasPermission: (...args: unknown[]) => mockCheckHasPermission(...args),
}));

const mockDeleteResource = vi.fn().mockResolvedValue({ ok: true });
vi.mock('@/features/file-explorer/services/deleteResource', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/file-explorer/services/deleteResource')>()),
  deleteResource: (...args: unknown[]) => mockDeleteResource(...args),
  deleteResourceQuietly: (...args: unknown[]) => mockDeleteResource(...args).catch(() => {}),
}));

const mockNotifyCatalogChanged = vi.fn();
vi.mock('@/shared/hooks/useCatalogVersion', () => ({
  notifyCatalogChanged: (...args: unknown[]) => mockNotifyCatalogChanged(...args),
}));

const storageRootUri = 'https://pod.example/';
const catalogUri = 'https://pod.example/catalog.ttl';
const ownerWebId = 'https://owner.example/#me';
const containerUri = 'https://pod.example/my-solid-app/photos/';
const parentContainerUri = 'https://pod.example/my-solid-app/';
const trashItemContainerUri = 'https://pod.example/trash/abc123/';
const trashCatalogUri = 'https://pod.example/trash/catalog.ttl';
const trashPayloadContainerUri = `${trashItemContainerUri}payload/`;

const fileContainerUri = `${containerUri}beach.jpg/`;
const fileInstanceUri = `${fileContainerUri}index.ttl`;
const fileBinaryUri = `${fileContainerUri}beach.jpg`;
const subFolderUri = `${containerUri}vacation/`;
const subFileContainerUri = `${subFolderUri}sunset.jpg/`;
const subFileInstanceUri = `${subFileContainerUri}index.ttl`;
const subFileBinaryUri = `${subFileContainerUri}sunset.jpg`;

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

function catalogTurtle(entries: FixtureEntry[]): string {
  const lines: string[] = [];
  for (const entry of entries) {
    lines.push(`<${catalogUri}> <${DCAT}dataset> <${entry.uri}> .`);
    lines.push(`<${entry.uri}> <${DCTERMS}title> "${entry.title}" .`);
    lines.push(`<${entry.uri}> <${DCTERMS}modified> "${entry.modified}"^^<${XSD}dateTime> .`);
    lines.push(`<${entry.uri}> <${DCTERMS}publisher> <${ownerWebId}> .`);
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

const rootEntry: FixtureEntry = { uri: containerUri, kind: 'folder', title: 'Photos', modified: '2026-01-10T00:00:00.000Z', parentUri: parentContainerUri };
const subFolderEntry: FixtureEntry = { uri: subFolderUri, kind: 'folder', title: 'Vacation', modified: '2026-01-05T00:00:00.000Z', parentUri: containerUri };
const fileEntry: FixtureEntry = {
  uri: fileInstanceUri, kind: 'file', title: 'beach.jpg', modified: '2026-01-08T00:00:00.000Z', parentUri: containerUri,
  classUri: 'http://schema.org/ImageObject', mediaType: 'image/jpeg', byteSize: 1024, accessURL: fileBinaryUri, description: 'a beach',
};
const subFileEntry: FixtureEntry = {
  uri: subFileInstanceUri, kind: 'file', title: 'sunset.jpg', modified: '2026-01-06T00:00:00.000Z', parentUri: subFolderUri,
  classUri: 'http://schema.org/ImageObject', mediaType: 'image/jpeg', byteSize: 2048, accessURL: subFileBinaryUri, description: '',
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

function makeFetch(overrides: Record<string, Response> = {}, entries: FixtureEntry[] = [rootEntry, subFolderEntry, fileEntry, subFileEntry]): ReturnType<typeof vi.fn<FetchFn>> {
  return vi.fn<FetchFn>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = `${method} ${url}`;
    // A clone each time: the original is read before anything is deleted, and again for the delete.
    if (overrides[key]) return overrides[key].clone();
    if (overrides[url]) return overrides[url].clone();
    if (method === 'PUT') return okResponse('', undefined);
    if (url === catalogUri) return okResponse(catalogTurtle(entries), 'text/turtle');
    if (url === containerUri) return okResponse(turtleWithChildren(containerUri, [fileContainerUri, subFolderUri]), 'text/turtle');
    if (url === fileContainerUri) return okResponse(turtleWithChildren(fileContainerUri, [fileInstanceUri, fileBinaryUri]), 'text/turtle');
    if (url === subFolderUri) return okResponse(turtleWithChildren(subFolderUri, [subFileContainerUri]), 'text/turtle');
    if (url === subFileContainerUri) return okResponse(turtleWithChildren(subFileContainerUri, [subFileInstanceUri, subFileBinaryUri]), 'text/turtle');
    if (url === fileInstanceUri || url === subFileInstanceUri) return okResponse('<> a <#Dataset> .', 'text/turtle');
    if (url === fileBinaryUri || url === subFileBinaryUri) return okResponse('binary-data', 'image/jpeg');
    return errorResponse(404, 'Not Found');
  });
}

function softDeleteArgs(overrides: Partial<Parameters<typeof softDeleteFolder>[0]> = {}) {
  return {
    containerUri,
    storageRootUri,
    catalogUri,
    ownerWebId,
    fetch: makeFetch(),
    now: new Date('2026-01-15T00:00:00.000Z'),
    uniqueSuffix: 'abc123',
    ...overrides,
  };
}

describe('softDeleteFolder', () => {
  beforeEach(() => {
    mockAppendToCatalog.mockClear().mockResolvedValue(undefined);
    mockAppendFolderToCatalog.mockClear().mockResolvedValue(undefined);
    mockSnapshotAcl.mockClear().mockResolvedValue(true);
    mockCheckHasPermission.mockClear().mockResolvedValue(true);
    mockDeleteResource.mockClear().mockResolvedValue({ ok: true });
    mockNotifyCatalogChanged.mockClear();
  });

  it('checks permission on the folder and its parent before touching anything', async () => {
    await softDeleteFolder(softDeleteArgs());
    expect(mockCheckHasPermission).toHaveBeenCalledWith(containerUri, parentContainerUri, expect.any(Function));
  });

  it('fails cleanly without writing anything when the agent lacks permission', async () => {
    mockCheckHasPermission.mockResolvedValueOnce(false);
    const fetchFn = makeFetch();
    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'Missing permission to delete this folder' });
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
  });

  describe('folders the Pod or the app needs', () => {
    const podWebId = 'https://pod.example/profile/card#me';

    it.each([
      ['the folder of the WebID document', 'https://pod.example/profile/', podWebId, 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
      ['the app\'s own folder', 'https://pod.example/my-solid-app/', podWebId, 'Solid.drive keeps its own data here. It cannot be deleted.'],
      ['the Recycle Bin', 'https://pod.example/trash/', podWebId, 'This is the Recycle bin itself. It cannot be deleted.'],
      ['the storage root', 'https://pod.example/', podWebId, 'This is the root of your Pod storage. It cannot be deleted.'],
      ['a folder of the WebID document that has another name', 'https://pod.example/identity/', 'https://pod.example/identity/me#i', 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
      ['a folder above the folder of the WebID document', 'https://pod.example/id/', 'https://pod.example/id/public/me#i', 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
    ])('refuses %s without reading, copying, or deleting anything', async (_label, protectedUri, webId, reason) => {
      const fetchFn = makeFetch();

      const result = await softDeleteFolder(softDeleteArgs({ containerUri: protectedUri, ownerWebId: webId, fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(mockCheckHasPermission).not.toHaveBeenCalled();
      expect(mockSnapshotAcl).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it.each([
      ['the inbox', 'https://pod.example/inbox/', DELETE_PROTECTION_REASONS.inbox],
      ['the settings', 'https://pod.example/settings/', DELETE_PROTECTION_REASONS.settings],
      ['a folder in the Recycle Bin', 'https://pod.example/trash/abc123/', ROW_TARGET_REASONS.trash],
      ['a folder named with a dot segment', 'https://pod.example/holidays/./', ROW_TARGET_REASONS.notInLayout],
    ])('refuses %s, which is no folder of the owner in the app\'s layout, without reading or writing anything', async (_label, containerUri, reason) => {
      const fetchFn = makeFetch();

      const result = await softDeleteFolder(softDeleteArgs({ containerUri, fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(mockCheckHasPermission).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it('refuses the folder that holds a catalog the profile links to', async () => {
      const fetchFn = makeFetch();

      const result = await softDeleteFolder(softDeleteArgs({
        containerUri: 'https://pod.example/data/', catalogUri: 'https://pod.example/data/catalog.ttl', fetch: fetchFn,
      }));

      expect(result).toEqual({ ok: false, reason: 'This holds the catalog of your files. It cannot be deleted.' });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it('still moves a folder that the user created at the storage root', async () => {
      const rootFolder = 'https://pod.example/holidays/';
      const fetchFn = makeFetch({ [`GET ${rootFolder}`]: okResponse('', 'text/turtle') });

      const result = await softDeleteFolder(softDeleteArgs({ containerUri: rootFolder, ownerWebId: podWebId, fetch: fetchFn }));

      expect(result).toEqual({ ok: true, trashItemContainerUri });
      expect(mockDeleteResource).toHaveBeenCalledWith(expect.objectContaining({ containerUri: rootFolder }));
    });
  });

  it('mirrors the whole subtree into the trash payload container', async () => {
    const fetchFn = makeFetch();
    await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    const puts = fetchFn.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
      .map(([url]) => String(url));
    expect(puts).toEqual(expect.arrayContaining([
      trashPayloadContainerUri,
      `${trashPayloadContainerUri}beach.jpg/`,
      `${trashPayloadContainerUri}beach.jpg/index.ttl`,
      `${trashPayloadContainerUri}beach.jpg/beach.jpg`,
      `${trashPayloadContainerUri}vacation/`,
      `${trashPayloadContainerUri}vacation/sunset.jpg/`,
      `${trashPayloadContainerUri}vacation/sunset.jpg/index.ttl`,
      `${trashPayloadContainerUri}vacation/sunset.jpg/sunset.jpg`,
    ]));
  });

  it('writes a catalog snapshot entry for the root folder and every descendant', async () => {
    await softDeleteFolder(softDeleteArgs());

    const snapshotUri = `${trashItemContainerUri}catalog-snapshot.ttl`;
    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: snapshotUri, folderUri: containerUri, title: 'Photos' }));
    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: snapshotUri, folderUri: subFolderUri, title: 'Vacation' }));
    expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: snapshotUri, instanceUri: fileInstanceUri, title: 'beach.jpg' }));
    expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: snapshotUri, instanceUri: subFileInstanceUri, title: 'sunset.jpg' }));
  });

  it('snapshots the ACL of the folder into the trash item container', async () => {
    await softDeleteFolder(softDeleteArgs());
    expect(mockSnapshotAcl).toHaveBeenCalledWith(containerUri, `${trashItemContainerUri}acl-snapshot.ttl`, expect.any(Function), {
      noAclLinkMeansNoAcl: true,
    });
  });

  it('writes a folder-kind tombstone recording the original container and catalog', async () => {
    const fetchFn = makeFetch();
    await softDeleteFolder(softDeleteArgs({ fetch: fetchFn, retentionDays: 10 }));

    const tombstonePut = fetchFn.mock.calls.find(
      ([url, init]) => url === `${trashItemContainerUri}tombstone.ttl` && (init as RequestInit | undefined)?.method === 'PUT',
    );
    const body = String((tombstonePut![1] as RequestInit).body);
    expect(body).toContain('"folder"');
    expect(body).toContain(containerUri);
    expect(body).toContain(parentContainerUri);
    expect(body).toContain(catalogUri);
    expect(body).toContain('2026-01-15T00:00:00.000Z');
    expect(body).toContain('2026-01-25T00:00:00.000Z');
    expect(body).not.toContain('originalBinaryName');
  });

  it('appends a folder-shaped trash catalog entry pointing at the trash item container', async () => {
    await softDeleteFolder(softDeleteArgs());
    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith({
      catalogUri: trashCatalogUri,
      folderUri: trashItemContainerUri,
      parentUri: '',
      title: 'Photos',
      modified: rootEntry.modified,
      publisherWebId: ownerWebId,
      fetch: expect.any(Function),
    });
  });

  it('removes the original folder using its own URI as both container and catalog key, and only what it copied', async () => {
    await softDeleteFolder(softDeleteArgs());
    expect(mockDeleteResource).toHaveBeenCalledWith({
      containerUri,
      metadataUri: containerUri,
      catalogUri,
      fetch: expect.any(Function),
      onlyCopied: {
        uris: new Set([fileContainerUri, fileInstanceUri, fileBinaryUri, subFolderUri, subFileContainerUri, subFileInstanceUri, subFileBinaryUri]),
        versions: expect.any(Map),
      },
    });
    const { onlyCopied } = mockDeleteResource.mock.calls[0][0] as { onlyCopied: { versions: Map<string, unknown> } };
    expect([...onlyCopied.versions.keys()].sort()).toEqual([fileBinaryUri, fileInstanceUri, subFileBinaryUri, subFileInstanceUri].sort());
  });

  it('notifies listeners that the trash catalog changed, on success', async () => {
    await softDeleteFolder(softDeleteArgs());
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(trashCatalogUri);
  });

  it('still succeeds and records no ACL snapshot when the folder has none to begin with', async () => {
    mockSnapshotAcl.mockResolvedValueOnce(false);
    const result = await softDeleteFolder(softDeleteArgs());
    expect(result.ok).toBe(true);
  });

  it('rolls back the trash copy and does not touch the original when the folder\'s own access rule cannot be read', async () => {
    mockSnapshotAcl.mockRejectedValueOnce(new Error('acl unreadable'));
    const fetchFn = makeFetch();

    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    // Restored without its rule, the folder would fall under its parent's rule, which can admit more people.
    expect(result).toEqual({ ok: false, reason: 'acl unreadable' });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
  });

  it('falls back to the URI segment and derived parent for a folder with no catalog entry of its own', async () => {
    const fetchFn = makeFetch({}, [fileEntry]);
    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(true);
    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({
      catalogUri: trashCatalogUri,
      title: 'photos',
      publisherWebId: ownerWebId,
    }));
  });

  it('names the trash entry by the caller\'s title when the folder has no catalog entry of its own', async () => {
    const fetchFn = makeFetch({}, [fileEntry]);
    await softDeleteFolder(softDeleteArgs({ fetch: fetchFn, title: 'Holiday photos' }));

    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: trashCatalogUri, title: 'Holiday photos' }));
  });

  it('prefers the folder\'s own catalog title over the caller\'s', async () => {
    await softDeleteFolder(softDeleteArgs({ title: 'Holiday photos' }));

    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: trashCatalogUri, title: 'Photos' }));
  });

  describe('when the main catalog cannot be read completely', () => {
    const writesOf = (fetchFn: ReturnType<typeof makeFetch>) =>
      fetchFn.mock.calls.filter(([, init]) => ['PUT', 'DELETE', 'PATCH'].includes((init as RequestInit | undefined)?.method ?? 'GET'));

    it.each([
      [500, 'Server Error'],
      [503, 'Service Unavailable'],
      [401, 'Unauthorized'],
    ])('moves nothing and says the catalog could not be read when it answers %i', async (status, statusText) => {
      const fetchFn = makeFetch({ [`GET ${catalogUri}`]: errorResponse(status, statusText) });

      const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: CATALOG_NOT_READ_REASONS.unreadable });
      expect(writesOf(fetchFn)).toEqual([]);
      expect(mockSnapshotAcl).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it('moves nothing when the catalog request is rejected', async () => {
      const base = makeFetch();
      const fetchFn = vi.fn<FetchFn>(async (input, init) => {
        if (String(input) === catalogUri) throw new TypeError('Failed to fetch');
        return base(input, init);
      });

      const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: CATALOG_NOT_READ_REASONS.unreadable });
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it('moves nothing and says the catalog is damaged when a line of it is not valid Turtle', async () => {
      const damaged = `${catalogTurtle([rootEntry, fileEntry])}\n<https://pod.example/broken row> a <${DCAT}Dataset> .`;
      const fetchFn = makeFetch({ [`GET ${catalogUri}`]: okResponse(damaged, 'text/turtle') });

      const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

      expect(result).toEqual({ ok: false, reason: CATALOG_NOT_READ_REASONS.damaged });
      expect(writesOf(fetchFn)).toEqual([]);
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });
  });

  it('moves the folder with an empty catalog snapshot when the Pod has no catalog', async () => {
    const fetchFn = makeFetch({ [`GET ${catalogUri}`]: errorResponse(404, 'Not Found') });
    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result.ok).toBe(true);
    expect(mockAppendFolderToCatalog).toHaveBeenCalledTimes(1);
    expect(mockAppendFolderToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: trashCatalogUri, title: 'photos' }));
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
  });

  it('keeps the own access rule of every resource inside the folder under acl-snapshots/, by its path in the folder', async () => {
    await softDeleteFolder(softDeleteArgs());

    const nested = mockSnapshotAcl.mock.calls.slice(1).map(([resourceUri, snapshotUri]) => [resourceUri, snapshotUri]);
    // A resource the server announces no rule for has none to lose; the folder's own rule is read the same way.
    expect(mockSnapshotAcl.mock.calls.every((call) => call[3]?.noAclLinkMeansNoAcl === true)).toBe(true);
    const saved = `${trashItemContainerUri}acl-snapshots/`;
    expect(nested).toEqual([
      [fileContainerUri, `${saved}beach.jpg/acl-snapshot.ttl`],
      [fileInstanceUri, `${saved}beach.jpg/index.ttl.acl-snapshot.ttl`],
      [fileBinaryUri, `${saved}beach.jpg/beach.jpg.acl-snapshot.ttl`],
      [subFolderUri, `${saved}vacation/acl-snapshot.ttl`],
      [subFileContainerUri, `${saved}vacation/sunset.jpg/acl-snapshot.ttl`],
      [subFileInstanceUri, `${saved}vacation/sunset.jpg/index.ttl.acl-snapshot.ttl`],
      [subFileBinaryUri, `${saved}vacation/sunset.jpg/sunset.jpg.acl-snapshot.ttl`],
    ]);
  });

  it('rolls back the trash copy and does not touch the original when the rule of a resource inside the folder cannot be read', async () => {
    mockSnapshotAcl.mockImplementation(async (resourceUri: string) => {
      if (resourceUri === subFolderUri) throw new Error(`GET ${subFolderUri}.acl returned 503 Service Unavailable`);
      return false;
    });
    const fetchFn = makeFetch();

    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: `GET ${subFolderUri}.acl returned 503 Service Unavailable` });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
  });

  it('rolls back the trash copy and does not touch the original when the subtree copy fails', async () => {
    const fetchFn = makeFetch({ [`GET ${fileBinaryUri}`]: errorResponse(500, 'Server Error') });
    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: expect.stringContaining('500') });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
  });

  it('rolls back the trash copy and does not touch the original when writing a catalog snapshot entry fails', async () => {
    mockAppendFolderToCatalog.mockRejectedValueOnce(new Error('catalog offline'));
    const fetchFn = makeFetch();
    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: 'catalog offline' });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    expect(mockDeleteResource).toHaveBeenCalledWith({ containerUri: trashItemContainerUri, fetch: fetchFn });
  });

  it('leaves the trash copy intact, returns the failure, and has the Recycle Bin read again when the original delete fails', async () => {
    mockDeleteResource.mockResolvedValueOnce({ ok: false, reason: '403 Forbidden' });
    const result = await softDeleteFolder(softDeleteArgs());

    // Nothing of the original was deleted: the folder is not partly moved.
    expect(result).toEqual({ ok: false, reason: '403 Forbidden' });
    expect(mockDeleteResource).toHaveBeenCalledTimes(1);
    // The entry is in the Recycle Bin, so the Recycle Bin view has to show it.
    expect(mockNotifyCatalogChanged).toHaveBeenCalledTimes(1);
    expect(mockNotifyCatalogChanged).toHaveBeenCalledWith(trashCatalogUri);
  });

  it.each([
    ['succeeded', async () => new Response(null, { status: 205 })],
    ['got a 5xx answer', async () => new Response(null, { status: 503 })],
    ['got no answer', async () => { throw new TypeError('network down'); }],
  ])('says that the folder is partly moved when a delete of the original %s before the delete failed', async (_kind, answer) => {
    mockDeleteResource.mockImplementationOnce(async ({ fetch }: { fetch: FetchFn }) => {
      await fetch(`${containerUri}a.txt/a.txt`, { method: 'DELETE' }).catch(() => undefined);
      await fetch(`${containerUri}b.txt/b.txt`, { method: 'DELETE' });
      return { ok: false, reason: '403 Forbidden' };
    });
    const base = makeFetch();
    let first = true;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') {
        if (first) {
          first = false;
          return answer();
        }
        return new Response(null, { status: 403, statusText: 'Forbidden' });
      }
      return base(input, init);
    });

    const result = await softDeleteFolder(softDeleteArgs({ fetch: fetchFn }));

    expect(result).toEqual({ ok: false, reason: '403 Forbidden', partlyMoved: true });
  });
});
