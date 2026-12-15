import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { CatalogEntry } from '@/types';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import { useResourceDetails } from '../useResourceDetails-file/useResourceDetails';

vi.mock('@ldo/solid-react', () => ({
  useResource: () => ({
    uri: 'https://pod/app/folder/',
    children: () => [{ uri: 'a' }, { uri: 'b' }],
  }),
  useLdo: () => ({
    // The date the folder's own listing states; the reader accepts only literals.
    dataset: { match: () => [{ object: { termType: 'Literal', value: '2026-05-01T00:00:00Z' } }] },
  }),
}));
vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isSolidContainer: () => true,
}));

const fileEntry: CatalogEntry = {
  uri: 'https://pod/app/doc/index.ttl',
  conformsTo: 'https://schema.org/MediaObject',
  title: 'doc.pdf',
  description: 'a description',
  modified: '2026-04-01T00:00:00Z',
  publisher: 'https://owner/me',
  mediaType: 'application/pdf',
  byteSize: 12345,
  accessURL: 'https://pod/app/doc/binary',
};

const rowContext = { storageRootUri: 'https://pod/', webId: 'https://pod/profile/card#me', catalogUri: 'https://pod/catalog.ttl' };

describe('useResourceDetails', () => {
  it('returns null when no resource is selected', () => {
    const { result } = renderHook(() =>
      useResourceDetails({ selection: null, catalogByContainer: new Map(), rowContext }),
    );
    expect(result.current).toBeNull();
  });

  it('returns file details from the catalog when the selection is a file', () => {
    const selection: NonNullable<SelectedResource> = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    const map = new Map([['https://pod/app/doc/', fileEntry]]);
    const { result } = renderHook(() =>
      useResourceDetails({ selection, catalogByContainer: map, rowContext }),
    );
    expect(result.current).toMatchObject({
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
      metadataUri: 'https://pod/app/doc/index.ttl',
      catalogEntryUri: 'https://pod/app/doc/index.ttl',
      description: 'a description',
      mediaType: 'application/pdf',
      conformsTo: 'https://schema.org/MediaObject',
      byteSize: 12345,
      modified: '2026-04-01T00:00:00Z',
      binaryUri: 'https://pod/app/doc/binary',
      rowRefusal: null,
    });
  });

  it('falls back to the selection name when the catalog has no entry', () => {
    const selection: NonNullable<SelectedResource> = {
      kind: 'file',
      uri: 'https://pod/app/missing/',
      name: 'fallback-name.pdf',
    };
    const { result } = renderHook(() =>
      useResourceDetails({ selection, catalogByContainer: new Map(), rowContext }),
    );
    expect(result.current).toMatchObject({
      kind: 'file',
      name: 'fallback-name.pdf',
      catalogEntryUri: undefined,
      description: undefined,
      mediaType: undefined,
      byteSize: undefined,
    });
  });

  it('names no description document for a file without a catalog row, such as a plain file another app wrote', () => {
    const selection: NonNullable<SelectedResource> = {
      kind: 'file',
      uri: 'https://pod/notes/todo.txt',
      name: 'todo.txt',
    };
    const { result } = renderHook(() =>
      useResourceDetails({ selection, catalogByContainer: new Map([['https://pod/app/doc/', fileEntry]]), rowContext }),
    );
    expect(result.current).toMatchObject({ kind: 'file', uri: 'https://pod/notes/todo.txt', metadataUri: undefined });
  });

  it('returns folder details with item count when the selection is a folder', () => {
    const selection: NonNullable<SelectedResource> = {
      kind: 'folder',
      uri: 'https://pod/app/folder/',
      name: 'folder',
    };
    const { result } = renderHook(() =>
      useResourceDetails({ selection, catalogByContainer: new Map(), rowContext }),
    );
    expect(result.current).toMatchObject({
      kind: 'folder',
      uri: 'https://pod/app/folder/',
      name: 'folder',
      itemCount: 2,
      modified: '2026-05-01T00:00:00Z',
    });
  });

  it.each([
    ['the profile, found from the search results', 'https://pod/profile/card', 'https://pod/profile/card', 'profile'],
    ['a plain file in a folder', 'https://pod/private/diary.txt', 'https://pod/private/diary.txt', 'notInLayout'],
  ])('names no description document and no binary for a row that points at %s, and says why', (_label, selectionUri, rowUri, problem) => {
    const selection: NonNullable<SelectedResource> = { kind: 'file', uri: selectionUri, name: 'x' };
    const row = { ...fileEntry, uri: rowUri, accessURL: rowUri };
    const { result } = renderHook(() =>
      useResourceDetails({ selection, catalogByContainer: new Map([[selectionUri, row]]), rowContext }),
    );
    expect(result.current).toMatchObject({ kind: 'file', metadataUri: undefined, binaryUri: undefined, catalogEntryUri: rowUri, rowRefusal: problem });
  });

  it('reads no binary that a file row names outside the file\'s own container', () => {
    const selection: NonNullable<SelectedResource> = { kind: 'file', uri: 'https://pod/app/doc/', name: 'doc.pdf' };
    const row = { ...fileEntry, accessURL: 'https://pod/profile/card' };
    const { result } = renderHook(() =>
      useResourceDetails({ selection, catalogByContainer: new Map([['https://pod/app/doc/', row]]), rowContext }),
    );
    expect(result.current).toMatchObject({ metadataUri: 'https://pod/app/doc/index.ttl', binaryUri: undefined, rowRefusal: null });
  });
});
