import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OneDriveLayout } from '../OneDriveLayout-file/OneDriveLayout';

vi.mock('@/features/onedrive-layout/components/NavRail', () => ({
  NavRail: ({
    onFilesPicked,
    onNewFolder,
  }: {
    onNewFolder: () => void;
    onFilesPicked: (files: File[]) => void;
  }) => (
    <nav-rail data-testid="nav-rail">
      <button
        type="button"
        data-testid="nav-pick-files"
        onClick={() =>
          onFilesPicked?.([new File(['x'], 'pick.txt', { type: 'text/plain' })])
        }
      >
        pick
      </button>
      <button
        type="button"
        data-testid="nav-new-folder"
        onClick={() => onNewFolder?.()}
      >
        new folder
      </button>
      <button
        type="button"
        data-testid="nav-rail-new-folder"
        onClick={() => onNewFolder?.()}
      >
        new folder
      </button>
      <button
        type="button"
        data-testid="nav-rail-upload"
        onClick={() =>
          onFilesPicked?.([new File(['x'], 'pick.txt', { type: 'text/plain' })])
        }
      >
        upload
      </button>
    </nav-rail>
  ),
}));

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

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, fallback?: unknown) =>
      typeof fallback === 'string' ? fallback : ((fallback as { defaultValue?: string } | undefined)?.defaultValue ?? key),
  ],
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

const mockSetCurrentUri = vi.fn();
vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => ({
    storageRootUri: 'https://pod/',
    appContainerUri: 'https://pod/app/',
    currentUri: 'https://pod/app/',
    setCurrentUri: mockSetCurrentUri,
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

vi.mock('@/features/onedrive-layout/components/views/StarredView', () => ({
  StarredView: ({ onOpenFolder }: { onOpenFolder: (uri: string) => void }) => (
    <onedrive-view data-view-id="starred">
      <button type="button" data-testid="open-starred-folder" onClick={() => onOpenFolder('https://pod/app/holidays/')}>
        open
      </button>
    </onedrive-view>
  ),
}));

vi.mock('@/features/onedrive-layout/components/views/HomeView', () => ({
  HomeView: ({ storageRootUri, catalogUri, onOpenFolder }: { storageRootUri?: string; catalogUri?: string; onOpenFolder: (uri: string) => void }) => (
    <onedrive-view data-view-id="home" data-storage-root={storageRootUri} data-catalog={catalogUri}>
      <button type="button" data-testid="open-home-folder" onClick={() => onOpenFolder('https://pod/app/taxes/')}>
        open
      </button>
    </onedrive-view>
  ),
}));

describe('OneDriveLayout', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    mockMyFilesViewProps.mockClear();
    mockContextualToolbarProps.mockClear();
    mockDetailPanelProps.mockClear();
  });

  it('renders the rail and the top bar', () => {
    render(<OneDriveLayout />);
    expect(screen.getByTestId('nav-rail')).toBeInTheDocument();
    expect(screen.getByTestId('top-bar')).toBeInTheDocument();
  });

  it('draws the create control on the title row in the OneDrive style and not in the rail', async () => {
    localStorage.setItem('solid-drive.style', 'onedrive');
    const user = userEvent.setup();
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-layout')).toHaveAttribute('data-create-placement', 'title-row');
    const slot = container.querySelector('create-slot') as HTMLElement;
    expect(slot).toBeInTheDocument();
    await user.click(within(slot).getByRole('button', { name: /create/i }));
    await user.click(await screen.findByRole('menuitem', { name: /new folder/i }));
    expect(screen.getByTestId('view-my-files')).toHaveAttribute('data-show-new-folder', 'true');
  });

  it('hides the title-row create control while a My Files selection is active', async () => {
    localStorage.setItem('solid-drive.style', 'onedrive');
    mockSelected.current = { kind: 'file', uri: 'https://pod/app/doc/', name: 'doc.pdf' };
    window.history.replaceState({}, '', '/?view=my-files');
    const user = userEvent.setup();
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('create-slot')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(container.querySelector('create-slot')).toBeInTheDocument();
    mockSelected.current = null;
  });

  it('draws no title-row create control in the style that keeps it in the rail', () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-layout')).toHaveAttribute('data-create-placement', 'rail');
    expect(container.querySelector('create-slot')).toBeNull();
    expect(container.querySelector('action-bar')).toBeNull();
    expect(within(screen.getByTestId('top-bar')).queryByRole('button')).toBeNull();
  });

  it('draws the New button in the top bar and no title-row slot in the Dropbox style', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    const user = userEvent.setup();
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-layout')).toHaveAttribute('data-create-placement', 'top-bar');
    expect(container.querySelector('create-slot')).toBeNull();
    const button = within(screen.getByTestId('top-bar')).getByRole('button', { name: 'Create or upload' });
    expect(button).toHaveClass('odl-create-button');
    await user.click(button);
    await user.click(await screen.findByRole('menuitem', { name: /new folder/i }));
    expect(screen.getByTestId('view-my-files')).toHaveAttribute('data-show-new-folder', 'true');
  });

  it('puts Upload and New folder on the My Files title row in the Dropbox style, wired to the create handlers', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    window.history.replaceState({}, '', '/?view=my-files');
    const user = userEvent.setup();
    const { container } = render(<OneDriveLayout />);
    const bar = container.querySelector('page-header action-bar') as HTMLElement;
    expect(bar).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'New folder' }));
    expect(screen.getByTestId('view-my-files')).toHaveAttribute('data-show-new-folder', 'true');
    await user.upload(
      bar.querySelector('input[type="file"]') as HTMLInputElement,
      new File(['x'], 'a.txt', { type: 'text/plain' }),
    );
    expect(screen.getByTestId('view-my-files')).toHaveAttribute('data-show-upload', 'true');
  });

  it('draws the action bar in My Files only, and not while a row is selected', async () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    window.history.replaceState({}, '', '/?view=trash');
    const first = render(<OneDriveLayout />);
    expect(first.container.querySelector('action-bar')).toBeNull();
    first.unmount();

    window.history.replaceState({}, '', '/?view=my-files');
    const user = userEvent.setup();
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('action-bar')).toBeInTheDocument();
    await user.click(screen.getByTestId('select-row'));
    expect(container.querySelector('action-bar')).toBeNull();
  });

  it('renders the onedrive-layout root element', () => {
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-layout')).toBeInTheDocument();
  });

  it("loads the signed-in user's profile under its document's address, the name its facts are read from", () => {
    const sessionWebId = mockSession.current.webId;
    mockSession.current = { webId: 'https://owner.example/profile/card#me', isActive: true };
    loadedResourceUris.length = 0;
    try {
      render(<OneDriveLayout />);
      expect(loadedResourceUris).toContain('https://owner.example/profile/card');
      expect(loadedResourceUris).not.toContain('https://owner.example/profile/card#me');
    } finally {
      mockSession.current = { webId: sessionWebId, isActive: true };
    }
  });

  it("resolves the catalog from the signed-in user's own profile facts and the discovered storage root", () => {
    const ownFacts = {
      webId: 'https://owner/me',
      documentUri: 'https://owner/me',
      knows: [],
      storage: [],
      catalog: 'https://pod/catalog',
    };
    mockUseProfileFacts.mockReturnValue(ownFacts);
    try {
      render(<OneDriveLayout />);
      expect(mockUseProfileFacts).toHaveBeenCalledWith('https://owner/me');
      expect(mockResolveCatalogUri).toHaveBeenCalledWith(ownFacts, 'https://pod/');
    } finally {
      mockUseProfileFacts.mockReturnValue(undefined);
    }
  });

  it('defaults to the recent (Home) view', () => {
    const { container } = render(<OneDriveLayout />);
    expect(
      container.querySelector('onedrive-view[data-view-id="recent"]'),
    ).not.toBeNull();
  });

  it.each([
    ['my-files', 'view-my-files'],
    ['requests', 'requests'],
    ['people', 'people'],
  ])('renders the right view when ?view=%s', (param, viewId) => {
    window.history.replaceState({}, '', `/?view=${param}`);
    const { container } = render(<OneDriveLayout />);
    // The My Files view still uses a testid because the test mocks it;
    // the other views render their real implementation and surface
    // their identity via `data-view-id` on their <onedrive-view> root.
    if (viewId === 'view-my-files') {
      expect(screen.getByTestId(viewId)).toBeInTheDocument();
    } else {
      expect(
        container.querySelector(`onedrive-view[data-view-id="${viewId}"]`),
      ).not.toBeNull();
    }
  });

  it('renders Shared\'s own toolbar and body instead of the page header when ?view=shared', () => {
    window.history.replaceState({}, '', '/?view=shared');
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('shared-toolbar')).not.toBeNull();
    expect(container.querySelector('shared-body')).not.toBeNull();
    expect(container.querySelector('page-header')).toBeNull();
  });

  it('keeps the topbar mounted on the shared view (search stays global)', () => {
    window.history.replaceState({}, '', '/?view=shared');
    render(<OneDriveLayout />);
    expect(screen.getByTestId('top-bar')).toBeInTheDocument();
  });

  it('falls back to the recent view on an unknown ?view= value', () => {
    window.history.replaceState({}, '', '/?view=banana');
    const { container } = render(<OneDriveLayout />);
    expect(
      container.querySelector('onedrive-view[data-view-id="recent"]'),
    ).not.toBeNull();
  });

  it('picking files from the rail switches to My Files and opens the upload form pre-filled with them', () => {
    render(<OneDriveLayout />);

    act(() => {
      screen.getByTestId('nav-pick-files').click();
    });

    expect(screen.getByTestId('view-my-files')).toBeInTheDocument();
    const lastProps =
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0];
    expect(lastProps.showUpload).toBe(true);
    expect(lastProps.pickedFile).toBeInstanceOf(File);
    expect(lastProps.pickedFile?.name).toBe('pick.txt');
  });

  it('clicking New Folder in the rail switches to My Files and opens the new-folder form', () => {
    render(<OneDriveLayout />);

    act(() => {
      screen.getByTestId('nav-new-folder').click();
    });

    expect(screen.getByTestId('view-my-files')).toBeInTheDocument();
    const lastProps =
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0];
    expect(lastProps.showNewFolder).toBe(true);
  });

  it('finishing an upload closes the upload form and clears the picked file', () => {
    render(<OneDriveLayout />);
    act(() => {
      screen.getByTestId('nav-pick-files').click();
    });
    act(() => {
      screen.getByTestId('upload-done').click();
    });

    const lastProps =
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0];
    expect(lastProps.showUpload).toBe(false);
    expect(lastProps.pickedFile).toBeUndefined();
  });

  it('toggling details from the contextual toolbar flips the panel open state', () => {
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    expect(screen.getByTestId('detail-panel')).toHaveAttribute(
      'data-open',
      'false',
    );
    act(() => {
      screen.getByTestId('toggle-details').click();
    });
    expect(screen.getByTestId('detail-panel')).toHaveAttribute(
      'data-open',
      'true',
    );
    act(() => {
      screen.getByTestId('toggle-details').click();
    });
    expect(screen.getByTestId('detail-panel')).toHaveAttribute(
      'data-open',
      'false',
    );
  });

  it('gives the detail panel the catalog it reads the details from, so a description is saved there', () => {
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    expect(mockDetailPanelProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ catalogUri: 'https://pod/catalog' }),
    );
  });

  it('gives the Recycle bin the signed-in user\'s catalog, so a restore puts its rows there', () => {
    window.history.replaceState({}, '', '/?view=trash');
    render(<OneDriveLayout />);
    expect(screen.getByTestId('view-trash')).toBeInTheDocument();
    expect(mockTrashViewProps).toHaveBeenLastCalledWith({ catalogUri: 'https://pod/catalog' });
  });

  it('close button on the detail panel collapses it', () => {
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    act(() => {
      screen.getByTestId('toggle-details').click();
    });
    expect(screen.getByTestId('detail-panel')).toHaveAttribute(
      'data-open',
      'true',
    );
    act(() => {
      screen.getByTestId('close-details').click();
    });
    expect(screen.getByTestId('detail-panel')).toHaveAttribute(
      'data-open',
      'false',
    );
  });

  it('opens the upload form when My Files asks the layout to open it', () => {
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    act(() => {
      screen.getByTestId('request-upload').click();
    });
    const lastProps =
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0];
    expect(lastProps.showUpload).toBe(true);
  });

  it('closes the new-folder form once My Files reports it\'s finished', () => {
    render(<OneDriveLayout />);
    act(() => {
      screen.getByTestId('nav-new-folder').click();
    });
    expect(
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0].showNewFolder,
    ).toBe(true);
    act(() => {
      screen.getByTestId('new-folder-done').click();
    });
    expect(
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0].showNewFolder,
    ).toBe(false);
  });

  it('selecting a row in My Files marks that file as the current selection', () => {
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    act(() => {
      screen.getByTestId('select-row').click();
    });
    expect(
      mockMyFilesViewProps.mock.calls[
        mockMyFilesViewProps.mock.calls.length - 1
      ][0].selectedUri,
    ).toBe('https://pod/app/x.txt');
  });
});

describe('OneDriveLayout — selection actions', () => {
  beforeEach(() => {
    mockSelected.current = null;
    mockClear.mockClear();
    mockCopyToClipboard.mockClear();
  });

  it('renders no action buttons when nothing is selected', () => {
    mockSelected.current = null;
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    expect(
      screen.queryByRole('button', { name: /share/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /copy link/i }),
    ).not.toBeInTheDocument();
  });

  it('renders the 6 action buttons when a file is selected', () => {
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    for (const label of ['share', 'copy link', 'download', 'rename']) {
      expect(
        screen.getByRole('button', { name: new RegExp(label, 'i') }),
      ).toBeInTheDocument();
    }
    // "Move to bin" and "Move to" (stub) collide under substring/regex
    // matching, so these use exact accessible names.
    expect(screen.getByRole('button', { name: 'Move to bin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move to' })).toBeInTheDocument();
  });

  it('copies the selected file\'s URI to the clipboard when Copy link is clicked', async () => {
    const user = userEvent.setup();
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /copy link/i }));
    expect(mockCopyToClipboard).toHaveBeenCalledWith('https://pod/app/doc/');
  });

  it('opens the ShareDialog when Share is clicked', async () => {
    const user = userEvent.setup();
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    expect(screen.queryByTestId('mock-share-dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /share/i }));
    expect(screen.getByTestId('mock-share-dialog')).toBeInTheDocument();
  });

  it('closing the details panel clears the selection', async () => {
    const user = userEvent.setup();
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /details/i }));
    await user.click(screen.getByRole('button', { name: /panel-close/i }));
    expect(mockClear).toHaveBeenCalled();
  });
});

describe('OneDriveLayout — folders the Pod or the app needs', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/?view=my-files');
  });

  it.each([
    ['the app\'s own folder', 'https://pod/my-solid-app/', 'https://owner/me'],
    ['the folder of the WebID document', 'https://pod/profile/', 'https://pod/profile/card#me'],
    ['the Recycle bin', 'https://pod/trash/', 'https://owner/me'],
  ])('offers no "Move to bin" when %s is selected, but keeps it selectable for the other actions', (_label, uri, webId) => {
    mockSelected.current = { kind: 'folder', uri, name: 'system folder' };
    mockSession.current = { webId, isActive: true };
    try {
      render(<OneDriveLayout />);
      expect(screen.queryByRole('button', { name: 'Move to bin' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    } finally {
      mockSession.current = { webId: 'https://owner/me', isActive: true };
    }
  });

  it.each([
    ['a folder the user created at the storage root', 'https://pod/holidays/'],
    ['a folder inside the app\'s own folder', 'https://pod/my-solid-app/photos/'],
  ])('still offers "Move to bin" for %s', (_label, uri) => {
    mockSelected.current = { kind: 'folder', uri, name: 'my folder' };
    render(<OneDriveLayout />);
    expect(screen.getByRole('button', { name: 'Move to bin' })).toBeInTheDocument();
  });
});

describe('OneDriveLayout — handler outcomes', () => {
  beforeEach(() => {
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    mockShowSuccess.mockClear();
    mockShowError.mockClear();
    mockConfirm.mockReset().mockResolvedValue(true);
    mockCopyToClipboard.mockClear().mockResolvedValue(true);
    mockDownloadResource.mockClear().mockResolvedValue({ ok: true });
    mockDeleteResource.mockClear().mockResolvedValue({ ok: true });
    mockSoftDeleteFile.mockClear().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod/trash/doc/' });
    mockSoftDeleteFolder.mockClear().mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod/trash/folder/' });
    mockClear.mockClear();
    mockMyFilesViewProps.mockClear();
    window.history.replaceState({}, '', '/?view=my-files');
  });

  it('shows a success toast when Copy link succeeds', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /copy link/i }));
    expect(mockShowSuccess).toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('shows an error toast when Copy link fails', async () => {
    mockCopyToClipboard.mockResolvedValueOnce(false);
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /copy link/i }));
    expect(mockShowError).toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();
  });

  it('downloads the selected file\'s binary resource, not its container, when Download is clicked', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /download/i }));
    expect(mockDownloadResource).toHaveBeenCalledWith(
      sampleCatalogEntry.accessURL,
      expect.any(String),
      expect.any(Function),
    );
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('shows an error toast when Download fails', async () => {
    mockDownloadResource.mockResolvedValueOnce({ ok: false, reason: 'network' });
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /download/i }));
    expect(mockShowError).toHaveBeenCalled();
  });

  it('does nothing when Download is clicked on a folder selection', async () => {
    mockSelected.current = {
      kind: 'folder',
      uri: 'https://pod/app/folder/',
      name: 'folder',
    };
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /download/i }));
    expect(mockDownloadResource).not.toHaveBeenCalled();
  });

  it('soft-deletes a file selection and clears the selection when Delete is confirmed', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    expect(mockConfirm).toHaveBeenCalled();
    expect(mockSoftDeleteFile).toHaveBeenCalledWith(
      expect.objectContaining({ containerUri: 'https://pod/app/doc/', storageRootUri: 'https://pod/' }),
    );
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(mockShowSuccess).toHaveBeenCalled();
    expect(mockClear).toHaveBeenCalled();
  });

  it('soft-deletes a folder selection and clears the selection when Delete is confirmed', async () => {
    mockSelected.current = { kind: 'folder', uri: 'https://pod/app/folder/', name: 'folder' };
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    expect(mockSoftDeleteFolder).toHaveBeenCalledWith(
      expect.objectContaining({ containerUri: 'https://pod/app/folder/', storageRootUri: 'https://pod/' }),
    );
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    expect(mockShowSuccess).toHaveBeenCalled();
    expect(mockClear).toHaveBeenCalled();
  });

  it('offers Move to bin for a row that points at the app\'s own folder, and the delete removes only that row', async () => {
    const appFolder = 'https://pod/my-solid-app/';
    mockExtraCatalogEntries.current = [{ ...sampleCatalogEntry, uri: appFolder, accessURL: '' }];
    mockSelected.current = { kind: 'folder', uri: appFolder, name: 'my-solid-app' };
    try {
      const user = userEvent.setup();
      window.history.replaceState({}, '', '/?view=my-files');
      render(<OneDriveLayout />);
      await user.click(screen.getByRole('button', { name: 'Move to bin' }));
      expect(mockConfirm).toHaveBeenCalledWith('catalogRowTarget.removeRowConfirm');
      expect(mockRemoveCatalogRow).toHaveBeenCalledWith('https://pod/catalog', appFolder, expect.any(Function));
      expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
      expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    } finally {
      mockExtraCatalogEntries.current = [];
    }
  });

  it('offers no Move to bin for the app\'s own folder when no row names it', () => {
    mockSelected.current = { kind: 'folder', uri: 'https://pod/my-solid-app/', name: 'my-solid-app' };
    window.history.replaceState({}, '', '/?view=my-files');
    render(<OneDriveLayout />);
    expect(screen.queryByRole('button', { name: 'Move to bin' })).not.toBeInTheDocument();
  });

  it('falls back to hard-deleting a folder, using its own URI as the catalog key, when no owner webId is resolved', async () => {
    mockSelected.current = { kind: 'folder', uri: 'https://pod/app/folder/', name: 'folder' };
    mockSession.current = { webId: undefined, isActive: true };
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    expect(mockDeleteResource).toHaveBeenCalledWith(
      expect.objectContaining({ containerUri: 'https://pod/app/folder/', metadataUri: 'https://pod/app/folder/' }),
    );
    expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
    mockSession.current = { webId: 'https://owner/me', isActive: true };
  });

  it('skips the delete when the user cancels the confirmation', async () => {
    mockConfirm.mockResolvedValueOnce(false);
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();
  });

  it('shows an error toast and keeps the selection when Delete fails', async () => {
    mockSoftDeleteFile.mockResolvedValueOnce({ ok: false, reason: '500' });
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    expect(mockShowError).toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(mockClear).not.toHaveBeenCalled();
  });

  it('tells My Files to re-read the folder listing after a successful delete', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    const nonceBefore =
      mockMyFilesViewProps.mock.lastCall?.[0]?.refreshNonce ?? 0;
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    const nonceAfter =
      mockMyFilesViewProps.mock.lastCall?.[0]?.refreshNonce ?? 0;
    expect(nonceAfter).toBeGreaterThan(nonceBefore);
  });

  it('does not tell My Files to re-read the listing when Delete fails', async () => {
    mockSoftDeleteFile.mockResolvedValueOnce({ ok: false, reason: '500' });
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    const nonceBefore =
      mockMyFilesViewProps.mock.lastCall?.[0]?.refreshNonce ?? 0;
    await user.click(screen.getByRole('button', { name: 'Move to bin' }));
    const nonceAfter =
      mockMyFilesViewProps.mock.lastCall?.[0]?.refreshNonce ?? 0;
    expect(nonceAfter).toBe(nonceBefore);
  });

  it('Move To and Rename are present but inert (no notifications, no service calls)', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    // Exact name — "Move to" (stub) and "Move to bin" (soft-delete) collide under regex matching.
    await user.click(screen.getByRole('button', { name: 'Move to' }));
    await user.click(screen.getByRole('button', { name: /rename/i }));
    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
    expect(mockDeleteResource).not.toHaveBeenCalled();
    expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    expect(mockDownloadResource).not.toHaveBeenCalled();
  });
});

describe('OneDriveLayout — NavRail integration', () => {
  beforeEach(() => {
    mockSelected.current = null;
    window.history.replaceState({}, '', '/');
  });

  it('clicking the rail "new folder" action switches to My Files and tells it to open the new-folder form', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('nav-rail-new-folder'));
    const view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-new-folder', 'true');
  });

  it('clicking the rail upload action switches to My Files and tells it to open the upload form', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('nav-rail-upload'));
    const view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-upload', 'true');
  });
});

describe('OneDriveLayout — MyFilesView callbacks', () => {
  beforeEach(() => {
    mockSelected.current = null;
    window.history.replaceState({}, '', '/?view=my-files');
  });

  it('closes the new-folder form once My Files reports the new folder is done', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('nav-rail-new-folder'));
    let view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-new-folder', 'true');

    await user.click(screen.getByTestId('view-my-files-new-folder-done'));
    view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-new-folder', 'false');
  });

  it('closes the upload form once My Files reports the upload is done', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('nav-rail-upload'));
    let view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-upload', 'true');

    await user.click(screen.getByTestId('view-my-files-upload-done'));
    view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-upload', 'false');
  });

  it('opens the upload form when MyFilesView requests an upload (e.g. drop on the panel)', async () => {
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('view-my-files-request-upload'));
    const view = await screen.findByTestId('view-my-files');
    expect(view).toHaveAttribute('data-show-upload', 'true');
  });

  it('toggling the details button twice opens then closes the details panel', async () => {
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    const detailsButton = screen.getByRole('button', { name: /details/i });
    const detailPanel = screen.getByTestId('mock-detail-panel');

    expect(detailPanel).toHaveAttribute('data-open', 'false');
    await user.click(detailsButton);
    expect(detailPanel).toHaveAttribute('data-open', 'true');
    await user.click(detailsButton);
    expect(detailPanel).toHaveAttribute('data-open', 'false');
  });
});

describe('OneDriveLayout — extra branch coverage', () => {
  beforeEach(() => {
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    mockShowSuccess.mockClear();
    mockShowError.mockClear();
    mockDownloadResource.mockClear().mockResolvedValue({ ok: true });
    window.history.replaceState({}, '', '/?view=my-files');
  });

  it('falls back to the selected file\'s display name when its URI has no usable filename segment', async () => {
    // 'https://' strips to '' from split('/').pop() → fallback to name
    mockSelected.current = {
      kind: 'file',
      uri: 'https://',
      name: 'my-file.pdf',
    };
    const user = userEvent.setup();
    render(<OneDriveLayout />);
    await user.click(screen.getByRole('button', { name: /download/i }));
    expect(mockDownloadResource).toHaveBeenCalledWith(
      'https://',
      'my-file.pdf',
      expect.any(Function),
    );
  });

  it('does not render the ShareDialog before anything is selected', () => {
    // We cannot easily make resolveCatalogUri return null in isolation since
    // it's already mocked at module level. This test verifies the
    // conditional render guard (selected && catalogUri && sharedEntry) by
    // checking the dialog is absent when there is no selection.
    mockSelected.current = null;
    render(<OneDriveLayout />);
    expect(screen.queryByTestId('mock-share-dialog')).not.toBeInTheDocument();
  });

  it('falls back to an empty webId when the session has none yet', () => {
    mockSession.current = { webId: undefined, isActive: false };
    mockSelected.current = null;
    render(<OneDriveLayout />);
    // Render does not throw and the shell still mounts with no signed-in user.
    expect(screen.getByTestId('onedrive-layout-root')).toBeInTheDocument();
    mockSession.current = { webId: 'https://owner/me', isActive: true };
  });
});

describe('OneDriveLayout — view change clears the active selection', () => {
  beforeEach(() => {
    mockSelected.current = {
      kind: 'file',
      uri: 'https://pod/app/doc/',
      name: 'doc.pdf',
    };
    mockClear.mockClear();
  });

  it('clears the selection when the user navigates away from my-files via the URL', async () => {
    window.history.replaceState({}, '', '/?view=my-files');
    const { rerender } = render(<OneDriveLayout />);
    expect(mockClear).not.toHaveBeenCalled();

    window.history.replaceState({}, '', '/?view=shared');
    window.dispatchEvent(new PopStateEvent('popstate'));
    rerender(<OneDriveLayout />);
    expect(mockClear).toHaveBeenCalled();
  });
});

describe('OneDriveLayout — starred items', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    mockSetCurrentUri.mockClear();
  });

  it.each(['gdrive', 'onedrive'])('shows the starred list as a view of its own in the %s style', (style) => {
    localStorage.setItem('solid-drive.style', style);
    window.history.replaceState({}, '', '/?view=starred');
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-view[data-view-id="starred"]')).not.toBeNull();
    expect(container.querySelector('page-header h1')).not.toBeNull();
  });

  it('opens Home instead in the Dropbox style, which lists starred items in the sidebar', () => {
    localStorage.setItem('solid-drive.style', 'dropbox');
    window.history.replaceState({}, '', '/?view=starred');
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-view[data-view-id="starred"]')).toBeNull();
    expect(container.querySelector('onedrive-view[data-view-id="recent"]')).not.toBeNull();
  });

  it('opens a starred folder in My Files', async () => {
    const user = userEvent.setup();
    localStorage.setItem('solid-drive.style', 'gdrive');
    window.history.replaceState({}, '', '/?view=starred');
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('open-starred-folder'));
    expect(mockSetCurrentUri).toHaveBeenCalledWith('https://pod/app/holidays/');
    expect(screen.getByTestId('view-my-files')).toBeInTheDocument();
  });
});

describe('OneDriveLayout — Home and Recent', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    mockSetCurrentUri.mockClear();
  });

  it('shows Home as an overview, under its page heading, in the Google Drive style', () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    const { container } = render(<OneDriveLayout />);
    const home = container.querySelector('onedrive-view[data-view-id="home"]');
    expect(home).not.toBeNull();
    expect(home).toHaveAttribute('data-storage-root', 'https://pod/');
    expect(home).toHaveAttribute('data-catalog', 'https://pod/catalog');
    expect(container.querySelector('onedrive-view[data-view-id="recent"]')).toBeNull();
    expect(container.querySelector('page-header h1')).not.toBeNull();
  });

  it.each(['onedrive', 'dropbox'])('keeps the recent list on Home in the %s style', (style) => {
    localStorage.setItem('solid-drive.style', style);
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-view[data-view-id="recent"]')).not.toBeNull();
    expect(container.querySelector('onedrive-view[data-view-id="home"]')).toBeNull();
    expect(container.querySelector('page-header')).toBeNull();
  });

  it('shows the Recent view of its own for ?view=recently-changed in the Google Drive style', () => {
    localStorage.setItem('solid-drive.style', 'gdrive');
    window.history.replaceState({}, '', '/?view=recently-changed');
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-view[data-view-id="recently-changed"]')).not.toBeNull();
    expect(container.querySelector('page-header')).toBeNull();
  });

  it.each(['onedrive', 'dropbox'])('opens Home instead of Recent in the %s style, which has no Recent destination', (style) => {
    localStorage.setItem('solid-drive.style', style);
    window.history.replaceState({}, '', '/?view=recently-changed');
    const { container } = render(<OneDriveLayout />);
    expect(container.querySelector('onedrive-view[data-view-id="recently-changed"]')).toBeNull();
    expect(container.querySelector('onedrive-view[data-view-id="recent"]')).not.toBeNull();
  });

  it('opens a folder picked on Home in My Files', async () => {
    const user = userEvent.setup();
    localStorage.setItem('solid-drive.style', 'gdrive');
    render(<OneDriveLayout />);
    await user.click(screen.getByTestId('open-home-folder'));
    expect(mockSetCurrentUri).toHaveBeenCalledWith('https://pod/app/taxes/');
    expect(screen.getByTestId('view-my-files')).toBeInTheDocument();
  });
});
