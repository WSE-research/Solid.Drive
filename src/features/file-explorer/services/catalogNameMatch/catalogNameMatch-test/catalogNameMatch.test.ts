import { describe, it, expect } from 'vitest';
import { entryHasFileName, findFileInFolder, findFolderInFolder } from '../catalogNameMatch-file/catalogNameMatch';
import type { CatalogEntry } from '@/types';

const folder = 'https://pod.example/docs/';

function entryAt(containerUri: string, binaryName: string, title: string): CatalogEntry {
  return {
    uri: `${containerUri}index.ttl`,
    conformsTo: '',
    title,
    description: '',
    modified: '',
    publisher: '',
    mediaType: 'text/plain',
    byteSize: 1,
    accessURL: `${containerUri}${binaryName}`,
  };
}

describe('entryHasFileName', () => {
  it('matches by the decoded stored file name when the title is different', () => {
    expect(entryHasFileName(entryAt(`${folder}My%20Report.txt/`, 'My%20Report.txt', 'Quarterly'), 'My Report.txt')).toBe(true);
  });

  it('matches a file in an old lower-case container by its stored file name', () => {
    expect(entryHasFileName(entryAt(`${folder}my-report.txt/`, 'My%20Report.txt', 'Quarterly'), 'My Report.txt')).toBe(true);
  });

  it('matches by title when the stored file name is different', () => {
    expect(entryHasFileName(entryAt(`${folder}x/`, 'other.txt', 'notes.txt'), 'notes.txt')).toBe(true);
  });

  it('does not match a name that differs only in case', () => {
    expect(entryHasFileName(entryAt(`${folder}Notes.txt/`, 'Notes.txt', 'Notes.txt'), 'notes.txt')).toBe(false);
  });

  it('uses a stored name such as "50%" unchanged when it cannot be decoded', () => {
    expect(entryHasFileName(entryAt(`${folder}odd/`, '50%', 'odd'), '50%')).toBe(true);
  });
});

describe('findFileInFolder', () => {
  const inDocs = entryAt(`${folder}my-report.txt/`, 'My%20Report.txt', 'My Report.txt');
  const inOther = entryAt('https://pod.example/other/notes.txt/', 'notes.txt', 'notes.txt');

  it('finds the file with that name in the given folder', () => {
    expect(findFileInFolder([inOther, inDocs], folder, 'My Report.txt')).toBe(inDocs);
  });

  it('ignores a file with the same name in another folder', () => {
    expect(findFileInFolder([inOther], folder, 'notes.txt')).toBeUndefined();
  });

  it('accepts the folder address without a trailing slash', () => {
    expect(findFileInFolder([inDocs], 'https://pod.example/docs', 'My Report.txt')).toBe(inDocs);
  });

  it('ignores a folder entry with the same name', () => {
    const folderRow = { ...inDocs, uri: `${folder}sub/`, title: 'sub', accessURL: '' };
    expect(findFileInFolder([folderRow], folder, 'sub')).toBeUndefined();
  });
});

describe('findFolderInFolder', () => {
  const folderTitles = new Map([
    [`${folder}my-photos/`, 'My Photos'],
    [`${folder}Plans/`, 'Plans'],
    ['https://pod.example/other/Notes/', 'Notes'],
  ]);

  it('finds a folder by its title when its container has an old lower-case name', () => {
    expect(findFolderInFolder(folderTitles, folder, 'My Photos')).toBe(`${folder}my-photos/`);
  });

  it('ignores a folder with the same name in another folder', () => {
    expect(findFolderInFolder(folderTitles, folder, 'Notes')).toBeUndefined();
  });

  it('does not match a name that differs only in case', () => {
    expect(findFolderInFolder(folderTitles, folder, 'plans')).toBeUndefined();
  });

  it('does not count the parent folder itself', () => {
    expect(findFolderInFolder(new Map([[folder, 'docs']]), folder, 'docs')).toBeUndefined();
  });
});
