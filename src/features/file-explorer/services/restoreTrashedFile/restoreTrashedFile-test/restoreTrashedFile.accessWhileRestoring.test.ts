/**
 * A file restore never lets anybody read the file, or something another
 * client wrote at its place, under a rule wider than the file's own: not
 * at the end, and not for a moment while it runs. Runs restoreTrashedFile
 * against an in-memory pod that evaluates Web Access Control, with the
 * real copy, delete, catalog, and ACL code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFile } from '../restoreTrashedFile-file/restoreTrashedFile';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { FakePod, type RecordedRequest } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import { writeAcl } from '@/infrastructure/wac/aclManager';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const bob = 'https://bob.example/profile/card#me';
const docs = `${root}docs/`;
const container = `${docs}report.txt/`;
const binary = `${container}report.txt`;
const index = `${container}index.ttl`;
const notes = `${container}notes.md`;
const trashItem = `${root}trash/item-1/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const REPORT = 'the trashed report';
const THEIRS = 'notes another client saved meanwhile';

/**
 * A pod whose `docs/report.txt` has been moved to the trash. `docs/`
 * admits `docsReaders` besides the owner; the file's own rule admits
 * `fileReaders`.
 */
async function seed(docsReaders: string[], fileReaders: string[]): Promise<FakePod> {
  const pod = new FakePod(root);
  await writeAcl(`${root}.acl`, root, owner, [], pod.fetch);
  pod.mkdir(docs);
  await writeAcl(`${docs}.acl`, docs, owner, docsReaders, pod.fetch);
  pod.write(binary, REPORT);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await writeAcl(`${container}.acl`, container, owner, fileReaders, pod.fetch);
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: docs, mediaType: 'text/plain',
    byteSize: REPORT.length, title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner,
    fetch: pod.fetch,
  });
  const deleted = await softDeleteFile({
    containerUri: container, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
    entry: {
      metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: REPORT.length,
      title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: docs,
    },
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

function restore(pod: FakePod) {
  const row = parseCatalog(pod.body(trashCatalogUri)!, trashCatalogUri)[0];
  return restoreTrashedFile({
    trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch,
    entry: {
      metadataUri: row.uri, binaryUri: row.accessURL, classUri: row.conformsTo, mediaType: row.mediaType, byteSize: row.byteSize,
      title: row.title, description: row.description, modified: row.modified,
    },
  });
}

/** Runs `change` once, right before the pod handles the first request that `when` matches. */
function onFirst(pod: FakePod, when: (request: RecordedRequest) => boolean, change: () => void): void {
  let done = false;
  pod.intercept = (request) => {
    if (!done && when(request)) {
      done = true;
      change();
    }
    return undefined;
  };
}

describe('restoreTrashedFile and who can read the file while it is restored', () => {
  it('never lets the readers of the folder read a file whose own rule admitted only the owner, not even before its rule is back', async () => {
    const pod = await seed([bob], []);
    const readableByBob: string[] = [];
    pod.intercept = (request) => {
      for (const restored of [binary, index]) {
        if (pod.has(restored) && pod.accessModes(bob, restored).length > 0) readableByBob.push(`${restored} before ${request.method} ${request.url}`);
      }
      return undefined;
    };

    const result = await restore(pod);

    expect(result).toEqual({ ok: true, restoredContainerUri: container, aclRestored: true });
    expect(readableByBob).toEqual([]);
    expect(pod.accessModes(bob, binary)).toEqual([]);
    expect(pod.accessModes(owner, binary)).toEqual(['Control', 'Read', 'Write']);
  });
});

describe('restoreTrashedFile when another client writes into the file\'s place meanwhile', () => {
  it('reports the place as occupied, and writes no saved rule over it, when another client wrote into it after the check', async () => {
    const pod = await seed([], [bob]);
    onFirst(pod, (request) => request.method === 'PUT' && request.url === container, () => pod.write(notes, THEIRS));
    const writesBefore = pod.writes().length;

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied' });
    expect(pod.accessModes(bob, notes)).toEqual([]);
    expect(pod.has(`${container}.acl`)).toBe(false);
    expect(pod.writes().slice(writesBefore).filter((write) => write.startsWith('PUT ') && write !== `PUT ${container}`)).toEqual([]);
    expect(pod.body(notes)).toBe(THEIRS);
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
  });

  it('takes the saved rule back, and reports the place as occupied, when another client writes into it right after that rule', async () => {
    const pod = await seed([], [bob]);
    onFirst(pod, (request) => request.method === 'GET' && request.url === container, () => pod.write(notes, THEIRS));

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied' });
    expect(result).not.toHaveProperty('restoredCopiesLeft');
    expect(pod.accessModes(bob, notes)).toEqual([]);
    expect(pod.has(`${container}.acl`)).toBe(false);
    expect(pod.has(binary)).toBe(false);
    expect(pod.body(notes)).toBe(THEIRS);
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
  });

  it('reports the place as occupied, and leaves no saved rule over it, when another client writes into it while the file is uploaded', async () => {
    const pod = await seed([], [bob]);
    // Another client saves notes.md next to the file while the restore uploads it.
    onFirst(pod, (request) => request.method === 'PUT' && request.url === index, () => pod.write(notes, THEIRS));

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'occupied' });
    expect(result).not.toHaveProperty('restoredCopiesLeft');
    expect(pod.accessModes(bob, notes)).toEqual([]);
    expect(pod.has(`${container}.acl`)).toBe(false);
    expect(pod.has(binary)).toBe(false);
    expect(pod.has(index)).toBe(false);
    expect(pod.body(notes)).toBe(THEIRS);
    expect(parseCatalog(pod.body(catalogUri) ?? '', catalogUri).map((row) => row.uri)).not.toContain(index);
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
  });

  it('takes back the saved rule, and says that nothing of its own was left, when its rollback removed its copies but another client\'s file keeps the folder', async () => {
    const pod = await seed([], [bob]);
    // Another client saves notes.md next to the file after the restore's last look, and the catalog cannot be written.
    let done = false;
    pod.intercept = (request) => {
      if (request.url !== catalogUri || request.method === 'GET' || request.method === 'HEAD') return undefined;
      if (!done) {
        done = true;
        pod.write(notes, THEIRS);
      }
      return new Response(null, { status: 503, statusText: 'Service Unavailable' });
    };

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(result).not.toHaveProperty('restoredCopiesLeft');
    expect(pod.has(binary)).toBe(false);
    expect(pod.has(index)).toBe(false);
    expect(pod.body(notes)).toBe(THEIRS);
    expect(pod.has(`${container}.acl`)).toBe(false);
    expect(pod.accessModes(bob, notes)).toEqual([]);
    expect(pod.body(`${trashItem}payload`)).toBe(REPORT);
  });
});
