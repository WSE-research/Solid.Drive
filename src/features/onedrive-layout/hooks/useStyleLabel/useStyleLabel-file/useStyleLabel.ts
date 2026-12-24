/**
 * Labels as the current style names them.
 *
 * Each style of the OneDrive layout (OneDrive, Dropbox, Google Drive) may
 * call the same Solid.Drive view or action by its product's own word: "My
 * Drive" for My Files, "Trash" for the Recycle bin, and so on. A style adds
 * such a word as an *override* of an existing translation key; every text
 * without an override keeps Solid.Drive's own word.
 *
 * The override of `oneDriveLayout.<path>` for the style `<style>` lives at
 * `oneDriveLayout.styleLabels.<style>.<path>`. The lookup order is the
 * override, then the default key, then the fallback text. A missing
 * override is not an error: it produces no i18next missing-key warning and
 * never shows a raw key.
 *
 * Only the OneDrive layout uses this. The classic layout calls the plain
 * translate function and never sees an override.
 *
 * @packageDocumentation
 */

import { useCallback } from 'react';
import type { i18n as I18n } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useStylePreference, type Style } from '@/features/onedrive-layout/hooks/useThemePreference';

/** The part of i18next's `t` that this module needs. */
export type TranslateFunction = (
  key: string,
  fallbackOrOptions?: string | Record<string, unknown>,
  options?: Record<string, unknown>,
) => string;

/** Translates a key as the current style names it. */
export type StyleLabelFunction = (
  key: string,
  fallbackOrOptions?: string | Record<string, unknown>,
  options?: Record<string, unknown>,
) => string;

const DEFAULT_PREFIX = 'oneDriveLayout.';
const OVERRIDE_PREFIX = 'oneDriveLayout.styleLabels.';

/**
 * Returned by the probe lookup when no override exists. A value no
 * translation will ever contain.
 */
const NO_OVERRIDE = '\u0000solid-drive:no-style-override\u0000';

/** The part of the i18next instance used to look for an override. */
export type ResourceSource = Pick<I18n, 'getResource' | 'resolvedLanguage' | 'language' | 'options'>;

/**
 * Whether the current language itself holds `key`. Unlike a translation
 * lookup this does not fall back to another language (a German user must
 * not get an English override) and never logs a missing key.
 */
const holdsResource = (source: ResourceSource, key: string): boolean => {
  const language = source.resolvedLanguage ?? source.language;
  const namespace = [source.options?.defaultNS].flat()[0] || 'translation';
  return typeof source.getResource(language, namespace, key) === 'string';
};

/** Calls `translate` with exactly the arguments that were given. */
const callTranslate = (
  translate: TranslateFunction,
  key: string,
  fallbackOrOptions?: string | Record<string, unknown>,
  options?: Record<string, unknown>,
): string => {
  if (options !== undefined) return translate(key, fallbackOrOptions, options);
  if (fallbackOrOptions !== undefined) return translate(key, fallbackOrOptions);
  return translate(key);
};

/**
 * The key under which a style's override of `key` is stored, or `null` when
 * `key` is not a `oneDriveLayout.` key (only those can be overridden) or is
 * itself inside the override tree.
 *
 * @public
 */
export const styleLabelKey = (style: Style, key: string): string | null => {
  if (!key.startsWith(DEFAULT_PREFIX) || key.startsWith(OVERRIDE_PREFIX)) return null;
  return `${OVERRIDE_PREFIX}${style}.${key.slice(DEFAULT_PREFIX.length)}`;
};

/**
 * Translates `key` as `style` names it: the style's override if there is
 * one, otherwise exactly what `translate(key, ...)` returns. The extra
 * arguments are passed on like `translate`'s own, so interpolation works.
 *
 * With the i18next instance as `source`, an override is looked up in the
 * current language only. Without it (a stand-in `translate` in a test) the
 * override is probed through `translate` itself.
 *
 * @public
 */
export const translateForStyle = (
  translate: TranslateFunction,
  style: Style,
  key: string,
  fallbackOrOptions?: string | Record<string, unknown>,
  options?: Record<string, unknown>,
  source?: ResourceSource,
): string => {
  const overrideKey = styleLabelKey(style, key);
  if (overrideKey !== null && source) {
    if (holdsResource(source, overrideKey)) {
      return callTranslate(translate, overrideKey, fallbackOrOptions, options);
    }
  } else if (overrideKey !== null) {
    // The default value turns a missing override into a plain return value
    // instead of a missing-key event or a raw key.
    const found =
      typeof fallbackOrOptions === 'object'
        ? translate(overrideKey, { ...fallbackOrOptions, defaultValue: NO_OVERRIDE })
        : callTranslate(translate, overrideKey, NO_OVERRIDE, options);
    if (found !== NO_OVERRIDE) return found;
  }
  return callTranslate(translate, key, fallbackOrOptions, options);
};

/**
 * Returns a `translate`-like function bound to the current style (see
 * {@link translateForStyle}). It changes identity when the style or the
 * language changes, so components that use it re-render.
 *
 * @public
 */
export const useStyleLabel = (): StyleLabelFunction => {
  const [translate, i18n] = useTranslation();
  const [style] = useStylePreference();
  return useCallback<StyleLabelFunction>(
    (key, fallbackOrOptions, options) =>
      translateForStyle(translate as unknown as TranslateFunction, style, key, fallbackOrOptions, options, i18n),
    [translate, i18n, style],
  );
};
