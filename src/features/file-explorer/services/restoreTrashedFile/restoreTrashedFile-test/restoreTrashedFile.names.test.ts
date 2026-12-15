/**
 * A file comes back from the Recycle Bin to the URL it had, whatever
 * characters its name holds, and an entry that names a file the pod must
 * not hold is refused. Runs softDeleteFile and
 * restoreTrashedFile against an in-memory pod with the real catalog,
 * copy, and delete code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFile } from '../restoreTrashedFile-file/restoreTrashedFile';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const folder = `${root}docs/`;
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const trashItem = `${root}trash/item-1/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';

const NAMES = [
  'My Report.txt',
  'two  spaces.txt',
  'naïve résumé.pdf',
  'quote".txt',
  'hash#tag.txt',
  'what?.txt',
  'a+b.txt',
  'semi;colon.txt',
  'amp&ersand.txt',
  'colon:name.txt',
  '100%.txt',
  'für.txt',
  '日本語.txt',
];

function locationOf(name: string) {
  const segment = encodeURIComponent(name);
  const container = `${folder}${segment}/`;
  return { container, binary: `${container}${segment}`, index: `${container}index.ttl` };
}

/** A pod in which the file `name`, stored at `location`, has been moved to the trash. */
async function seedTrashedFile(name: string, content: string, location = locationOf(name)): Promise<FakePod> {
  const pod = new FakePod(root);
  const { container, binary, index } = location;
  pod.write(binary, content);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: folder, mediaType: 'text/plain',
    byteSize: content.length, title: name, description: '', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner,
    fetch: pod.fetch,
  });
  const entry: SharedEntry = {
    metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: content.length,
    title: name, description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: folder,
  };
  const deleted = await softDeleteFile({
    containerUri: container, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

function restore(pod: FakePod, resolution?: 'replace' | 'keepBoth') {
  const row = parseCatalog(pod.body(trashCatalogUri)!, trashCatalogUri)[0];
  return restoreTrashedFile({
    trashItemContainerUri: trashItem, storageRootUri: root, ownerWebId: owner, catalogUri, fetch: pod.fetch, resolution,
    entry: {
      metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType, byteSize: row.byteSize,
      title: row.title, description: row.description, modified: row.modified,
    },
  });
}

function catalogRows(pod: FakePod) {
  return parseCatalog(pod.body(catalogUri)!, catalogUri);
}

describe('restoring a file with special characters in its name', () => {
  it.each(NAMES)('restores %s to its original URL with a matching catalog entry, and empties the trash item', async (name) => {
    const pod = await seedTrashedFile(name, `content of ${name}`);
    const { container, binary, index } = locationOf(name);

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: container, aclRestored: false });
    expect(pod.urlsWithBody(`content of ${name}`)).toEqual([binary]);
    expect(catalogRows(pod)).toEqual([expect.objectContaining({ uri: index, accessURL: binary, title: name })]);
    expect(pod.descendants(trashItem)).toEqual([]);
  });

  it('restores a file from an old lower-case container to that same container', async () => {
    const container = `${folder}my-report.txt/`;
    const location = { container, binary: `${container}My%20Report.txt`, index: `${container}index.ttl` };
    const pod = await seedTrashedFile('My Report.txt', 'stored the old way', location);

    const restored = await restore(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: container, aclRestored: false });
    expect(pod.urlsWithBody('stored the old way')).toEqual([location.binary]);
    expect(catalogRows(pod)).toEqual([expect.objectContaining({ uri: location.index, accessURL: location.binary })]);
  });

  it.each(['hash#tag.txt', 'a+b.txt', '日本語.txt'])('with "keep both", restores %s under a "(restored)" name and leaves the existing file untouched', async (name) => {
    const pod = await seedTrashedFile(name, 'the trashed copy');
    const { binary, index } = locationOf(name);
    pod.write(binary, 'a newer copy');
    pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');

    const restored = await restore(pod, 'keepBoth');

    const segment = encodeURIComponent(name);
    const target = `${folder}${segment}%20(restored)/`;
    expect(restored).toEqual({ ok: true, restoredContainerUri: target, aclRestored: false });
    expect(pod.body(binary)).toBe('a newer copy');
    expect(pod.urlsWithBody('the trashed copy')).toEqual([`${target}${segment}`]);
  });

  // Only the file is back at the place, without its description: the
  // restore must find it at the encoded URL, or it reads the place as
  // unknown and fails instead of asking which copy to keep.
  it.each(['My Report.txt', 'hash#tag.txt', 'a+b.txt', '日本語.txt'])(
    'reports the place of %s as taken when only the file itself is back there',
    async (name) => {
      const pod = await seedTrashedFile(name, 'the trashed copy');
      pod.write(locationOf(name).binary, 'a newer copy');

      const restored = await restore(pod);

      expect(restored).toMatchObject({ ok: false, reason: 'occupied' });
    },
  );
});

describe('a Recycle Bin entry that names a file the pod must not hold', () => {
  it.each([
    ['..', 'a name that leaves its folder'],
    ['index.ttl', 'the name of the file description'],
    ['rule.acl', 'the name of an access rule'],
  ])('refuses to restore %j (%s) and writes nothing', async (forged) => {
    const pod = await seedTrashedFile('report.txt', 'kept in the trash');
    const tombstoneUri = `${trashItem}tombstone.ttl`;
    pod.write(tombstoneUri, pod.body(tombstoneUri)!.replace('"report.txt"', JSON.stringify(forged)), 'text/turtle');
    const writesBefore = pod.writes().length;

    const restored = await restore(pod);

    expect(restored).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.writes()).toHaveLength(writesBefore);
    expect(pod.urlsWithBody('kept in the trash')).toEqual([`${trashItem}payload`]);
  });
});
