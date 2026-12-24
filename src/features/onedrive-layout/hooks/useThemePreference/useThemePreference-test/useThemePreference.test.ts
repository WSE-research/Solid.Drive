import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  APPEARANCES,
  STYLES,
  applyStoredTheme,
  hasDarkVariant,
  isAppearance,
  isStyle,
  migrateLegacyTheme,
  resolveAppearance,
  useAppearancePreference,
  useStylePreference,
} from '../useThemePreference-file/useThemePreference';

const STYLE_KEY = 'solid-drive.style';
const APPEARANCE_KEY = 'solid-drive.appearance';
const LEGACY_KEY = 'solid-drive.theme';

const root = document.documentElement;

interface FakeMediaQuery {
  matches: boolean;
  listeners: Set<() => void>;
}

/** Stubs window.matchMedia; returns a handle to flip the OS setting. */
const stubSystemAppearance = (dark: boolean) => {
  const query: FakeMediaQuery = { matches: dark, listeners: new Set() };
  window.matchMedia = vi.fn().mockImplementation(() => ({
    get matches() {
      return query.matches;
    },
    addEventListener: (_: string, listener: () => void) => query.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => query.listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  return {
    query,
    setDark: (next: boolean) => {
      query.matches = next;
      query.listeners.forEach((listener) => listener());
    },
  };
};

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute('data-theme');
  root.removeAttribute('data-appearance');
  stubSystemAppearance(false);
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe('type guards and lists', () => {
  it('pins the styles and appearances in picker order', () => {
    expect([...STYLES]).toEqual(['onedrive', 'dropbox', 'gdrive']);
    expect([...APPEARANCES]).toEqual(['system', 'light', 'dark']);
  });

  it('accepts only known styles', () => {
    expect(isStyle('onedrive')).toBe(true);
    expect(isStyle('dropbox')).toBe(true);
    expect(isStyle('gdrive')).toBe(true);
    // The earlier OneDrive entries are no styles any more.
    expect(isStyle('light')).toBe(false);
    expect(isStyle('dark')).toBe(false);
    expect(isStyle(null)).toBe(false);
  });

  it('accepts only known appearances', () => {
    expect(isAppearance('system')).toBe(true);
    expect(isAppearance('light')).toBe(true);
    expect(isAppearance('dark')).toBe(true);
    expect(isAppearance('dropbox')).toBe(false);
    expect(isAppearance(undefined)).toBe(false);
  });

  it('OneDrive and Google Drive have a dark variant, Dropbox does not', () => {
    expect(hasDarkVariant('onedrive')).toBe(true);
    expect(hasDarkVariant('gdrive')).toBe(true);
    expect(hasDarkVariant('dropbox')).toBe(false);
  });
});

describe('resolveAppearance', () => {
  it.each([
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
  ] as const)('OneDrive with %s and system dark=%s shows %s', (appearance, systemDark, expected) => {
    expect(resolveAppearance('onedrive', appearance, systemDark)).toBe(expected);
  });

  it('Dropbox shows its light variant under every appearance', () => {
    for (const appearance of APPEARANCES) {
      expect(resolveAppearance('dropbox', appearance, true)).toBe('light');
    }
  });

  it.each([
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
  ] as const)('Google Drive with %s and system dark=%s shows %s', (appearance, systemDark, expected) => {
    expect(resolveAppearance('gdrive', appearance, systemDark)).toBe(expected);
  });
});

describe('migrateLegacyTheme', () => {
  it.each([
    ['light', 'onedrive', 'light'],
    ['dark', 'onedrive', 'dark'],
    ['dropbox', 'dropbox', 'system'],
    ['gdrive', 'gdrive', 'system'],
  ] as const)('maps the earlier theme %s to style %s and appearance %s', (legacy, style, appearance) => {
    expect(migrateLegacyTheme(legacy)).toEqual({ style, appearance });
  });

  it('returns null for anything the earlier code could not have stored', () => {
    expect(migrateLegacyTheme('banana')).toBeNull();
    expect(migrateLegacyTheme('system')).toBeNull();
    expect(migrateLegacyTheme(null)).toBeNull();
  });
});

describe('migration of a stored earlier theme', () => {
  it.each([
    ['light', 'onedrive', 'light'],
    ['dark', 'onedrive', 'dark'],
    ['dropbox', 'dropbox', 'system'],
    ['gdrive', 'gdrive', 'system'],
  ] as const)('applyStoredTheme turns %s into %s / %s once', (legacy, style, appearance) => {
    localStorage.setItem(LEGACY_KEY, legacy);

    applyStoredTheme();

    expect(localStorage.getItem(STYLE_KEY)).toBe(style);
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe(appearance);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect(root.getAttribute('data-theme')).toBe(style);
  });

  it.each([
    ['light', 'onedrive', 'light'],
    ['dark', 'onedrive', 'dark'],
    ['dropbox', 'dropbox', 'system'],
    ['gdrive', 'gdrive', 'system'],
  ] as const)('the hooks read %s as %s / %s when nothing has applied it yet', (legacy, style, appearance) => {
    localStorage.setItem(LEGACY_KEY, legacy);

    const styleHook = renderHook(() => useStylePreference());
    const appearanceHook = renderHook(() => useAppearancePreference());

    expect(styleHook.result.current[0]).toBe(style);
    expect(appearanceHook.result.current[0]).toBe(appearance);
  });

  it('does not run again: a later choice is not overwritten by the old value', () => {
    localStorage.setItem(LEGACY_KEY, 'dark');
    applyStoredTheme();
    const { result } = renderHook(() => useAppearancePreference());
    act(() => result.current[1]('light'));
    // An old key written back by another tab or a stale client must not win.
    localStorage.setItem(LEGACY_KEY, 'dark');

    const reread = renderHook(() => useAppearancePreference());

    expect(reread.result.current[0]).toBe('light');
  });

  it('falls back to the defaults and drops an unusable earlier value', () => {
    localStorage.setItem(LEGACY_KEY, 'banana');
    const { result } = renderHook(() => useStylePreference());
    expect(result.current[0]).toBe('onedrive');
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('keeps the earlier value when storage refuses the new keys, so the choice is not lost', () => {
    localStorage.setItem(LEGACY_KEY, 'dark');
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const { result } = renderHook(() => useAppearancePreference());
    expect(result.current[0]).toBe('dark');
    expect(localStorage.getItem(LEGACY_KEY)).toBe('dark');
    spy.mockRestore();
  });
});

describe('useStylePreference', () => {
  it('defaults to OneDrive when nothing is stored', () => {
    const { result } = renderHook(() => useStylePreference());
    expect(result.current[0]).toBe('onedrive');
  });

  it('falls back to OneDrive on a corrupted value', () => {
    localStorage.setItem(STYLE_KEY, 'banana');
    const { result } = renderHook(() => useStylePreference());
    expect(result.current[0]).toBe('onedrive');
  });

  it('setter updates state, persists, and mirrors the style onto documentElement', () => {
    const { result } = renderHook(() => useStylePreference());
    act(() => result.current[1]('dropbox'));
    expect(result.current[0]).toBe('dropbox');
    expect(localStorage.getItem(STYLE_KEY)).toBe('dropbox');
    expect(root.getAttribute('data-theme')).toBe('dropbox');
  });

  it('changing the style keeps the appearance', () => {
    localStorage.setItem(APPEARANCE_KEY, 'dark');
    const { result } = renderHook(() => useStylePreference());
    act(() => result.current[1]('gdrive'));
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe('dark');
  });

  it('keeps multiple hook instances in sync', () => {
    const first = renderHook(() => useStylePreference());
    const second = renderHook(() => useStylePreference());
    act(() => first.result.current[1]('gdrive'));
    expect(second.result.current[0]).toBe('gdrive');
  });

  it('falls back to OneDrive when localStorage.getItem throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const { result } = renderHook(() => useStylePreference());
    expect(result.current[0]).toBe('onedrive');
    spy.mockRestore();
  });

  it('still updates in-memory state when localStorage.setItem throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const { result } = renderHook(() => useStylePreference());
    act(() => result.current[1]('dropbox'));
    expect(result.current[0]).toBe('dropbox');
    spy.mockRestore();
  });
});

describe('useAppearancePreference', () => {
  it('defaults to System and shows the dark variant when the OS is dark', () => {
    stubSystemAppearance(true);
    const { result } = renderHook(() => useAppearancePreference());
    expect(result.current[0]).toBe('system');
    expect(root.getAttribute('data-theme')).toBe('onedrive');
    expect(root.getAttribute('data-appearance')).toBe('dark');
  });

  it('shows the light variant under System when the OS is light', () => {
    renderHook(() => useAppearancePreference());
    expect(root.getAttribute('data-appearance')).toBe('light');
  });

  it.each(APPEARANCES)('keeps the chosen appearance %s across a reload', (appearance) => {
    const first = renderHook(() => useAppearancePreference());
    act(() => first.result.current[1](appearance));
    first.unmount();

    const second = renderHook(() => useAppearancePreference());

    expect(second.result.current[0]).toBe(appearance);
  });

  it('Light and Dark override the OS setting', () => {
    stubSystemAppearance(true);
    const { result } = renderHook(() => useAppearancePreference());
    act(() => result.current[1]('light'));
    expect(root.getAttribute('data-appearance')).toBe('light');
    act(() => result.current[1]('dark'));
    expect(root.getAttribute('data-appearance')).toBe('dark');
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe('dark');
  });

  it('follows the OS switching while the app is open, without a reload', () => {
    const system = stubSystemAppearance(true);
    renderHook(() => useAppearancePreference());
    expect(root.getAttribute('data-appearance')).toBe('dark');

    act(() => system.setDark(false));

    expect(root.getAttribute('data-appearance')).toBe('light');
  });

  it('ignores OS changes under an explicit choice', () => {
    const system = stubSystemAppearance(true);
    localStorage.setItem(APPEARANCE_KEY, 'dark');
    renderHook(() => useAppearancePreference());

    act(() => system.setDark(false));

    expect(root.getAttribute('data-appearance')).toBe('dark');
  });

  it('stops listening to the OS when the component unmounts', () => {
    const system = stubSystemAppearance(false);
    const { unmount } = renderHook(() => useAppearancePreference());
    expect(system.query.listeners.size).toBe(1);
    unmount();
    expect(system.query.listeners.size).toBe(0);
  });

  it('shows a style without a dark variant light, and keeps the stored Dark', () => {
    localStorage.setItem(STYLE_KEY, 'dropbox');
    localStorage.setItem(APPEARANCE_KEY, 'dark');
    const { result } = renderHook(() => useAppearancePreference());
    expect(result.current[0]).toBe('dark');
    expect(root.getAttribute('data-theme')).toBe('dropbox');
    expect(root.getAttribute('data-appearance')).toBe('light');
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe('dark');
  });

  it('treats a missing matchMedia as a light system', () => {
    // @ts-expect-error simulating an environment without matchMedia
    window.matchMedia = undefined;
    renderHook(() => useAppearancePreference());
    expect(root.getAttribute('data-appearance')).toBe('light');
  });
});

describe('applyStoredTheme', () => {
  it('writes the defaults (OneDrive, System) before React mounts', () => {
    stubSystemAppearance(true);
    applyStoredTheme();
    expect(root.getAttribute('data-theme')).toBe('onedrive');
    expect(root.getAttribute('data-appearance')).toBe('dark');
  });

  it('applies the stored style and the effective appearance', () => {
    stubSystemAppearance(true);
    localStorage.setItem(STYLE_KEY, 'onedrive');
    localStorage.setItem(APPEARANCE_KEY, 'light');
    applyStoredTheme();
    expect(root.getAttribute('data-appearance')).toBe('light');
  });

  it('keeps the effective appearance current when the OS switches, with no component mounted', () => {
    const system = stubSystemAppearance(false);
    applyStoredTheme();
    expect(root.getAttribute('data-appearance')).toBe('light');

    system.setDark(true);

    expect(root.getAttribute('data-appearance')).toBe('dark');
  });

  it('falls back to the defaults when storage access throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    applyStoredTheme();
    expect(root.getAttribute('data-theme')).toBe('onedrive');
    spy.mockRestore();
  });
});
