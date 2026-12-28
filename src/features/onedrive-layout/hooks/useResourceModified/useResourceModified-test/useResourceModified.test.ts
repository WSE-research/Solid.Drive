import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { Store, DataFactory } from 'n3';
import { RDF_NAMESPACES } from '@/config';

const { namedNode, literal, quad } = DataFactory;

const FOLDER_URI = 'https://pod.example/app/photos/';
const OTHER_DOC = 'https://other.example/profile';
const MODIFIED = namedNode(`${RDF_NAMESPACES.DCTERMS}modified`);

let store: Store;
const mockUseResource = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useResource: (uri: string | undefined) => mockUseResource(uri),
  useLdo: () => ({ dataset: store }),
}));

import { useResourceModified } from '../useResourceModified-file/useResourceModified';

describe('useResourceModified', () => {
  beforeEach(() => {
    store = new Store();
    mockUseResource.mockReset();
  });

  it('loads the resource and returns the date its own document states', () => {
    store.addQuad(quad(namedNode(FOLDER_URI), MODIFIED, literal('2026-05-01T12:00:00Z'), namedNode(FOLDER_URI)));

    const { result } = renderHook(() => useResourceModified(FOLDER_URI));

    expect(mockUseResource).toHaveBeenCalledWith(FOLDER_URI);
    expect(result.current).toBe('2026-05-01T12:00:00Z');
  });

  it('returns undefined while the resource has not been loaded', () => {
    const { result } = renderHook(() => useResourceModified(FOLDER_URI));
    expect(result.current).toBeUndefined();
  });

  it('does not use a date another loaded document states for the resource', () => {
    store.addQuad(quad(namedNode(FOLDER_URI), MODIFIED, literal('1999-01-01T00:00:00Z'), namedNode(OTHER_DOC)));

    const { result } = renderHook(() => useResourceModified(FOLDER_URI));

    expect(result.current).toBeUndefined();
  });

  it('returns undefined and loads nothing without a resource URI', () => {
    const { result } = renderHook(() => useResourceModified(undefined));
    expect(mockUseResource).toHaveBeenCalledWith(undefined);
    expect(result.current).toBeUndefined();
  });
});
