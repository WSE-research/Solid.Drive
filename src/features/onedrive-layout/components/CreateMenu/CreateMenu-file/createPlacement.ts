/**
 * Where a style puts its create control.
 *
 * The OneDrive layout offers one create control (New folder, Upload files).
 * Styles differ in where the product they imitate shows it:
 *
 * - `rail`: at the top of the navigation rail (the Google Drive style).
 * - `title-row`: as a button at the right end of the page-title row (the
 *   OneDrive style).
 * - `top-bar`: as a button at the left of the top bar, next to the search
 *   field, plus an action bar on the page-title row of My Files that offers
 *   Upload and New folder directly (the Dropbox style). The rail keeps no
 *   create control.
 *
 * To place the control for another style, add its id to
 * {@link CREATE_PLACEMENT_BY_STYLE}. A new placement needs a branch in
 * `NavRail` (which draws the `rail` one) and in `OneDriveLayout` (which draws
 * the `title-row` and `top-bar` ones).
 *
 * @packageDocumentation
 */

import { useStylePreference, type Style } from '@/features/onedrive-layout/hooks/useThemePreference';

/** The places a style may put the create control. */
export type CreatePlacement = 'rail' | 'title-row' | 'top-bar';

/** The placement of every style. A style missing here uses `rail`. */
export const CREATE_PLACEMENT_BY_STYLE: Readonly<Partial<Record<Style, CreatePlacement>>> = {
  onedrive: 'title-row',
  dropbox: 'top-bar',
};

/**
 * The placement of the create control for `style`.
 *
 * @public
 */
export const createPlacementFor = (style: Style): CreatePlacement =>
  CREATE_PLACEMENT_BY_STYLE[style] ?? 'rail';

/**
 * The placement of the create control in the current style.
 *
 * @public
 */
export const useCreatePlacement = (): CreatePlacement => {
  const [style] = useStylePreference();
  return createPlacementFor(style);
};
