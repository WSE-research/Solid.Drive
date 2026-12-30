/**
 * An upload that the catalog refused says why, in the words the user
 * reads, instead of passing on the technical message of the catalog read.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { SolidContainer } from '@ldo/connected-solid';
import { CatalogReadError } from '@/infrastructure/solid/catalog';
import { RdfDocumentKeptChangingError } from '@/infrastructure/solid/rdfDocumentUpdate';
import { englishTranslate } from '@/features/file-explorer/services/catalogReadFailure/catalogReadFailure-test/englishTranslate';
import { FileUpload } from '../FileUpload-file/FileUpload';

const mockShowError = vi.fn();
const mockUpload = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => [englishTranslate],
}));
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: 'https://pod.example/profile/card#me' } }),
}));
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError, showSuccess: vi.fn() }),
}));
vi.mock('@/features/file-explorer/hooks/useFileValidation', () => ({
  useFileValidation: () => ({ validation: null, tboxError: null }),
}));
vi.mock('@/features/file-explorer/hooks/useFileUpload', () => ({
  useFileUpload: () => ({ isUploading: false, upload: mockUpload }),
}));

const catalogUri = 'https://pod.example/catalog.ttl';
const props = {
  mainContainer: { uri: 'https://pod.example/my-solid-app/' } as unknown as SolidContainer,
  catalogUri,
  profileHasCatalog: true,
  storageRootUri: 'https://pod.example/',
  catalogEntries: [],
};

async function submit() {
  render(<FileUpload {...props} />);
  fireEvent.change(screen.getByLabelText('Choose file'), { target: { files: [new File(['x'], 'f.txt', { type: 'text/plain' })] } });
  fireEvent.change(screen.getByPlaceholderText(/title/i), { target: { value: 'Test' } });
  await act(async () => {
    fireEvent.submit(document.querySelector('.file-upload')!);
  });
}

describe('FileUpload: an upload into an unusable catalog says what is wrong', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says that the document at the catalog address is not a Solid.Drive catalog', async () => {
    const refusal = new CatalogReadError('not-a-catalog', catalogUri, `${catalogUri} is not a catalog: it holds text but no RDF statement.`);
    mockUpload.mockRejectedValue(new Error(`Catalog could not be updated. ${refusal.message}`, { cause: refusal }));

    await submit();

    expect(mockShowError).toHaveBeenCalledWith('Upload failed: The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved.');
  });

  it('says that the catalog is damaged', async () => {
    mockUpload.mockRejectedValue(new Error('Catalog could not be updated.', { cause: new CatalogReadError('damaged', catalogUri, 'line 3') }));

    await submit();

    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/^Upload failed: Part of the catalog of your files cannot be read/));
  });

  it('says that the catalog kept changing, instead of a technical message', async () => {
    mockUpload.mockRejectedValue(new Error('Catalog could not be updated.', { cause: new RdfDocumentKeptChangingError(catalogUri, 8) }));

    await submit();

    expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/^Upload failed: The catalog of your files changed again and again/));
  });

  it('keeps the message of any other failure', async () => {
    mockUpload.mockRejectedValue(new Error('403 Forbidden'));

    await submit();

    expect(mockShowError).toHaveBeenCalledWith('Upload failed: 403 Forbidden');
  });
});
