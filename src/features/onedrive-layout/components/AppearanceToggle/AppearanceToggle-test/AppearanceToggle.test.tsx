import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { AppearanceToggle } from '../AppearanceToggle-file/AppearanceToggle';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, fallback?: string) => fallback ?? key],
}));

// No shipped style lacks a dark variant any more; the note is still driven by
// hasDarkVariant, so a test-only style stands in for one that does.
const noDarkVariantStyles: string[] = [];
vi.mock('@/features/onedrive-layout/hooks/useThemePreference', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/onedrive-layout/hooks/useThemePreference')>();
  return {
    ...actual,
    hasDarkVariant: (style: Parameters<typeof actual.hasDarkVariant>[0]) =>
      !noDarkVariantStyles.includes(style) && actual.hasDarkVariant(style),
  };
});

let capturedOnValueChange: ((value: string) => void) | undefined;

vi.mock('@radix-ui/react-select', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@radix-ui/react-select')>();
  return {
    ...actual,
    Root: (props: ComponentProps<typeof actual.Root>) => {
      capturedOnValueChange = props.onValueChange;
      return <actual.Root {...props} />;
    },
  };
});

const getTrigger = (): HTMLElement => screen.getByRole('combobox', { name: /appearance/i });
const originalMatchMedia = window.matchMedia;

describe('AppearanceToggle', () => {
  beforeEach(() => {
    noDarkVariantStyles.length = 0;
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-appearance');
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('is a labelled combobox that announces System as the default choice', () => {
    render(<AppearanceToggle />);
    expect(getTrigger()).toHaveTextContent(/system/i);
  });

  it('reflects the persisted appearance on the trigger', () => {
    localStorage.setItem('solid-drive.appearance', 'dark');
    render(<AppearanceToggle />);
    expect(getTrigger()).toHaveTextContent(/dark/i);
  });

  it(
    'offers exactly System, Light and Dark, each announced by its name',
    async () => {
      const user = userEvent.setup({ delay: null });
      render(<AppearanceToggle />);
      await user.click(getTrigger());
      await screen.findByRole('listbox');
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'System',
        'Light',
        'Dark',
      ]);
      expect(screen.getByRole('option', { name: 'System' })).toHaveAttribute('aria-selected', 'true');
    },
    15000,
  );

  it(
    'can be operated with the keyboard alone',
    async () => {
      const user = userEvent.setup({ delay: null });
      render(<AppearanceToggle />);
      getTrigger().focus();
      await user.keyboard('{Enter}');
      const system = await screen.findByRole('option', { name: 'System' });
      await waitFor(() => expect(system).toHaveFocus());
      await user.keyboard('{ArrowDown}');
      await waitFor(() => expect(screen.getByRole('option', { name: 'Light' })).toHaveFocus());
      await user.keyboard('{ArrowDown}');
      await waitFor(() => expect(screen.getByRole('option', { name: 'Dark' })).toHaveFocus());
      await user.keyboard('{Enter}');
      expect(localStorage.getItem('solid-drive.appearance')).toBe('dark');
      expect(getTrigger()).toHaveTextContent(/dark/i);
    },
    15000,
  );

  it(
    'choosing Dark persists it and applies the dark variant of OneDrive',
    async () => {
      const user = userEvent.setup({ delay: null });
      render(<AppearanceToggle />);
      await user.click(getTrigger());
      await user.click(await screen.findByRole('option', { name: 'Dark' }));
      expect(localStorage.getItem('solid-drive.appearance')).toBe('dark');
      expect(document.documentElement.getAttribute('data-appearance')).toBe('dark');
    },
    15000,
  );

  it('does not touch the style when the appearance changes', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const user = userEvent.setup({ delay: null });
    render(<AppearanceToggle />);
    await user.click(getTrigger());
    await user.click(await screen.findByRole('option', { name: 'Light' }));
    expect(localStorage.getItem('solid-drive.style')).toBe('gdrive');
  }, 15000);

  it('tells the user a style without a dark variant is shown light, and keeps Dark', () => {
    noDarkVariantStyles.push('dropbox');
    localStorage.setItem('solid-drive.style', 'dropbox');
    localStorage.setItem('solid-drive.appearance', 'dark');
    render(<AppearanceToggle />);
    const hint = screen.getByText(/no dark variant yet/i);
    expect(hint).toBeInTheDocument();
    expect(getTrigger()).toHaveAttribute('aria-describedby', hint.id);
    expect(getTrigger()).toHaveTextContent(/dark/i);
    expect(localStorage.getItem('solid-drive.appearance')).toBe('dark');
  });

  it('shows no note for OneDrive with Dark', () => {
    localStorage.setItem('solid-drive.appearance', 'dark');
    render(<AppearanceToggle />);
    expect(screen.queryByText(/no dark variant yet/i)).toBeNull();
  });

  it('shows Google Drive in its dark variant when Dark is chosen, without a note', () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    localStorage.setItem('solid-drive.appearance', 'dark');
    render(<AppearanceToggle />);
    expect(screen.queryByText(/no dark variant yet/i)).toBeNull();
    expect(document.documentElement.getAttribute('data-appearance')).toBe('dark');
  });

  it('shows Dropbox in its dark variant when Dark is chosen, without a note', () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    localStorage.setItem('solid-drive.appearance', 'dark');
    render(<AppearanceToggle />);
    expect(screen.queryByText(/no dark variant yet/i)).toBeNull();
    expect(document.documentElement.getAttribute('data-appearance')).toBe('dark');
  });

  it('shows no note for a style without a dark variant under System', () => {
    noDarkVariantStyles.push('dropbox');
    localStorage.setItem('solid-drive.style', 'dropbox');
    render(<AppearanceToggle />);
    expect(screen.queryByText(/no dark variant yet/i)).toBeNull();
  });

  it('ignores a value that is not an appearance', () => {
    render(<AppearanceToggle />);
    capturedOnValueChange?.('sepia');
    expect(localStorage.getItem('solid-drive.appearance')).toBeNull();
    expect(getTrigger()).toHaveTextContent(/system/i);
  });
});
