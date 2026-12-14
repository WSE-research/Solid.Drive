/**
 * My Files lists a plain file that another Solid app put straight into a
 * folder, without a container of its own, an `index.ttl`, or a catalog
 * row. Deleting it from My Files deletes it for good, after the
 * confirmation for a permanent delete, with the real delete services
 * against an in-memory pod.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { INDEX_FILE } from '@/config';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import type { SharedEntry } from '@/types';

const mockShowError = vi.fn();
const mockShowSuccess = vi.fn();
const mockConfirm = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ confirm: mockConfirm, showError: mockShowError, showSuccess: mockShowSuccess }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, fallbackOrOpts?: unknown) =>
      typeof fallbackOrOpts === 'string'
        ? fallbackOrOpts
        : (fallbackOrOpts as { defaultValue?: string } | undefined)?.defaultValue ?? key,
  ],
}));
vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

import { useOneDriveActions } from '../useOneDriveActions-file/useOneDriveActions';

const root = 'https://pod.example/';
const leaf = `${root}notes/todo.txt`;
const selected = { kind: 'file' as const, uri: leaf, name: 'todo.txt' };
// What OneDriveLayout builds for a selection without a catalog row.
const entry: SharedEntry = {
  metadataUri: `${leaf}${INDEX_FILE}`, binaryUri: leaf, classUri: '', mediaType: '', byteSize: 0,
  title: 'todo.txt', description: '', modified: '', parentUri: '',
};

function deleteFromMyFiles(pod: FakePod, onAfterDelete = vi.fn()) {
  const { result } = renderHook(() =>
    useOneDriveActions({
      selected, catalogByContainer: new Map(), catalogUri: `${root}catalog.ttl`, solidFetch: pod.fetch as typeof fetch,
      onAfterDelete, storageRootUri: root, entry, ownerWebId: `${root}profile/card#me`,
    }),
  );
  return act(async () => {
    await result.current.handleDelete();
  });
}

describe('useOneDriveActions on a plain file without a catalog row', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
  });

  it('deletes "todo.txt" from its folder after the confirmation for a permanent delete', async () => {
    const pod = new FakePod(root);
    pod.write(leaf, 'buy milk');
    pod.write(`${root}notes/other.txt`, 'keep me');
    const onAfterDelete = vi.fn();

    await deleteFromMyFiles(pod, onAfterDelete);

    // The texts as the mocked translation returns them, before the name is filled in.
    expect(mockConfirm).toHaveBeenCalledWith('Delete "{{name}}"? This cannot be undone.');
    expect({ stillThere: pod.has(leaf), error: mockShowError.mock.calls[0]?.[0] }).toEqual({ stillThere: false, error: undefined });
    expect(mockShowSuccess).toHaveBeenCalledWith('"{{name}}" deleted');
    expect(onAfterDelete).toHaveBeenCalledTimes(1);
    // Only the file itself (and an access rule of its own) is deleted; nothing goes to the Recycle Bin.
    expect(pod.writes()).toEqual([`DELETE ${leaf}`, `DELETE ${leaf}.acl`]);
    expect(pod.body(`${root}notes/other.txt`)).toBe('keep me');
  });

  it('deletes nothing when the user cancels', async () => {
    const pod = new FakePod(root);
    pod.write(leaf, 'buy milk');
    mockConfirm.mockResolvedValue(false);

    await deleteFromMyFiles(pod);

    expect(pod.has(leaf)).toBe(true);
    expect(pod.writes()).toEqual([]);
  });
});
