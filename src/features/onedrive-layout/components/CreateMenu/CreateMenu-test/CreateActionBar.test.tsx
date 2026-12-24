import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CreateActionBar } from '../CreateMenu-file/CreateActionBar';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, fallback?: string) => fallback ?? key],
}));

describe('CreateActionBar', () => {
  it('offers Upload and New folder as buttons', () => {
    render(<CreateActionBar onNewFolder={vi.fn()} onFilesPicked={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New folder' })).toBeInTheDocument();
  });

  it('calls onNewFolder when New folder is pressed', async () => {
    const onNewFolder = vi.fn();
    render(<CreateActionBar onNewFolder={onNewFolder} onFilesPicked={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'New folder' }));
    expect(onNewFolder).toHaveBeenCalledOnce();
  });

  it('opens the OS file picker when Upload is pressed', async () => {
    const { container } = render(<CreateActionBar onNewFolder={vi.fn()} onFilesPicked={vi.fn()} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, 'click');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Upload files' }));
    expect(clickSpy).toHaveBeenCalledOnce();
  });

  it('forwards the picked files and ignores an empty pick', async () => {
    const onFilesPicked = vi.fn();
    const { container } = render(<CreateActionBar onNewFolder={vi.fn()} onFilesPicked={onFilesPicked} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['hello'], 'a.txt', { type: 'text/plain' });
    await userEvent.setup().upload(input, file);
    expect(onFilesPicked).toHaveBeenCalledWith([file]);

    onFilesPicked.mockClear();
    Object.defineProperty(input, 'files', { configurable: true, get: () => null });
    fireEvent.change(input);
    expect(onFilesPicked).not.toHaveBeenCalled();
  });
});
