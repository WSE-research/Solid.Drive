import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CATALOG_ENTRY_NOT_REMOVED, deleteResource, deleteResourceQuietly, RESOURCE_RECREATED_DURING_DELETE } from '../deleteResource-file/deleteResource';
import type { FetchFn } from '@/types/solid';
import { ROW_TARGET_REASONS } from '@/infrastructure/solid/catalogRowTarget';
import { DELETE_PROTECTION_REASONS } from '@/features/file-explorer/services/deleteProtection';

const mockRemoveFromCatalog = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/solid/catalog', () => ({
  removeFromCatalog: (...args: unknown[]) => mockRemoveFromCatalog(...args),
}));

const turtleWithChildren = (containerUri: string, children: string[]): string =>
  [
    '@prefix ldp: <http://www.w3.org/ns/ldp#> .',
    `<${containerUri}> ${children.map((child) => `ldp:contains <${child}>`).join(' ; ')} .`,
  ].join('\n');

const okResponse = (body = ''): Response =>
  new Response(body, { status: 200, statusText: 'OK' });

const errorResponse = (status: number, statusText: string): Response =>
  new Response('', { status, statusText });

describe('deleteResource', () => {
  beforeEach(() => {
    mockRemoveFromCatalog.mockClear();
    mockRemoveFromCatalog.mockResolvedValue(undefined);
  });

  it('deletes every child via DELETE then deletes the container itself', async () => {
    const containerUri = 'https://pod/app/file/';
    const childBinary = 'https://pod/app/file/binary.pdf';
    const childIndex = 'https://pod/app/file/index.ttl';
    const calls: Array<{ url: string; method: string }> = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET' });
      if (init?.method === 'DELETE') return okResponse();
      if (url === containerUri)
        return okResponse(turtleWithChildren(containerUri, [childBinary, childIndex]));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn });

    expect(result).toEqual({ ok: true });
    const deletes = calls.filter((call) => call.method === 'DELETE').map((call) => call.url);
    // Each resource's companion .acl is dropped once the resource itself is gone.
    expect(deletes).toEqual([
      childBinary,
      `${childBinary}.acl`,
      childIndex,
      `${childIndex}.acl`,
      containerUri,
      `${containerUri}.acl`,
    ]);
  });

  it('deletes nothing when the child named in abortIfListed is listed again', async () => {
    const containerUri = 'https://pod/app/file/';
    const childBinary = 'https://pod/app/file/binary.pdf';
    const childIndex = 'https://pod/app/file/index.ttl';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      if (String(input) === containerUri) return okResponse(turtleWithChildren(containerUri, [childBinary, childIndex]));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({
      containerUri, catalogUri: 'https://pod/catalog.ttl', metadataUri: childIndex, fetch: fetchFn, abortIfListed: childBinary,
    });

    expect(result).toEqual({ ok: false, reason: RESOURCE_RECREATED_DURING_DELETE });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('deletes as usual when the child named in abortIfListed is not listed', async () => {
    const containerUri = 'https://pod/app/file/';
    const childIndex = 'https://pod/app/file/index.ttl';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      if (String(input) === containerUri) return okResponse(turtleWithChildren(containerUri, [childIndex]));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn, abortIfListed: 'https://pod/app/file/binary.pdf' });

    expect(result).toEqual({ ok: true });
  });

  it('drops the companion .acl only after the container DELETE succeeded', async () => {
    const containerUri = 'https://pod/app/file/';
    const aclUri = `${containerUri}.acl`;
    const deletes: string[] = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') {
        deletes.push(url);
        return okResponse();
      }
      return okResponse('');
    });

    await deleteResource({ containerUri, fetch: fetchFn });

    expect(deletes).toContain(aclUri);
    expect(deletes.indexOf(aclUri)).toBeGreaterThan(deletes.indexOf(containerUri));
  });

  it('ignores a failing .acl DELETE so the resource DELETE still runs', async () => {
    const containerUri = 'https://pod/app/file/';
    const aclUri = `${containerUri}.acl`;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url === aclUri) {
        throw new Error('network down');
      }
      if (init?.method === 'DELETE') return okResponse();
      return okResponse('');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn });

    expect(result).toEqual({ ok: true });
  });

  it('removes the matching catalog entry when a catalog and metadata URI are given', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));
    await deleteResource({
      containerUri: 'https://pod/app/file/',
      metadataUri: 'https://pod/app/file/index.ttl',
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith(
      'https://pod/catalog',
      'https://pod/app/file/index.ttl',
      fetchFn,
    );
  });

  it('still deletes the resource when its catalog entry cannot be removed, but says that the entry is still listed', async () => {
    mockRemoveFromCatalog.mockRejectedValue(new Error('catalog offline'));
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));
    const result = await deleteResource({
      containerUri: 'https://pod/app/file/',
      metadataUri: 'https://pod/app/file/index.ttl',
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });
    expect(result).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    expect(fetchFn).toHaveBeenCalledWith('https://pod/app/file/', { method: 'DELETE' });
  });

  it('removes the entry left behind when the already deleted resource is deleted again', async () => {
    const containerUri = 'https://pod/app/file/';
    // The container is gone since the first attempt.
    const fetchFn = vi.fn<FetchFn>(async () => errorResponse(404, 'Not Found'));

    const result = await deleteResource({ containerUri, metadataUri: `${containerUri}index.ttl`, catalogUri: 'https://pod/catalog', fetch: fetchFn });

    expect(result).toEqual({ ok: true });
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', `${containerUri}index.ttl`, fetchFn);
  });

  it('removes the catalog entry only after the physical delete succeeds', async () => {
    const containerUri = 'https://pod/app/file/';
    const order: string[] = [];
    mockRemoveFromCatalog.mockImplementation(async () => {
      order.push('removeFromCatalog');
    });
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'DELETE') order.push('DELETE');
      return okResponse('');
    });

    await deleteResource({
      containerUri,
      metadataUri: `${containerUri}index.ttl`,
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });

    expect(order).toEqual(['DELETE', 'DELETE', 'removeFromCatalog']);
  });

  it('leaves the catalog entry in place when the physical delete fails, so the file is not orphaned from its listing', async () => {
    const containerUri = 'https://pod/app/file/';
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'DELETE') return errorResponse(403, 'Forbidden');
      return okResponse('');
    });

    const result = await deleteResource({
      containerUri,
      metadataUri: `${containerUri}index.ttl`,
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });

    expect(result.ok).toBe(false);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('cleans up catalog entries for nested folders and files when catalogUri is given', async () => {
    const root = 'https://pod/app/folder/';
    const subFolder = 'https://pod/app/folder/sub/';
    const subFile = 'https://pod/app/folder/report/';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') return okResponse();
      if (url === root) return okResponse(turtleWithChildren(root, [subFolder, subFile]));
      return errorResponse(404, 'Not Found');
    });

    await deleteResource({
      containerUri: root,
      metadataUri: root,
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });

    // The root entry plus both catalog key forms for each child container.
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', root, fetchFn);
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', subFolder, fetchFn);
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', `${subFolder}index.ttl`, fetchFn);
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', subFile, fetchFn);
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', `${subFile}index.ttl`, fetchFn);
  });

  it('still deletes a nested folder and everything after it when a nested catalog entry cannot be removed, and says so', async () => {
    const root = 'https://pod/app/folder/';
    const subFolder = 'https://pod/app/folder/sub/';
    const deep = 'https://pod/app/folder/sub/deep/';
    const later = 'https://pod/app/folder/later.txt';
    const deleted: string[] = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') {
        deleted.push(url);
        return okResponse();
      }
      if (url === root) return okResponse(turtleWithChildren(root, [subFolder, later]));
      if (url === subFolder) return okResponse(turtleWithChildren(subFolder, [deep]));
      return errorResponse(404, 'Not Found');
    });
    // Only the row of the most deeply nested folder cannot be removed.
    mockRemoveFromCatalog.mockImplementation(async (_catalog: string, instance: string) => {
      if (instance === deep) throw new Error('catalog offline');
    });

    const result = await deleteResource({
      containerUri: root,
      metadataUri: root,
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });

    expect(result).toEqual({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    expect(deleted.filter((url) => !url.endsWith('.acl'))).toEqual([deep, subFolder, later, root]);
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith('https://pod/catalog', root, fetchFn);
  });

  it('reports a failed delete, not a catalog entry left behind, when a nested resource cannot be deleted', async () => {
    const root = 'https://pod/app/folder/';
    const subFolder = 'https://pod/app/folder/sub/';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') return url === root ? errorResponse(409, 'Conflict') : okResponse();
      if (url === root) return okResponse(turtleWithChildren(root, [subFolder]));
      return errorResponse(404, 'Not Found');
    });
    mockRemoveFromCatalog.mockRejectedValue(new Error('catalog offline'));

    const result = await deleteResource({ containerUri: root, metadataUri: root, catalogUri: 'https://pod/catalog', fetch: fetchFn });

    expect(result).toEqual({ ok: false, reason: '409 Conflict' });
  });

  it('skips descendant catalog cleanup when no catalogUri is given', async () => {
    const root = 'https://pod/app/folder/';
    const subFolder = 'https://pod/app/folder/sub/';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') return okResponse();
      if (url === root) return okResponse(turtleWithChildren(root, [subFolder]));
      return errorResponse(404, 'Not Found');
    });

    await deleteResource({ containerUri: root, fetch: fetchFn });

    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('recurses into nested containers', async () => {
    const root = 'https://pod/app/folder/';
    const sub = 'https://pod/app/folder/sub/';
    const leaf = 'https://pod/app/folder/sub/leaf.txt';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') return okResponse();
      if (url === root) return okResponse(turtleWithChildren(root, [sub]));
      if (url === sub) return okResponse(turtleWithChildren(sub, [leaf]));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({ containerUri: root, fetch: fetchFn });

    expect(result).toEqual({ ok: true });
    const deletes = fetchFn.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')
      .map(([url]) => url);
    expect(deletes).toEqual([
      leaf,
      `${leaf}.acl`,
      sub,
      `${sub}.acl`,
      root,
      `${root}.acl`,
    ]);
  });

  it('fails with a reason when a child resource cannot be deleted', async () => {
    const containerUri = 'https://pod/app/file/';
    const child = 'https://pod/app/file/locked.pdf';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') {
        return url === child ? errorResponse(403, 'Forbidden') : okResponse();
      }
      return okResponse(turtleWithChildren(containerUri, [child]));
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn });
    expect(result).toEqual({ ok: false, reason: `${child}: 403 Forbidden` });
  });

  it('fails with a reason when deleting the container itself fails', async () => {
    const containerUri = 'https://pod/app/file/';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url === containerUri)
        return errorResponse(409, 'Conflict');
      if (init?.method === 'DELETE') return okResponse();
      return okResponse('');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn });
    expect(result).toEqual({ ok: false, reason: '409 Conflict' });
  });

  it('tolerates a 404 from the container delete (already gone)', async () => {
    const containerUri = 'https://pod/app/file/';
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'DELETE') return errorResponse(404, 'Not Found');
      return okResponse('');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn });
    expect(result).toEqual({ ok: true });
  });

  it('fails with a reason when the network request itself throws', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => {
      throw new Error('offline');
    });

    const result = await deleteResource({
      containerUri: 'https://pod/app/file/',
      fetch: fetchFn,
    });
    expect(result).toEqual({ ok: false, reason: 'offline' });
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [429, 'Too Many Requests'],
    [503, 'Service Unavailable'],
  ])('fails and deletes nothing, not even the ACL, when the container cannot be listed (%i)', async (status, statusText) => {
    const containerUri = 'https://pod/app/file/';
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      return errorResponse(status, statusText);
    });

    const result = await deleteResource({
      containerUri, metadataUri: `${containerUri}index.ttl`, catalogUri: 'https://pod/catalog', fetch: fetchFn,
    });

    expect(result).toEqual({ ok: false, reason: `Failed to list ${containerUri}: ${status} ${statusText}` });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('fails and deletes nothing when the container listing is not valid Turtle', async () => {
    const containerUri = 'https://pod/app/file/';
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      return okResponse('<html>Bad gateway</html>');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn });

    expect(result).toEqual({ ok: false, reason: `Failed to list ${containerUri}: the listing is not valid Turtle` });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
  });

  it('keeps a parent and its other children when a nested container cannot be listed', async () => {
    const root = 'https://pod/app/folder/';
    const sub = 'https://pod/app/folder/sub/';
    const later = 'https://pod/app/folder/zz-later.txt';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') return okResponse();
      if (url === root) return okResponse(turtleWithChildren(root, [sub, later]));
      return errorResponse(503, 'Service Unavailable');
    });

    const result = await deleteResource({ containerUri: root, metadataUri: root, catalogUri: 'https://pod/catalog', fetch: fetchFn });

    expect(result).toEqual({ ok: false, reason: `Failed to list ${sub}: 503 Service Unavailable` });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('treats a container that is already gone (404 on its listing) as having no children', async () => {
    const containerUri = 'https://pod/app/file/';
    const fetchFn = vi.fn<FetchFn>(async () => errorResponse(404, 'Not Found'));

    const result = await deleteResource({ containerUri, fetch: fetchFn });

    expect(result).toEqual({ ok: true });
  });

  it('deletes a plain file without asking it for a listing', async () => {
    const fileUri = 'https://pod/notes/todo.txt';
    const calls: string[] = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return okResponse('plain text, not Turtle @@@ <<<');
    });

    const result = await deleteResource({ containerUri: fileUri, fetch: fetchFn });

    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([`DELETE ${fileUri}`, `DELETE ${fileUri}.acl`]);
  });

  it('propagates a nested child container failure up to the top caller', async () => {
    const root = 'https://pod/app/folder/';
    const sub = 'https://pod/app/folder/sub/';
    const leaf = 'https://pod/app/folder/sub/locked.pdf';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') {
        return url === leaf ? errorResponse(403, 'Forbidden') : okResponse();
      }
      if (url === root) return okResponse(turtleWithChildren(root, [sub]));
      if (url === sub) return okResponse(turtleWithChildren(sub, [leaf]));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({ containerUri: root, fetch: fetchFn });
    expect(result).toEqual({ ok: false, reason: `${leaf}: 403 Forbidden` });
  });

  it('does not strip a descendant folder\'s catalog entry when it still has undeleted contents', async () => {
    const root = 'https://pod/app/folder/';
    const sub = 'https://pod/app/folder/sub/';
    const leaf = 'https://pod/app/folder/sub/locked.pdf';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE') {
        return url === leaf ? errorResponse(403, 'Forbidden') : okResponse();
      }
      if (url === root) return okResponse(turtleWithChildren(root, [sub]));
      if (url === sub) return okResponse(turtleWithChildren(sub, [leaf]));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({
      containerUri: root,
      metadataUri: root,
      catalogUri: 'https://pod/catalog',
      fetch: fetchFn,
    });

    expect(result.ok).toBe(false);
    // sub is still physically there (leaf inside it failed to delete), so
    // its catalog entry must not disappear — that would orphan it from
    // every listing with no way back to it.
    expect(mockRemoveFromCatalog).not.toHaveBeenCalledWith('https://pod/catalog', sub, fetchFn);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalledWith('https://pod/catalog', `${sub}index.ttl`, fetchFn);
  });

  it('returns "Unknown error" when fetch throws a non-Error value', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => {
      throw 'plain string failure';
    });

    const result = await deleteResource({
      containerUri: 'https://pod/app/file/',
      fetch: fetchFn,
    });
    expect(result).toEqual({ ok: false, reason: 'Unknown error' });
  });
});

describe('deleteResource with a protection context', () => {
  const storageRootUri = 'https://pod.example/alice/';
  const protect = { storageRootUri, webId: `${storageRootUri}profile/card#me`, catalogUri: `${storageRootUri}catalog.ttl` };

  beforeEach(() => {
    mockRemoveFromCatalog.mockClear();
    mockRemoveFromCatalog.mockResolvedValue(undefined);
  });

  it.each([
    ['the folder of the WebID document', `${storageRootUri}profile/`, 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
    ['the WebID document itself', `${storageRootUri}profile/card`, 'This holds your WebID profile, which you need to sign in. It cannot be deleted.'],
    ['the catalog', `${storageRootUri}catalog.ttl`, 'This holds the catalog of your files. It cannot be deleted.'],
    ['the app\'s own folder', `${storageRootUri}my-solid-app/`, 'Solid.drive keeps its own data here. It cannot be deleted.'],
    ['the Recycle Bin itself', `${storageRootUri}trash/`, 'This is the Recycle bin itself. It cannot be deleted.'],
    ['the storage root', storageRootUri, 'This is the root of your Pod storage. It cannot be deleted.'],
    ['a container above the storage root', 'https://pod.example/', 'This is the root of your Pod storage. It cannot be deleted.'],
  ])('refuses %s without sending a request or touching the catalog', async (_label, containerUri, reason) => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

    const result = await deleteResource({
      containerUri, metadataUri: containerUri, catalogUri: protect.catalogUri, fetch: fetchFn, protect,
    });

    expect(result).toEqual({ ok: false, reason });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it.each([
    ['an entry inside the Recycle Bin, as a purge deletes it', `${storageRootUri}trash/3f2a/`],
    ['a folder the user created at the storage root', `${storageRootUri}holidays/`],
    ['a file container inside the app\'s own folder', `${storageRootUri}my-solid-app/photo.jpg/`],
  ])('still deletes %s', async (_label, containerUri) => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

    const result = await deleteResource({ containerUri, fetch: fetchFn, protect });

    expect(result).toEqual({ ok: true });
    expect(fetchFn).toHaveBeenCalledWith(containerUri, { method: 'DELETE' });
  });

  it.each([
    ['a row of another app for a plain file in the folder', `${storageRootUri}private/`, `${storageRootUri}private/diary.txt`, ROW_TARGET_REASONS.notInLayout],
    ['a row for a file in another container', `${storageRootUri}private/`, `${storageRootUri}holidays/photo/index.ttl`, ROW_TARGET_REASONS.notInLayout],
    ['a row for the inbox', `${storageRootUri}inbox/`, `${storageRootUri}inbox/`, DELETE_PROTECTION_REASONS.inbox],
  ])('refuses, without a request, the container of %s', async (_label, containerUri, metadataUri, reason) => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

    const result = await deleteResource({ containerUri, metadataUri, catalogUri: protect.catalogUri, fetch: fetchFn, protect });

    expect(result).toEqual({ ok: false, reason });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it.each([
    ['a file whose row is its own index.ttl', `${storageRootUri}holidays/photo/`, `${storageRootUri}holidays/photo/index.ttl`],
    ['a folder whose row is the folder itself', `${storageRootUri}holidays/`, `${storageRootUri}holidays/`],
  ])('deletes %s', async (_label, containerUri, metadataUri) => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

    const result = await deleteResource({ containerUri, metadataUri, fetch: fetchFn, protect });

    expect(result).toEqual({ ok: true });
    expect(fetchFn).toHaveBeenCalledWith(containerUri, { method: 'DELETE' });
  });

  describe('while the storage root is not known', () => {
    const withoutRoot = { webId: protect.webId, catalogUri: protect.catalogUri };

    it.each([
      ['a row for a plain file in the folder', `${storageRootUri}private/`, `${storageRootUri}private/diary.txt`],
      ['a plain file named by its own row', `${storageRootUri}private/diary.txt`, `${storageRootUri}private/diary.txt`],
    ])('refuses, without a request, %s', async (_label, containerUri, metadataUri) => {
      const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

      const result = await deleteResource({ containerUri, metadataUri, fetch: fetchFn, protect: withoutRoot });

      expect(result).toEqual({ ok: false, reason: ROW_TARGET_REASONS.notInLayout });
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it.each([
      ['its index.ttl', `${storageRootUri}holidays/photo/index.ttl`],
      ['the container itself', `${storageRootUri}holidays/photo/`],
    ])('deletes a container whose row is %s', async (_label, metadataUri) => {
      const containerUri = `${storageRootUri}holidays/photo/`;
      const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

      const result = await deleteResource({ containerUri, metadataUri, fetch: fetchFn, protect: withoutRoot });

      expect(result).toEqual({ ok: true });
      expect(fetchFn).toHaveBeenCalledWith(containerUri, { method: 'DELETE' });
    });
  });

  it('does not let the quiet variant delete a protected container either', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse(''));

    await deleteResourceQuietly({ containerUri: `${storageRootUri}profile/`, fetch: fetchFn, protect });

    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('deleteResource for a single file', () => {
  const containerUri = 'https://pod/contacts/';
  const reason = 'This holds more than one file, so it was not deleted as a file. Move it to the Recycle bin instead.';

  it.each([
    ['two data files next to index.ttl', [`${containerUri}index.ttl`, `${containerUri}people.ttl`, `${containerUri}groups.ttl`]],
    ['a subfolder next to index.ttl', [`${containerUri}index.ttl`, `${containerUri}Person/`]],
    ['a file, index.ttl, and one more file', [`${containerUri}photo.jpg`, `${containerUri}index.ttl`, `${containerUri}notes.txt`]],
  ])('deletes nothing when the container holds %s', async (_label, children) => {
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      if (String(input) === containerUri) return okResponse(turtleWithChildren(containerUri, children));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({
      containerUri, metadataUri: `${containerUri}index.ttl`, catalogUri: 'https://pod/catalog', fetch: fetchFn, singleFileOnly: true,
    });

    expect(result).toEqual({ ok: false, reason });
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('deletes an ordinary file container: the binary, index.ttl, and the container', async () => {
    const children = [`${containerUri}photo.jpg`, `${containerUri}index.ttl`];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      if (String(input) === containerUri) return okResponse(turtleWithChildren(containerUri, children));
      return errorResponse(404, 'Not Found');
    });

    const result = await deleteResource({ containerUri, fetch: fetchFn, singleFileOnly: true });

    expect(result).toEqual({ ok: true });
    const deleted = fetchFn.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url));
    expect(deleted.filter((url) => !url.endsWith('.acl'))).toEqual([...children, containerUri]);
  });

  it('still deletes a folder with everything in it when the caller did not ask for a single file', async () => {
    const children = [`${containerUri}index.ttl`, `${containerUri}people.ttl`, `${containerUri}groups.ttl`];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'DELETE') return okResponse();
      if (String(input) === containerUri) return okResponse(turtleWithChildren(containerUri, children));
      return errorResponse(404, 'Not Found');
    });

    expect(await deleteResource({ containerUri, fetch: fetchFn })).toEqual({ ok: true });
  });
});

describe('deleteResourceQuietly', () => {
  it('resolves when the delete succeeds', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => okResponse());
    await expect(
      deleteResourceQuietly({ containerUri: 'https://pod/app/file/', fetch: fetchFn }),
    ).resolves.toBeUndefined();
  });

  it('resolves without throwing when the underlying delete fails', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => errorResponse(403, 'Forbidden'));
    await expect(
      deleteResourceQuietly({ containerUri: 'https://pod/app/file/', fetch: fetchFn }),
    ).resolves.toBeUndefined();
  });
});
