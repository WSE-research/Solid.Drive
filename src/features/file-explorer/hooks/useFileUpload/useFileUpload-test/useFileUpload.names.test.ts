/**
 * An uploaded file is stored at the URL its catalog row names, whatever
 * characters its name holds, and an upload that fails or is refused leaves
 * nothing on the pod. Runs useFileUpload against an in-memory pod
 * with the real catalog and Recycle Bin code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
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
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

import { useFileUpload } from '../useFileUpload-file/useFileUpload';

const mainContainer = { uri: folder, read: vi.fn(async () => undefined) } as unknown as SolidContainer;

async function upload(name: string, content = `content of ${name}`) {
  const { result } = renderHook(() => useFileUpload());
  await act(async () => {
    await result.current.upload({
      file: new File([content], name, { type: 'text/plain' }),
      title: name,
      description: '',
      mainContainer,
      catalogUri,
      profileHasCatalog: true,
      storageRootUri: root,
    });
  });
}

function catalogRows() {
  const body = pod.body(catalogUri);
  return body ? parseCatalog(body, catalogUri) : [];
}

beforeEach(() => {
  pod = new FakePod(root);
  pod.mkdir(folder);
});

describe('uploading a file with special characters in its name', () => {
  it.each([
    'Track #1.mp3',
    'report%20final.txt',
    'My Report.txt',
    'a+b.txt',
    'semi;colon.txt',
    '100%.txt',
    'amp&ersand.txt',
    'naïve résumé.pdf',
    '日本語 and Latin.txt',
  ])('stores %s where its catalog entry points, and can move it to the Recycle Bin', async (name) => {
    await upload(name);

    const [row] = catalogRows();
    const segment = encodeURIComponent(name);
    expect(row.accessURL).toBe(`${folder}${segment}/${segment}`);
    const response = await pod.fetch(row.accessURL);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(`content of ${name}`);

    const moved = await softDeleteFile({
      containerUri: `${folder}${segment}/`, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch,
      uniqueSuffix: 'item-1',
      entry: {
        metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType,
        byteSize: row.byteSize, title: row.title, description: row.description, modified: row.modified, parentUri: folder,
      },
    });
    expect(moved).toEqual({ ok: true, trashItemContainerUri: `${root}trash/item-1/` });
    expect(catalogRows()).toEqual([]);
  });
});

describe('an upload that fails partway', () => {
  it('leaves no catalog entry and no container behind when the file already exists', async () => {
    const binary = `${folder}Track%20%231.mp3/Track%20%231.mp3`;
    pod.intercept = (request) => (request.method === 'PUT' && request.url === binary ? new Response(null, { status: 412 }) : undefined);

    await expect(upload('Track #1.mp3')).rejects.toThrow(expect.objectContaining({ name: 'ResourceExistsError', uri: binary }));

    expect(catalogRows()).toEqual([]);
    expect(pod.descendants(folder)).toEqual([]);
  });

  it('removes the uploaded file and its container when the catalog cannot be updated', async () => {
    pod.intercept = (request) => (request.url === catalogUri && request.method === 'PUT' ? new Response(null, { status: 503 }) : undefined);

    await expect(upload('My Report.txt')).rejects.toThrow('Catalog could not be updated.');

    expect(pod.descendants(folder)).toEqual([]);
  });
});

describe('a name the pod reserves or cannot store', () => {
  it.each(['index.ttl', 'rule.acl', 'photo.meta', 'back\\slash.txt', '..'])('refuses %s without writing anything to the pod', async (name) => {
    await expect(upload(name)).rejects.toThrow(expect.objectContaining({ name: 'InvalidResourceNameError' }));

    expect(pod.writes()).toEqual([]);
  });

  // A server that keeps files on disk lists these under a different URL, so
  // the file would show as a folder and could not go to the Recycle Bin.
  it.each(['Why?.txt', 'quote".txt', 'angle <brackets>.txt', 'colon:name.txt', 'a*b.txt', 'pipe|name.txt'])(
    'refuses %s, says why, and writes nothing to the Pod',
    async (name) => {
      await expect(upload(name)).rejects.toThrow(
        expect.objectContaining({ name: 'InvalidResourceNameError', problem: 'windows-reserved-character' }),
      );

      expect(pod.writes()).toEqual([]);
    },
  );
});
