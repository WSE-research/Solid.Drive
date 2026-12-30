import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mockFetch = vi.fn();
const mockProfileResource = { isLoading: () => false };
type ContactFacts = { storage: string[]; catalog?: string };
let mockProfileOverride: ContactFacts | null = null;
const defaultProfile: ContactFacts = {
  storage: ['https://contact.example/'],
  catalog: 'https://contact.example/catalog.ttl',
};
const mockUseProfileFacts = vi.fn((webId: string) => (webId ? mockProfileOverride ?? defaultProfile : undefined));
const loadedResourceUris: (string | undefined)[] = [];

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ fetch: mockFetch }),
  useResource: (uri: string | undefined) => {
    loadedResourceUris.push(uri);
    return mockProfileResource;
  },
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (webId: string) => mockUseProfileFacts(webId),
}));

const mockParseCatalog = vi.fn();
const FOLDER_CLASS = 'https://purl.org/solid-drive/catalog#Folder';
const LEGACY_FOLDER_CLASS = 'http://www.w3.org/ns/ldp#Container';
// Stands in for `readCatalog` with the parse stubbed: the same requests
// and outcomes (404 and 410 missing, another error or a rejected request
// unreadable, a rejected request or a 5xx also unreachable), and the rows
// `mockParseCatalog` gives for the body.
const readCatalogWithStubbedParse = async (uri: string, fetch: (url: string, init?: RequestInit) => Promise<Response>) => {
  const { CatalogReadError } = await vi.importActual<typeof import('@/infrastructure/solid/catalog')>('@/infrastructure/solid/catalog');
  const unreadable = (detail: string, unreachable: boolean) => ({
    exists: true,
    entries: [],
    failure: 'unreadable' as const,
    error: new CatalogReadError('unreadable', uri, `Could not read ${uri}: ${detail}`),
    ...(unreachable ? { unreachable: true } : {}),
  });
  let response: Response;
  try {
    response = await fetch(uri, { cache: 'no-store', headers: { Accept: 'text/turtle, application/ld+json;q=0.9, */*;q=0.1' } });
  } catch (cause) {
    return unreadable(String(cause), true);
  }
  if (response.status === 404 || response.status === 410) return { exists: false, entries: [], failure: null, error: null };
  if (!response.ok) return unreadable(`${response.status} ${response.statusText}`, response.status >= 500);
  return { exists: true, entries: mockParseCatalog(await response.text(), uri), failure: null, error: null };
};
vi.mock('@/infrastructure/solid/catalog', () => ({
  readCatalog: (uri: string, fetch: (url: string, init?: RequestInit) => Promise<Response>) => readCatalogWithStubbedParse(uri, fetch),
  isFolderEntry: (entry: { conformsTo: string }) =>
    entry.conformsTo === FOLDER_CLASS || entry.conformsTo === LEGACY_FOLDER_CLASS,
}));

const mockHasAccess = vi.fn();
const mockGetCandidateUris = vi.fn().mockReturnValue(['https://contact.example/my-solid-app/.shared-viewer.ttl']);
vi.mock('@/infrastructure/solid/sharedCatalog', () => ({
  getAppContainerUri: (root: string) => `${root}my-solid-app/`,
  getCandidateSharedCatalogUris: (...args: unknown[]) => mockGetCandidateUris(...args),
  toContainerUri: (uri: string) => uri.replace(/[^/]+$/, ''),
  hasAccess: (...args: unknown[]) => mockHasAccess(...args),
  isSharedCatalogFile: (name: string) => name.startsWith('.shared-') && name.endsWith('.ttl'),
}));

vi.mock('@/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config')>()),
  DEFAULT_FILE_TYPE_URI: 'http://schema.org/DigitalDocument',
  DEFAULT_CATALOG_FILENAME: 'catalog.ttl',
  SYSTEM_FILES: new Set(['catalog.ttl', 'robots.txt', 'README', '.acl', '.meta']),
}));

import {
  __resetSharedCatalogCacheForTests,
  useSharedCatalog,
} from '../useSharedCatalog-file/useSharedCatalog';

describe('useSharedCatalog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetSharedCatalogCacheForTests();
    mockProfileOverride = null;
    mockGetCandidateUris.mockReturnValue(['https://contact.example/my-solid-app/.shared-viewer.ttl']);
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('') });
    mockParseCatalog.mockReturnValue([]);
    mockHasAccess.mockResolvedValue(false);
  });

  it('exposes sharedEntries, typeGroups, resolvedCatalogUri, catalogAccessible, and isProfileLoading', () => {
    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );
    expect(result.current).toHaveProperty('sharedEntries');
    expect(result.current).toHaveProperty('typeGroups');
    expect(result.current).toHaveProperty('resolvedCatalogUri');
    expect(result.current).toHaveProperty('catalogAccessible');
    expect(result.current).toHaveProperty('isProfileLoading');
  });

  it('returns sharedEntries when the per-contact catalog is accessible and the file ACL still grants read', async () => {
    const entries = [{ uri: 'https://contact.example/files/photo/index.ttl', title: 'Photo', conformsTo: '' }];
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('turtle') });
    mockParseCatalog.mockReturnValue(entries);
    mockHasAccess.mockResolvedValue(true);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.length).toBeGreaterThan(0);
    });
    expect(result.current.catalogAccessible).toBe(true);
    expect(result.current.resolvedCatalogUri).toContain('.shared-viewer');
  });

  it('sets catalogAccessible when per-contact catalog returns empty entries', async () => {
    // Per-contact catalog accessible but empty
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('empty') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue([]);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.catalogAccessible).toBe(true);
    });
    expect(result.current.sharedEntries).toEqual([]);
  });

  it('hides internal shared-catalog helper files that appear in a contact catalog', async () => {
    const realEntry = { uri: 'https://contact.example/files/photo/index.ttl', title: 'Photo', conformsTo: '' };
    const helperEntry = {
      uri: 'https://contact.example/my-solid-app/.shared-https%3A%2F%2Fviewer.example%2Fprofile%2Fcard.ttl',
      title: 'Internal',
      conformsTo: '',
    };
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('per-viewer') });
    mockParseCatalog.mockReturnValue([realEntry, helperEntry]);
    mockHasAccess.mockResolvedValue(true);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Photo']);
    });
  });

  it('probes accessibility against entry.uri (the metadata index) — not the container — to avoid false negatives from servers that 404 on container HEAD', async () => {
    const entryUri = 'https://contact.example/files/photo/index.ttl';
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('per-viewer') });
    mockParseCatalog.mockReturnValue([{ uri: entryUri, title: 'Photo', conformsTo: '' }]);
    mockHasAccess.mockResolvedValue(true);

    renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(mockHasAccess).toHaveBeenCalled();
    });
    const probedUri = mockHasAccess.mock.calls[0][0];
    expect(probedUri).toBe(entryUri);
  });

  it('moves per-viewer catalog entries that are no longer accessible into typeGroups so the requester can re-request them', async () => {
    const perViewerEntries = [
      { uri: 'https://contact.example/files/granted/index.ttl', title: 'Granted', conformsTo: 'http://schema.org/ImageObject' },
      { uri: 'https://contact.example/files/revoked/index.ttl', title: 'Revoked', conformsTo: 'http://schema.org/ImageObject' },
    ];

    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('per-viewer') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(perViewerEntries);
    mockHasAccess.mockImplementation((uri: string) =>
      Promise.resolve(uri.includes('/granted/'))
    );

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Granted']);
    });
    const imageBucket = result.current.typeGroups.get('http://schema.org/ImageObject');
    expect(imageBucket?.map((entry) => entry.title)).toEqual(['Revoked']);
  });

  it('separates accessible entries into sharedEntries and browsable entries into typeGroups when the main catalog is available', async () => {
    const sharedEntries = [{ uri: 'https://contact.example/files/a/index.ttl', title: 'A', conformsTo: '' }];
    const mainEntries = [
      ...sharedEntries,
      { uri: 'https://contact.example/files/b/index.ttl', title: 'B', conformsTo: 'http://schema.org/ImageObject' },
      { uri: 'https://contact.example/files/c/index.ttl', title: 'C', conformsTo: '' },
    ];

    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('shared') });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockImplementation((_t: string, uri: string) => {
      if (uri.includes('.shared-viewer')) return sharedEntries;
      return mainEntries;
    });
    // A (per-viewer) and B (main) are accessible, C is not
    mockHasAccess.mockImplementation((uri: string) => {
      if (uri.includes('/a/') || uri.includes('/b/')) return Promise.resolve(true);
      return Promise.resolve(false);
    });

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      // A (from shared) + B (recovered from main)
      expect(result.current.sharedEntries.length).toBe(2);
    });
    expect(result.current.grantedEntries.map((entry) => entry.title)).toEqual(['A']);
    // C goes to type groups
    expect(result.current.typeGroups.size).toBe(1);
  });

  it('grantedEntries includes every per-viewer catalog entry regardless of hasAccess so revoked-but-still-listed shares stay visible in By-you', async () => {
    const perViewerEntries = [
      { uri: 'https://contact.example/files/granted/index.ttl', title: 'Granted', conformsTo: '' },
      { uri: 'https://contact.example/files/no-head/index.ttl', title: 'NoHead', conformsTo: '' },
    ];

    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('per-viewer') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(perViewerEntries);
    mockHasAccess.mockImplementation((uri: string) => Promise.resolve(uri.includes('/granted/')));

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.grantedEntries.length).toBe(2);
    });
    expect(result.current.grantedEntries.map((entry) => entry.title)).toEqual(['Granted', 'NoHead']);
  });

  it('grantedEntries is empty in the main-catalog fallback because nothing was explicitly granted', async () => {
    const mainEntries = [{ uri: 'https://contact.example/files/doc/index.ttl', title: 'Doc', conformsTo: '' }];

    mockHasAccess.mockResolvedValue(true);
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: false });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(mainEntries);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.length).toBe(1);
    });
    expect(result.current.grantedEntries).toEqual([]);
  });

  it('falls back to main catalog when per-contact catalogs fail', async () => {
    const mainEntries = [{ uri: 'https://contact.example/files/doc/index.ttl', title: 'Doc', conformsTo: '' }];

    mockHasAccess.mockResolvedValue(true);
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: false });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(mainEntries);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.length).toBe(1);
    });
    expect(result.current.catalogAccessible).toBe(true);
    expect(result.current.resolvedCatalogUri).toBe('https://contact.example/catalog.ttl');
  });

  it('main-catalog fallback puts inaccessible entries into typeGroups', async () => {
    const mainEntries = [
      { uri: 'https://contact.example/files/visible/index.ttl', title: 'Visible', conformsTo: 'http://schema.org/ImageObject' },
      { uri: 'https://contact.example/files/locked/index.ttl', title: 'Locked', conformsTo: 'http://schema.org/ImageObject' },
    ];

    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) return Promise.resolve({ ok: false });
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(mainEntries);
    mockHasAccess.mockImplementation((uri: string) => Promise.resolve(uri.includes('/visible/')));

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Visible']);
    });
    const imageBucket = result.current.typeGroups.get('http://schema.org/ImageObject');
    expect(imageBucket?.map((entry) => entry.title)).toEqual(['Locked']);
  });

  it('does not offer a contact\'s folders for request, only files', async () => {
    const mainEntries = [
      { uri: 'https://contact.example/', title: '', conformsTo: FOLDER_CLASS },
      { uri: 'https://contact.example/photos/', title: 'photos', conformsTo: FOLDER_CLASS },
      { uri: 'https://contact.example/old/', title: 'old', conformsTo: LEGACY_FOLDER_CLASS },
      { uri: 'https://contact.example/photos/locked/index.ttl', title: 'Locked', conformsTo: 'http://schema.org/ImageObject' },
    ];
    mockFetch.mockImplementation((url: string) => {
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(mainEntries);
    mockHasAccess.mockResolvedValue(false);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => expect(result.current.typeGroups.size).toBe(1));
    expect([...result.current.typeGroups.keys()]).toEqual(['http://schema.org/ImageObject']);
    expect(result.current.typeGroups.get('http://schema.org/ImageObject')?.map((entry) => entry.title)).toEqual(['Locked']);
  });

  describe("the contact's storage root and app folder", () => {
    const root = { uri: 'https://contact.example/', title: '', conformsTo: FOLDER_CLASS };
    const trips = { uri: 'https://contact.example/trips/', title: 'Trips', conformsTo: FOLDER_CLASS, parentUri: 'https://contact.example/' };
    const menu = { uri: 'https://contact.example/trips/menu/index.ttl', title: 'Menu', conformsTo: 'http://schema.org/ImageObject' };
    const serve = (rows: Record<string, unknown[]>) => {
      mockFetch.mockImplementation((url: string) =>
        Promise.resolve(url in rows ? { ok: true, text: () => Promise.resolve(url) } : { ok: false, status: 404 }));
      mockParseCatalog.mockImplementation((text: string) => rows[text] ?? []);
    };
    const render = () => renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me'));

    beforeEach(() => mockHasAccess.mockResolvedValue(true));

    it('is not listed from the main catalog next to the per-viewer catalog, and is not probed', async () => {
      serve({
        'https://contact.example/my-solid-app/.shared-viewer.ttl': [menu],
        'https://contact.example/catalog.ttl': [root, trips, menu],
      });
      const { result } = render();
      await waitFor(() => expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Menu', 'Trips']));
      expect(mockHasAccess).not.toHaveBeenCalledWith('https://contact.example/', expect.anything());
    });

    it('is not listed when only the main catalog can be read', async () => {
      serve({ 'https://contact.example/catalog.ttl': [root, trips, menu] });
      const { result } = render();
      await waitFor(() => expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Trips', 'Menu']));
      expect(result.current.catalogAccessible).toBe(true);
    });

    it('is not listed when the row spells the address in another form', async () => {
      const spelledOtherwise = { ...root, uri: 'https://CONTACT.example:443/' };
      serve({ 'https://contact.example/catalog.ttl': [spelledOtherwise, menu] });
      const { result } = render();
      await waitFor(() => expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Menu']));
    });

    it('is not listed among the granted entries of the per-viewer catalog', async () => {
      serve({ 'https://contact.example/my-solid-app/.shared-viewer.ttl': [root, menu] });
      const { result } = render();
      await waitFor(() => expect(result.current.grantedEntries.map((entry) => entry.title)).toEqual(['Menu']));
      expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Menu']);
    });

    it("is not listed, nor is the app's folder, whose files are", async () => {
      const appFolder = { uri: 'https://contact.example/my-solid-app/', title: 'my-solid-app', conformsTo: FOLDER_CLASS, parentUri: 'https://contact.example/' };
      const inApp = { uri: 'https://contact.example/my-solid-app/a.png/index.ttl', title: 'A', conformsTo: 'http://schema.org/ImageObject', parentUri: 'https://contact.example/my-solid-app/' };
      serve({ 'https://contact.example/catalog.ttl': [root, appFolder, inApp] });
      const { result } = render();
      await waitFor(() => expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['A']));
      expect(mockHasAccess).not.toHaveBeenCalledWith('https://contact.example/my-solid-app/', expect.anything());
    });

    it('keeps a row whose address is not a URL, since it cannot name the storage root', async () => {
      const odd = { uri: 'not a url', title: 'Odd', conformsTo: '' };
      serve({ 'https://contact.example/catalog.ttl': [root, odd] });
      const { result } = render();
      await waitFor(() => expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Odd']));
    });
  });

  it('returns empty when no catalogs are accessible', async () => {
    mockFetch.mockResolvedValue({ ok: false });

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });
    expect(result.current.sharedEntries).toEqual([]);
    expect(result.current.catalogAccessible).toBe(false);
  });

  it('falls back to main catalog when per-contact catalog fetch throws an error', async () => {
    const mainEntries = [{ uri: 'https://contact.example/files/doc/index.ttl', title: 'Doc', conformsTo: '' }];

    mockHasAccess.mockResolvedValue(true);
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.reject(new Error('network error'));
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(mainEntries);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.length).toBe(1);
    });
  });

  it('reports the contact unreachable when no catalog could be read because the requests failed', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'));

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.unreachable).toBe(true);
    expect(result.current.catalogAccessible).toBe(false);
    expect(result.current.sharedEntries).toEqual([]);
  });

  it('reports the contact unreachable when the server answers with a server error', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 503, statusText: 'Service Unavailable' });

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.unreachable).toBe(true);
  });

  it('does not report a contact unreachable who shares nothing with the viewer', async () => {
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(url.includes('.shared-viewer') ? { ok: false, status: 404 } : { ok: false, status: 403, statusText: 'Forbidden' }),
    );

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.unreachable).toBe(false);
  });

  it('does not report a contact unreachable whose catalog was read', async () => {
    mockFetch.mockImplementation((url: string) =>
      url.includes('.shared-viewer')
        ? Promise.resolve({ ok: true, text: () => Promise.resolve('per-viewer') })
        : Promise.reject(new TypeError('Failed to fetch')),
    );
    mockParseCatalog.mockReturnValue([{ uri: 'https://contact.example/files/photo/index.ttl', title: 'Photo', conformsTo: '' }]);
    mockHasAccess.mockResolvedValue(true);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => expect(result.current.sharedEntries).toHaveLength(1));
    expect(result.current.loaded).toBe(true);
    expect(result.current.unreachable).toBe(false);
  });

  it('is not loaded until the catalogs have been read', async () => {
    let answer: (response: unknown) => void = () => undefined;
    mockFetch.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    expect(result.current.loaded).toBe(false);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    answer({ ok: false, status: 404 });
    await waitFor(() => expect(result.current.loaded).toBe(true));
  });

  it('exposes isProfileLoading as a boolean derived from the profile resource state', () => {
    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );
    expect(typeof result.current.isProfileLoading).toBe('boolean');
  });

  it('ignores main catalog error and uses per-contact catalog when it is accessible', async () => {
  
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.reject(new Error('main catalog error'));
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue([]);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.catalogAccessible).toBe(true);
    });
  });

  it('returns empty entries when both per-contact and main catalog fetches throw', async () => {
    
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: false });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.reject(new Error('network error'));
      }
      return Promise.resolve({ ok: false });
    });

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });
    // Should end up in the final cleanup (cancelled = false)
    expect(result.current.catalogAccessible).toBe(false);
    expect(result.current.sharedEntries).toEqual([]);
  });

  it('returns empty sharedEntries and false catalogAccessible when main catalog returns not-ok in fallback path', async () => {
    // Per-contact catalogs all return not-ok, main catalog also not-ok
    mockFetch.mockResolvedValue({ ok: false });

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });
    expect(result.current.catalogAccessible).toBe(false);
    expect(result.current.resolvedCatalogUri).toBeNull();
  });

  it('returns catalogAccessible false when main catalog returns ok but has no entries in fallback path', async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: false });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('empty') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue([]);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });
    // Empty parsed entries → doesn't set catalogAccessible
    expect(result.current.catalogAccessible).toBe(false);
  });

  it('skips effect when both catalogUris and mainCatalogUri are empty', async () => {
    // Return empty catalog URIs and no catalog on profile
    mockGetCandidateUris.mockReturnValue([]);
    mockProfileOverride = {
      storage: ['https://contact.example/'],
    };


    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });
    // With empty catalogUris, the for loop is skipped, perContactAccessible stays false
    // Falls through to main catalog fallback
    expect(typeof result.current.catalogAccessible).toBe('boolean');
  });

  it('cleans up cancelled flag on unmount during per-contact catalog fetch', async () => {
    // Set up a fetch that never resolves immediately
    let resolveShared: ((value: unknown) => void) | null = null;
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return new Promise((resolve) => { resolveShared = resolve; });
      }
      return Promise.resolve({ ok: false });
    });

    const { unmount } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    // Unmount before the fetch resolves → cancelled = true
    unmount();

    // Now resolve the fetch — state updates should be skipped
    if (resolveShared) {
      (resolveShared as (value: unknown) => void)({ ok: true, text: () => Promise.resolve('turtle') });
    }

    // No error should be thrown — the cancelled check prevents setState after unmount
  });

  it('cleans up cancelled flag on unmount during main catalog access checks', async () => {
    const sharedEntries = [{ uri: 'https://contact.example/files/a/index.ttl', title: 'A', conformsTo: '' }];
    const mainEntries = [
      ...sharedEntries,
      { uri: 'https://contact.example/files/b/index.ttl', title: 'B', conformsTo: '' },
    ];

    let resolveAccessCheck: ((value: boolean) => void) | null = null;
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('.shared-viewer')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('shared') });
      }
      if (url === 'https://contact.example/catalog.ttl') {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockImplementation((_t: string, uri: string) => {
      if (uri.includes('.shared-viewer')) return sharedEntries;
      return mainEntries;
    });
    mockHasAccess.mockImplementation(() => new Promise((resolve) => { resolveAccessCheck = resolve; }));

    const { unmount } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    // Wait for shared catalog to be fetched
    await waitFor(() => {
      expect(mockHasAccess).toHaveBeenCalled();
    });

    // Unmount during access check
    unmount();

    // Resolve access check — should be ignored due to cancelled flag
    if (resolveAccessCheck) {
      (resolveAccessCheck as (value: boolean) => void)(true);
    }
  });

  it('uses storage fallback from profileDocUri when profile has no storage triple', async () => {
    // Profile with empty storage array → falls back to profileDocUri.replace(...)
    mockProfileOverride = {
      storage: [],
    };
    const mainEntries = [{ uri: 'https://contact.example/files/doc/index.ttl', title: 'Doc', conformsTo: '' }];

    mockHasAccess.mockResolvedValue(true);
    mockFetch.mockImplementation((url: string) => {
      // The fallback storageRoot is 'https://contact.example/' (from replacing /profile/card)
      // So catalog would be 'https://contact.example/catalog.ttl'
      if (url.includes('catalog.ttl')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve('main') });
      }
      return Promise.resolve({ ok: false });
    });
    mockParseCatalog.mockReturnValue(mainEntries);

    const { result } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    await waitFor(() => {
      expect(result.current.sharedEntries.length).toBe(1);
    });
    expect(result.current.catalogAccessible).toBe(true);
  });

  it('serves a second consumer from the module cache without re-fetching', async () => {
    const entries = [{ uri: 'https://contact.example/files/photo/index.ttl', title: 'Photo', conformsTo: '' }];
    mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('turtle') });
    mockParseCatalog.mockReturnValue(entries);
    mockHasAccess.mockResolvedValue(true);

    const { result: first } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );
    await waitFor(() => {
      expect(first.current.sharedEntries.length).toBeGreaterThan(0);
    });

    const fetchCountAfterFirst = mockFetch.mock.calls.length;

    const { result: second } = renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    expect(second.current.sharedEntries).toEqual(first.current.sharedEntries);
    expect(mockFetch.mock.calls.length).toBe(fetchCountAfterFirst);
  });

  it("loads the contact's profile under its document's address, the name its facts are read from", () => {
    loadedResourceUris.length = 0;
    renderHook(() =>
      useSharedCatalog('https://contact.example/#me', 'https://viewer.example/profile/card#me')
    );
    expect(loadedResourceUris).toContain('https://contact.example/');
    expect(loadedResourceUris).not.toContain('https://contact.example/#me');
  });

  it("takes the contact's storage root and catalog link from the contact's own profile facts", async () => {
    mockProfileOverride = {
      storage: ['https://contact.example/pod/'],
      catalog: 'https://contact.example/pod/custom-catalog.ttl',
    };
    mockGetCandidateUris.mockReturnValue([]);

    renderHook(() =>
      useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
    );

    expect(mockUseProfileFacts).toHaveBeenCalledWith('https://contact.example/profile/card#me');
    expect(mockGetCandidateUris).toHaveBeenCalledWith(
      'https://contact.example/pod/my-solid-app/',
      'https://viewer.example/profile/card#me',
    );
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('https://contact.example/pod/custom-catalog.ttl', expect.anything());
    });
  });

  describe('catalogs under the current name and under the names of earlier versions (#273)', () => {
    const CURRENT = 'https://contact.example/my-solid-app/.shared-current.ttl';
    const OLD = 'https://contact.example/my-solid-app/.shared-old.ttl';
    const MAIN = 'https://contact.example/catalog.ttl';
    const REPORT = { uri: 'https://contact.example/report/index.ttl', title: 'Report', conformsTo: 'http://schema.org/Report' };
    const PHOTO = { uri: 'https://contact.example/photo/index.ttl', title: 'Photo', conformsTo: 'http://schema.org/Photograph' };
    const NOTES = { uri: 'https://contact.example/notes/index.ttl', title: 'Notes', conformsTo: 'http://schema.org/DigitalDocument' };

    /** Serves each document from `rows`; a document not in it answers 404. */
    function serve(rows: Record<string, unknown[]>) {
      mockFetch.mockImplementation((url: string) =>
        Promise.resolve(url in rows
          ? { ok: true, status: 200, text: () => Promise.resolve(url) }
          : { ok: false, status: 404, statusText: 'Not Found' }),
      );
      mockParseCatalog.mockImplementation((text: string) => rows[text] ?? []);
    }

    beforeEach(() => {
      mockGetCandidateUris.mockReturnValue([CURRENT, OLD]);
      mockProfileOverride = { storage: ['https://contact.example/'], catalog: MAIN };
      mockHasAccess.mockImplementation((uri: string) => Promise.resolve(uri === REPORT.uri || uri === NOTES.uri));
    });

    it('uses the current catalog as soon as it exists, also when it is empty, and leaves the old one alone', async () => {
      serve({ [CURRENT]: [], [OLD]: [REPORT, PHOTO] });

      const { result } = renderHook(() =>
        useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
      );

      await waitFor(() => expect(result.current.catalogAccessible).toBe(true));
      expect(result.current.grantedEntries).toEqual([]);
      expect(result.current.sharedEntries).toEqual([]);
      expect(mockFetch.mock.calls.map(([url]) => url)).not.toContain(OLD);
    });

    it('lists every row of the current catalog, also one the viewer cannot open', async () => {
      serve({ [CURRENT]: [REPORT, PHOTO], [OLD]: [NOTES] });

      const { result } = renderHook(() =>
        useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
      );

      await waitFor(() => expect(result.current.grantedEntries).toHaveLength(2));
      expect(result.current.sharedEntries).toEqual([REPORT]);
      expect(result.current.resolvedCatalogUri).toBe(CURRENT);
    });

    it('reads an old catalog while the current one does not exist, and lists only the files the viewer can open', async () => {
      serve({ [OLD]: [REPORT, PHOTO] });

      const { result } = renderHook(() =>
        useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
      );

      await waitFor(() => expect(result.current.sharedEntries).toEqual([REPORT]));
      expect(result.current.grantedEntries).toEqual([REPORT]);
      expect([...result.current.typeGroups.values()].flat()).toEqual([]);
      expect(result.current.resolvedCatalogUri).toBe(OLD);
    });

    it('offers a row of an old catalog that the viewer cannot open only as the main catalog offers any other file', async () => {
      serve({ [OLD]: [REPORT, PHOTO], [MAIN]: [REPORT, PHOTO] });

      const { result } = renderHook(() =>
        useSharedCatalog('https://contact.example/profile/card#me', 'https://viewer.example/profile/card#me')
      );

      await waitFor(() => expect(result.current.sharedEntries).toEqual([REPORT]));
      expect(result.current.grantedEntries).toEqual([REPORT]);
      expect(result.current.typeGroups.get(PHOTO.conformsTo)).toEqual([PHOTO]);
    });
  });

  it('returns empty catalogUris and null mainCatalogUri when there is no contact WebID to derive a storage root from', () => {
    const { result } = renderHook(() =>
      useSharedCatalog('', 'https://viewer.example/profile/card#me')
    );

    // With both catalogUris=[] and mainCatalogUri=null, the effect early-returns (line 58)
    // No fetch should be called since the effect returns immediately
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.catalogAccessible).toBe(false);
    expect(result.current.sharedEntries).toEqual([]);
  });
});
