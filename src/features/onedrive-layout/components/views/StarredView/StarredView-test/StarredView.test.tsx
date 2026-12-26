import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { CatalogEntry } from '@/types';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: 'https://alice.example/profile/card#me' } }),
}));
vi.mock('@/shared/hooks/useProfileFacts', () => ({ useProfileFacts: () => ({ name: 'Alice' }) }));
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

import { StarredView } from '../index';
import type { StarredItem } from '@/features/onedrive-layout/components/StarredItems/StarredItems-file/resolveStarredItems';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';
import { starredValue } from '@/features/onedrive-layout/components/StarredItems/StarredItems-test/starredTestContext';

const item = (overrides: Partial<StarredItem>): StarredItem => ({
  uri: 'https://alice.example/my-solid-app/report.pdf/',
  kind: 'file',
  name: 'Report',
  modified: '2026-12-20T10:00:00.000Z',
  starredAt: '2026-12-01T00:00:00.000Z',
  sharedBy: undefined,
  row: { uri: 'x' } as CatalogEntry,
  ...overrides,
});

let value = starredValue();
const renderView = (onOpenFolder = vi.fn()) =>
  render(
    <StarredContext.Provider value={value}>
      <StarredView onOpenFolder={onOpenFolder} />
    </StarredContext.Provider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  value = starredValue({ isStarred: () => true });
  sourceState = { items: [], loading: false };
});

describe('StarredView', () => {
  it('says it is loading until the first items are known', () => {
    sourceState = { items: [], loading: true };
    const { container } = renderView();
    expect(screen.getByText('Loading starred items…')).toBeInTheDocument();
    expect(container.querySelector('onedrive-view')).toHaveAttribute('data-view-id', 'starred');
  });

  it('says that nothing is starred yet', () => {
    renderView();
    expect(screen.getByText('Nothing is starred yet. Star files and folders to find them here quickly.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says when the stars could not be read, and keeps the list it has', () => {
    value = starredValue({ readFailed: true, isStarred: () => true });
    sourceState = { items: [item({})], loading: false };
    renderView();
    expect(screen.getByRole('status')).toHaveTextContent('could not be loaded');
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('lists each item with its icon, star, owner and date, and a button that removes its star', () => {
    sourceState = {
      items: [
        item({}),
        item({ uri: 'https://bob.example/menu.png/', name: 'Menu', sharedBy: 'https://bob.example/profile/card#me', modified: undefined }),
        item({ uri: 'https://alice.example/photos/', name: 'photos', kind: 'folder', row: undefined }),
      ],
      loading: true,
    };
    renderView();
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent || header.getAttribute('aria-label'))).toEqual([
      'Name',
      'Owner',
      'Modified',
      'Remove from starred',
    ]);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Report')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Me')).toBeInTheDocument();
    expect(within(rows[0]).getByRole('img', { name: 'Starred' })).toBeInTheDocument();
    expect(within(rows[1]).getByText('Bob Builder')).toBeInTheDocument();
    expect(rows[2]).toHaveClass('odl-files-row--folder');
    expect(within(rows[2]).getByTestId('icon-folder')).toBeInTheDocument();

    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Remove from starred: Menu' }));
    expect(value.setStarred).toHaveBeenCalledWith('https://bob.example/menu.png/', false, 'Menu');
    expect(mockOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId('preview-slot')).toBeInTheDocument();
  });

  it('opens a row on a click, Enter or Space, but not on other keys or keys from inside the row', () => {
    const onOpenFolder = vi.fn();
    sourceState = { items: [item({})], loading: false };
    renderView(onOpenFolder);
    const row = screen.getAllByRole('row')[1];
    fireEvent.click(row);
    expect(mockOpen).toHaveBeenLastCalledWith(sourceState.items[0], onOpenFolder);
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(row, { key: ' ' });
    expect(mockOpen).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(row, { key: 'a' });
    fireEvent.keyDown(within(row).getByRole('button'), { key: 'Enter' });
    expect(mockOpen).toHaveBeenCalledTimes(3);
  });
});
