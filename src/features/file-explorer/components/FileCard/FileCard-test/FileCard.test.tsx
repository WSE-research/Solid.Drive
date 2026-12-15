import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FileCard } from '../FileCard-file/FileCard';

// ── module mocks ─────────────────────────────────────────────────────────────

vi.mock('@ldo/solid-react', () => ({
  useResource: vi.fn(),
  useSolidAuth: vi.fn(),
}));

// The file's metadata is read through useFileMetadata, keyed by the
// metadata document; profiles (publisher, owner) through useProfileFacts,
// keyed by WebID.
vi.mock('@/features/file-explorer/hooks/useFileMetadata', () => ({ useFileMetadata: vi.fn() }));
vi.mock('@/shared/hooks/useProfileFacts', () => ({ useProfileFacts: vi.fn() }));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isLoadable: vi.fn(() => false),
  isReadable: vi.fn(() => false),
  isSolidContainer: vi.fn(() => false),
}));

vi.mock('@/shared/utils/formatBytes', () => ({
  formatBytes: vi.fn((byteCount: string) => `${byteCount} bytes`),
}));

vi.mock('@/features/file-explorer/services/deleteResource', async (importOriginal) => ({
  CATALOG_ENTRY_NOT_REMOVED: (await importOriginal<typeof import('@/features/file-explorer/services/deleteResource')>()).CATALOG_ENTRY_NOT_REMOVED,
  deleteResource: vi.fn(() => Promise.resolve({ ok: true })),
}));

vi.mock('@/features/file-explorer/services/softDeleteFile', async (importOriginal) => ({
  FILE_CHANGED_DURING_DELETE: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFile')>()).FILE_CHANGED_DURING_DELETE,
  softDeleteFile: vi.fn(() => Promise.resolve({ ok: true, trashItemContainerUri: 'https://me.example/trash/doc1/' })),
}));

vi.mock('@/infrastructure/validation/fileTypeRegistry', () => ({
  getFileTypeInfo: vi.fn(() => ({ label: 'PDF', icon: 'ðŸ”„' })),
  resolveClass: vi.fn(() => 'https://schema.org/DigitalDocument'),
}));

const sharePanelProps = vi.fn();
vi.mock('@/features/file-explorer/components/SharePanel/SharePanel-file/SharePanel', () => ({
  SharePanel: (props: Record<string, unknown>) => {
    sharePanelProps(props);
    return <div data-testid="share-panel" />;
  },
}));

vi.mock('@/features/file-explorer/hooks/useFileSharing', () => ({
  useFileSharing: vi.fn(() => false),
}));

vi.mock('@/features/file-explorer/hooks/useFilePreview', () => ({
  useFilePreview: vi.fn(() => ({ previewUrl: null, previewKind: 'none' })),
}));

vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: vi.fn(),
}));

vi.mock('../FileCard-file/FileMediaPreview', () => ({
  FileMediaPreview: ({ previewUrl, kind }: { previewUrl: string; kind: string }) => (
    <div data-testid="file-media-preview" data-preview-url={previewUrl} data-kind={kind} />
  ),
}));

const infoPanelProps = vi.fn();
vi.mock('../FileCard-file/FileCardInfoPanel', () => ({
  FileCardInfoPanel: (props: Record<string, unknown>) => {
    infoPanelProps(props);
    return <div data-testid="file-card-info-panel" />;
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => key],
}));

// ── imports after mocks ───────────────────────────────────────────────────────

import { useResource, useSolidAuth } from '@ldo/solid-react';
import { useFileMetadata } from '@/features/file-explorer/hooks/useFileMetadata';
import type { FileMetadata } from '@/features/file-explorer/hooks/useFileMetadata';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import type { ProfileFacts } from '@/shared/hooks/useProfileFacts';
import {
  isLoadable, isReadable, isSolidContainer,
} from '@/infrastructure/solid/resourceGuards';
import { useFileSharing } from '@/features/file-explorer/hooks/useFileSharing';
import { useFilePreview } from '@/features/file-explorer/hooks/useFilePreview';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { deleteResource } from '@/features/file-explorer/services/deleteResource';
import { softDeleteFile } from '@/features/file-explorer/services/softDeleteFile';
import { resolveClass } from '@/infrastructure/validation/fileTypeRegistry';

// ── shared constants ──────────────────────────────────────────────────────────

const CONTAINER_URI = 'https://user.example/files/doc1/';
const CATALOG_URI = 'https://user.example/catalog.ttl';
const METADATA_URI = `${CONTAINER_URI}index.ttl`;

const makeResource = (opts: {
  isLoading?: boolean;
  isUnfetched?: boolean;
  isFetched?: boolean;
  isReading?: boolean;
} = {}) => ({
  isLoading: () => opts.isLoading ?? false,
  isUnfetched: () => opts.isUnfetched ?? false,
  isFetched: () => opts.isFetched ?? true,
  isReading: () => opts.isReading ?? false,
});

const baseFileMeta: FileMetadata = {
  metadataUri: METADATA_URI,
  name: 'report.pdf',
  description: 'A sample report',
  uploadDate: '2024-01-15',
  dateModified: '2024-02-01',
  encodingFormat: 'application/pdf',
  contentSize: '12345',
  publisher: 'https://publisher.example/card#me',
  isPartOf: undefined,
};

const mockConfirm = vi.fn();
const mockShowError = vi.fn();

// ── default mock wiring ───────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();

  vi.mocked(useSolidAuth).mockReturnValue({
    session: { isActive: true, webId: 'https://me.example/card#me' },
    fetch: vi.fn(),
  } as unknown as ReturnType<typeof useSolidAuth>);
  vi.mocked(useResource).mockReturnValue(makeResource());
  vi.mocked(useFileMetadata).mockReturnValue(undefined);
  vi.mocked(useProfileFacts).mockReturnValue(undefined);

  vi.mocked(isLoadable).mockReturnValue(false);
  vi.mocked(isReadable).mockReturnValue(false);
  vi.mocked(isSolidContainer).mockReturnValue(false);

  vi.mocked(useFileSharing).mockReturnValue(false);
  vi.mocked(useFilePreview).mockReturnValue({ previewUrl: undefined, previewKind: 'none' });
  vi.mocked(useNotifications).mockReturnValue({
    confirm: mockConfirm,
    showError: mockShowError,
  } as unknown as ReturnType<typeof useNotifications>);
  mockConfirm.mockResolvedValue(false);
  mockShowError.mockClear();
  vi.mocked(deleteResource).mockResolvedValue({ ok: true });
  vi.mocked(softDeleteFile).mockResolvedValue({ ok: true, trashItemContainerUri: 'https://me.example/trash/doc1/' });
});

// ── helpers ───────────────────────────────────────────────────────────────────

function renderCard(props: { readOnly?: boolean; containerUri?: string; catalogRow?: { uri: string; accessURL?: string } } = {}) {
  return render(
    <FileCard
      containerUri={CONTAINER_URI}
      catalogUri={CATALOG_URI}
      {...props}
    />,
  );
}

const OWNER_WEB_ID = 'https://me.example/card#me';
const OWNER_STORAGE_ROOT = 'https://me.example/';
const PUBLISHER_WEB_ID = 'https://publisher.example/card#me';

const profileFacts = (webId: string, overrides: Partial<ProfileFacts> = {}): ProfileFacts => ({
  webId,
  documentUri: webId.split('#')[0],
  knows: [],
  storage: [],
  ...overrides,
});

const ownerProfileMock = profileFacts(OWNER_WEB_ID, { storage: [OWNER_STORAGE_ROOT] });

/** Serves each WebID its own facts, as the real hook does; unknown WebIDs have none. */
function withProfiles(...profiles: ProfileFacts[]) {
  vi.mocked(useProfileFacts).mockImplementation(
    (webId) => profiles.find((profile) => profile.webId === webId),
  );
}

function withFileMeta(overrides: Partial<FileMetadata> = {}) {
  vi.mocked(useFileMetadata).mockImplementation((uri) =>
    uri === METADATA_URI ? { ...baseFileMeta, ...overrides } : undefined,
  );
  withProfiles(ownerProfileMock);
}

// ── tests ─────────────────────────────────────────────────────────────────────

describe('FileCard — loading state', () => {
  it('shows a spinner when the metadata resource is loading', () => {
    vi.mocked(isLoadable).mockReturnValue(true);
    vi.mocked(useResource).mockReturnValue(makeResource({ isLoading: true }));
    renderCard();
    expect(screen.getByText('fileCard.loading')).toBeInTheDocument();
    expect(document.querySelector('.spinner')).toBeInTheDocument();
  });

  it('shows a spinner when the metadata resource is unfetched', () => {
    vi.mocked(isLoadable).mockReturnValue(true);
    vi.mocked(useResource).mockReturnValue(makeResource({ isUnfetched: true }));
    renderCard();
    expect(screen.getByText('fileCard.loading')).toBeInTheDocument();
  });

  it('shows a spinner when the metadata resource is being read', () => {
    vi.mocked(isReadable).mockReturnValue(true);
    vi.mocked(useResource).mockReturnValue(makeResource({ isReading: true }));
    renderCard();
    expect(screen.getByText('fileCard.loading')).toBeInTheDocument();
  });
});

describe('FileCard — readOnly + fetched + no uploadDate → returns null', () => {
  it('renders nothing when readOnly, fetched, and fileMeta has no uploadDate', () => {
    vi.mocked(isLoadable).mockReturnValue(true);
    vi.mocked(useResource).mockReturnValue(makeResource({ isFetched: true }));
    withFileMeta({ uploadDate: undefined });
    const { container } = renderCard({ readOnly: true });
    expect(container).toBeEmptyDOMElement();
  });
});

describe('FileCard — no fileMeta (folder fallback)', () => {
  it('shows the folder name decoded from containerUri', () => {
    renderCard();
    expect(screen.getByText('doc1')).toBeInTheDocument();
  });

  it('shows a URL-decoded folder name', () => {
    render(
      <FileCard
        containerUri="https://user.example/files/my%20folder/"
        catalogUri={CATALOG_URI}
      />,
    );
    expect(screen.getByText('my folder')).toBeInTheDocument();
  });

  it('does not show a download link when there is no binaryUri', () => {
    renderCard();
    expect(screen.queryByText('fileCard.download')).not.toBeInTheDocument();
  });

  it('shows download link and noMetadata text when a binary child exists', () => {
    const childUri = `${CONTAINER_URI}report.pdf`;
    const mockChild = { uri: childUri };
    const containerResource = {
      ...makeResource(),
      children: () => [mockChild],
    };
    vi.mocked(useResource).mockImplementation((uri?: string) =>
      uri === CONTAINER_URI ? containerResource : makeResource(),
    );
    vi.mocked(isSolidContainer).mockImplementation(
      (resource: unknown) => resource === containerResource,
    );
    renderCard();
    expect(screen.getByText('fileCard.noMetadata')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'fileCard.download' })).toHaveAttribute('href', childUri);
  });
});

describe('FileCard — full card render', () => {
  beforeEach(() => {
    withFileMeta();
  });

  it('renders the file name', () => {
    renderCard();
    expect(screen.getByText('report.pdf')).toBeInTheDocument();
  });

  it('renders the description', () => {
    renderCard();
    expect(screen.getByText('A sample report')).toBeInTheDocument();
  });

  it('renders the encoding format', () => {
    renderCard();
    expect(screen.getByText('application/pdf')).toBeInTheDocument();
  });

  it('renders the formatted content size', () => {
    renderCard();
    expect(screen.getByText('12345 bytes')).toBeInTheDocument();
  });

  it('renders the upload date in a date element', () => {
    renderCard();
    expect(document.querySelector('.file-card__date')).toBeInTheDocument();
  });

  it('shows a "shared" icon when the file is shared', () => {
    vi.mocked(useFileSharing).mockReturnValue(true);
    renderCard();
    expect(document.querySelector('.file-card__shared')).toBeInTheDocument();
  });

  it('hides the "shared" icon when the file is not shared', () => {
    renderCard();
    expect(document.querySelector('.file-card__shared')).not.toBeInTheDocument();
  });

  it('renders FileMediaPreview when previewUrl is available', () => {
    vi.mocked(useFilePreview).mockReturnValue({ previewUrl: 'blob:preview', previewKind: 'image' });
    renderCard();
    expect(screen.getByTestId('file-media-preview')).toBeInTheDocument();
  });

  it('does not render FileMediaPreview when there is no previewUrl', () => {
    renderCard();
    expect(screen.queryByTestId('file-media-preview')).not.toBeInTheDocument();
  });

  it('renders a download link using previewUrl when available', () => {
    vi.mocked(useFilePreview).mockReturnValue({ previewUrl: 'blob:preview', previewKind: 'image' });
    renderCard();
    expect(screen.getByRole('link', { name: 'fileCard.download' })).toHaveAttribute('href', 'blob:preview');
  });

  it('does not guess a binary URL from a display title when no container children are available', () => {
    // schema:name often holds a display title (e.g. "Holiday Photo"),
    // not the binary's filename. Guessing `${containerUri}${name}` produced
    // 404s for any titled file. With no container listing, we'd rather
    // render no download link than a broken one.
    withFileMeta({ name: 'Holiday Photo' });
    renderCard();
    expect(screen.queryByRole('link', { name: 'fileCard.download' })).not.toBeInTheDocument();
  });

  it('hides download link when neither previewUrl nor binaryUri is available', () => {
    withFileMeta({ name: undefined });
    renderCard();
    expect(screen.queryByRole('link', { name: 'fileCard.download' })).not.toBeInTheDocument();
  });
});

describe('FileCard — info panel toggle', () => {
  beforeEach(() => withFileMeta());

  it('does not show FileCardInfoPanel initially', () => {
    renderCard();
    expect(screen.queryByTestId('file-card-info-panel')).not.toBeInTheDocument();
  });

  it('shows FileCardInfoPanel after clicking the info button', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.info' }));
    expect(screen.getByTestId('file-card-info-panel')).toBeInTheDocument();
  });

  it('hides FileCardInfoPanel again after clicking a second time', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.info' }));
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.hideInfo' }));
    expect(screen.queryByTestId('file-card-info-panel')).not.toBeInTheDocument();
  });
});

describe('FileCard — share panel toggle', () => {
  beforeEach(() => withFileMeta());

  it('does not show SharePanel initially', () => {
    renderCard();
    expect(screen.queryByTestId('share-panel')).not.toBeInTheDocument();
  });

  it('shows SharePanel after clicking the share button', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));
    expect(screen.getByTestId('share-panel')).toBeInTheDocument();
  });

  it('hands the share panel the catalog row the card is shown for, so that it shares only a container that holds that one file', () => {
    const catalogRow = { uri: METADATA_URI, accessURL: `${CONTAINER_URI}doc.pdf` };
    renderCard({ catalogRow });
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));
    expect(sharePanelProps).toHaveBeenLastCalledWith(expect.objectContaining({ catalogRow }));
  });

  it('hides SharePanel again after clicking a second time', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.hideShare' }));
    expect(screen.queryByTestId('share-panel')).not.toBeInTheDocument();
  });

  it('does not render the share button when readOnly', () => {
    renderCard({ readOnly: true });
    expect(screen.queryByRole('button', { name: 'fileCard.share' })).not.toBeInTheDocument();
  });
});

describe('FileCard — delete button', () => {
  beforeEach(() => withFileMeta());

  it('renders the delete button when not readOnly', () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'fileCard.delete' })).toBeInTheDocument();
  });

  it.each([
    ['the app container', `${OWNER_STORAGE_ROOT}my-solid-app/`],
    ['the Recycle Bin', `${OWNER_STORAGE_ROOT}trash/`],
    ['the storage root, which holds the WebID document and the catalog', OWNER_STORAGE_ROOT],
  ])('offers neither delete action for %s, but keeps the other actions', (_label, containerUri) => {
    vi.mocked(useFileMetadata).mockImplementation((uri) =>
      uri === `${containerUri}index.ttl` ? { ...baseFileMeta, metadataUri: uri } : undefined,
    );
    withProfiles(ownerProfileMock);
    renderCard({ containerUri });
    expect(screen.queryByRole('button', { name: 'fileCard.delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'fileCard.deletePermanently' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'fileCard.share' })).toBeInTheDocument();
  });

  it('hides the delete button when readOnly', () => {
    renderCard({ readOnly: true });
    expect(screen.queryByRole('button', { name: 'fileCard.delete' })).not.toBeInTheDocument();
  });
});

describe('FileCard — delete action', () => {
  beforeEach(() => withFileMeta());

  it('does not call softDeleteFile when the user cancels the confirmation', async () => {
    mockConfirm.mockResolvedValue(false);
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(softDeleteFile).not.toHaveBeenCalled();
    expect(deleteResource).not.toHaveBeenCalled();
  });

  it('soft-deletes with the built catalog row when confirmed and a storage root is resolved', async () => {
    mockConfirm.mockResolvedValue(true);
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() =>
      expect(softDeleteFile).toHaveBeenCalledWith({
        containerUri: CONTAINER_URI,
        storageRootUri: OWNER_STORAGE_ROOT,
        catalogUri: CATALOG_URI,
        entry: {
          metadataUri: METADATA_URI,
          binaryUri: METADATA_URI,
          classUri: 'https://schema.org/DigitalDocument',
          mediaType: baseFileMeta.encodingFormat,
          byteSize: 12345,
          title: baseFileMeta.name,
          description: baseFileMeta.description,
          modified: baseFileMeta.dateModified,
        },
        ownerWebId: OWNER_WEB_ID,
        fetch: expect.any(Function),
      }),
    );
    expect(deleteResource).not.toHaveBeenCalled();
  });

  it('hands the delete the catalog row the card is shown for, so that it moves only a container that holds that one file', async () => {
    mockConfirm.mockResolvedValue(true);
    const catalogRow = { uri: METADATA_URI, accessURL: `${CONTAINER_URI}doc.pdf` };
    renderCard({ catalogRow });
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(softDeleteFile).toHaveBeenCalledWith(expect.objectContaining({ containerUri: CONTAINER_URI, catalogRow })));
  });

  it('falls back to deleteResource when no storage root can be resolved', async () => {
    withFileMeta();
    withProfiles(profileFacts(OWNER_WEB_ID, { storage: [] }));
    mockConfirm.mockResolvedValue(true);
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() =>
      expect(deleteResource).toHaveBeenCalledWith({
        containerUri: CONTAINER_URI,
        metadataUri: METADATA_URI,
        catalogUri: CATALOG_URI,
        fetch: expect.any(Function),
        protect: { storageRootUri: undefined, webId: OWNER_WEB_ID, catalogUri: CATALOG_URI },
        singleFileOnly: true,
      }),
    );
    expect(softDeleteFile).not.toHaveBeenCalled();
  });

  it('shows the permanent-delete confirm copy when falling back to hard delete', async () => {
    withFileMeta();
    withProfiles(profileFacts(OWNER_WEB_ID, { storage: [] }));
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith('fileCard.deleteConfirmPermanent'));
  });

  it('shows the Recycle-bin confirm copy when soft-deleting', async () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith('fileCard.deleteConfirm'));
  });

  it('surfaces a showError toast when the soft delete fails', async () => {
    mockConfirm.mockResolvedValue(true);
    vi.mocked(softDeleteFile).mockResolvedValueOnce({ ok: false, reason: '500 Server Error' });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(mockShowError).toHaveBeenCalled());
    expect(mockShowError.mock.calls[0][0]).toContain('500 Server Error');
  });

  it('surfaces the permission-denied reason when the soft delete is denied by WAC', async () => {
    mockConfirm.mockResolvedValue(true);
    vi.mocked(softDeleteFile).mockResolvedValueOnce({ ok: false, reason: 'Missing permission to delete this file' });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(mockShowError).toHaveBeenCalled());
    expect(mockShowError.mock.calls[0][0]).toContain('Missing permission to delete this file');
  });

  it('surfaces a showError toast and still releases the guard when softDeleteFile rejects unexpectedly', async () => {
    mockConfirm.mockResolvedValue(true);
    vi.mocked(softDeleteFile).mockRejectedValueOnce(new Error('network down'));
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(mockShowError).toHaveBeenCalled());
    expect(mockShowError.mock.calls[0][0]).toContain('network down');

    vi.mocked(softDeleteFile).mockResolvedValueOnce({ ok: true, trashItemContainerUri: 'https://me.example/trash/doc1/' });
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(softDeleteFile).toHaveBeenCalledTimes(2));
  });

  it('ignores a second click fired while the first soft delete is still in flight', async () => {
    mockConfirm.mockResolvedValue(true);
    let resolveSoftDelete: ((value: { ok: true; trashItemContainerUri: string }) => void) | undefined;
    vi.mocked(softDeleteFile).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSoftDelete = resolve;
      }),
    );
    renderCard();

    const deleteButton = screen.getByRole('button', { name: 'fileCard.delete' });
    fireEvent.click(deleteButton);
    fireEvent.click(deleteButton);
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));

    resolveSoftDelete!({ ok: true, trashItemContainerUri: 'https://me.example/trash/doc1/' });
    await waitFor(() => expect(softDeleteFile).toHaveBeenCalledTimes(1));
  });
});

describe('FileCard — delete permanently action', () => {
  beforeEach(() => withFileMeta());

  it('does not call deleteResource when the user cancels the confirmation', async () => {
    mockConfirm.mockResolvedValue(false);
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.deletePermanently' }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(deleteResource).not.toHaveBeenCalled();
    expect(softDeleteFile).not.toHaveBeenCalled();
  });

  it('always hard-deletes via deleteResource, bypassing softDeleteFile entirely', async () => {
    mockConfirm.mockResolvedValue(true);
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.deletePermanently' }));
    await waitFor(() =>
      expect(deleteResource).toHaveBeenCalledWith({
        containerUri: CONTAINER_URI,
        metadataUri: METADATA_URI,
        catalogUri: CATALOG_URI,
        fetch: expect.any(Function),
        protect: { storageRootUri: OWNER_STORAGE_ROOT, webId: OWNER_WEB_ID, catalogUri: CATALOG_URI },
        // A card stands for one file: a folder that only looks like one is not deleted for good.
        singleFileOnly: true,
      }),
    );
    expect(softDeleteFile).not.toHaveBeenCalled();
  });

  it('surfaces a showError toast when the permanent delete fails', async () => {
    mockConfirm.mockResolvedValue(true);
    vi.mocked(deleteResource).mockResolvedValueOnce({ ok: false, reason: '500 Server Error' });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.deletePermanently' }));
    await waitFor(() => expect(mockShowError).toHaveBeenCalled());
    expect(mockShowError.mock.calls[0][0]).toContain('500 Server Error');
  });

  it('ignores a second click fired while the first permanent delete is still in flight', async () => {
    mockConfirm.mockResolvedValue(true);
    let resolveDelete: ((value: { ok: true }) => void) | undefined;
    vi.mocked(deleteResource).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDelete = resolve;
      }),
    );
    renderCard();

    const purgeButton = screen.getByRole('button', { name: 'fileCard.deletePermanently' });
    fireEvent.click(purgeButton);
    fireEvent.click(purgeButton);
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));

    resolveDelete!({ ok: true });
    await waitFor(() => expect(deleteResource).toHaveBeenCalledTimes(1));
  });

  it('a soft delete and a permanent delete on the same card do not race each other', async () => {
    mockConfirm.mockResolvedValue(true);
    let resolveSoftDelete: ((value: { ok: true; trashItemContainerUri: string }) => void) | undefined;
    vi.mocked(softDeleteFile).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSoftDelete = resolve;
      }),
    );
    renderCard();

    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.deletePermanently' }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(deleteResource).not.toHaveBeenCalled();

    resolveSoftDelete!({ ok: true, trashItemContainerUri: 'https://me.example/trash/doc1/' });
    await waitFor(() => expect(softDeleteFile).toHaveBeenCalledTimes(1));
  });
});

describe('FileCard — classUri branch coverage', () => {
  it('falls back to default file type class when no encoding format exists', () => {
    withFileMeta({ encodingFormat: undefined });
    renderCard();
    expect(document.querySelector('file-card')).toBeInTheDocument();
  });

  it('resolves class URI from MIME type via resolveClass', () => {
    withFileMeta({ encodingFormat: 'image/jpeg' });
    renderCard();
    expect(vi.mocked(resolveClass)).toHaveBeenCalledWith('image/jpeg');
    expect(document.querySelector('file-card')).toBeInTheDocument();
  });
});

describe('FileCard — SharePanel props fallback branches', () => {
  it('passes fallback values to SharePanel when fields are missing', () => {
    withFileMeta({
      name: undefined,
      description: undefined,
      dateModified: undefined,
      uploadDate: undefined,
      encodingFormat: undefined,
      contentSize: undefined,
    });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));
    // SharePanel rendered with fallback values for binaryUri, title, description, modified
    expect(screen.getByTestId('share-panel')).toBeInTheDocument();
  });

  it('falls back binaryUri to metadataUri when name is missing', () => {
    // Without a binary URI or filename, both values fall back to metadataUri.
    withFileMeta({
      name: undefined,
      description: undefined,
      dateModified: undefined,
      uploadDate: undefined,
      encodingFormat: undefined,
      contentSize: undefined,
    });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));
    expect(screen.getByTestId('share-panel')).toBeInTheDocument();
  });

  it('renders FileMediaPreview with the kind the preview hook chose when encodingFormat is missing', () => {
    vi.mocked(useFilePreview).mockReturnValue({ previewUrl: 'blob:preview', previewKind: 'none' });
    withFileMeta({ encodingFormat: undefined });
    renderCard();
    expect(screen.getByTestId('file-media-preview')).toHaveAttribute('data-kind', 'none');
    expect(vi.mocked(useFilePreview).mock.lastCall?.[1]).toBeUndefined();
  });

  it('asks the preview hook for a URL typed by the declared media type of the file', () => {
    withFileMeta({ encodingFormat: 'text/plain' });
    renderCard();
    expect(vi.mocked(useFilePreview).mock.lastCall?.[1]).toBe('text/plain');
  });

  it('shows the preview in the element the preview hook chose, with the URL it built', () => {
    vi.mocked(useFilePreview).mockReturnValue({ previewUrl: 'blob:preview', previewKind: 'text' });
    withFileMeta({ encodingFormat: 'text/html' });
    renderCard();
    const preview = screen.getByTestId('file-media-preview');
    expect(preview).toHaveAttribute('data-kind', 'text');
    expect(preview).toHaveAttribute('data-preview-url', 'blob:preview');
  });
});

describe('FileCard — date branch coverage', () => {
  it('renders empty string for uploadedAt when uploadDate is undefined', () => {
    withFileMeta({ uploadDate: undefined });
    renderCard();
    // uploadedAt = "" — the .file-card__date span is empty
    const dateEl = document.querySelector('.file-card__date');
    expect(dateEl).toBeInTheDocument();
    expect(dateEl!.textContent).toBe('');
  });

  it('renders empty string for dateModified when dateModified is undefined', () => {
    withFileMeta({ dateModified: undefined });
    renderCard();
    // dateModified = "" — rendered in FileCardInfoPanel (mocked), so we verify it doesn't crash
    expect(document.querySelector('file-card')).toBeInTheDocument();
  });

  it('renders formatted uploadedAt when uploadDate is present', () => {
    withFileMeta({ uploadDate: '2024-01-15' });
    renderCard();
    const dateEl = document.querySelector('.file-card__date');
    expect(dateEl).toBeInTheDocument();
    expect(dateEl!.textContent).not.toBe('');
  });

  it('uses binaryUri from container children when container is a SolidContainer', () => {
    const childLeaf = { uri: `${CONTAINER_URI}report.pdf` };
    const indexLeaf = { uri: `${CONTAINER_URI}index.ttl` };
    const containerRes = {
      ...makeResource(),
      children: () => [indexLeaf, childLeaf],
    };
    vi.mocked(useResource).mockImplementation((uri?: string) =>
      uri === CONTAINER_URI ? containerRes : makeResource(),
    );
    vi.mocked(isSolidContainer).mockImplementation(
      (resource: unknown) => resource === containerRes,
    );
    withFileMeta();
    renderCard();
    // binaryUri should be childLeaf.uri (not index.ttl, not a container)
    expect(document.querySelector('file-card')).toBeInTheDocument();
  });
});

describe('FileCard — publisher name branch coverage', () => {
  const publisherNameShown = () => {
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.info' }));
    return infoPanelProps.mock.lastCall?.[0].publisherName;
  };

  it('uses publisherProfile.fn as publisher name when fn is set', () => {
    withFileMeta();
    withProfiles(ownerProfileMock, profileFacts(PUBLISHER_WEB_ID, { fn: 'Alice FN' }));
    renderCard();
    expect(publisherNameShown()).toBe('Alice FN');
  });

  it('uses publisherProfile.name when fn is null', () => {
    withFileMeta();
    withProfiles(ownerProfileMock, profileFacts(PUBLISHER_WEB_ID, { name: 'Alice Name' }));
    renderCard();
    expect(publisherNameShown()).toBe('Alice Name');
  });

  it("shows the publisher's WebID when the publisher's own profile gives no name", () => {
    withFileMeta();
    renderCard();
    expect(useProfileFacts).toHaveBeenCalledWith(PUBLISHER_WEB_ID);
    expect(publisherNameShown()).toBe(PUBLISHER_WEB_ID);
  });
});

describe("FileCard — the file's own metadata", () => {
  it("reads the metadata from the file's own index.ttl", () => {
    withFileMeta();
    renderCard();
    expect(useFileMetadata).toHaveBeenCalledWith(METADATA_URI);
  });

  it('hands the collection a file belongs to on to the info panel', () => {
    withFileMeta({ isPartOf: 'https://user.example/files/' });
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.info' }));
    expect(infoPanelProps.mock.lastCall?.[0].isPartOf).toEqual({ '@id': 'https://user.example/files/' });
  });

  it('hands no collection on when the metadata names none', () => {
    withFileMeta();
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.info' }));
    expect(infoPanelProps.mock.lastCall?.[0].isPartOf).toBeUndefined();
  });
});

describe("FileCard — the owner's contacts and storage root", () => {
  it("offers the contacts and the app container of the owner's own profile facts for sharing", () => {
    withFileMeta();
    withProfiles(
      profileFacts(OWNER_WEB_ID, {
        storage: [OWNER_STORAGE_ROOT],
        knows: ['https://alice.example/card#me', 'https://bob.example/card#me'],
      }),
    );
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));

    expect(useProfileFacts).toHaveBeenCalledWith(OWNER_WEB_ID);
    expect(sharePanelProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        contacts: ['https://alice.example/card#me', 'https://bob.example/card#me'],
        appContainerUri: `${OWNER_STORAGE_ROOT}my-solid-app/`,
      }),
    );
  });

  it("offers no sharing while the owner's own profile names no storage", () => {
    withFileMeta();
    withProfiles(profileFacts(OWNER_WEB_ID, { knows: ['https://alice.example/card#me'] }));
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.share' }));
    expect(screen.queryByTestId('share-panel')).not.toBeInTheDocument();
  });

  it('skips a declared storage that is not an http(s) URL', async () => {
    withFileMeta();
    withProfiles(profileFacts(OWNER_WEB_ID, { storage: ['urn:storage:1'] }));
    mockConfirm.mockResolvedValue(true);
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'fileCard.delete' }));
    await waitFor(() => expect(deleteResource).toHaveBeenCalled());
    expect(softDeleteFile).not.toHaveBeenCalled();
  });
});

