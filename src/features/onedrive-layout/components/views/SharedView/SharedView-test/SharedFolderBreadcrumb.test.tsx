import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(_key: string, fallback?: string) => fallback ?? _key],
}));
vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

import { SharedFolderBreadcrumb } from '../SharedView-file/SharedFolderBreadcrumb';

const crumbs = () => screen.getAllByRole('button').map((button) => button.textContent);

describe('SharedFolderBreadcrumb', () => {
  it('shows the With-you list, then the path to the open folder, the open one last and inactive', () => {
    const onNavigate = vi.fn();
    render(
      <SharedFolderBreadcrumb
        folderUri="https://alice.example/trips/rome/"
        trail={[
          { uri: 'https://alice.example/trips/', title: 'Trips' },
          { uri: 'https://alice.example/trips/rome/', title: 'Rome' },
        ]}
        onNavigate={onNavigate}
      />,
    );
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument();
    expect(crumbs()).toEqual(['With you', 'Trips', 'Rome']);
    const open = screen.getByRole('button', { name: 'Rome' });
    expect(open).toBeDisabled();
    expect(open).toHaveAttribute('aria-current', 'location');
    fireEvent.click(screen.getByRole('button', { name: 'Trips' }));
    expect(onNavigate).toHaveBeenLastCalledWith('https://alice.example/trips/');
    fireEvent.click(screen.getByRole('button', { name: 'With you' }));
    expect(onNavigate).toHaveBeenLastCalledWith(null);
  });

  it('names the open folder by its address while the path to it is not known, or is that of another folder', () => {
    const { rerender } = render(
      <SharedFolderBreadcrumb folderUri="https://alice.example/trips/rome/" trail={[]} onNavigate={vi.fn()} />,
    );
    expect(crumbs()).toEqual(['With you', 'rome']);
    rerender(
      <SharedFolderBreadcrumb
        folderUri="https://alice.example/trips/rome/"
        trail={[{ uri: 'https://alice.example/trips/', title: 'Trips' }]}
        onNavigate={vi.fn()}
      />,
    );
    expect(crumbs()).toEqual(['With you', 'rome']);
  });
});
