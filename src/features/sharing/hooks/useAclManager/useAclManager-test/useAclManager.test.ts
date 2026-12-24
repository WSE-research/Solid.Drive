import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mockFetch = vi.fn();
const mockDiscoverAclUri = vi.fn();
const mockReadReadGrantAgents = vi.fn();
const mockHasOtherAccessRules = vi.fn();
const mockWriteReadGrants = vi.fn();
const mockWriteResourceAcl = vi.fn();
const mockEnsureDiscoveryAccess = vi.fn();
const mockAppendToCatalog = vi.fn();
const mockRemoveFromCatalog = vi.fn();
const mockFindRowsToCarryOver = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ fetch: mockFetch }),
}));

vi.mock('@/infrastructure/wac/aclManager', () => ({
  discoverAclUri: (...args: unknown[]) => mockDiscoverAclUri(...args),
  readReadGrantAgents: (...args: unknown[]) => mockReadReadGrantAgents(...args),
  hasOtherAccessRules: (...args: unknown[]) => mockHasOtherAccessRules(...args),
  CONTAINER_READ: { readersInherit: true, ownerInherits: true },
  writeReadGrants: (...args: unknown[]) => mockWriteReadGrants(...args),
  writeResourceAcl: (...args: unknown[]) => mockWriteResourceAcl(...args),
  ensureDiscoveryAccess: (...args: unknown[]) => mockEnsureDiscoveryAccess(...args),
}));

vi.mock('@/infrastructure/solid/catalog', () => ({
  appendToCatalog: (...args: unknown[]) => mockAppendToCatalog(...args),
  removeFromCatalog: (...args: unknown[]) => mockRemoveFromCatalog(...args),
}));

vi.mock('@/infrastructure/solid/sharedCatalog', () => ({
  getCandidateSharedCatalogUris: (_appUri: string, contactWebId: string) => [`https://pod.example/my-solid-app/.shared-${encodeURIComponent(contactWebId)}.ttl`],
  getSharedCatalogUri: (appUri: string, contactWebId: string) => `${appUri}.shared-${encodeURIComponent(contactWebId)}.ttl`,
}));

// Nothing to carry over from catalogs of an old name, unless a test says so.
vi.mock('@/features/sharing/services/sharedCatalogCarryOver', () => ({
  findRowsToCarryOver: (...args: unknown[]) => mockFindRowsToCarryOver(...args),
}));

import { useAclManager } from '../useAclManager-file/useAclManager';

const containerUri = 'https://pod.example/my-solid-app/files/doc/';
const catalogUri = 'https://pod.example/my-solid-app/catalog.ttl';
const appContainerUri = 'https://pod.example/my-solid-app/';
const ownerWebId = 'https://pod.example/profile/card#me';
const sharedEntry = {
  metadataUri: 'https://pod.example/my-solid-app/files/doc/index.ttl',
  binaryUri: 'https://pod.example/my-solid-app/files/doc/file.pdf',
  classUri: 'http://schema.org/DigitalDocument',
  mediaType: 'application/pdf',
  byteSize: 1024,
  title: 'Test File',
  description: 'A test file',
  modified: '2024-01-01T00:00:00Z',
};

const storageRootUri = 'https://pod.example/';

// The file as an upload lists it: with the catalog row that names it.
const ownRow = { uri: sharedEntry.metadataUri, accessURL: sharedEntry.binaryUri };

const renderAclManager = () =>
  renderHook(() => useAclManager(containerUri, catalogUri, appContainerUri, ownerWebId, sharedEntry, storageRootUri, ownRow));

const renderWithoutRow = () =>
  renderHook(() => useAclManager(containerUri, catalogUri, appContainerUri, ownerWebId, sharedEntry, storageRootUri));

const containerListing = (children: string[]) =>
  new Response(
    `@prefix ldp: <http://www.w3.org/ns/ldp#> .\n<${containerUri}> ${children.map((child) => `ldp:contains <${child}>`).join(' ; ')} .`,
    { status: 200, headers: { 'Content-Type': 'text/turtle' } },
  );

const doLoadAcl = async (result: ReturnType<typeof renderAclManager>['result']) => {
  await act(async () => { await result.current.loadAcl(); });
};

describe('useAclManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDiscoverAclUri.mockResolvedValue('https://pod.example/my-solid-app/files/doc/.acl');
    mockFindRowsToCarryOver.mockResolvedValue(null);
    mockReadReadGrantAgents.mockResolvedValue([]);
    mockHasOtherAccessRules.mockResolvedValue(false);
    mockWriteReadGrants.mockResolvedValue(undefined);
    mockWriteResourceAcl.mockResolvedValue(undefined);
    mockEnsureDiscoveryAccess.mockResolvedValue(undefined);
    mockAppendToCatalog.mockResolvedValue(undefined);
    mockRemoveFromCatalog.mockResolvedValue(undefined);
    // By default the container holds the file as an upload stores it.
    mockFetch.mockImplementation(async () => containerListing([`${containerUri}index.ttl`, `${containerUri}file.pdf`]));
  });

  it('exposes all expected properties: aclUri, grantees, loading, error, isSaving, loadAcl, grant, and revoke', () => {
    const { result } = renderAclManager();
    expect(result.current).toHaveProperty('aclUri');
    expect(result.current).toHaveProperty('grantees');
    expect(result.current).toHaveProperty('loading');
    expect(result.current).toHaveProperty('error');
    expect(result.current).toHaveProperty('isSaving');
    expect(result.current).toHaveProperty('loadAcl');
    expect(result.current).toHaveProperty('grant');
    expect(result.current).toHaveProperty('revoke');
  });

  it('tells whether the access rule holds rules besides the read grants and the owner\'s own', async () => {
    mockHasOtherAccessRules.mockResolvedValue(true);
    const { result } = renderAclManager();
    expect(result.current.hasOtherRules).toBe(false);
    await doLoadAcl(result);
    expect(result.current.hasOtherRules).toBe(true);
    expect(mockHasOtherAccessRules).toHaveBeenCalledWith(
      'https://pod.example/my-solid-app/files/doc/.acl', containerUri, ownerWebId, { readersInherit: true, ownerInherits: true }, mockFetch,
    );
  });

  it('returns loading as true before loadAcl is called', () => {
    const { result } = renderAclManager();
    expect(result.current.loading).toBe(true);
  });

  it('loadAcl discovers ACL URI and reads grantees', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(result.current.aclUri).toBe('https://pod.example/my-solid-app/files/doc/.acl');
    expect(result.current.grantees).toEqual(['https://alice.example/profile/card#me']);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('loadAcl calls appendToCatalog for each grantee to sync the shared catalog', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(mockAppendToCatalog).toHaveBeenCalled();
  });
  
  it('loadAcl keeps the grantee list when one grantee\'s catalog resync fails', async () => {
    mockReadReadGrantAgents.mockResolvedValue([
      'https://alice.example/profile/card#me',
      'https://bob.example/profile/card#me',
    ]);
    mockAppendToCatalog
      .mockRejectedValueOnce(new Error('Failed to read https://pod.example/.shared-alice.ttl: 401 Unauthorized'))
      .mockResolvedValue(undefined);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(result.current.error).toBeNull();
    expect(result.current.grantees).toEqual([
      'https://alice.example/profile/card#me',
      'https://bob.example/profile/card#me',
    ]);
    expect(mockAppendToCatalog).toHaveBeenCalledTimes(2);
  });

  it('loadAcl sets error message when ACL discovery fails', async () => {
    mockDiscoverAclUri.mockRejectedValue(new Error('ACL not found'));
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(result.current.error).toBe('ACL not found');
    expect(result.current.loading).toBe(false);
  });

  it('does not retry a meaningful (non-network) ACL error', async () => {
    mockDiscoverAclUri.mockRejectedValue(new Error('No ACL link header'));
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(mockDiscoverAclUri).toHaveBeenCalledTimes(1);
  });

  it('retries a transient network rejection and then succeeds', async () => {
    mockDiscoverAclUri
      .mockRejectedValueOnce(new TypeError('NetworkError when attempting to fetch resource.'))
      .mockResolvedValue('https://pod.example/my-solid-app/files/doc/.acl');
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(mockDiscoverAclUri.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(result.current.error).toBeNull();
    expect(result.current.grantees).toEqual(['https://alice.example/profile/card#me']);
  });

  it('grant adds a grantee and writes ACL', async () => {
    const { result } = renderAclManager();
    await doLoadAcl(result);
    await act(async () => { await result.current.grant('https://bob.example/profile/card#me'); });
    expect(mockWriteReadGrants).toHaveBeenCalled();
    expect(result.current.grantees).toContain('https://bob.example/profile/card#me');
    expect(result.current.isSaving).toBe(false);
  });

  it('grant delegates discovery access setup so the contact can browse other available items', async () => {
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockEnsureDiscoveryAccess.mockClear();
    await act(async () => { await result.current.grant('https://bob.example/profile/card#me'); });
    expect(mockEnsureDiscoveryAccess).toHaveBeenCalledWith(
      catalogUri,
      appContainerUri,
      ownerWebId,
      'https://bob.example/profile/card#me',
      mockFetch
    );
  });

  it('grant does nothing when aclUri is null', async () => {
    const { result } = renderAclManager();
    await act(async () => { await result.current.grant('https://bob.example/profile/card#me'); });
    expect(mockWriteReadGrants).not.toHaveBeenCalled();
  });

  it('grant sets error message when writing the grants throws', async () => {
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockWriteReadGrants.mockRejectedValue(new Error('Write failed'));
    await act(async () => { await result.current.grant('https://bob.example/profile/card#me'); });
    expect(result.current.error).toBe('Write failed');
    expect(result.current.isSaving).toBe(false);
  });

  it('revoke removes a grantee and writes ACL', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });
    expect(mockWriteReadGrants).toHaveBeenCalled();
    expect(result.current.grantees).not.toContain('https://alice.example/profile/card#me');
  });

  it('revoke removes the per-contact catalog entry so the By-you tab drops the file', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockRemoveFromCatalog.mockClear();
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });
    const expectedSharedCatalogUri = `${appContainerUri}.shared-${encodeURIComponent('https://alice.example/profile/card#me')}.ttl`;
    expect(mockRemoveFromCatalog).toHaveBeenCalledWith(
      expectedSharedCatalogUri,
      sharedEntry.metadataUri,
      mockFetch,
    );
  });

  it('revoke carries old shared catalogs over after the access rule changed and before it removes the row (#273)', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockFindRowsToCarryOver.mockClear();
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });

    expect(mockFindRowsToCarryOver).toHaveBeenCalledWith(expect.objectContaining({
      appContainerUri,
      contactWebId: 'https://alice.example/profile/card#me',
      ownerWebId,
    }));
    const carriedOver = mockFindRowsToCarryOver.mock.invocationCallOrder[0];
    expect(mockWriteReadGrants.mock.invocationCallOrder.at(-1)).toBeLessThan(carriedOver);
    expect(carriedOver).toBeLessThan(mockRemoveFromCatalog.mock.invocationCallOrder.at(-1)!);
  });

  it('revoke keeps the changed access rule and says so when old shared catalogs cannot be carried over', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockRemoveFromCatalog.mockClear();
    mockFindRowsToCarryOver.mockRejectedValue(new Error('Could not read the old catalog'));
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });

    expect(result.current.grantees).toEqual([]);
    expect(result.current.error).toBe('Could not read the old catalog');
    expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
  });

  it('revoke does nothing when aclUri is null', async () => {
    const { result } = renderAclManager();
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });
    expect(mockWriteReadGrants).not.toHaveBeenCalled();
  });

  it('revoke sets error message when writeAcl throws', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockWriteReadGrants.mockRejectedValue(new Error('Revoke failed'));
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });
    expect(result.current.error).toBe('Revoke failed');
    expect(result.current.isSaving).toBe(false);
  });

  it('loadAcl sets error as String for non-Error thrown', async () => {
    mockDiscoverAclUri.mockRejectedValue('string error');
    const { result } = renderAclManager();
    await doLoadAcl(result);
    expect(result.current.error).toBe('string error');
  });

  it('grant sets error as String for non-Error thrown', async () => {
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockWriteReadGrants.mockRejectedValue(42);
    await act(async () => { await result.current.grant('https://bob.example/profile/card#me'); });
    expect(result.current.error).toBe('42');
  });

  it('revoke sets error as String for non-Error thrown', async () => {
    mockReadReadGrantAgents.mockResolvedValue(['https://alice.example/profile/card#me']);
    const { result } = renderAclManager();
    await doLoadAcl(result);
    mockWriteReadGrants.mockRejectedValue({ code: 403 });
    await act(async () => { await result.current.revoke('https://alice.example/profile/card#me'); });
    expect(result.current.error).toBe('[object Object]');
  });

  describe('an item that is no file or folder of the owner', () => {
    it.each([
      ['the profile document', 'https://pod.example/profile/card', 'https://pod.example/profile/card', 'profile'],
      ['a plain file that a row of another app names', 'https://pod.example/private/diary.txt', 'https://pod.example/private/diary.txt', 'notInLayout'],
      ['a container whose row names another container', containerUri, 'https://pod.example/my-solid-app/files/other/index.ttl', 'notInLayout'],
      ['the inbox', 'https://pod.example/inbox/', 'https://pod.example/inbox/', 'inbox'],
    ])('reads and writes no access rule for %s, and says why', async (_label, target, metadataUri, problem) => {
      const { result } = renderHook(() =>
        useAclManager(target, catalogUri, appContainerUri, ownerWebId, { ...sharedEntry, metadataUri }, storageRootUri),
      );

      await doLoadAcl(result);
      await act(async () => { await result.current.grant('https://bob.example/profile/card#me'); });
      await act(async () => { await result.current.revoke('https://bob.example/profile/card#me'); });

      expect(result.current.refusal).toBe(problem);
      expect(result.current.loading).toBe(false);
      expect(mockDiscoverAclUri).not.toHaveBeenCalled();
      expect(mockReadReadGrantAgents).not.toHaveBeenCalled();
      expect(mockWriteReadGrants).not.toHaveBeenCalled();
      expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
    });

    it('refuses every item while the storage root is unknown', () => {
      const { result } = renderHook(() => useAclManager(containerUri, catalogUri, appContainerUri, ownerWebId, sharedEntry, null));

      expect(result.current.refusal).toBe('storageUnknown');
    });

    it('refuses nothing for a file of the owner', () => {
      expect(renderAclManager().result.current.refusal).toBeNull();
    });
  });

  describe('an item listed with a catalog row for a file', () => {
    const bob = 'https://bob.example/profile/card#me';
    const fileRow = { uri: `${containerUri}index.ttl`, accessURL: `${containerUri}file.pdf` };
    const listing = (children: string[]) =>
      new Response(
        `@prefix ldp: <http://www.w3.org/ns/ldp#> .\n<${containerUri}> ${children.map((child) => `ldp:contains <${child}>`).join(' ; ')} .`,
        { status: 200, headers: { 'Content-Type': 'text/turtle' } },
      );
    const theFile = [`${containerUri}index.ttl`, `${containerUri}file.pdf`];
    const aFolder = [`${containerUri}index.ttl`, `${containerUri}file.pdf`, `${containerUri}diary.txt`, `${containerUri}letters/`];
    const renderWithRow = (row: { uri: string; accessURL?: string } = fileRow) =>
      renderHook(() => useAclManager(containerUri, catalogUri, appContainerUri, ownerWebId, sharedEntry, storageRootUri, row));

    it('shares a container that holds that one file', async () => {
      mockFetch.mockImplementation(async () => listing(theFile));
      const { result } = renderWithRow();

      await doLoadAcl(result);
      await act(async () => { await result.current.grant(bob); });

      expect(result.current.refusal).toBeNull();
      expect(result.current.shareRefusal).toBeNull();
      expect(mockWriteReadGrants).toHaveBeenCalledWith(expect.any(String), containerUri, ownerWebId, [bob], expect.anything(), mockFetch);
    });

    it('opens a folder that a row names as one file to nobody more, and says why', async () => {
      // A row private/index.ttl names the whole folder private/.
      mockFetch.mockImplementation(async () => listing(aFolder));
      const { result } = renderWithRow();

      await doLoadAcl(result);
      await act(async () => { await result.current.grant(bob); });

      expect(result.current.refusal).toBeNull();
      expect(result.current.shareRefusal).toBe('notOneFile');
      expect(result.current.loading).toBe(false);
      expect(result.current.grantees).toEqual([]);
      expect(mockWriteReadGrants).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
    });

    it('lists a contact who was given the file before its container got a second file, and takes the access back', async () => {
      // Shared while it held one file; another app has added one since.
      mockReadReadGrantAgents.mockResolvedValue([bob]);
      mockFetch.mockImplementation(async () => listing([...theFile, `${containerUri}b.txt`]));
      const { result } = renderWithRow();

      await doLoadAcl(result);
      expect(result.current.grantees).toEqual([bob]);
      expect(result.current.shareRefusal).toBe('notOneFile');
      await act(async () => { await result.current.revoke(bob); });

      expect(mockWriteReadGrants).toHaveBeenCalledWith(expect.any(String), containerUri, ownerWebId, [], expect.anything(), mockFetch);
      expect(mockRemoveFromCatalog).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent(bob)), sharedEntry.metadataUri, mockFetch);
      expect(result.current.grantees).toEqual([]);
      // Nothing about the container is written to the contact's catalog or discovery access on the way.
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
    });

    it('still lists who can read when the container cannot be listed, and can take it back', async () => {
      mockReadReadGrantAgents.mockResolvedValue([bob]);
      mockFetch.mockImplementation(async () => new Response(null, { status: 503 }));
      const { result } = renderWithRow();

      await doLoadAcl(result);
      expect(result.current.grantees).toEqual([bob]);
      expect(result.current.error).not.toBeNull();
      await act(async () => { await result.current.revoke(bob); });

      expect(mockWriteReadGrants).toHaveBeenCalledWith(expect.any(String), containerUri, ownerWebId, [], expect.anything(), mockFetch);
    });

    it('grants nothing when the container holds more by the time of the grant than when it was listed', async () => {
      mockFetch.mockImplementationOnce(async () => listing(theFile)).mockImplementation(async () => listing(aFolder));
      const { result } = renderWithRow();

      await doLoadAcl(result);
      expect(result.current.shareRefusal).toBeNull();
      await act(async () => { await result.current.grant(bob); });

      expect(result.current.shareRefusal).toBe('notOneFile');
      expect(mockWriteReadGrants).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
    });

    it('keeps the refusal of the same container when the panel turns to an item listed without a row', async () => {
      mockFetch.mockImplementation(async () => listing(aFolder));
      const { result, rerender } = renderHook(
        ({ row }: { row?: { uri: string; accessURL?: string } }) =>
          useAclManager(containerUri, catalogUri, appContainerUri, ownerWebId, sharedEntry, storageRootUri, row),
        { initialProps: { row: fileRow } as { row?: { uri: string; accessURL?: string } } },
      );
      await doLoadAcl(result);
      expect(result.current.shareRefusal).toBe('notOneFile');

      rerender({ row: undefined });
      await doLoadAcl(result);

      expect(result.current.shareRefusal).toBe('notInLayout');
    });

    it('lists nothing for a row that stands for another container', async () => {
      const { result } = renderWithRow({ uri: 'https://pod.example/my-solid-app/files/other/index.ttl' });

      await doLoadAcl(result);

      expect(result.current.refusal).toBe('notInLayout');
      expect(result.current.shareRefusal).toBe('notInLayout');
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockDiscoverAclUri).not.toHaveBeenCalled();
    });
  });

  describe('an item listed without a catalog row', () => {
    const bob = 'https://bob.example/profile/card#me';
    const index = `${containerUri}index.ttl`;

    it.each([
      ['index.ttl and one other document', [index, `${containerUri}taxes.pdf`]],
      ['index.ttl and several other documents', [index, `${containerUri}file.pdf`, `${containerUri}taxes.pdf`]],
      ['index.ttl, a document and a sub-container', [index, `${containerUri}file.pdf`, `${containerUri}letters/`]],
    ])('shares nothing and says why for a container that holds %s', async (_name, children) => {
      mockFetch.mockImplementation(async () => containerListing(children));
      const { result } = renderWithoutRow();

      await doLoadAcl(result);
      await act(async () => { await result.current.grant(bob); });

      expect(result.current.refusal).toBeNull();
      expect(result.current.shareRefusal).toBe('notInLayout');
      expect(mockWriteReadGrants).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
    });

    it('still lists who can read it and takes that access back', async () => {
      mockReadReadGrantAgents.mockResolvedValue([bob]);
      const { result } = renderWithoutRow();

      await doLoadAcl(result);
      expect(result.current.grantees).toEqual([bob]);
      expect(result.current.shareRefusal).toBe('notInLayout');
      await act(async () => { await result.current.revoke(bob); });

      expect(mockWriteReadGrants).toHaveBeenCalledWith(expect.any(String), containerUri, ownerWebId, [], expect.anything(), mockFetch);
    });

    it('shares a rowless selection that is a folder as a whole', async () => {
      mockFetch.mockImplementation(async () => containerListing([index, `${containerUri}taxes.pdf`, `${containerUri}letters/`]));
      const { result } = renderHook(() =>
        useAclManager(containerUri, catalogUri, appContainerUri, ownerWebId, sharedEntry, storageRootUri, undefined, true),
      );

      await doLoadAcl(result);
      await act(async () => { await result.current.grant(bob); });

      expect(result.current.refusal).toBeNull();
      expect(result.current.shareRefusal).toBeNull();
      expect(mockWriteReadGrants).toHaveBeenCalledWith(expect.any(String), containerUri, ownerWebId, [bob], expect.anything(), mockFetch);
    });

    it('shares the same container once it is listed with its catalog row', async () => {
      const { result } = renderAclManager();

      await doLoadAcl(result);
      await act(async () => { await result.current.grant(bob); });

      expect(result.current.shareRefusal).toBeNull();
      expect(mockWriteReadGrants).toHaveBeenCalledWith(expect.any(String), containerUri, ownerWebId, [bob], expect.anything(), mockFetch);
    });
  });
});
