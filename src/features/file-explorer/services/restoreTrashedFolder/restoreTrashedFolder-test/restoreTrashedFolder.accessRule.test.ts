/**
 * A restored access rule must fit the place it is written to. Runs
 * softDeleteFolder and restoreTrashedFolder against an in-memory pod with
 * the real ACL, copy, delete, and catalog code, and evaluates the
 * resulting access-control documents the way Web Access Control does.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog } from '@/infrastructure/solid/catalog';
import { writeAcl } from '@/infrastructure/wac/aclManager';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const bob = 'https://bob.example/profile/card#me';
const folder = `${root}docs/`;
const file = `${folder}report.txt/report.txt`;
const trashItem = `${root}trash/item-1/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const SHARED = 'shared report';
const FULL = ['Control', 'Read', 'Write'];

/** A pod whose folder `docs/`, shared with Bob through the Share dialog's ACL, has been moved to the trash. */
async function seedTrashedSharedFolder(): Promise<FakePod> {
  const pod = new FakePod(root);
  // The storage root's rule: the owner has full access to everything that has no rule of its own.
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.write(file, SHARED);
  pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendFolderToCatalog({
    catalogUri, folderUri: folder, parentUri: root, title: 'docs', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner,
    fetch: pod.fetch,
  });
  await writeAcl(`${folder}.acl`, folder, owner, [bob], pod.fetch);
  expect(pod.accessModes(bob, file)).toEqual(['Read']);

  const deleted = await softDeleteFolder({
    containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

const restore = (pod: FakePod, resolution?: 'replace' | 'keepBoth', ownerWebId: string | undefined = owner) =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, resolution });

describe('restoreTrashedFolder and the saved access rule', () => {
  it('keep both: the owner can read, change, and delete the restored folder and its files, and the contact can still read them', async () => {
    const pod = await seedTrashedSharedFolder();
    pod.mkdir(folder); // a new folder of the same name now occupies the place

    const restored = await restore(pod, 'keepBoth');

    const target = `${root}docs%20(restored)/`;
    expect(restored).toEqual({ ok: true, restoredContainerUri: target, aclRestored: true });
    // The trash copy is gone, so the restored copy is the only one.
    expect(pod.urlsWithBody(SHARED)).toEqual([`${target}report.txt/report.txt`]);
    expect(pod.accessModes(owner, target)).toEqual(FULL);
    expect(pod.accessModes(owner, `${target}report.txt/report.txt`)).toEqual(FULL);
    expect(pod.accessModes(bob, target)).toEqual(['Read']);
    expect(pod.accessModes(bob, `${target}report.txt/report.txt`)).toEqual(['Read']);
    // The newer folder at the original location got no rule from the restore.
    expect(pod.has(`${folder}.acl`)).toBe(false);
  });

  it('restores the saved rule unchanged to the original location', async () => {
    const pod = await seedTrashedSharedFolder();
    const saved = pod.body(`${trashItem}acl-snapshot.ttl`);

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(pod.body(`${folder}.acl`)).toBe(saved);
    expect(pod.accessModes(bob, file)).toEqual(['Read']);
  });

  it('does not write a saved rule in which the owner has no control, and restores the folder with a rule that admits only the owner', async () => {
    const pod = await seedTrashedSharedFolder();
    pod.write(
      `${trashItem}acl-snapshot.ttl`,
      `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#friend> a acl:Authorization ; acl:agent <${bob}> ; acl:accessTo <${folder}> ; acl:default <${folder}> ; acl:mode acl:Read .`,
      'text/turtle',
    );

    const restored = await restore(pod);

    // aclRestored: false and the folder named in accessRulesNotRestored are what make the Recycle bin say that sharing was not restored.
    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: false, accessRulesNotRestored: [folder] });
    expect(pod.body(`${folder}.acl`)).not.toContain(bob);
    expect(pod.urlsWithBody(SHARED)).toEqual([file]);
    expect(pod.accessModes(owner, file)).toEqual(FULL);
    expect(pod.accessModes(bob, file)).toEqual([]);
  });

  it('restores nothing, and keeps the trash entry with its saved rule, when no signed-in user is known to keep control', async () => {
    const pod = await seedTrashedSharedFolder();
    const entryBefore = pod.descendants(trashItem);

    const restored = await restore(pod, undefined, '');

    expect(restored).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.has(folder)).toBe(false);
    expect(pod.descendants(trashItem)).toEqual(entryBefore);
  });

  it('restores nothing, and keeps the trash entry with its saved rule, when the saved rule cannot be read', async () => {
    const pod = await seedTrashedSharedFolder();
    const entryBefore = pod.descendants(trashItem);
    pod.intercept = (request, nth) =>
      request.method === 'GET' && request.url === `${trashItem}acl-snapshot.ttl` && nth === 1
        ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
        : undefined;

    const restored = await restore(pod);

    expect(restored).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining('503') });
    expect(pod.has(folder)).toBe(false);
    expect(pod.descendants(trashItem)).toEqual(entryBefore);

    // Once the rule can be read again, the folder comes back with it.
    expect(await restore(pod)).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(pod.accessModes(bob, file)).toEqual(['Read']);
  });
});
