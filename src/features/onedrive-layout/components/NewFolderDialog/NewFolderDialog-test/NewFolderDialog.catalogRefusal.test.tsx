/**
 * A new folder that the catalog refused says why, instead of only
 * "Failed to create folder".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SolidContainer } from '@ldo/connected-solid';
import { CatalogReadError } from '@/infrastructure/solid/catalog';
import { NoWritePreconditionError } from '@/infrastructure/solid/rdfDocumentUpdate';
import { englishTranslate } from '@/features/file-explorer/services/catalogReadFailure/catalogReadFailure-test/englishTranslate';

const mockCreateFolder = vi.fn();
vi.mock('@/features/file-explorer/hooks/useCreateFolder', async (importOriginal) => ({
  folderCreationErrorKey: (await importOriginal<typeof import('@/features/file-explorer/hooks/useCreateFolder')>()).folderCreationErrorKey,
  useCreateFolder: () => ({ isCreating: false, createFolder: mockCreateFolder, validateName: () => null }),
}));
const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => [englishTranslate],
}));

import { NewFolderDialog } from '../NewFolderDialog-file/NewFolderDialog';

const catalogUri = 'https://pod.example/catalog.ttl';
const parentContainer = { uri: 'https://pod.example/my-solid-app/' } as unknown as SolidContainer;

async function createFolderNamed(name: string) {
  const user = userEvent.setup();
  render(<NewFolderDialog open parentContainer={parentContainer} catalogUri={catalogUri} profileHasCatalog folderTitles={new Map()} storageRootUri="https://pod.example/" onOpenChange={vi.fn()} />);
  await user.type(screen.getByLabelText('Name'), name);
  await user.click(screen.getByRole('button', { name: 'Create' }));
}

describe('NewFolderDialog: a new folder in an unusable catalog says what is wrong', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says that the document at the catalog address is not a Solid.Drive catalog', async () => {
    mockCreateFolder.mockRejectedValue(new Error('Catalog could not be updated.', { cause: new CatalogReadError('not-a-catalog', catalogUri, 'detail') }));

    await createFolderNamed('Projects');

    await waitFor(() =>
      expect(mockShowError).toHaveBeenCalledWith(
        'Failed to create folder: The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved.',
      ),
    );
  });

  it('says that the server offers no safe way to change the catalog', async () => {
    mockCreateFolder.mockRejectedValue(new Error('Catalog could not be updated.', { cause: new NoWritePreconditionError(catalogUri) }));

    await createFolderNamed('Projects');

    await waitFor(() => expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/^Failed to create folder: Your Pod's server offers no way/)));
  });
});
