/**
 * A folder created directly in the storage root never takes the place of a
 * resource the Pod reserves, whether that resource exists yet or not. Tests
 * useCreateFolder with an in-memory Pod and the real catalog code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { parseCatalog } from '@/infrastructure/solid/catalog';

const root = 'https://pod.example/alice/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
let webId = owner;

let pod: FakePod;

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId }, fetch: pod.fetch }),
}));
vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

import { folderCreationErrorKey, useCreateFolder } from '../useCreateFolder-file/useCreateFolder';

const containerAt = (uri: string) => ({ uri, read: vi.fn(async () => undefined) }) as unknown as SolidContainer;

interface FolderOptions {
  parentUri?: string;
  catalog?: string;
  folderTitles?: ReadonlyMap<string, string>;
}

async function createFolder(folderName: string, { parentUri = root, catalog = catalogUri, folderTitles = new Map() }: FolderOptions = {}) {
  const { result } = renderHook(() => useCreateFolder());
  await act(async () => {
    await result.current.createFolder({
      parentContainer: containerAt(parentUri),
      folderName,
      catalogUri: catalog,
      profileHasCatalog: true,
      folderTitles,
      storageRootUri: root,
    });
  });
}

async function refusalOf(folderName: string, options?: FolderOptions): Promise<string> {
  try {
    await createFolder(folderName, options);
  } catch (error) {
    return folderCreationErrorKey(error);
  }
  throw new Error(`"${folderName}" was not refused`);
}

const catalogRows = () => {
  const body = pod.body(catalogUri);
  return body ? parseCatalog(body, catalogUri) : [];
};

beforeEach(() => {
  webId = owner;
  pod = new FakePod(root);
  pod.write(`${root}profile/card`, '<#me> a <http://xmlns.com/foaf/0.1/Person> .', 'text/turtle');
  pod.mkdir(`${root}docs/`);
});

describe('creating a folder at the top of My Files with a name the Pod uses', () => {
  it.each(['inbox', 'Settings', 'trash', 'Trash', 'public', 'my-solid-app', 'catalog.ttl', 'MY-SOL~1'])(
    'refuses %s with the message that explains why, and writes nothing',
    async (name) => {
      const writesBefore = pod.writes().length;

      expect(await refusalOf(name)).toBe('fileExplorer.nameProblem.pod-system-name');

      expect(pod.writes().slice(writesBefore)).toEqual([]);
      expect(catalogRows()).toEqual([]);
    },
  );

  it('refuses a name the Pod already uses, and does not write into that folder', async () => {
    pod.mkdir(`${root}inbox/`);
    const writesBefore = pod.writes().length;

    expect(await refusalOf('inbox')).toBe('fileExplorer.nameProblem.pod-system-name');
    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });

  it('gives the Pod name message even when the catalog already lists a folder of that name', async () => {
    const folderTitles = new Map([[`${root}inbox/`, 'inbox']]);

    expect(await refusalOf('inbox', { folderTitles })).toBe('fileExplorer.nameProblem.pod-system-name');
  });

  it('refuses the names of the folders that hold the WebID document and the catalog', async () => {
    webId = `${root}me/card#me`;
    const catalog = `${root}data/files.ttl`;

    expect(await refusalOf('me', { catalog })).toBe('fileExplorer.nameProblem.pod-system-name');
    expect(await refusalOf('data', { catalog })).toBe('fileExplorer.nameProblem.pod-system-name');
  });

  it('refuses the name after trimming the spaces around it', async () => {
    expect(await refusalOf('  inbox  ')).toBe('fileExplorer.nameProblem.pod-system-name');
  });

  it('creates a folder with the same name below the top of My Files', async () => {
    await createFolder('trash', { parentUri: `${root}docs/` });

    expect(pod.has(`${root}docs/trash/`)).toBe(true);
    expect(catalogRows()).toHaveLength(1);
  });

  it.each(['Trash bin', 'inboxes', 'trash.'])('creates %s at the top of My Files, since it is a different name', async (name) => {
    await createFolder(name);

    expect(pod.has(`${root}${encodeURIComponent(name)}/`)).toBe(true);
    expect(catalogRows()).toHaveLength(1);
  });
});
