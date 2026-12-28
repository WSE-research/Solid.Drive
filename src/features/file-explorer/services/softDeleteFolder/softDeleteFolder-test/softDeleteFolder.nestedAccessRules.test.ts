/**
 * Moving a folder to the Recycle Bin keeps the access rules of everything
 * inside it, not only the folder's own. Runs softDeleteFolder against an
 * in-memory pod with the real copy, delete, catalog, and access-control
 * code, and evaluates the access-control documents the way Web Access
 * Control does.
 */
import { describe, it, expect, vi } from 'vitest';
import { Parser } from 'n3';
import { softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { restoreTrashedFolder } from '@/features/file-explorer/services/restoreTrashedFolder';
import type { FetchFn } from '@/types/solid';
import { appendFolderToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { writeAcl, writeResourceAcl } from '@/infrastructure/wac/aclManager';
import { FakePod } from './fakePod';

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
const trashItem = `${root}trash/item-1/`;
const saved = `${trashItem}acl-snapshots/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';

/**
 * `project/` is shared with Bob. Inside it, `salary.pdf` is shared with
 * Carol only, the binary of `private/notes.txt` has a rule of its own that
 * another app wrote, and `private/` admits only the owner.
 */
async function seedSharedProject(): Promise<FakePod> {
  const pod = new FakePod(root);
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.write(salary, 'confidential');
  pod.write(`${salaryContainer}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(notes, 'private notes');
  pod.write(`${privateFolder}notes.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendFolderToCatalog({
    catalogUri, folderUri: folder, parentUri: root, title: 'project', modified: '2026-01-01T00:00:00.000Z',
    publisherWebId: owner, fetch: pod.fetch,
  });
  await writeAcl(`${folder}.acl`, folder, owner, [bob], pod.fetch);
  await writeAcl(`${salaryContainer}.acl`, salaryContainer, owner, [carol], pod.fetch);
  await writeAcl(`${privateFolder}.acl`, privateFolder, owner, [], pod.fetch);
  await writeResourceAcl(`${notes}.acl`, notes, owner, [], pod.fetch);
  expect(pod.accessModes(bob, salary)).toEqual([]);
  expect(pod.accessModes(carol, salary)).toEqual(['Read']);
  return pod;
}

const moveProjectToBin = (pod: FakePod, fetch: FetchFn = pod.fetch) =>
  softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch, uniqueSuffix: 'item-1' });

/** The pod's answers without `Link: <…>; rel="acl"`, as from a server that does not use Web Access Control. */
function withoutAclLinks(pod: FakePod): FetchFn {
  return async (input, init) => {
    const response = await pod.fetch(input, init);
    const headers = new Headers(response.headers);
    const links = (headers.get('link') ?? '').split(/,(?=\s*<)/).filter((link) => link.trim() !== '' && !/rel="acl"/.test(link));
    if (links.length > 0) headers.set('link', links.join(','));
    else headers.delete('link');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : await response.arrayBuffer();
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
}

describe('softDeleteFolder and the access rules inside the folder', () => {
  it('keeps the rule of every file, subfolder, and document that has one, byte for byte, under acl-snapshots/', async () => {
    const pod = await seedSharedProject();
    const rules = {
      salaryContainer: pod.body(`${salaryContainer}.acl`),
      privateFolder: pod.body(`${privateFolder}.acl`),
      notes: pod.body(`${notes}.acl`),
    };

    const result = await moveProjectToBin(pod);

    expect(result).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.body(`${saved}salary.pdf/acl-snapshot.ttl`)).toBe(rules.salaryContainer);
    expect(pod.body(`${saved}private/acl-snapshot.ttl`)).toBe(rules.privateFolder);
    expect(pod.body(`${saved}private/notes.txt/notes.txt.acl-snapshot.ttl`)).toBe(rules.notes);
    // Resources without a rule of their own get no snapshot.
    expect(pod.descendants(saved).filter((url) => !url.endsWith('/'))).toEqual([
      `${saved}private/acl-snapshot.ttl`,
      `${saved}private/notes.txt/notes.txt.acl-snapshot.ttl`,
      `${saved}salary.pdf/acl-snapshot.ttl`,
    ]);
    // The originals and their rules are gone.
    expect(pod.has(folder)).toBe(false);
    expect(pod.has(`${salaryContainer}.acl`)).toBe(false);
  });

  it('only adds to the layout of a trash entry: the parts that other clients read are where they were', async () => {
    const pod = await seedSharedProject();

    await moveProjectToBin(pod);

    const directParts = pod.descendants(trashItem).filter((url) => !url.slice(trashItem.length).replace(/\/$/, '').includes('/'));
    expect(directParts).toEqual([
      `${trashItem}acl-snapshot.ttl`,
      `${trashItem}acl-snapshots/`,
      `${trashItem}catalog-snapshot.ttl`,
      `${trashItem}payload/`,
      `${trashItem}tombstone.ttl`,
    ]);
    expect(pod.body(`${trashItem}payload/salary.pdf/salary.pdf`)).toBe('confidential');
    // The tombstone still names its two or three parts, as the specification's shape allows.
    const tombstone = new Parser({ baseIRI: `${trashItem}tombstone.ttl` }).parse(pod.body(`${trashItem}tombstone.ttl`)!);
    const parts = tombstone.filter((quad) => quad.predicate.value === 'http://purl.org/dc/terms/hasPart').map((quad) => quad.object.value);
    expect(parts.sort()).toEqual([`${trashItem}acl-snapshot.ttl`, `${trashItem}catalog-snapshot.ttl`, `${trashItem}payload/`]);
  });

  it('keeps the saved rules where only the owner can read them, and they grant nothing where they lie', async () => {
    const pod = await seedSharedProject();

    await moveProjectToBin(pod);

    for (const snapshot of [`${saved}salary.pdf/acl-snapshot.ttl`, `${saved}private/notes.txt/notes.txt.acl-snapshot.ttl`]) {
      expect(pod.accessModes(bob, snapshot)).toEqual([]);
      expect(pod.accessModes(carol, snapshot)).toEqual([]);
      expect(pod.accessModes(owner, snapshot)).toEqual(['Control', 'Read', 'Write']);
    }
    // No saved rule is an access-control document of the trash entry.
    expect(pod.descendants(trashItem).filter((url) => url.endsWith('.acl'))).toEqual([]);
    expect(pod.accessModes(carol, `${trashItem}payload/salary.pdf/salary.pdf`)).toEqual([]);
  });

  it('moves a folder and brings it back on a server that announces no access rules', async () => {
    const pod = new FakePod(root);
    pod.write(salary, 'confidential');
    pod.write(`${salaryContainer}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
    pod.write(notes, 'private notes');
    await appendFolderToCatalog({
      catalogUri, folderUri: folder, parentUri: root, title: 'project', modified: '2026-01-01T00:00:00.000Z',
      publisherWebId: owner, fetch: pod.fetch,
    });
    const fetch = withoutAclLinks(pod);
    expect((await fetch(salary, { method: 'HEAD' })).headers.get('link') ?? '').not.toContain('rel="acl"');

    const deleted = await moveProjectToBin(pod, fetch);

    expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.has(folder)).toBe(false);
    expect(pod.has(saved)).toBe(false);

    const restored = await restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch });

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: false });
    expect(pod.urlsWithBody('confidential')).toEqual([salary]);
    expect(pod.urlsWithBody('private notes')).toEqual([notes]);
    expect(pod.has(trashItem)).toBe(false);
  });

  it('moves nothing when the server cannot say whether an item inside the folder has a rule', async () => {
    const pod = await seedSharedProject();
    pod.intercept = (request) =>
      request.method === 'HEAD' && request.url === salary ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;

    const result = await moveProjectToBin(pod);

    expect(result).toEqual({ ok: false, reason: `HEAD ${salary} returned 503 Service Unavailable` });
    expect(pod.urlsWithBody('confidential')).toEqual([salary]);
    expect(pod.has(trashItem)).toBe(false);
  });

  it('moves nothing when the rule of an item inside the folder cannot be read, and leaves that rule in place', async () => {
    const pod = await seedSharedProject();
    const rowsBefore = parseCatalog(pod.body(catalogUri)!, catalogUri);
    pod.intercept = (request) =>
      request.method === 'GET' && request.url === `${salaryContainer}.acl`
        ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
        : undefined;

    const result = await moveProjectToBin(pod);

    expect(result).toEqual({ ok: false, reason: `GET ${salaryContainer}.acl returned 503 Service Unavailable` });
    expect(pod.urlsWithBody('confidential')).toEqual([salary]);
    expect(pod.accessModes(carol, salary)).toEqual(['Read']);
    expect(pod.accessModes(bob, salary)).toEqual([]);
    expect(parseCatalog(pod.body(catalogUri)!, catalogUri)).toEqual(rowsBefore);
    // The partial trash copy was rolled back.
    expect(pod.has(trashItem)).toBe(false);
  });
});
