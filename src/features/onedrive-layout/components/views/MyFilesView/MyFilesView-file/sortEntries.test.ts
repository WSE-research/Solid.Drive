import { describe, it, expect } from 'vitest';
import type { CatalogEntry } from '@/types';
import type { SortState } from '@/features/onedrive-layout/hooks/useMyFilesSort';
import { sortEntries } from './sortEntries';
import type { SortableEntry } from './sortEntries';

const folder = (uri: string): SortableEntry => ({
  kind: 'folder',
  uri,
  displayName: decodeURIComponent(uri.replace(/\/$/, '').split('/').pop() ?? ''),
  catalogEntry: undefined,
});

const fileFromCatalog = (
  uri: string,
  entry: Partial<CatalogEntry>,
): SortableEntry => ({
  kind: 'file',
  uri,
  displayName: entry.title ?? '',
  catalogEntry: {
    uri,
    conformsTo: '',
    title: '',
    description: '',
    modified: '',
    publisher: '',
    mediaType: '',
    byteSize: 0,
    accessURL: '',
    ...entry,
  } as CatalogEntry,
});

const sortAsc: SortState = { key: 'name', direction: 'asc' };
const sortDesc: SortState = { key: 'name', direction: 'desc' };

describe('sortEntries', () => {
  it('sorts folders alphabetically asc by default', () => {
    const result = sortEntries(
      [folder('https://x/c/'), folder('https://x/a/'), folder('https://x/b/')],
      sortAsc,
    );
    expect(result.map((e) => e.displayName)).toEqual(['a', 'b', 'c']);
  });

  it('reverses order when direction is desc', () => {
    const result = sortEntries(
      [folder('https://x/a/'), folder('https://x/b/')],
      sortDesc,
    );
    expect(result.map((e) => e.displayName)).toEqual(['b', 'a']);
  });

  it('places folders before files regardless of sort key', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/file/', { title: 'aaa.pdf' }),
        folder('https://x/zfolder/'),
      ],
      sortAsc,
    );
    expect(result.map((e) => e.kind)).toEqual(['folder', 'file']);
  });

  it('sorts files by modified asc', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/c/', {
          title: 'c',
          modified: '2026-03-01T00:00:00Z',
        }),
        fileFromCatalog('https://x/a/', {
          title: 'a',
          modified: '2026-01-01T00:00:00Z',
        }),
        fileFromCatalog('https://x/b/', {
          title: 'b',
          modified: '2026-02-01T00:00:00Z',
        }),
      ],
      { key: 'modified', direction: 'asc' },
    );
    expect(result.map((e) => e.displayName)).toEqual(['a', 'b', 'c']);
  });

  it('sorts files by size desc', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/a/', { title: 'a', byteSize: 100 }),
        fileFromCatalog('https://x/b/', { title: 'b', byteSize: 9000 }),
        fileFromCatalog('https://x/c/', { title: 'c', byteSize: 500 }),
      ],
      { key: 'size', direction: 'desc' },
    );
    expect(result.map((e) => e.displayName)).toEqual(['b', 'c', 'a']);
  });

  it('places entries with missing modified at the end of their group', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/a/', {
          title: 'a',
          modified: '2026-01-01T00:00:00Z',
        }),
        fileFromCatalog('https://x/b/', { title: 'b' }), // no modified
        fileFromCatalog('https://x/c/', {
          title: 'c',
          modified: '2026-03-01T00:00:00Z',
        }),
      ],
      { key: 'modified', direction: 'asc' },
    );
    expect(result.map((e) => e.displayName)).toEqual(['a', 'c', 'b']);
  });

  it('treats two entries with both undefined modified as equal (preserves input order)', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/c/', { title: 'c' }),
        fileFromCatalog('https://x/a/', { title: 'a' }),
      ],
      { key: 'modified', direction: 'asc' },
    );
    expect(result.map((e) => e.displayName)).toEqual(['c', 'a']);
  });

  it('treats two folders with both undefined byteSize as equal (preserves input order)', () => {
    const result = sortEntries(
      [
        folder('https://x/c/'),
        folder('https://x/a/'),
      ],
      { key: 'size', direction: 'asc' },
    );
    expect(result.map((e) => e.displayName)).toEqual(['c', 'a']);
  });

  it('sort by sharing currently does not reorder (sharing kind is private until row resolves)', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/c/', { title: 'c' }),
        fileFromCatalog('https://x/a/', { title: 'a' }),
      ],
      { key: 'sharing', direction: 'asc' },
    );
    // All sharing kinds are unknown at sort time → keep original order
    expect(result.map((e) => e.displayName)).toEqual(['c', 'a']);
  });

  it('sorts names naturally so file2 comes before file10', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/10/', { title: 'file10.txt' }),
        fileFromCatalog('https://x/2/', { title: 'file2.txt' }),
        fileFromCatalog('https://x/1/', { title: 'file1.txt' }),
      ],
      sortAsc,
    );
    expect(result.map((e) => e.displayName)).toEqual(['file1.txt', 'file2.txt', 'file10.txt']);
  });

  it('ignores case and sorts umlauts with their base letter in German', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/z/', { title: 'Zebra' }),
        fileFromCatalog('https://x/o/', { title: 'Österreich' }),
        fileFromCatalog('https://x/p/', { title: 'paul' }),
        fileFromCatalog('https://x/a/', { title: 'apfel' }),
      ],
      sortAsc,
      'de',
    );
    expect(result.map((e) => e.displayName)).toEqual(['apfel', 'Österreich', 'paul', 'Zebra']);
  });

  it('keeps equal names in input order in both directions', () => {
    const entries = [
      fileFromCatalog('https://x/1/', { title: 'Same' }),
      fileFromCatalog('https://x/2/', { title: 'same' }),
      fileFromCatalog('https://x/3/', { title: 'SAME' }),
    ];
    expect(sortEntries(entries, sortAsc).map((e) => e.uri)).toEqual(entries.map((e) => e.uri));
    expect(sortEntries(entries, sortDesc).map((e) => e.uri)).toEqual(entries.map((e) => e.uri));
  });

  it('keeps folders before files when descending', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/f/', { title: 'zzz.pdf' }),
        folder('https://x/a/'),
        folder('https://x/b/'),
      ],
      sortDesc,
    );
    expect(result.map((e) => e.displayName)).toEqual(['b', 'a', 'zzz.pdf']);
  });

  it('puts entries without a size after the others ascending and before them descending', () => {
    const big = fileFromCatalog('https://x/big/', { title: 'big', byteSize: 9 });
    const noSize = fileFromCatalog('https://x/none/', { title: 'none' });
    delete (noSize.catalogEntry as Partial<CatalogEntry>).byteSize;
    const all = [noSize, big];
    expect(sortEntries(all, { key: 'size', direction: 'asc' }).map((e) => e.displayName)).toEqual(['big', 'none']);
    expect(sortEntries(all, { key: 'size', direction: 'desc' }).map((e) => e.displayName)).toEqual(['none', 'big']);
  });

  it('treats an unparsable modified date as missing', () => {
    const result = sortEntries(
      [
        fileFromCatalog('https://x/bad/', { title: 'bad', modified: 'not a date' }),
        fileFromCatalog('https://x/ok/', { title: 'ok', modified: '2026-01-01T00:00:00Z' }),
      ],
      { key: 'modified', direction: 'asc' },
    );
    expect(result.map((e) => e.displayName)).toEqual(['ok', 'bad']);
  });

  it('does not mutate its input', () => {
    const entries = [folder('https://x/b/'), folder('https://x/a/')];
    sortEntries(entries, sortAsc);
    expect(entries.map((e) => e.displayName)).toEqual(['b', 'a']);
  });
});
