/**
 * Public API surface for the OneDrive-inspired layout feature.
 *
 * Anything that needs to be consumed from outside this feature folder,
 * for example by `app/` or by `auth/Header`, MUST be re-exported here.
 * Direct imports into the feature's internal sub-paths from outside the
 * feature are considered a private-API leak and should be replaced with
 * imports from this barrel.
 *
 * @packageDocumentation
 */

export { OneDriveLayout } from './components/OneDriveLayout';
export { ExperienceSwitcher } from './components/ExperienceSwitcher';
export { NotificationBell } from './components/NotificationBell';
export { InstallAppButton } from './components/InstallAppButton';
export {
  useLayoutPreference,
  isLayout,
  type Layout,
} from './hooks/useLayoutPreference';
export {
  useStylePreference,
  useAppearancePreference,
  isStyle,
  isAppearance,
  hasDarkVariant,
  resolveAppearance,
  STYLES,
  APPEARANCES,
  type Style,
  type Appearance,
  type EffectiveAppearance,
} from './hooks/useThemePreference';
export {
  useExperiencePreference,
  isExperience,
  EXPERIENCES,
  type Experience,
} from './hooks/useExperiencePreference';
