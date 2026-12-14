/**
 * Restoring a folder from the Recycle Bin gives every item inside it the
 * access rule it had, and says which items did not get it back. Runs
 * softDeleteFolder and restoreTrashedFolder against an in-memory pod with
 * the real copy, delete, catalog, and access-control code, and evaluates
 * the resulting access-control documents the way Web Access Control does.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog } from '@/infrastructure/solid/catalog';
import { writeAcl, writeResourceAcl } from '@/infrastructure/wac/aclManager';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const bob = 'https://bob.example/profile/card#me';
const carol = 'https://carol.example/profile/card#me';
const folder = `${root}project/`;
const salaryContainer = `${folder}salary.pdf/`;
const salary = `${salaryContainer}salary.pdf`;
const privateFolder = `${folder}private/`;
const notes = `${privateFolder}notes.txt/notes.txt`;
const plan = `${folder}plan.txt/plan.txt`;
const trashItem = `${root}trash/item-1/`;
const saved = `${trashItem}acl-snapshots/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const FULL = ['Control', 'Read', 'Write'];

/**
 * `project/` is shared with Bob. Inside it, `salary.pdf` is shared with
 * Carol only, `private/` admits only the owner, the binary of
 * `private/notes.txt` has a rule of its own that another app wrote, and
 * `plan.txt` has none. The folder has then been moved to the trash.
 */
async function seedTrashedSharedProject(): Promise<FakePod> {
  const pod = new FakePod(root);
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  for (const [binary, body] of [[salary, 'confidential'], [notes, 'private notes'], [plan, 'plan']]) {
    pod.write(binary, body);
    pod.write(binary.replace(/[^/]+$/, 'index.ttl'), `<> a <${DOCUMENT}> .`, 'text/turtle');
  }
  await appendFolderToCatalog({
    catalogUri, folderUri: folder, parentUri: root, title: 'project', modified: '2026-01-01T00:00:00.000Z',
    publisherWebId: owner, fetch: pod.fetch,
  });
  await writeAcl(`${folder}.acl`, folder, owner, [bob], pod.fetch);
  await writeAcl(`${salaryContainer}.acl`, salaryContainer, owner, [carol], pod.fetch);
  await writeAcl(`${privateFolder}.acl`, privateFolder, owner, [], pod.fetch);
  await writeResourceAcl(`${notes}.acl`, notes, owner, [carol], pod.fetch);

  const deleted = await softDeleteFolder({
    containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

const restore = (pod: FakePod, resolution?: 'replace' | 'keepBoth') =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, resolution });

/** Who may read what inside the folder at `base`. */
const readers = (pod: FakePod, base: string) => ({
  salary: { bob: pod.accessModes(bob, `${base}salary.pdf/salary.pdf`), carol: pod.accessModes(carol, `${base}salary.pdf/salary.pdf`) },
  privateFolder: { bob: pod.accessModes(bob, `${base}private/`), carol: pod.accessModes(carol, `${base}private/`) },
  notes: { bob: pod.accessModes(bob, `${base}private/notes.txt/notes.txt`), carol: pod.accessModes(carol, `${base}private/notes.txt/notes.txt`) },
  plan: { bob: pod.accessModes(bob, `${base}plan.txt/plan.txt`), carol: pod.accessModes(carol, `${base}plan.txt/plan.txt`) },
});

const AS_BEFORE = {
  salary: { bob: [], carol: ['Read'] },
  privateFolder: { bob: [], carol: [] },
  notes: { bob: [], carol: ['Read'] },
  plan: { bob: ['Read'], carol: [] },
};

describe('restoreTrashedFolder and the access rules inside the folder', () => {
  it('gives every file, subfolder, and document inside the folder its own rule back', async () => {
    const pod = await seedTrashedSharedProject();

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(readers(pod, folder)).toEqual(AS_BEFORE);
    expect(pod.accessModes(owner, salary)).toEqual(FULL);
    expect(pod.accessModes(owner, notes)).toEqual(FULL);
    // The trash entry, saved rules included, is gone.
    expect(pod.has(trashItem)).toBe(false);
  });

  it('keep both: the rules inside the folder name the new location, and the folder at the original location keeps its own', async () => {
    const pod = await seedTrashedSharedProject();
    pod.mkdir(folder); // a new folder of the same name now occupies the place

    const restored = await restore(pod, 'keepBoth');

    const target = `${root}project%20(restored)/`;
    expect(restored).toEqual({ ok: true, restoredContainerUri: target, aclRestored: true });
    expect(readers(pod, target)).toEqual(AS_BEFORE);
    expect(pod.accessModes(owner, `${target}salary.pdf/salary.pdf`)).toEqual(FULL);
    expect(pod.descendants(folder)).toEqual([]);
  });

  it('restores nothing, and keeps the trash entry with every saved rule, when a rule cannot be written back', async () => {
    const pod = await seedTrashedSharedProject();
    const entryBefore = pod.descendants(trashItem);
    pod.intercept = (request) =>
      request.method === 'PUT' && request.url === `${salaryContainer}.acl`
        ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
        : undefined;

    const restored = await restore(pod);

    // Restored without its rule, salary.pdf would fall under the folder's rule, which admits Bob.
    expect(restored).toMatchObject({ ok: false, reason: 'failed', detail: expect.stringContaining('503') });
    expect(pod.has(folder)).toBe(false);
    expect(pod.descendants(trashItem)).toEqual(entryBefore);
    expect(pod.urlsWithBody('confidential')).toEqual([`${trashItem}payload/salary.pdf/salary.pdf`]);
  });

  it('names an item whose saved rule would leave the owner without control, writes no such rule, and admits only the owner to it', async () => {
    const pod = await seedTrashedSharedProject();
    pod.write(
      `${saved}private/acl-snapshot.ttl`,
      `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#carol> a acl:Authorization ; acl:agent <${carol}> ; acl:accessTo <${privateFolder}> ; acl:default <${privateFolder}> ; acl:mode acl:Read .`,
      'text/turtle',
    );

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: false, accessRulesNotRestored: [privateFolder] });
    expect(pod.body(`${privateFolder}.acl`)).not.toContain(carol);
    expect(pod.accessModes(owner, privateFolder)).toEqual(FULL);
    expect(readers(pod, folder).privateFolder).toEqual({ bob: [], carol: [] });
    // Under the folder's rule instead, Bob could read it.
    expect(pod.accessModes(bob, folder)).toEqual(['Read']);
  });

  it('names the folder and the items inside it, and admits only the owner to each, when none of the rules can be written as saved', async () => {
    const pod = await seedTrashedSharedProject();
    const othersOnly = (resource: string) => `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#bob> a acl:Authorization ; acl:agent <${bob}> ; acl:accessTo <${resource}> ; acl:default <${resource}> ; acl:mode acl:Read .`;
    pod.write(`${trashItem}acl-snapshot.ttl`, othersOnly(folder), 'text/turtle');
    pod.write(`${saved}salary.pdf/acl-snapshot.ttl`, othersOnly(salaryContainer), 'text/turtle');
    pod.write(`${saved}private/acl-snapshot.ttl`, othersOnly(privateFolder), 'text/turtle');
    pod.write(`${saved}private/notes.txt/notes.txt.acl-snapshot.ttl`, othersOnly(notes), 'text/turtle');

    const restored = await restore(pod);

    expect(restored).toMatchObject({ ok: true, aclRestored: false });
    expect(restored.ok && [...(restored.accessRulesNotRestored ?? [])].sort()).toEqual([folder, notes, privateFolder, salaryContainer].sort());
    const nobody = { bob: [], carol: [] };
    expect(readers(pod, folder)).toEqual({ salary: nobody, privateFolder: nobody, notes: nobody, plan: nobody });
    expect(pod.accessModes(owner, salary)).toEqual(FULL);
    expect(pod.accessModes(owner, notes)).toEqual(FULL);
  });

  it('restores nothing and keeps the trash entry when it cannot tell which rules the entry keeps', async () => {
    const pod = await seedTrashedSharedProject();
    const entryBefore = pod.descendants(trashItem);
    pod.intercept = (request) =>
      request.method === 'GET' && request.url === saved ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: false, reason: 'failed', detail: `Failed to list ${saved}: 503 Service Unavailable` });
    expect(pod.has(folder)).toBe(false);
    expect(pod.descendants(trashItem)).toEqual(entryBefore);
  });

  it('restores nothing and keeps the trash entry when the saved rules are listed outside their container', async () => {
    const pod = await seedTrashedSharedProject();
    pod.intercept = (request) =>
      request.method === 'GET' && request.url === saved
        ? new Response(`<${saved}> <http://www.w3.org/ns/ldp#contains> <${root}profile/> .`, { status: 200, headers: { 'Content-Type': 'text/turtle' } })
        : undefined;

    const restored = await restore(pod);

    expect(restored).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.has(folder)).toBe(false);
    expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
  });

  it('ignores a document among the saved rules that is not one, and a path that would lead out of the folder', async () => {
    const pod = await seedTrashedSharedProject();
    const rootRule = pod.body(`${root}.acl`);
    pod.write(`${saved}notes.txt`, 'not a rule');
    // As a path in the folder, "%2e%2e" is "..": project/.. is the storage root.
    pod.write(`${saved}%2e%2e.acl-snapshot.ttl`, pod.body(`${saved}salary.pdf/acl-snapshot.ttl`)!, 'text/turtle');

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(pod.body(`${root}.acl`)).toBe(rootRule);
    expect(readers(pod, folder)).toEqual(AS_BEFORE);
  });

  it('does not walk into a listed container whose path leads out of the saved rules', async () => {
    const pod = await seedTrashedSharedProject();
    const listing = await (await pod.fetch(saved, { headers: { Accept: 'text/turtle' } })).text();
    let listed = false;
    pod.intercept = (request) => {
      if (listed || request.method !== 'GET' || request.url !== saved) return undefined;
      listed = true;
      const outside = `<${saved}> <http://www.w3.org/ns/ldp#contains> <${saved}%2e%2e/> .`;
      return new Response(`${listing}\n${outside}\n`, { status: 200, headers: { 'Content-Type': 'text/turtle' } });
    };

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(pod.requests.some(({ url }) => url.startsWith(`${saved}%2e%2e/`))).toBe(false);
    expect(readers(pod, folder)).toEqual(AS_BEFORE);
  });

  it('restores an entry written before rules inside the folder were kept, with the folder\'s own rule only', async () => {
    const pod = await seedTrashedSharedProject();
    for (const url of pod.descendants(saved).reverse()) {
      await pod.fetch(url, { method: 'DELETE' });
    }
    await pod.fetch(saved, { method: 'DELETE' });

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: true });
    expect(pod.accessModes(bob, salary)).toEqual(['Read']);
  });
});
