import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const mockCopyToClipboard = vi.fn();
const mockDownloadResource = vi.fn();
const mockDeleteResource = vi.fn();
const mockShowSuccess = vi.fn();
const mockShowError = vi.fn();
const mockConfirm = vi.fn();

const { mockTranslate } = vi.hoisted(() => ({
  mockTranslate: vi.fn((key: string, fallbackOrOpts?: unknown) =>
    typeof fallbackOrOpts === 'string'
      ? fallbackOrOpts
      : (fallbackOrOpts as { defaultValue?: string } | undefined)?.defaultValue ?? key),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => [mockTranslate],
}));

vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({
    showSuccess: mockShowSuccess,
    showError: mockShowError,
    confirm: mockConfirm,
  }),
}));

vi.mock('@/shared/utils/copyToClipboard', () => ({
  copyToClipboard: (...args: unknown[]) => mockCopyToClipboard(...args),
}));

vi.mock('@/features/file-explorer/services/downloadResource', () => ({
  downloadResource: (...args: unknown[]) => mockDownloadResource(...args),
}));

vi.mock('@/features/file-explorer/services/deleteResource', async (importOriginal) => ({
  CATALOG_ENTRY_NOT_REMOVED: (await importOriginal<typeof import('@/features/file-explorer/services/deleteResource')>()).CATALOG_ENTRY_NOT_REMOVED,
  deleteResource: (...args: unknown[]) => mockDeleteResource(...args),
}));

const mockForgetDeletedStars = vi.fn();
vi.mock('@/features/file-explorer/services/forgetDeletedStars', () => ({
  forgetDeletedStars: (...args: unknown[]) => mockForgetDeletedStars(...args),
}));

const mockSoftDeleteFile = vi.fn();
vi.mock('@/features/file-explorer/services/softDeleteFile', async (importOriginal) => ({
  FILE_CHANGED_DURING_DELETE: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFile')>()).FILE_CHANGED_DURING_DELETE,
  softDeleteFile: (...args: unknown[]) => mockSoftDeleteFile(...args),
}));

const mockSoftDeleteFolder = vi.fn();
vi.mock('@/features/file-explorer/services/softDeleteFolder', async (importOriginal) => ({
  FOLDER_CHANGED_DURING_DELETE: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFolder')>()).FOLDER_CHANGED_DURING_DELETE,
  FOLDER_CHANGED_WHILE_MOVED: (await importOriginal<typeof import('@/features/file-explorer/services/softDeleteFolder')>()).FOLDER_CHANGED_WHILE_MOVED,
  softDeleteFolder: (...args: unknown[]) => mockSoftDeleteFolder(...args),
}));

const mockRemoveFromCatalog = vi.fn();
vi.mock('@/infrastructure/solid/catalog', () => ({
  removeFromCatalog: (...args: unknown[]) => mockRemoveFromCatalog(...args),
}));

const mockRemoveCatalogRow = vi.fn();
const mockContainerHoldsOnlyTheFile = vi.fn();
vi.mock('@/infrastructure/solid/catalogRowTarget', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/catalogRowTarget')>()),
  containerHoldsOnlyTheFile: (...args: unknown[]) => mockContainerHoldsOnlyTheFile(...args),
  removeCatalogRow: (...args: unknown[]) => mockRemoveCatalogRow(...args),
}));

const mockNotifyCatalogChanged = vi.fn();
vi.mock('@/shared/hooks/useCatalogVersion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/hooks/useCatalogVersion')>()),
  notifyCatalogChanged: (...args: unknown[]) => mockNotifyCatalogChanged(...args),
}));

import { useOneDriveActions } from '../useOneDriveActions-file/useOneDriveActions';
import type { CatalogEntry, SharedEntry } from '@/types';

const sampleSharedEntry: SharedEntry = {
  metadataUri: 'https://pod.example/app/doc/index.ttl',
  binaryUri: 'https://pod.example/app/doc/binary',
  classUri: 'http://schema.org/MediaObject',
  mediaType: 'application/pdf',
  byteSize: 1024,
  title: 'doc.pdf',
  description: '',
  modified: '2026-04-01T00:00:00Z',
};

const fileSelection = {
  kind: 'file' as const,
  uri: 'https://pod.example/app/doc/',
  name: 'doc.pdf',
};
const folderSelection = {
  kind: 'folder' as const,
  uri: 'https://pod.example/app/folder/',
  name: 'folder',
};

const sampleCatalogEntry: CatalogEntry = {
  uri: 'https://pod.example/app/doc/index.ttl',
  conformsTo: 'http://schema.org/MediaObject',
  title: 'doc.pdf',
  description: '',
  modified: '2026-04-01T00:00:00Z',
  publisher: 'https://owner/me',
  mediaType: 'application/pdf',
  byteSize: 1024,
  accessURL: 'https://pod.example/app/doc/binary',
};

const buildArgs = (overrides: Partial<Parameters<typeof useOneDriveActions>[0]> = {}) => ({
  selected: fileSelection,
  catalogByContainer: new Map<string, CatalogEntry>([
    [fileSelection.uri, sampleCatalogEntry],
  ]),
  catalogUri: 'https://pod.example/app/catalog.ttl',
  solidFetch: vi.fn() as unknown as typeof fetch,
  onAfterDelete: vi.fn(),
  storageRootUri: 'https://pod.example/',
  ...overrides,
});

describe('useOneDriveActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCopyToClipboard.mockResolvedValue(true);
    mockDownloadResource.mockResolvedValue({ ok: true });
    mockDeleteResource.mockResolvedValue({ ok: true });
    mockSoftDeleteFile.mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/app/trash/doc/' });
    mockSoftDeleteFolder.mockResolvedValue({ ok: true, trashItemContainerUri: 'https://pod.example/app/trash/folder/' });
    mockConfirm.mockResolvedValue(true);
    mockContainerHoldsOnlyTheFile.mockResolvedValue(true);
  });

  describe('handleCopyLink', () => {
    it('copies the selected URI and shows a success toast', async () => {
      const { result } = renderHook(() => useOneDriveActions(buildArgs()));
      await act(async () => {
        await result.current.handleCopyLink();
      });
      expect(mockCopyToClipboard).toHaveBeenCalledWith(fileSelection.uri);
      expect(mockShowSuccess).toHaveBeenCalled();
      expect(mockShowError).not.toHaveBeenCalled();
    });

    it('shows an error toast when the clipboard write fails', async () => {
      mockCopyToClipboard.mockResolvedValueOnce(false);
      const { result } = renderHook(() => useOneDriveActions(buildArgs()));
      await act(async () => {
        await result.current.handleCopyLink();
      });
      expect(mockShowError).toHaveBeenCalled();
    });

    it('is a no-op when nothing is selected', async () => {
      const { result } = renderHook(() => useOneDriveActions(buildArgs({ selected: null })));
      await act(async () => {
        await result.current.handleCopyLink();
      });
      expect(mockCopyToClipboard).not.toHaveBeenCalled();
    });
  });

  describe('handleDownload', () => {
    it('downloads a file selection', async () => {
      const { result } = renderHook(() => useOneDriveActions(buildArgs()));
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).toHaveBeenCalled();
    });

    it('downloads the binary resource, not the file container', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ entry: sampleSharedEntry })),
      );
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).toHaveBeenCalledWith(
        sampleSharedEntry.binaryUri,
        'binary',
        expect.anything(),
      );
    });

    it('falls back to the container uri when there is no catalog entry', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ entry: null, catalogByContainer: new Map() })),
      );
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).toHaveBeenCalledWith(
        fileSelection.uri,
        'doc',
        expect.anything(),
      );
    });

    it('shows an error toast when the download fails', async () => {
      mockDownloadResource.mockResolvedValueOnce({ ok: false, reason: 'network' });
      const { result } = renderHook(() => useOneDriveActions(buildArgs()));
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockShowError).toHaveBeenCalled();
    });

    it('skips folders', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ selected: folderSelection })),
      );
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).not.toHaveBeenCalled();
    });

    it('is a no-op when nothing is selected', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ selected: null })),
      );
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).not.toHaveBeenCalled();
    });
  });

  describe('handleDelete', () => {
    it('confirms, deletes the resource, and calls onAfterDelete', async () => {
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ onAfterDelete })),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockConfirm).toHaveBeenCalled();
      expect(mockDeleteResource).toHaveBeenCalledWith(
        expect.objectContaining({ containerUri: fileSelection.uri }),
      );
      expect(mockShowSuccess).toHaveBeenCalled();
      expect(onAfterDelete).toHaveBeenCalledTimes(1);
    });

    it('does not delete when the user cancels the confirmation', async () => {
      mockConfirm.mockResolvedValueOnce(false);
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ onAfterDelete })),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).not.toHaveBeenCalled();
      expect(onAfterDelete).not.toHaveBeenCalled();
    });

    it('shows an error toast and does not call onAfterDelete on failure', async () => {
      mockDeleteResource.mockResolvedValueOnce({ ok: false, reason: '500' });
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ onAfterDelete })),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalled();
      expect(onAfterDelete).not.toHaveBeenCalled();
      expect(mockForgetDeletedStars).not.toHaveBeenCalled();
    });

    it('forgets the stars of an item it deleted for good, under the address it had', async () => {
      const solidFetch = vi.fn() as unknown as typeof fetch;
      const { result } = renderHook(() => useOneDriveActions(buildArgs({ solidFetch })));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).toHaveBeenCalled();
      expect(mockForgetDeletedStars).toHaveBeenCalledWith('https://pod.example/', fileSelection.uri, solidFetch);
    });

    it('is a no-op when nothing is selected', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ selected: null })),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockConfirm).not.toHaveBeenCalled();
    });

    it('passes undefined catalogUri to deleteResource when the catalog has not resolved yet', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ catalogUri: null })),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).toHaveBeenCalledWith(
        expect.objectContaining({ catalogUri: undefined }),
      );
    });

    const softDeleteArgs = () =>
      buildArgs({
        storageRootUri: 'https://pod.example/',
        entry: sampleSharedEntry,
        ownerWebId: 'https://owner.example/#me',
      });

    it('soft-deletes a file selection when storageRootUri, entry, and ownerWebId are all resolved', async () => {
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), onAfterDelete }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockSoftDeleteFile).toHaveBeenCalledWith({
        containerUri: fileSelection.uri,
        storageRootUri: 'https://pod.example/',
        catalogUri: 'https://pod.example/app/catalog.ttl',
        entry: sampleSharedEntry,
        // The row the selection came through: the delete checks what its container holds.
        catalogRow: sampleCatalogEntry,
        ownerWebId: 'https://owner.example/#me',
        fetch: expect.any(Function),
      });
      expect(mockDeleteResource).not.toHaveBeenCalled();
      expect(mockShowSuccess).toHaveBeenCalled();
      expect(onAfterDelete).toHaveBeenCalledTimes(1);
      // Moved to the Recycle Bin, not gone: the star stays for a restore.
      expect(mockForgetDeletedStars).not.toHaveBeenCalled();
    });

    describe('a row <folder>/index.ttl of a folder that holds more than one file', () => {
      const folderFile = { kind: 'file' as const, uri: 'https://pod.example/private/', name: 'Private' };
      const folderRow: CatalogEntry = { ...sampleCatalogEntry, uri: 'https://pod.example/private/index.ttl', accessURL: 'https://pod.example/private/taxes.pdf' };
      const folderArgs = (overrides: Partial<Parameters<typeof useOneDriveActions>[0]> = {}) => ({
        ...softDeleteArgs(),
        selected: folderFile,
        catalogByContainer: new Map([[folderFile.uri, folderRow]]),
        entry: { ...sampleSharedEntry, metadataUri: folderRow.uri },
        ...overrides,
      });

      beforeEach(() => {
        mockContainerHoldsOnlyTheFile.mockResolvedValue(false);
        mockRemoveCatalogRow.mockResolvedValue(undefined);
      });

      it('offers to remove only the row, and moves and deletes nothing', async () => {
        const onAfterDelete = vi.fn();
        const solidFetch = vi.fn() as unknown as typeof fetch;
        const { result } = renderHook(() => useOneDriveActions(folderArgs({ onAfterDelete, solidFetch })));
        await act(async () => {
          await result.current.handleDelete();
        });
        expect(mockContainerHoldsOnlyTheFile).toHaveBeenCalledWith(expect.objectContaining({ kind: 'file', containerUri: folderFile.uri }), solidFetch);
        expect(mockConfirm).toHaveBeenCalledExactlyOnceWith('catalogRowTarget.removeRowConfirm');
        expect(mockTranslate).toHaveBeenCalledWith('catalogRowTarget.removeRowConfirm', { reason: 'catalogRowTarget.notOneFile', name: 'Private' });
        expect(mockRemoveCatalogRow).toHaveBeenCalledWith('https://pod.example/app/catalog.ttl', folderRow.uri, solidFetch);
        expect(mockSoftDeleteFile).not.toHaveBeenCalled();
        expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
        expect(mockDeleteResource).not.toHaveBeenCalled();
        expect(mockShowSuccess).toHaveBeenCalledWith('catalogRowTarget.removeRowSuccess');
        expect(onAfterDelete).toHaveBeenCalledTimes(1);
      });

      it('keeps the row when the owner cancels', async () => {
        mockConfirm.mockResolvedValueOnce(false);
        const { result } = renderHook(() => useOneDriveActions(folderArgs()));
        await act(async () => {
          await result.current.handleDelete();
        });
        expect(mockRemoveCatalogRow).not.toHaveBeenCalled();
        expect(mockSoftDeleteFile).not.toHaveBeenCalled();
      });

      it('leaves the decision to the move when the container cannot be listed', async () => {
        mockContainerHoldsOnlyTheFile.mockRejectedValue(new Error('503'));
        const { result } = renderHook(() => useOneDriveActions(folderArgs()));
        await act(async () => {
          await result.current.handleDelete();
        });
        expect(mockRemoveCatalogRow).not.toHaveBeenCalled();
        expect(mockSoftDeleteFile).toHaveBeenCalledOnce();
      });
    });

    it('moves a folder picked from search, where every hit is shown as a file, as the folder its row stands for', async () => {
      const folderRow = { ...sampleCatalogEntry, uri: folderSelection.uri };
      const { result } = renderHook(() =>
        useOneDriveActions({
          ...softDeleteArgs(),
          selected: { ...folderSelection, kind: 'file' },
          catalogByContainer: new Map([[folderSelection.uri, folderRow]]),
        }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockSoftDeleteFolder).toHaveBeenCalledWith(expect.objectContaining({ containerUri: folderSelection.uri }));
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
      expect(mockShowSuccess).toHaveBeenCalled();
    });

    it('moves a container picked from the listing without a catalog row through the file delete, without a row', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), catalogByContainer: new Map() }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockSoftDeleteFile).toHaveBeenCalledWith(expect.objectContaining({ containerUri: fileSelection.uri, catalogRow: undefined }));
      expect(mockShowError).not.toHaveBeenCalled();
    });

    it('soft-deletes a folder selection when storageRootUri, catalogUri, and ownerWebId are all resolved', async () => {
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), selected: folderSelection, onAfterDelete }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockSoftDeleteFolder).toHaveBeenCalledWith({
        containerUri: folderSelection.uri,
        storageRootUri: 'https://pod.example/',
        catalogUri: 'https://pod.example/app/catalog.ttl',
        ownerWebId: 'https://owner.example/#me',
        fetch: expect.any(Function),
      });
      expect(mockDeleteResource).not.toHaveBeenCalled();
      expect(mockShowSuccess).toHaveBeenCalled();
      expect(onAfterDelete).toHaveBeenCalledTimes(1);
    });

    it('hard-deletes a folder selection, using its own URI as the catalog key, when soft-delete prerequisites are missing', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), selected: folderSelection, ownerWebId: undefined }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      // `protect` lets the permanent delete refuse what the Pod or the app needs.
      expect(mockDeleteResource).toHaveBeenCalledWith({
        containerUri: folderSelection.uri,
        metadataUri: folderSelection.uri,
        catalogUri: 'https://pod.example/app/catalog.ttl',
        fetch: expect.any(Function),
        protect: {
          storageRootUri: 'https://pod.example/',
          webId: undefined,
          catalogUri: 'https://pod.example/app/catalog.ttl',
        },
        singleFileOnly: false,
      });
      expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
    });

    it('asks the permanent delete of a file selection to refuse a folder that only looks like a file', async () => {
      const { result } = renderHook(() => useOneDriveActions({ ...softDeleteArgs(), ownerWebId: undefined }));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).toHaveBeenCalledWith(expect.objectContaining({ containerUri: fileSelection.uri, singleFileOnly: true }));
    });

    it('shows the translated explanation, not "Delete failed", when the service refuses a protected folder', async () => {
      mockSoftDeleteFolder.mockResolvedValue({
        ok: false,
        reason: 'This holds your WebID profile, which you need to sign in. It cannot be deleted.',
      });
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), selected: folderSelection, onAfterDelete }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('fileExplorer.deleteProtected.profile');
      expect(mockShowSuccess).not.toHaveBeenCalled();
      expect(onAfterDelete).not.toHaveBeenCalled();
    });

    it('deletes nothing for a selection with a catalog row while the storage root is unknown, and says why', async () => {
      // Without the storage root, no row can be checked against the rule for catalog rows.
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), storageRootUri: undefined }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.deleteRefused');
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
      expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
    });

    it('falls back to deleteResource when storageRootUri is missing and the selection has no catalog row', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), storageRootUri: undefined, catalogByContainer: new Map() }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).toHaveBeenCalled();
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    });

    it('falls back to deleteResource when entry is missing', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), entry: undefined }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).toHaveBeenCalled();
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    });

    it('deletes a plain file, which has no container of its own, for good even when everything a soft delete needs is resolved', async () => {
      const plainFile = { kind: 'file' as const, uri: 'https://pod.example/notes/todo.txt', name: 'todo.txt' };
      const { result } = renderHook(() => useOneDriveActions({ ...softDeleteArgs(), selected: plainFile }));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
      expect(mockConfirm).toHaveBeenCalledWith(expect.stringContaining('cannot be undone'));
      expect(mockDeleteResource).toHaveBeenCalledWith(
        expect.objectContaining({ containerUri: plainFile.uri, metadataUri: undefined, singleFileOnly: true }),
      );
    });

    it('falls back to deleteResource when ownerWebId is missing', async () => {
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), ownerWebId: undefined }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockDeleteResource).toHaveBeenCalled();
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
    });

    it('shows the permanent-delete confirm copy when falling back to hard delete', async () => {
      const { result } = renderHook(() => useOneDriveActions(buildArgs()));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockConfirm).toHaveBeenCalledWith(expect.stringContaining('cannot be undone'));
    });

    it('shows the Recycle-bin confirm copy when soft-deleting', async () => {
      const { result } = renderHook(() => useOneDriveActions(softDeleteArgs()));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockConfirm).toHaveBeenCalledWith(expect.stringContaining('Recycle bin'));
    });

    it('shows an error toast and does not call onAfterDelete when the soft delete fails', async () => {
      mockSoftDeleteFile.mockResolvedValueOnce({ ok: false, reason: '500' });
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), onAfterDelete }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalled();
      expect(onAfterDelete).not.toHaveBeenCalled();
    });

    it('shows the permission-denied reason when the soft delete is denied by WAC', async () => {
      mockSoftDeleteFile.mockResolvedValueOnce({
        ok: false,
        reason: 'Missing permission to delete this file',
      });
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() =>
        useOneDriveActions({ ...softDeleteArgs(), onAfterDelete }),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith(
        expect.stringContaining('Missing permission to delete this file'),
      );
      expect(onAfterDelete).not.toHaveBeenCalled();
    });

    it('ignores a second handleDelete call fired synchronously while the first is still in flight', async () => {
      let resolveSoftDelete: ((value: { ok: true; trashItemContainerUri: string }) => void) | undefined;
      mockSoftDeleteFile.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSoftDelete = resolve;
        }),
      );
      const { result } = renderHook(() => useOneDriveActions(softDeleteArgs()));

      await act(async () => {
        // Simulates a rapid double-click: both invocations happen back-to-back,
        // synchronously, before either has awaited anything.
        const call1 = result.current.handleDelete();
        const call2 = result.current.handleDelete();
        resolveSoftDelete!({ ok: true, trashItemContainerUri: 'https://pod.example/app/trash/doc/' });
        await Promise.all([call1, call2]);
      });

      expect(mockSoftDeleteFile).toHaveBeenCalledTimes(1);
      expect(mockConfirm).toHaveBeenCalledTimes(1);
    });

    it('allows a new delete once the previous one has settled', async () => {
      const { result } = renderHook(() => useOneDriveActions(softDeleteArgs()));
      await act(async () => {
        await result.current.handleDelete();
      });
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockSoftDeleteFile).toHaveBeenCalledTimes(2);
    });
  });

  describe('a selection whose catalog row stands for nothing of the owner', () => {
    const owner = 'https://pod.example/profile/card#me';
    const plainFile = { kind: 'file' as const, uri: 'https://pod.example/private/diary.txt', name: 'diary.txt' };
    // A row that another app wrote for a file straight in a folder.
    const foreignRow: CatalogEntry = { ...sampleCatalogEntry, uri: plainFile.uri, accessURL: plainFile.uri };
    const foreignArgs = (overrides: Partial<Parameters<typeof useOneDriveActions>[0]> = {}) =>
      buildArgs({
        selected: plainFile,
        catalogByContainer: new Map([[plainFile.uri, foreignRow]]),
        ownerWebId: owner,
        entry: { ...sampleSharedEntry, metadataUri: `${plainFile.uri}index.ttl`, binaryUri: plainFile.uri },
        ...overrides,
      });

    beforeEach(() => {
      mockRemoveCatalogRow.mockResolvedValue(undefined);
    });

    it('offers to remove only the row from the catalog, and leaves what it points to', async () => {
      const onAfterDelete = vi.fn();
      const solidFetch = vi.fn() as unknown as typeof fetch;
      const { result } = renderHook(() => useOneDriveActions(foreignArgs({ onAfterDelete, solidFetch })));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockConfirm).toHaveBeenCalledWith('catalogRowTarget.removeRowConfirm');
      // Only the row goes: no tombstone, no deletion-log entry.
      expect(mockRemoveCatalogRow).toHaveBeenCalledWith('https://pod.example/app/catalog.ttl', plainFile.uri, solidFetch);
      expect(mockRemoveFromCatalog).not.toHaveBeenCalled();
      expect(mockNotifyCatalogChanged).toHaveBeenCalledWith('https://pod.example/app/catalog.ttl');
      expect(mockDeleteResource).not.toHaveBeenCalled();
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
      expect(mockSoftDeleteFolder).not.toHaveBeenCalled();
      expect(mockShowSuccess).toHaveBeenCalledWith('catalogRowTarget.removeRowSuccess');
      expect(onAfterDelete).toHaveBeenCalledTimes(1);
    });

    it('says why the catalog refused the removal of the row, instead of the error of the write', async () => {
      const refusal = Object.assign(new Error('Part of https://pod.example/app/catalog.ttl does not parse'), { name: 'CatalogReadError', failure: 'damaged' });
      mockRemoveCatalogRow.mockRejectedValueOnce(refusal);
      const onAfterDelete = vi.fn();
      const { result } = renderHook(() => useOneDriveActions(foreignArgs({ onAfterDelete })));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('Delete failed: fileExplorer.catalogWriteRefused.damaged');
      expect(mockShowSuccess).not.toHaveBeenCalled();
      expect(onAfterDelete).not.toHaveBeenCalled();
    });

    it('reports any other failure of the removal with its message', async () => {
      mockRemoveCatalogRow.mockRejectedValueOnce(new Error('Network down'));
      const { result } = renderHook(() => useOneDriveActions(foreignArgs()));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('Delete failed: Network down');
      expect(mockShowSuccess).not.toHaveBeenCalled();
    });

    it('keeps the row when the owner cancels', async () => {
      mockConfirm.mockResolvedValueOnce(false);
      const { result } = renderHook(() => useOneDriveActions(foreignArgs()));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockRemoveCatalogRow).not.toHaveBeenCalled();
    });

    it.each([
      ['a row whose address carries a fragment', 'https://pod.example/app/catalog.ttl#x'],
      ['the storage root\'s row', 'https://pod.example/'],
    ])('removes nothing for %s, which can share its address with other statements, and says why', async (_label, rowUri) => {
      const { result } = renderHook(() =>
        useOneDriveActions(foreignArgs({ catalogByContainer: new Map([[plainFile.uri, { ...foreignRow, uri: rowUri }]]) })),
      );
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.deleteRefused');
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockRemoveCatalogRow).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it.each([
      ['in the inbox', 'https://pod.example/inbox/note/', 'https://pod.example/inbox/note/index.ttl'],
      ['in the settings', 'https://pod.example/settings/prefs/', 'https://pod.example/settings/prefs/index.ttl'],
      ['under the storage root reached over http', 'http://pod.example/app/doc/', 'http://pod.example/app/doc/index.ttl'],
    ])('refuses, but offers no removal of, a row of the owner\'s file %s, which would hide that file', async (_label, containerUri, rowUri) => {
      const { result } = renderHook(() =>
        useOneDriveActions(foreignArgs({
          selected: { kind: 'file', uri: containerUri, name: 'note' },
          catalogByContainer: new Map([[containerUri, { ...sampleCatalogEntry, uri: rowUri, accessURL: `${containerUri}note.txt` }]]),
        })),
      );
      expect(result.current.removesRowOnly).toBe(false);
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.deleteRefused');
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockRemoveCatalogRow).not.toHaveBeenCalled();
      expect(mockSoftDeleteFile).not.toHaveBeenCalled();
      expect(mockDeleteResource).not.toHaveBeenCalled();
    });

    it('offers no removal while the catalog is unknown', async () => {
      const { result } = renderHook(() => useOneDriveActions(foreignArgs({ catalogUri: null })));
      await act(async () => {
        await result.current.handleDelete();
      });
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.deleteRefused');
      expect(mockRemoveCatalogRow).not.toHaveBeenCalled();
    });

    it('downloads nothing the row names, and says why', async () => {
      const { result } = renderHook(() => useOneDriveActions(foreignArgs()));
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).not.toHaveBeenCalled();
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.downloadRefused');
    });

    it('downloads nothing for a file row that names no binary, and says that the row names none', async () => {
      const unnamed = { ...sampleCatalogEntry, accessURL: '' };
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ catalogByContainer: new Map([[fileSelection.uri, unnamed]]), entry: sampleSharedEntry })),
      );
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).not.toHaveBeenCalled();
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.downloadRefused');
      expect(mockTranslate).toHaveBeenCalledWith('catalogRowTarget.binaryUnknown');
      expect(mockTranslate).not.toHaveBeenCalledWith('catalogRowTarget.notInLayout');
    });

    it('downloads nothing for a file row that names a binary outside its own container', async () => {
      const elsewhere = { ...sampleCatalogEntry, accessURL: 'https://pod.example/profile/card' };
      const { result } = renderHook(() =>
        useOneDriveActions(buildArgs({ catalogByContainer: new Map([[fileSelection.uri, elsewhere]]), entry: sampleSharedEntry })),
      );
      await act(async () => {
        await result.current.handleDownload();
      });
      expect(mockDownloadResource).not.toHaveBeenCalled();
      expect(mockShowError).toHaveBeenCalledWith('catalogRowTarget.downloadRefused');
    });
  });
});
