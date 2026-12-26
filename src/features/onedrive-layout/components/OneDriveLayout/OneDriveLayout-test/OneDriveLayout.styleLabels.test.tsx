import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import { OneDriveLayout } from '../OneDriveLayout-file/OneDriveLayout';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';

vi.mock('@/features/onedrive-layout/components/TopBar', () => ({
  TopBar: ({ searchValue, createControl }: { searchValue: string; createControl?: ReactNode }) => (
    <top-bar data-testid="top-bar" data-search={searchValue}>
      {createControl}
    </top-bar>
  ),
}));

interface MockMyFilesViewProps {
  showUpload: boolean;
  showNewFolder: boolean;
  pickedFile?: File;
  selectedUri?: string;
  refreshNonce?: number;
  onUploadDone: () => void;
  onRequestUpload: () => void;
  onNewFolderDone: () => void;
  onSelect: (next: { kind: 'file'; uri: string; name: string }) => void;
}

const mockMyFilesViewProps = vi.fn<(props: MockMyFilesViewProps) => void>();
vi.mock('@/features/onedrive-layout/components/views/MyFilesView', () => ({
  MyFilesView: (props: MockMyFilesViewProps) => {
    mockMyFilesViewProps(props);
    return (
      <div
        data-testid="view-my-files"
        data-show-new-folder={String(props.showNewFolder)}
        data-show-upload={String(props.showUpload)}
      >
        <button type="button" data-testid="upload-done" onClick={() => props.onUploadDone()}>
          done
        </button>
        <button type="button" data-testid="request-upload" onClick={() => props.onRequestUpload()}>
          request upload
        </button>
        <button type="button" data-testid="new-folder-done" onClick={() => props.onNewFolderDone()}>
          folder done
        </button>
        <button
          type="button"
          data-testid="view-my-files-new-folder-done"
          onClick={() => props.onNewFolderDone()}
        >
          new-folder-done
        </button>
        <button
          type="button"
          data-testid="view-my-files-upload-done"
          onClick={() => props.onUploadDone()}
        >
          upload-done
        </button>
        <button
          type="button"
          data-testid="view-my-files-request-upload"
          onClick={() => props.onRequestUpload()}
        >
          request-upload
        </button>
        <button
          type="button"
          data-testid="select-row"
          onClick={() =>
            props.onSelect({
              kind: 'file',
              uri: 'https://pod/app/x.txt',
              name: 'x.txt',
            })
          }
        >
          select
        </button>
      </div>
    );
  },
}));

interface MockContextualToolbarProps {
  detailsOpen: boolean;
  onToggleDetails: () => void;
}
const mockContextualToolbarProps = vi.fn<(props: MockContextualToolbarProps) => void>();
vi.mock('@/features/onedrive-layout/components/ContextualToolbar', () => ({
  ContextualToolbar: (props: MockContextualToolbarProps) => {
    mockContextualToolbarProps(props);
    return (
      <div data-testid="contextual-toolbar">
        <button type="button" data-testid="toggle-details" onClick={props.onToggleDetails}>
          details
        </button>
      </div>
    );
  },
}));

const mockTrashViewProps = vi.fn<(props: { catalogUri?: string }) => void>();
vi.mock('@/features/onedrive-layout/components/views/TrashView', () => ({
  TrashView: (props: { catalogUri?: string }) => {
    mockTrashViewProps(props);
    return <div data-testid="view-trash" />;
  },
}));

interface MockDetailPanelProps {
  open: boolean;
  catalogUri?: string;
  onClose: () => void;
}
const mockDetailPanelProps = vi.fn<(props: MockDetailPanelProps) => void>();
vi.mock('@/features/onedrive-layout/components/DetailPanel', () => ({
  DetailPanel: (props: MockDetailPanelProps) => {
    mockDetailPanelProps(props);
    return (
      <div data-testid="detail-panel" data-open={String(props.open)}>
        <div data-testid="mock-detail-panel" data-open={String(props.open)} />
        <button
          type="button"
          data-testid="close-details"
          aria-label="panel-close"
          onClick={props.onClose}
        >
          close
        </button>
      </div>
    );
  },
}));

const loadedResourceUris: (string | undefined)[] = [];
const mockUseProfileFacts = vi.fn<(webId: string | undefined) => Record<string, unknown> | undefined>(
  () => undefined,
);
vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (webId: string | undefined) => mockUseProfileFacts(webId),
}));
const mockSession: {
  current: { webId: string | undefined; isActive: boolean };
} = { current: { webId: 'https://owner/me', isActive: true } };
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: mockSession.current, fetch: vi.fn() }),
  useResource: (uri: string | undefined) => {
    loadedResourceUris.push(uri);
    return null;
  },
  useLdo: () => ({ dataset: { match: () => [] } }),
}));

const mockDeleteResource = vi.fn().mockResolvedValue({ ok: true });
vi.mock('@/features/file-explorer/services/deleteResource', () => ({
  deleteResource: (...args: unknown[]) => mockDeleteResource(...args),
}));

const mockSoftDeleteFile = vi.fn().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod/trash/doc/' });
vi.mock('@/features/file-explorer/services/softDeleteFile', async (importOriginal) => ({
  FILE_CHANGED_DURING_DELETE: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFile')>()).FILE_CHANGED_DURING_DELETE,
  softDeleteFile: (...args: unknown[]) => mockSoftDeleteFile(...args),
}));

const mockSoftDeleteFolder = vi.fn().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod/trash/folder/' });
vi.mock('@/features/file-explorer/services/softDeleteFolder', async (importOriginal) => ({
  FOLDER_CHANGED_DURING_DELETE: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFolder')>()).FOLDER_CHANGED_DURING_DELETE,
  FOLDER_CHANGED_WHILE_MOVED: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFolder')>()).FOLDER_CHANGED_WHILE_MOVED,
  softDeleteFolder: (...args: unknown[]) => mockSoftDeleteFolder(...args),
}));

vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => ({
    storageRootUri: 'https://pod/',
    appContainerUri: 'https://pod/app/',
    currentUri: 'https://pod/app/',
    setCurrentUri: vi.fn(),
    breadcrumbs: [],
    setBreadcrumbs: vi.fn(),
    noStorageDetected: false,
    handleRetryStorage: vi.fn(),
    handleNavigate: vi.fn(),
    handleBreadcrumbClick: vi.fn(),
  }),
}));

vi.mock('@/features/file-explorer/hooks/useContacts', () => ({
  useContacts: () => [],
}));

const sampleCatalogEntry = {
  uri: 'https://pod/app/doc/index.ttl',
  conformsTo: 'https://schema.org/MediaObject',
  title: 'doc.pdf',
  description: 'a sample document',
  modified: '2026-04-01T00:00:00Z',
  publisher: 'https://owner/me',
  mediaType: 'application/pdf',
  byteSize: 1024,
  accessURL: 'https://pod/app/doc/binary',
};

const mockExtraCatalogEntries: { current: Array<typeof sampleCatalogEntry> } = { current: [] };
vi.mock('@/features/file-explorer/hooks/useCatalog', () => ({
  useCatalog: () => ({
    entries: [sampleCatalogEntry, ...mockExtraCatalogEntries.current],
    containerUris: new Set(['https://pod/app/doc/']),
    loading: false,
    error: null,
  }),
}));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isDeletable: () => false,
  isSolidContainer: () => true,
  isLoadable: () => false,
  isReadable: () => false,
  isReloadable: () => false,
}));

const mockResolveCatalogUri = vi.fn<(profile: unknown, storageRoot: unknown) => string>(
  () => 'https://pod/catalog',
);
const mockRemoveFromCatalog = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/solid/catalog', async (importOriginal) => ({
  isFolderEntry: (await importOriginal<typeof import('@/infrastructure/solid/catalog')>()).isFolderEntry,
  resolveCatalogUri: (profile: unknown, storageRoot: unknown) => mockResolveCatalogUri(profile, storageRoot),
  removeFromCatalog: (...args: unknown[]) => mockRemoveFromCatalog(...args),
}));

const mockRemoveCatalogRow = vi.fn().mockResolvedValue(undefined);
vi.mock('@/infrastructure/solid/catalogRowTarget', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalogRowTarget')>()),
  removeCatalogRow: (...args: unknown[]) => mockRemoveCatalogRow(...args),
}));

const mockClear = vi.fn();
const mockSelect = vi.fn();
type MockSelection = { kind: 'file' | 'folder'; uri: string; name: string };
const mockSelected: { current: MockSelection | null } = { current: null };
// The mock keeps real local state so selecting a row and clearing the
// selection both trigger a re-render, mirroring the real hook. Tests seed
// the initial selection by assigning to mockSelected.current before render.
vi.mock('@/features/onedrive-layout/hooks/useSelectedResource', async () => {
  const { useState } = await import('react');
  return {
    useSelectedResource: () => {
      const [selected, setSelected] = useState<MockSelection | null>(
        mockSelected.current,
      );
      return {
        selected,
        select: (next: MockSelection) => {
          mockSelect(next);
          setSelected(next);
        },
        clear: () => {
          mockClear();
          setSelected(null);
        },
      };
    },
  };
});

const mockShowSuccess = vi.fn();
const mockShowError = vi.fn();
const mockConfirm = vi.fn().mockResolvedValue(true);
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({
    showSuccess: mockShowSuccess,
    showError: mockShowError,
    confirm: mockConfirm,
  }),
}));

const mockCopyToClipboard = vi.fn().mockResolvedValue(true);
vi.mock('@/shared/utils/copyToClipboard', () => ({
  copyToClipboard: (text: string) => mockCopyToClipboard(text),
}));

const mockDownloadResource = vi.fn().mockResolvedValue({ ok: true });
vi.mock('@/features/file-explorer/services/downloadResource', () => ({
  downloadResource: (...args: unknown[]) => mockDownloadResource(...args),
}));

vi.mock('@/features/onedrive-layout/components/ShareDialog', () => ({
  ShareDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="mock-share-dialog" /> : null,
}));

const makeI18n = async () => {
  const instance = createInstance();
  await instance.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: {
      en: {
        translation: {
          oneDriveLayout: {
            create: 'Create',
            createOrUpload: 'Create or upload',
            myFiles: 'My Files',
            trash: 'Recycle bin',
            createMenu: { uploadFiles: 'Upload files', newFolder: 'New folder' },
            styleLabels: {
              dropbox: {
                myFiles: 'All files',
                trash: 'Deleted files',
                createOrUpload: 'New',
                createMenu: { uploadFiles: 'Upload' },
              },
              gdrive: { createOrUpload: 'New', myFiles: 'My Drive', trash: 'Trash' },
            },
          },
        },
      },
    },
  });
  return instance;
};

const renderLayout = async () => {
  const i18n = await makeI18n();
  return render(
    <I18nextProvider i18n={i18n}>
      <OneDriveLayout />
    </I18nextProvider>,
  );
};

describe('OneDriveLayout style-specific labels', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/?view=my-files');
  });

  it('shows one override in the rail item, the page heading and the create button', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    await renderLayout();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('My Drive');
    expect(screen.getByRole('button', { name: 'My Drive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
    expect(screen.queryByText('My Files')).toBeNull();
  });

  it('keeps the default words in another style', async () => {
    localStorage.setItem('solid-drive.style', 'onedrive');
    await renderLayout();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('My Files');
    expect(screen.getByRole('button', { name: 'My Files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create or upload' })).toBeInTheDocument();
  });

  it('renames the Recycle bin heading and rail item together', async () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    window.history.replaceState({}, '', '/?view=trash');
    await renderLayout();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Trash');
    expect(screen.getByRole('button', { name: 'Trash' })).toBeInTheDocument();
  });

  it('uses the Dropbox words for the rail, the heading, the New button and the action bar', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    await renderLayout();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('All files');
    expect(screen.getByRole('button', { name: 'All files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deleted files' })).toBeInTheDocument();
    expect(within(screen.getByTestId('top-bar')).getByRole('button', { name: 'New' })).toBeInTheDocument();
    const bar = document.querySelector('action-bar') as HTMLElement;
    expect(within(bar).getByRole('button', { name: 'Upload' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'New folder' })).toBeInTheDocument();
    expect(screen.queryByText('Recycle bin')).toBeNull();
  });
});
