import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { CatalogEntry } from '@/types';
import { FOLDER_CLASS_URI } from '@/infrastructure/solid/catalog';

const mockFetch = vi.fn();
vi.mock('@ldo/solid-react', () => ({ useSolidAuth: () => ({ fetch: mockFetch, session: {} }) }));

const catalog = { entries: [] as CatalogEntry[], folderEntries: [] as CatalogEntry[], loading: false };
const mockUseCatalog = vi.fn<(uri: string | undefined) => typeof catalog>(() => catalog);
vi.mock('@/features/file-explorer/hooks/useCatalog', () => ({
  useCatalog: (uri: string | undefined) => mockUseCatalog(uri),
}));

let contacts: string[] = [];
vi.mock('@/features/file-explorer/hooks/useContacts', () => ({ useContacts: () => contacts }));

const sharedByContact = new Map<string, CatalogEntry[]>();
const mockUseSharedCatalog = vi.fn<(contact: string, viewer: string) => { sharedEntries: CatalogEntry[] }>((contact) => ({
  sharedEntries: sharedByContact.get(contact) ?? [],
}));
vi.mock('@/features/file-explorer/hooks/useSharedCatalog', () => ({
  useSharedCatalog: (contact: string, viewer: string) => mockUseSharedCatalog(contact, viewer),
}));

import { StarredItemsSource, type StarredItemsState } from '../index';
import { __resetStarredVersionForTests, notifyStarsChanged } from '@/shared/hooks/useStarredVersion';
import { ALICE, APP, ROOT, starredValue } from './starredTestContext';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';

const BOB = 'https://bob.example/profile/card#me';

const row = (overrides: Partial<CatalogEntry>): CatalogEntry => ({
  uri: `${APP}report.pdf/index.ttl`,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: 'Report',
  description: '',
  modified: '2026-12-20T10:00:00.000Z',
  publisher: ALICE,
  mediaType: 'application/pdf',
  byteSize: 10,
  accessURL: `${APP}report.pdf/report.pdf`,
  ...overrides,
});

let latest: StarredItemsState | undefined;
const show = (state: StarredItemsState) => {
  latest = state;
  return (
    <ul data-loading={String(state.loading)}>
      {state.items.map((item) => (
        <li key={item.uri}>{item.name}</li>
      ))}
    </ul>
  );
};

const renderSource = (value = starredValue()) =>
  render(
    <StarredContext.Provider value={value}>
      <StarredItemsSource>{show}</StarredItemsSource>
    </StarredContext.Provider>,
  );

const response = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers });

beforeEach(() => {
  vi.clearAllMocks();
  __resetStarredVersionForTests();
  catalog.entries = [];
  catalog.folderEntries = [];
  catalog.loading = false;
  contacts = [];
  sharedByContact.clear();
  latest = undefined;
});

describe('StarredItemsSource', () => {
  it('gives no items and reads nothing outside a provider that can read stars', () => {
    renderSource(starredValue({ enabled: false }));
    expect(latest).toEqual({ items: [], loading: false });
    expect(mockUseCatalog).not.toHaveBeenCalled();
  });

  it('lists own starred files and folders from the catalog, without a check', () => {
    catalog.entries = [row({})];
    catalog.folderEntries = [row({ uri: `${APP}holidays/`, conformsTo: FOLDER_CLASS_URI, title: 'Holidays' })];
    renderSource(
      starredValue({
        stars: [
          { itemUri: `${APP}report.pdf/`, created: '2026-12-01T00:00:00.000Z' },
          { itemUri: `${APP}holidays/`, created: '2026-12-02T00:00:00.000Z' },
        ],
      }),
    );
    expect(mockUseCatalog).toHaveBeenCalledWith(`${APP}catalog.ttl`);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Holidays', 'Report']);
    expect(latest?.loading).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('is loading until the stars are read and the catalog has been read once', () => {
    const { rerender } = renderSource(starredValue({ loaded: false }));
    expect(latest?.loading).toBe(true);
    catalog.loading = true;
    rerender(
      <StarredContext.Provider value={starredValue()}>
        <StarredItemsSource>{show}</StarredItemsSource>
      </StarredContext.Provider>,
    );
    expect(latest?.loading).toBe(true);
  });

  it('checks an own item outside the catalog, and lists it only when it is there', async () => {
    mockFetch.mockImplementation(async (uri: string) =>
      uri === `${ROOT}photos/` ? response(200, { 'Last-Modified': 'Tue, 01 Dec 2026 10:00:00 GMT' }) : response(404),
    );
    renderSource(
      starredValue({
        stars: [
          { itemUri: `${ROOT}photos/`, created: '2026-12-01T00:00:00.000Z' },
          { itemUri: `${APP}gone.pdf/`, created: '2026-12-02T00:00:00.000Z' },
        ],
      }),
    );
    expect(latest?.loading).toBe(true);
    await waitFor(() => expect(latest?.loading).toBe(false));
    expect(mockFetch).toHaveBeenCalledWith(`${ROOT}photos/`, { method: 'HEAD', cache: 'no-store' });
    expect(latest?.items.map(({ name, modified }) => ({ name, modified }))).toEqual([
      { name: 'photos', modified: '2026-12-01T10:00:00.000Z' },
    ]);
  });

  it('keeps what an earlier check found when a later one fails, and checks again after a change', async () => {
    mockFetch.mockResolvedValueOnce(response(200));
    renderSource(starredValue({ stars: [{ itemUri: `${ROOT}notes.txt`, created: '2026-12-01T00:00:00.000Z' }] }));
    await waitFor(() => expect(screen.queryByText('notes.txt')).not.toBeNull());
    expect(latest?.items[0].modified).toBeUndefined();

    mockFetch.mockRejectedValueOnce(new TypeError('offline'));
    act(() => notifyStarsChanged());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(screen.getByText('notes.txt')).toBeInTheDocument();

    mockFetch.mockResolvedValueOnce(response(503));
    act(() => notifyStarsChanged());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3));
    expect(screen.getByText('notes.txt')).toBeInTheDocument();

    mockFetch.mockResolvedValueOnce(response(403));
    act(() => notifyStarsChanged());
    await waitFor(() => expect(screen.queryByText('notes.txt')).toBeNull());
  });

  it('leaves an own item out for now when its first check says nothing', async () => {
    mockFetch.mockResolvedValueOnce(response(500));
    renderSource(starredValue({ stars: [{ itemUri: `${ROOT}notes.txt`, created: '2026-12-01T00:00:00.000Z' }] }));
    await waitFor(() => expect(latest?.loading).toBe(false));
    expect(latest?.items).toEqual([]);
  });

  it('reads what each contact shares only when an item of someone else is starred', async () => {
    contacts = [BOB, ALICE];
    const shared = row({ uri: 'https://bob.example/my-solid-app/menu.png/index.ttl', title: 'Menu', publisher: BOB });
    sharedByContact.set(BOB, [shared]);

    const { unmount } = renderSource(starredValue({ stars: [{ itemUri: `${APP}x.pdf/`, created: '2026-12-01T00:00:00.000Z' }] }));
    expect(mockUseSharedCatalog).not.toHaveBeenCalled();
    unmount();
    mockFetch.mockResolvedValue(response(404));

    renderSource(
      starredValue({ stars: [{ itemUri: 'https://bob.example/my-solid-app/menu.png/', created: '2026-12-01T00:00:00.000Z' }] }),
    );
    await waitFor(() => expect(screen.queryByText('Menu')).not.toBeNull());
    expect(mockUseSharedCatalog).toHaveBeenCalledWith(BOB, ALICE);
    expect(mockUseSharedCatalog).not.toHaveBeenCalledWith(ALICE, ALICE);
    expect(latest?.items[0].sharedBy).toBe(BOB);
  });
});
