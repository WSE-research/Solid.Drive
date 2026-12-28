import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (_key: string, fallbackOrOpts?: unknown, opts?: { count?: number }) => {
      const fallback =
        typeof fallbackOrOpts === 'string' ? fallbackOrOpts : _key;
      if (opts && typeof opts.count === 'number') {
        return fallback.replace('{{count}}', String(opts.count));
      }
      return fallback;
    },
  ],
}));

vi.mock('@/features/onedrive-layout/icons', () => {
  const Stub = () => <span />;
  return { OpenIcon: Stub, DownloadIcon: Stub, CloseIcon: Stub, StarIcon: Stub, UnstarIcon: Stub };
});

import { SharedSelectionToolbar } from '../SharedView-file/SharedSelectionToolbar';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';
import { starredValue } from '@/features/onedrive-layout/components/StarredItems/StarredItems-test/starredTestContext';

describe('SharedSelectionToolbar', () => {
  it('renders Open, Download, and the selection-count badge with a clear control', () => {
    render(
      <SharedSelectionToolbar
        count={1}
        onOpen={vi.fn()}
        onDownload={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Clear selection' }),
    ).toBeInTheDocument();
  });

  it('offers no Download for an item that cannot be downloaded, a folder', () => {
    render(
      <SharedSelectionToolbar
        count={1}
        onOpen={vi.fn()}
        onDownload={vi.fn()}
        onClear={vi.fn()}
        canDownload={false}
      />,
    );
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('fires onOpen when the user clicks Open', () => {
    const onOpen = vi.fn();
    render(
      <SharedSelectionToolbar
        count={1}
        onOpen={onOpen}
        onDownload={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('fires onDownload when the user clicks Download', () => {
    const onDownload = vi.fn();
    render(
      <SharedSelectionToolbar
        count={1}
        onOpen={vi.fn()}
        onDownload={onDownload}
        onClear={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('fires onClear when the user clicks the count badge', () => {
    const onClear = vi.fn();
    render(
      <SharedSelectionToolbar
        count={1}
        onOpen={vi.fn()}
        onDownload={vi.fn()}
        onClear={onClear}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe('SharedSelectionToolbar star action', () => {
  const ITEM = 'https://bob.example/my-solid-app/menu.png/';
  const renderToolbar = (value = starredValue(), starUri: string | null = ITEM) =>
    render(
      <StarredContext.Provider value={value}>
        <SharedSelectionToolbar count={1} onOpen={vi.fn()} onDownload={vi.fn()} onClear={vi.fn()} starUri={starUri ?? undefined} starName="Menu" />
      </StarredContext.Provider>,
    );

  it('stars the selected item after Open and Download', () => {
    const value = starredValue();
    renderToolbar(value);
    const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(names.slice(0, 3)).toEqual(['Open', 'Download', 'Add to starred']);
    fireEvent.click(screen.getByRole('button', { name: 'Add to starred' }));
    expect(value.setStarred).toHaveBeenCalledWith(ITEM, true, 'Menu');
  });

  it('removes the star of a starred item', () => {
    const value = starredValue({ isStarred: () => true });
    renderToolbar(value);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from starred' }));
    expect(value.setStarred).toHaveBeenCalledWith(ITEM, false, 'Menu');
  });

  it('offers no star action without an address, or for one that cannot be starred', () => {
    const { unmount } = renderToolbar(starredValue(), null);
    expect(screen.queryByRole('button', { name: 'Add to starred' })).toBeNull();
    unmount();
    renderToolbar(starredValue({ canStar: () => false }));
    expect(screen.queryByRole('button', { name: 'Add to starred' })).toBeNull();
  });

  it('names no item when it is given no name', () => {
    const value = starredValue();
    render(
      <StarredContext.Provider value={value}>
        <SharedSelectionToolbar count={1} onOpen={vi.fn()} onDownload={vi.fn()} onClear={vi.fn()} starUri={ITEM} />
      </StarredContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to starred' }));
    expect(value.setStarred).toHaveBeenCalledWith(ITEM, true, '');
  });
});
