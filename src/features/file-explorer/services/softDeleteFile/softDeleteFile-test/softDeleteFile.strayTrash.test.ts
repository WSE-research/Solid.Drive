/**
 * A file is moved to the Recycle Bin only if the top-level `trash/`
 * belongs to the Recycle Bin. If it belongs to the user, or cannot be
 * read, the operation leaves the file and `trash/` unchanged. Tests
 * softDeleteFile with an in-memory Pod and the real copy, delete and
 * catalog code.
 */
import { describe, it, expect, vi } from 'vitest';
import { softDeleteFile } from '../softDeleteFile-file/softDeleteFile';
import { RECYCLE_BIN_UNAVAILABLE, TRASH_NOT_RECYCLE_BIN } from '@/features/file-explorer/services/resourceBoundaries';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { STRAY_TRASH_SHAPES } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/strayTrashShapes';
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
const DOCUMENT = 'http://schema.org/DigitalDocument';

const entry: SharedEntry = {
  metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: REPORT.length,
  title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: `${root}docs/`,
};

async function seedWithReport(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(binary, REPORT);
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: `${root}docs/`, mediaType: 'text/plain',
    byteSize: REPORT.length, title: 'report.txt', description: '', modified: entry.modified, publisherWebId: owner, fetch: pod.fetch,
  });
  return pod;
}

const moveToRecycleBin = (pod: FakePod) =>
  softDeleteFile({ containerUri: container, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1' });

const expectReportUntouched = (pod: FakePod) => {
  expect(pod.body(binary)).toBe(REPORT);
  expect(parseCatalog(pod.body(catalogUri) ?? '', catalogUri).map((row) => row.uri)).toEqual([index]);
};

describe('moving a file to the Recycle Bin when trash/ is not the Recycle Bin', () => {
  it.each(STRAY_TRASH_SHAPES)('refuses when trash/ holds $label, keeps the file, and changes nothing in trash/', async ({ seed }) => {
    const pod = await seedWithReport();
    await seed(pod, root, owner);
    const trashBefore = pod.descendants(`${root}trash/`).sort().map((url) => [url, pod.body(url)]);

    expect(await moveToRecycleBin(pod)).toEqual({ ok: false, reason: TRASH_NOT_RECYCLE_BIN });

    expectReportUntouched(pod);
    expect(pod.descendants(`${root}trash/`).sort().map((url) => [url, pod.body(url)])).toEqual(trashBefore);
  });

  it('accepts its own entries: a second file can follow the first into the Recycle Bin', async () => {
    const pod = await seedWithReport();
    const second = `${root}docs/notes.txt/`;
    pod.write(`${second}notes.txt`, 'the notes');
    pod.write(`${second}index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
    const secondEntry: SharedEntry = { ...entry, metadataUri: `${second}index.ttl`, binaryUri: `${second}notes.txt`, title: 'notes.txt' };
    // No uniqueSuffix: the entries get the names Solid.Drive gives them for real.
    const moveWithRealName = (containerUri: string, file: SharedEntry) =>
      softDeleteFile({ containerUri, storageRootUri: root, catalogUri, entry: file, ownerWebId: owner, fetch: pod.fetch });

    expect(await moveWithRealName(container, entry)).toMatchObject({ ok: true });
    expect(await moveWithRealName(second, secondEntry)).toMatchObject({ ok: true });

    const inTrash = expect.stringMatching(/^https:\/\/pod\.example\/trash\/[0-9a-f-]{36}\//);
    expect([...pod.urlsWithBody(REPORT), ...pod.urlsWithBody('the notes')]).toEqual([inTrash, inTrash]);
  });

  it('refuses with its own reason when trash/ cannot be read, and keeps the file', async () => {
    const pod = await seedWithReport();
    pod.intercept = (request) => (request.url === `${root}trash/` && request.method === 'GET' ? new Response(null, { status: 403 }) : undefined);

    expect(await moveToRecycleBin(pod)).toEqual({ ok: false, reason: RECYCLE_BIN_UNAVAILABLE });

    expectReportUntouched(pod);
    expect(pod.has(`${root}trash/`)).toBe(false);
  });
});
