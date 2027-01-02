/**
 * Tests folder creation against an in-memory Pod using the actual catalog logic.
 * Mocks cover authentication (providing the Pod's fetch), the profile link
 * (since the Pod has no WebID document), and catalog change notifications.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { parseCatalog } from '@/infrastructure/solid/catalog';
import { ResourceExistsError } from '@/infrastructure/solid/conditionalWrite';

const root = 'https://pod.example/';
const parent = `${root}my-solid-app/`;
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;

let pod: FakePod;
const session: { webId: string | undefined } = { webId: owner };
const linkCatalogToProfile = vi.fn();
const notifyCatalogChanged = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session, fetch: pod.fetch }),
}));
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalog')>()),
  linkCatalogToProfile: (...args: unknown[]) => linkCatalogToProfile(...args),
}));
vi.mock('@/shared/hooks/useCatalogVersion', () => ({
  notifyCatalogChanged: (...args: unknown[]) => notifyCatalogChanged(...args),
}));

import {
  folderCreationErrorKey,
  InvalidFolderNameError,
  validateFolderName,
  useCreateFolder,
} from '../useCreateFolder-file/useCreateFolder';

const parentContainer = { uri: parent, read: vi.fn(async () => undefined) } as unknown as SolidContainer;

async function createFolder(folderName: string, profileHasCatalog = true, folderTitles = new Map<string, string>()) {
  const hook = renderHook(() => useCreateFolder());
  let created = '';
  await act(async () => {
    created = await hook.result.current.createFolder({ parentContainer, folderName, catalogUri, profileHasCatalog, folderTitles, storageRootUri: root });
  });
  return { created, hook };
}

function catalogRows() {
  const body = pod.body(catalogUri);
  return body ? parseCatalog(body, catalogUri) : [];
}

beforeEach(() => {
  pod = new FakePod(root);
  pod.mkdir(parent);
  session.webId = owner;
  linkCatalogToProfile.mockReset();
  linkCatalogToProfile.mockResolvedValue(undefined);
  notifyCatalogChanged.mockReset();
});

describe('validateFolderName', () => {
  it.each([
    ['', 'fileExplorer.newFolderEmpty'],
    ['   ', 'fileExplorer.newFolderEmpty'],
    ['my/folder', 'fileExplorer.newFolderInvalidChars'],
    ['my\\folder', 'fileExplorer.newFolderInvalidChars'],
    ['my:folder', 'fileExplorer.newFolderInvalidChars'],
    ['.', 'fileExplorer.nameProblem.dot-segment'],
    ['..', 'fileExplorer.nameProblem.dot-segment'],
    ['index.ttl', 'fileExplorer.nameProblem.reserved'],
    ['rules.acl', 'fileExplorer.nameProblem.reserved'],
    ['tab\there', 'fileExplorer.nameProblem.control-character'],
  ])('refuses %j with %s', (name, key) => {
    expect(validateFolderName(name)).toBe(key);
  });

  it.each(['my-folder', '  my folder  ', 'Photos #1', '照片', 'a+b', '100%'])('accepts %j', (name) => {
    expect(validateFolderName(name)).toBeNull();
  });
});

describe('folderCreationErrorKey', () => {
  it('reports a name conflict when a folder with the same name already exists', () => {
    expect(folderCreationErrorKey(new ResourceExistsError(`${parent}docs/`))).toBe('fileExplorer.newFolderExists');
  });

  it('uses the specific validation message that explains why the folder name is invalid', () => {
    expect(folderCreationErrorKey(new InvalidFolderNameError('my:folder', 'fileExplorer.newFolderInvalidChars'))).toBe(
      'fileExplorer.newFolderInvalidChars',
    );
  });

  it('falls back to the general folder creation error message when the failure is unrelated to the folder name', () => {
    expect(folderCreationErrorKey(new Error('503'))).toBe('fileExplorer.newFolderError');
  });
});

describe('useCreateFolder', () => {
  it('creates a container from the URL-encoded folder name and returns the newly created folder URL', async () => {
    const { created } = await createFolder('My New Folder');

    expect(created).toBe(`${parent}My%20New%20Folder/`);
    expect(pod.has(created)).toBe(true);
  });

  it('registers the folder in the catalog with the typed name as the title', async () => {
    await createFolder('  Photos #1  ');

    expect(catalogRows()).toEqual([expect.objectContaining({ uri: `${parent}Photos%20%231/`, title: 'Photos #1' })]);
  });

  it.each(['a+b', '100%', 'semi;colon', 'amp&ersand', 'Track #1', 'naïve résumé', 'Отчёт', '照片'])(
    'creates the folder %s at its encoded URL, with a catalog row under that name',
    async (name) => {
      const { created } = await createFolder(name);

      expect(created).toBe(`${parent}${encodeURIComponent(name)}/`);
      expect(pod.has(created)).toBe(true);
      expect(catalogRows()).toEqual([expect.objectContaining({ uri: created, title: name })]);
    },
  );

  it.each([
    ['my:folder', 'fileExplorer.newFolderInvalidChars'],
    ['..', 'fileExplorer.nameProblem.dot-segment'],
  ])('refuses %j without being validated first, and writes nothing', async (name, key) => {
    await expect(createFolder(name)).rejects.toThrow(expect.objectContaining({ name: 'InvalidFolderNameError', key }));
    expect(pod.writes()).toEqual([]);
  });

  it.each([
    ['照片', '文档'],
    ['Notes', 'notes'],
  ])('keeps %s and %s apart', async (first, second) => {
    const one = await createFolder(first);
    const two = await createFolder(second);

    expect(one.created).not.toBe(two.created);
    expect(catalogRows().map((row) => row.title).sort()).toEqual([first, second].sort());
  });

  it('refuses a name the catalog lists in this folder under the old lower-case container, and writes nothing', async () => {
    pod.write(`${parent}my-photos/beach.jpg`, 'kept');
    const folderTitles = new Map([[`${parent}my-photos/`, 'My Photos']]);

    await expect(createFolder('My Photos', true, folderTitles)).rejects.toThrow(
      expect.objectContaining({ name: 'ResourceExistsError', uri: `${parent}my-photos/` }),
    );
    expect(pod.writes()).toEqual([]);
  });

  it('creates a folder whose name the catalog lists only in another folder', async () => {
    const folderTitles = new Map([[`${root}elsewhere/My%20Photos/`, 'My Photos']]);

    const { created } = await createFolder('My Photos', true, folderTitles);

    expect(pod.has(created)).toBe(true);
  });

  it('refuses a folder whose name is already taken, and leaves the existing folder alone', async () => {
    pod.write(`${parent}docs/plan.txt`, 'kept');

    await expect(createFolder('docs')).rejects.toThrow(ResourceExistsError);
    expect(pod.body(`${parent}docs/plan.txt`)).toBe('kept');
    expect(catalogRows()).toEqual([]);
  });

  it('notifies catalog listeners and reloads the parent folder after a successful create', async () => {
    await createFolder('docs');

    expect(notifyCatalogChanged).toHaveBeenCalledWith(catalogUri);
    expect(parentContainer.read).toHaveBeenCalled();
  });

  it('links the catalog to the profile when the profile does not name it yet', async () => {
    await createFolder('docs', false);

    expect(linkCatalogToProfile).toHaveBeenCalledWith(catalogUri, owner, pod.fetch);
  });

  it('leaves the profile alone when it already names the catalog', async () => {
    await createFolder('docs');

    expect(linkCatalogToProfile).not.toHaveBeenCalled();
  });

  it('still creates the folder when the profile link fails', async () => {
    linkCatalogToProfile.mockRejectedValue(new Error('profile is read-only'));

    const { created } = await createFolder('docs', false);

    expect(pod.has(created)).toBe(true);
  });

  it('still reports the folder as created when the parent folder cannot be read again afterwards', async () => {
    vi.mocked(parentContainer.read).mockRejectedValueOnce(new Error('listing failed'));

    const { created } = await createFolder('docs');

    expect(created).toBe(`${parent}docs/`);
    expect(pod.has(created)).toBe(true);
    expect(catalogRows()).toEqual([expect.objectContaining({ uri: created, title: 'docs' })]);
  });

  it('fails when the pod refuses the folder', async () => {
    pod.intercept = (request) => (request.method === 'PUT' && request.url === `${parent}docs/` ? new Response(null, { status: 403 }) : undefined);

    await expect(createFolder('docs')).rejects.toThrow('403');
    expect(catalogRows()).toEqual([]);
  });

  it('removes the folder when the catalog cannot be written', async () => {
    pod.intercept = (request) => (request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD' ? new Response(null, { status: 503 }) : undefined);

    await expect(createFolder('docs')).rejects.toThrow('Catalog could not be updated.');
    expect(pod.has(`${parent}docs/`)).toBe(false);
  });

  it('still reports the catalog error when removing the folder fails too', async () => {
    pod.intercept = (request) => {
      if (request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 503 });
      if (request.method === 'DELETE') return new TypeError('Failed to fetch');
      return undefined;
    };

    await expect(createFolder('docs')).rejects.toThrow('Catalog could not be updated.');
  });

  it('refuses to create a folder when nobody is signed in, and writes nothing', async () => {
    session.webId = undefined;

    await expect(createFolder('docs')).rejects.toThrow('Not logged in');
    expect(pod.writes()).toEqual([]);
  });

  it('reports no folder being created after a success and after a failure', async () => {
    const { hook } = await createFolder('docs');
    expect(hook.result.current.isCreating).toBe(false);

    await expect(createFolder('docs')).rejects.toThrow();
    expect(hook.result.current.isCreating).toBe(false);
  });
});
