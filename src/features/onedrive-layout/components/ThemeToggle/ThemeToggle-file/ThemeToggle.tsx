/**
 * Labeled dropdown letting the user pick a style (OneDrive, Dropbox, Google
 * Drive), or drop back to the classic shell. Rendered inside the gear
 * (Settings) menu as a "Style [OneDrive v]" row, matching the OneDrive reference UI.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import * as Select from '@radix-ui/react-select';
import { useTranslation } from 'react-i18next';
import {
  EXPERIENCES,
  isExperience,
  useExperiencePreference,
  type Experience,
} from '@/features/onedrive-layout/hooks/useExperiencePreference';
import { CheckmarkIcon, ChevronDownIcon } from '@/features/onedrive-layout/icons';

interface ThemeOptionProps {
  value: Experience;
  label: string;
}

const ThemeOption: FunctionComponent<ThemeOptionProps> = ({ value, label }) => (
  <Select.Item value={value} className="theme-toggle__item">
    <Select.ItemIndicator className="theme-toggle__item-indicator">
      <CheckmarkIcon aria-hidden focusable={false} />
    </Select.ItemIndicator>
    <Select.ItemText>{label}</Select.ItemText>
  </Select.Item>
);

/**
 * Renders the Style select bound to the persisted experience preference
 * (the layout and style axes combined). Picking a style keeps the OneDrive
 * shell mounted and restyles it; picking "Classic" drops back to the
 * classic shell.
 *
 * @public
 */
export const ThemeToggle: FunctionComponent = () => {
  const [translate] = useTranslation();
  const [experience, setExperience] = useExperiencePreference();

  const handleValueChange = (value: string) => {
    if (isExperience(value)) setExperience(value);
  };

  const triggerLabel = translate('oneDriveLayout.style', 'Style');
  // Derived from EXPERIENCES so adding a style cannot leave the picker
  // behind; the labels map is keyed by Experience, so TypeScript flags a
  // missing entry.
  const labels: Record<Experience, string> = {
    classic: translate('oneDriveLayout.classic', 'Classic'),
    onedrive: translate('oneDriveLayout.styleOption.onedrive', 'OneDrive'),
    dropbox: translate('oneDriveLayout.styleOption.dropbox', 'Dropbox'),
    gdrive: translate('oneDriveLayout.styleOption.gdrive', 'Google Drive'),
  };
  const options: ThemeOptionProps[] = EXPERIENCES.map((value) => ({
    value,
    label: labels[value],
  }));

  return (
    <theme-toggle-row>
      <Select.Root value={experience} onValueChange={handleValueChange}>
        <Select.Trigger className="theme-toggle__trigger" aria-label={triggerLabel}>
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
              {options.map((option) => (
                <ThemeOption key={option.value} value={option.value} label={option.label} />
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </theme-toggle-row>
  );
};
