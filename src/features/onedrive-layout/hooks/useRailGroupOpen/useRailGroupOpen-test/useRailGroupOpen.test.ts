import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRailGroupOpen } from '../useRailGroupOpen-file/useRailGroupOpen';

describe('useRailGroupOpen', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('is open by default, or closed when the caller says so', () => {
    expect(renderHook(() => useRailGroupOpen('quickAccess')).result.current[0]).toBe(true);
    expect(renderHook(() => useRailGroupOpen('quickAccess', false)).result.current[0]).toBe(false);
  });

  it('reads the stored choice of each group, and ignores a value it does not know', () => {
    localStorage.setItem('solid-drive.railGroupOpen.quickAccess', 'false');
    localStorage.setItem('solid-drive.railGroupOpen.starred', 'true');
    localStorage.setItem('solid-drive.railGroupOpen.other', 'banana');
    expect(renderHook(() => useRailGroupOpen('quickAccess')).result.current[0]).toBe(false);
    expect(renderHook(() => useRailGroupOpen('starred', false)).result.current[0]).toBe(true);
    expect(renderHook(() => useRailGroupOpen('other', false)).result.current[0]).toBe(false);
  });

  it('stores a change and passes it to every instance of the same group, not to other groups', () => {
    const { result: a } = renderHook(() => useRailGroupOpen('quickAccess'));
    const { result: b } = renderHook(() => useRailGroupOpen('quickAccess'));
    const { result: other } = renderHook(() => useRailGroupOpen('starred'));
    act(() => a.current[1](false));
    expect(localStorage.getItem('solid-drive.railGroupOpen.quickAccess')).toBe('false');
    expect(a.current[0]).toBe(false);
    expect(b.current[0]).toBe(false);
    expect(other.current[0]).toBe(true);
  });

  it('follows a change made in another tab', () => {
    const { result } = renderHook(() => useRailGroupOpen('starred'));
    localStorage.setItem('solid-drive.railGroupOpen.starred', 'false');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'solid-drive.railGroupOpen.starred' }));
    });
    expect(result.current[0]).toBe(false);
  });

  it('still opens and closes when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    const { result } = renderHook(() => useRailGroupOpen('quickAccess'));
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
