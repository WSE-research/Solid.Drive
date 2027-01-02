/**
 * A row of the upload tray that the catalog refused says why, in the words
 * the user reads.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { CatalogReadError } from '@/infrastructure/solid/catalog';
import { englishTranslate } from '@/features/file-explorer/services/catalogReadFailure/catalogReadFailure-test/englishTranslate';

const mockUpload = vi.fn();
vi.mock('@/features/file-explorer/hooks/useFileUpload', () => ({
  useFileUpload: () => ({ upload: mockUpload, isUploading: false }),
}));
vi.mock('@ldo/solid-react', () => ({
  useLdo: () => ({ getResource: () => ({ uri: 'https://pod.example/photos/', children: () => [] }) }),
}));
vi.mock('@/infrastructure/validation/validateFile', () => ({
  validateFile: async () => ({ valid: true, violations: [], shape: null }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => [englishTranslate],
}));

import { useUploadQueue } from '../useUploadQueue-file/useUploadQueue';

const catalogUri = 'https://pod.example/catalog.ttl';

describe('useUploadQueue: an upload into an unusable catalog says what is wrong', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows on the row that the document at the catalog address is not a Solid.Drive catalog', async () => {
    mockUpload.mockRejectedValueOnce(new Error('Catalog could not be updated.', { cause: new CatalogReadError('not-a-catalog', catalogUri, 'detail') }));
    const { result } = renderHook(() => useUploadQueue({ catalogUri: catalogUri, profileHasCatalog: true, catalogEntries: [], storageRootUri: 'https://pod.example/' }));

    act(() => {
      result.current.enqueueInstant([new File(['x'], 'notes.txt', { type: 'text/plain' })], 'https://pod.example/photos/', 'My Drive');
    });

    await waitFor(() => expect(result.current.items[0].status).toBe('error'));
    expect(result.current.items[0].error).toBe('The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved.');
  });
});
