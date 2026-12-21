/**
 * Labeled dropdown letting the user pick the appearance: System, Light or
 * Dark. Rendered inside the gear (Settings) menu as an "Appearance
 * [System v]" row below the Style row. Reuses the `theme-toggle__*` select
 * styles.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import * as Select from '@radix-ui/react-select';
import { useTranslation } from 'react-i18next';
import {
  APPEARANCES,
  hasDarkVariant,
  isAppearance,
  useAppearancePreference,
  useStylePreference,
  type Appearance,
} from '@/features/onedrive-layout/hooks/useThemePreference';
import { CheckmarkIcon, ChevronDownIcon } from '@/features/onedrive-layout/icons';

const HINT_ID = 'appearance-toggle-hint';

/**
 * Renders the Appearance select bound to the persisted preference. When the
 * current style has no dark variant and Dark is chosen, a note says that the
 * style is shown light while the choice is kept.
 *
 * @public
 */
export const AppearanceToggle: FunctionComponent = () => {
  const [translate] = useTranslation();
  const [appearance, setAppearance] = useAppearancePreference();
  const [style] = useStylePreference();

  const handleValueChange = (value: string) => {
    if (isAppearance(value)) setAppearance(value);
  };

  // Keyed by Appearance, so TypeScript flags a missing entry.
  const labels: Record<Appearance, string> = {
    system: translate('oneDriveLayout.appearanceOption.system', 'System'),
    light: translate('oneDriveLayout.appearanceOption.light', 'Light'),
    dark: translate('oneDriveLayout.appearanceOption.dark', 'Dark'),
  };
  const showHint = appearance === 'dark' && !hasDarkVariant(style);

  return (
    <appearance-toggle-row>
      <Select.Root value={appearance} onValueChange={handleValueChange}>
        <Select.Trigger
          className="theme-toggle__trigger"
          aria-label={translate('oneDriveLayout.appearance', 'Appearance')}
          aria-describedby={showHint ? HINT_ID : undefined}
        >
          <Select.Value />
          <Select.Icon className="theme-toggle__chevron" aria-hidden>
            <ChevronDownIcon focusable={false} />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content
            className="theme-toggle__content"
            position="popper"
            sideOffset={4}
          >
            <Select.Viewport>
              {APPEARANCES.map((value) => (
                <Select.Item key={value} value={value} className="theme-toggle__item">
                  <Select.ItemIndicator className="theme-toggle__item-indicator">
                    <CheckmarkIcon aria-hidden focusable={false} />
                  </Select.ItemIndicator>
                  <Select.ItemText>{labels[value]}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      {showHint && (
        <p id={HINT_ID} className="appearance-toggle__hint">
          {translate(
            'oneDriveLayout.appearanceDarkUnavailable',
            'This style has no dark variant yet. It is shown in its light variant and your choice is kept.',
          )}
        </p>
      )}
    </appearance-toggle-row>
  );
};
