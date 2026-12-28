import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { CatalogEntry } from '@/types';
import { FOLDER_CLASS_URI } from '@/infrastructure/solid/catalog';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (key: string, options?: string | { reason?: string }) => {
    if (typeof options === 'string') return options;
    return options?.reason ? `${key}(${options.reason})` : key;
  },
}));

const mockSetView = vi.fn();
const mockSetSharedFolder = vi.fn();
vi.mock('@/features/onedrive-layout/hooks/useViewParam', () => ({
  useViewParam: () => ['starred', mockSetView],
  useSharedFolderParam: () => [null, mockSetSharedFolder],
}));

const mockDownloadResource = vi.fn();
vi.mock('@/features/file-explorer/services/downloadResource', () => ({
  downloadResource: (...args: unknown[]) => mockDownloadResource(...args),
}));

let lastPreviewProps: Record<string, unknown> | undefined;
vi.mock('@/features/onedrive-layout/components/FilePreviewDialog', () => ({
  FilePreviewDialog: (props: Record<string, unknown>) => {
    lastPreviewProps = props;
    const onOpenChange = props.onOpenChange as (next: boolean) => void;
    const onDownload = props.onDownload as () => void;
    return (
      <div data-testid="preview" data-uri={props.binaryUri as string}>
        <button type="button" onClick={() => onOpenChange(true)}>stay</button>
        <button type="button" onClick={() => onOpenChange(false)}>close</button>
        <button type="button" onClick={onDownload}>download</button>
      </div>
    );
  },
}));

import { StarredItemIcon, StarredItemPreview, useStarredItemOpener, type StarredItem } from '../index';
import { ALICE, APP, ROOT, starredValue } from './starredTestContext';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';

const BOB = 'https://bob.example/profile/card#me';

const row = (overrides: Partial<CatalogEntry>): CatalogEntry => ({
  uri: `${APP}report.pdf/index.ttl`,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: 'Report',
  description: '',
  modified: '2026-12-20T10:00:00.000Z',
  publisher: ALICE,
  mediaType: 'application/pdf',
  byteSize: 10,
  accessURL: `${APP}report.pdf/report.pdf`,
  ...overrides,
});

const item = (overrides: Partial<StarredItem>): StarredItem => ({
  uri: `${APP}report.pdf/`,
  kind: 'file',
  name: 'Report',
  modified: undefined,
  starredAt: '2026-12-01T00:00:00.000Z',
  sharedBy: undefined,
  row: row({}),
  ...overrides,
});

let value = starredValue();
const wrapper = ({ children }: { children: ReactNode }) => <StarredContext.Provider value={value}>{children}</StarredContext.Provider>;

beforeEach(() => {
  vi.clearAllMocks();
  value = starredValue();
  lastPreviewProps = undefined;
  mockDownloadResource.mockResolvedValue({ ok: true });
});

describe('useStarredItemOpener', () => {
  it('opens an own folder in My Files and a shared folder in the Shared view, inside that folder', () => {
    const onOpenFolder = vi.fn();
    const { result } = renderHook(() => useStarredItemOpener(onOpenFolder), { wrapper });
    act(() => result.current.open(item({ uri: `${APP}holidays/`, kind: 'folder', row: row({ uri: `${APP}holidays/`, conformsTo: FOLDER_CLASS_URI }) })));
    expect(onOpenFolder).toHaveBeenCalledWith(`${APP}holidays/`);
    act(() => result.current.open(item({ uri: 'https://bob.example/x/', kind: 'folder', sharedBy: BOB })));
    expect(mockSetView).toHaveBeenCalledWith('shared');
    expect(mockSetSharedFolder).toHaveBeenCalledWith('https://bob.example/x/');
    expect(mockSetView.mock.invocationCallOrder[0]).toBeLessThan(mockSetSharedFolder.mock.invocationCallOrder[0]);
    expect(onOpenFolder).toHaveBeenCalledTimes(1);
    expect(result.current.preview).toBeNull();
  });

  it('previews an own catalogued file through the binary its row names', () => {
    const { result } = renderHook(() => useStarredItemOpener(vi.fn()), { wrapper });
    act(() => result.current.open(item({})));
    expect(result.current.preview).toEqual({ binaryUri: `${APP}report.pdf/report.pdf`, title: 'Report', mediaType: 'application/pdf' });
    act(() => result.current.closePreview());
    expect(result.current.preview).toBeNull();
  });

  it('previews a plain own file through its address', () => {
    const { result } = renderHook(() => useStarredItemOpener(vi.fn()), { wrapper });
    act(() => result.current.open(item({ uri: `${ROOT}notes.txt`, name: 'notes.txt', row: undefined })));
    expect(result.current.preview).toEqual({ binaryUri: `${ROOT}notes.txt`, title: 'notes.txt', mediaType: '' });
  });

  it('previews a file a contact shares through the address the contact names', () => {
    const { result } = renderHook(() => useStarredItemOpener(vi.fn()), { wrapper });
    const shared = row({ uri: 'https://bob.example/a/menu.png/index.ttl', accessURL: 'https://bob.example/a/menu.png/menu.png', mediaType: 'image/png' });
    act(() => result.current.open(item({ uri: 'https://bob.example/a/menu.png/', name: 'Menu', sharedBy: BOB, row: shared })));
    expect(result.current.preview).toEqual({ binaryUri: 'https://bob.example/a/menu.png/menu.png', title: 'Menu', mediaType: 'image/png' });
    act(() => result.current.open(item({ uri: 'https://bob.example/b/', name: 'B', sharedBy: BOB, row: row({ uri: 'https://bob.example/b/index.ttl', accessURL: '' }) })));
    expect(result.current.preview?.binaryUri).toBe('https://bob.example/b/index.ttl');
    act(() => result.current.open(item({ uri: 'https://bob.example/c', name: 'C', sharedBy: BOB, row: undefined })));
    expect(result.current.preview).toEqual({ binaryUri: 'https://bob.example/c', title: 'C', mediaType: '' });
  });

  it('refuses, with the reason, an own row that names no binary or stands for nothing Solid.Drive stores', () => {
    const { result } = renderHook(() => useStarredItemOpener(vi.fn()), { wrapper });
    act(() => result.current.open(item({ row: row({ accessURL: '' }) })));
    expect(value.reportError).toHaveBeenLastCalledWith('catalogRowTarget.openRefused(catalogRowTarget.binaryUnknown)');
    act(() => result.current.open(item({ row: row({ accessURL: 'https://evil.example/x.pdf' }) })));
    expect(value.reportError).toHaveBeenLastCalledWith('catalogRowTarget.openRefused(catalogRowTarget.notInLayout)');
    act(() => result.current.open(item({ row: row({ uri: 'https://evil.example/x/index.ttl' }) })));
    expect(value.reportError).toHaveBeenLastCalledWith('catalogRowTarget.openRefused(catalogRowTarget.outsideStorage)');
    expect(result.current.preview).toBeNull();
  });

  it('downloads the previewed file, and says so when that fails', async () => {
    const { result } = renderHook(() => useStarredItemOpener(vi.fn()), { wrapper });
    await act(async () => result.current.downloadPreview());
    expect(mockDownloadResource).not.toHaveBeenCalled();

    act(() => result.current.open(item({})));
    await act(async () => result.current.downloadPreview());
    expect(mockDownloadResource).toHaveBeenCalledWith(`${APP}report.pdf/report.pdf`, 'Report', value.solidFetch);
    expect(value.reportError).not.toHaveBeenCalled();

    mockDownloadResource.mockResolvedValue({ ok: false, reason: 'HTTP 500' });
    await act(async () => result.current.downloadPreview());
    expect(value.reportError).toHaveBeenCalledWith('Download failed: HTTP 500');
  });
});

describe('StarredItemPreview', () => {
  const Harness = () => {
    const opener = useStarredItemOpener(vi.fn());
    return (
      <>
        <button type="button" onClick={() => opener.open(item({}))}>open</button>
        <StarredItemPreview opener={opener} />
      </>
    );
  };

  it('shows the dialog for the open file, closes it, and downloads from it', async () => {
    render(<Harness />, { wrapper });
    expect(screen.queryByTestId('preview')).toBeNull();
    fireEvent.click(screen.getByText('open'));
    expect(screen.getByTestId('preview')).toHaveAttribute('data-uri', `${APP}report.pdf/report.pdf`);
    expect(lastPreviewProps).toMatchObject({ title: 'Report', mediaType: 'application/pdf', solidFetch: value.solidFetch });
    fireEvent.click(screen.getByText('stay'));
    expect(screen.getByTestId('preview')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText('download'));
    });
    expect(mockDownloadResource).toHaveBeenCalled();
    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByTestId('preview')).toBeNull();
  });

  it('shows nothing without the session fetch', () => {
    value = starredValue({ solidFetch: undefined });
    render(<Harness />, { wrapper });
    fireEvent.click(screen.getByText('open'));
    expect(screen.queryByTestId('preview')).toBeNull();
  });
});

describe('StarredItemIcon', () => {
  it('draws the folder icon for a folder and a file type icon for a file', () => {
    const { container, rerender } = render(<StarredItemIcon item={item({ kind: 'folder', row: undefined })} size={20} />);
    const folder = container.innerHTML;
    expect(container.querySelector('svg')).toHaveAttribute('width', '20');
    rerender(<StarredItemIcon item={item({})} size={20} />);
    expect(container.innerHTML).not.toBe(folder);
    rerender(<StarredItemIcon item={item({ row: undefined, name: 'notes.txt' })} size={16} />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
