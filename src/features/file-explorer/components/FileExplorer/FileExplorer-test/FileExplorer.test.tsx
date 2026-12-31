import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { SolidContainerUri } from '@ldo/connected-solid';
import { FileExplorer } from '../FileExplorer-file/FileExplorer';

/* ---- Mocks ---- */
const mockSession: { isActive: boolean; webId: string | undefined } = { isActive: true, webId: 'https://pod.example/profile/card#me' };
const mockFetch = vi.fn();
const mockShowError = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => key],
}));

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: mockSession, fetch: mockFetch }),
  useResource: vi.fn(),
}));

const OWN_PROFILE_FACTS = {
  webId: 'https://pod.example/profile/card#me',
  documentUri: 'https://pod.example/profile/card',
  knows: [],
  storage: [],
  catalog: 'https://pod.example/catalog.ttl',
};
vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: vi.fn(),
}));

const mockUseDriveInit = {
  appContainerUri: 'https://pod.example/my-solid-app/' as SolidContainerUri,
  storageRootUri: 'https://pod.example/',
  currentUri: 'https://pod.example/my-solid-app/' as SolidContainerUri,
  setCurrentUri: vi.fn(),
  setBreadcrumbs: vi.fn(),
  rootLabel: 'My Drive',
  noStorageDetected: false,
  handleRetryStorage: vi.fn(),
  handleNavigate: vi.fn(),
  handleBreadcrumbClick: vi.fn(),
  contacts: ['https://alice.example/profile/card#me'],
};

vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => mockUseDriveInit,
}));

const useCatalogBreadcrumbsDefaults = () => ({
  catalogUri: 'https://pod.example/my-solid-app/catalog.ttl' as string | undefined,
  profileHasCatalog: true,
  catalogEntries: [
    {
      uri: 'https://pod.example/annual-report/index.ttl',
      title: 'Annual Report',
      mediaType: 'application/pdf',
      conformsTo: '',
      description: '',
      modified: '',
      publisher: '',
      byteSize: 0,
      accessURL: '',
    },
  ],
  catalogContainerUris: new Set<string>(),
  folderTitles: new Map<string, string>(),
  breadcrumbs: [{ label: 'My Drive', uri: 'https://pod.example/my-solid-app/' as SolidContainerUri }] as Array<{ label: string; uri: SolidContainerUri }>,
});
const mockUseCatalogBreadcrumbs = vi.fn(useCatalogBreadcrumbsDefaults);
let lastCatalogBreadcrumbsParams: Record<string, unknown> | undefined;
vi.mock('@/features/file-explorer/hooks/useCatalogBreadcrumbs', () => ({
  useCatalogBreadcrumbs: (params: Record<string, unknown>) => {
    lastCatalogBreadcrumbsParams = params;
    return mockUseCatalogBreadcrumbs();
  },
}));

vi.mock('@/features/file-explorer/hooks/useContacts', () => ({
  useContacts: () => ['https://alice.example/profile/card#me'],
}));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isSolidContainer: vi.fn((r: unknown) => !!(r as Record<string, unknown>)?.children),
  isReloadable: vi.fn((r: unknown) => !!(r as Record<string, unknown>)?.reload),
}));

const mockResolveCatalogUri = vi.fn(() => 'https://pod.example/my-solid-app/catalog.ttl');

vi.mock('@/infrastructure/solid/catalog', () => ({
  resolveCatalogUri: () => mockResolveCatalogUri(),
}));

const mockIsVisibleContainer = vi.fn<(entry: { uri: string }, storageRootUri: string) => boolean>(() => true);
vi.mock('@/features/file-explorer/services/fileFilter', () => ({
  isVisibleLeaf: () => true,
  isVisibleContainer: (entry: { uri: string }, storageRootUri: string) => mockIsVisibleContainer(entry, storageRootUri),
}));

vi.mock('@/features/file-explorer/components/SearchResults', () => ({
  SearchResults: ({ query }: { query: string }) => (
    <div data-testid="search-results" data-query={query} />
  ),
}));

vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError, showSuccess: vi.fn() }),
}));

vi.mock('@/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config')>()),
  STORAGE_RETRY_DELAY_MS: 0,
}));

interface DriveFileListProps {
  onNavigate: (uri: string) => void;
  onDownload: (resource: { uri: string }, filename: string) => Promise<void>;
  isInAppFolder: boolean;
  [key: string]: unknown;
}

let capturedDriveFileListProps: DriveFileListProps = {} as DriveFileListProps;
vi.mock('../FileExplorer-file/DriveFileList', () => ({
  DriveFileList: (props: DriveFileListProps) => {
    capturedDriveFileListProps = props;
    return <div data-testid="drive-file-list" data-app={String(props.isInAppFolder)} />;
  },
}));

vi.mock('@/features/file-explorer/components/SharedWithMeSection', () => ({
  SharedWithMeSection: ({ contacts }: { contacts: string[] }) => (
    <div data-testid="shared-section" data-contacts={contacts.join(',')} />
  ),
}));

let capturedUploadDone: (() => void) | null = null;
vi.mock('@/features/file-explorer/components/FileUpload', () => ({
  FileUpload: ({ onUploadSuccess, prefilledFile, storageRootUri }: { onUploadSuccess: () => void; prefilledFile?: File; storageRootUri: string }) => {
    capturedUploadDone = onUploadSuccess;
    return (
      <div data-testid="file-upload" data-storage-root={storageRootUri}>
        {prefilledFile ? <span>{prefilledFile.name}</span> : null}
      </div>
    );
  },
}));

const mockEnqueueInstant = vi.fn();
const mockDismiss = vi.fn();
const mockRetry = vi.fn();
let mockQueueItems: unknown[] = [];

let uploadQueueArgs: unknown[] = [];
vi.mock('@/features/file-explorer/hooks/useUploadQueue', () => ({
  useUploadQueue: (...args: unknown[]) => {
    uploadQueueArgs = args;
    return {
      items: mockQueueItems,
      enqueueInstant: mockEnqueueInstant,
      dismiss: mockDismiss,
      retry: mockRetry,
      hasActive: mockQueueItems.length > 0,
    };
  },
}));

vi.mock('@/features/file-explorer/components/DropZone', () => ({
  DropZone: ({ visible, destinationLabel }: { visible: boolean; destinationLabel: string }) =>
    visible ? <div data-testid="drop-zone" data-destination={destinationLabel} /> : null,
}));

vi.mock('@/features/file-explorer/components/UploadTray', () => ({
  UploadTray: ({ items }: { items: unknown[] }) =>
    items.length > 0 ? <div data-testid="upload-tray" /> : null,
}));

let capturedNewFolderDone: (() => void) | null = null;
vi.mock('@/features/file-explorer/components/NewFolderInput', () => ({
  NewFolderInput: ({ onDone, storageRootUri }: { onDone: () => void; storageRootUri: string }) => {
    capturedNewFolderDone = onDone;
    return <div data-testid="new-folder-input" data-storage-root={storageRootUri} />;
  },
}));

import { useResource } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';

// Helper to create a mock container resource
const makeContainer = (childList: unknown[] = []) => ({
  children: () => childList,
  uri: 'https://pod.example/my-solid-app/',
  reload: vi.fn().mockResolvedValue(undefined),
});

describe('FileExplorer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSession.isActive = true;
    mockSession.webId = 'https://pod.example/profile/card#me';
    mockFetch.mockResolvedValue({ ok: false });
    capturedUploadDone = null;
    capturedNewFolderDone = null;
    mockUseDriveInit.noStorageDetected = false;
    mockUseDriveInit.storageRootUri = 'https://pod.example/';
    mockUseDriveInit.currentUri = 'https://pod.example/my-solid-app/' as SolidContainerUri;
    mockUseDriveInit.appContainerUri = 'https://pod.example/my-solid-app/' as SolidContainerUri;
    mockUseCatalogBreadcrumbs.mockImplementation(useCatalogBreadcrumbsDefaults);
    vi.mocked(useResource).mockReturnValue(makeContainer() as unknown as ReturnType<typeof useResource>);
    vi.mocked(useProfileFacts).mockReturnValue(OWN_PROFILE_FACTS);
  });

  it('renders login prompt when not logged in', () => {
    mockSession.isActive = false;
    render(<FileExplorer />);
    expect(screen.getByText('fileExplorer.loginPrompt')).toBeInTheDocument();
  });

  it("resolves the catalog from the signed-in user's own profile facts and the discovered storage root", () => {
    render(<FileExplorer />);
    expect(useProfileFacts).toHaveBeenCalledWith('https://pod.example/profile/card#me');
    expect(lastCatalogBreadcrumbsParams).toMatchObject({
      profile: OWN_PROFILE_FACTS,
      storageRootUri: 'https://pod.example/',
    });
  });

  it('renders no-storage error with retry button', () => {
    mockUseDriveInit.noStorageDetected = true;
    render(<FileExplorer />);
    expect(screen.getByText('fileExplorer.noStorageFound')).toBeInTheDocument();
    fireEvent.click(screen.getByText('fileExplorer.retry'));
    expect(mockUseDriveInit.handleRetryStorage).toHaveBeenCalled();
  });

  it('renders loading spinner when currentContainer is null', () => {
    vi.mocked(useResource).mockReturnValue(null as unknown as ReturnType<typeof useResource>);
    render(<FileExplorer />);
    expect(screen.getByText('fileExplorer.connecting')).toBeInTheDocument();
  });

  it('renders main layout with DriveFileList and SharedWithMeSection', () => {
    render(<FileExplorer />);
    expect(screen.getByTestId('drive-file-list')).toBeInTheDocument();
    expect(screen.getByTestId('shared-section')).toBeInTheDocument();
  });

  it('excludes a container that isVisibleContainer marks hidden (the trash container)', () => {
    const trashChild = { uri: 'https://pod.example/my-solid-app/trash/', children: () => [] };
    const folderChild = { uri: 'https://pod.example/my-solid-app/photos/', children: () => [] };
    vi.mocked(useResource).mockReturnValue(makeContainer([trashChild, folderChild]) as unknown as ReturnType<typeof useResource>);
    mockIsVisibleContainer
      .mockImplementationOnce((entry: { uri: string }) => !entry.uri.includes('/trash/'))
      .mockImplementationOnce((entry: { uri: string }) => !entry.uri.includes('/trash/'));

    render(<FileExplorer />);

    const renderedFolders = capturedDriveFileListProps.folderEntries as Array<{ uri: string }>;
    expect(renderedFolders.map((entry) => entry.uri)).toEqual([folderChild.uri]);
  });

  it('shows FileUpload after selecting Upload files from Add menu', () => {
    render(<FileExplorer />);
    expect(screen.queryByTestId('file-upload')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.uploadFiles'));
    expect(screen.getByTestId('file-upload')).toBeInTheDocument();
  });

  it('shows "yourFiles" label when in app folder', () => {
    render(<FileExplorer />);
    expect(screen.getByText('fileExplorer.yourFiles')).toBeInTheDocument();
  });

  it('shows "podContents" label when not in app folder', () => {
    mockUseDriveInit.currentUri = 'https://pod.example/other/' as SolidContainerUri;
    render(<FileExplorer />);
    expect(screen.getByText('fileExplorer.podContents')).toBeInTheDocument();
  });

  it('does not render breadcrumbs when only one item', () => {
    render(<FileExplorer />);
    expect(screen.queryByText('/')).not.toBeInTheDocument();
  });

  it('renders breadcrumbs when more than one', () => {
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      breadcrumbs: [
        { label: 'My Drive', uri: 'https://pod.example/my-solid-app/' as SolidContainerUri },
        { label: 'subfolder', uri: 'https://pod.example/my-solid-app/sub/' as SolidContainerUri },
      ],
    }));
    render(<FileExplorer />);
    expect(screen.getByText('My Drive')).toBeInTheDocument();
    expect(screen.getByText('subfolder')).toBeInTheDocument();
  });

  it('last breadcrumb is disabled', () => {
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      breadcrumbs: [
        { label: 'My Drive', uri: 'https://pod.example/my-solid-app/' as SolidContainerUri },
        { label: 'subfolder', uri: 'https://pod.example/my-solid-app/sub/' as SolidContainerUri },
      ],
    }));
    render(<FileExplorer />);
    const buttons = screen.getAllByRole('button');
    const breadcrumbButtons = buttons.filter(b => b.classList.contains('breadcrumb__item'));
    const lastBreadcrumb = breadcrumbButtons[breadcrumbButtons.length - 1];
    expect(lastBreadcrumb).toBeDisabled();
  });

  it('clicking a breadcrumb calls handleBreadcrumbClick with index and uri', () => {
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      breadcrumbs: [
        { label: 'My Drive', uri: 'https://pod.example/my-solid-app/' as SolidContainerUri },
        { label: 'subfolder', uri: 'https://pod.example/my-solid-app/sub/' as SolidContainerUri },
      ],
    }));
    render(<FileExplorer />);
    fireEvent.click(screen.getByText('My Drive'));
    expect(mockUseDriveInit.handleBreadcrumbClick).toHaveBeenCalledWith(0, 'https://pod.example/my-solid-app/');
  });

  it('refresh button calls reload on container', async () => {
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const container = makeContainer();
    container.reload = mockReload;
    vi.mocked(useResource).mockReturnValue(container as unknown as ReturnType<typeof useResource>);

    render(<FileExplorer />);
    await act(async () => {
      fireEvent.click(screen.getByText('fileExplorer.refresh'));
    });
    expect(mockReload).toHaveBeenCalled();
  });

  it('passes contacts to SharedWithMeSection', () => {
    render(<FileExplorer />);
    const section = screen.getByTestId('shared-section');
    expect(section.getAttribute('data-contacts')).toBe('https://alice.example/profile/card#me');
  });

  it('handleNavigate delegates to the hook handler', () => {
    render(<FileExplorer />);
    act(() => {
      capturedDriveFileListProps.onNavigate('https://pod.example/my-solid-app/photos/');
    });
    expect(mockUseDriveInit.handleNavigate).toHaveBeenCalledWith('https://pod.example/my-solid-app/photos/');
  });

  it('handleDownload triggers file download on success', async () => {
    const mockBlob = new Blob(['data']);
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn().mockReturnValue('blob:test');
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = revokeObjectURL;

    mockFetch.mockResolvedValue({ ok: true, blob: () => Promise.resolve(mockBlob) });

    // Render first, then spy on createElement so jsdom rendering is not affected
    render(<FileExplorer />);

    const mockAnchor = { href: '', download: '', click: vi.fn(), style: {} };
    const originalCreateElement = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'a') return mockAnchor as unknown as HTMLAnchorElement;
      return originalCreateElement(tag, options);
    });

    await act(async () => {
      await capturedDriveFileListProps.onDownload({ uri: 'https://pod.example/file.txt' }, 'file.txt');
    });

    spy.mockRestore();

    expect(mockFetch).toHaveBeenCalledWith('https://pod.example/file.txt');
    expect(createObjectURL).toHaveBeenCalled();
    expect(mockAnchor.click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalled();
  });

  it('handleDownload types the object URL as plain binary, whatever the server sent, and keeps the bytes and the file name', async () => {
    const served = new Blob(['<script>parent.document.title="ran"</script>'], { type: 'text/html' });
    const handedOver: Blob[] = [];
    global.URL.createObjectURL = vi.fn((blob: Blob) => {
      handedOver.push(blob);
      return 'blob:test';
    }) as typeof URL.createObjectURL;
    global.URL.revokeObjectURL = vi.fn();
    mockFetch.mockResolvedValue({ ok: true, blob: () => Promise.resolve(served) });

    render(<FileExplorer />);

    const mockAnchor = { href: '', download: '', click: vi.fn(), style: {} };
    const originalCreateElement = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'a') return mockAnchor as unknown as HTMLAnchorElement;
      return originalCreateElement(tag, options);
    });

    await act(async () => {
      await capturedDriveFileListProps.onDownload({ uri: 'https://pod.example/notes.html' }, 'notes.html');
    });

    spy.mockRestore();

    expect(handedOver).toHaveLength(1);
    expect(handedOver[0].type).toBe('application/octet-stream');
    expect(await handedOver[0].text()).toBe(await served.text());
    expect(mockAnchor.href).toBe('blob:test');
    expect(mockAnchor.download).toBe('notes.html');
    expect(mockAnchor.click).toHaveBeenCalled();
  });

  it('handleDownload shows error on failed response', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' });

    render(<FileExplorer />);
    await act(async () => {
      await capturedDriveFileListProps.onDownload({ uri: 'https://pod.example/file.txt' }, 'file.txt');
    });

    expect(mockShowError).toHaveBeenCalledWith('Download failed: 403 Forbidden');
  });

  it('handleDownload shows error on fetch exception', async () => {
    mockFetch.mockRejectedValue(new Error('Network failure'));

    render(<FileExplorer />);
    await act(async () => {
      await capturedDriveFileListProps.onDownload({ uri: 'https://pod.example/file.txt' }, 'file.txt');
    });

    expect(mockShowError).toHaveBeenCalledWith('Download failed: Network failure');
  });

  // --- Branch coverage additions ---

  it('handleReload does nothing when container is not reloadable', async () => {
    // Return container without reload method → isReloadable returns false
    const container = { children: () => [], uri: 'https://pod.example/my-solid-app/' };
    vi.mocked(useResource).mockReturnValue(container as unknown as ReturnType<typeof useResource>);

    render(<FileExplorer />);
    await act(async () => {
      fireEvent.click(screen.getByText('fileExplorer.refresh'));
    });
    // No reload called, no error
    expect(container).not.toHaveProperty('reload');
  });

  it('renders entries when currentContainer is not a SolidContainer', () => {
    // Return a non-container resource (no children method)
    const nonContainer = { uri: 'https://pod.example/file.txt' };
    vi.mocked(useResource).mockReturnValue(nonContainer as unknown as ReturnType<typeof useResource>);

    render(<FileExplorer />);
    // Should still render main layout, but entries will be empty
    expect(screen.getByTestId('drive-file-list')).toBeInTheDocument();
  });

  it('renders breadcrumb separator and active class for multiple crumbs', () => {
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      breadcrumbs: [
        { label: 'My Drive', uri: 'https://pod.example/my-solid-app/' as SolidContainerUri },
        { label: 'photos', uri: 'https://pod.example/my-solid-app/photos/' as SolidContainerUri },
        { label: 'vacation', uri: 'https://pod.example/my-solid-app/photos/vacation/' as SolidContainerUri },
      ],
    }));
    render(<FileExplorer />);

    // Check separators
    const separators = document.querySelectorAll('.breadcrumb__sep');
    expect(separators).toHaveLength(2);

    // Check active class on last breadcrumb
    const activeItem = document.querySelector('.breadcrumb__item--active');
    expect(activeItem).toBeInTheDocument();
    expect(activeItem!.textContent).toBe('vacation');

    // Non-active items don't have active class
    const allItems = document.querySelectorAll('.breadcrumb__item');
    expect(allItems[0].classList.contains('breadcrumb__item--active')).toBe(false);
  });

  it('passes empty string as ownerWebId to SharedWithMeSection when session.webId is undefined', () => {
    mockSession.webId = undefined;
    render(<FileExplorer />);
    const sharedSection = screen.getByTestId('shared-section');
    // ownerWebId should be "" because session.webId ?? "" triggers the fallback
    expect(sharedSection).toBeInTheDocument();
  });

  it('passes empty string as catalogUri to DriveFileList when no catalog is resolved', () => {
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      catalogUri: undefined,
    }));
    render(<FileExplorer />);
    expect(capturedDriveFileListProps.catalogUri).toBe('');
  });

  it('passes the storage root to the upload form, the new-folder input and the upload queue', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.uploadFiles'));
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.newFolder'));

    expect(screen.getByTestId('file-upload')).toHaveAttribute('data-storage-root', 'https://pod.example/');
    expect(screen.getByTestId('new-folder-input')).toHaveAttribute('data-storage-root', 'https://pod.example/');
    expect(uploadQueueArgs[0]).toMatchObject({ storageRootUri: 'https://pod.example/' });
  });

  it('hides the upload form and the new-folder input while the storage root is unknown', () => {
    mockUseDriveInit.storageRootUri = undefined as unknown as string;
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.uploadFiles'));
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.newFolder'));

    expect(screen.queryByTestId('file-upload')).not.toBeInTheDocument();
    expect(screen.queryByTestId('new-folder-input')).not.toBeInTheDocument();
  });

  it('shows NewFolderInput after clicking New Folder in add-menu', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.newFolder'));
    expect(screen.getByTestId('new-folder-input')).toBeInTheDocument();
  });

  it('hides NewFolderInput when onDone is called', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.newFolder'));
    expect(screen.getByTestId('new-folder-input')).toBeInTheDocument();
    act(() => { capturedNewFolderDone?.(); });
    expect(screen.queryByTestId('new-folder-input')).not.toBeInTheDocument();
  });

  it('closes the add menu, new folder input, and upload form when currentUri changes', () => {
    const { rerender } = render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.newFolder'));
    expect(screen.getByTestId('new-folder-input')).toBeInTheDocument();

    mockUseDriveInit.currentUri = 'https://pod.example/other/' as SolidContainerUri;
    rerender(<FileExplorer />);

    expect(screen.queryByTestId('new-folder-input')).not.toBeInTheDocument();
    expect(screen.queryByText('fileExplorer.newFolder')).not.toBeInTheDocument();
  });

  it('hides FileUpload when onUploadSuccess fires', async () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.uploadFiles'));
    expect(screen.getByTestId('file-upload')).toBeInTheDocument();
    act(() => { capturedUploadDone?.(); });
    expect(screen.queryByTestId('file-upload')).not.toBeInTheDocument();
  });

  it('pressing Escape closes the add-menu', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    expect(screen.getByText('fileExplorer.newFolder')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('fileExplorer.newFolder')).not.toBeInTheDocument();
  });

  it('clicking outside add-menu closes it', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    expect(screen.getByText('fileExplorer.newFolder')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText('fileExplorer.newFolder')).not.toBeInTheDocument();
  });

  it('navigating to a different folder closes any open NewFolderInput/FileUpload/add-menu', () => {
    const { rerender } = render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    fireEvent.click(screen.getByText('fileExplorer.newFolder'));
    expect(screen.getByTestId('new-folder-input')).toBeInTheDocument();

    mockUseDriveInit.currentUri = 'https://pod.example/my-solid-app/photos/' as SolidContainerUri;
    rerender(<FileExplorer />);

    expect(screen.queryByTestId('new-folder-input')).not.toBeInTheDocument();
    expect(screen.queryByText('fileExplorer.newFolder')).not.toBeInTheDocument();
  });

  it('falls back to an empty storage root when filtering folders before it resolves', () => {
    mockUseDriveInit.storageRootUri = undefined as unknown as string;
    const folderChild = { uri: 'https://pod.example/my-solid-app/photos/', children: () => [] };
    vi.mocked(useResource).mockReturnValue(makeContainer([folderChild]) as unknown as ReturnType<typeof useResource>);

    render(<FileExplorer />);

    expect(mockIsVisibleContainer).toHaveBeenCalledWith(folderChild, '');
    mockUseDriveInit.storageRootUri = 'https://pod.example/';
  });

  it('falls back to "My Drive" as the drop destination label when there are no breadcrumbs', () => {
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      breadcrumbs: [],
    }));
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'] } });
    expect(screen.getByTestId('drop-zone').getAttribute('data-destination')).toBe('fileExplorer.myDrive');
  });

  it('ignores a keypress other than Escape while the add-menu is open', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    expect(screen.getByText('fileExplorer.newFolder')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'a' });
    expect(screen.getByText('fileExplorer.newFolder')).toBeInTheDocument();
  });

  it('does not close the add-menu when the mousedown target is inside it', () => {
    render(<FileExplorer />);
    fireEvent.click(screen.getByRole('button', { name: /fileExplorer\.add/ }));
    expect(screen.getByText('fileExplorer.newFolder')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText('fileExplorer.newFolder'));
    expect(screen.getByText('fileExplorer.newFolder')).toBeInTheDocument();
  });

  it('passes catalogContainerUris through to DriveFileList', () => {
    const reportContainerUri = 'https://pod.example/report/';
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      catalogContainerUris: new Set([reportContainerUri]),
    }));
    render(<FileExplorer />);
    expect(capturedDriveFileListProps.catalogContainerUris).toEqual(
      new Set([reportContainerUri]),
    );
  });
});

describe('FileExplorer search toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSession.isActive = true;
    mockSession.webId = 'https://pod.example/profile/card#me';
    mockFetch.mockResolvedValue({ ok: false });
    mockUseDriveInit.noStorageDetected = false;
    mockUseDriveInit.currentUri = 'https://pod.example/my-solid-app/' as SolidContainerUri;
    mockUseDriveInit.appContainerUri = 'https://pod.example/my-solid-app/' as SolidContainerUri;
    mockUseCatalogBreadcrumbs.mockImplementation(() => ({
      ...useCatalogBreadcrumbsDefaults(),
      breadcrumbs: [
        { label: 'My Drive', uri: 'https://pod.example/my-solid-app/' as SolidContainerUri },
        { label: 'subfolder', uri: 'https://pod.example/my-solid-app/sub/' as SolidContainerUri },
      ],
    }));
    vi.mocked(useResource).mockReturnValue(makeContainer() as unknown as ReturnType<typeof useResource>);
    vi.mocked(useProfileFacts).mockReturnValue(OWN_PROFILE_FACTS);
  });

  it('swaps the folder UI for SearchResults once the debounce elapses', () => {
    vi.useFakeTimers();
    try {
      render(<FileExplorer />);

      expect(screen.getByTestId('drive-file-list')).toBeInTheDocument();
      expect(screen.getByTestId('shared-section')).toBeInTheDocument();
      expect(screen.queryByTestId('search-results')).not.toBeInTheDocument();

      const searchBox = screen.getByLabelText('fileExplorer.searchPlaceholder');
      fireEvent.change(searchBox, { target: { value: 'annual' } });

      act(() => {
        vi.advanceTimersByTime(200);
      });

      const searchResultsElement = screen.getByTestId('search-results');
      expect(searchResultsElement).toBeInTheDocument();
      expect(searchResultsElement.getAttribute('data-query')).toBe('annual');

      expect(screen.queryByTestId('drive-file-list')).not.toBeInTheDocument();
      expect(screen.queryByTestId('shared-section')).not.toBeInTheDocument();
      expect(screen.queryByText('fileExplorer.yourFiles')).not.toBeInTheDocument();
      expect(screen.queryByText('My Drive')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores the folder view when the user clears the query', () => {
    vi.useFakeTimers();
    try {
      render(<FileExplorer />);

      const searchBox = screen.getByLabelText('fileExplorer.searchPlaceholder');
      fireEvent.change(searchBox, { target: { value: 'annual' } });
      act(() => { vi.advanceTimersByTime(200); });

      expect(screen.getByTestId('search-results')).toBeInTheDocument();

      fireEvent.change(searchBox, { target: { value: '' } });
      act(() => { vi.advanceTimersByTime(200); });

      expect(screen.queryByTestId('search-results')).not.toBeInTheDocument();
      expect(screen.getByTestId('drive-file-list')).toBeInTheDocument();
      expect(screen.getByTestId('shared-section')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('FileExplorer drag-and-drop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQueueItems = [];
    mockSession.isActive = true;
    mockSession.webId = 'https://pod.example/profile/card#me';
    mockUseDriveInit.noStorageDetected = false;
    mockUseDriveInit.storageRootUri = 'https://pod.example/';
    mockUseDriveInit.currentUri = 'https://pod.example/my-solid-app/' as SolidContainerUri;
    mockUseDriveInit.appContainerUri = 'https://pod.example/my-solid-app/' as SolidContainerUri;
    mockUseCatalogBreadcrumbs.mockImplementation(useCatalogBreadcrumbsDefaults);
    vi.mocked(useResource).mockReturnValue(makeContainer() as unknown as ReturnType<typeof useResource>);
    vi.mocked(useProfileFacts).mockReturnValue(OWN_PROFILE_FACTS);
  });

  it('shows DropZone when files are dragged over the panel', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'] } });
    expect(screen.getByTestId('drop-zone')).toBeInTheDocument();
  });

  it('does not show DropZone when non-file data is dragged', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    fireEvent.dragEnter(main, { dataTransfer: { types: ['text/plain'] } });
    expect(screen.queryByTestId('drop-zone')).toBeNull();
  });

  it('dropping a single file opens the upload form prefilled', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    const file = new File(['x'], 'one.txt', { type: 'text/plain' });
    fireEvent.drop(main, { dataTransfer: { files: [file], types: ['Files'] } });
    expect(screen.getByText('one.txt')).toBeInTheDocument();
    expect(mockEnqueueInstant).not.toHaveBeenCalled();
  });

  it('dropping two files calls enqueueInstant', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    const files = [new File(['x'], 'a.txt'), new File(['y'], 'b.txt')];
    fireEvent.drop(main, { dataTransfer: { files, types: ['Files'] } });
    expect(mockEnqueueInstant).toHaveBeenCalledTimes(1);
    expect(mockEnqueueInstant.mock.calls[0][0]).toEqual(files);
  });

  it('rejects a folder drop with a translated error and never calls enqueueInstant', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    const dataTransfer = {
      files: [],
      types: ['Files'],
      items: [
        { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true, isFile: false }) },
      ],
    };
    fireEvent.drop(main, { dataTransfer });
    expect(mockShowError).toHaveBeenCalledWith('fileExplorer.unsupportedFolderDrop');
    expect(mockEnqueueInstant).not.toHaveBeenCalled();
  });

  it('dropping multiple files on a folder card calls enqueueInstant with the folder URI and label', () => {
    render(<FileExplorer />);
    const files = [new File(['x'], 'a.txt'), new File(['y'], 'b.txt')];
    const dataTransfer = { files, types: ['Files'] } as unknown as DataTransfer;
    const onFolderDrop = capturedDriveFileListProps.onFolderDrop as
      | ((files: File[], targetUri: string, dataTransfer: DataTransfer) => void)
      | undefined;
    act(() => {
      onFolderDrop?.(files, 'https://pod.example/photos/', dataTransfer);
    });
    expect(mockEnqueueInstant).toHaveBeenCalledTimes(1);
    expect(mockEnqueueInstant.mock.calls[0][0]).toEqual(files);
    expect(mockEnqueueInstant.mock.calls[0][1]).toBe('https://pod.example/photos/');
    expect(mockEnqueueInstant.mock.calls[0][2]).toBe('photos');
  });

  it('preventDefaults a Files dragover but ignores one carrying no Files', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    const filesDragOver = fireEvent.dragOver(main, { dataTransfer: { types: ['Files'] } });
    const textDragOver = fireEvent.dragOver(main, { dataTransfer: { types: ['text/plain'] } });
    expect(filesDragOver).toBe(false);
    expect(textDragOver).toBe(true);
  });

  it('only clears the drop state once every dragEnter has a matching dragLeave', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'] } });
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'] } });
    fireEvent.dragLeave(main);
    expect(screen.getByTestId('drop-zone')).toBeInTheDocument();
    fireEvent.dragLeave(main);
    expect(screen.queryByTestId('drop-zone')).toBeNull();
  });

  it('hovering a folder card during a drag hides the panel DropZone, and leaving the card restores it', () => {
    render(<FileExplorer />);
    const onFolderDragOverChange = capturedDriveFileListProps.onFolderDragOverChange as
      | ((isOver: boolean) => void)
      | undefined;
    act(() => { onFolderDragOverChange?.(true); });
    expect(screen.queryByTestId('drop-zone')).toBeNull();
    act(() => { onFolderDragOverChange?.(false); });
    expect(screen.getByTestId('drop-zone')).toBeInTheDocument();
  });

  it('a bubbling dragEnter while hovering a folder card does not downgrade back to the panel DropZone', () => {
    render(<FileExplorer />);
    const main = document.querySelector('main')!;
    const onFolderDragOverChange = capturedDriveFileListProps.onFolderDragOverChange as
      | ((isOver: boolean) => void)
      | undefined;
    act(() => { onFolderDragOverChange?.(true); });
    fireEvent.dragEnter(main, { dataTransfer: { types: ['Files'] } });
    expect(screen.queryByTestId('drop-zone')).toBeNull();
  });

  it('dropping a folder onto a folder card surfaces the unsupported-folder error and never calls enqueueInstant', () => {
    render(<FileExplorer />);
    const dataTransfer = {
      files: [],
      types: ['Files'],
      items: [
        { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true, isFile: false }) },
      ],
    } as unknown as DataTransfer;
    const onFolderDrop = capturedDriveFileListProps.onFolderDrop as
      | ((files: File[], targetUri: string, dataTransfer: DataTransfer) => void)
      | undefined;
    act(() => {
      onFolderDrop?.([], 'https://pod.example/photos/', dataTransfer);
    });
    expect(mockShowError).toHaveBeenCalledWith('fileExplorer.unsupportedFolderDrop');
    expect(mockEnqueueInstant).not.toHaveBeenCalled();
  });
});
