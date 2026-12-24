import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const mockFetch = vi.fn();
const mockDiscoverInboxUri = vi.fn();
const mockListAccessRequests = vi.fn();
const mockDeleteAccessRequest = vi.fn();
const mockPostRejectionNotification = vi.fn();
const mockDiscoverAclUri = vi.fn();
const mockWriteResourceAcl = vi.fn();
const mockGrantContainerReadAccess = vi.fn();
const mockEnsureDiscoveryAccess = vi.fn();
const mockAppendToCatalog = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ fetch: mockFetch }),
}));

vi.mock('@/infrastructure/inbox/inboxAccess', () => ({
  discoverInboxUri: (...args: unknown[]) => mockDiscoverInboxUri(...args),
  listAccessRequests: (...args: unknown[]) => mockListAccessRequests(...args),
  deleteAccessRequest: (...args: unknown[]) => mockDeleteAccessRequest(...args),
  postRejectionNotification: (...args: unknown[]) => mockPostRejectionNotification(...args),
}));

vi.mock('@/infrastructure/wac/aclManager', () => ({
  discoverAclUri: (...args: unknown[]) => mockDiscoverAclUri(...args),
  writeResourceAcl: (...args: unknown[]) => mockWriteResourceAcl(...args),
  grantContainerReadAccess: (...args: unknown[]) => mockGrantContainerReadAccess(...args),
  ensureDiscoveryAccess: (...args: unknown[]) => mockEnsureDiscoveryAccess(...args),
}));

vi.mock('@/infrastructure/solid/sharedCatalog', () => ({
  getAppContainerUri: (root: string) => `${root}my-solid-app/`,
  getSharedCatalogUri: (appUri: string, webId: string) => `${appUri}.shared-${encodeURIComponent(webId)}.ttl`,
  toContainerUri: (uri: string) =>
    uri.endsWith('/') ? uri : uri.slice(0, uri.lastIndexOf('/') + 1),
}));

const mockParseCatalog = vi.fn();
// Stands in for `readCatalog` with the parse stubbed: the same requests
// and outcomes (404 and 410 missing, another error or a rejected request
// unreadable), and the rows `mockParseCatalog` gives for the body.
const readCatalogWithStubbedParse = async (uri: string, fetch: (url: string, init?: RequestInit) => Promise<Response>) => {
  const { CatalogReadError } = await vi.importActual<typeof import('@/infrastructure/solid/catalog')>('@/infrastructure/solid/catalog');
  const unreadable = (detail: string) => ({ exists: true, entries: [], failure: 'unreadable' as const, error: new CatalogReadError('unreadable', uri, `Could not read ${uri}: ${detail}`) });
  let response: Response;
  try {
    response = await fetch(uri, { cache: 'no-store', headers: { Accept: 'text/turtle, application/ld+json;q=0.9, */*;q=0.1' } });
  } catch (cause) {
    return unreadable(String(cause));
  }
  if (response.status === 404 || response.status === 410) return { exists: false, entries: [], failure: null, error: null };
  if (!response.ok) return unreadable(`${response.status} ${response.statusText}`);
  return { exists: true, entries: mockParseCatalog(await response.text(), uri), failure: null, error: null };
};
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalog')>()),
  readCatalog: (uri: string, fetch: (url: string, init?: RequestInit) => Promise<Response>) => readCatalogWithStubbedParse(uri, fetch),
  appendToCatalog: (...args: unknown[]) => mockAppendToCatalog(...args),
}));

const mockContainerHoldsOnlyTheFile = vi.fn();
vi.mock('@/infrastructure/solid/catalogRowTarget', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalogRowTarget')>()),
  containerHoldsOnlyTheFile: (...args: unknown[]) => mockContainerHoldsOnlyTheFile(...args),
}));

// Nothing to carry over from shared catalogs of an old name, unless a test says so.
const mockFindRowsToCarryOver = vi.fn();
vi.mock('@/features/sharing/services/sharedCatalogCarryOver', () => ({
  findRowsToCarryOver: (...args: unknown[]) => mockFindRowsToCarryOver(...args),
}));

import { useAccessRequests } from '../useAccessRequests-file/useAccessRequests';
import { ROW_TARGET_REASONS } from '@/infrastructure/solid/catalogRowTarget';

const ownerWebId = 'https://pod.example/profile/card#me';
const storageRoot = 'https://pod.example/';
const catalogUri = 'https://pod.example/my-solid-app/catalog.ttl';
const folderClass = 'https://purl.org/solid-drive/catalog#Folder';

// The owner's catalog row for the file that the file requests below ask for.
const docEntry = {
  uri: 'https://pod.example/files/doc/index.ttl',
  conformsTo: 'http://schema.org/DigitalDocument',
  title: 'Doc',
  description: '',
  modified: '2026-01-01T00:00:00Z',
  publisher: ownerWebId,
  mediaType: 'application/pdf',
  byteSize: 1024,
  accessURL: 'https://pod.example/files/doc/file.pdf',
};
// What the app itself writes for the storage root and for a folder.
const rootEntry = { uri: storageRoot, conformsTo: folderClass, title: '' };
const folderEntry = {
  uri: 'https://pod.example/files/',
  conformsTo: folderClass,
  title: 'files',
  parentUri: storageRoot,
};

describe('useAccessRequests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDiscoverInboxUri.mockResolvedValue('https://pod.example/inbox/');
    mockFindRowsToCarryOver.mockResolvedValue(null);
    mockListAccessRequests.mockResolvedValue([]);
    mockDeleteAccessRequest.mockResolvedValue(undefined);
    mockPostRejectionNotification.mockResolvedValue(undefined);
    mockDiscoverAclUri.mockResolvedValue('https://pod.example/.acl');
    mockWriteResourceAcl.mockResolvedValue(undefined);
    mockGrantContainerReadAccess.mockResolvedValue(undefined);
    mockEnsureDiscoveryAccess.mockResolvedValue(undefined);
    mockAppendToCatalog.mockResolvedValue(undefined);
    mockParseCatalog.mockReturnValue([]);
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('') });
    mockContainerHoldsOnlyTheFile.mockResolvedValue(true);
  });

  it('fetches access requests from inbox on mount and exposes them via requests array', async () => {
    const requests = [
      { messageUri: 'https://pod.example/inbox/msg1', requesterWebId: 'https://alice.example/profile/card#me', requestType: 'catalog', accessTo: '' },
    ];
    mockListAccessRequests.mockResolvedValue(requests);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.requests).toEqual(requests);
    expect(result.current.error).toBeNull();
  });

  it('sets error when loadRequests fails', async () => {
    mockDiscoverInboxUri.mockRejectedValue(new Error('Inbox not found'));

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.error).toBe('Inbox not found');
  });

  it('approve handles catalog request type', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg1',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockResolvedValue({ ok: false }); // ensureEmptySharedCatalog HEAD check fails

    mockFetch.mockImplementation(async (_url: string, opts?: Record<string, unknown>) => {
      if (opts?.method === 'HEAD') return { ok: false };
      if (opts?.method === 'PUT') return { ok: true };
      return { ok: true };
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(request);
    });

    expect(mockDeleteAccessRequest).toHaveBeenCalledWith(request.messageUri, mockFetch);
    expect(result.current.requests).toEqual([]);
  });

  it('approve handles file request type', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg2',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/files/doc/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue([docEntry]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(request);
    });

    expect(mockGrantContainerReadAccess).toHaveBeenCalledWith(
      request.accessTo,
      ownerWebId,
      request.requesterWebId,
      mockFetch
    );
    expect(mockDeleteAccessRequest).toHaveBeenCalled();
  });

  it('approve(file) writes the granted entry to the per-viewer catalog so it shows up in the owner\'s By-you list', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg-file-sync',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/files/doc/',
      timestamp: '',
    };
    const entry = docEntry;
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue([entry]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    expect(mockAppendToCatalog).toHaveBeenCalledWith({
      catalogUri: `https://pod.example/my-solid-app/.shared-${encodeURIComponent(request.requesterWebId)}.ttl`,
      instanceUri: entry.uri,
      binaryUri: entry.accessURL,
      classUri: entry.conformsTo,
      parentUri: '',
      mediaType: entry.mediaType,
      byteSize: entry.byteSize,
      title: entry.title,
      description: entry.description,
      modified: entry.modified,
      publisherWebId: ownerWebId,
      fetch: mockFetch,
    });
  });

  describe('a file row whose container is not that one file', () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg-private',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/private/',
      timestamp: '',
    };
    // A row private/index.ttl names the whole folder private/.
    const privateRow = { ...docEntry, uri: 'https://pod.example/private/index.ttl', accessURL: 'https://pod.example/private/diary.txt' };

    it('lists the container before granting anything, and grants nothing to a folder that holds more', async () => {
      mockContainerHoldsOnlyTheFile.mockResolvedValue(false);
      mockListAccessRequests.mockResolvedValue([request]);
      mockParseCatalog.mockReturnValue([privateRow]);

      const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => { await result.current.approve(request); });

      expect(mockContainerHoldsOnlyTheFile).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'file', containerUri: 'https://pod.example/private/' }),
        mockFetch,
      );
      expect(mockGrantContainerReadAccess).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
      expect(mockDeleteAccessRequest).not.toHaveBeenCalled();
      expect(result.current.error).toBe(ROW_TARGET_REASONS.notOneFile);
    });

    it('writes the file\'s container, not a URL the row names elsewhere, as the binary into the requester\'s shared catalog', async () => {
      const elsewhere = { ...docEntry, accessURL: 'https://pod.example/profile/card' };
      mockListAccessRequests.mockResolvedValue([{ ...request, accessTo: 'https://pod.example/files/doc/' }]);
      mockParseCatalog.mockReturnValue([elsewhere]);

      const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => { await result.current.approve({ ...request, accessTo: 'https://pod.example/files/doc/' }); });

      expect(mockGrantContainerReadAccess).toHaveBeenCalledWith('https://pod.example/files/doc/', ownerWebId, request.requesterWebId, mockFetch);
      expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({ instanceUri: elsewhere.uri, binaryUri: 'https://pod.example/files/doc/' }));
    });
  });

  it('approve(type) writes every matching entry to the per-viewer catalog', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg-type-sync',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'type' as const,
      accessTo: '',
      forClass: 'http://schema.org/ImageObject',
      timestamp: '',
    };
    const imageA = {
      uri: 'https://pod.example/files/img-a/index.ttl',
      conformsTo: 'http://schema.org/ImageObject',
      title: 'A', description: '', modified: '', publisher: ownerWebId,
      mediaType: 'image/png', byteSize: 1, accessURL: 'https://pod.example/files/img-a/a.png',
    };
    const imageB = {
      uri: 'https://pod.example/files/img-b/index.ttl',
      conformsTo: 'http://schema.org/ImageObject',
      title: 'B', description: '', modified: '', publisher: ownerWebId,
      mediaType: 'image/png', byteSize: 1, accessURL: 'https://pod.example/files/img-b/b.png',
    };
    const otherType = { ...imageA, uri: 'https://pod.example/files/doc/index.ttl', conformsTo: 'http://schema.org/DigitalDocument' };
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue([imageA, imageB, otherType]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    const appendedUris = mockAppendToCatalog.mock.calls.map((args) => args[0].instanceUri);
    expect(appendedUris).toEqual([imageA.uri, imageB.uri]);
  });

  it('approve(file) also grants discovery access to the main catalog so the requester can browse other items', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg-file-disco',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/files/doc/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue([docEntry]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    expect(mockEnsureDiscoveryAccess).toHaveBeenCalledWith(
      catalogUri,
      'https://pod.example/my-solid-app/',
      ownerWebId,
      request.requesterWebId,
      mockFetch
    );
  });

  it('deny deletes request and posts rejection notification', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg3',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.deny(request);
    });

    expect(mockPostRejectionNotification).toHaveBeenCalled();
    expect(mockDeleteAccessRequest).toHaveBeenCalledWith(request.messageUri, mockFetch);
    expect(result.current.requests).toEqual([]);
  });

  it('deny still removes the request even when rejection notification fails to send', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg4',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockDiscoverInboxUri.mockImplementation(async (webId: string) => {
      if (webId === request.requesterWebId) throw new Error('No inbox');
      return 'https://pod.example/inbox/';
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.deny(request);
    });

    expect(mockDeleteAccessRequest).toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it('sets error when approve fails', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg5',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/files/doc/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue([docEntry]);
    mockGrantContainerReadAccess.mockRejectedValue(new Error('ACL error'));

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(request);
    });

    expect(result.current.error).toBe('ACL error');
    expect(result.current.busyMessageUri).toBeNull();
  });

  // --- Branch coverage additions ---

  it('skips creating shared catalog file when it already exists on the server', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg6',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    // HEAD returns ok → ensureEmptySharedCatalog should return immediately without PUT
    mockFetch.mockImplementation(async (_url: string, opts?: Record<string, unknown>) => {
      if (opts?.method === 'HEAD') return { ok: true };
      if (opts?.method === 'PUT') throw new Error('PUT should not be called');
      return { ok: true };
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(request);
    });

    expect(mockDeleteAccessRequest).toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it('carries old shared catalogs over before it creates the requester\'s shared catalog (#273)', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg6b',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (_url: string, opts?: Record<string, unknown>) => {
      if (opts?.method === 'HEAD') return { ok: false, status: 404 };
      return { ok: true };
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.approve(request);
    });

    expect(result.current.error).toBeNull();
    expect(mockFindRowsToCarryOver).toHaveBeenCalledWith(expect.objectContaining({
      appContainerUri: `${storageRoot}my-solid-app/`,
      contactWebId: request.requesterWebId,
      ownerWebId,
    }));
    const created = mockFetch.mock.calls.findIndex(([, init]) => init?.method === 'PUT');
    expect(mockFindRowsToCarryOver.mock.invocationCallOrder[0]).toBeLessThan(mockFetch.mock.invocationCallOrder[created]);
  });

  it('sets error when shared catalog file creation fails on the server', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg7',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (_url: string, opts?: Record<string, unknown>) => {
      if (opts?.method === 'HEAD') return { ok: false };
      if (opts?.method === 'PUT') return { ok: false, status: 403, statusText: 'Forbidden' };
      return { ok: true };
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(request);
    });

    expect(result.current.error).toContain('Failed to create shared catalog');
  });

  it('deny handles non-Error thrown in catch with String(err)', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg8',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    // deleteAccessRequest throws a non-Error value
    mockDeleteAccessRequest.mockRejectedValue('string error');

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.deny(request);
    });

    expect(result.current.error).toBe('string error');
    expect(result.current.busyMessageUri).toBeNull();
  });

  it('loadRequests handles non-Error thrown with String(err)', async () => {
    mockDiscoverInboxUri.mockRejectedValue(42);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.error).toBe('42');
  });

  it('approve handles non-Error thrown by converting to string via String(err)', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg11',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/files/doc/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue([docEntry]);
    mockGrantContainerReadAccess.mockRejectedValue(99);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(request);
    });

    expect(result.current.error).toBe('99');
    expect(result.current.busyMessageUri).toBeNull();
  });

  // --- approve(type) snapshot grant ---

  const imageClass = 'http://schema.org/ImageObject';
  const docClass = 'http://schema.org/DigitalDocument';

  function makeTypeRequest() {
    return {
      messageUri: 'https://pod.example/inbox/msg-type',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'type' as const,
      forClass: imageClass,
      accessTo: '',
      timestamp: '',
    };
  }

  it('approve(type) grants access to every container whose conformsTo matches forClass', async () => {
    const request = makeTypeRequest();
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (url: string) => {
      if (url === catalogUri) {
        return { ok: true, status: 200, text: async () => 'CATALOG_TTL' };
      }
      return { ok: true };
    });
    mockParseCatalog.mockReturnValue([
      { uri: 'https://pod.example/my-solid-app/img1/index.ttl', conformsTo: imageClass },
      { uri: 'https://pod.example/my-solid-app/img2/index.ttl', conformsTo: imageClass },
      { uri: 'https://pod.example/my-solid-app/doc1/index.ttl', conformsTo: docClass },
    ]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    expect(mockGrantContainerReadAccess).toHaveBeenCalledTimes(2);
    const calledContainers = mockGrantContainerReadAccess.mock.calls.map((call) => call[0]);
    expect(calledContainers).toEqual([
      'https://pod.example/my-solid-app/img1/',
      'https://pod.example/my-solid-app/img2/',
    ]);
    expect(mockDeleteAccessRequest).toHaveBeenCalledWith(request.messageUri, mockFetch);
    expect(result.current.requests).toEqual([]);
  });

  it('approve(type) also grants discovery access to the main catalog and app container', async () => {
    const request = makeTypeRequest();
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (url: string) => {
      if (url === catalogUri) return { ok: true, status: 200, text: async () => 'CATALOG_TTL' };
      return { ok: true };
    });
    mockParseCatalog.mockReturnValue([
      { uri: 'https://pod.example/my-solid-app/img1/index.ttl', conformsTo: imageClass },
    ]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    expect(mockEnsureDiscoveryAccess).toHaveBeenCalledWith(
      catalogUri,
      'https://pod.example/my-solid-app/',
      ownerWebId,
      request.requesterWebId,
      mockFetch
    );
  });

  it('approve(type) skips containers that fail and still grants the rest', async () => {
    const request = makeTypeRequest();
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (url: string) => {
      if (url === catalogUri) return { ok: true, status: 200, text: async () => 'CATALOG_TTL' };
      return { ok: true };
    });
    mockParseCatalog.mockReturnValue([
      { uri: 'https://pod.example/my-solid-app/img-stale/index.ttl', conformsTo: imageClass },
      { uri: 'https://pod.example/my-solid-app/img-live/index.ttl', conformsTo: imageClass },
    ]);
    mockGrantContainerReadAccess.mockImplementation(async (containerUri: string) => {
      if (containerUri.includes('img-stale')) {
        throw new Error(`HEAD ${containerUri} returned 404 Not Found`);
      }
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    const successfulCalls = mockGrantContainerReadAccess.mock.calls
      .map((call) => call[0])
      .filter((containerUri: string) => containerUri.includes('img-live'));
    expect(successfulCalls).toEqual(['https://pod.example/my-solid-app/img-live/']);
    expect(mockDeleteAccessRequest).toHaveBeenCalledWith(request.messageUri, mockFetch);
    expect(result.current.requests).toEqual([]);
  });

  it('approve(type) fails when every matching container is unreachable', async () => {
    const request = makeTypeRequest();
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (url: string) => {
      if (url === catalogUri) return { ok: true, status: 200, text: async () => 'CATALOG_TTL' };
      return { ok: true };
    });
    mockParseCatalog.mockReturnValue([
      { uri: 'https://pod.example/my-solid-app/img1/index.ttl', conformsTo: imageClass },
      { uri: 'https://pod.example/my-solid-app/img2/index.ttl', conformsTo: imageClass },
    ]);
    mockGrantContainerReadAccess.mockRejectedValue(new Error('HEAD returned 404'));

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    expect(mockDeleteAccessRequest).not.toHaveBeenCalled();
    expect(result.current.requests).toHaveLength(1);
    expect(result.current.error).toContain('404');
  });

  it('approve(type) sets error when the catalog GET fails', async () => {
    const request = makeTypeRequest();
    mockListAccessRequests.mockResolvedValue([request]);
    mockFetch.mockImplementation(async (url: string) => {
      if (url === catalogUri) return { ok: false, status: 403, statusText: 'Forbidden' };
      return { ok: true };
    });

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(request); });

    expect(mockGrantContainerReadAccess).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });

  it('deny sets error with err.message when an Error instance is thrown', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg12',
      requesterWebId: 'https://alice.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: 'https://pod.example/files/',
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([request]);
    mockDeleteAccessRequest.mockRejectedValue(new Error('Delete failed'));

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.deny(request);
    });

    expect(result.current.error).toBe('Delete failed');
    expect(result.current.busyMessageUri).toBeNull();
  });

  it('dedupes active requests with the same requester + target', async () => {
    const earlier = {
      messageUri: 'https://pod.example/inbox/msg-old',
      requesterWebId: 'https://peach.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: '',
      timestamp: '2026-05-20T08:00:00Z',
    };
    const later = {
      messageUri: 'https://pod.example/inbox/msg-new',
      requesterWebId: 'https://peach.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: '',
      timestamp: '2026-05-20T10:00:00Z',
    };
    mockListAccessRequests.mockResolvedValue([later, earlier]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.requests).toHaveLength(1);
    expect(result.current.requests[0].messageUri).toBe('https://pod.example/inbox/msg-old');
  });

  it('keeps requests separate when target or type differs', async () => {
    const catalogRequest = {
      messageUri: 'urn:msg:catalog',
      requesterWebId: 'https://peach.example/profile/card#me',
      requestType: 'catalog' as const,
      accessTo: '',
      timestamp: '2026-05-20T08:00:00Z',
    };
    const fileRequest = {
      messageUri: 'urn:msg:file',
      requesterWebId: 'https://peach.example/profile/card#me',
      requestType: 'file' as const,
      accessTo: 'https://pod.example/files/x/',
      timestamp: '2026-05-20T08:00:00Z',
    };
    mockListAccessRequests.mockResolvedValue([catalogRequest, fileRequest]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.requests).toHaveLength(2);
  });

  it('approve deletes every duplicate message for the same request', async () => {
    const requests = [
      {
        messageUri: 'urn:msg:1',
        requesterWebId: 'https://peach.example/profile/card#me',
        requestType: 'catalog' as const,
        accessTo: '',
        timestamp: '2026-05-20T08:00:00Z',
      },
      {
        messageUri: 'urn:msg:2',
        requesterWebId: 'https://peach.example/profile/card#me',
        requestType: 'catalog' as const,
        accessTo: '',
        timestamp: '2026-05-20T09:00:00Z',
      },
      {
        messageUri: 'urn:msg:3',
        requesterWebId: 'https://peach.example/profile/card#me',
        requestType: 'catalog' as const,
        accessTo: '',
        timestamp: '2026-05-20T10:00:00Z',
      },
    ];
    mockListAccessRequests.mockResolvedValue(requests);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.approve(result.current.requests[0]);
    });

    expect(mockDeleteAccessRequest).toHaveBeenCalledTimes(3);
    expect(mockDeleteAccessRequest).toHaveBeenCalledWith('urn:msg:1', expect.anything());
    expect(mockDeleteAccessRequest).toHaveBeenCalledWith('urn:msg:2', expect.anything());
    expect(mockDeleteAccessRequest).toHaveBeenCalledWith('urn:msg:3', expect.anything());
    expect(result.current.requests).toHaveLength(0);
  });

  it('deny deletes every duplicate message for the same request', async () => {
    const requests = [
      {
        messageUri: 'urn:msg:a',
        requesterWebId: 'https://peach.example/profile/card#me',
        requestType: 'catalog' as const,
        accessTo: '',
        timestamp: '2026-05-20T08:00:00Z',
      },
      {
        messageUri: 'urn:msg:b',
        requesterWebId: 'https://peach.example/profile/card#me',
        requestType: 'catalog' as const,
        accessTo: '',
        timestamp: '2026-05-20T09:00:00Z',
      },
    ];
    mockListAccessRequests.mockResolvedValue(requests);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.deny(result.current.requests[0]);
    });

    expect(mockDeleteAccessRequest).toHaveBeenCalledTimes(2);
    expect(result.current.requests).toHaveLength(0);
  });

  // --- a request only selects among the owner's own file rows ---

  const requesterWebId = 'https://alice.example/profile/card#me';

  function makeFileRequest(accessTo: string) {
    return {
      messageUri: 'https://pod.example/inbox/msg-file',
      requesterWebId,
      requestType: 'file' as const,
      accessTo,
      timestamp: '',
    };
  }

  async function loadWith(request: Record<string, unknown>, entries: unknown[]) {
    mockListAccessRequests.mockResolvedValue([request]);
    mockParseCatalog.mockReturnValue(entries);
    const rendered = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(rendered.result.current.loading).toBe(false));
    return rendered;
  }

  function expectNothingWritten() {
    expect(mockGrantContainerReadAccess).not.toHaveBeenCalled();
    expect(mockWriteResourceAcl).not.toHaveBeenCalled();
    expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
    expect(mockAppendToCatalog).not.toHaveBeenCalled();
    expect(mockDeleteAccessRequest).not.toHaveBeenCalled();
    const writes = mockFetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'HEAD');
    expect(writes).toEqual([]);
  }

  it.each([
    ['a resource that is not in the catalog', 'https://pod.example/files/other/'],
    ['the storage root', storageRoot],
    ['a folder row', folderEntry.uri],
    ['a container outside the storage', 'https://elsewhere.example/files/doc/'],
  ])('marks a file request for %s as invalid and does not approve it', async (_label, accessTo) => {
    const request = makeFileRequest(accessTo);
    const { result } = await loadWith(request, [rootEntry, folderEntry, { ...docEntry, parentUri: folderEntry.uri }]);

    await waitFor(() => expect(result.current.requests[0].invalidReason).toBe('target'));

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expectNothingWritten();
    expect(result.current.requests).toHaveLength(1);
    expect(result.current.busyMessageUri).toBeNull();
  });

  it('leaves a file request for a file row of the catalog approvable', async () => {
    const request = makeFileRequest('https://pod.example/files/doc/');
    const { result } = await loadWith(request, [rootEntry, folderEntry, { ...docEntry, parentUri: folderEntry.uri }]);

    await waitFor(() => expect(mockParseCatalog).toHaveBeenCalled());
    expect(result.current.requests[0].invalidReason).toBeUndefined();
  });

  it('marks a type request for the folder class as invalid and does not approve it', async () => {
    const request = { ...makeTypeRequest(), forClass: folderClass };
    const { result } = await loadWith(request, [rootEntry, folderEntry]);

    await waitFor(() => expect(result.current.requests[0].invalidReason).toBe('type'));

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expectNothingWritten();
    expect(result.current.requests).toHaveLength(1);
  });

  it('approve(type) grants file rows only, never a folder row that claims the class', async () => {
    const request = makeTypeRequest();
    const { result } = await loadWith(request, [
      rootEntry,
      { uri: 'https://pod.example/photos/', conformsTo: imageClass, title: 'photos' },
      { uri: 'https://pod.example/photos/img1/index.ttl', conformsTo: imageClass, parentUri: 'https://pod.example/photos/' },
    ]);

    await act(async () => { await result.current.approve(request); });

    expect(mockGrantContainerReadAccess.mock.calls.map((call) => call[0])).toEqual([
      'https://pod.example/photos/img1/',
    ]);
  });

  it('marks a request from a requester that is not an http(s) WebID as invalid, whatever it asks for', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg-odd',
      requesterWebId: 'urn:example:someone',
      requestType: 'catalog' as const,
      accessTo: ownerWebId,
      timestamp: '',
    };
    const { result } = await loadWith(request, []);

    expect(result.current.requests[0].invalidReason).toBe('requester');

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expectNothingWritten();
  });

  it('checks the request against the catalog again when it is approved', async () => {
    const request = makeFileRequest('https://pod.example/files/doc/');
    const { result } = await loadWith(request, [docEntry]);
    await waitFor(() => expect(mockParseCatalog).toHaveBeenCalled());
    expect(result.current.requests[0].invalidReason).toBeUndefined();

    // The file has left the catalog since the list was shown.
    mockParseCatalog.mockReturnValue([]);
    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expectNothingWritten();
    expect(result.current.requests[0].invalidReason).toBe('target');
    expect(result.current.error).toBeNull();
  });

  it('can still deny a request that was found invalid', async () => {
    const request = makeFileRequest(storageRoot);
    const { result } = await loadWith(request, [rootEntry]);
    await waitFor(() => expect(result.current.requests[0].invalidReason).toBe('target'));

    await act(async () => { await result.current.deny(result.current.requests[0]); });

    expect(mockDeleteAccessRequest).toHaveBeenCalledWith(request.messageUri, mockFetch);
    expect(result.current.requests).toEqual([]);
  });

  it('leaves a request unmarked while the catalog cannot be read, and still refuses to approve it', async () => {
    const request = makeFileRequest('https://pod.example/files/doc/');
    mockFetch.mockResolvedValue({ ok: false, status: 503, statusText: 'Service Unavailable' });
    const { result } = await loadWith(request, [docEntry]);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(catalogUri, expect.anything()));
    expect(result.current.requests[0].invalidReason).toBeUndefined();

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expect(mockGrantContainerReadAccess).not.toHaveBeenCalled();
    expect(result.current.error).toContain('Failed to read catalog');
  });

  it('does not read the catalog while only catalog requests are pending', async () => {
    const request = {
      messageUri: 'https://pod.example/inbox/msg-cat',
      requesterWebId,
      requestType: 'catalog' as const,
      accessTo: ownerWebId,
      timestamp: '',
    };
    await loadWith(request, []);

    expect(mockFetch.mock.calls.map(([url]) => url)).not.toContain(catalogUri);
  });

  it('does not read the catalog before its address is known', async () => {
    mockListAccessRequests.mockResolvedValue([makeFileRequest('https://pod.example/files/doc/')]);
    const { result } = renderHook(() => useAccessRequests(ownerWebId, '', ''));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.requests[0].invalidReason).toBeUndefined();
  });

  it.each([
    ['the storage root', '', catalogUri],
    ['the catalog', storageRoot, ''],
  ])('approves nothing while %s is not known yet', async (_label, knownStorageRoot, knownCatalogUri) => {
    const catalogRequest = {
      messageUri: 'https://pod.example/inbox/msg-cat',
      requesterWebId,
      requestType: 'catalog' as const,
      accessTo: ownerWebId,
      timestamp: '',
    };
    mockListAccessRequests.mockResolvedValue([catalogRequest, makeFileRequest('https://pod.example/files/doc/')]);
    mockParseCatalog.mockReturnValue([docEntry]);
    const { result } = renderHook(() => useAccessRequests(ownerWebId, knownStorageRoot, knownCatalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.approve(result.current.requests[0]); });
    await act(async () => { await result.current.approve(result.current.requests[1]); });

    expectNothingWritten();
    expect(result.current.requests).toHaveLength(2);
    expect(result.current.busyMessageUri).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it.each([
    ['a file request', () => makeFileRequest('https://pod.example/files/doc/')],
    ['a type request', () => makeTypeRequest()],
    [
      'a catalog request',
      () => ({
        messageUri: 'https://pod.example/inbox/msg-cat',
        requesterWebId,
        requestType: 'catalog' as const,
        accessTo: ownerWebId,
        timestamp: '',
      }),
    ],
  ])('refuses %s while the catalog lies outside the owner\'s storage, and neither reads nor writes', async (_label, makeRequest) => {
    const foreignCatalogUri = 'https://elsewhere.example/catalog.ttl';
    mockListAccessRequests.mockResolvedValue([makeRequest()]);
    // What the document elsewhere would say, were it read.
    mockParseCatalog.mockReturnValue([docEntry]);
    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, foreignCatalogUri));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.requests[0].invalidReason).toBe('catalog');

    await act(async () => { await result.current.approve(result.current.requests[0]); });

    expectNothingWritten();
    expect(mockFetch).not.toHaveBeenCalledWith(foreignCatalogUri);
    expect(result.current.requests).toHaveLength(1);
    expect(result.current.requests[0].invalidReason).toBe('catalog');
    expect(result.current.error).toBeNull();
    expect(result.current.busyMessageUri).toBeNull();
  });

  it('ignores a catalog read that a newer one has overtaken', async () => {
    const request = makeFileRequest('https://pod.example/files/doc/');
    let finishFirstRead: (response: unknown) => void = () => {};
    let catalogReads = 0;
    mockFetch.mockImplementation(async (url: string) => {
      if (url !== catalogUri) return { ok: true };
      catalogReads += 1;
      if (catalogReads === 1) {
        return new Promise((resolve) => { finishFirstRead = resolve; });
      }
      return { ok: true, text: async () => 'WITHOUT THE FILE' };
    });
    mockParseCatalog.mockImplementation((text: string) => (text === 'WITH THE FILE' ? [docEntry] : []));
    // A fresh list per load, as the inbox reader returns it.
    mockListAccessRequests.mockImplementation(async () => [request]);

    const { result } = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
    await waitFor(() => expect(catalogReads).toBe(1));

    await act(async () => { await result.current.loadRequests(); });
    await waitFor(() => expect(result.current.requests[0].invalidReason).toBe('target'));

    await act(async () => { finishFirstRead({ ok: true, text: async () => 'WITH THE FILE' }); });

    expect(result.current.requests[0].invalidReason).toBe('target');
  });
});
