import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { ThemeToggle } from '../ThemeToggle-file/ThemeToggle';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, fallback?: string) => fallback ?? key],
}));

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

describe('ThemeToggle', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    // ThemeToggle only ever mounts inside the OneDrive shell's Settings
    // menu, so the layout preference is always 'onedrive' by the time it
    // renders; the merged experience otherwise collapses to 'classic'
    // regardless of the stored theme.
    localStorage.setItem('solid-drive.layout', 'onedrive');
  });

  it('renders a labeled trigger that exposes the current style', () => {
    render(<ThemeToggle />);
    const trigger = screen.getByRole('combobox', { name: /style/i });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveTextContent(/onedrive/i);
  });

  it('reflects the persisted style preference on the trigger', () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    render(<ThemeToggle />);
    expect(screen.getByRole('combobox', { name: /style/i })).toHaveTextContent(
      /google drive/i,
    );
  });

  it('shows Classic on the trigger when the classic layout is persisted', () => {
    localStorage.setItem('solid-drive.layout', 'classic');
    render(<ThemeToggle />);
    expect(screen.getByRole('combobox', { name: /style/i })).toHaveTextContent(
      /classic/i,
    );
  });

  it(
    'opens the listbox with Classic plus every style, with no separate light and dark entries',
    async () => {
      const user = userEvent.setup({ delay: null });
      render(<ThemeToggle />);
      await user.click(screen.getByRole('combobox', { name: /style/i }));
      const listbox = await screen.findByRole('listbox');
      expect(listbox).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /classic/i })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /onedrive/i })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /light|dark/i })).toBeNull();
      expect(screen.getByRole('option', { name: /dropbox/i })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /google drive/i })).toBeInTheDocument();
      expect(screen.getAllByRole('option')).toHaveLength(4);
    },
    15000,
  );

  it(
    'selecting OneDrive from Dropbox persists the style and keeps the appearance',
    async () => {
      localStorage.setItem('solid-drive.style', 'dropbox');
      localStorage.setItem('solid-drive.appearance', 'dark');
      const user = userEvent.setup({ delay: null });
      render(<ThemeToggle />);
      await user.click(screen.getByRole('combobox', { name: /style/i }));
      await user.click(await screen.findByRole('option', { name: /onedrive/i }));
      expect(localStorage.getItem('solid-drive.style')).toBe('onedrive');
      expect(localStorage.getItem('solid-drive.appearance')).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('onedrive');
    },
    15000,
  );

  it(
    'selecting Dropbox persists the value and mirrors it onto documentElement',
    async () => {
      const user = userEvent.setup({ delay: null });
      render(<ThemeToggle />);
      await user.click(screen.getByRole('combobox', { name: /style/i }));
      await user.click(await screen.findByRole('option', { name: /dropbox/i }));
      expect(localStorage.getItem('solid-drive.style')).toBe('dropbox');
      // DropboxTheme.css is keyed entirely off this attribute value.
      expect(document.documentElement.getAttribute('data-theme')).toBe('dropbox');
      expect(screen.getByRole('combobox', { name: /style/i })).toHaveTextContent(
        /dropbox/i,
      );
    },
    15000,
  );

  it('reflects a persisted Dropbox preference on the trigger', () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    render(<ThemeToggle />);
    expect(screen.getByRole('combobox', { name: /style/i })).toHaveTextContent(
      /dropbox/i,
    );
  });

  it(
    'selecting Classic persists the layout preference and leaves the style untouched',
    async () => {
      localStorage.setItem('solid-drive.style', 'gdrive');
      const user = userEvent.setup({ delay: null });
      render(<ThemeToggle />);
      await user.click(screen.getByRole('combobox', { name: /style/i }));
      await user.click(await screen.findByRole('option', { name: /classic/i }));
      expect(localStorage.getItem('solid-drive.layout')).toBe('classic');
      expect(localStorage.getItem('solid-drive.style')).toBe('gdrive');
    },
    15000,
  );

  it('ignores a value from onValueChange that is not a known experience', () => {
    render(<ThemeToggle />);
    capturedOnValueChange?.('not-a-real-experience');
    expect(localStorage.getItem('solid-drive.style')).toBeNull();
    expect(screen.getByRole('combobox', { name: /style/i })).toHaveTextContent(/onedrive/i);
  });
});
