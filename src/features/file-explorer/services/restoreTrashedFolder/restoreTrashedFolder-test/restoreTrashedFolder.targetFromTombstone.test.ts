/**
 * A tombstone and a trash catalog row are data on the Pod: any client
 * that can write to trash/ can leave an entry that names any URL. A
 * restore must not follow such an entry out of the storage, into the
 * Recycle Bin, or into a container the Pod needs. A folder that was moved
 * to the Recycle Bin before such folders were protected must still come
 * back. Runs restoreTrashedFolder against an in-memory pod with the real
 * copy, delete, catalog, and ACL code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { writeTombstone } from '@/infrastructure/solid/tombstone';
import type { RestoreResolution } from '@/features/file-explorer/services/restoreTrashedFile';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/alice/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const trashItem = `${root}trash/item-x/`;
const WEBID_DOCUMENT = 'WEBID DOCUMENT';
const PHOTO = 'a photo that lived in the trashed folder';
const FOLDER_CLASS = 'https://purl.org/solid-drive/catalog#Folder';

/** A pod with a trashed folder whose tombstone names `originalContainerUri`, and `originalCatalogUri` as its catalog. */
async function seed(originalContainerUri: string, item = trashItem, originalCatalogUri = catalogUri): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(`${root}profile/card`, WEBID_DOCUMENT, 'text/turtle');
  pod.write(catalogUri, '', 'text/turtle');
  pod.write(`${item}payload/photo.jpg/photo.jpg`, PHOTO);
  pod.write(`${item}payload/photo.jpg/index.ttl`, '<> a <http://schema.org/ImageObject> .', 'text/turtle');
  await writeTombstone(`${item}tombstone.ttl`, {
    kind: 'folder', originalContainerUri, originalParentUri: root, originalCatalogUri,
    originalInstanceUri: originalContainerUri, originalBinaryName: '', originalClassUri: FOLDER_CLASS,
    hasAclSnapshot: false, deletedAt: '2026-11-01T00:00:00.000Z', expiresAt: '2027-11-01T00:00:00.000Z',
  }, pod.fetch);
  return pod;
}

const restore = (pod: FakePod, resolution?: RestoreResolution, item = trashItem) =>
  restoreTrashedFolder({ trashItemContainerUri: item, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, resolution });

const PROTECTED_DETAIL = 'The Recycle Bin entry names a folder that the Pod or the app needs, so nothing is restored into it.';

describe('restoreTrashedFolder with a tombstone that leads out of the storage or the entry', () => {
  it.each([
    ['another server', 'https://mallory.example/drop/', 'outside this Pod storage'],
    ['another Pod on the same server', 'https://pod.example/bob/photos/', 'outside this Pod storage'],
    ['a container above the storage root', 'https://pod.example/', 'outside this Pod storage'],
    ['another trash entry', `${root}trash/item-y/`, 'inside the Recycle Bin'],
  ])('refuses %s as the original location before any request goes there', async (_label, originalContainerUri, detail) => {
    const pod = await seed(originalContainerUri);
    const requestsBefore = pod.requests.length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining(detail) });
    // Only the tombstone was read.
    expect(pod.requests.slice(requestsBefore).map(({ method, url }) => `${method} ${url}`)).toEqual([`GET ${trashItem}tombstone.ttl`]);
  });

  it.each([
    ['a user\'s folder', `${root}photos/`],
    ['the Recycle Bin itself', `${root}trash/`],
    ['a container inside an entry', `${root}trash/item-x/payload/`],
  ])('refuses %s as the entry to restore from, and removes nothing', async (_label, item) => {
    const pod = await seed(`${root}photos/`);
    const requestsBefore = pod.requests.length;

    const result = await restore(pod, undefined, item);

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'This is not an entry of the Recycle Bin, so it was left alone.' });
    expect(pod.requests.slice(requestsBefore)).toEqual([]);
  });

  it('refuses a "keep both" copy of the storage root, which would lie next to the storage', async () => {
    const pod = await seed(root);
    const requestsBefore = pod.requests.length;
    const writesBefore = pod.writes().length;

    const result = await restore(pod, 'keepBoth');

    expect(result).toEqual({
      ok: false, reason: 'failed',
      detail: 'The Recycle Bin entry names a location outside this Pod storage, so nothing is restored there.',
    });
    expect(pod.requests.slice(requestsBefore).some(({ url }) => !url.startsWith(root))).toBe(false);
    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });
});

describe('restoreTrashedFolder with a tombstone that names a container the Pod needs', () => {
  it.each([
    ['the app container', `${root}my-solid-app/`, `${root}my-solid-app%20(restored)/`],
    ['the folder of the WebID document', `${root}identity/`, `${root}identity%20(restored)/`],
    ['the inbox', `${root}inbox/`, `${root}inbox%20(restored)/`],
    ['the settings in another letter case', `${root}Settings/`, `${root}Settings%20(restored)/`],
    ['the Recycle Bin folder in another letter case', `${root}Trash/`, `${root}Trash%20(restored)/`],
  ])('restores next to %s when that place is free, and never creates the place itself', async (_label, target, beside) => {
    const pod = await seed(target);

    const result = await restoreTrashedFolder({
      trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: `${root}identity/me#i`, fetch: pod.fetch,
    });

    expect(result).toEqual({ ok: true, restoredContainerUri: beside, aclRestored: false, restoredBesideReservedPlace: true });
    expect(pod.urlsWithBody(PHOTO)).toEqual([`${beside}photo.jpg/photo.jpg`]);
    expect(pod.has(target)).toBe(false);
  });

  it('reports an existing protected folder as occupied, and refuses to replace it', async () => {
    const pod = await seed(`${root}profile/`);
    const writesBefore = pod.writes().length;

    expect(await restore(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(await restore(pod, 'replace')).toEqual({ ok: false, reason: 'failed', detail: PROTECTED_DETAIL, targetProblem: 'protected' });

    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${root}profile/card`)).toBe(WEBID_DOCUMENT);
  });

  it('reports the Recycle Bin itself as occupied when an entry names it, and refuses to replace it', async () => {
    const pod = await seed(`${root}trash/`);
    const writesBefore = pod.writes().length;

    expect(await restore(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(await restore(pod, 'replace')).toEqual({ ok: false, reason: 'failed', detail: PROTECTED_DETAIL, targetProblem: 'protected' });

    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${trashItem}payload/photo.jpg/photo.jpg`)).toBe(PHOTO);
  });

  it('refuses to replace the inbox, so the inbox and its access rule stay where they are', async () => {
    const inboxRule = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#anyone> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${root}inbox/>; acl:mode acl:Append.`;
    const pod = await seed(`${root}inbox/`);
    pod.mkdir(`${root}inbox/`);
    pod.write(`${root}inbox/.acl`, inboxRule, 'text/turtle');
    const writesBefore = pod.writes().length;

    expect(await restore(pod, 'replace')).toEqual({ ok: false, reason: 'failed', detail: PROTECTED_DETAIL, targetProblem: 'protected' });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${root}inbox/.acl`)).toBe(inboxRule);
  });

  it('still brings back, next to the current one, an app folder that was trashed before such folders were protected', async () => {
    const pod = await seed(`${root}my-solid-app/`);
    pod.mkdir(`${root}my-solid-app/`); // the app re-created its folder at sign-in

    expect(await restore(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    const result = await restore(pod, 'keepBoth');

    const restored = `${root}my-solid-app%20(restored)/`;
    expect(result).toEqual({ ok: true, restoredContainerUri: restored, aclRestored: false });
    expect(pod.urlsWithBody(PHOTO)).toEqual([`${restored}photo.jpg/photo.jpg`]);
    expect(pod.descendants(`${root}my-solid-app/`)).toEqual([]);
  });
});

describe('restoreTrashedFolder with a tombstone that names another catalog', () => {
  const sessionCatalog = `${root}settings/drive-catalog.ttl`;
  const restoreWithSessionCatalog = (pod: FakePod, resolution?: RestoreResolution) =>
    restoreTrashedFolder({
      trashItemContainerUri: trashItem, storageRootUri: root, catalogUri: sessionCatalog, ownerWebId: owner, fetch: pod.fetch, resolution,
    });

  it('puts the restored rows into the signed-in user\'s catalog, and does not write to the one the tombstone names', async () => {
    const named = `${root}docs/other-catalog.ttl`;
    const pod = await seed(`${root}photos/`, trashItem, named);
    pod.write(sessionCatalog, '', 'text/turtle');
    pod.write(`${trashItem}catalog-snapshot.ttl`, [
      `<${trashItem}catalog-snapshot.ttl> <http://www.w3.org/ns/dcat#dataset> <${root}photos/> .`,
      `<${root}photos/> <http://purl.org/dc/terms/title> "photos" .`,
      `<${root}photos/> <http://purl.org/dc/terms/conformsTo> <${FOLDER_CLASS}> .`,
    ].join('\n'), 'text/turtle');

    const result = await restoreWithSessionCatalog(pod);

    expect(result).toMatchObject({ ok: true, restoredContainerUri: `${root}photos/` });
    expect(pod.body(sessionCatalog)).toContain(`${root}photos/`);
    expect(pod.has(named)).toBe(false);
    expect(pod.requests.some(({ url }) => url.startsWith(`${root}docs/`))).toBe(false);
  });

  it('refuses to replace the folder that holds the signed-in user\'s catalog, wherever the profile puts it', async () => {
    // The tombstone names the default catalog, so the folder of the real one looks like any other folder.
    const pod = await seed(`${root}settings/`);
    pod.write(sessionCatalog, 'THE CATALOG', 'text/turtle');
    const writesBefore = pod.writes().length;

    expect(await restoreWithSessionCatalog(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(await restoreWithSessionCatalog(pod, 'replace')).toEqual({ ok: false, reason: 'failed', detail: PROTECTED_DETAIL, targetProblem: 'protected' });

    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(sessionCatalog)).toBe('THE CATALOG');
  });
});
