/**
 * A folder is moved to the Recycle Bin only if the top-level `trash/`
 * belongs to the Recycle Bin. If it belongs to the user, the operation
 * leaves it and its contents unchanged. Tests softDeleteFolder with an
 * in-memory Pod and the real copy, delete and catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFolder } from '../softDeleteFolder-file/softDeleteFolder';
import { TRASH_NOT_RECYCLE_BIN } from '@/features/file-explorer/services/resourceBoundaries';
import { appendFolderToCatalog, appendToCatalog } from '@/infrastructure/solid/catalog';
import { FakePod } from './fakePod';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const ownerWebId = `${root}profile/card#me`;
const folder = `${root}docs/`;
const file = `${folder}report.txt/report.txt`;
const REPORT = 'the report';
const HOLIDAY = "a photo in the user's own folder named trash";
const DOCUMENT = 'http://schema.org/DigitalDocument';

async function seedWithUsersFolderAtTrash(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(file, REPORT);
  pod.write(`${folder}report.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(`${root}trash/holidays/beach.jpg/beach.jpg`, HOLIDAY);
  pod.write(`${root}trash/holidays/beach.jpg/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  const common = { catalogUri, modified: '2026-01-01T00:00:00.000Z', publisherWebId: ownerWebId, fetch: pod.fetch };
  await appendFolderToCatalog({ ...common, folderUri: folder, parentUri: root, title: 'docs' });
  await appendToCatalog({
    ...common, instanceUri: `${folder}report.txt/index.ttl`, binaryUri: file, classUri: DOCUMENT, parentUri: folder,
    mediaType: 'text/plain', byteSize: REPORT.length, title: 'report.txt', description: '',
  });
  return pod;
}

describe('moving a folder to the Recycle Bin when trash/ is a folder of the user', () => {
  it('refuses, keeps the folder where it is, and changes nothing in trash/', async () => {
    const pod = await seedWithUsersFolderAtTrash();
    const trashBefore = pod.descendants(`${root}trash/`).sort();

    const result = await softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId, fetch: pod.fetch, uniqueSuffix: 'item-1' });

    expect(result).toEqual({ ok: false, reason: TRASH_NOT_RECYCLE_BIN });
    expect(pod.body(file)).toBe(REPORT);
    expect(pod.descendants(`${root}trash/`).sort()).toEqual(trashBefore);
    expect(pod.body(`${root}trash/holidays/beach.jpg/beach.jpg`)).toBe(HOLIDAY);
  });
});
