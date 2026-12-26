/**
 * The Recent view of the Google Drive style (`variant="all"`): every own
 * file and folder, newest first under period headings, 50 rows at a time,
 * filtered over all of them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { CatalogEntry } from '@/types';

const { mockTranslate } = vi.hoisted(() => ({
  mockTranslate: vi.fn((key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key)),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => [mockTranslate],
}));

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: 'https://owner.example/profile/card#me' }, fetch: vi.fn() }),
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: () => ({ webId: 'https://owner.example/profile/card#me', knows: [], storage: [] }),
}));

const showError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError }),
}));

vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  isFolderEntry: (await importOriginal<typeof import('@/infrastructure/solid/catalog')>()).isFolderEntry,
  resolveCatalogUri: () => 'https://owner.example/catalog.ttl',
}));

vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => ({ storageRootUri: 'https://owner.example/' }),
}));

const catalog: { files: CatalogEntry[]; folders: CatalogEntry[]; loading: boolean } = { files: [], folders: [], loading: false };
vi.mock('@/features/file-explorer/hooks/useCatalog', () => ({
  useCatalog: () => ({ entries: catalog.files, folderEntries: catalog.folders, loading: catalog.loading, error: null }),
}));

vi.mock('@/shared/utils/getProfileDisplayName', () => ({
  getProfileDisplayName: () => 'Alice',
}));

vi.mock('@/features/onedrive-layout/components/FilePreviewDialog', () => ({
  FilePreviewDialog: (props: { binaryUri: string }) => <div data-testid="preview-modal" data-uri={props.binaryUri} />,
}));

import { RecentView } from '../RecentView-file/RecentView';

const FOLDER_CLASS = 'https://purl.org/solid-drive/catalog#Folder';

const file = (index: number, modified: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  uri: `https://owner.example/docs/file-${index}/index.ttl`,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: `File ${index}`,
  description: '',
  modified,
  publisher: 'https://owner.example/profile/card#me',
  mediaType: 'application/pdf',
  byteSize: 1,
  accessURL: `https://owner.example/docs/file-${index}/file-${index}.pdf`,
  parentUri: 'https://owner.example/docs/',
  ...overrides,
});

const folder = (uri: string, title: string, modified: string, parentUri: string | undefined): CatalogEntry => ({
  uri,
  conformsTo: FOLDER_CLASS,
  title,
  description: '',
  modified,
  publisher: 'https://owner.example/profile/card#me',
  mediaType: '',
  byteSize: 0,
  accessURL: '',
  parentUri,
});

/** `count` files, one minute apart, the newest first; file 0 is the newest. */
const files = (count: number): CatalogEntry[] =>
  Array.from({ length: count }, (_unused, index) => file(index, new Date(Date.UTC(2026, 0, 1, 12, 0) - index * 60_000).toISOString()));

const rowTitles = () => [...document.querySelectorAll('.odl-recent-row__title')].map((title) => title.textContent);

describe('RecentView, the Recent view of the Google Drive style', () => {
  beforeEach(() => {
    catalog.files = [];
    catalog.folders = [];
    catalog.loading = false;
    showError.mockClear();
  });

  it('names itself recently-changed and heads the list "Recent"', () => {
    catalog.files = files(1);
    const { container } = render(<RecentView variant="all" />);
    expect(container.querySelector('onedrive-view[data-view-id="recently-changed"]')).not.toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Recent' })).toBeInTheDocument();
  });

  it('shows the first 50 of all items, and reaches every one, however old, 50 more at a time', () => {
    catalog.files = files(120);
    render(<RecentView variant="all" />);
    expect(rowTitles()).toHaveLength(50);
    expect(rowTitles()[0]).toBe('File 0');

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(rowTitles()).toHaveLength(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(rowTitles()).toHaveLength(120);
    expect(rowTitles()[119]).toBe('File 119');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('filters all items, not only the rows shown, and starts again at 50 after the filter changes', () => {
    catalog.files = files(120);
    render(<RecentView variant="all" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(rowTitles()).toHaveLength(100);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'File 119' } });
    expect(rowTitles()).toEqual(['File 119']);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(rowTitles()).toHaveLength(50);
  });

  it('lists own folders too, but not the storage root, and opens a folder in My Files', () => {
    const onOpenFolder = vi.fn();
    catalog.files = [file(1, '2026-01-01T10:00:00Z')];
    catalog.folders = [
      folder('https://owner.example/', 'Pod', '2026-01-03T10:00:00Z', undefined),
      folder('https://owner.example/docs/', 'Docs', '2026-01-02T10:00:00Z', 'https://owner.example/'),
    ];
    render(<RecentView variant="all" onOpenFolder={onOpenFolder} />);
    expect(rowTitles()).toEqual(['Docs', 'File 1']);

    fireEvent.click(screen.getByText('Docs'));
    expect(onOpenFolder).toHaveBeenCalledWith('https://owner.example/docs/');
    expect(screen.queryByTestId('preview-modal')).not.toBeInTheDocument();
  });

  it('opens a file in the preview', () => {
    catalog.files = [file(1, '2026-01-01T10:00:00Z')];
    render(<RecentView variant="all" onOpenFolder={vi.fn()} />);
    fireEvent.click(screen.getByText('File 1'));
    expect(screen.getByTestId('preview-modal')).toHaveAttribute('data-uri', 'https://owner.example/docs/file-1/file-1.pdf');
  });

  it('opens no folder row that stands for a place Solid.Drive must not open, and says why', () => {
    const onOpenFolder = vi.fn();
    catalog.folders = [folder('https://owner.example/profile/', 'Profile', '2026-01-02T10:00:00Z', 'https://owner.example/')];
    render(<RecentView variant="all" onOpenFolder={onOpenFolder} />);
    fireEvent.click(screen.getByText('Profile'));
    expect(onOpenFolder).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledWith('catalogRowTarget.openRefused');
    expect(mockTranslate).toHaveBeenCalledWith('catalogRowTarget.openRefused', { reason: 'catalogRowTarget.profile' });
  });

  it('says that changed files appear here when the Pod has none', () => {
    render(<RecentView variant="all" />);
    expect(screen.getByText('No recent files yet. Files you add or change will show up here.')).toBeInTheDocument();
  });

  it('says that nothing matches when the filter leaves no item', () => {
    catalog.files = files(3);
    render(<RecentView variant="all" />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing like this' } });
    expect(screen.getByText('No recent files match the filter.')).toBeInTheDocument();
  });

  it('shows the loading text on the first, empty load', () => {
    catalog.loading = true;
    render(<RecentView variant="all" />);
    expect(screen.getByText('Loading recent files…')).toBeInTheDocument();
  });
});
