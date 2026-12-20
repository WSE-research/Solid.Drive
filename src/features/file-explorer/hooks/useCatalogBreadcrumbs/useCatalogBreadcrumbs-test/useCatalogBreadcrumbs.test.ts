import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ProfileFacts } from '@/infrastructure/solid/profileFacts';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key],
}));

const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError, showSuccess: vi.fn() }),
}));

const mockResolveCatalogUri = vi.fn<(...args: unknown[]) => string | undefined>(
  () => 'https://pod.example/catalog.ttl'
);
vi.mock('@/infrastructure/solid/catalog', () => ({
  resolveCatalogUri: (...args: unknown[]) => mockResolveCatalogUri(...args),
}));

const fileEntry = { uri: 'https://pod.example/report/index.ttl', title: 'Report' };
const useCatalogDefaults = () => ({
  entries: [fileEntry],
  containerUris: new Set(['https://pod.example/report/']),
  folderTitles: new Map<string, string>(),
  folderIndex: new Map(),
  loading: false,
  error: null,
  problem: null as 'unreadable' | 'damaged' | 'not-a-catalog' | null,
  marked: true,
  hasComments: false,
});
const mockUseCatalog = vi.fn(useCatalogDefaults);
vi.mock('@/features/file-explorer/hooks/useCatalog', () => ({
  useCatalog: () => mockUseCatalog(),
}));

const mockUseCatalogRootEntry = vi.fn<(...args: unknown[]) => 'pending' | 'succeeded' | 'failed'>(
  () => 'succeeded'
);
vi.mock('@/features/file-explorer/hooks/useCatalogRootEntry', () => ({
  useCatalogRootEntry: (...args: unknown[]) => mockUseCatalogRootEntry(...args),
}));

const folderBreadcrumbsDefaults = () => ({
  breadcrumbs: [{ label: 'My Pod', uri: 'https://pod.example/' }],
  error: null as { atUri: string } | null,
});
const mockUseFolderBreadcrumbs = vi.fn<(...args: unknown[]) => ReturnType<typeof folderBreadcrumbsDefaults>>(
  () => folderBreadcrumbsDefaults()
);
vi.mock('@/features/file-explorer/hooks/useFolderBreadcrumbs', () => ({
  useFolderBreadcrumbs: (...args: unknown[]) => mockUseFolderBreadcrumbs(...args),
}));

import { useCatalogBreadcrumbs } from '../useCatalogBreadcrumbs-file/useCatalogBreadcrumbs';

const storageRootUri = 'https://pod.example/';
const currentUri = 'https://pod.example/docs/';
const profileWith = (catalog: string | undefined, catalogOnWebId: boolean): ProfileFacts => ({
  webId: 'https://pod.example/profile/card#me',
  documentUri: 'https://pod.example/profile/card',
  knows: [],
  storage: [storageRootUri],
  catalog,
  catalogOnWebId,
});
const profile = profileWith('https://pod.example/catalog.ttl', true);

describe('useCatalogBreadcrumbs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveCatalogUri.mockReturnValue('https://pod.example/catalog.ttl');
    mockUseCatalog.mockImplementation(useCatalogDefaults);
    mockUseCatalogRootEntry.mockReturnValue('succeeded');
    mockUseFolderBreadcrumbs.mockImplementation(folderBreadcrumbsDefaults);
  });

  it('resolves catalogUri from resolveCatalogUri(profile, storageRootUri)', () => {
    const { result } = renderHook(() =>
      useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(mockResolveCatalogUri).toHaveBeenCalledWith(profile, storageRootUri);
    expect(result.current.catalogUri).toBe('https://pod.example/catalog.ttl');
  });

  it('reports profileHasCatalog from the profile\'s own catalog link', () => {
    const { result: withCatalog } = renderHook(() =>
      useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(withCatalog.current.profileHasCatalog).toBe(true);

    const { result: withoutCatalog } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: undefined, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(withoutCatalog.current.profileHasCatalog).toBe(false);
  });

  it('counts the old link on the profile document only when it names the catalog in use, so that the WebID link is written otherwise', () => {
    const { result: inUse } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: profileWith('https://pod.example/catalog.ttl', false), storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(inUse.current.profileHasCatalog).toBe(true);

    // resolveCatalogUri does not use a link outside the storage: the catalog in use is the default one.
    const { result: outside } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: profileWith('https://elsewhere.example/catalog.ttl', false), storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(outside.current.profileHasCatalog).toBe(false);
  });

  it('counts the old link on the profile document when it names the catalog in use in another spelling, so that no WebID link is written for it', () => {
    const { result: otherSpelling } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: profileWith('HTTPS://POD.example:443/catalog.ttl', false), storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(otherSpelling.current.profileHasCatalog).toBe(true);

    const { result: notAUrl } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: profileWith('catalog.ttl', false), storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(notAUrl.current.profileHasCatalog).toBe(false);
  });

  it('counts a link on the WebID wherever it points, so that the WebID does not get a second one', () => {
    const { result } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: profileWith('https://elsewhere.example/catalog.ttl', true), storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(result.current.profileHasCatalog).toBe(true);
  });

  it('passes through the entries from useCatalog, and names the own container of each file row', () => {
    const { result } = renderHook(() =>
      useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(result.current.catalogEntries).toEqual([fileEntry]);
    expect(result.current.catalogContainerUris).toEqual(new Set(['https://pod.example/report/']));
    expect(result.current.catalogFileRows).toEqual(new Map([['https://pod.example/report/', fileEntry]]));
  });

  it.each([
    ['a plain file in a folder, which leaves the folder a folder', 'https://pod.example/private/diary.txt'],
    ['the profile\'s container as a file', 'https://pod.example/profile/index.ttl'],
    ['a file in the Recycle bin', 'https://pod.example/trash/abc/index.ttl'],
    ['a file on another server', 'https://elsewhere.example/doc/index.ttl'],
  ])('names no file container for a row of another app for %s', (_label, rowUri) => {
    mockUseCatalog.mockImplementation(() => ({ ...useCatalogDefaults(), entries: [fileEntry, { uri: rowUri, title: 'x' }] }));
    const ownProfile = { webId: 'https://pod.example/profile/card#me' } as never;
    const { result } = renderHook(() =>
      useCatalogBreadcrumbs({ profile: ownProfile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(result.current.catalogContainerUris).toEqual(new Set(['https://pod.example/report/']));
  });

  it('treats the root as already present only once loading has settled and folderIndex has it', () => {
    mockUseCatalog.mockImplementation(() => ({
      ...useCatalogDefaults(),
      loading: false,
      folderIndex: new Map([[storageRootUri, { uri: storageRootUri, title: '', parentUri: '', conformsTo: '' }]]),
    }));
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockUseCatalogRootEntry).toHaveBeenCalledWith(
      'https://pod.example/catalog.ttl', storageRootUri, true,
    );
  });

  it('writes once more into a catalog an earlier version wrote, which lists the root but lacks the marker, so the write adds the marker', () => {
    mockUseCatalog.mockImplementation(() => ({
      ...useCatalogDefaults(),
      marked: false,
      folderIndex: new Map([[storageRootUri, { uri: storageRootUri, title: '', parentUri: '', conformsTo: '' }]]),
    }));
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockUseCatalogRootEntry).toHaveBeenCalledWith(
      'https://pod.example/catalog.ttl', storageRootUri, false,
    );
  });

  it('does not write into a catalog without the marker that lists the root and holds comments, so the marker waits for a write the owner starts', () => {
    mockUseCatalog.mockImplementation(() => ({
      ...useCatalogDefaults(),
      marked: false,
      hasComments: true,
      folderIndex: new Map([[storageRootUri, { uri: storageRootUri, title: '', parentUri: '', conformsTo: '' }]]),
    }));
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockUseCatalogRootEntry).toHaveBeenCalledWith(
      'https://pod.example/catalog.ttl', storageRootUri, true,
    );
  });

  it('still registers a missing root in a catalog with comments', () => {
    mockUseCatalog.mockImplementation(() => ({ ...useCatalogDefaults(), marked: false, hasComments: true }));
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockUseCatalogRootEntry).toHaveBeenCalledWith(
      'https://pod.example/catalog.ttl', storageRootUri, false,
    );
  });

  it('does not register the root while the catalog is still loading, even if folderIndex looks stale-populated', () => {
    mockUseCatalog.mockImplementation(() => ({
      ...useCatalogDefaults(),
      loading: true,
      folderIndex: new Map([[storageRootUri, { uri: storageRootUri, title: '', parentUri: '', conformsTo: '' }]]),
    }));
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    // No catalog address means no write: the root is registered only in a catalog that was read.
    expect(mockUseCatalogRootEntry).toHaveBeenCalledWith(undefined, storageRootUri, false);
  });

  it.each(['unreadable', 'damaged', 'not-a-catalog'] as const)(
    'does not register the root in a catalog that is %s, and passes the problem on for the view to show',
    (problem) => {
      mockUseCatalog.mockImplementation(() => ({ ...useCatalogDefaults(), problem }));
      const { result } = renderHook(() =>
        useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
      );
      expect(mockUseCatalogRootEntry).toHaveBeenCalledWith(undefined, storageRootUri, false);
      expect(result.current.catalogProblem).toBe(problem);
    },
  );

  it('keeps the root registration going while the same catalog is read again after a write', () => {
    const { rerender } = renderHook(() =>
      useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    mockUseCatalog.mockImplementation(() => ({ ...useCatalogDefaults(), loading: true }));
    mockUseCatalogRootEntry.mockClear();
    rerender();
    expect(mockUseCatalogRootEntry).toHaveBeenLastCalledWith('https://pod.example/catalog.ttl', storageRootUri, false);
  });

  it('reports no catalog problem for a catalog that was read completely', () => {
    mockUseCatalog.mockImplementation(() => ({ ...useCatalogDefaults(), problem: null }));
    const { result } = renderHook(() =>
      useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(mockUseCatalogRootEntry).toHaveBeenCalledWith('https://pod.example/catalog.ttl', storageRootUri, false);
    expect(result.current.catalogProblem).toBeNull();
  });

  it('marks rootEntryFailed for useFolderBreadcrumbs only when the root registration write failed', () => {
    mockUseCatalogRootEntry.mockReturnValue('failed');
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockUseFolderBreadcrumbs).toHaveBeenCalledWith(
      expect.objectContaining({ rootEntryFailed: true }),
    );
  });

  it('returns the breadcrumbs from useFolderBreadcrumbs unchanged', () => {
    const { result } = renderHook(() =>
      useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }),
    );
    expect(result.current.breadcrumbs).toEqual([{ label: 'My Pod', uri: storageRootUri }]);
  });

  it('shows an error toast naming the broken folder when useFolderBreadcrumbs reports one', () => {
    mockUseFolderBreadcrumbs.mockReturnValue({
      breadcrumbs: [{ label: 'My Pod', uri: storageRootUri }],
      error: { atUri: 'https://pod.example/docs/orphan/' },
    });
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockShowError).toHaveBeenCalledWith(
      expect.stringContaining('https://pod.example/docs/orphan/'),
    );
  });

  it('does not show a toast when there is no breadcrumb error', () => {
    renderHook(() => useCatalogBreadcrumbs({ profile, storageRootUri, currentUri, rootLabel: 'My Pod' }));
    expect(mockShowError).not.toHaveBeenCalled();
  });
});
