import { describe, it, expect } from 'vitest';
import type { CatalogEntry } from '@/types';
import { RECENT_FOLDER_LIMIT, recentFolders } from '../HomeView-file/recentFolders';

const ROOT = 'https://alice.example/';
const FOLDER_CLASS = 'https://purl.org/solid-drive/catalog#Folder';

const row = (uri: string, modified: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  uri,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: '',
  description: '',
  modified,
  publisher: '',
  mediaType: '',
  byteSize: 0,
  accessURL: '',
  ...overrides,
});
const folderRow = (uri: string, title: string, modified: string): CatalogEntry =>
  row(uri, modified, { conformsTo: FOLDER_CLASS, title });
const fileRow = (parentUri: string, name: string, modified: string): CatalogEntry =>
  row(`${parentUri}${name}/index.ttl`, modified, { parentUri, title: name });

describe('recentFolders', () => {
  it('lists the own folders newest change first, named by their title', () => {
    const folders = [
      folderRow(`${ROOT}old/`, 'Old', '2026-01-01T00:00:00Z'),
      folderRow(`${ROOT}new/`, 'New', '2026-03-01T00:00:00Z'),
      folderRow(`${ROOT}mid/`, 'Mid', '2026-02-01T00:00:00Z'),
    ];
    expect(recentFolders({ files: [], folders, storageRootUri: ROOT }).map((folder) => folder.name)).toEqual(['New', 'Mid', 'Old']);
  });

  it('dates a folder by the newest change of itself and the files directly in it', () => {
    const folders = [
      folderRow(`${ROOT}a/`, 'A', '2026-01-01T00:00:00Z'),
      folderRow(`${ROOT}b/`, 'B', '2026-02-01T00:00:00Z'),
    ];
    const files = [fileRow(`${ROOT}a/`, 'report', '2026-04-01T00:00:00Z'), fileRow(`${ROOT}a/`, 'older', '2025-01-01T00:00:00Z')];
    const result = recentFolders({ files, folders, storageRootUri: ROOT });
    expect(result).toEqual([
      { uri: `${ROOT}a/`, name: 'A', modified: '2026-04-01T00:00:00Z' },
      { uri: `${ROOT}b/`, name: 'B', modified: '2026-02-01T00:00:00Z' },
    ]);
  });

  it('counts a folder that only file rows name as their parent, named by its address', () => {
    const files = [fileRow(`${ROOT}my%20photos/`, 'cat', '2026-05-01T00:00:00Z')];
    expect(recentFolders({ files, folders: [], storageRootUri: ROOT })).toEqual([
      { uri: `${ROOT}my%20photos/`, name: 'my photos', modified: '2026-05-01T00:00:00Z' },
    ]);
  });

  it('leaves out the storage root, the Recycle bin and what is in it, and anything outside the storage', () => {
    const folders = [
      folderRow(ROOT, 'Root', '2026-06-01T00:00:00Z'),
      folderRow(`${ROOT}trash/`, 'Trash', '2026-06-01T00:00:00Z'),
      folderRow(`${ROOT}trash/deleted/`, 'Deleted', '2026-06-01T00:00:00Z'),
      folderRow('https://bob.example/shared/', 'Bob', '2026-06-01T00:00:00Z'),
      folderRow(`${ROOT}kept/`, 'Kept', '2026-01-01T00:00:00Z'),
    ];
    const files = [fileRow(ROOT, 'top-level', '2026-06-01T00:00:00Z')];
    expect(recentFolders({ files, folders, storageRootUri: 'https://alice.example' }).map((folder) => folder.name)).toEqual(['Kept']);
  });

  it('puts folders without a known date last, ordered by name, and gives them no date', () => {
    const folders = [
      folderRow(`${ROOT}z/`, 'Zeta', ''),
      folderRow(`${ROOT}y/`, 'Ypsilon', 'not a date'),
      folderRow(`${ROOT}d/`, 'Dated', '2026-01-01T00:00:00Z'),
    ];
    expect(recentFolders({ files: [], folders, storageRootUri: ROOT })).toEqual([
      { uri: `${ROOT}d/`, name: 'Dated', modified: '2026-01-01T00:00:00Z' },
      { uri: `${ROOT}y/`, name: 'Ypsilon', modified: undefined },
      { uri: `${ROOT}z/`, name: 'Zeta', modified: undefined },
    ]);
  });

  it('keeps the title of the folder row when a file names the folder first', () => {
    const files = [fileRow(`${ROOT}docs/`, 'a', '2026-01-02T00:00:00Z')];
    const folders = [folderRow(`${ROOT}docs/`, 'Documents', '2026-01-01T00:00:00Z')];
    expect(recentFolders({ files, folders, storageRootUri: ROOT })[0].name).toBe('Documents');
  });

  it('shows at most eight folders, or the limit it is given', () => {
    const folders = Array.from({ length: 12 }, (_unused, index) =>
      folderRow(`${ROOT}f${index}/`, `F${index}`, new Date(Date.UTC(2026, 0, index + 1)).toISOString()),
    );
    expect(recentFolders({ files: [], folders, storageRootUri: ROOT })).toHaveLength(RECENT_FOLDER_LIMIT);
    expect(RECENT_FOLDER_LIMIT).toBe(8);
    expect(recentFolders({ files: [], folders, storageRootUri: ROOT }, 3).map((folder) => folder.name)).toEqual(['F11', 'F10', 'F9']);
  });

  it('lists nothing while the storage root is not known', () => {
    expect(recentFolders({ files: [], folders: [folderRow(`${ROOT}a/`, 'A', '2026-01-01T00:00:00Z')], storageRootUri: undefined })).toEqual([]);
  });
});
