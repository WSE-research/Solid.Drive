import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useGuardedSoftDelete } from '../useGuardedSoftDelete-file/useGuardedSoftDelete';
import { DELETE_PROTECTION_REASONS } from '@/features/file-explorer/services/deleteProtection';
import { HOLDS_MORE_THAN_ONE_FILE, RECYCLE_BIN_UNAVAILABLE, TRASH_NOT_RECYCLE_BIN } from '@/features/file-explorer/services/resourceBoundaries';
import { CATALOG_NOT_READ_REASONS } from '@/features/file-explorer/services/catalogReadFailure';
import { CATALOG_ENTRY_NOT_REMOVED } from '@/features/file-explorer/services/deleteResource';
import { FILE_CHANGED_DURING_DELETE } from '@/features/file-explorer/services/softDeleteFile';
import { FOLDER_CHANGED_DURING_DELETE, FOLDER_CHANGED_WHILE_MOVED } from '@/features/file-explorer/services/softDeleteFolder';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => `translated:${key}`],
}));

const mockConfirm = vi.fn();
const mockShowSuccess = vi.fn();
const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ confirm: mockConfirm, showSuccess: mockShowSuccess, showError: mockShowError }),
}));

const resourceUri = 'https://pod.example/my-solid-app/photo-2024/';
const otherResourceUri = 'https://pod.example/my-solid-app/sunset-2024/';

describe('useGuardedSoftDelete', () => {
  beforeEach(() => {
    mockConfirm.mockReset().mockResolvedValue(true);
    mockShowSuccess.mockClear();
    mockShowError.mockClear();
  });

  it('does nothing when the confirm prompt is declined', async () => {
    mockConfirm.mockResolvedValue(false);
    const run = vi.fn();
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      run,
    });

    expect(run).not.toHaveBeenCalled();
    expect(mockShowSuccess).not.toHaveBeenCalled();
  });

  it('shows the success message and calls onSuccess when the delete succeeds', async () => {
    const onSuccess = vi.fn();
    const run = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      successMessage: 'Deleted',
      onSuccess,
      run,
    });

    expect(mockShowSuccess).toHaveBeenCalledWith('Deleted');
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('skips the success toast when no successMessage is given, but still calls onSuccess', async () => {
    const onSuccess = vi.fn();
    const run = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      onSuccess,
      run,
    });

    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledOnce();
  });

  it('shows the failure reason and skips onSuccess when the delete reports { ok: false }', async () => {
    const onSuccess = vi.fn();
    const run = vi.fn().mockResolvedValue({ ok: false, reason: '403 Forbidden' });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      onSuccess,
      run,
    });

    expect(mockShowError).toHaveBeenCalledWith('Delete failed: 403 Forbidden');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each(Object.entries(DELETE_PROTECTION_REASONS))(
    'explains in the user\'s language why a protected resource (%s) was not deleted, instead of "Delete failed"',
    async (kind, reason) => {
      const onSuccess = vi.fn();
      const run = vi.fn().mockResolvedValue({ ok: false, reason });
      const { result } = renderHook(() => useGuardedSoftDelete());

      await result.current.runGuardedDelete({
        resourceUri,
        confirmMessage: 'Delete it?',
        failedMessage: 'Delete failed',
        successMessage: 'Deleted',
        onSuccess,
        run,
      });

      expect(mockShowError).toHaveBeenCalledTimes(1);
      expect(mockShowError).toHaveBeenCalledWith(`translated:fileExplorer.deleteProtected.${kind}`);
      expect(mockShowSuccess).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();
    },
  );

  it('explains in the user\'s language that a folder which only looks like a file was not deleted for good', async () => {
    const run = vi.fn().mockResolvedValue({ ok: false, reason: HOLDS_MORE_THAN_ONE_FILE });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', run });

    expect(mockShowError).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith('translated:fileExplorer.deleteHoldsMoreThanOneFile');
  });

  it.each([
    ['trash/ is not the Recycle Bin', TRASH_NOT_RECYCLE_BIN, 'fileExplorer.deleteTrashNotRecycleBin'],
    ['the Recycle Bin cannot be read or created', RECYCLE_BIN_UNAVAILABLE, 'fileExplorer.deleteRecycleBinUnavailable'],
  ])('shows a message in the user\'s language when %s and nothing is moved', async (_label, reason, key) => {
    const onSuccess = vi.fn();
    const run = vi.fn().mockResolvedValue({ ok: false, reason });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', run, onSuccess });

    expect(mockShowError).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith(`translated:${key}`);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each(Object.entries(CATALOG_NOT_READ_REASONS))(
    'explains in the user\'s language that a folder was not moved because the catalog is %s',
    async (failure, reason) => {
      const onSuccess = vi.fn();
      const run = vi.fn().mockResolvedValue({ ok: false, reason });
      const { result } = renderHook(() => useGuardedSoftDelete());

      await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', onSuccess, run });

      expect(mockShowError).toHaveBeenCalledTimes(1);
      expect(mockShowError).toHaveBeenCalledWith(`translated:fileExplorer.deleteCatalogNotRead.${failure}`);
      expect(onSuccess).not.toHaveBeenCalled();
    },
  );

  it('does not report success, but says in the user\'s language that the item is still listed, when its catalog row was not removed', async () => {
    const onSuccess = vi.fn();
    const run = vi.fn().mockResolvedValue({ ok: false, reason: CATALOG_ENTRY_NOT_REMOVED });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', successMessage: 'Deleted', onSuccess, run });

    expect(mockShowError).toHaveBeenCalledTimes(1);
    expect(mockShowError).toHaveBeenCalledWith('translated:fileExplorer.deleteCatalogEntryLeft');
    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each([
    ['file', FILE_CHANGED_DURING_DELETE],
    ['folder', FOLDER_CHANGED_DURING_DELETE],
    ['folderWhileMoved', FOLDER_CHANGED_WHILE_MOVED],
  ])(
    'says in the user\'s language what was kept when another client changed the item during the move (%s)',
    async (key, reason) => {
      const onSuccess = vi.fn();
      const run = vi.fn().mockResolvedValue({ ok: false, reason });
      const { result } = renderHook(() => useGuardedSoftDelete());

      await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', onSuccess, run });

      expect(mockShowError).toHaveBeenCalledTimes(1);
      expect(mockShowError).toHaveBeenCalledWith(`translated:fileExplorer.deleteChangedByOthers.${key}`);
      expect(onSuccess).not.toHaveBeenCalled();
    },
  );

  it('reports a thrown Error the same way as an { ok: false } result', async () => {
    const run = vi.fn().mockRejectedValue(new Error('network down'));
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      run,
    });

    expect(mockShowError).toHaveBeenCalledWith('Delete failed: network down');
  });

  it('falls back to "Unknown error" when a non-Error value is thrown', async () => {
    const run = vi.fn().mockRejectedValue('plain string failure');
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      run,
    });

    expect(mockShowError).toHaveBeenCalledWith('Delete failed: Unknown error');
  });

  it('ignores a second call for the same resource fired while the first is still in flight', async () => {
    let resolveRun: ((value: { ok: true }) => void) | undefined;
    const run = vi.fn().mockReturnValue(
      new Promise((resolve) => {
        resolveRun = resolve;
      }),
    );
    const { result } = renderHook(() => useGuardedSoftDelete());

    const call1 = result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', run });
    const call2 = result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', run });
    resolveRun!({ ok: true });
    await Promise.all([call1, call2]);

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not block a delete of a different resource while the first is still in flight', async () => {
    let resolveFirstRun: ((value: { ok: true }) => void) | undefined;
    const run = vi.fn().mockImplementation((uri: string) =>
      uri === resourceUri
        ? new Promise((resolve) => {
            resolveFirstRun = resolve;
          })
        : Promise.resolve({ ok: true }),
    );
    const { result } = renderHook(() => useGuardedSoftDelete());

    const call1 = result.current.runGuardedDelete({
      resourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      run: () => run(resourceUri),
    });
    const call2 = result.current.runGuardedDelete({
      resourceUri: otherResourceUri,
      confirmMessage: 'Delete it?',
      failedMessage: 'Delete failed',
      run: () => run(otherResourceUri),
    });
    await call2;
    resolveFirstRun!({ ok: true });
    await call1;

    expect(run).toHaveBeenCalledWith(resourceUri);
    expect(run).toHaveBeenCalledWith(otherResourceUri);
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('allows a new delete once the previous one has settled', async () => {
    const run = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useGuardedSoftDelete());

    await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', run });
    await result.current.runGuardedDelete({ resourceUri, confirmMessage: 'Delete it?', failedMessage: 'Delete failed', run });

    expect(run).toHaveBeenCalledTimes(2);
  });
});
