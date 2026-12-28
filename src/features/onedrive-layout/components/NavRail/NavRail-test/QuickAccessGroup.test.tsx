import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import type { StarredItem } from '@/features/onedrive-layout/components/StarredItems/StarredItems-file/resolveStarredItems';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

let sourceState: { items: StarredItem[]; loading: boolean } = { items: [], loading: false };
const mockOpen = vi.fn();
const openerFolders: Array<(uri: string) => void> = [];
vi.mock('@/features/onedrive-layout/components/StarredItems', () => ({
  StarredItemsSource: ({ children }: { children: (state: typeof sourceState) => ReactNode }) => <>{children(sourceState)}</>,
  useStarredItemOpener: (onOpenFolder: (uri: string) => void) => {
    openerFolders.push(onOpenFolder);
    return { open: mockOpen, preview: null, closePreview: vi.fn(), downloadPreview: vi.fn() };
  },
  StarredItemPreview: () => <div data-testid="preview-slot" />,
  StarredItemIcon: ({ item }: { item: StarredItem }) => <span data-testid={`icon-${item.kind}`} />,
}));

import { QuickAccessGroup } from '../NavRail-file/QuickAccessGroup';

const item = (overrides: Partial<StarredItem>): StarredItem => ({
  uri: 'https://alice.example/my-solid-app/report.pdf/',
  kind: 'file',
  name: 'Report',
  modified: undefined,
  starredAt: '2026-12-01T00:00:00.000Z',
  sharedBy: undefined,
  row: undefined,
  ...overrides,
});

const renderGroup = (expanded: boolean, onOpenFolder = vi.fn()) =>
  render(
    <Tooltip.Provider>
      <QuickAccessGroup expanded={expanded} onOpenFolder={onOpenFolder} />
    </Tooltip.Provider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sourceState = { items: [], loading: false };
  openerFolders.length = 0;
});

describe('QuickAccessGroup in the wide pane', () => {
  it('shows Quick access with its Starred group open, and says when nothing is starred', () => {
    const onOpenFolder = vi.fn();
    renderGroup(true, onOpenFolder);
    const quick = screen.getByRole('button', { name: 'Quick access' });
    expect(quick).toHaveAttribute('aria-expanded', 'true');
    expect(quick).toHaveAttribute('aria-controls', 'rail-quick-access-panel');
    const starred = screen.getByRole('button', { name: 'Starred' });
    expect(starred).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Star files and folders to see them here.')).toHaveAttribute('id', 'rail-starred-list');
    expect(screen.getByTestId('preview-slot')).toBeInTheDocument();
    expect(openerFolders[0]).toBe(onOpenFolder);
  });

  it('says it is loading while the first items are not known', () => {
    sourceState = { items: [], loading: true };
    renderGroup(true);
    expect(screen.getByText('Loading starred items…')).toBeInTheDocument();
  });

  it('lists the starred items, each opening its item', () => {
    sourceState = { items: [item({}), item({ uri: 'https://alice.example/photos/', name: 'photos', kind: 'folder' })], loading: false };
    renderGroup(true);
    const list = screen.getByRole('list', { name: 'Starred' });
    expect(list).toHaveAttribute('id', 'rail-starred-list');
    const buttons = screen.getAllByRole('button').filter((button) => button.classList.contains('rail-starred-item'));
    expect(buttons.map((button) => button.textContent)).toEqual(['Report', 'photos']);
    expect(buttons[1]).toHaveAttribute('title', 'photos');
    fireEvent.click(buttons[1]);
    expect(mockOpen).toHaveBeenCalledWith(sourceState.items[1]);
  });

  it('folds each group away and remembers it', () => {
    sourceState = { items: [item({})], loading: false };
    const { unmount } = renderGroup(true);
    fireEvent.click(screen.getByRole('button', { name: 'Starred' }));
    expect(screen.getByRole('button', { name: 'Starred' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list')).toBeNull();
    expect(localStorage.getItem('solid-drive.railGroupOpen.starred')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    expect(screen.getByRole('button', { name: 'Quick access' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Starred' })).toBeNull();
    expect(localStorage.getItem('solid-drive.railGroupOpen.quickAccess')).toBe('false');
    unmount();

    renderGroup(true);
    expect(screen.getByRole('button', { name: 'Quick access' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    expect(screen.getByRole('button', { name: 'Starred' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Starred' }));
    expect(screen.getByRole('list', { name: 'Starred' })).toBeInTheDocument();
  });
});

describe('QuickAccessGroup in the icon-only rail', () => {
  it('opens the starred list in a popover from a star button', () => {
    sourceState = { items: [item({})], loading: false };
    renderGroup(false);
    expect(screen.queryByRole('button', { name: 'Quick access' })).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Starred' });
    expect(screen.queryByRole('list')).toBeNull();
    fireEvent.click(toggle);
    const popover = document.querySelector('.rail-starred-popover');
    expect(popover).not.toBeNull();
    expect(popover).toHaveTextContent('Starred');
    const entry = screen.getByRole('button', { name: 'Report' });
    fireEvent.click(entry);
    expect(mockOpen).toHaveBeenCalledWith(sourceState.items[0]);
    expect(screen.getByTestId('preview-slot')).toBeInTheDocument();
  });
});
