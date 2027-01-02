/**
 * A file restore never writes over what another client wrote, and its
 * rollback removes only its own writes. Runs softDeleteFile and
 * restoreTrashedFile against an in-memory pod with entity tags, strong and
 * weak, and the real copy, delete, and catalog code; "another client"
 * writes at the moments that matter.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFile } from '../restoreTrashedFile-file/restoreTrashedFile';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { FakePod, type RecordedRequest } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const container = `${root}docs/report.txt/`;
const binary = `${container}report.txt`;
const index = `${container}index.ttl`;
const trashItem = `${root}trash/3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b/`;
const DOCUMENT = 'http://schema.org/DigitalDocument';
const REPORT = 'the trashed report';
const THEIRS = 'a report that another client saved meanwhile';

const entry: SharedEntry = {
  metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: REPORT.length,
  title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: `${root}docs/`,
};

/** A pod whose file `docs/report.txt` has been moved to the trash. */
async function seedTrashedFile(weakTags: boolean): Promise<FakePod> {
  const pod = new FakePod(root, { weakTags });
  pod.write(binary, REPORT);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: `${root}docs/`, mediaType: 'text/plain',
    byteSize: REPORT.length, title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner,
    fetch: pod.fetch,
  });
  const deleted = await softDeleteFile({
    containerUri: container, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b',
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

/** Runs `change` once, right before the pod handles the first request that `when` matches. */
function onFirst(pod: FakePod, when: (request: RecordedRequest) => boolean, change: () => void): void {
  let done = false;
  const before = pod.intercept;
  pod.intercept = (request, nth) => {
    if (!done && when(request)) {
      done = true;
      change();
    }
    return before(request, nth);
  };
}

/** Makes every write to the main catalog fail, so that the restore fails after it wrote the file. */
const failCatalogWrites = (pod: FakePod) => {
  pod.intercept = (request) =>
    request.url === catalogUri && request.method !== 'GET' && request.method !== 'HEAD'
      ? new Response(null, { status: 503, statusText: 'Service Unavailable' })
      : undefined;
};

const trashStillComplete = (pod: FakePod) => {
  expect(pod.urlsWithBody(REPORT)).toEqual([`${trashItem}payload`]);
  expect(pod.has(`${trashItem}tombstone.ttl`)).toBe(true);
  expect(parseCatalog(pod.body(trashCatalogUri)!, trashCatalogUri).map((row) => row.uri)).toEqual([`${trashItem}index.ttl`]);
};

describe.each([
  ['strong', false],
  ['weak', true],
] as const)('restoreTrashedFile with %s entity tags', (_kind, weakTags) => {
  it('does not write over a file that another client saves at the place after the check, and asks again', async () => {
    const pod = await seedTrashedFile(weakTags);
    onFirst(pod, (request) => request.method === 'PUT' && request.url === binary, () => pod.write(binary, THEIRS));

    const result = await restore(pod);

    expect(result).toEqual({
      ok: false,
      reason: 'occupied',
      conflict: { current: expect.objectContaining({ byteSize: THEIRS.length }), trashed: { modified: entry.modified, byteSize: REPORT.length } },
    });
    expect(pod.body(binary)).toBe(THEIRS);
    trashStillComplete(pod);
  });

  it('says that the file that was in the way is in the Recycle Bin when another client takes the place again after "replace" moved it', async () => {
    const pod = await seedTrashedFile(weakTags);
    pod.write(binary, 'the file in the way');
    pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
    // The restore's first write into the freed place: the binary.
    let moved = false;
    onFirst(
      pod,
      (request) => {
        if (request.method === 'DELETE' && request.url === binary) moved = true;
        return moved && request.method === 'PUT' && request.url === binary;
      },
      () => pod.write(binary, THEIRS),
    );

    const result = await restore(pod, 'replace');

    expect(result).toMatchObject({ ok: false, reason: 'occupied', occupantMovedToTrash: true });
    expect(pod.body(binary)).toBe(THEIRS);
    expect(pod.urlsWithBody('the file in the way')).toHaveLength(1);
    expect(pod.urlsWithBody(REPORT)).toEqual([`${trashItem}payload`]);
  });

  it('says that part of the file that was in the way is in the Recycle Bin when another client saves it again while "replace" moves it', async () => {
    const pod = await seedTrashedFile(weakTags);
    pod.write(binary, 'the file in the way');
    pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
    // Another client saves the file again right after "replace" deleted the one in the way.
    let deleted = false;
    let saved = false;
    pod.intercept = (request) => {
      if (deleted && !saved) {
        saved = true;
        pod.write(binary, THEIRS);
      }
      if (request.method === 'DELETE' && request.url === binary) deleted = true;
      return undefined;
    };

    const result = await restore(pod, 'replace');

    expect(result).toMatchObject({ ok: false, reason: 'failed', occupantPartlyMovedToTrash: true });
    expect(result).not.toHaveProperty('occupantMovedToTrash');
    expect(pod.body(binary)).toBe(THEIRS);
    expect(pod.urlsWithBody('the file in the way')).toHaveLength(1);
    expect(pod.urlsWithBody(REPORT)).toEqual([`${trashItem}payload`]);
  });

  it('removes what it wrote, and the folder it created, when nobody else wrote and the restore fails', async () => {
    const pod = await seedTrashedFile(weakTags);
    failCatalogWrites(pod);

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.has(container)).toBe(false);
    trashStillComplete(pod);
  });

  it('keeps a file that another client writes over during a failed restore, and the folder that holds it', async () => {
    const pod = await seedTrashedFile(weakTags);
    failCatalogWrites(pod);
    onFirst(pod, (request) => request.url === catalogUri && request.method === 'PUT', () => pod.write(binary, THEIRS));

    const result = await restore(pod);

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(pod.body(binary)).toBe(THEIRS);
    // The restore's own description of the file goes, and so nothing lists their file as the trashed one.
    expect(pod.has(index)).toBe(false);
    expect(pod.has(container)).toBe(true);
    trashStillComplete(pod);
  });
});
