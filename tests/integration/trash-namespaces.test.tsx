/**
 * The Recycle Bin reads a tombstone in either trash namespace (soft-delete
 * specification 0.10.0, Section 9, M1 to M5): the namespace `https://w3id.org/trash#`
 * that Solid.Drive writes, and `https://purl.org/solid-drive/trash#`. A tombstone
 * that mixes them, or states a term in both, does not conform (M2): it is
 * listed, not restored, and can still be purged on request. Runs the real
 * soft delete, restore, purge, and catalog code on the in-memory pod, and
 * rewrites the stored tombstone as another client would have written it.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { Parser, Writer, DataFactory } from 'n3';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { softDeleteFolder } from '@/features/file-explorer/services/softDeleteFolder';
import { restoreTrashedFolder } from '@/features/file-explorer/services/restoreTrashedFolder';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import { appendFolderToCatalog, appendToCatalog, parseCatalog } from '@/infrastructure/solid/catalog';
import type { SharedEntry } from '@/types/sharing';
import type { CatalogEntry } from '@/types/catalog';

const owner = 'https://pod.example/profile/card#me';
let podFetch: typeof fetch;
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: owner }, fetch: (...args: Parameters<typeof fetch>) => podFetch(...args) }),
}));

let trashRows: CatalogEntry[] = [];
vi.mock('@/features/file-explorer/hooks/useCatalog', () => ({
  useCatalog: () => ({
    entries: trashRows.filter((row) => !row.uri.endsWith('/')),
    folderEntries: trashRows.filter((row) => row.uri.endsWith('/')),
    loading: false,
    error: null,
    problem: null,
  }),
}));
vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));
vi.mock('@/shared/hooks/useAclVersion', () => ({ notifyAclChanged: vi.fn() }));

import { useTrashEntries } from '@/features/file-explorer/hooks/useTrashEntries';

const root = 'https://pod.example/';
const catalogUri = `${root}catalog.ttl`;
const trashCatalogUri = `${root}trash/catalog.ttl`;
const trashItem = `${root}trash/item-1/`;
const tombstoneUri = `${trashItem}tombstone.ttl`;
const LEGACY = 'https://w3id.org/trash#';
const CURRENT = 'https://purl.org/solid-drive/trash#';
const DOCUMENT = 'http://schema.org/DigitalDocument';
const TERMS = ['kind', 'originalParent', 'originalCatalog', 'originalInstance'];

const container = `${root}docs/report.txt/`;
const binary = `${container}report.txt`;
const index = `${container}index.ttl`;
const folder = `${root}docs/`;
const folderFile = `${folder}a.txt/a.txt`;
const entry: SharedEntry = {
  metadataUri: index, binaryUri: binary, classUri: DOCUMENT, mediaType: 'text/plain', byteSize: 6,
  title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', parentUri: folder,
};

async function trashedFile(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(binary, 'report');
  pod.write(index, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendToCatalog({
    catalogUri, instanceUri: index, binaryUri: binary, classUri: DOCUMENT, parentUri: folder, mediaType: 'text/plain',
    byteSize: 6, title: 'report.txt', description: '', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner, fetch: pod.fetch,
  });
  const done = await softDeleteFile({ containerUri: container, storageRootUri: root, catalogUri, entry, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1' });
  expect(done).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

async function trashedFolder(): Promise<FakePod> {
  const pod = new FakePod(root);
  pod.write(folderFile, 'afile');
  pod.write(`${folder}a.txt/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
  await appendFolderToCatalog({ catalogUri, folderUri: folder, parentUri: root, title: 'docs', modified: '2026-01-01T00:00:00.000Z', publisherWebId: owner, fetch: pod.fetch });
  const done = await softDeleteFolder({ containerUri: folder, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch, uniqueSuffix: 'item-1' });
  expect(done).toEqual({ ok: true, trashItemContainerUri: trashItem });
  return pod;
}

/** Rewrites the stored tombstone; `namespaceOf` picks the namespace a trash term ends up in. */
function rewriteTombstone(pod: FakePod, namespaceOf: (term: string) => string, extra: Array<[string, string]> = []): void {
  const { namedNode, literal, quad } = DataFactory;
  const quads = new Parser({ baseIRI: tombstoneUri }).parse(pod.body(tombstoneUri)!).map((q) => {
    const term = TERMS.find((name) => q.predicate.value === `${LEGACY}${name}`);
    return term ? quad(q.subject, namedNode(`${namespaceOf(term)}${term}`), q.object) : q;
  });
  for (const [ns, term] of extra) quads.push(quad(namedNode(tombstoneUri), namedNode(`${ns}${term}`), literal('folder')));
  pod.write(tombstoneUri, new Writer().quadsToString(quads), 'text/turtle');
}

const restoreFolder = (pod: FakePod) => restoreTrashedFolder({ trashItemContainerUri: trashItem, storageRootUri: root, catalogUri, ownerWebId: owner, fetch: pod.fetch });

async function listBin(pod: FakePod) {
  podFetch = pod.fetch as typeof fetch;
  trashRows = parseCatalog(pod.body(trashCatalogUri)!, trashCatalogUri);
  const hook = renderHook(() => useTrashEntries(root, catalogUri));
  await waitFor(() => expect(hook.result.current.entries).toHaveLength(1));
  return hook.result.current;
}

describe('the Recycle Bin and the two trash namespaces', () => {
  it('writes a tombstone in the legacy namespace only', async () => {
    const pod = await trashedFile();
    const text = pod.body(tombstoneUri)!;
    expect(text).toContain(LEGACY);
    expect(text).not.toContain(CURRENT);
  });

  describe.each([
    ['legacy namespace', () => undefined],
    ['new namespace', (pod: FakePod) => rewriteTombstone(pod, () => CURRENT)],
  ])('an entry whose tombstone uses the %s', (_label, convert) => {
    it('lists a file and restores it to its place', async () => {
      const pod = await trashedFile();
      convert(pod);
      const bin = await listBin(pod);
      expect(bin.entries[0]).toMatchObject({ kind: 'file', containerUri: trashItem, tombstone: { kind: 'file', originalContainerUri: container, originalBinaryName: 'report.txt' } });

      const result = await bin.restore(bin.entries[0]);

      expect(result).toMatchObject({ ok: true, restoredContainerUri: container });
      expect(pod.body(binary)).toBe('report');
      expect(pod.has(tombstoneUri)).toBe(false);
    });

    it('lists a folder and restores it with its contents', async () => {
      const pod = await trashedFolder();
      convert(pod);
      const bin = await listBin(pod);
      expect(bin.entries[0]).toMatchObject({ kind: 'folder', tombstone: { kind: 'folder', originalContainerUri: folder } });

      const result = await bin.restore(bin.entries[0]);

      expect(result).toMatchObject({ ok: true, restoredContainerUri: folder });
      expect(pod.body(folderFile)).toBe('afile');
    });
  });

  it('does not rewrite a tombstone it reads in the new namespace', async () => {
    const pod = await trashedFile();
    rewriteTombstone(pod, () => CURRENT);
    const before = pod.body(tombstoneUri);
    await listBin(pod);
    expect(pod.body(tombstoneUri)).toBe(before);
  });

  describe.each([
    ['mixes the two namespaces', (pod: FakePod) => rewriteTombstone(pod, (term) => (term === 'originalParent' ? CURRENT : LEGACY))],
    ['states a term in both namespaces', (pod: FakePod) => rewriteTombstone(pod, () => LEGACY, [[CURRENT, 'kind']])],
  ])('an entry whose tombstone %s', (_label, corrupt) => {
    it('is listed, is not restored, and is purged on request', async () => {
      const pod = await trashedFile();
      corrupt(pod);
      const bin = await listBin(pod);
      expect(bin.entries[0]).toMatchObject({ containerUri: trashItem, tombstone: null });

      expect(await bin.restore(bin.entries[0])).toEqual({ ok: false, reason: 'missing-tombstone' });
      expect(pod.body(binary)).toBeUndefined();
      expect(pod.body(`${trashItem}payload`)).toBe('report');

      expect(await bin.purge(bin.entries[0])).toMatchObject({ ok: true });
      expect(pod.has(trashItem)).toBe(false);
      expect(parseCatalog(pod.body(trashCatalogUri) ?? '', trashCatalogUri)).toEqual([]);
    });
  });

  it('does not restore a trashed folder whose tombstone mixes the namespaces', async () => {
    const pod = await trashedFolder();
    rewriteTombstone(pod, (term) => (term === 'kind' ? CURRENT : LEGACY));
    const result = await restoreFolder(pod);
    expect(result).toEqual({ ok: false, reason: 'missing-tombstone' });
    expect(pod.has(folder)).toBe(false);
  });
});
