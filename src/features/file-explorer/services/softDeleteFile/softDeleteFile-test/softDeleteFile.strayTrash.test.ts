/**
 * A file is moved to the Recycle Bin only if the top-level `trash/`
 * belongs to the Recycle Bin. If it belongs to the user, the operation
 * leaves it and its contents unchanged. Tests softDeleteFile with an
 * in-memory Pod and the real copy, delete and catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFile } from '../softDeleteFile-file/softDeleteFile';
import { TRASH_NOT_RECYCLE_BIN } from '@/features/file-explorer/services/resourceBoundaries';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import type { SharedEntry } from '@/types/sharing';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const owner = `${root}profile/card#me`;
const container = `${root}docs/report.txt/`;
const binary = `${container}report.txt`;
const index = `${container}index.ttl`;
const REPORT = 'the report';
const USERS_NOTES = "the user's own file named trash";
const DOCUMENT = 'http://schema.org/DigitalDocument';

const entry: SharedEntry = {
  metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: REPORT.length,
  title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: `${root}docs/`,
};

async function seedWithUsersFileAtTrash(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(binary, REPORT);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  pod.write(`${root}trash/trash`, USERS_NOTES);
  pod.write(`${root}trash/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: `${root}docs/`, mediaType: 'text/plain',
    byteSize: REPORT.length, title: 'report.txt', description: '', modified: entry.modified, publisherWebId: owner, fetch: pod.fetch,
  });
  return pod;
}

const moveToRecycleBin = (pod: FakePod) =>
  softDeleteFile({ containerUri: container, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1' });

describe('moving a file to the Recycle Bin when trash/ holds a file of the user', () => {
  it('refuses, keeps the file where it is, and changes nothing in trash/', async () => {
    const pod = await seedWithUsersFileAtTrash();
    const trashBefore = pod.descendants(`${root}trash/`).sort();

    expect(await moveToRecycleBin(pod)).toEqual({ ok: false, reason: TRASH_NOT_RECYCLE_BIN });

    expect(pod.body(binary)).toBe(REPORT);
    expect(parseCatalog(pod.body(catalogUri) ?? '', catalogUri).map((row) => row.uri)).toEqual([index]);
    expect(pod.descendants(`${root}trash/`).sort()).toEqual(trashBefore);
    expect(pod.body(`${root}trash/trash`)).toBe(USERS_NOTES);
  });
});
