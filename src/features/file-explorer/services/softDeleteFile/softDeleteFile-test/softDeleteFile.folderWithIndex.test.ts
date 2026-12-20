/**
 * Moving one file to the Recycle Bin never removes anything but that
 * file. Both layouts show every folder that holds an `index.ttl` as a
 * file, also a folder that another Solid app wrote. Runs softDeleteFile
 * against an in-memory pod with the real copy, delete, catalog, and
 * restore code, and checks that no resource ends up existing nowhere.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFile } from '../softDeleteFile-file/softDeleteFile';
import { deleteResource } from '@/features/file-explorer/services/deleteResource';
import { HOLDS_MORE_THAN_ONE_FILE } from '@/features/file-explorer/services/resourceBoundaries';
import { restoreTrashedFile } from '@/features/file-explorer/services/restoreTrashedFile';
import { restoreTrashedFolder } from '@/features/file-explorer/services/restoreTrashedFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { readTombstone } from '@/infrastructure/solid/tombstone';
import { writeAcl } from '@/infrastructure/wac/aclManager';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const trashItem = `${root}trash/i/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';

const moveToBin = (pod: FakePod, containerUri: string, entry: SharedEntry) =>
  softDeleteFile({ containerUri, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'i' });

const mainCatalogRows = (pod: FakePod) => parseCatalog(pod.body(catalogUri) ?? '', catalogUri).map((row) => row.uri);
const trashRows = (pod: FakePod) => parseCatalog(pod.body(trashCatalogUri) ?? '', trashCatalogUri);

describe('softDeleteFile on a folder that another app wrote and that holds an index.ttl', () => {
  const book = `${root}contacts/`;
  // An address book as SolidOS lays it out: index.ttl, data files, subfolders.
  const resources: Record<string, string> = {
    [`${book}index.ttl`]: '<#this> a <http://www.w3.org/2006/vcard/ns#AddressBook> .',
    [`${book}people.ttl`]: 'PEOPLE INDEX',
    [`${book}groups.ttl`]: 'GROUPS INDEX',
    [`${book}Person/a1/index.ttl`]: 'PERSON A1',
    [`${book}Person/b2/index.ttl`]: 'PERSON B2',
  };
  // What OneDriveLayout.buildSharedEntry makes for a selected container without a catalog row.
  const entry: SharedEntry = {
    metadataUri: `${book}index.ttl`, binaryUri: book, classUri: '', mediaType: '', byteSize: 0,
    title: 'contacts', description: '', modified: '', parentUri: '',
  };

  function seed(): FakePod {
    const pod = new FakePod(root);
    for (const [url, body] of Object.entries(resources)) pod.write(url, body, 'text/turtle');
    pod.write(catalogUri, '', 'text/turtle');
    return pod;
  }

  it('moves the whole folder, with every file and subfolder, to the Recycle Bin', async () => {
    const pod = seed();

    const result = await moveToBin(pod, book, entry);

    expect(result).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.has(book)).toBe(false);
    // Every resource of the folder exists exactly once, in the trash entry, under its relative path.
    for (const [url, body] of Object.entries(resources)) {
      expect(pod.body(`${trashItem}payload/${url.slice(book.length)}`)).toBe(body);
    }
    expect(pod.urlsWithBody('PEOPLE INDEX')).toEqual([`${trashItem}payload/people.ttl`]);
    expect(pod.urlsWithBody('PERSON B2')).toEqual([`${trashItem}payload/Person/b2/index.ttl`]);
    // It is a folder entry, listed under the name the row showed.
    expect(await readTombstone(`${trashItem}tombstone.ttl`, pod.fetch)).toMatchObject({ kind: 'folder', originalContainerUri: book });
    expect(trashRows(pod)).toEqual([expect.objectContaining({ uri: trashItem, title: 'contacts' })]);
  });

  it('comes back complete when the folder is restored', async () => {
    const pod = seed();
    await moveToBin(pod, book, entry);

    const restored = await restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch });

    expect(restored).toMatchObject({ ok: true, restoredContainerUri: book });
    for (const [url, body] of Object.entries(resources)) expect(pod.body(url)).toBe(body);
    expect(pod.has(trashItem)).toBe(false);
  });

  it('is refused by a permanent delete of a "file", which deletes nothing', async () => {
    const pod = seed();
    const before = pod.descendants(root);

    const result = await deleteResource({ containerUri: book, metadataUri: `${book}index.ttl`, catalogUri, fetch: pod.fetch, singleFileOnly: true });

    expect(result).toEqual({ ok: false, reason: HOLDS_MORE_THAN_ONE_FILE });
    expect(pod.descendants(root)).toEqual(before);
    expect(pod.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
  });
});

describe('softDeleteFile on a catalogued file', () => {
  const container = `${root}docs/report.txt/`;
  const binary = `${container}report.txt`;
  const index = `${container}index.ttl`;
  const REPORT = 'the report';
  const entry: SharedEntry = {
    metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: REPORT.length,
    title: 'Quarterly report', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: `${root}docs/`,
  };

  async function seed(): Promise<FakePod> {
    const pod = new FakePod(root);
    pod.write(binary, REPORT);
    pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
    await appendToCatalog({
      catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: `${root}docs/`, mediaType: 'text/plain',
      byteSize: REPORT.length, title: 'Quarterly report', description: '', modified: '2026-01-01T00:00:00.000Z',
      publisherWebId: owner, fetch: pod.fetch,
    });
    return pod;
  }

  it('moves an ordinary file as before: the binary and its description go to the Recycle Bin, the container is gone', async () => {
    const pod = await seed();

    const result = await moveToBin(pod, container, entry);

    expect(result).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.descendants(trashItem)).toEqual([`${trashItem}index.ttl`, `${trashItem}payload`, `${trashItem}tombstone.ttl`]);
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
    expect(pod.has(container)).toBe(false);
    expect(mainCatalogRows(pod)).toEqual([]);
    // Each of the two resources and the container got one DELETE of its own; nothing was listed and swept.
    const deleted = pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(container) && !url.endsWith('.acl'));
    expect(deleted.map(({ url }) => url)).toEqual([binary, index, container]);
  });

  it('moves a file whose stored name differs from the download link of its catalog row', async () => {
    // LDO stores `a#b.txt` at `<container>/a`, while the row's accessURL says `a%23b.txt`.
    const pod = new FakePod(root);
    const shortContainer = `${root}docs/ab/`;
    const shortIndex = `${shortContainer}index.ttl`;
    const shortBinary = `${shortContainer}a`;
    pod.write(shortBinary, REPORT);
    pod.write(shortIndex, `<> a <${DOCUMENT}> .`, 'text/turtle');
    const link = `${shortContainer}a%23b.txt`;
    const shortEntry: SharedEntry = { ...entry, metadataUri: shortIndex, binaryUri: link };

    const result = await softDeleteFile({
      containerUri: shortContainer, storageRootUri: root, catalogUri, entry: shortEntry, ownerWebId: owner, fetch: pod.fetch,
      uniqueSuffix: 'i', catalogRow: { uri: shortIndex, accessURL: link },
    });

    expect(result).toMatchObject({ ok: true });
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
    expect(pod.has(shortContainer)).toBe(false);
  });

  it('keeps an extra resource of the container: the whole container goes to the Recycle Bin and comes back with its catalog row', async () => {
    const pod = await seed();
    const extra = `${container}notes-of-another-app.ttl`;
    pod.write(extra, 'EXTRA', 'text/turtle');

    const result = await moveToBin(pod, container, entry);

    expect(result).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.urlsWithBody('EXTRA')).toEqual([`${trashItem}payload/notes-of-another-app.ttl`]);
    expect(pod.urlsWithBody(REPORT)).toEqual([`${trashItem}payload/report.txt`]);
    expect(pod.has(container)).toBe(false);
    // The file's own row is gone from the main catalog, and the Recycle Bin shows the file's title.
    expect(mainCatalogRows(pod)).toEqual([]);
    expect(trashRows(pod)).toEqual([expect.objectContaining({ uri: trashItem, title: 'Quarterly report' })]);

    const restored = await restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch });
    expect(restored).toMatchObject({ ok: true, restoredContainerUri: container });
    expect(pod.body(extra)).toBe('EXTRA');
    expect(pod.body(binary)).toBe(REPORT);
    expect(mainCatalogRows(pod)).toEqual([index]);
  });

  it('removes only what it copied: a resource that appears in the container after the copy survives, with the container and its access rule', async () => {
    const pod = await seed();
    await writeAcl(`${container}.acl`, container, owner, [], pod.fetch);
    const late = `${container}added-meanwhile.txt`;
    // Another client writes into the container right when the binary is deleted.
    pod.intercept = (request) => {
      if (request.method === 'DELETE' && request.url === binary) pod.write(late, 'LATE');
      return undefined;
    };

    const result = await moveToBin(pod, container, entry);

    // The file was moved; the container is not empty, so it stays.
    expect(result).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
    expect(pod.descendants(container)).toEqual([`${container}.acl`, late]);
    expect(pod.body(late)).toBe('LATE');
    expect(mainCatalogRows(pod)).toEqual([]);
  });

  it('restores next to a container that got other content meanwhile, instead of into it', async () => {
    const pod = await seed();
    await moveToBin(pod, container, entry);
    pod.write(`${container}someone-elses.txt`, 'OTHER');
    const row = trashRows(pod)[0];
    const trashEntry: SharedEntry = {
      metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType, byteSize: row.byteSize,
      title: row.title, description: row.description, modified: row.modified,
    };
    const restore = (resolution?: 'keepBoth') =>
      restoreTrashedFile({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, entry: trashEntry, ownerWebId: owner, fetch: pod.fetch, resolution });

    expect(await restore()).toMatchObject({ ok: false, reason: 'occupied' });
    expect(await restore('keepBoth')).toMatchObject({ ok: true, restoredContainerUri: `${root}docs/report.txt%20(restored)/` });
    expect(pod.descendants(container)).toEqual([`${container}someone-elses.txt`]);
  });
});
