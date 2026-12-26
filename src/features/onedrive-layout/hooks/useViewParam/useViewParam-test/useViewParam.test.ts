import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { hasSeparateRecent, useViewParam, viewForStyle } from '../useViewParam-file/useViewParam';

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
