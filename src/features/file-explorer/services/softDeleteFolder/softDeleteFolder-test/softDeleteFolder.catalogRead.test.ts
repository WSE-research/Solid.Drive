/**
 * A folder keeps its catalog rows through the Recycle Bin: when the
 * catalog cannot be read completely, the folder is not moved. Runs
 * softDeleteFolder and restoreTrashedFolder against an in-memory pod with
 * the real copy, delete, and catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { restoreTrashedFolder } from '@/features/file-explorer/services/restoreTrashedFolder';
import { CATALOG_NOT_READ_REASONS } from '@/features/file-explorer/services/catalogReadFailure';
import { appendFolderToCatalog, appendToCatalog, parseCatalogRecovering } from '@/infrastructure/solid/catalog';
import { FakePod } from './fakePod';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const owner = `${root}profile/card#me`;
const folder = `${root}docs/`;
const index = `${folder}report.txt/index.ttl`;
const binary = `${folder}report.txt/report.txt`;
const trashItem = `${root}trash/item-1/`;
const REPORT = 'the quarterly report';

async function seedDocs(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(binary, REPORT);
  pod.write(index, '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');
  const common = { catalogUri, modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner, fetch: pod.fetch };
  await appendFolderToCatalog({ ...common, folderUri: folder, parentUri: root, title: 'Documents' });
  await appendToCatalog({
    ...common, instanceUri: index, binaryUri: binary, classUri: 'http://schema.org/DigitalDocument', parentUri: folder,
    mediaType: 'text/plain', byteSize: REPORT.length, title: 'Quarterly report', description: 'Q3 numbers',
  });
  return pod;
}

/** The rows as the app lists them (useCatalog uses the recovering parser). */
const rowsAsListed = (pod: FakePod, uri = catalogUri) => parseCatalogRecovering(pod.body(uri) ?? '', uri).entries;

const moveDocsToBin = (pod: FakePod) =>
  softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1' });

const restoreDocs = (pod: FakePod) =>
  restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch });

/** Nothing was moved: the files are in place, nothing is in the trash, and the rows are unchanged. */
function expectNothingMoved(pod: FakePod, catalogBefore: string | undefined): void {
  expect(pod.urlsWithBody(REPORT)).toEqual([binary]);
  expect(pod.has(trashItem)).toBe(false);
  expect(rowsAsListed(pod, trashCatalogUri)).toEqual([]);
  expect(pod.body(catalogUri)).toBe(catalogBefore);
  expect(pod.requests.filter(({ method, url }) => method === 'DELETE' && url.startsWith(folder))).toEqual([]);
}

describe('softDeleteFolder when the catalog cannot be read completely', () => {
  it('brings the rows back with the folder when the catalog can be read', async () => {
    const pod = await seedDocs();

    expect(await moveDocsToBin(pod)).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(rowsAsListed(pod).find((row) => row.uri === index)).toBeUndefined();
    expect(await restoreDocs(pod)).toMatchObject({ ok: true });

    expect(rowsAsListed(pod).find((row) => row.uri === index)).toMatchObject({ title: 'Quarterly report', description: 'Q3 numbers' });
    expect(rowsAsListed(pod).find((row) => row.uri === folder)).toMatchObject({ title: 'Documents' });
  });

  it.each([
    [503, 'Service Unavailable'],
    [500, 'Internal Server Error'],
    [429, 'Too Many Requests'],
    [403, 'Forbidden'],
  ])('moves nothing and says why when the catalog answers %i once', async (status, statusText) => {
    const pod = await seedDocs();
    const catalogBefore = pod.body(catalogUri);
    let failNextRead = true;
    pod.intercept = (request) => {
      if (!failNextRead || request.method !== 'GET' || request.url !== catalogUri) return undefined;
      failNextRead = false;
      return new Response(null, { status, statusText });
    };

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: CATALOG_NOT_READ_REASONS.unreadable });
    expectNothingMoved(pod, catalogBefore);
  });

  it('moves nothing when the catalog request fails without an answer', async () => {
    const pod = await seedDocs();
    const catalogBefore = pod.body(catalogUri);
    pod.intercept = (request) => (request.method === 'GET' && request.url === catalogUri ? new TypeError('Failed to fetch') : undefined);

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: CATALOG_NOT_READ_REASONS.unreadable });
    pod.intercept = () => undefined;
    expectNothingMoved(pod, catalogBefore);
  });

  it('moves nothing and says the catalog is damaged when one line of it cannot be read, although the app lists every row', async () => {
    const pod = await seedDocs();
    pod.write(catalogUri, `${pod.body(catalogUri)}\n<https://pod.example/broken row> a <http://www.w3.org/ns/dcat#Dataset> .\n`, 'text/turtle');
    const catalogBefore = pod.body(catalogUri);
    expect(rowsAsListed(pod).map((row) => row.uri)).toEqual(expect.arrayContaining([folder, index]));

    const result = await moveDocsToBin(pod);

    expect(result).toEqual({ ok: false, reason: CATALOG_NOT_READ_REASONS.damaged });
    expectNothingMoved(pod, catalogBefore);
  });

  it('moves the folder with an empty snapshot when the Pod has no catalog, and restores its files', async () => {
    const pod = new FakePod(root);
    pod.write(binary, REPORT);
    pod.write(index, '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');

    expect(await moveDocsToBin(pod)).toEqual({ ok: true, trashItemContainerUri: trashItem });
    expect(pod.urlsWithBody(REPORT)).toEqual([`${trashItem}payload/report.txt/report.txt`]);
    expect(rowsAsListed(pod, `${trashItem}catalog-snapshot.ttl`)).toEqual([]);

    expect(await restoreDocs(pod)).toMatchObject({ ok: true, restoredContainerUri: folder });
    expect(pod.urlsWithBody(REPORT)).toEqual([binary]);
  });
});
