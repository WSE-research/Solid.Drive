/**
 * What the upload queue does when the view closes or a row is dismissed
 * while a file is still being checked or uploaded, and how it shows an
 * upload that fails with something other than an Error.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const mockUpload = vi.fn();
const mockGetResource = vi.fn();
const mockValidateFile = vi.fn();

vi.mock('@/features/file-explorer/hooks/useFileUpload', () => ({
  useFileUpload: () => ({ upload: mockUpload, isUploading: false }),
}));

vi.mock('@ldo/solid-react', () => ({
  useLdo: () => ({ getResource: mockGetResource }),
}));

vi.mock('@/infrastructure/validation/validateFile', () => ({
  validateFile: (...args: unknown[]) => mockValidateFile(...args),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => key],
}));

import { useUploadQueue } from '../useUploadQueue-file/useUploadQueue';

const DESTINATION_URI = 'https://pod.example/photos/';
const settings = { catalogUri: 'https://pod.example/catalog.ttl', profileHasCatalog: true, catalogEntries: [], storageRootUri: 'https://pod.example/' };

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const dropOneFile = (enqueue: (files: File[], uri: string, label: string) => void) =>
  act(() => enqueue([new File(['x'], 'notes.txt', { type: 'text/plain' })], DESTINATION_URI, 'Photos'));

describe('useUploadQueue while the view closes or a row goes away', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetResource.mockReturnValue({ uri: DESTINATION_URI, children: () => [] });
    mockValidateFile.mockResolvedValue({ valid: true, violations: [], shape: null });
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('does not start the upload when the view closes while the file is still being checked', async () => {
    const check = deferred<{ valid: boolean; violations: unknown[]; shape: null }>();
    mockValidateFile.mockReturnValueOnce(check.promise);
    const { result, unmount } = renderHook(() => useUploadQueue(settings));
    dropOneFile(result.current.enqueueInstant);
    await waitFor(() => expect(mockValidateFile).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => check.resolve({ valid: true, violations: [], shape: null }));

    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('lets an upload that was running when the view closed finish, without updating the closed view', async () => {
    const transfer = deferred<void>();
    mockUpload.mockReturnValueOnce(transfer.promise);
    const { result, unmount } = renderHook(() => useUploadQueue(settings));
    dropOneFile(result.current.enqueueInstant);
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => transfer.resolve());

    expect(consoleError).not.toHaveBeenCalled();
  });

  it('ignores an upload that fails after the view closed', async () => {
    const transfer = deferred<void>();
    mockUpload.mockReturnValueOnce(transfer.promise);
    const { result, unmount } = renderHook(() => useUploadQueue(settings));
    dropOneFile(result.current.enqueueInstant);
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => transfer.reject(new Error('network down')));

    expect(consoleError).not.toHaveBeenCalled();
  });

  it('keeps a dismissed row away when its upload finishes afterwards', async () => {
    const transfer = deferred<void>();
    mockUpload.mockReturnValueOnce(transfer.promise);
    const { result } = renderHook(() => useUploadQueue(settings));
    dropOneFile(result.current.enqueueInstant);
    await waitFor(() => expect(result.current.items[0]?.status).toBe('uploading'));

    act(() => result.current.dismiss(result.current.items[0].id));
    await act(async () => transfer.resolve());

    expect(result.current.items).toEqual([]);
  });

  it('shows the text of an upload that fails with something other than an Error', async () => {
    mockUpload.mockRejectedValueOnce('quota exceeded');
    const { result } = renderHook(() => useUploadQueue(settings));
    dropOneFile(result.current.enqueueInstant);

    await waitFor(() => expect(result.current.items[0]?.status).toBe('error'));
    expect(result.current.items[0].error).toBe('quota exceeded');
  });
});
