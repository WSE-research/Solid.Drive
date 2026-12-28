import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { hasSeparateRecent, useSharedFolderParam, useViewParam, viewForStyle } from '../useViewParam-file/useViewParam';

const setUrl = (search: string) => window.history.replaceState({}, '', search);

describe('useViewParam', () => {
  beforeEach(() => setUrl('/'));

  it('defaults to "recent" when no ?view= is present', () => {
    const { result } = renderHook(() => useViewParam());
    expect(result.current[0]).toBe('recent');
  });

  it('reads "shared" from ?view=shared', () => {
    setUrl('/?view=shared');
    const { result } = renderHook(() => useViewParam());
    expect(result.current[0]).toBe('shared');
  });

  it('reads each known view id from the URL', () => {
    const ids = ['recent', 'recently-changed', 'my-files', 'shared', 'starred', 'requests', 'people', 'trash'] as const;
    for (const id of ids) {
      setUrl(`/?view=${id}`);
      const { result } = renderHook(() => useViewParam());
      expect(result.current[0]).toBe(id);
    }
  });

  it('falls back to "recent" on unknown view id', () => {
    setUrl('/?view=nope');
    const { result } = renderHook(() => useViewParam());
    expect(result.current[0]).toBe('recent');
  });

  it('setter updates state and writes ?view= via replaceState', () => {
    const { result } = renderHook(() => useViewParam());
    act(() => result.current[1]('shared'));
    expect(result.current[0]).toBe('shared');
    expect(window.location.search).toContain('view=shared');
  });

  it('setter does not push a new history entry', () => {
    const initialLength = window.history.length;
    const { result } = renderHook(() => useViewParam());
    act(() => result.current[1]('shared'));
    expect(window.history.length).toBe(initialLength);
  });

  it('responds to popstate events', () => {
    const { result } = renderHook(() => useViewParam());
    act(() => {
      window.history.pushState({}, '', '/?view=people');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current[0]).toBe('people');
  });

  it('cleans up popstate listener on unmount', () => {
    const { unmount, result } = renderHook(() => useViewParam());
    unmount();
    act(() => {
      window.history.pushState({}, '', '/?view=shared');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    // Result is stale because hook unmounted; we just verify no crash.
    expect(result.current[0]).toBe('recent');
  });

  it('keeps multiple hook instances in sync when one updates', () => {
    // NavRail and OneDriveLayout each call useViewParam(); flipping the view
    // from one must immediately re-render the other.
    const { result: a } = renderHook(() => useViewParam());
    const { result: b } = renderHook(() => useViewParam());
    expect(a.current[0]).toBe('recent');
    expect(b.current[0]).toBe('recent');

    act(() => a.current[1]('my-files'));
    expect(a.current[0]).toBe('my-files');
    expect(b.current[0]).toBe('my-files');

    act(() => b.current[1]('shared'));
    expect(a.current[0]).toBe('shared');
    expect(b.current[0]).toBe('shared');
  });
});

describe('viewForStyle', () => {
  it('opens Home for Starred in the Dropbox style, which lists starred items in the sidebar', () => {
    expect(viewForStyle('starred', 'dropbox')).toBe('recent');
  });

  it('keeps Starred in the Google Drive and OneDrive styles, and every other view in every style', () => {
    expect(viewForStyle('starred', 'gdrive')).toBe('starred');
    expect(viewForStyle('starred', 'onedrive')).toBe('starred');
    expect(viewForStyle('shared', 'dropbox')).toBe('shared');
    expect(viewForStyle('trash', 'gdrive')).toBe('trash');
  });

  it('shows the Recent view only in the Google Drive style, which has a Recent destination of its own', () => {
    expect(viewForStyle('recently-changed', 'gdrive')).toBe('recently-changed');
  });

  it.each(['dropbox', 'onedrive'] as const)('opens Home for Recent in the %s style, whose Home is the recent list', (style) => {
    expect(viewForStyle('recently-changed', style)).toBe('recent');
  });

  it('keeps Home as Home in every style', () => {
    for (const style of ['gdrive', 'dropbox', 'onedrive'] as const) {
      expect(viewForStyle('recent', style)).toBe('recent');
    }
  });
});

describe('hasSeparateRecent', () => {
  it('is true for the Google Drive style only', () => {
    expect(hasSeparateRecent('gdrive')).toBe(true);
    expect(hasSeparateRecent('dropbox')).toBe(false);
    expect(hasSeparateRecent('onedrive')).toBe(false);
  });
});

describe('useSharedFolderParam', () => {
  const TRIPS = 'https://alice.example/trips/';
  beforeEach(() => setUrl('/'));

  it('is null without ?shared-folder=, and reads an http(s) address from it', () => {
    expect(renderHook(() => useSharedFolderParam()).result.current[0]).toBeNull();
    setUrl(`/?view=shared&shared-folder=${encodeURIComponent(TRIPS)}`);
    expect(renderHook(() => useSharedFolderParam()).result.current[0]).toBe(TRIPS);
  });

  it('takes no address of another scheme', () => {
    setUrl(`/?view=shared&shared-folder=${encodeURIComponent('javascript:alert(1)')}`);
    expect(renderHook(() => useSharedFolderParam()).result.current[0]).toBeNull();
  });

  it('writes and removes the parameter without a new history entry, and keeps the view', () => {
    setUrl('/?view=shared');
    const before = window.history.length;
    const { result } = renderHook(() => useSharedFolderParam());
    act(() => result.current[1](TRIPS));
    expect(result.current[0]).toBe(TRIPS);
    expect(new URLSearchParams(window.location.search).get('shared-folder')).toBe(TRIPS);
    expect(new URLSearchParams(window.location.search).get('view')).toBe('shared');
    act(() => result.current[1](null));
    expect(result.current[0]).toBeNull();
    expect(window.location.search).toBe('?view=shared');
    expect(window.history.length).toBe(before);
  });

  it('keeps every instance in sync, and follows back and forward', () => {
    const first = renderHook(() => useSharedFolderParam());
    const second = renderHook(() => useSharedFolderParam());
    act(() => first.result.current[1](TRIPS));
    expect(second.result.current[0]).toBe(TRIPS);
    act(() => {
      setUrl('/?view=shared');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(first.result.current[0]).toBeNull();
    first.unmount();
    second.unmount();
  });

  it('is left when the view changes, also to the same view, and can be set right after', () => {
    setUrl(`/?view=shared&shared-folder=${encodeURIComponent(TRIPS)}`);
    const view = renderHook(() => useViewParam());
    const folder = renderHook(() => useSharedFolderParam());
    act(() => view.result.current[1]('shared'));
    expect(folder.result.current[0]).toBeNull();
    expect(window.location.search).toBe('?view=shared');
    act(() => {
      view.result.current[1]('shared');
      folder.result.current[1](TRIPS);
    });
    expect(folder.result.current[0]).toBe(TRIPS);
    expect(view.result.current[0]).toBe('shared');
  });
});
