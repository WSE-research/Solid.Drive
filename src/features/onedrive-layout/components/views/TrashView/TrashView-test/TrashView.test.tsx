import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TrashEntry } from '@/features/file-explorer/hooks/useTrashEntries';
import { CATALOG_ENTRY_NOT_REMOVED } from '@/features/file-explorer/services/deleteResource';
import { formatBytes } from '@/shared/utils/formatBytes';

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, fallbackOrOpts?: unknown) => {
      if (typeof fallbackOrOpts === 'string') return fallbackOrOpts;
      const opts = fallbackOrOpts as ({ defaultValue?: string } & Record<string, unknown>) | undefined;
      const template = opts?.defaultValue ?? key;
      return template.replace(/\{\{(\w+)\}\}/g, (placeholder, name: string) => (typeof opts?.[name] === 'string' ? (opts[name] as string) : placeholder));
    },
  ],
}));

vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => ({ storageRootUri: 'https://pod.example/' }),
}));

const mockRestore = vi.fn();
const mockPurge = vi.fn();
let mockTrashState: {
  entries: TrashEntry[];
  loading: boolean;
  error: Error | null;
  catalogProblem?: 'unreadable' | 'damaged' | 'not-a-catalog' | null;
  trashCatalogUri?: string;
} = {
  entries: [],
  loading: false,
  error: null,
};
const mockUseTrashEntries = vi.fn();
vi.mock('@/features/file-explorer/hooks/useTrashEntries', () => ({
  useTrashEntries: (...args: unknown[]) => {
    mockUseTrashEntries(...args);
    return { ...mockTrashState, restore: mockRestore, purge: mockPurge };
  },
}));

const mockShowSuccess = vi.fn();
const mockShowError = vi.fn();
const mockConfirm = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showSuccess: mockShowSuccess, showError: mockShowError, confirm: mockConfirm }),
}));

import { TrashView } from '../TrashView-file/TrashView';

const item: TrashEntry = {
  kind: 'file',
  entry: {
    metadataUri: 'https://pod.example/trash/photo-abc/index.ttl',
    binaryUri: 'https://pod.example/trash/photo-abc/photo.jpg',
    classUri: 'http://schema.org/ImageObject',
    mediaType: 'image/jpeg',
    byteSize: 2048,
    title: 'photo.jpg',
    description: '',
    modified: '2026-01-01T00:00:00.000Z',
  },
  containerUri: 'https://pod.example/trash/photo-abc/',
  tombstone: {
    kind: 'file',
    originalContainerUri: 'https://pod.example/my-solid-app/photo-2024/',
    originalParentUri: 'https://pod.example/my-solid-app/',
    originalCatalogUri: 'https://pod.example/catalog.ttl',
    originalInstanceUri: 'https://pod.example/my-solid-app/photo-2024/index.ttl',
    originalBinaryName: 'photo.jpg',
    originalClassUri: 'http://schema.org/ImageObject',
    hasAclSnapshot: true,
    deletedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-12-31T00:00:00.000Z',
  },
  contents: null,
};

describe('TrashView', () => {
  beforeEach(() => {
    mockTrashState = { entries: [item], loading: false, error: null };
    mockRestore.mockReset().mockResolvedValue({ ok: true, restoredContainerUri: 'x', aclRestored: true });
    mockPurge.mockReset().mockResolvedValue({ ok: true });
    mockShowSuccess.mockClear();
    mockShowError.mockClear();
    mockConfirm.mockReset().mockResolvedValue(true);
    mockUseTrashEntries.mockClear();
  });

  it('restores into the signed-in user\'s catalog that it is given, not into one a tombstone names', () => {
    render(<TrashView catalogUri="https://pod.example/settings/drive-catalog.ttl" />);
    expect(mockUseTrashEntries).toHaveBeenLastCalledWith('https://pod.example/', 'https://pod.example/settings/drive-catalog.ttl');
  });

  it('shows the loading state', () => {
    mockTrashState = { entries: [], loading: true, error: null };
    render(<TrashView />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it('says what is wrong with the Recycle bin\'s catalog above the entries that could be read', () => {
    mockTrashState = { entries: [item], loading: false, error: null, catalogProblem: 'damaged', trashCatalogUri: 'https://pod.example/trash/catalog.ttl' };
    render(<TrashView />);

    const notice = screen.getByRole('alert');
    expect(notice).toHaveAttribute('data-problem', 'damaged');
    expect(notice).toHaveTextContent('fileExplorer.trashCatalogProblem.damaged');
    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
  });

  it('shows no notice when the Recycle bin\'s catalog was read completely', () => {
    mockTrashState = { entries: [item], loading: false, error: null, catalogProblem: null, trashCatalogUri: 'https://pod.example/trash/catalog.ttl' };
    render(<TrashView />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the error state', () => {
    mockTrashState = { entries: [], loading: false, error: new Error('boom') };
    render(<TrashView />);
    expect(screen.getByText(/could not load the recycle bin/i)).toBeInTheDocument();
  });

  it('shows both a warning and the recovered entries when the catalog only partly failed to load', () => {
    mockTrashState = { entries: [item], loading: false, error: new Error('boom') };
    render(<TrashView />);
    expect(screen.getByText(/couldn't be loaded/i)).toBeInTheDocument();
    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
    expect(screen.queryByText(/could not load the recycle bin/i)).not.toBeInTheDocument();
  });

  it('renders the table with entries', () => {
    render(<TrashView />);
    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
  });

  it('purges only after the confirm prompt is accepted', async () => {
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /delete permanently: photo\.jpg/i }));
    expect(mockConfirm).toHaveBeenCalled();
    expect(mockPurge).toHaveBeenCalledWith(item);
    expect(mockShowSuccess).toHaveBeenCalled();
  });

  it('does not purge when the confirm prompt is declined', async () => {
    mockConfirm.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /delete permanently: photo\.jpg/i }));
    expect(mockPurge).not.toHaveBeenCalled();
  });

  const occupiedResult = {
    ok: false as const,
    reason: 'occupied' as const,
    conflict: { current: { modified: '2026-02-01T00:00:00.000Z', byteSize: 2048 }, trashed: { modified: '2026-01-01T00:00:00.000Z', byteSize: 1024 } },
  };

  it('opens the restore-conflict dialog instead of restoring when the original location is occupied', async () => {
    mockRestore.mockResolvedValue(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/"photo\.jpg" already exists/i)).toBeInTheDocument();
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('restores with the chosen resolution and closes the dialog when a conflict is resolved', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    mockRestore.mockResolvedValueOnce({ ok: true, restoredContainerUri: 'x', aclRestored: true });
    await user.click(screen.getByRole('button', { name: 'Keep both' }));

    expect(mockRestore).toHaveBeenLastCalledWith(item, 'keepBoth');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockShowSuccess).toHaveBeenCalledWith(expect.stringMatching(/photo\.jpg.*restored/i));
  });

  it('leaves the trashed item alone and closes the dialog when the conflict is cancelled', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    await user.click(screen.getByRole('button', { name: /cancel/i }));

    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('warns that the displaced file is now in the Recycle Bin when a "replace" restore fails partway through', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    mockRestore.mockResolvedValueOnce({ ok: false, reason: 'failed', detail: 'catalog offline', occupantMovedToTrash: true });
    await user.click(screen.getByRole('button', { name: 'Replace current version' }));

    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/recycle bin/i));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks again, with what is there now, when another client takes the place while a resolution is restored', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    const takenAgain = { ...occupiedResult, conflict: { ...occupiedResult.conflict, current: { modified: '2026-03-01T00:00:00.000Z', byteSize: 4096 } } };
    mockRestore.mockResolvedValueOnce(takenAgain);
    await user.click(screen.getByRole('button', { name: 'Keep both' }));

    expect(screen.getByRole('dialog')).toHaveTextContent(formatBytes('4096'));
    expect(mockShowError).not.toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();

    mockRestore.mockResolvedValueOnce({ ok: true, restoredContainerUri: 'x', aclRestored: true });
    await user.click(screen.getByRole('button', { name: 'Keep both' }));

    expect(mockRestore).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks again, and says that the file that was in the way is in the Recycle Bin, when another client takes the place after "replace" moved it', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    mockRestore.mockResolvedValueOnce({ ...occupiedResult, occupantMovedToTrash: true });
    await user.click(screen.getByRole('button', { name: 'Replace current version' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/recycle bin/i));
  });

  it('says that only part of the item in the way was moved to the Recycle Bin when "replace" stops half-way', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    mockRestore.mockResolvedValueOnce({
      ok: false, reason: 'failed', detail: 'Could not move the folder in the way to the Recycle Bin: changed', occupantPartlyMovedToTrash: true,
    });
    await user.click(screen.getByRole('button', { name: 'Replace current version' }));

    expect(mockShowError).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/could only partly be moved to the Recycle Bin.*not moved is still in place/i));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says that the restore failed, and that restored items were left at the original location, when the rollback could not remove them', async () => {
    mockRestore.mockResolvedValueOnce({ ok: false, reason: 'failed', detail: 'catalog offline', restoredCopiesLeft: true });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    expect(mockShowError).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/^Restore failed.*left at the original location.*Recycle Bin still holds the complete copy/i));
  });

  it('asks about the place again, and says that restored items were left there, when another client took it half-way through', async () => {
    mockRestore.mockResolvedValueOnce({ ...occupiedResult, restoredCopiesLeft: true });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/left at the original location/i));

    mockRestore.mockResolvedValueOnce({ ...occupiedResult, occupantMovedToTrash: true, restoredCopiesLeft: true });
    await user.click(screen.getByRole('button', { name: 'Keep both' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockShowError).toHaveBeenCalledTimes(3);
    expect(mockShowError).toHaveBeenLastCalledWith(expect.stringMatching(/left at the original location/i));
  });

  it('asks again, and allows a different choice, the next time the same item hits a conflict', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);

    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    mockRestore.mockResolvedValueOnce(occupiedResult);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    mockRestore.mockResolvedValueOnce({ ok: true, restoredContainerUri: 'x', aclRestored: true });
    await user.click(screen.getByRole('button', { name: 'Replace current version' }));

    expect(mockRestore).toHaveBeenNthCalledWith(1, item);
    expect(mockRestore).toHaveBeenNthCalledWith(2, item);
    expect(mockRestore).toHaveBeenNthCalledWith(3, item, 'replace');
  });

  it('closes the dialog and shows a failure toast instead of hanging open when resolving a conflict throws', async () => {
    mockRestore.mockResolvedValueOnce(occupiedResult);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    mockRestore.mockRejectedValueOnce(new Error('unexpected'));
    await user.click(screen.getByRole('button', { name: 'Keep both' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/restore failed/i));
  });

  it('shows a generic failure toast when restore fails for another reason', async () => {
    mockRestore.mockResolvedValue({ ok: false, reason: 'failed', detail: 'network down' });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/restore failed/i));
  });

  it.each([
    ['a place the Pod keeps for its own use', 'protected'],
    ['outside the Pod', 'outsideStorage'],
    ['inside the Recycle Bin', 'insideTrash'],
  ])('says why when the restore is refused because the original place is %s', async (_label, targetProblem) => {
    mockRestore.mockResolvedValue({ ok: false, reason: 'failed', detail: 'English detail from the service', targetProblem });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    expect(mockShowError).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith(`oneDriveLayout.trashView.toast.restoreRefused.${targetProblem}`);
  });

  it('says the item came back next to its old place when that place belongs to the Pod', async () => {
    mockRestore.mockResolvedValue({ ok: true, restoredContainerUri: 'x', aclRestored: true, restoredBesideReservedPlace: true });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    expect(mockShowSuccess).toHaveBeenCalledTimes(1);
    expect(mockShowSuccess).toHaveBeenCalledWith(expect.stringMatching(/photo\.jpg.*next to its old place/i));
  });

  it('shows a failure toast and frees the row again when a restore throws', async () => {
    mockRestore.mockRejectedValueOnce(new Error('unexpected'));
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));

    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/restore failed/i));
    expect(screen.getByRole('button', { name: /restore: photo\.jpg/i })).toBeEnabled();
  });

  it('shows a success toast plus a warning that only the user has access now when restore succeeds without restoring sharing permissions', async () => {
    mockRestore.mockResolvedValue({ ok: true, restoredContainerUri: 'x', aclRestored: false });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));
    expect(mockShowSuccess).toHaveBeenCalledWith(expect.stringMatching(/photo\.jpg.*restored/i));
    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/sharing settings could not be restored, so only you have access/i));
  });

  describe('restoring a folder whose items did not all get their sharing settings back', () => {
    const folderItem: TrashEntry = {
      ...item,
      kind: 'folder',
      entry: { ...item.entry, title: 'Project', byteSize: 0 },
      containerUri: 'https://pod.example/trash/project-abc/',
      tombstone: { ...item.tombstone!, kind: 'folder', originalContainerUri: 'https://pod.example/project/' },
    };

    it('names those items, once each, in the warning', async () => {
      mockTrashState = { entries: [folderItem], loading: false, error: null };
      mockRestore.mockResolvedValue({
        ok: true,
        restoredContainerUri: 'https://pod.example/project/',
        aclRestored: false,
        accessRulesNotRestored: [
          'https://pod.example/project/salary%20Q3.pdf/',
          'https://pod.example/project/salary%20Q3.pdf/salary%20Q3.pdf',
          'https://pod.example/project/private/',
        ],
      });
      const user = userEvent.setup();
      render(<TrashView />);
      await user.click(screen.getByRole('button', { name: /restore: project/i }));

      expect(mockShowSuccess).toHaveBeenCalledWith('"Project" restored');
      expect(mockShowError).toHaveBeenCalledTimes(1);
      expect(mockShowError).toHaveBeenCalledWith(
        'Restored, but the sharing settings of these items could not be restored, so only you have access to them now: salary Q3.pdf, private. Share them again if others need them.',
      );
    });

    it('names the first three items and shows that there are more', async () => {
      mockTrashState = { entries: [folderItem], loading: false, error: null };
      mockRestore.mockResolvedValue({
        ok: true,
        restoredContainerUri: 'https://pod.example/project/',
        aclRestored: false,
        accessRulesNotRestored: ['a/', 'b/', 'c/index.ttl', 'd/'].map((path) => `https://pod.example/project/${path}`),
      });
      const user = userEvent.setup();
      render(<TrashView />);
      await user.click(screen.getByRole('button', { name: /restore: project/i }));

      expect(mockShowError).toHaveBeenCalledWith(expect.stringContaining(': a, b, c, …. Share them again'));
    });

    it('warns that some files came back without their titles and descriptions when part of the saved rows could not be read', async () => {
      mockTrashState = { entries: [folderItem], loading: false, error: null };
      mockRestore.mockResolvedValue({
        ok: true,
        restoredContainerUri: 'https://pod.example/project/',
        aclRestored: true,
        catalogSnapshotDamaged: true,
      });
      const user = userEvent.setup();
      render(<TrashView />);
      await user.click(screen.getByRole('button', { name: /restore: project/i }));

      expect(mockShowSuccess).toHaveBeenCalledWith('"Project" restored');
      expect(mockShowError).toHaveBeenCalledTimes(1);
      expect(mockShowError).toHaveBeenCalledWith(expect.stringContaining('some files are back without their titles and descriptions'));
    });

    it('says that the saved rows are not a catalog, not that they are damaged, when the snapshot is not a catalog', async () => {
      mockTrashState = { entries: [folderItem], loading: false, error: null };
      mockRestore.mockResolvedValue({
        ok: true,
        restoredContainerUri: 'https://pod.example/project/',
        aclRestored: true,
        catalogSnapshotNotACatalog: true,
      });
      const user = userEvent.setup();
      render(<TrashView />);
      await user.click(screen.getByRole('button', { name: /restore: project/i }));

      expect(mockShowError).toHaveBeenCalledTimes(1);
      expect(mockShowError).toHaveBeenCalledWith(expect.stringContaining('are not a catalog that Solid.Drive can read'));
    });

    it('gives both warnings when sharing settings and saved rows are missing', async () => {
      mockTrashState = { entries: [folderItem], loading: false, error: null };
      mockRestore.mockResolvedValue({
        ok: true,
        restoredContainerUri: 'https://pod.example/project/',
        aclRestored: false,
        accessRulesNotRestored: ['https://pod.example/project/private/'],
        catalogSnapshotDamaged: true,
      });
      const user = userEvent.setup();
      render(<TrashView />);
      await user.click(screen.getByRole('button', { name: /restore: project/i }));

      expect(mockShowError).toHaveBeenCalledTimes(2);
    });

    it('warns even when the folder itself had no rule of its own to restore', async () => {
      mockTrashState = { entries: [{ ...folderItem, tombstone: { ...folderItem.tombstone!, hasAclSnapshot: false } }], loading: false, error: null };
      mockRestore.mockResolvedValue({
        ok: true,
        restoredContainerUri: 'https://pod.example/project/',
        aclRestored: false,
        accessRulesNotRestored: ['https://pod.example/project/private/'],
      });
      const user = userEvent.setup();
      render(<TrashView />);
      await user.click(screen.getByRole('button', { name: /restore: project/i }));

      expect(mockShowError).toHaveBeenCalledWith(expect.stringContaining('only you have access to them now: private.'));
    });
  });

  it('shows only the success toast when restore fully succeeds, sharing permissions included', async () => {
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /restore: photo\.jpg/i }));
    expect(mockShowSuccess).toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('shows a purge-failure toast including the reason', async () => {
    mockPurge.mockResolvedValue({ ok: false, reason: '403 Forbidden' });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /delete permanently: photo\.jpg/i }));
    expect(mockShowError).toHaveBeenCalledWith(expect.stringContaining('403 Forbidden'));
  });

  it('explains, without the generic failure prefix, that a row which is not a Recycle bin item was left alone', async () => {
    mockPurge.mockResolvedValue({ ok: false, reason: 'This is not an entry of the Recycle Bin, so it was left alone.' });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /delete permanently: photo\.jpg/i }));
    expect(mockShowError).toHaveBeenCalledWith('This is not an item of the Recycle bin, so it was left alone.');
  });

  it('says in the user\'s language that an item is still listed when its row could not be removed', async () => {
    mockPurge.mockResolvedValue({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /delete permanently: photo\.jpg/i }));
    expect(mockShowError).toHaveBeenCalledWith('fileExplorer.deleteCatalogEntryLeft');
    expect(mockShowSuccess).not.toHaveBeenCalled();
  });

  it('does not render the Empty recycle bin button when the trash is empty', () => {
    mockTrashState = { entries: [], loading: false, error: null };
    render(<TrashView />);
    expect(screen.queryByRole('button', { name: /empty recycle bin/i })).not.toBeInTheDocument();
  });

  it('purges every entry after the Empty recycle bin confirm is accepted', async () => {
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /empty recycle bin/i }));
    expect(mockConfirm).toHaveBeenCalled();
    expect(mockPurge).toHaveBeenCalledWith(item);
    expect(mockShowSuccess).toHaveBeenCalled();
  });

  it('does not purge anything when the Empty recycle bin confirm is declined', async () => {
    mockConfirm.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /empty recycle bin/i }));
    expect(mockPurge).not.toHaveBeenCalled();
  });

  it('shows a partial-failure toast when some purges fail while emptying the trash', async () => {
    mockPurge.mockResolvedValue({ ok: false, reason: '403 Forbidden' });
    const user = userEvent.setup();
    render(<TrashView />);
    await user.click(screen.getByRole('button', { name: /empty recycle bin/i }));
    expect(mockShowError).toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();
  });
});
