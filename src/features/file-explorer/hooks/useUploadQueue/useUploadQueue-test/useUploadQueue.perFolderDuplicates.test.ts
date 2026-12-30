/**
 * Each folder holds one container per file name, so the queue only refuses a
 * dropped file whose name the destination folder already holds, the same rule
 * the single-file upload form applies.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { CatalogEntry } from '@/types';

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
const BACKUP = 'https://pod.example/backup/';
const HOLIDAY = 'https://pod.example/holiday-photos/';

function row(containerUri: string, binaryName: string, title: string): CatalogEntry {
  return {
    uri: `${containerUri}index.ttl`,
    conformsTo: '',
    title,
    description: '',
    modified: '',
    publisher: '',
    mediaType: 'text/plain',
    byteSize: 1,
    accessURL: `${containerUri}${binaryName}`,
  };
}

function dropInto(catalog: CatalogEntry[], destinationUri: string, label: string, names: string[]) {
  const hook = renderHook(() => useUploadQueue({ catalogUri: CATALOG_URI, profileHasCatalog: true, catalogEntries: catalog, storageRootUri: 'https://pod.example/' }));
  act(() => {
    hook.result.current.enqueueInstant(names.map((name) => new File(['x'], name)), destinationUri, label);
  });
  return hook;
}

function settled(items: { status: string }[]): boolean {
  return items.every((item) => item.status === 'success' || item.status === 'error');
}

beforeEach(() => {
  mockUpload.mockReset();
  mockUpload.mockResolvedValue(undefined);
});

describe('dropping a file whose name another folder holds', () => {
  it.each(['notes.txt', 'Track #1.mp3', '100%.txt', '日本語.txt', 'Отчёт.pdf'])(
    'uploads %j when only another folder holds that name',
    async (name) => {
      const elsewhere = row(`${BACKUP}${encodeURIComponent(name)}/`, encodeURIComponent(name), name);
      const { result } = dropInto([elsewhere], HOLIDAY, 'Holiday Photos', [name]);

      await waitFor(() => expect(settled(result.current.items)).toBe(true));
      expect(result.current.items.map((item) => item.status)).toEqual(['success']);
    },
  );
});

describe('dropping a file whose name the destination folder holds', () => {
  it('refuses it and names the destination folder by its title, not its old lower-case container', async () => {
    const legacy = row(`${HOLIDAY}my-report.txt/`, 'My%20Report.txt', 'Quarterly');
    const { result } = dropInto([legacy], HOLIDAY, 'Holiday Photos', ['My Report.txt']);

    await waitFor(() => expect(settled(result.current.items)).toBe(true));
    expect(result.current.items[0].error).toBe(
      'fileExplorer.uploadDuplicate:{"name":"My Report.txt","folder":"Holiday Photos"}',
    );
  });

  it('uploads a file named Budget next to a file that is only titled Budget', async () => {
    const titled = row(`${HOLIDAY}budget-2024.xlsx/`, 'budget-2024.xlsx', 'Budget');
    const { result } = dropInto([titled], HOLIDAY, 'Holiday Photos', ['Budget']);

    await waitFor(() => expect(settled(result.current.items)).toBe(true));
    expect(result.current.items.map((item) => item.status)).toEqual(['success']);
  });

  it('uploads a name that differs only in case from the one the folder holds', async () => {
    const existing = row(`${HOLIDAY}Notes.txt/`, 'Notes.txt', 'Notes.txt');
    const { result } = dropInto([existing], HOLIDAY, 'Holiday Photos', ['notes.txt']);

    await waitFor(() => expect(settled(result.current.items)).toBe(true));
    expect(result.current.items.map((item) => item.status)).toEqual(['success']);
  });
});

describe('the same name twice in one batch', () => {
  it('uploads both when they go to different folders', async () => {
    const { result } = renderHook(() => useUploadQueue({ catalogUri: CATALOG_URI, profileHasCatalog: true, catalogEntries: [], storageRootUri: 'https://pod.example/' }));
    act(() => {
      result.current.enqueueInstant([new File(['x'], 'notes.txt')], BACKUP, 'Backup');
      result.current.enqueueInstant([new File(['x'], 'notes.txt')], HOLIDAY, 'Holiday Photos');
    });

    await waitFor(() => expect(settled(result.current.items)).toBe(true));
    expect(result.current.items.map((item) => item.status)).toEqual(['success', 'success']);
  });

  it('refuses the second when both go to the same folder, naming that folder', async () => {
    const { result } = dropInto([], HOLIDAY, 'Holiday Photos', ['notes.txt', 'notes.txt']);

    await waitFor(() => expect(settled(result.current.items)).toBe(true));
    expect(result.current.items.map((item) => item.error)).toEqual([
      undefined,
      'fileExplorer.uploadDuplicate:{"name":"notes.txt","folder":"Holiday Photos"}',
    ]);
  });
});
