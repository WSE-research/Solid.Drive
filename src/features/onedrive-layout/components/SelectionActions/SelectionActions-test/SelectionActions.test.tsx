import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SelectedResource } from '@/features/onedrive-layout/hooks/useSelectedResource';
import { SelectionActions } from '../SelectionActions-file/SelectionActions';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';
import { starredValue } from '@/features/onedrive-layout/components/StarredItems/StarredItems-test/starredTestContext';

/**
 * Drives the ResizeObserver-based overflow logic from tests by
 * stubbing the global with a controllable `triggerResize` helper.
 */
type ResizeCallback = (entries: Array<{ contentRect: { width: number } }>) => void;
let triggerResize: ((width: number) => void) | null = null;
const installResizeObserverStub = () => {
  const originalRO = (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver;
  class StubResizeObserver {
    private cb: ResizeCallback;
    constructor(cb: ResizeCallback) {
      this.cb = cb;
    }
    observe() {
      triggerResize = (width: number) => {
        this.cb([{ contentRect: { width } }]);
      };
    }
    unobserve() {}
    disconnect() {
      triggerResize = null;
    }
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = StubResizeObserver;
  return () => {
    triggerResize = null;
    (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
  };
};

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, fallback?: string) => fallback ?? key],
}));

const fileSelection: NonNullable<SelectedResource> = {
  kind: 'file',
  uri: 'https://pod/app/doc/',
  name: 'doc.pdf',
};

const folderSelection: NonNullable<SelectedResource> = {
  kind: 'folder',
  uri: 'https://pod/app/folder/',
  name: 'folder',
};

const baseHandlers = {
  onShare: vi.fn(),
  onCopyLink: vi.fn(),
  onDelete: vi.fn(),
  onDownload: vi.fn(),
  onMoveTo: vi.fn(),
  onRename: vi.fn(),
};

// Exact accessible names — "Move to bin" and "Move to" collide under
// substring/regex matching, so every lookup here uses an exact string.
const ACTION_LABELS = ['Share', 'Copy link', 'Move to bin', 'Download', 'Move to', 'Rename'];

describe('SelectionActions', () => {
  it('renders no action buttons when nothing is selected', () => {
    render(<SelectionActions selection={null} {...baseHandlers} />);
    for (const label of ACTION_LABELS) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    }
  });

  it('renders all six action buttons for a file selection, delete relabeled "Move to bin"', () => {
    render(<SelectionActions selection={fileSelection} {...baseHandlers} />);
    for (const label of ACTION_LABELS) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  it('renders all six action buttons for a folder selection, delete also relabeled "Move to bin"', () => {
    render(<SelectionActions selection={folderSelection} {...baseHandlers} />);
    for (const label of ACTION_LABELS) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  it('offers no "Move to bin" for a selection that must not be deleted, and keeps every other action', () => {
    render(<SelectionActions selection={folderSelection} {...baseHandlers} canDelete={false} />);
    expect(screen.queryByRole('button', { name: 'Move to bin' })).not.toBeInTheDocument();
    for (const label of ACTION_LABELS.filter((action) => action !== 'Move to bin')) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  it('clicking Share fires onShare', async () => {
    const user = userEvent.setup();
    const onShare = vi.fn();
    render(
      <SelectionActions
        {...baseHandlers}
        selection={fileSelection}
        onShare={onShare}
      />,
    );
    await user.click(screen.getByRole('button', { name: /share/i }));
    expect(onShare).toHaveBeenCalledOnce();
  });

  it('clicking Copy link fires onCopyLink', async () => {
    const user = userEvent.setup();
    const onCopyLink = vi.fn();
    render(
      <SelectionActions
        {...baseHandlers}
        selection={fileSelection}
        onCopyLink={onCopyLink}
      />,
    );
    await user.click(screen.getByRole('button', { name: /copy link/i }));
    expect(onCopyLink).toHaveBeenCalledOnce();
  });

  it('clicking Download fires onDownload', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    render(
      <SelectionActions
        {...baseHandlers}
        selection={fileSelection}
        onDownload={onDownload}
      />,
    );
    await user.click(screen.getByRole('button', { name: /download/i }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it('clicking Move to bin fires onDelete for a file selection (not stubbed)', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(
      <SelectionActions
        {...baseHandlers}
        selection={fileSelection}
        onDelete={onDelete}
      />,
    );
    const moveToBinBtn = screen.getByRole('button', { name: 'Move to bin' });
    expect(moveToBinBtn).not.toHaveAttribute('data-stub');
    await user.click(moveToBinBtn);
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('clicking Move to bin fires onDelete for a folder selection (not stubbed)', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(
      <SelectionActions
        {...baseHandlers}
        selection={folderSelection}
        onDelete={onDelete}
      />,
    );
    const deleteBtn = screen.getByRole('button', { name: 'Move to bin' });
    expect(deleteBtn).not.toHaveAttribute('data-stub');
    await user.click(deleteBtn);
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('Move To and Rename are stubbed (data-stub) but still forward clicks', async () => {
    const user = userEvent.setup();
    const onMoveTo = vi.fn();
    const onRename = vi.fn();
    render(
      <SelectionActions
        {...baseHandlers}
        selection={fileSelection}
        onMoveTo={onMoveTo}
        onRename={onRename}
      />,
    );
    const moveBtn = screen.getByRole('button', { name: 'Move to' });
    const renameBtn = screen.getByRole('button', { name: 'Rename' });
    expect(moveBtn).toHaveAttribute('data-stub', 'true');
    expect(renameBtn).toHaveAttribute('data-stub', 'true');
    await user.click(moveBtn);
    await user.click(renameBtn);
    expect(onMoveTo).toHaveBeenCalledOnce();
    expect(onRename).toHaveBeenCalledOnce();
  });

  describe('ResizeObserver-driven overflow', () => {
    let restore: (() => void) | null = null;

    afterEach(() => {
      restore?.();
      restore = null;
    });

    it('keeps all six actions inline when the container is wide enough', () => {
      restore = installResizeObserverStub();
      render(<SelectionActions selection={fileSelection} {...baseHandlers} />);
      // 6 buttons * 110px = 660px; anything ≥ 660 fits the lot.
      act(() => triggerResize?.(800));
      // All inline → no "More actions" trigger appears.
      expect(
        screen.queryByRole('button', { name: /more actions/i }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
    });

    it('shows the kebab and pushes overflow into it when the container shrinks', () => {
      restore = installResizeObserverStub();
      render(<SelectionActions selection={fileSelection} {...baseHandlers} />);
      // Width 300 - 44 (kebab) = 256 ÷ 110 ≈ 2 inline → the rest in kebab.
      act(() => triggerResize?.(300));
      expect(
        screen.getByRole('button', { name: /more actions/i }),
      ).toBeInTheDocument();
      // Share + Copy link survive inline; the rest are not visible
      // until the kebab opens.
      expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Rename' }),
      ).not.toBeInTheDocument();
    });

    it('puts every action in the kebab at very narrow widths', () => {
      restore = installResizeObserverStub();
      render(<SelectionActions selection={fileSelection} {...baseHandlers} />);
      act(() => triggerResize?.(80));
      // 80 - 44 = 36, no room for any inline button.
      expect(
        screen.getByRole('button', { name: /more actions/i }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
    });

    it('offers no "Move to bin" in the overflow menu either for a selection that must not be deleted', async () => {
      restore = installResizeObserverStub();
      const user = userEvent.setup();
      render(<SelectionActions selection={folderSelection} {...baseHandlers} canDelete={false} />);
      // Force every action into the kebab.
      act(() => triggerResize?.(80));
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      expect(screen.getByRole('menuitem', { name: 'Share' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Move to bin' })).not.toBeInTheDocument();
    });

    it('forwards a click on a kebab menu item to that action\'s own click handler', async () => {
      restore = installResizeObserverStub();
      const user = userEvent.setup();
      const onRename = vi.fn();
      render(
        <SelectionActions
          {...baseHandlers}
          selection={fileSelection}
          onRename={onRename}
        />,
      );
      // Force every action into the kebab so Rename lives in the menu.
      act(() => triggerResize?.(80));
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
      await user.click(renameItem);
      expect(onRename).toHaveBeenCalledOnce();
    });

    it('ignores a ResizeObserver callback that fires with an empty entry list', () => {
      // Drives the `if (!entry) return;` guard inside the observer
      // callback when ResizeObserver fires with an empty entry list.
      const noopRO: ResizeCallback[] = [];
      const originalRO = (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver;
      class EmptyObserver {
        constructor(cb: ResizeCallback) { noopRO.push(cb); }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = EmptyObserver;
      try {
        render(<SelectionActions selection={fileSelection} {...baseHandlers} />);
        act(() => noopRO[0]?.([]));
        // All six actions stay inline because containerWidth never updates.
        expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: /more actions/i }),
        ).not.toBeInTheDocument();
      } finally {
        (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
      }
    });
  });
});

describe('SelectionActions star action', () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const renderWithStars = (value = starredValue(), selection: SelectedResource = fileSelection) =>
    render(
      <StarredContext.Provider value={value}>
        <SelectionActions selection={selection} {...baseHandlers} />
      </StarredContext.Provider>,
    );

  const inlineLabels = () =>
    screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));

  it('offers "Add to starred" after Download and before the placeholders, and stars the selection', async () => {
    const user = userEvent.setup();
    const value = starredValue();
    renderWithStars(value);
    expect(inlineLabels()).toEqual(['Share', 'Copy link', 'Move to bin', 'Download', 'Add to starred', 'Move to', 'Rename']);
    await user.click(screen.getByRole('button', { name: 'Add to starred' }));
    expect(value.setStarred).toHaveBeenCalledWith('https://pod/app/doc/', true, 'doc.pdf');
  });

  it('offers "Remove from starred" for a starred selection, and removes its star', async () => {
    const user = userEvent.setup();
    const value = starredValue({ isStarred: (uri) => uri === 'https://pod/app/folder/' });
    renderWithStars(value, folderSelection);
    await user.click(screen.getByRole('button', { name: 'Remove from starred' }));
    expect(value.setStarred).toHaveBeenCalledWith('https://pod/app/folder/', false, 'folder');
  });

  it('offers no star action for an address that cannot be starred', () => {
    renderWithStars(starredValue({ canStar: () => false }));
    expect(screen.queryByRole('button', { name: /starred/ })).toBeNull();
    expect(inlineLabels()).toEqual(ACTION_LABELS);
  });

  it('counts the star action by its longer words, so starring does not move it to or from the menu', () => {
    restore = installResizeObserverStub();
    const { rerender } = renderWithStars();
    // 4 actions of 110px and the star estimated at 48 + 7.5 * 19 ("Remove from starred") = 191px fit 680 - 44.
    act(() => triggerResize?.(680));
    expect(screen.getByRole('button', { name: 'Add to starred' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move to' })).toBeNull();

    // At 620 the star goes to the menu, whether the selection is starred or not.
    act(() => triggerResize?.(620));
    expect(screen.queryByRole('button', { name: 'Add to starred' })).toBeNull();
    rerender(
      <StarredContext.Provider value={starredValue({ isStarred: () => true })}>
        <SelectionActions selection={fileSelection} {...baseHandlers} />
      </StarredContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: 'Remove from starred' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
  });

  it('stars from the overflow menu', async () => {
    restore = installResizeObserverStub();
    const user = userEvent.setup();
    const value = starredValue();
    renderWithStars(value);
    act(() => triggerResize?.(80));
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Add to starred' }));
    expect(value.setStarred).toHaveBeenCalledWith('https://pod/app/doc/', true, 'doc.pdf');
  });
});
