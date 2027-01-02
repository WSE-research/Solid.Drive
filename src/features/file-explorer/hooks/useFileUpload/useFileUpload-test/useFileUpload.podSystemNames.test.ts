/**
 * An upload directly in the storage root never takes the place of a
 * resource the Pod reserves, whether that resource exists yet or not.
 * Tests useFileUpload with an in-memory Pod and the real catalog code.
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
const INBOX_RULE = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#anyone> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${root}inbox/>; acl:mode acl:Append.`;

let pod: FakePod;

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId }, fetch: pod.fetch }),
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

const containerAt = (uri: string) => ({ uri, read: vi.fn(async () => undefined) }) as unknown as SolidContainer;

async function upload(name: string, folderUri = root, catalog = catalogUri) {
  const { result } = renderHook(() => useFileUpload());
  await act(async () => {
    await result.current.upload({
      file: new File([`content of ${name}`], name, { type: 'text/plain' }),
      title: name,
      description: '',
      mainContainer: containerAt(folderUri),
      catalogUri: catalog,
      profileHasCatalog: true,
      storageRootUri: root,
    });
  });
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

describe('uploading a file at the top of My Files with a name the Pod uses', () => {
  it('refuses a file named like an empty inbox and keeps the rule that lets others send to it', async () => {
    pod.mkdir(`${root}inbox/`);
    pod.write(`${root}inbox/.acl`, INBOX_RULE, 'text/turtle');
    const writesBefore = pod.writes().length;

    await expect(upload('inbox')).rejects.toThrow(expect.objectContaining({ name: 'InvalidResourceNameError', problem: 'pod-system-name' }));

    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.descendants(`${root}inbox/`)).toEqual([`${root}inbox/.acl`]);
    expect(pod.body(`${root}inbox/.acl`)).toBe(INBOX_RULE);
  });

  it.each(['Settings', 'trash', 'TRASH', 'public', 'my-solid-app', 'catalog.ttl', 'MY-SOL~1'])(
    'refuses %s at the top of My Files before the Pod has created anything there, and writes nothing',
    async (name) => {
      const writesBefore = pod.writes().length;

      await expect(upload(name)).rejects.toThrow(expect.objectContaining({ problem: 'pod-system-name' }));

      expect(pod.writes().slice(writesBefore)).toEqual([]);
      expect(catalogRows()).toEqual([]);
    },
  );

  it('refuses the names of the folders that hold the WebID document and the catalog', async () => {
    webId = `${root}me/card#me`;
    const writesBefore = pod.writes().length;

    await expect(upload('me', root, `${root}data/files.ttl`)).rejects.toThrow(expect.objectContaining({ problem: 'pod-system-name' }));
    await expect(upload('data', root, `${root}data/files.ttl`)).rejects.toThrow(expect.objectContaining({ problem: 'pod-system-name' }));

    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });

  it('stores a file with the same name in a folder below the top of My Files', async () => {
    await upload('inbox', `${root}docs/`);

    expect(pod.body(`${root}docs/inbox/inbox`)).toBe('content of inbox');
    expect(catalogRows()).toHaveLength(1);
  });

  it.each(['inbox.txt', 'trash.', 'my inbox'])('stores %s at the top of My Files, since it is a different name', async (name) => {
    await upload(name);

    const segment = encodeURIComponent(name);
    expect(pod.body(`${root}${segment}/${segment}`)).toBe(`content of ${name}`);
    expect(catalogRows()).toHaveLength(1);
  });
});
