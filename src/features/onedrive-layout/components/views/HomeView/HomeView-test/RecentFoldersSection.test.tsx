import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { CatalogEntry } from '@/types';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string | { defaultValue: string; date: string }) =>
    typeof fallback === 'string' ? fallback : fallback.defaultValue.replace('{{date}}', fallback.date),
}));

const mockSetView = vi.fn();
vi.mock('@/features/onedrive-layout/hooks/useViewParam', () => ({
  useViewParam: () => ['recent', mockSetView],
}));

vi.mock('@/features/onedrive-layout/components/StarMark', () => ({
  StarMark: ({ itemUri }: { itemUri: string }) => <span data-testid="star-mark" data-uri={itemUri} />,
}));

const catalog: {
  entries: CatalogEntry[] | undefined;
  folderEntries: CatalogEntry[] | undefined;
  loading: boolean;
  problem: string | undefined;
} = { entries: [], folderEntries: [], loading: false, problem: undefined };
const mockUseCatalog = vi.fn();
vi.mock('@/features/file-explorer/hooks/useCatalog', () => ({
  useCatalog: (uri: string | undefined) => {
    mockUseCatalog(uri);
    return catalog;
  },
}));

import { RecentFoldersSection } from '../HomeView-file/RecentFoldersSection';

const ROOT = 'https://alice.example/';
const CATALOG = `${ROOT}catalog.ttl`;

const folderRow = (name: string, modified: string): CatalogEntry => ({
  uri: `${ROOT}${name}/`,
  conformsTo: 'https://purl.org/solid-drive/catalog#Folder',
  title: name,
  description: '',
  modified,
  publisher: '',
  mediaType: '',
  byteSize: 0,
  accessURL: '',
  parentUri: ROOT,
});

const renderSection = (onOpenFolder = vi.fn(), uris: { storageRootUri?: string; catalogUri?: string } = { storageRootUri: ROOT, catalogUri: CATALOG }) =>
  render(<RecentFoldersSection storageRootUri={uris.storageRootUri} catalogUri={uris.catalogUri} onOpenFolder={onOpenFolder} />);

beforeEach(() => {
  vi.clearAllMocks();
  catalog.entries = [];
  catalog.folderEntries = [];
  catalog.loading = false;
  catalog.problem = undefined;
});

describe('RecentFoldersSection', () => {
  it('reads the own catalog and shows the folders as cards, newest change first, with the date of the change', () => {
    catalog.folderEntries = [folderRow('Photos', '2026-01-01T12:00:00Z'), folderRow('Taxes', '2026-03-01T12:00:00Z')];
    renderSection();
    expect(mockUseCatalog).toHaveBeenCalledWith(CATALOG);
    const region = screen.getByRole('region', { name: 'Recently changed folders' });
    const cards = within(region).getAllByRole('button').filter((button) => button.classList.contains('odl-home-card'));
    expect(cards.map((card) => card.querySelector('.odl-home-card__name')?.textContent)).toEqual(['Taxes', 'Photos']);
    expect(cards[0].querySelector('.odl-home-card__meta')?.textContent).toMatch(/^Changed .*2026/);
    expect(within(cards[0]).getByTestId('star-mark')).toHaveAttribute('data-uri', `${ROOT}Taxes/`);
  });

  it('opens a folder in My Files when its card is chosen, and My Files on See all', () => {
    const onOpenFolder = vi.fn();
    catalog.folderEntries = [folderRow('Photos', '2026-01-01T12:00:00Z')];
    renderSection(onOpenFolder);
    fireEvent.click(screen.getByRole('button', { name: /Photos/ }));
    expect(onOpenFolder).toHaveBeenCalledWith(`${ROOT}Photos/`);
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));
    expect(mockSetView).toHaveBeenCalledWith('my-files');
  });

  it('shows a card without a date line when the folder has no known date', () => {
    catalog.folderEntries = [folderRow('Undated', '')];
    renderSection();
    expect(screen.getByText('Undated')).toBeInTheDocument();
    expect(document.querySelector('.odl-home-card__meta')).toBeNull();
  });

  it('says it is loading while the catalog or the storage is not known yet', () => {
    const { unmount } = renderSection(vi.fn(), { storageRootUri: ROOT });
    expect(screen.getByText('Loading folders…')).toBeInTheDocument();
    unmount();
    renderSection(vi.fn(), { catalogUri: CATALOG });
    expect(screen.getByText('Loading folders…')).toBeInTheDocument();
  });

  it('says it is loading during the first read, and keeps the cards during a later one', () => {
    catalog.loading = true;
    const { rerender } = renderSection();
    expect(screen.getByText('Loading folders…')).toBeInTheDocument();
    catalog.folderEntries = [folderRow('Photos', '2026-01-01T12:00:00Z')];
    rerender(<RecentFoldersSection storageRootUri={ROOT} catalogUri={CATALOG} onOpenFolder={vi.fn()} />);
    expect(screen.getByText('Photos')).toBeInTheDocument();
    expect(screen.queryByText('Loading folders…')).toBeNull();
  });

  it('says that folders show up here when there are none', () => {
    catalog.entries = undefined;
    catalog.folderEntries = undefined;
    renderSection();
    expect(screen.getByText('Folders you create or change will show up here.')).toBeInTheDocument();
  });

  it('says so when the catalog cannot be read', () => {
    catalog.problem = 'unreadable';
    renderSection();
    expect(screen.getByRole('status')).toHaveTextContent('Your folders could not be loaded.');
  });
});
