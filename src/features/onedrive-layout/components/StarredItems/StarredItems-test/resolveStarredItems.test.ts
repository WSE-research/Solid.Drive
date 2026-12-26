import { describe, it, expect } from 'vitest';
import { FOLDER_CLASS_URI } from '@/infrastructure/solid/catalog';
import { getTrashContainerUri } from '@/infrastructure/solid/trashPaths';
import type { CatalogEntry } from '@/types';
import { resolveStarredItems, type StarProbe } from '../StarredItems-file/resolveStarredItems';

const ROOT = 'https://alice.example/';
const APP = `${ROOT}my-solid-app/`;
const BOB = 'https://bob.example/profile/card#me';

const row = (overrides: Partial<CatalogEntry>): CatalogEntry => ({
  uri: `${APP}report.pdf/index.ttl`,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: 'Report',
  description: '',
  modified: '2026-12-20T10:00:00.000Z',
  publisher: 'https://alice.example/profile/card#me',
  mediaType: 'application/pdf',
  byteSize: 10,
  accessURL: `${APP}report.pdf/report.pdf`,
  ...overrides,
});

const NONE = new Map<string, StarProbe>();
const NO_SHARES = new Map<string, readonly CatalogEntry[]>();

describe('resolveStarredItems', () => {
  it('lists an own file and an own folder through their catalog rows, newest star first', () => {
    const file = row({});
    const folder = row({ uri: `${APP}holidays/`, conformsTo: FOLDER_CLASS_URI, title: 'Holidays', modified: '' });
    const { items, unchecked } = resolveStarredItems({
      stars: [
        { itemUri: `${APP}report.pdf/`, created: '2026-12-01T10:00:00.000Z' },
        { itemUri: `${APP}holidays/`, created: '2026-12-02T10:00:00.000Z' },
      ],
      storageRootUri: ROOT,
      ownRows: [file, folder],
      probes: NONE,
      shared: NO_SHARES,
    });
    expect(unchecked).toEqual([]);
    expect(items).toEqual([
      {
        uri: `${APP}holidays/`,
        kind: 'folder',
        name: 'Holidays',
        modified: undefined,
        starredAt: '2026-12-02T10:00:00.000Z',
        sharedBy: undefined,
        row: folder,
      },
      {
        uri: `${APP}report.pdf/`,
        kind: 'file',
        name: 'Report',
        modified: '2026-12-20T10:00:00.000Z',
        starredAt: '2026-12-01T10:00:00.000Z',
        sharedBy: undefined,
        row: file,
      },
    ]);
  });

  it('names an untitled row after its address, and sorts equal dates by name', () => {
    const { items } = resolveStarredItems({
      stars: [
        { itemUri: `${APP}b%20file.pdf/`, created: '2026-12-01T10:00:00.000Z' },
        { itemUri: `${APP}a.pdf/`, created: '2026-12-01T10:00:00.000Z' },
      ],
      storageRootUri: ROOT,
      ownRows: [row({ uri: `${APP}b%20file.pdf/index.ttl`, title: '' }), row({ uri: `${APP}a.pdf/index.ttl`, title: 'A' })],
      probes: NONE,
      shared: NO_SHARES,
    });
    expect(items.map((item) => item.name)).toEqual(['A', 'b file.pdf']);
  });

  it('hides an own file that is in the Recycle Bin and anything in the bin itself', () => {
    const { items, unchecked } = resolveStarredItems({
      stars: [
        { itemUri: `${APP}report.pdf/`, created: '2026-12-01T10:00:00.000Z' },
        { itemUri: `${getTrashContainerUri(ROOT)}abc/`, created: '2026-12-01T10:00:00.000Z' },
      ],
      storageRootUri: ROOT,
      ownRows: [],
      probes: new Map([[`${APP}report.pdf/`, { found: false }]]),
      shared: NO_SHARES,
    });
    expect(items).toEqual([]);
    expect(unchecked).toEqual([]);
  });

  it('asks to check an own item that is not in the catalog, and lists it once the check found it', () => {
    const stars = [
      { itemUri: `${ROOT}photos/`, created: '2026-12-03T10:00:00.000Z' },
      { itemUri: `${ROOT}notes.txt`, created: undefined as unknown as string },
    ];
    const first = resolveStarredItems({ stars, storageRootUri: ROOT, ownRows: [], probes: NONE, shared: NO_SHARES });
    expect(first.items).toEqual([]);
    expect(first.unchecked).toEqual([`${ROOT}photos/`, `${ROOT}notes.txt`]);

    const probes = new Map<string, StarProbe>([
      [`${ROOT}photos/`, { found: true, modified: '2026-12-10T10:00:00.000Z' }],
      [`${ROOT}notes.txt`, { found: true, modified: undefined }],
    ]);
    const second = resolveStarredItems({ stars, storageRootUri: ROOT, ownRows: [], probes, shared: NO_SHARES });
    expect(second.unchecked).toEqual([]);
    expect(second.items.map(({ uri, kind, name, modified, row: catalogRow }) => ({ uri, kind, name, modified, catalogRow }))).toEqual([
      { uri: `${ROOT}photos/`, kind: 'folder', name: 'photos', modified: '2026-12-10T10:00:00.000Z', catalogRow: undefined },
      { uri: `${ROOT}notes.txt`, kind: 'file', name: 'notes.txt', modified: undefined, catalogRow: undefined },
    ]);
  });

  it('lists an item a contact shares while the user can open it, and hides it, keeping the star, when not', () => {
    const shared = row({ uri: 'https://bob.example/my-solid-app/menu.png/index.ttl', title: 'Menu', publisher: BOB });
    const star = { itemUri: 'https://bob.example/my-solid-app/menu.png/', created: '2026-12-01T10:00:00.000Z' };
    const visible = resolveStarredItems({
      stars: [star],
      storageRootUri: ROOT,
      ownRows: [],
      probes: NONE,
      shared: new Map([
        [BOB, [shared]],
        ['https://carol.example/profile/card#me', [shared]],
      ]),
    });
    expect(visible.items).toEqual([
      { uri: star.itemUri, kind: 'file', name: 'Menu', modified: shared.modified, starredAt: star.created, sharedBy: BOB, row: shared },
    ]);
    const gone = resolveStarredItems({ stars: [star], storageRootUri: ROOT, ownRows: [], probes: NONE, shared: new Map([[BOB, []]]) });
    expect(gone).toEqual({ items: [], unchecked: [] });
  });

  it('treats every star as someone else\'s while the storage root is unknown', () => {
    const { items, unchecked } = resolveStarredItems({
      stars: [{ itemUri: `${APP}report.pdf/`, created: '2026-12-01T10:00:00.000Z' }],
      storageRootUri: undefined,
      ownRows: [row({})],
      probes: NONE,
      shared: NO_SHARES,
    });
    expect(items).toEqual([]);
    expect(unchecked).toEqual([]);
  });
});
