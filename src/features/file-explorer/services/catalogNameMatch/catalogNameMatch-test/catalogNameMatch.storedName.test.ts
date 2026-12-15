/**
 * A file row is matched by the name its binary is stored under, not by the
 * title a person typed for it, because the stored name is what decides which
 * container a new upload would need.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { entryHasFileName, findFileInFolder } from '../catalogNameMatch-file/catalogNameMatch';
import { childContainerUri, childResourceUri, resourceNameProblem } from '@/infrastructure/solid/resourceName';
import type { CatalogEntry } from '@/types';

const root = 'https://pod.example/';
const docs = `${root}docs/`;
const other = `${root}other/`;

/** A row as the current upload writes it: the container and the binary both carry the encoded name. */
function storedRow(folderUri: string, fileName: string, title: string): CatalogEntry {
  const containerUri = childContainerUri(folderUri, fileName);
  return rowWith(`${containerUri}index.ttl`, childResourceUri(containerUri, fileName), title);
}

function rowWith(uri: string, accessURL: string, title: string): CatalogEntry {
  return {
    uri,
    conformsTo: '',
    title,
    description: '',
    modified: '',
    publisher: '',
    mediaType: 'text/plain',
    byteSize: 1,
    accessURL,
  };
}

const awkwardNames = [
  'My Report.txt',
  'Track #1.mp3',
  'Why?.txt',
  '50% off.txt',
  'a&b+c;d:e.txt',
  'quote".txt',
  '<tag>.txt',
  '日本語.txt',
  'Отчёт.pdf',
  ' leading space.txt',
];

const storableName = fc
  .string({ unit: 'grapheme', minLength: 1 })
  .filter((name) => resourceNameProblem(name) === null);

describe('entryHasFileName', () => {
  it.each(awkwardNames)('matches a row whose binary is stored as %j', (name) => {
    expect(entryHasFileName(storedRow(docs, name, 'anything'), name)).toBe(true);
  });

  // A backslash cannot be stored, but a title can still hold one.
  it.each([...awkwardNames, 'back\\slash.txt'])('does not match a row that only carries %j as its title', (name) => {
    expect(entryHasFileName(storedRow(docs, 'budget-2024.xlsx', name), name)).toBe(false);
  });

  it('does not match a file called Budget against a row titled Budget that stores another file', () => {
    expect(entryHasFileName(storedRow(docs, 'budget-2024.xlsx', 'Budget'), 'Budget')).toBe(false);
  });

  it('matches a row in an old lower-case container by the name its binary is stored under', () => {
    const legacy = rowWith(`${docs}my-report.txt/index.ttl`, `${docs}my-report.txt/My%20Report.txt`, 'Quarterly');
    expect(entryHasFileName(legacy, 'My Report.txt')).toBe(true);
  });

  it('does not match an old lower-case container by its slug', () => {
    const legacy = rowWith(`${docs}my-report.txt/index.ttl`, `${docs}my-report.txt/My%20Report.txt`, 'Quarterly');
    expect(entryHasFileName(legacy, 'my-report.txt')).toBe(false);
  });

  it('treats names that differ only in case as different files', () => {
    expect(entryHasFileName(storedRow(docs, 'Notes.txt', 'notes.txt'), 'notes.txt')).toBe(false);
  });

  it.each(['', ' ', '   '])('never matches the name %j against a row that stores a file', (name) => {
    expect(entryHasFileName(storedRow(docs, 'notes.txt', name), name)).toBe(false);
  });

  it('falls back to the title for a row without an accessURL', () => {
    expect(entryHasFileName(rowWith(`${docs}budget/index.ttl`, '', 'Budget'), 'Budget')).toBe(true);
  });

  it('falls back to the title for a row whose accessURL names a container rather than a file', () => {
    expect(entryHasFileName(rowWith(`${docs}budget/index.ttl`, `${docs}budget/`, 'Budget'), 'Budget')).toBe(true);
  });
});

describe('findFileInFolder', () => {
  it.each(awkwardNames)('finds the row stored as %j in the same folder', (name) => {
    const row = storedRow(docs, name, name);
    expect(findFileInFolder([storedRow(other, name, name), row], docs, name)).toBe(row);
  });

  it('lets a file named Budget in next to a file titled Budget', () => {
    expect(findFileInFolder([storedRow(docs, 'budget-2024.xlsx', 'Budget')], docs, 'Budget')).toBeUndefined();
  });

  it('does not let one name block another in the same folder, whatever the row is titled', () => {
    fc.assert(
      fc.property(storableName, storableName, (storedName, newName) => {
        fc.pre(storedName !== newName);
        const titledLikeTheNewFile = storedRow(docs, storedName, newName);
        return findFileInFolder([titledLikeTheNewFile], docs, newName) === undefined;
      }),
    );
  });

  it('does not let a name block the same name in another folder', () => {
    fc.assert(
      fc.property(storableName, storableName, storableName, (folderA, folderB, name) => {
        fc.pre(folderA !== folderB);
        const row = storedRow(childContainerUri(root, folderA), name, name);
        return findFileInFolder([row], childContainerUri(root, folderB), name) === undefined;
      }),
    );
  });

  it('always finds a name already stored in the same folder', () => {
    fc.assert(
      fc.property(storableName, storableName, (name, title) => {
        const row = storedRow(docs, name, title);
        return findFileInFolder([row], docs, name) === row;
      }),
    );
  });
});
