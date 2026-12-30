/**
 * Names that used to share a container get one each, and a name already
 * on the pod is refused instead of overwritten. Runs useFileUpload
 * and useCreateFolder against an in-memory pod with the real catalog code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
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
    getResource: (uri: string) => ({ type: 'SolidLeaf', uri }),
    createData: (_shape: unknown, uri: string) => ({ '@id': uri }),
    commitData: async (data: { '@id': string }) => {
      pod.write(data['@id'], '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');
      return { isError: false };
    },
  }),
}));
vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

import { useFileUpload } from '../useFileUpload-file/useFileUpload';
import { useCreateFolder } from '@/features/file-explorer/hooks/useCreateFolder';

const parent = { uri: folder, read: vi.fn(async () => undefined) } as unknown as SolidContainer;

async function upload(name: string) {
  const { result } = renderHook(() => useFileUpload());
  await act(async () => {
    await result.current.upload({
      file: new File([`content of ${name}`], name, { type: 'text/plain' }),
      title: name, description: '', mainContainer: parent, catalogUri, profileHasCatalog: true, storageRootUri: root,
    });
  });
}

async function createFolder(name: string) {
  const { result } = renderHook(() => useCreateFolder());
  await act(async () => {
    await result.current.createFolder({ parentContainer: parent, folderName: name, catalogUri, profileHasCatalog: true, folderTitles: new Map(), storageRootUri: root });
  });
}

function catalogRows() {
  return parseCatalog(pod.body(catalogUri)!, catalogUri);
}

beforeEach(() => {
  pod = new FakePod(root);
  pod.mkdir(folder);
});

describe('names that differ only in script, case, or punctuation', () => {
  it.each([
    ['日本語.txt', '中文.txt'],
    ['Отчёт.pdf', 'Договор.pdf'],
    ['Notes.txt', 'notes.txt'],
    ['a b.txt', 'a-b.txt'],
  ])('stores %s and %s as two separate files, each with its own catalog entry', async (first, second) => {
    await upload(first);
    await upload(second);

    const rows = catalogRows();
    expect(rows.map((row) => row.title).sort()).toEqual([first, second].sort());
    for (const row of rows) {
      const response = await pod.fetch(row.accessURL);
      expect(await response.text()).toBe(`content of ${row.title}`);
    }
  });

  it('creates 照片 and 文档 as two separate folders', async () => {
    await createFolder('照片');
    await createFolder('文档');

    expect(catalogRows().map((row) => row.uri).sort()).toEqual([`${folder}%E6%96%87%E6%A1%A3/`, `${folder}%E7%85%A7%E7%89%87/`]);
  });

  it('refuses a second upload with exactly the same name and keeps the first file', async () => {
    await upload('notes.txt');

    await expect(upload('notes.txt')).rejects.toThrow(expect.objectContaining({ name: 'ResourceExistsError' }));
    expect(catalogRows()).toHaveLength(1);
    expect(pod.body(`${folder}notes.txt/notes.txt`)).toBe('content of notes.txt');
  });
});

describe('a file an older version stored in a lower-case container', () => {
  it('treats a new upload into that container as a duplicate and leaves the old file untouched', async () => {
    // Before this fix, "Notes.txt" was stored in the lower-case container "notes.txt/".
    pod.write(`${folder}notes.txt/Notes.txt`, 'the old file');
    pod.write(`${folder}notes.txt/index.ttl`, '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');

    await expect(upload('notes.txt')).rejects.toThrow(expect.objectContaining({ name: 'ResourceExistsError' }));
    expect(pod.body(`${folder}notes.txt/Notes.txt`)).toBe('the old file');
    expect(pod.has(`${folder}notes.txt/index.ttl`)).toBe(true);
  });
});
