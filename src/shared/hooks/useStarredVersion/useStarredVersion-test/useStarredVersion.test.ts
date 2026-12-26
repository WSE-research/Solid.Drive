import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import {
  __resetStarredVersionForTests,
  notifyStarsChanged,
  useStarredVersion,
} from '../useStarredVersion-file/useStarredVersion';

beforeEach(() => {
  __resetStarredVersionForTests();
});

describe('useStarredVersion', () => {
  it('returns 0 before any notification', () => {
    const { result } = renderHook(() => useStarredVersion());
    expect(result.current).toBe(0);
  });

  it('wakes every subscriber on each notification', () => {
    const a = renderHook(() => useStarredVersion());
    const b = renderHook(() => useStarredVersion());
    act(() => notifyStarsChanged());
    expect(a.result.current).toBe(1);
    expect(b.result.current).toBe(1);
    act(() => notifyStarsChanged());
    expect(a.result.current).toBe(2);
  });

  it('does not throw after a subscriber unmounted', () => {
    const { unmount } = renderHook(() => useStarredVersion());
    unmount();
    expect(() => notifyStarsChanged()).not.toThrow();
  });

  it('hydrates with the server snapshot (0), then shows the current version', () => {
    notifyStarsChanged();
    const Probe = () => createElement('span', null, String(useStarredVersion()));
    const container = document.createElement('div');
    container.innerHTML = '<span>0</span>';
    document.body.appendChild(container);
    act(() => {
      hydrateRoot(container, createElement(Probe));
    });
    expect(container.textContent).toBe('1');
    document.body.removeChild(container);
  });
});
