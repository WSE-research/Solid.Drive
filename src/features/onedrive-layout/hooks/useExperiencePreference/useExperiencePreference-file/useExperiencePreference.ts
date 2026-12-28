/**
 * Hook exposing the layout and style preferences as one "experience" value:
 * the classic shell, or the OneDrive shell wearing one of its styles.
 *
 * The two stored preferences are orthogonal — `solid-drive.layout` picks the
 * shell, `solid-drive.style` restyles the OneDrive one — but users pick a
 * *look*, not a pair of axes. Both places that offer the look as one flat
 * list (the landing page's experience picker before login, the classic
 * header's switcher after it) go through this hook, so the rule for what a
 * pick writes lives in exactly one place.
 *
 * @packageDocumentation
 */

import { useCallback } from 'react';
import { useLayoutPreference } from '@/features/onedrive-layout/hooks/useLayoutPreference';
import {
  STYLES,
  useStylePreference,
  type Style,
} from '@/features/onedrive-layout/hooks/useThemePreference';

/**
 * What the user picks: the classic layout, or one style of the OneDrive
 * shell. Every style is its own experience. Light and dark are not part of
 * it: the appearance is a separate setting.
 *
 * @public
 */
export type Experience = 'classic' | Style;

/**
 * Every valid {@link Experience}, in the order the pickers offer them.
 * Derived from `STYLES`, so a new style joins every experience picker by
 * construction.
 *
 * @public
 */
export const EXPERIENCES = ['classic', ...STYLES] as const satisfies readonly Experience[];

/**
 * Type guard for the {@link Experience} union. Exported so call sites that
 * receive untyped values from DOM events can narrow them against a single
 * source of truth.
 *
 * @public
 */
export const isExperience = (value: unknown): value is Experience =>
  (EXPERIENCES as readonly string[]).includes(value as string);

/**
 * Reads and writes the active experience, translating it into the two
 * preferences underneath.
 *
 * Picking a style writes BOTH halves (layout `onedrive` plus that style), so
 * one interaction lands the user in the restyled shell. Picking `classic`
 * moves only the layout axis: the style restyles the OneDrive shell alone, and
 * the last style choice should survive a later return to it.
 *
 * @public
 */
export const useExperiencePreference = (): readonly [
  Experience,
  (next: Experience) => void,
] => {
  const [layout, setLayout] = useLayoutPreference();
  const [style, setStyle] = useStylePreference();

  const experience: Experience = layout === 'onedrive' ? style : 'classic';

  const setExperience = useCallback(
    (next: Experience) => {
      if (next === 'classic') {
        setLayout('classic');
        return;
      }
      setLayout('onedrive');
      if (next !== style) setStyle(next);
    },
    [setLayout, setStyle, style],
  );

  return [experience, setExperience] as const;
};
