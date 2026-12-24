/**
 * Hooks for reading and persisting the user's look: the *style* (which
 * drive the app imitates) and the *appearance* (System, Light or Dark).
 *
 * The two are separate settings. The style picks the token map and the
 * direct rules (OneDrive, Dropbox, Google Drive); the appearance picks the
 * light or dark variant of it. `System` follows the operating system's
 * `prefers-color-scheme`, including changes while the app is open.
 *
 * Both are mirrored onto the document element: `data-theme` carries the
 * style, `data-appearance` the *effective* appearance (`light` or `dark`),
 * which is what the CSS keys off.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useState } from 'react';

/** Which drive the shell imitates. */
export type Style = 'onedrive' | 'dropbox' | 'gdrive';

/** What the user picks for light or dark. */
export type Appearance = 'system' | 'light' | 'dark';

/** The light or dark variant that is actually shown. */
export type EffectiveAppearance = 'light' | 'dark';

/**
 * Every valid {@link Style}, in the order the pickers offer them.
 *
 * @public
 */
export const STYLES = ['onedrive', 'dropbox', 'gdrive'] as const satisfies readonly Style[];

/**
 * Every valid {@link Appearance}, in the order the pickers offer them.
 *
 * @public
 */
export const APPEARANCES = ['system', 'light', 'dark'] as const satisfies readonly Appearance[];

/** The style applied when nothing is stored. */
export const DEFAULT_STYLE: Style = 'onedrive';

/** The appearance applied when nothing is stored. */
export const DEFAULT_APPEARANCE: Appearance = 'system';

const STYLE_KEY = 'solid-drive.style';
const APPEARANCE_KEY = 'solid-drive.appearance';
/** Key of versions that stored style and appearance as one "theme". */
const LEGACY_THEME_KEY = 'solid-drive.theme';
const CHANGE_EVENT = 'solid-drive:theme-changed';
const STYLE_ATTRIBUTE = 'data-theme';
const APPEARANCE_ATTRIBUTE = 'data-appearance';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Styles that ship a dark variant. The others show their light variant. */
const STYLES_WITH_DARK_VARIANT: readonly Style[] = ['onedrive', 'dropbox', 'gdrive'];

/**
 * Type guard for the {@link Style} union.
 *
 * @public
 */
export const isStyle = (value: unknown): value is Style =>
  (STYLES as readonly string[]).includes(value as string);

/**
 * Type guard for the {@link Appearance} union.
 *
 * @public
 */
export const isAppearance = (value: unknown): value is Appearance =>
  (APPEARANCES as readonly string[]).includes(value as string);

/**
 * Whether the style has a dark variant. Styles without one are shown in
 * their light variant whatever the appearance setting says.
 *
 * @public
 */
export const hasDarkVariant = (style: Style): boolean =>
  STYLES_WITH_DARK_VARIANT.includes(style);

/**
 * Maps a value stored by an earlier version (`solid-drive.theme`, which
 * held `light`, `dark`, `dropbox` or `gdrive`) onto style and appearance.
 * Returns `null` for anything else.
 *
 * @public
 */
export const migrateLegacyTheme = (
  legacy: unknown,
): { readonly style: Style; readonly appearance: Appearance } | null => {
  switch (legacy) {
    case 'light':
      return { style: 'onedrive', appearance: 'light' };
    case 'dark':
      return { style: 'onedrive', appearance: 'dark' };
    case 'dropbox':
      return { style: 'dropbox', appearance: DEFAULT_APPEARANCE };
    case 'gdrive':
      return { style: 'gdrive', appearance: DEFAULT_APPEARANCE };
    default:
      return null;
  }
};

/**
 * The variant that is shown for a style, an appearance setting, and the
 * operating system's preference.
 *
 * @public
 */
export const resolveAppearance = (
  style: Style,
  appearance: Appearance,
  systemPrefersDark: boolean,
): EffectiveAppearance => {
  if (!hasDarkVariant(style)) return 'light';
  if (appearance === 'system') return systemPrefersDark ? 'dark' : 'light';
  return appearance;
};

interface Preferences {
  readonly style: Style;
  readonly appearance: Appearance;
}

const DEFAULT_PREFERENCES: Preferences = {
  style: DEFAULT_STYLE,
  appearance: DEFAULT_APPEARANCE,
};

const tryRead = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const tryWrite = (key: string, value: string): boolean => {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

const tryRemove = (key: string): void => {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing to clean up if storage is unavailable.
  }
};

/**
 * Reads the preferences. A stored value from the earlier single "theme"
 * setting is migrated once: the new keys are written and the old one is
 * removed. If storage refuses the write, the old key stays and is read
 * again next time, so the choice is never lost.
 */
const readPreferences = (): Preferences => {
  const style = tryRead(STYLE_KEY);
  const appearance = tryRead(APPEARANCE_KEY);
  if (isStyle(style) || isAppearance(appearance)) {
    return {
      style: isStyle(style) ? style : DEFAULT_STYLE,
      appearance: isAppearance(appearance) ? appearance : DEFAULT_APPEARANCE,
    };
  }
  const legacy = tryRead(LEGACY_THEME_KEY);
  if (legacy === null) return DEFAULT_PREFERENCES;
  const migrated = migrateLegacyTheme(legacy);
  if (migrated === null) {
    tryRemove(LEGACY_THEME_KEY);
    return DEFAULT_PREFERENCES;
  }
  if (tryWrite(STYLE_KEY, migrated.style) && tryWrite(APPEARANCE_KEY, migrated.appearance)) {
    tryRemove(LEGACY_THEME_KEY);
  }
  return migrated;
};

const tryPersist = (preferences: Preferences): boolean => {
  const styleStored = tryWrite(STYLE_KEY, preferences.style);
  const appearanceStored = tryWrite(APPEARANCE_KEY, preferences.appearance);
  if (styleStored && appearanceStored) tryRemove(LEGACY_THEME_KEY);
  return styleStored && appearanceStored;
};

const systemPrefersDark = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(DARK_QUERY).matches;
};

const applyPreferences = ({ style, appearance }: Preferences): void => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute(STYLE_ATTRIBUTE, style);
  root.setAttribute(APPEARANCE_ATTRIBUTE, resolveAppearance(style, appearance, systemPrefersDark()));
};

/**
 * Calls `onChange` whenever the operating system switches between light
 * and dark. Returns the function that stops listening.
 */
const subscribeToSystemAppearance = (onChange: () => void): (() => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

let stopApplyingSystemChanges: (() => void) | null = null;

/**
 * Applies the stored style and appearance to `document.documentElement`
 * synchronously, migrating a value from an earlier version first. Call once
 * before React mounts to prevent a flash of the wrong look. It also keeps
 * the effective appearance current when the operating system switches
 * between light and dark, independent of which components are mounted.
 *
 * @public
 */
export const applyStoredTheme = (): void => {
  applyPreferences(readPreferences());
  stopApplyingSystemChanges?.();
  stopApplyingSystemChanges = subscribeToSystemAppearance(() =>
    applyPreferences(readPreferences()),
  );
};

const usePreferences = (): readonly [Preferences, (next: Partial<Preferences>) => void] => {
  const [preferences, setPreferencesState] = useState<Preferences>(readPreferences);

  useEffect(() => {
    applyPreferences(preferences);
    if (preferences.appearance !== 'system') return undefined;
    return subscribeToSystemAppearance(() => applyPreferences(preferences));
  }, [preferences]);

  useEffect(() => {
    const sync = () => {
      const stored = readPreferences();
      setPreferencesState((current) =>
        current.style === stored.style && current.appearance === stored.appearance
          ? current
          : stored,
      );
    };
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setPreferences = useCallback((next: Partial<Preferences>) => {
    // Merge into what is stored right now, not into this instance's state,
    // so two setters called in a row cannot overwrite each other.
    const merged = { ...readPreferences(), ...next };
    const persisted = tryPersist(merged);
    setPreferencesState(merged);
    applyPreferences(merged);
    if (persisted) {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    }
  }, []);

  return [preferences, setPreferences] as const;
};

/**
 * Reads and writes the active style, persisting to localStorage and
 * mirroring it onto `document.documentElement` as `data-theme`
 * (`onedrive`, `dropbox` or `gdrive`). Defaults to `onedrive`.
 *
 * Live instances stay in sync via a custom event plus the cross-tab
 * `storage` event.
 *
 * @public
 */
export const useStylePreference = (): readonly [Style, (next: Style) => void] => {
  const [{ style }, setPreferences] = usePreferences();
  const setStyle = useCallback((next: Style) => setPreferences({ style: next }), [setPreferences]);
  return [style, setStyle] as const;
};

/**
 * Reads and writes the appearance setting (`system`, `light` or `dark`),
 * persisting to localStorage. The effective light or dark variant is
 * mirrored onto `document.documentElement` as `data-appearance`. Defaults to
 * `system`, which follows the operating system, including changes while the
 * app is open.
 *
 * @public
 */
export const useAppearancePreference = (): readonly [Appearance, (next: Appearance) => void] => {
  const [{ appearance }, setPreferences] = usePreferences();
  const setAppearance = useCallback(
    (next: Appearance) => setPreferences({ appearance: next }),
    [setPreferences],
  );
  return [appearance, setAppearance] as const;
};
