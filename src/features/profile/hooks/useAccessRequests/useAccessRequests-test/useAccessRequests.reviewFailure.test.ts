import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// A review that fails, whatever the cause: the hook runs it while the
// request list renders, and again inside `approve`.
vi.mock('@/features/profile/utils/reviewAccessRequest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/profile/utils/reviewAccessRequest')>()),
  reviewAccessRequest: () => {
    throw new TypeError('Invalid URL');
  },
}));

const mockFetch = vi.fn();
const mockListAccessRequests = vi.fn();
const mockDeleteAccessRequest = vi.fn();
const mockGrantContainerReadAccess = vi.fn();
const mockWriteResourceAcl = vi.fn();
const mockEnsureDiscoveryAccess = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ fetch: mockFetch }),
}));

vi.mock('@/infrastructure/inbox/inboxAccess', () => ({
  discoverInboxUri: async () => 'https://pod.example/inbox/',
  listAccessRequests: (...args: unknown[]) => mockListAccessRequests(...args),
  deleteAccessRequest: (...args: unknown[]) => mockDeleteAccessRequest(...args),
  postRejectionNotification: async () => undefined,
  postApprovalNotification: async () => undefined,
}));

vi.mock('@/infrastructure/wac/aclManager', () => ({
  discoverAclUri: async () => 'https://pod.example/.acl',
  writeResourceAcl: (...args: unknown[]) => mockWriteResourceAcl(...args),
  grantContainerReadAccess: (...args: unknown[]) => mockGrantContainerReadAccess(...args),
  ensureDiscoveryAccess: (...args: unknown[]) => mockEnsureDiscoveryAccess(...args),
}));

vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalog')>()),
  parseCatalog: () => [],
}));

import { useAccessRequests } from '../useAccessRequests-file/useAccessRequests';

const ownerWebId = 'https://pod.example/profile/card#me';
const storageRoot = 'https://pod.example/';
const catalogUri = 'https://pod.example/catalog.ttl';
const requesterWebId = 'https://alice.example/profile/card#me';

const fileRequest = {
  messageUri: 'https://pod.example/inbox/msg-file',
  requesterWebId,
  requestType: 'file' as const,
  accessTo: 'https://pod.example/files/doc/',
  timestamp: '',
};

const catalogRequest = {
  messageUri: 'https://pod.example/inbox/msg-cat',
  requesterWebId,
  requestType: 'catalog' as const,
  accessTo: ownerWebId,
  timestamp: '',
};

async function loadWith(request: Record<string, unknown>) {
  mockListAccessRequests.mockResolvedValue([request]);
  const rendered = renderHook(() => useAccessRequests(ownerWebId, storageRoot, catalogUri));
  await waitFor(() => expect(rendered.result.current.loading).toBe(false));
  return rendered;
}

function expectNothingWritten() {
  expect(mockGrantContainerReadAccess).not.toHaveBeenCalled();
  expect(mockWriteResourceAcl).not.toHaveBeenCalled();
  expect(mockEnsureDiscoveryAccess).not.toHaveBeenCalled();
  expect(mockDeleteAccessRequest).not.toHaveBeenCalled();
  const writes = mockFetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'HEAD');
  expect(writes).toEqual([]);
}

describe('useAccessRequests when the review of a request fails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('') });
  });

  it.each([
    ['a file request', fileRequest],
    ['a catalog request', catalogRequest],
  ])('shows %s as not approvable instead of failing the render', async (_label, request) => {
    const { result } = await loadWith(request);

    await waitFor(() => expect(result.current.requests[0].invalidReason).toBe('target'));
    expect(result.current.error).toBeNull();
  });

  it.each([
    ['a file request', fileRequest],
    ['a catalog request', catalogRequest],
  ])('approves nothing for %s and keeps it in the list to be denied', async (_label, request) => {
    const { result } = await loadWith(request);

    await act(async () => { await result.current.approve(request); });

    expectNothingWritten();
    expect(result.current.requests).toHaveLength(1);
    expect(result.current.requests[0].invalidReason).toBe('target');
    expect(result.current.error).toBeNull();
    expect(result.current.busyMessageUri).toBeNull();
  });
});
