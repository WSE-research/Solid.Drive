/**
 * A restored access rule must fit the place it is written to. Runs
 * softDeleteFile and restoreTrashedFile against an in-memory pod with the
 * real ACL, copy, delete, and catalog code, and evaluates the resulting
 * access-control documents the way Web Access Control does.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFile } from '../restoreTrashedFile-file/restoreTrashedFile';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { writeAcl } from '@/infrastructure/wac/aclManager';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const bob = 'https://bob.example/profile/card#me';
const container = `${root}docs/report.txt/`;
const binary = `${container}report.txt`;
const index = `${container}index.ttl`;
const trashItem = `${root}trash/item-1/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const SHARED = 'shared report';
const FULL = ['Control', 'Read', 'Write'];

const entry: SharedEntry = {
  metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: SHARED.length,
  title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: `${root}docs/`,
};

/** A pod whose file `docs/report.txt`, shared with Bob through the Share dialog's ACL, has been moved to the trash. */
async function seedTrashedSharedFile(): Promise<FakePod> {
  const pod = new FakePod(root);
  // The storage root's rule: the owner has full access to everything that has no rule of its own.
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.write(binary, SHARED);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: `${root}docs/`, mediaType: 'text/plain',
    byteSize: SHARED.length, title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner,
    fetch: pod.fetch,
  });
  await writeAcl(`${container}.acl`, container, owner, [bob], pod.fetch);
  expect(pod.accessModes(bob, binary)).toEqual(['Read']);

  const deleted = await softDeleteFile({
    containerUri: container, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

function restore(pod: FakePod, resolution?: 'replace' | 'keepBoth') {
  const row = parseCatalog(pod.body(trashCatalogUri)!, trashCatalogUri)[0];
  return restoreTrashedFile({
    trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, resolution,
    entry: {
      metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType, byteSize: row.byteSize,
      title: row.title, description: row.description, modified: row.modified,
    },
  });
}

describe('restoreTrashedFile and the saved access rule', () => {
  it('keep both: the owner can read, change, and delete the restored copy, and the contact can still read it', async () => {
    const pod = await seedTrashedSharedFile();
    // A new file of the same name is uploaded to the same place.
    pod.write(binary, 'a newer report');
    pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');

    const restored = await restore(pod, 'keepBoth');

    expect(restored).toEqual({ ok: true, restoredContainerUri: `${root}docs/report.txt%20(restored)/`, aclRestored: true });
    const target = `${root}docs/report.txt%20(restored)/`;
    // The trash copy is gone, so the restored copy is the only one.
    expect(pod.urlsWithBody(SHARED)).toEqual([`${target}report.txt`]);
    expect(pod.accessModes(owner, target)).toEqual(FULL);
    expect(pod.accessModes(owner, `${target}report.txt`)).toEqual(FULL);
    expect(pod.accessModes(owner, `${target}index.ttl`)).toEqual(FULL);
    expect(pod.accessModes(bob, target)).toEqual(['Read']);
    expect(pod.accessModes(bob, `${target}report.txt`)).toEqual(['Read']);
    // The newer file at the original location got no rule from the restore.
    expect(pod.has(`${container}.acl`)).toBe(false);
    expect(pod.accessModes(bob, binary)).toEqual([]);
  });

  it('restores the saved rule unchanged to the original location', async () => {
    const pod = await seedTrashedSharedFile();
    const saved = pod.body(`${trashItem}acl-snapshot.ttl`);

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: container, aclRestored: true });
    expect(pod.body(`${container}.acl`)).toBe(saved);
    expect(pod.accessModes(owner, binary)).toEqual(FULL);
    expect(pod.accessModes(bob, binary)).toEqual(['Read']);
  });

  it.each([
    [
      'names the file, not its container, as another client writes it for a plain file',
      `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <${root}docs/report.txt> ; acl:mode acl:Read, acl:Write, acl:Control .
<#friend> a acl:Authorization ; acl:agent <${bob}> ; acl:accessTo <${root}docs/report.txt> ; acl:mode acl:Read .`,
    ],
    [
      'gives the owner no control over the container',
      `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#friend> a acl:Authorization ; acl:agent <${bob}> ; acl:accessTo <${container}> ; acl:default <${container}> ; acl:mode acl:Read, acl:Write, acl:Control .`,
    ],
  ])('does not write a saved rule that %s, and restores the file with a rule that admits only the owner', async (_label, snapshot) => {
    const pod = await seedTrashedSharedFile();
    pod.write(`${trashItem}acl-snapshot.ttl`, snapshot, 'text/turtle');

    const restored = await restore(pod);

    // aclRestored: false is what makes the Recycle bin say that sharing was not restored.
    expect(restored).toEqual({ ok: true, restoredContainerUri: container, aclRestored: false });
    // A rule of its own, so that the file never falls under its folder's rule, which can admit more people.
    expect(pod.body(`${container}.acl`)).not.toContain(bob);
    expect(pod.urlsWithBody(SHARED)).toEqual([binary]);
    expect(pod.accessModes(owner, container)).toEqual(FULL);
    expect(pod.accessModes(owner, binary)).toEqual(FULL);
    expect(pod.accessModes(bob, binary)).toEqual([]);
  });

  it('keep both: does not write a saved rule that names something else than the original container, and admits only the owner to the copy', async () => {
    const pod = await seedTrashedSharedFile();
    pod.write(
      `${trashItem}acl-snapshot.ttl`,
      `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <${root}docs/report.txt> ; acl:mode acl:Read, acl:Write, acl:Control .`,
      'text/turtle',
    );
    pod.write(binary, 'a newer report');
    pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');

    const restored = await restore(pod, 'keepBoth');

    const target = `${root}docs/report.txt%20(restored)/`;
    expect(restored).toEqual({ ok: true, restoredContainerUri: target, aclRestored: false });
    expect(pod.has(`${target}.acl`)).toBe(true);
    expect(pod.accessModes(owner, `${target}report.txt`)).toEqual(FULL);
    expect(pod.accessModes(bob, `${target}report.txt`)).toEqual([]);
  });
});
