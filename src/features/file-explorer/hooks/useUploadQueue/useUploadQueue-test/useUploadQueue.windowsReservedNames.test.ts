/**
 * A dropped file whose name holds `: * ? " < > |` is refused on its own,
 * and the rest of the batch still uploads. Runs the real upload against an
 * in-memory Pod.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { parseCatalog } from '@/infrastructure/solid/catalog';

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

describe('dropping a batch with one refused name', () => {
  it.each(['Notes: draft.txt', 'Why?.txt', 'a*b.txt', 'say "hi".txt'])(
    'refuses only %j, says why, and uploads the other files',
    async (refusedName) => {
      const { result } = renderHook(() => useUploadQueue({ catalogUri: catalogUri, profileHasCatalog: true, catalogEntries: [], storageRootUri: root }));
      act(() => {
        result.current.enqueueInstant(
          ['Track #1.mp3', refusedName, '日本語.txt'].map((name) => new File([`content of ${name}`], name)),
          folder,
          'Docs',
        );
      });

      await waitFor(() => expect(settled(result.current.items)).toBe(true));

      const outcome = result.current.items.map((item) => [item.file.name, item.status, item.error ?? null]);
      expect(outcome).toEqual([
        ['Track #1.mp3', 'success', null],
        [refusedName, 'error', 'fileExplorer.nameProblem.windows-reserved-character'],
        ['日本語.txt', 'success', null],
      ]);
      const storedNames = parseCatalog(pod.body(catalogUri)!, catalogUri).map((row) => row.title).sort();
      expect(storedNames).toEqual(['Track #1.mp3', '日本語.txt']);
    },
  );
});
