import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { CatalogEntry } from '@/types';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

const mockSetView = vi.fn();
vi.mock('@/features/onedrive-layout/hooks/useViewParam', () => ({
  useViewParam: () => ['recent', mockSetView],
}));

vi.mock('@/shared/hooks/useContactProfile', () => ({
  useContactProfile: () => ({ displayName: 'Bob Builder', avatarUrl: undefined, initial: 'B' }),
}));

let sourceState: { items: StarredItem[]; loading: boolean } = { items: [], loading: false };
const mockOpen = vi.fn();
vi.mock('@/features/onedrive-layout/components/StarredItems', () => ({
  StarredItemsSource: ({ children }: { children: (state: typeof sourceState) => ReactNode }) => <>{children(sourceState)}</>,
  useStarredItemOpener: (onOpenFolder: (uri: string) => void) => ({
    open: (item: StarredItem) => mockOpen(item, onOpenFolder),
    preview: null,
    closePreview: vi.fn(),
    downloadPreview: vi.fn(),
  }),
  StarredItemPreview: () => <div data-testid="preview-slot" />,
  StarredItemIcon: ({ item }: { item: StarredItem }) => <span data-testid={`icon-${item.kind}`} />,
}));

import { HOME_STARRED_LIMIT, StarredSection } from '../HomeView-file/StarredSection';
import type { StarredItem } from '@/features/onedrive-layout/components/StarredItems/StarredItems-file/resolveStarredItems';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';
import { starredValue } from '@/features/onedrive-layout/components/StarredItems/StarredItems-test/starredTestContext';

const item = (index: number, overrides: Partial<StarredItem> = {}): StarredItem => ({
  uri: `https://alice.example/my-solid-app/file-${index}/`,
  kind: 'file',
  name: `Item ${index}`,
  modified: '2026-12-20T10:00:00.000Z',
  starredAt: '2026-12-01T00:00:00.000Z',
  sharedBy: undefined,
  row: { uri: 'x' } as CatalogEntry,
  ...overrides,
});

let value = starredValue();
const renderSection = (onOpenFolder = vi.fn()) =>
  render(
    <StarredContext.Provider value={value}>
      <StarredSection onOpenFolder={onOpenFolder} />
    </StarredContext.Provider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  value = starredValue({ isStarred: () => true });
  sourceState = { items: [], loading: false };
});

describe('StarredSection', () => {
  it('says it is loading until the first items are known', () => {
    sourceState = { items: [], loading: true };
    renderSection();
    expect(screen.getByText('Loading starred items…')).toBeInTheDocument();
  });

  it('says that nothing is starred yet', () => {
    renderSection();
    expect(screen.getByText('Nothing is starred yet. Star files and folders to find them here quickly.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the first five items in the order given (newest star first), with owner and date', () => {
    sourceState = {
      items: [item(1), item(2, { sharedBy: 'https://bob.example/profile/card#me', kind: 'folder' }), item(3), item(4), item(5), item(6)],
      loading: false,
    };
    renderSection();
    const region = screen.getByRole('region', { name: 'Starred' });
    const rows = within(region).getAllByRole('row').slice(1);
    expect(HOME_STARRED_LIMIT).toBe(5);
    expect(rows.map((row) => row.querySelector('.odl-files-row__title')?.textContent)).toEqual(['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5']);
    expect(within(rows[0]).getByText('Me')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Bob Builder')).toBeInTheDocument();
    expect(within(rows[1]).getByTestId('icon-folder')).toBeInTheDocument();
    expect(rows[1]).toHaveClass('odl-files-row--folder');
    expect(within(rows[0]).getByRole('img', { name: 'Starred' })).toBeInTheDocument();
    expect(screen.getByTestId('preview-slot')).toBeInTheDocument();
  });

  it('opens an item as the Starred view does, by click, Enter or Space', () => {
    const onOpenFolder = vi.fn();
    sourceState = { items: [item(1)], loading: false };
    renderSection(onOpenFolder);
    const row = screen.getAllByRole('row')[1];
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(row, { key: ' ' });
    fireEvent.keyDown(row, { key: 'a' });
    expect(mockOpen).toHaveBeenCalledTimes(3);
    expect(mockOpen).toHaveBeenCalledWith(sourceState.items[0], onOpenFolder);
  });

  it('ignores keys pressed on something inside a row', () => {
    sourceState = { items: [item(1)], loading: false };
    renderSection();
    const row = screen.getAllByRole('row')[1];
    fireEvent.keyDown(row.querySelector('.odl-files-row__title') as Element, { key: 'Enter' });
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('opens the Starred view on See all', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));
    expect(mockSetView).toHaveBeenCalledWith('starred');
  });

  it('says when the stars could not be read, keeps the list it has, and drops the empty text', () => {
    value = starredValue({ readFailed: true, isStarred: () => true });
    renderSection();
    expect(screen.getByRole('status')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText(/Nothing is starred yet/)).toBeNull();

    sourceState = { items: [item(1)], loading: false };
    renderSection();
    expect(screen.getByText('Item 1')).toBeInTheDocument();
  });
});
