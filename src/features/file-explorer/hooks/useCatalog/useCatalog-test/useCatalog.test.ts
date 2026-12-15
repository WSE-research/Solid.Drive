import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const mockFetch = vi.fn();
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ fetch: mockFetch }),
}));

const FOLDER_CLASS_URI = 'http://www.w3.org/ns/ldp#Container';
const mockReadCatalog = vi.fn();
vi.mock('@/infrastructure/solid/catalog', () => ({
  isFolderEntry: (entry: { conformsTo: string }) => entry.conformsTo === FOLDER_CLASS_URI,
  readCatalog: (...args: unknown[]) => mockReadCatalog(...args),
}));

vi.mock('@/infrastructure/solid/sharedCatalog', () => ({
  toContainerUri: (uri: string) => uri.replace(/index\.ttl$/, ''),
}));

import {
  __resetCatalogCacheForTests,
  useCatalog,
} from '../useCatalog-file/useCatalog';
import {
  __resetCatalogVersionsForTests,
  notifyCatalogChanged,
} from '@/shared/hooks/useCatalogVersion';

const CATALOG_URI = 'https://pod.example/catalog.ttl';

// `readCatalog` never throws; a catalog read completely reports failure: null.
const entries = (parsed: unknown[]) => ({ exists: true, entries: parsed, failure: null, error: null });

/** A read that settles only when the returned function is called with its result. */
function pendingRead(): { promise: Promise<unknown>; settle: (value: unknown) => void } {
  let settle: (value: unknown) => void = () => {};
  const promise = new Promise((resolve) => { settle = resolve; });
  return { promise, settle };
}

describe('useCatalog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetCatalogCacheForTests();
    __resetCatalogVersionsForTests();
    mockReadCatalog.mockResolvedValue(entries([]));
  });

  it('returns empty state when catalogUri is undefined', () => {
    const { result } = renderHook(() => useCatalog(undefined));
    expect(result.current.entries).toEqual([]);
    expect(result.current.containerUris).toEqual(new Set());
    expect(result.current.folderTitles).toEqual(new Map());
    expect(mockReadCatalog).not.toHaveBeenCalled();
  });

  it('puts folder entries in folderTitles and folderEntries, leaving them out of entries and containerUris', async () => {
    const reportEntryUri = 'https://pod.example/report/index.ttl';
    const folderUri = 'https://pod.example/documents/';
    const folderEntry = { uri: folderUri, title: 'Documents', conformsTo: FOLDER_CLASS_URI };
    mockReadCatalog.mockResolvedValue(entries([
      { uri: reportEntryUri, title: 'Report', conformsTo: '' },
      folderEntry,
    ]));
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    expect(result.current.entries).toEqual([{ uri: reportEntryUri, title: 'Report', conformsTo: '' }]);
    expect(result.current.containerUris).toEqual(new Set(['https://pod.example/report/']));
    expect(result.current.folderTitles).toEqual(new Map([[folderUri, 'Documents']]));
    // A caller that needs the full folder rows themselves, not just the
    // trimmed folderIndex shape, reads them from here (useTrashEntries,
    // since the trash catalog is flat and has no use for the split).
    expect(result.current.folderEntries).toEqual([folderEntry]);
  });

  it('keeps the same folderEntries array reference across re-renders when the catalog has not changed', async () => {
    mockReadCatalog.mockResolvedValue(entries([
      { uri: 'https://pod.example/documents/', title: 'Documents', conformsTo: FOLDER_CLASS_URI },
    ]));
    const { result, rerender } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.folderEntries).toHaveLength(1));
    const firstFolderEntries = result.current.folderEntries;

    rerender();
    expect(result.current.folderEntries).toBe(firstFolderEntries);
  });

  it('fetches the catalog and returns the parsed entries and containerUris', async () => {
    const reportEntryUri = 'https://pod.example/report/index.ttl';
    const invoiceEntryUri = 'https://pod.example/invoice/index.ttl';
    mockReadCatalog.mockResolvedValue(entries([
      { uri: reportEntryUri, title: 'Report' },
      { uri: invoiceEntryUri, title: 'Invoice' },
    ]));
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.entries).toHaveLength(2));
    expect(mockReadCatalog).toHaveBeenCalledWith(CATALOG_URI, mockFetch);
    expect(result.current.problem).toBeNull();
    expect(result.current.containerUris).toEqual(
      new Set(['https://pod.example/report/', 'https://pod.example/invoice/'])
    );
  });

  it('reports a catalog that could not be loaded as unreadable, instead of as an empty catalog', async () => {
    const error = new Error(`Could not read ${CATALOG_URI}: 500 Internal Server Error`);
    mockReadCatalog.mockResolvedValue({ exists: true, entries: [], failure: 'unreadable', error });
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.entries).toEqual([]);
    expect(result.current.containerUris).toEqual(new Set());
    expect(result.current.problem).toBe('unreadable');
    expect(result.current.error).toBe(error);
  });

  it('reports whether the catalog carries the Solid.Drive marker', async () => {
    mockReadCatalog.mockResolvedValue({ ...entries([]), marked: true });
    const { result: marked } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(marked.current.loading).toBe(false));
    expect(marked.current.marked).toBe(true);

    __resetCatalogCacheForTests();
    mockReadCatalog.mockResolvedValue({ ...entries([]), marked: false });
    const { result: earlier } = renderHook(() => useCatalog('https://pod.example/earlier/catalog.ttl'));
    await waitFor(() => expect(earlier.current.loading).toBe(false));
    expect(earlier.current.marked).toBe(false);
  });

  it('reports whether a catalog without the marker holds comments, also from the cache', async () => {
    mockReadCatalog.mockResolvedValue({ ...entries([]), marked: false, hasComments: true });
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.hasComments).toBe(true);

    const { result: second } = renderHook(() => useCatalog(CATALOG_URI));
    expect(second.current.hasComments).toBe(true);
  });

  it('reports a catalog as unmarked while it loads and when it cannot be loaded', async () => {
    const read = pendingRead();
    mockReadCatalog.mockReturnValue(read.promise);
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    expect(result.current.marked).toBe(false);
    await act(async () => { read.settle(Promise.reject(new Error('offline'))); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.marked).toBe(false);
  });

  it('reports no problem for a catalog that does not exist yet', async () => {
    mockReadCatalog.mockResolvedValue({ exists: false, entries: [], failure: null, error: null });
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.problem).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('does not update state after unmount', async () => {
    const read = pendingRead();
    mockReadCatalog.mockReturnValue(read.promise);
    const { result, unmount } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(mockReadCatalog).toHaveBeenCalled());
    unmount();
    read.settle(entries([{ uri: 'https://pod.example/report/index.ttl' }]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.entries).toEqual([]);
  });

  it('refetches when catalogUri changes', async () => {
    const OTHER_CATALOG_URI = 'https://pod.example/other.ttl';
    const { rerender } = renderHook(
      ({ currentCatalogUri }: { currentCatalogUri: string }) => useCatalog(currentCatalogUri),
      { initialProps: { currentCatalogUri: CATALOG_URI } },
    );
    await waitFor(() => expect(mockReadCatalog).toHaveBeenCalledWith(CATALOG_URI, mockFetch));
    rerender({ currentCatalogUri: OTHER_CATALOG_URI });
    await waitFor(() => expect(mockReadCatalog).toHaveBeenCalledWith(OTHER_CATALOG_URI, mockFetch));
  });

  it('exposes an error thrown while reading without crashing, as a catalog that could not be loaded', async () => {
    mockReadCatalog.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.entries).toEqual([]);
    expect(result.current.problem).toBe('unreadable');
  });

  it('wraps a non-Error thrown value into an Error before exposing it', async () => {
    mockReadCatalog.mockRejectedValue('plain string boom');
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.error?.message).toBe('plain string boom');
    expect(result.current.entries).toEqual([]);
  });

  it('surfaces a document that is not a catalog as an error, with no entries', async () => {
    mockReadCatalog.mockResolvedValue({
      exists: true,
      entries: [],
      failure: 'not-a-catalog',
      error: new Error(`${CATALOG_URI} is not a catalog: it contains invalid RDF.`),
    });
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.error?.message).toContain('not a catalog');
    expect(result.current.problem).toBe('not-a-catalog');
    expect(result.current.entries).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it('shows the entries recovered from a partially corrupted catalog alongside the error', async () => {
    const goodEntryUri = 'https://pod.example/report/index.ttl';
    mockReadCatalog.mockResolvedValue({
      exists: true,
      entries: [{ uri: goodEntryUri, title: 'Report', conformsTo: '' }],
      failure: 'damaged',
      error: new Error(`${CATALOG_URI} contains invalid RDF and could not be read completely.`),
    });
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    expect(result.current.entries).toEqual([{ uri: goodEntryUri, title: 'Report', conformsTo: '' }]);
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.problem).toBe('damaged');
  });

  it('reports loading as true while fetching and false once it settles', async () => {
    const read = pendingRead();
    mockReadCatalog.mockReturnValue(read.promise);
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.loading).toBe(true));
    read.settle(entries([]));
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('keeps serving the last-known entries while re-fetching the same catalog', async () => {
    mockReadCatalog.mockResolvedValueOnce(entries([
      { uri: 'https://pod.example/report/index.ttl', title: 'Report' },
    ]));
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));

    // A confirmed write elsewhere bumps the version and re-fetches the same
    // catalog. Hold that re-fetch open so we can inspect the mid-flight state.
    const refetch = pendingRead();
    mockReadCatalog.mockReturnValueOnce(refetch.promise);
    act(() => notifyCatalogChanged(CATALOG_URI));

    await waitFor(() => expect(result.current.loading).toBe(true));
    // The previous entries stay visible instead of flashing empty.
    expect(result.current.entries).toHaveLength(1);

    refetch.settle(entries([]));
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('keeps serving the last-known folder titles while re-fetching the same catalog', async () => {
    const folderUri = 'https://pod.example/documents/';
    // Returned on both the initial fetch and the refetch below, so the final
    // assertion confirms the titles are still correct, not just unchanged.
    mockReadCatalog.mockResolvedValue(entries([
      { uri: folderUri, title: 'Documents', conformsTo: FOLDER_CLASS_URI },
    ]));
    const { result } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.folderTitles).toEqual(new Map([[folderUri, 'Documents']])));

    const refetch = pendingRead();
    mockReadCatalog.mockReturnValueOnce(refetch.promise);
    act(() => notifyCatalogChanged(CATALOG_URI));

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.folderTitles).toEqual(new Map([[folderUri, 'Documents']]));

    refetch.settle(entries([{ uri: folderUri, title: 'Documents', conformsTo: FOLDER_CLASS_URI }]));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.folderTitles).toEqual(new Map([[folderUri, 'Documents']]));
  });

  it('does not re-fetch on its own — only catalogUri changing or notifyCatalogChanged does', async () => {
    mockReadCatalog.mockResolvedValueOnce(entries([
      { uri: 'https://pod.example/report/index.ttl', title: 'Report' },
    ]));
    const { result, rerender } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    const fetchCountAfterFirst = mockReadCatalog.mock.calls.length;

    // Plain re-renders (no catalogUri change, no notifyCatalogChanged) must
    // never trigger another fetch.
    rerender();
    rerender();
    rerender();
    expect(mockReadCatalog.mock.calls.length).toBe(fetchCountAfterFirst);
    expect(result.current.entries).toHaveLength(1);
  });

  it('serves a second hook instance from the cache instead of fetching again', async () => {
    mockReadCatalog.mockResolvedValue(entries([
      { uri: 'https://pod.example/report/index.ttl', title: 'Report' },
    ]));
    const { result: first } = renderHook(() => useCatalog(CATALOG_URI));
    await waitFor(() => expect(first.current.entries).toHaveLength(1));
    const fetchCountAfterFirst = mockReadCatalog.mock.calls.length;

    const { result: second } = renderHook(() => useCatalog(CATALOG_URI));
    expect(second.current.entries).toEqual(first.current.entries);
    expect(second.current.loading).toBe(false);
    expect(mockReadCatalog.mock.calls.length).toBe(fetchCountAfterFirst);
  });
});
