import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SortState } from '@/features/onedrive-layout/hooks/useMyFilesSort';
import { MyFilesTableHead } from '../MyFilesView-file/MyFilesTableHead';

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, fallback?: string, vars?: Record<string, unknown>) => {
      if (vars?.column !== undefined && fallback) {
        return fallback.replace('{{column}}', String(vars.column));
      }
      return fallback ?? key;
    },
  ],
}));

const renderHead = (sort: SortState, onSortChange = vi.fn()) => {
  render(<MyFilesTableHead sort={sort} onSortChange={onSortChange} />);
  return onSortChange;
};

describe('MyFilesTableHead — sortable headers', () => {
  it('marks the active column ascending and the other sortable columns none', () => {
    renderHead({ key: 'name', direction: 'asc' });
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByRole('columnheader', { name: /Modified/ })).toHaveAttribute('aria-sort', 'none');
    expect(screen.getByRole('columnheader', { name: /File size/ })).toHaveAttribute('aria-sort', 'none');
  });

  it('reports descending for a descending sort', () => {
    renderHead({ key: 'modified', direction: 'desc' });
    expect(screen.getByRole('columnheader', { name: /Modified/ })).toHaveAttribute('aria-sort', 'descending');
  });

  it('does not offer a button or aria-sort on the Sharing column', () => {
    renderHead({ key: 'name', direction: 'asc' });
    const sharing = screen.getByRole('columnheader', { name: 'Sharing' });
    expect(sharing).not.toHaveAttribute('aria-sort');
    expect(screen.queryByRole('button', { name: /Sharing/ })).toBeNull();
  });

  it('gives each sortable header a button named by the column label alone', () => {
    renderHead({ key: 'name', direction: 'asc' });
    expect(screen.getByRole('button', { name: 'Name' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Modified' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File size' })).toBeInTheDocument();
  });

  it('shows the arrow only on the sorted column and flags its direction', () => {
    const { container } = render(
      <MyFilesTableHead sort={{ key: 'size', direction: 'desc' }} onSortChange={vi.fn()} />,
    );
    const arrows = container.querySelectorAll('.odl-files-table__sort-arrow');
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toHaveAttribute('data-direction', 'desc');
    expect(screen.getByRole('button', { name: 'File size' })).toContainElement(arrows[0] as HTMLElement);
  });

  it('sorts a new column ascending on click', async () => {
    const onSortChange = renderHead({ key: 'name', direction: 'asc' });
    await userEvent.click(screen.getByRole('button', { name: 'Modified' }));
    expect(onSortChange).toHaveBeenCalledWith({ key: 'modified', direction: 'asc' });
  });

  it('reverses the direction when the active column is activated again', async () => {
    const asc = renderHead({ key: 'name', direction: 'asc' });
    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(asc).toHaveBeenCalledWith({ key: 'name', direction: 'desc' });
  });

  it('switches a descending active column back to ascending', async () => {
    const onSortChange = renderHead({ key: 'name', direction: 'desc' });
    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(onSortChange).toHaveBeenCalledWith({ key: 'name', direction: 'asc' });
  });

  it('activates from the keyboard with Enter and Space', async () => {
    const user = userEvent.setup();
    const onSortChange = renderHead({ key: 'name', direction: 'asc' });
    await user.tab();
    expect(screen.getByRole('button', { name: 'Name' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'name', direction: 'desc' });
    await user.tab();
    expect(screen.getByRole('button', { name: 'Modified' })).toHaveFocus();
    await user.keyboard(' ');
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'modified', direction: 'asc' });
  });
});

describe('MyFilesTableHead — without sort props', () => {
  it('renders plain labels with no buttons and no aria-sort', () => {
    render(<MyFilesTableHead />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveAttribute('aria-sort');
  });
});
