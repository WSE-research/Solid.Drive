import { describe, it, expect } from 'vitest';
import type { CatalogEntry } from '@/types';
import {
  entriesInFolder,
  folderTrail,
  folderUriOfEntry,
  isSameAddress,
  topLevelEntries,
} from '../SharedView-file/sharedFolders';

const FOLDER = 'https://purl.org/solid-drive/catalog#Folder';
const row = (uri: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  uri,
  conformsTo: FOLDER,
  title: '',
  description: '',
  modified: '',
  publisher: 'https://alice.example/profile/card#me',
  mediaType: '',
  byteSize: 0,
  accessURL: '',
  ...overrides,
});

describe('isSameAddress', () => {
  it('matches addresses written in another form, and a non-URL only as written', () => {
    expect(isSameAddress('https://ALICE.example:443/trips/', 'https://alice.example/trips/')).toBe(true);
    expect(isSameAddress('https://alice.example/trips/', 'https://alice.example/trips')).toBe(false);
    expect(isSameAddress('not a url', 'not a url')).toBe(true);
    expect(isSameAddress('not a url', 'https://alice.example/')).toBe(false);
  });
});

describe('folderUriOfEntry', () => {
  it("is the folder itself, also for a row that names the folder's index.ttl", () => {
    expect(folderUriOfEntry(row('https://alice.example/trips/'))).toBe('https://alice.example/trips/');
    expect(folderUriOfEntry(row('https://alice.example/trips/index.ttl'))).toBe('https://alice.example/trips/');
  });
});

describe('entriesInFolder', () => {
  it('keeps the rows whose parent is the folder, in any spelling, and no row without a parent', () => {
    const inside = row('https://alice.example/trips/menu/index.ttl', { parentUri: 'https://ALICE.example/trips/' });
    const deeper = row('https://alice.example/trips/rome/photo/index.ttl', { parentUri: 'https://alice.example/trips/rome/' });
    const orphan = row('https://alice.example/loose/index.ttl');
    expect(entriesInFolder([inside, deeper, orphan], 'https://alice.example/trips/')).toEqual([inside]);
  });
});

describe('folderTrail', () => {
  const trips = row('https://alice.example/trips/', { title: 'Trips', parentUri: 'https://alice.example/' });
  const rome = row('https://alice.example/trips/rome/', { parentUri: 'https://alice.example/trips/' });

  it('walks up to the outermost folder the rows list, naming an untitled one by its address', () => {
    expect(folderTrail([rome, trips], 'https://alice.example/trips/rome/')).toEqual([
      { uri: 'https://alice.example/trips/', title: 'Trips' },
      { uri: 'https://alice.example/trips/rome/', title: 'rome' },
    ]);
  });

  it('is empty when no folder row is the open folder, also when a file row has its address', () => {
    const file = row('https://alice.example/trips/', { conformsTo: 'http://schema.org/ImageObject' });
    expect(folderTrail([file], 'https://alice.example/trips/')).toEqual([]);
    expect(folderTrail([trips], 'https://alice.example/elsewhere/')).toEqual([]);
  });

  it('stops where rows name each other as parents in a circle', () => {
    const a = row('https://alice.example/a/', { title: 'A', parentUri: 'https://alice.example/b/' });
    const b = row('https://alice.example/b/', { title: 'B', parentUri: 'https://alice.example/a/' });
    expect(folderTrail([a, b], 'https://alice.example/a/').map((crumb) => crumb.title)).toEqual(['B', 'A']);
  });

  it('keeps at most 64 folders, the ones nearest the open folder', () => {
    const chain = Array.from({ length: 70 }, (_, index) =>
      row(`https://alice.example/${index}/`, { title: String(index), parentUri: index > 0 ? `https://alice.example/${index - 1}/` : undefined }),
    );
    const trail = folderTrail(chain, 'https://alice.example/69/');
    expect(trail).toHaveLength(64);
    expect(trail[0].title).toBe('6');
    expect(trail[63].title).toBe('69');
  });
});

describe('topLevelEntries', () => {
  const trips = row('https://alice.example/trips/', { title: 'Trips', parentUri: 'https://alice.example/' });
  const rome = row('https://alice.example/trips/rome/', { title: 'Rome', parentUri: 'https://ALICE.example/trips/' });
  const menu = row('https://alice.example/trips/menu/index.ttl', { title: 'Menu', conformsTo: 'http://schema.org/ImageObject', parentUri: 'https://alice.example/trips/' });
  const photo = row('https://alice.example/trips/rome/photo/index.ttl', { title: 'Photo', conformsTo: 'http://schema.org/ImageObject', parentUri: 'https://alice.example/trips/rome/' });
  const notes = row('https://alice.example/docs/notes/index.ttl', { title: 'Notes', conformsTo: 'http://schema.org/DigitalDocument', parentUri: 'https://alice.example/docs/' });
  const loose = row('https://alice.example/loose/index.ttl', { title: 'Loose', conformsTo: 'http://schema.org/DigitalDocument' });

  it('keeps a shared folder but not what is inside it, at any depth and in any spelling', () => {
    expect(topLevelEntries([trips, rome, menu, photo]).map((entry) => entry.title)).toEqual(['Trips']);
  });

  it('keeps a row whose parent folder is not listed, and a row without a parent', () => {
    expect(topLevelEntries([notes, loose, trips, menu]).map((entry) => entry.title)).toEqual(['Notes', 'Loose', 'Trips']);
  });

  it("takes a shared catalog's folder row, which names the folder's index.ttl, as the folder", () => {
    const granted = row('https://alice.example/trips/index.ttl', { title: 'Trips', parentUri: 'https://alice.example/' });
    expect(topLevelEntries([granted, menu]).map((entry) => entry.title)).toEqual(['Trips']);
  });

  it('does not take a file row for a folder', () => {
    const fileNamedLikeFolder = row('https://alice.example/trips/', { title: 'Trips file', conformsTo: 'http://schema.org/DigitalDocument' });
    expect(topLevelEntries([fileNamedLikeFolder, menu]).map((entry) => entry.title)).toEqual(['Trips file', 'Menu']);
  });
});
