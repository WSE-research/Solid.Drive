/**
 * Tests uploads against an in-memory Pod using the actual catalog logic.
 * Mocks cover authentication (providing the Pod's fetch), LDO metadata
 * writes (replaced with direct writes to `index.ttl` to track committed data),
 * profile linking (since the Pod has no WebID document), and catalog
 * change notifications.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { parseCatalog } from '@/infrastructure/solid/catalog';

const root = 'https://pod.example/';
const folder = `${root}my-solid-app/`;
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const photo = `${folder}photo.png/`;

let pod: FakePod;
let session = { webId: owner };
let committed: Record<string, unknown>[] = [];
let commitResult: { isError: boolean; message?: string } = { isError: false };
let indexResourceType = 'SolidLeaf';
const linkCatalogToProfile = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session, fetch: pod.fetch }),
  useLdo: () => ({
    getResource: (uri: string) => ({ type: indexResourceType, uri }),
    createData: (_shape: unknown, uri: string) => ({ '@id': uri }),
    commitData: async (data: Record<string, unknown>) => {
      if (commitResult.isError) return commitResult;
      committed = [...committed, { ...data }];
      pod.write(String(data['@id']), '<> a <http://schema.org/ImageObject> .', 'text/turtle');
      return commitResult;
    },
  }),
}));
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalog')>()),
  linkCatalogToProfile: (...args: unknown[]) => linkCatalogToProfile(...args),
}));
vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

import { useFileUpload } from '../useFileUpload-file/useFileUpload';

const mainContainer = { uri: folder, read: vi.fn(async () => undefined) } as unknown as SolidContainer;

function renderUpload() {
  return renderHook(() => useFileUpload());
}

async function upload(
  hook: ReturnType<typeof renderUpload>,
  { file = new File(['png bytes'], 'photo.png', { type: 'image/png' }), title = 'My Photo', description = 'A nice photo', profileHasCatalog = true } = {},
) {
  await act(async () => {
    await hook.result.current.upload({ file, title, description, mainContainer, catalogUri, profileHasCatalog, storageRootUri: root });
  });
}

function catalogRows() {
  const body = pod.body(catalogUri);
  return body ? parseCatalog(body, catalogUri) : [];
}

beforeEach(() => {
  pod = new FakePod(root);
  pod.mkdir(folder);
  session = { webId: owner };
  committed = [];
  commitResult = { isError: false };
  indexResourceType = 'SolidLeaf';
  linkCatalogToProfile.mockReset();
  linkCatalogToProfile.mockResolvedValue(undefined);
});

describe('useFileUpload', () => {
  it('starts with no upload running', () => {
    expect(renderUpload().result.current.isUploading).toBe(false);
  });

  it('stores the file, its description, and a catalog row', async () => {
    const hook = renderUpload();

    await upload(hook);

    expect(pod.body(`${photo}photo.png`)).toBe('png bytes');
    expect(pod.has(`${photo}index.ttl`)).toBe(true);
    expect(committed).toEqual([expect.objectContaining({ name: 'My Photo', encodingFormat: 'image/png', contentSize: '9', description: 'A nice photo', publisher: { '@id': owner } })]);
    expect(catalogRows()).toEqual([
      expect.objectContaining({ uri: `${photo}index.ttl`, accessURL: `${photo}photo.png`, title: 'My Photo', mediaType: 'image/png', byteSize: 9 }),
    ]);
    expect(hook.result.current.isUploading).toBe(false);
  });

  it('refuses to upload when nobody is signed in, and writes nothing', async () => {
    session = { webId: '' };

    await expect(upload(renderUpload())).rejects.toThrow('Not logged in');
    expect(pod.writes()).toEqual([]);
  });

  it('refuses a file whose name is already taken in the folder, and leaves the existing file alone', async () => {
    pod.write(`${photo}photo.png`, 'the first photo');

    await expect(upload(renderUpload())).rejects.toThrow(expect.objectContaining({ name: 'ResourceExistsError' }));
    expect(pod.body(`${photo}photo.png`)).toBe('the first photo');
    expect(catalogRows()).toEqual([]);
  });

  it('leaves an empty folder of that name in place when it refuses the upload', async () => {
    pod.mkdir(photo);

    await expect(upload(renderUpload())).rejects.toThrow(expect.objectContaining({ name: 'ResourceExistsError' }));
    expect(pod.has(photo)).toBe(true);
  });

  it('reads the folder again once the file and its catalog row are stored, so the listing shows it', async () => {
    let storedWhenRead = false;
    vi.mocked(mainContainer.read).mockImplementationOnce(async () => {
      storedWhenRead = pod.has(`${photo}photo.png`) && catalogRows().length === 1;
      return undefined as never;
    });

    await upload(renderUpload());

    expect(storedWhenRead).toBe(true);
  });

  it('fails when the folder for the file cannot be created', async () => {
    pod.intercept = (request) => (request.url === photo ? new Response(null, { status: 403 }) : undefined);

    await expect(upload(renderUpload())).rejects.toThrow('403');
    expect(pod.descendants(folder)).toEqual([]);
  });

  it('removes the folder it created when the file cannot be stored', async () => {
    pod.intercept = (request) =>
      request.method === 'PUT' && request.url === `${photo}photo.png` ? new Response(null, { status: 507 }) : undefined;

    await expect(upload(renderUpload())).rejects.toThrow('507');
    expect(pod.descendants(folder)).toEqual([]);
  });

  it('reports why the file could not be stored, not that the cleanup failed', async () => {
    pod.intercept = (request) => {
      if (request.method === 'PUT' && request.url === `${photo}photo.png`) return new Response(null, { status: 507 });
      if (request.method === 'DELETE') return new TypeError('Failed to fetch');
      return undefined;
    };

    await expect(upload(renderUpload())).rejects.toThrow('507');
  });

  it('removes the file and its folder when the description cannot be written', async () => {
    commitResult = { isError: true, message: 'shape mismatch' };

    await expect(upload(renderUpload())).rejects.toThrow('File metadata is invalid: shape mismatch');
    expect(pod.descendants(folder)).toEqual([]);
    expect(catalogRows()).toEqual([]);
  });

  it('removes the file and its folder when LDO cannot give a document for the description', async () => {
    indexResourceType = 'SolidContainer';

    await expect(upload(renderUpload())).rejects.toThrow('Could not create metadata resource.');
    expect(pod.descendants(folder)).toEqual([]);
  });

  it('removes everything it wrote when the catalog cannot be updated', async () => {
    pod.intercept = (request) => (request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD' ? new Response(null, { status: 503 }) : undefined);

    await expect(upload(renderUpload())).rejects.toThrow('Catalog could not be updated.');
    expect(pod.descendants(folder)).toEqual([]);
  });

  it('links the catalog to the profile when the profile does not name it yet', async () => {
    await upload(renderUpload(), { profileHasCatalog: false });

    expect(linkCatalogToProfile).toHaveBeenCalledWith(catalogUri, owner, pod.fetch);
  });

  it('still counts the upload as done when the profile link fails', async () => {
    linkCatalogToProfile.mockRejectedValue(new Error('profile is read-only'));

    await upload(renderUpload(), { profileHasCatalog: false });

    expect(catalogRows()).toHaveLength(1);
  });

  it('still counts the upload as done when the folder cannot be reloaded afterwards', async () => {
    vi.mocked(mainContainer.read).mockRejectedValueOnce(new Error('offline'));

    await upload(renderUpload());

    expect(catalogRows()).toHaveLength(1);
  });

  it('leaves the profile alone when it already names the catalog', async () => {
    await upload(renderUpload());

    expect(linkCatalogToProfile).not.toHaveBeenCalled();
  });

  it('uses the file name as the title when none was given', async () => {
    await upload(renderUpload(), { title: '  ' });

    expect(committed[0]).toMatchObject({ name: 'photo.png' });
    expect(catalogRows()[0].title).toBe('photo.png');
  });

  it('stores a file of unknown type as a plain byte stream, without a media type in its description', async () => {
    await upload(renderUpload(), { file: new File(['?'], 'blob', { type: '' }) });

    const binary = pod.requests.find((request) => request.method === 'PUT' && request.url === `${folder}blob/blob`);
    expect(binary?.headers['content-type']).toBe('application/octet-stream');
    expect(committed[0].encodingFormat).toBeUndefined();
  });

  it('reports no upload running after a failed one', async () => {
    session = { webId: '' };
    const hook = renderUpload();

    await expect(upload(hook)).rejects.toThrow();
    expect(hook.result.current.isUploading).toBe(false);
  });
});
