/**
 * A file dropped directly in the storage root with a name the Pod reserves
 * is refused on its own, and the rest of the batch still uploads. Tests
 * useUploadQueue with an in-memory Pod and the real upload code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';

const root = 'https://pod.example/';
const folder = `${root}docs/`;
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;

let pod: FakePod;

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: owner }, fetch: pod.fetch }),
  useLdo: () => ({
    getResource: (uri: string) =>
      uri.endsWith('/') ? { uri, children: () => [], read: async () => undefined } : { type: 'SolidLeaf', uri },
    createData: (_shape: unknown, uri: string) => ({ '@id': uri }),
    commitData: async (data: { '@id': string }) => {
      pod.write(data['@id'], '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');
      return { isError: false };
    },
  }),
}));

vi.mock('@/infrastructure/validation/validateFile', () => ({
  validateFile: async () => ({ valid: true, violations: [], shape: null }),
}));

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key)],
}));

import { useUploadQueue } from '../useUploadQueue-file/useUploadQueue';

function settled(items: { status: string }[]): boolean {
  return items.length > 0 && items.every((item) => item.status === 'success' || item.status === 'error');
}

beforeEach(() => {
  pod = new FakePod(root);
  pod.mkdir(folder);
});

describe('dropping a batch at the top of My Files with a name the Pod uses', () => {
  it.each(['inbox', 'Settings', 'trash'])('refuses only %j, says why, and uploads the other files', async (refusedName) => {
    const { result } = renderHook(() => useUploadQueue({ catalogUri, profileHasCatalog: true, catalogEntries: [], storageRootUri: root }));
    act(() => {
      result.current.enqueueInstant(
        ['notes.txt', refusedName, 'photo #1 & co.png'].map((name) => new File([`content of ${name}`], name)),
        root,
        'My Files',
      );
    });

    await waitFor(() => expect(settled(result.current.items)).toBe(true));

    const outcome = result.current.items.map((item) => [item.file.name, item.status, item.error ?? null]);
    expect(outcome).toEqual([
      ['notes.txt', 'success', null],
      [refusedName, 'error', 'fileExplorer.nameProblem.pod-system-name'],
      ['photo #1 & co.png', 'success', null],
    ]);
    expect(pod.urlsWithBody('content of notes.txt')).toEqual([`${root}notes.txt/notes.txt`]);
    const photo = encodeURIComponent('photo #1 & co.png');
    expect(pod.urlsWithBody('content of photo #1 & co.png')).toEqual([`${root}${photo}/${photo}`]);
    expect(pod.urlsWithBody(`content of ${refusedName}`)).toEqual([]);
  });

  it('shows an error and writes nothing when a file is dropped before the storage root is known', async () => {
    const { result } = renderHook(() =>
      useUploadQueue({ catalogUri, profileHasCatalog: true, catalogEntries: [], storageRootUri: undefined }),
    );
    const writesBefore = pod.writes().length;
    act(() => {
      result.current.enqueueInstant([new File(['content of notes.txt'], 'notes.txt')], folder, 'Docs');
    });

    await waitFor(() => expect(settled(result.current.items)).toBe(true));

    expect(result.current.items.map((item) => [item.file.name, item.status, item.error])).toEqual([
      ['notes.txt', 'error', 'fileExplorer.uploadStorageUnknown'],
    ]);
    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });

  it('uses the storage root that arrives after the first render', async () => {
    const { result, rerender } = renderHook(
      ({ storageRoot }: { storageRoot: string | undefined }) =>
        useUploadQueue({ catalogUri, profileHasCatalog: true, catalogEntries: [], storageRootUri: storageRoot }),
      { initialProps: { storageRoot: undefined as string | undefined } },
    );
    rerender({ storageRoot: root });
    act(() => {
      result.current.enqueueInstant([new File(['content of notes.txt'], 'notes.txt')], root, 'My Files');
    });

    await waitFor(() => expect(settled(result.current.items)).toBe(true));

    expect(result.current.items.map((item) => [item.file.name, item.status])).toEqual([['notes.txt', 'success']]);
  });
});
