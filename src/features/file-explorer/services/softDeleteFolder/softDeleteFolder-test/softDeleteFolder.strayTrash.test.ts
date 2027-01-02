/**
 * A folder is moved to the Recycle Bin only if the top-level `trash/`
 * belongs to the Recycle Bin. If it belongs to the user, or cannot be
 * read, the operation leaves the folder and `trash/` unchanged. Tests
 * softDeleteFolder with an in-memory Pod and the real copy, delete and
 * catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { RECYCLE_BIN_UNAVAILABLE, TRASH_NOT_RECYCLE_BIN } from '@/features/file-explorer/services/resourceBoundaries';
import { appendFolderToCatalog, appendToCatalog } from '@/infrastructure/solid/catalog';
import { FakePod } from './fakePod';
import { STRAY_TRASH_SHAPES } from './strayTrashShapes';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const ownerWebId = `${root}profile/card#me`;
const folder = `${root}docs/`;
const file = `${folder}report.txt/report.txt`;
const REPORT = 'the report';
const DOCUMENT = 'http://schema.org/DigitalDocument';

async function seedWithDocsFolder(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(file, REPORT);
  pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  const common = { catalogUri, modified: '2026-01-01T00:00:00.000Z', publisherWebId: ownerWebId, fetch: pod.fetch };
  await appendFolderToCatalog({ ...common, folderUri: folder, parentUri: root, title: 'docs' });
  await appendToCatalog({
    ...common, instanceUri: `${folder}report.txt/index.ttl`, binaryUri: file, classUri: DOCUMENT, parentUri: folder,
    mediaType: 'text/plain', byteSize: REPORT.length, title: 'report.txt', description: '',
  });
  return pod;
}

const moveToRecycleBin = (pod: FakePod) =>
  softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, uniqueSuffix: 'item-1' });

describe('moving a folder to the Recycle Bin when trash/ is not the Recycle Bin', () => {
  it.each(STRAY_TRASH_SHAPES)('refuses when trash/ holds $label, keeps the folder, and changes nothing in trash/', async ({ seed }) => {
    const pod = await seedWithDocsFolder();
    await seed(pod, root, ownerWebId);
    const trashBefore = pod.descendants(`${root}trash/`).sort().map((url) => [url, pod.body(url)]);

    expect(await moveToRecycleBin(pod)).toEqual({ ok: false, reason: TRASH_NOT_RECYCLE_BIN });

    expect(pod.body(file)).toBe(REPORT);
    expect(pod.descendants(`${root}trash/`).sort().map((url) => [url, pod.body(url)])).toEqual(trashBefore);
  });

  it('refuses with its own reason when trash/ cannot be read, and keeps the folder', async () => {
    const pod = await seedWithDocsFolder();
    pod.intercept = (request) => (request.url === `${root}trash/` && request.method === 'GET' ? new Response(null, { status: 403 }) : undefined);

    expect(await moveToRecycleBin(pod)).toEqual({ ok: false, reason: RECYCLE_BIN_UNAVAILABLE });

    expect(pod.body(file)).toBe(REPORT);
    expect(pod.has(`${root}trash/`)).toBe(false);
  });
});
