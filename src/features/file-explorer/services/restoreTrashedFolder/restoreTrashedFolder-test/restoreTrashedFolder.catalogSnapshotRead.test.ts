/**
 * A restore that cannot read the catalog snapshot of a trashed folder
 * stops and keeps the trash entry, instead of restoring the files without
 * their rows and then deleting the only copy of the rows. A snapshot of
 * which part is not valid Turtle will not read better later, so the
 * restore goes on with the rows that can be read and says so. Runs
 * softDeleteFolder and restoreTrashedFolder against an in-memory pod with
 * the real copy, delete, and catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { restoreTrashedFolder } from '../restoreTrashedFolder-file/restoreTrashedFolder';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog, appendToCatalog, parseCatalogRecovering } from '@/infrastructure/solid/catalog';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const folder = `${root}docs/`;
const index = `${folder}report.txt/index.ttl`;
const binary = `${folder}report.txt/report.txt`;
const trashItem = `${root}trash/item-1/`;
const snapshotUri = `${trashItem}catalog-snapshot.ttl`;
const REPORT = 'the quarterly report';

async function seedTrashedDocs(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(binary, REPORT);
  pod.write(index, '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');
  const common = { catalogUri, modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner, fetch: pod.fetch };
  await appendFolderToCatalog({ ...common, folderUri: folder, parentUri: root, title: 'Documents' });
  await appendToCatalog({
    ...common, instanceUri: index, binaryUri: binary, classUri: 'http://schema.org/DigitalDocument', parentUri: folder,
    mediaType: 'text/plain', byteSize: REPORT.length, title: 'Quarterly report', description: 'Q3 numbers',
  });
  const deleted = await softDeleteFolder({
    containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1',
  });
  expect(deleted).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

const restoreDocs = (pod: FakePod) =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch });

const rows = (pod: FakePod) => parseCatalogRecovering(pod.body(catalogUri) ?? '', catalogUri).entries;

describe('restoreTrashedFolder when the catalog snapshot cannot be read', () => {
  it('fails, writes nothing at the original location, and keeps the trash entry when the snapshot answers 503', async () => {
    const pod = await seedTrashedDocs();
    const entryBefore = pod.descendants(trashItem);
    pod.intercept = (request) =>
      request.method === 'GET' && request.url === snapshotUri ? new Response(null, { status: 503, statusText: 'Service Unavailable' }) : undefined;

    const restored = await restoreDocs(pod);

    expect(restored).toEqual({ ok: false, reason: 'failed', detail: `Could not read ${snapshotUri}: 503 Service Unavailable` });
    expect(pod.has(folder)).toBe(false);
    expect(pod.descendants(trashItem)).toEqual(entryBefore);
    expect(rows(pod).find((row) => row.uri === index)).toBeUndefined();

    // Once the server answers again, the files come back with their rows.
    pod.intercept = () => undefined;
    expect(await restoreDocs(pod)).toMatchObject({ ok: true, restoredContainerUri: folder });
    expect(rows(pod).find((row) => row.uri === index)).toMatchObject({ title: 'Quarterly report', description: 'Q3 numbers' });
    expect(pod.urlsWithBody(REPORT)).toEqual([binary]);
  });

  it('restores the folder with the rows that can be read when part of the snapshot is not valid Turtle, and says so', async () => {
    const pod = await seedTrashedDocs();
    const snapshot = pod.body(snapshotUri)!;
    const reportRow = snapshot.indexOf(`\n<${index}> a `) + 1;
    expect(reportRow).toBeGreaterThan(0);
    // The line before the report's row is broken: the folder's row parses, the report's does not.
    pod.write(snapshotUri, `${snapshot.slice(0, reportRow)}<https://pod.example/broken row> a <http://www.w3.org/ns/dcat#Dataset> .\n${snapshot.slice(reportRow)}`, 'text/turtle');

    const restored = await restoreDocs(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: false, catalogSnapshotDamaged: true });
    expect(pod.urlsWithBody(REPORT)).toEqual([binary]);
    expect(rows(pod).find((row) => row.uri === folder)).toMatchObject({ title: 'Documents' });
    // The report's title and description were after the damaged line.
    expect(rows(pod).find((row) => row.uri === index)).not.toMatchObject({ title: 'Quarterly report' });
    expect(rows(pod).find((row) => row.uri === index)).not.toMatchObject({ description: 'Q3 numbers' });
    expect(pod.has(trashItem)).toBe(false);
  });

  it('says that the saved rows are not a catalog, not that part of them is damaged, when the snapshot holds only text', async () => {
    const pod = await seedTrashedDocs();
    pod.write(snapshotUri, 'These notes replaced the saved rows.\n', 'text/plain');

    const restored = await restoreDocs(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: false, catalogSnapshotNotACatalog: true });
    expect(pod.urlsWithBody(REPORT)).toEqual([binary]);
  });

  it('does not say that rows are missing when the snapshot reads completely', async () => {
    const pod = await seedTrashedDocs();

    const restored = await restoreDocs(pod);

    expect(restored).toEqual({ ok: true, restoredContainerUri: folder, aclRestored: false });
  });

  it('restores the files without rows when the entry has no snapshot at all', async () => {
    const pod = await seedTrashedDocs();
    await pod.fetch(snapshotUri, { method: 'DELETE' });

    const restored = await restoreDocs(pod);

    expect(restored).toMatchObject({ ok: true, restoredContainerUri: folder });
    expect(pod.urlsWithBody(REPORT)).toEqual([binary]);
    expect(pod.has(trashItem)).toBe(false);
  });
});
