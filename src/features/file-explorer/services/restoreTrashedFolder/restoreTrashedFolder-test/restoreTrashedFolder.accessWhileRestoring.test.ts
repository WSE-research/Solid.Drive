/**
 * A folder restore never lets anybody read what it restores under a rule
 * wider than the item's own: not at the end, not for a moment while it
 * runs, and not when it stops half-way because another client wrote at
 * the same place. Runs restoreTrashedFolder against an in-memory pod that
 * evaluates Web Access Control, with the real copy, delete, catalog, and
 * ACL code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod, type RecordedRequest } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog } from '@/infrastructure/solid/catalog';
import { writeAcl } from '@/infrastructure/wac/aclManager';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const bob = 'https://bob.example/profile/card#me';
const shared = `${root}shared/`;
const trashItem = `${root}trash/item-1/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const THEIRS = 'uploaded by another client of the owner';

/** Writes a file the way Solid.Drive stores one: a container with the binary and `index.ttl`. */
function writeFile(pod: FakePod, fileContainer: string, name: string, body: string): string {
  pod.write(`${fileContainer}${name}`, body);
  pod.write(`${fileContainer}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  return `${fileContainer}${name}`;
}

/** A pod with `shared/`, which admits Bob and is the default for what it holds, and an owner-only root. */
async function sharedPod(): Promise<FakePod> {
  const pod = new FakePod(root);
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.mkdir(shared);
  await writeAcl(`${shared}.acl`, shared, owner, [bob], pod.fetch);
  return pod;
}

async function moveToTrash(pod: FakePod, folder: string): Promise<void> {
  await appendFolderToCatalog({
    catalogUri, folderUri: folder, parentUri: shared, title: 'folder', modified: '2026-01-01T00:00:00.000Z',
    publisherWebId: owner, fetch: pod.fetch,
  });
  const deleted = await softDeleteFolder({
    containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
}

const restore = (pod: FakePod) =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch });

/** Records, before every request of the restore, each of `documents` that Bob can read then. */
function watchBob(pod: FakePod, documents: readonly string[]): string[] {
  const readable: string[] = [];
  const before = pod.intercept;
  pod.intercept = (request: RecordedRequest, nth: number) => {
    for (const document of documents) {
      if (pod.has(document) && pod.accessModes(bob, document).length > 0) readable.push(`${document} before ${request.method} ${request.url}`);
    }
    return before?.(request, nth);
  };
  return readable;
}

describe('restoreTrashedFolder and who can read the folder while it is restored', () => {
  const folder = `${shared}private/`;

  /** `shared/private/`, with a rule that admits only the owner, holding `a.txt` and `b.txt`, moved to the trash. */
  async function seedPrivateFolder(): Promise<{ pod: FakePod; a: string; b: string }> {
    const pod = await sharedPod();
    const a = writeFile(pod, `${folder}a.txt/`, 'a.txt', 'A');
    const b = writeFile(pod, `${folder}b.txt/`, 'b.txt', 'B');
    await writeAcl(`${folder}.acl`, folder, owner, [], pod.fetch);
    await moveToTrash(pod, folder);
    return { pod, a, b };
  }

  it('never lets the readers of the folder above read anything in a folder whose own rule admitted only the owner', async () => {
    const { pod, a, b } = await seedPrivateFolder();
    const readableByBob = watchBob(pod, [a, b, `${folder}a.txt/index.ttl`, `${folder}b.txt/index.ttl`]);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(readableByBob).toEqual([]);
    expect(pod.accessModes(bob, a)).toEqual([]);
    expect(pod.accessModes(owner, a)).toEqual(['Control', 'Read', 'Write']);
  });

  it('keeps what it could not take back private, and says so, when another client writes into the folder while it is restored', async () => {
    const { pod, a, b } = await seedPrivateFolder();
    // Just before the restore creates b.txt/, another client of the owner uploads b.txt there.
    let done = false;
    pod.intercept = (request) => {
      if (!done && request.method === 'PUT' && request.url === `${folder}b.txt/`) {
        done = true;
        pod.write(b, THEIRS);
      }
      return undefined;
    };

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied', restoredCopiesLeft: true });
    // The rollback stops at b.txt/, which is not the restore's, so its copy of a.txt stays: private to the owner.
    expect(pod.body(a)).toBe('A');
    expect(pod.has(`${folder}.acl`)).toBe(true);
    expect(pod.accessModes(bob, a)).toEqual([]);
    expect(pod.body(b)).toBe(THEIRS);
    expect(pod.body(`${trashItem}payload/a.txt/a.txt`)).toBe('A');
    expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
  });

  it('fails before it copies anything into the folder when the server announces no access rule for it', async () => {
    const { pod } = await seedPrivateFolder();
    const since = pod.requests.length;
    // Once the folder is created, the server sends no link to its access rule.
    let created = false;
    pod.intercept = (request) => {
      if (request.method === 'PUT' && request.url === folder) created = true;
      return created && request.method === 'HEAD' && request.url === folder ? new Response(null, { status: 200 }) : undefined;
    };

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    const writesInto = pod.requests.slice(since).filter(({ method, url }) => method === 'PUT' && url.startsWith(folder) && url !== folder);
    expect(writesInto).toEqual([]);
    expect(pod.has(folder)).toBe(false);
    expect(pod.body(`${trashItem}payload/a.txt/a.txt`)).toBe('A');
    expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
  });
});

describe('restoreTrashedFolder with a folder that had no rule of its own but held private items', () => {
  const folder = `${shared}project/`;

  it('keeps a private item private while it is restored, and leaves the folder under the rule above as before', async () => {
    const pod = await sharedPod();
    const secret = writeFile(pod, `${folder}secret.txt/`, 'secret.txt', 'SECRET');
    const open = writeFile(pod, `${folder}open.txt/`, 'open.txt', 'OPEN');
    await writeAcl(`${folder}secret.txt/.acl`, `${folder}secret.txt/`, owner, [], pod.fetch);
    await moveToTrash(pod, folder);
    const readableByBob = watchBob(pod, [secret, `${folder}secret.txt/index.ttl`]);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(readableByBob).toEqual([]);
    expect(pod.accessModes(bob, secret)).toEqual([]);
    // The folder had no rule of its own: as before, it and the rest of it are under the rule of shared/.
    expect(pod.has(`${folder}.acl`)).toBe(false);
    expect(pod.accessModes(bob, open)).toEqual(['Read']);
  });

  it('leaves the folder private to the owner, and names it, when the rule it kept the folder private with cannot be removed', async () => {
    const pod = await sharedPod();
    const open = writeFile(pod, `${folder}open.txt/`, 'open.txt', 'OPEN');
    writeFile(pod, `${folder}secret.txt/`, 'secret.txt', 'SECRET');
    await writeAcl(`${folder}secret.txt/.acl`, `${folder}secret.txt/`, owner, [], pod.fetch);
    await moveToTrash(pod, folder);
    pod.intercept = (request) =>
      request.method === 'DELETE' && request.url === `${folder}.acl` ? new Response(null, { status: 500, statusText: 'Server Error' }) : undefined;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: true, restoredContainerUri: folder, aclRestored: false, accessRulesNotRestored: [folder] });
    expect(pod.accessModes(bob, open)).toEqual([]);
    expect(pod.accessModes(owner, open)).toEqual(['Control', 'Read', 'Write']);
  });
});
