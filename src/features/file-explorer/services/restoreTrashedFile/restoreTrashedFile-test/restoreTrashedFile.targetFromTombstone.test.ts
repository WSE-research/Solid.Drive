/**
 * A tombstone and a trash catalog row are data on the Pod: any client
 * that can write to trash/ can leave an entry that names any URL. A
 * restore must not follow such an entry into a container the Pod needs,
 * out of the storage, or into someone's folder, and when it fails it must
 * remove only what it wrote. Runs restoreTrashedFile against an in-memory
 * pod with the real copy, delete, catalog, and ACL code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFile } from '../restoreTrashedFile-file/restoreTrashedFile';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { writeTombstone } from '@/infrastructure/solid/tombstone';
import { getAclSnapshotUri } from '@/infrastructure/solid/trashPaths';
import { writeAcl } from '@/infrastructure/wac/aclManager';
import type { RestoreResolution } from '../restoreTrashedFile-file/restoreTrashedFile';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const mallory = 'https://mallory.example/profile/card#me';
const trashItem = `${root}trash/item-x/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const WEBID_DOCUMENT = 'WEBID DOCUMENT';
const THESIS = 'THESIS';
const PAYLOAD = 'the trashed note';

const entryOf = (item: string): SharedEntry => ({
  metadataUri: `${item}index.ttl`, binaryUri: `${item}payload`, classUri: DOCUMENT, mediaType: 'text/plain',
  byteSize: PAYLOAD.length, title: 'note', description: '', modified: '2026-01-01T00:00:00.000Z',
});

interface CraftedEntry {
  originalContainerUri: string;
  originalBinaryName?: string;
  hasAclSnapshot?: boolean;
  item?: string;
  originalCatalogUri?: string;
}

/** A pod with a trash entry as any client with write access to trash/ can leave it. */
async function seed({
  originalContainerUri, originalBinaryName = 'note.txt', hasAclSnapshot = false, item = trashItem, originalCatalogUri = catalogUri,
}: CraftedEntry): Promise<FakePod> {
  const pod = new FakePod(root);
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.write(`${root}profile/card`, WEBID_DOCUMENT, 'text/turtle');
  pod.write(`${root}docs/thesis.pdf/thesis.pdf`, THESIS);
  pod.write(`${root}docs/thesis.pdf/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.mkdir(`${root}my-solid-app/`);
  pod.write(catalogUri, '', 'text/turtle');
  pod.write(`${item}payload`, PAYLOAD);
  pod.write(`${item}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await writeTombstone(`${item}tombstone.ttl`, {
    kind: 'file', originalContainerUri, originalParentUri: root, originalCatalogUri,
    originalInstanceUri: `${originalContainerUri}index.ttl`, originalBinaryName, originalClassUri: DOCUMENT,
    hasAclSnapshot, deletedAt: '2026-11-01T00:00:00.000Z', expiresAt: '2027-11-01T00:00:00.000Z',
  }, pod.fetch);
  return pod;
}

/** Makes every write to the main catalog fail, so that the restore fails after it wrote its files. */
const failCatalogWrites = (pod: FakePod) => {
  pod.intercept = (request) =>
    request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD'
      ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
      : undefined;
};

const restore = (pod: FakePod, resolution?: RestoreResolution, item = trashItem) =>
  restoreTrashedFile({ trashItemContainerUri: item, storageRootUri: root, catalogUri, entry: entryOf(item), ownerWebId: owner, fetch: pod.fetch, resolution });

/** Everything on the pod outside the trash, to show that a refused restore changed nothing. */
const outsideTrash = (pod: FakePod) => pod.descendants(root).filter((url) => !url.startsWith(`${root}trash/`));

describe('restoreTrashedFile with a tombstone that names a container the Pod needs', () => {
  it('reports the folder of the WebID document as occupied and writes nothing into it', async () => {
    const pod = await seed({ originalContainerUri: `${root}profile/` });
    failCatalogWrites(pod);
    const before = outsideTrash(pod);
    const writesBefore = pod.writes().length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied' });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(outsideTrash(pod)).toEqual(before);
    expect(pod.body(`${root}profile/card`)).toBe(WEBID_DOCUMENT);
  });

  it('refuses "replace" for the folder of the WebID document, without moving or deleting anything', async () => {
    const pod = await seed({ originalContainerUri: `${root}profile/` });
    const writesBefore = pod.writes().length;

    const result = await restore(pod, 'replace');

    expect(result).toEqual({
      ok: false, reason: 'failed',
      detail: 'The Recycle Bin entry names a folder that the Pod or the app needs, so nothing is restored into it.',
      targetProblem: 'protected',
    });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${root}profile/card`)).toBe(WEBID_DOCUMENT);
  });

  it('"keep both" restores next to the folder of the WebID document, and a failure there leaves that folder alone', async () => {
    const pod = await seed({ originalContainerUri: `${root}profile/` });
    failCatalogWrites(pod);
    const before = outsideTrash(pod);

    const result = await restore(pod, 'keepBoth');

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    // The copy went to profile%20(restored)/ and was rolled back; profile/ was never touched.
    expect(pod.requests.filter(({ method, url }) => method !== 'GET' && method !== 'HEAD' && url.startsWith(`${root}profile/`))).toEqual([]);
    expect(outsideTrash(pod)).toEqual(before);
    expect(pod.body(`${root}profile/card`)).toBe(WEBID_DOCUMENT);
  });

  it('refuses an empty container the app needs, so that no saved rule lands on it', async () => {
    const pod = await seed({ originalContainerUri: `${root}my-solid-app/`, hasAclSnapshot: true });
    // A rule that would pass the owner check and give a third agent control over the app container.
    pod.write(getAclSnapshotUri(trashItem), `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#o> a acl:Authorization; acl:agent <${owner}>, <${mallory}>; acl:accessTo <${root}my-solid-app/>; acl:default <${root}my-solid-app/>;
  acl:mode acl:Read, acl:Write, acl:Control.`, 'text/turtle');
    const writesBefore = pod.writes().length;

    const result = await restore(pod);

    expect(result).toEqual({
      ok: false, reason: 'failed',
      detail: 'The Recycle Bin entry names a folder that the Pod or the app needs, so nothing is restored into it.',
      targetProblem: 'protected',
    });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.has(`${root}my-solid-app/.acl`)).toBe(false);
    expect(pod.accessModes(mallory, `${root}my-solid-app/`)).toEqual([]);
  });

  it('never walks the Pod for the storage root: occupied without a choice, and "keep both" would leave the storage', async () => {
    const pod = await seed({ originalContainerUri: root });
    failCatalogWrites(pod);
    const before = outsideTrash(pod);
    const writesBefore = pod.writes().length;

    expect(await restore(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(await restore(pod, 'replace')).toMatchObject({ ok: false, reason: 'failed' });
    expect(await restore(pod, 'keepBoth')).toEqual({
      ok: false, reason: 'failed',
      detail: 'The Recycle Bin entry names a location outside this Pod storage, so nothing is restored there.',
    });

    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(outsideTrash(pod)).toEqual(before);
    expect(pod.urlsWithBody(THESIS)).toEqual([`${root}docs/thesis.pdf/thesis.pdf`]);
    expect(pod.body(`${root}profile/card`)).toBe(WEBID_DOCUMENT);
  });
});

const INBOX_RULE = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${owner}>; acl:accessTo <${root}inbox/>; acl:default <${root}inbox/>;
  acl:mode acl:Read, acl:Write, acl:Control.
<#anyone> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:accessTo <${root}inbox/>; acl:mode acl:Append.`;

/** A Pod whose inbox lets anyone append, as access requests need, and holds `messages`. */
async function seedWithInbox(originalContainerUri: string, messages: string[] = []): Promise<FakePod> {
  const pod = await seed({ originalContainerUri, hasAclSnapshot: true });
  pod.mkdir(`${root}inbox/`);
  pod.write(`${root}inbox/.acl`, INBOX_RULE, 'text/turtle');
  for (const message of messages) pod.write(`${root}inbox/${message}`, '<> a <https://www.w3.org/ns/activitystreams#Offer> .', 'text/turtle');
  return pod;
}

describe("restoring a file whose Recycle Bin entry names one of the Pod's own folders", () => {
  it('refuses to restore into an empty inbox, writes nothing, and keeps the rule that lets anyone send to it', async () => {
    const pod = await seedWithInbox(`${root}inbox/`);
    const writesBefore = pod.writes().length;

    const result = await restore(pod);

    expect(result).toEqual({
      ok: false, reason: 'failed',
      detail: 'The Recycle Bin entry names a folder that the Pod or the app needs, so nothing is restored into it.',
      targetProblem: 'protected',
    });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${root}inbox/.acl`)).toBe(INBOX_RULE);
    expect(pod.accessModes(mallory, `${root}inbox/`)).toEqual(['Append']);
  });

  it('refuses an empty inbox whose name is written in another letter case, and writes nothing', async () => {
    const pod = await seedWithInbox(`${root}Inbox/`);
    const writesBefore = pod.writes().length;

    expect(await restore(pod)).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${root}inbox/.acl`)).toBe(INBOX_RULE);
  });

  it('with keep both, restores the file next to an inbox that holds messages and leaves the inbox and its rule unchanged', async () => {
    const pod = await seedWithInbox(`${root}inbox/`, ['request-1.ttl']);

    const result = await restore(pod, 'keepBoth');

    expect(result).toMatchObject({ ok: true });
    expect(pod.body(`${root}inbox%20(restored)/note.txt`)).toBe(PAYLOAD);
    expect(pod.descendants(`${root}inbox/`).sort()).toEqual([`${root}inbox/.acl`, `${root}inbox/request-1.ttl`]);
    expect(pod.body(`${root}inbox/.acl`)).toBe(INBOX_RULE);
  });
});

describe('restoreTrashedFile with a tombstone that leads out of the storage or the entry', () => {
  it.each([
    ['another server', 'https://mallory.example/drop/', 'outside this Pod storage'],
    ['another Pod on the same server', 'https://pod.example.evil.example/x/', 'outside this Pod storage'],
    ['another trash entry', `${root}trash/item-y/`, 'inside the Recycle Bin'],
    ['another trash entry in another letter case', `${root}Trash/item-y/`, 'inside the Recycle Bin'],
  ])('refuses %s as the original location before any request goes there', async (_label, originalContainerUri, detail) => {
    const pod = await seed({ originalContainerUri });
    const requestsBefore = pod.requests.length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining(detail) });
    // Only the tombstone was read.
    expect(pod.requests.slice(requestsBefore).map(({ method, url }) => `${method} ${url}`)).toEqual([`GET ${trashItem}tombstone.ttl`]);
  });

  it.each([
    ['outside the storage', 'https://mallory.example/drop/', 'outsideStorage'],
    ['inside the Recycle Bin', `${root}trash/item-y/`, 'insideTrash'],
  ])('names why it refused an original location %s, so the Recycle Bin can tell the user', async (_label, originalContainerUri, targetProblem) => {
    const pod = await seed({ originalContainerUri });

    expect(await restore(pod)).toMatchObject({ ok: false, reason: 'failed', targetProblem });
  });

  it.each([
    ['dot segments', '../../profile/card'],
    ['encoded dot segments', '%2e%2e/%2e%2e/profile/card'],
    ['a path', 'sub/note.txt'],
  ])('refuses a binary name with %s, which would write outside the file\'s own container', async (_label, originalBinaryName) => {
    const pod = await seed({ originalContainerUri: `${root}docs/note.txt/`, originalBinaryName });
    const requestsBefore = pod.requests.length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining('does not lie directly in its folder') });
    expect(pod.requests.slice(requestsBefore).map(({ method, url }) => `${method} ${url}`)).toEqual([`GET ${trashItem}tombstone.ttl`]);
    expect(pod.body(`${root}profile/card`)).toBe(WEBID_DOCUMENT);
  });

  it.each([
    ['a user\'s file container', `${root}docs/thesis.pdf/`],
    ['the Recycle Bin itself', `${root}trash/`],
    ['a container inside an entry', `${root}trash/item-x/payload/`],
  ])('refuses %s as the entry to restore from, and removes nothing', async (_label, item) => {
    const pod = await seed({ originalContainerUri: `${root}docs/note.txt/` });
    const requestsBefore = pod.requests.length;

    const result = await restore(pod, undefined, item);

    expect(result).toEqual({ ok: false, reason: 'failed', detail: 'This is not an entry of the Recycle Bin, so it was left alone.' });
    expect(pod.requests.slice(requestsBefore)).toEqual([]);
  });
});

describe('restoreTrashedFile into a location that already holds something', () => {
  it('reports a folder that holds other files as occupied, instead of restoring into it', async () => {
    const pod = await seed({ originalContainerUri: `${root}docs/` });
    failCatalogWrites(pod);
    const before = outsideTrash(pod);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied' });
    expect(outsideTrash(pod)).toEqual(before);
    expect(pod.urlsWithBody(THESIS)).toEqual([`${root}docs/thesis.pdf/thesis.pdf`]);
  });

  it('removes only what it wrote when it fails: an empty container that existed before stays', async () => {
    const pod = await seed({ originalContainerUri: `${root}docs/note.txt/` });
    pod.mkdir(`${root}docs/note.txt/`); // left behind empty by an earlier delete
    failCatalogWrites(pod);
    const before = outsideTrash(pod);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(outsideTrash(pod)).toEqual(before);
    expect(pod.has(`${root}docs/note.txt/`)).toBe(true);
    // The trash entry is intact, so the restore can be tried again.
    expect(pod.body(`${trashItem}payload`)).toBe(PAYLOAD);
    pod.intercept = () => undefined;
    expect(await restore(pod)).toMatchObject({ ok: true, restoredContainerUri: `${root}docs/note.txt/` });
    expect(pod.body(`${root}docs/note.txt/note.txt`)).toBe(PAYLOAD);
  });

  it('puts back the access rule of an empty container that existed before, when it fails after writing the saved rule over it', async () => {
    const container = `${root}docs/note.txt/`;
    const bob = 'https://bob.example/profile/card#me';
    const pod = await seed({ originalContainerUri: container, hasAclSnapshot: true });
    pod.mkdir(container); // left behind empty, with a rule of its own that admits Bob
    await writeAcl(`${container}.acl`, container, owner, [bob], pod.fetch);
    const ownRule = pod.body(`${container}.acl`);
    await writeAcl(getAclSnapshotUri(trashItem), container, owner, [mallory], pod.fetch);
    failCatalogWrites(pod);
    const writesBefore = pod.writes().length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    // The saved rule was written over the container's own, and the rollback put that one back.
    expect(pod.writes().slice(writesBefore).filter((write) => write.endsWith(` ${container}.acl`))).toEqual([
      `PUT ${container}.acl`, `PUT ${container}.acl`,
    ]);
    expect(pod.body(`${container}.acl`)).toBe(ownRule);
    expect(pod.accessModes(bob, container)).toEqual(['Read']);
    expect(pod.accessModes(mallory, container)).toEqual([]);
  });

  it('removes the saved rule it wrote onto an empty container that existed before without a rule of its own, when it fails', async () => {
    const container = `${root}docs/note.txt/`;
    const pod = await seed({ originalContainerUri: container, hasAclSnapshot: true });
    pod.mkdir(container);
    await writeAcl(getAclSnapshotUri(trashItem), container, owner, [mallory], pod.fetch);
    failCatalogWrites(pod);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.has(`${container}.acl`)).toBe(false);
    expect(pod.has(container)).toBe(true);
  });

  it('writes no saved rule over the rule of an empty container that existed before while that rule cannot be read', async () => {
    const container = `${root}docs/note.txt/`;
    const bob = 'https://bob.example/profile/card#me';
    const pod = await seed({ originalContainerUri: container, hasAclSnapshot: true });
    pod.mkdir(container);
    await writeAcl(`${container}.acl`, container, owner, [bob], pod.fetch);
    const ownRule = pod.body(`${container}.acl`);
    await writeAcl(getAclSnapshotUri(trashItem), container, owner, [mallory], pod.fetch);
    pod.intercept = (request) =>
      request.method === 'GET' && request.url === `${container}.acl` ? new Response(null, { status: 503 }) : undefined;
    const writesBefore = pod.writes().length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining('503') });
    expect(pod.writes().slice(writesBefore).filter((write) => write.endsWith(` ${container}.acl`))).toEqual([]);
    expect(pod.body(`${container}.acl`)).toBe(ownRule);
    expect(pod.descendants(container)).toEqual([`${container}.acl`]);
    expect(pod.body(`${trashItem}payload`)).toBe(PAYLOAD);
  });

  it('removes the container it created, and the access rule it wrote, when it fails', async () => {
    const pod = await seed({ originalContainerUri: `${root}docs/note.txt/`, hasAclSnapshot: true });
    await writeAcl(getAclSnapshotUri(trashItem), `${root}docs/note.txt/`, owner, [mallory], pod.fetch);
    failCatalogWrites(pod);
    const before = outsideTrash(pod);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.requests.some(({ method, url }) => method === 'PUT' && url === `${root}docs/note.txt/.acl`)).toBe(true);
    expect(outsideTrash(pod)).toEqual(before);
    expect(pod.has(`${root}docs/note.txt/`)).toBe(false);
  });

  it('leaves in place what someone else put into the container while the restore was failing', async () => {
    const pod = await seed({ originalContainerUri: `${root}docs/note.txt/` });
    const stranger = `${root}docs/note.txt/from-another-client.txt`;
    pod.intercept = (request) => {
      if (request.url !== catalogUri || request.method === 'GET' || request.method === 'HEAD') return undefined;
      pod.write(stranger, 'written by another client');
      return new Response(null, { status: 503, statusText: 'Service Unavailable' });
    };

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.descendants(`${root}docs/note.txt/`)).toEqual([stranger]);
    expect(pod.body(stranger)).toBe('written by another client');
  });
});

describe('restoreTrashedFile with a tombstone that names another catalog', () => {
  const sessionCatalog = `${root}settings/drive-catalog.ttl`;
  const restoreWithSessionCatalog = (pod: FakePod, resolution?: RestoreResolution) =>
    restoreTrashedFile({
      trashItemContainerUri: trashItem, storageRootUri: root, catalogUri: sessionCatalog, entry: entryOf(trashItem), ownerWebId: owner,
      fetch: pod.fetch, resolution,
    });

  it('puts the restored row into the signed-in user\'s catalog, and does not write to the one the tombstone names', async () => {
    const named = `${root}docs/other-catalog.ttl`;
    const pod = await seed({ originalContainerUri: `${root}notes/note.txt/`, originalCatalogUri: named });
    pod.write(sessionCatalog, '', 'text/turtle');

    const result = await restoreWithSessionCatalog(pod);

    expect(result).toMatchObject({ ok: true });
    expect(pod.body(sessionCatalog)).toContain(`${root}notes/note.txt/index.ttl`);
    expect(pod.body(catalogUri)).toBe('');
    expect(pod.has(named)).toBe(false);
    expect(pod.requests.some(({ url }) => url === named)).toBe(false);
  });

  it('refuses to replace the folder that holds the signed-in user\'s catalog, wherever the profile puts it', async () => {
    // The tombstone names the default catalog, so the folder of the real one looks like any other folder.
    const pod = await seed({ originalContainerUri: `${root}settings/` });
    pod.write(sessionCatalog, 'THE CATALOG', 'text/turtle');
    const writesBefore = pod.writes().length;

    expect(await restoreWithSessionCatalog(pod)).toMatchObject({ ok: false, reason: 'occupied' });
    expect(await restoreWithSessionCatalog(pod, 'replace')).toEqual({
      ok: false, reason: 'failed',
      detail: 'The Recycle Bin entry names a folder that the Pod or the app needs, so nothing is restored into it.',
      targetProblem: 'protected',
    });

    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(sessionCatalog)).toBe('THE CATALOG');
  });
});
