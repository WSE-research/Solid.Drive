/**
 * Names that differ only in script, case, or punctuation now get their own
 * container, so the upload queue lets both through and only holds back a
 * true duplicate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { ResourceExistsError } from '@/infrastructure/solid/conditionalWrite';
import { InvalidResourceNameError } from '@/infrastructure/solid/resourceName';

const mockUpload = vi.fn();

vi.mock('@/features/file-explorer/hooks/useFileUpload', () => ({
  useFileUpload: () => ({ upload: mockUpload, isUploading: false }),
}));
vi.mock('@ldo/solid-react', () => ({
  useLdo: () => ({ getResource: (uri: string) => ({ uri, children: () => [] }) }),
}));
vi.mock('@/infrastructure/validation/validateFile', () => ({
  validateFile: async () => ({ valid: true, violations: [], shape: null }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  ],
}));

import { useUploadQueue } from '../useUploadQueue-file/useUploadQueue';

const CATALOG_URI = 'https://pod.example/catalog.ttl';
const DESTINATION_URI = 'https://pod.example/photos/';

function makeFile(name: string): File {
  return new File(['x'], name, { type: 'text/plain' });
}

function enqueue(names: string[]) {
  const hook = renderHook(() => useUploadQueue({ catalogUri: CATALOG_URI, profileHasCatalog: true, catalogEntries: [], storageRootUri: 'https://pod.example/' }));
  act(() => {
    hook.result.current.enqueueInstant(names.map(makeFile), DESTINATION_URI, 'My Drive');
  });
  return hook;
}

beforeEach(() => {
  mockUpload.mockReset();
  mockUpload.mockResolvedValue(undefined);
});

describe('names that differ only in script, case, or punctuation', () => {
  it.each([
    ['日本語.txt', '中文.txt'],
    ['Отчёт.pdf', 'Договор.pdf'],
    ['Notes.txt', 'notes.txt'],
    ['a b.txt', 'a-b.txt'],
  ])('uploads both %s and %s when they are queued together', async (first, second) => {
    const { result } = enqueue([first, second]);

    await waitFor(() => expect(result.current.items.every((item) => item.status === 'success')).toBe(true));
    expect(mockUpload).toHaveBeenCalledTimes(2);
  });

  it('holds back the second of two queued files with exactly the same name', async () => {
    const { result } = enqueue(['notes.txt', 'notes.txt']);

    await waitFor(() => expect(result.current.items[1].status).toBe('error'));
    expect(result.current.items[1].error).toContain('fileExplorer.uploadDuplicate');
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });
});

describe('error messages for a refused upload', () => {
  it('names the file and the folder when the pod already holds that name', async () => {
    mockUpload.mockRejectedValue(new ResourceExistsError(`${DESTINATION_URI}notes.txt/`));
    const { result } = enqueue(['notes.txt']);

    await waitFor(() => expect(result.current.items[0].status).toBe('error'));
    expect(result.current.items[0].error).toBe('fileExplorer.uploadDuplicate:{"name":"notes.txt","folder":"My Drive"}');
  });

  it('says why a reserved name such as index.ttl cannot be uploaded', async () => {
    mockUpload.mockRejectedValue(new InvalidResourceNameError('index.ttl', 'reserved'));
    const { result } = enqueue(['index.ttl']);

    await waitFor(() => expect(result.current.items[0].status).toBe('error'));
    expect(result.current.items[0].error).toBe('fileExplorer.nameProblem.reserved');
  });
});
