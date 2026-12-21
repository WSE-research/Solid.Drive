import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditableDescription } from '../EditableDescription-file/EditableDescription';

const CATALOG = 'https://pod/catalog.ttl';
const CONTAINER = 'https://pod/app/doc/';
const METADATA = `${CONTAINER}index.ttl`;

const mockFetch = vi.fn();
const mockRead = vi.fn();
const mockIsFetched = vi.fn(() => false);
const mockGetResource = vi.fn(() => ({
  type: 'SolidLeaf',
  isFetched: mockIsFetched,
  read: mockRead,
}));

vi.mock('@ldo/solid-react', () => ({
  useLdo: () => ({ getResource: mockGetResource }),
  useSolidAuth: () => ({ fetch: mockFetch }),
}));

const mockSetRowDescription = vi.fn();
vi.mock('@/infrastructure/solid/catalog', () => ({
  setCatalogEntryDescription: (...args: unknown[]) => mockSetRowDescription(...args),
}));

const mockSetFileDescription = vi.fn();
vi.mock('@/infrastructure/solid/fileMetadata', () => ({
  setFileDescription: (...args: unknown[]) => mockSetFileDescription(...args),
}));

const mockContainerHoldsOnlyTheFile = vi.fn();
vi.mock('@/infrastructure/solid/catalogRowTarget', () => ({
  containerHoldsOnlyTheFile: (...args: unknown[]) => mockContainerHoldsOnlyTheFile(...args),
}));

const mockNotifyCatalogChanged = vi.fn();
vi.mock('@/shared/hooks/useCatalogVersion', () => ({
  notifyCatalogChanged: (uri: string) => mockNotifyCatalogChanged(uri),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, fallback?: string) => fallback ?? key],
}));

const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({
    showError: mockShowError,
    showSuccess: vi.fn(),
    confirm: vi.fn(),
  }),
}));

const ROW_ERROR = 'Could not save description';
const FILE_METADATA_ERROR =
  "Description saved, but the file's own metadata could not be updated";

/** Props of a file listed in the catalog, with `overrides` applied. */
const fileProps = (
  overrides: Partial<Parameters<typeof EditableDescription>[0]> = {},
): Parameters<typeof EditableDescription>[0] => ({
  metadataUri: METADATA,
  containerUri: CONTAINER,
  catalogUri: CATALOG,
  catalogEntryUri: METADATA,
  initial: '',
  ...overrides,
});

describe('EditableDescription', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetRowDescription.mockResolvedValue({ updated: true });
    mockSetFileDescription.mockResolvedValue({ updated: true });
    mockContainerHoldsOnlyTheFile.mockResolvedValue(true);
    mockIsFetched.mockReturnValue(false);
  });

  it('renders the initial description', () => {
    render(<EditableDescription {...fileProps({ initial: 'hello' })} />);
    expect(screen.getByDisplayValue('hello')).toBeInTheDocument();
  });

  it('renders an empty input when initial is undefined', () => {
    render(<EditableDescription {...fileProps({ initial: undefined })} />);
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('');
  });

  it('saves a new description on blur, to the catalog row and to the file\'s own index.ttl', async () => {
    const user = userEvent.setup();
    render(<EditableDescription {...fileProps()} />);
    const input = screen.getByRole('textbox');
    await user.type(input, 'new description');
    input.blur();
    await waitFor(() => expect(mockSetFileDescription).toHaveBeenCalledOnce());
    expect(mockSetRowDescription).toHaveBeenCalledExactlyOnceWith({
      catalogUri: CATALOG,
      instanceUri: METADATA,
      description: 'new description',
      fetch: mockFetch,
    });
    expect(mockSetFileDescription).toHaveBeenCalledExactlyOnceWith({
      metadataUri: METADATA,
      description: 'new description',
      fetch: mockFetch,
    });
  });

  it('writes the catalog row first, tells catalog readers, then writes index.ttl', async () => {
    const user = userEvent.setup();
    render(<EditableDescription {...fileProps()} />);
    await user.type(screen.getByRole('textbox'), 'x{Enter}');
    await waitFor(() => expect(mockSetFileDescription).toHaveBeenCalledOnce());
    expect(mockNotifyCatalogChanged).toHaveBeenCalledExactlyOnceWith(CATALOG);
    const [rowOrder] = mockSetRowDescription.mock.invocationCallOrder;
    const [notifyOrder] = mockNotifyCatalogChanged.mock.invocationCallOrder;
    const [fileOrder] = mockSetFileDescription.mock.invocationCallOrder;
    expect(rowOrder).toBeLessThan(notifyOrder);
    expect(notifyOrder).toBeLessThan(fileOrder);
  });

  it('does not save when the value is unchanged on blur', () => {
    render(<EditableDescription {...fileProps({ initial: 'hello' })} />);
    const input = screen.getByRole('textbox');
    input.focus();
    input.blur();
    expect(mockSetRowDescription).not.toHaveBeenCalled();
    expect(mockSetFileDescription).not.toHaveBeenCalled();
  });

  it('saves on Enter key', async () => {
    const user = userEvent.setup();
    render(<EditableDescription {...fileProps()} />);
    const input = screen.getByRole('textbox');
    await user.type(input, 'x{Enter}');
    await waitFor(() => expect(mockSetRowDescription).toHaveBeenCalledOnce());
  });

  it('saves only once when Enter is followed by a blur', async () => {
    const user = userEvent.setup();
    let resolveSave!: (value: { updated: boolean }) => void;
    mockSetRowDescription.mockReturnValue(
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );
    const onSaved = vi.fn();
    render(<EditableDescription {...fileProps({ onSaved })} />);
    const input = screen.getByRole('textbox');
    await user.type(input, 'x{Enter}');
    fireEvent.blur(input);
    resolveSave({ updated: true });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockSetRowDescription).toHaveBeenCalledOnce();
    expect(mockSetFileDescription).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('shows the saving indicator while the save is in flight', async () => {
    const user = userEvent.setup();
    let resolveSave!: (value: { updated: boolean }) => void;
    mockSetRowDescription.mockReturnValue(
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );
    render(<EditableDescription {...fileProps()} />);
    const input = screen.getByRole('textbox');
    await user.type(input, 'x{Enter}');
    expect(await screen.findByText(/saving/i)).toBeInTheDocument();
    expect(input).toBeDisabled();
    resolveSave({ updated: true });
    await waitFor(() => expect(input).not.toBeDisabled());
  });

  it('shows an error, restores the stored text, and leaves index.ttl alone when the catalog row cannot be written', async () => {
    const user = userEvent.setup();
    mockSetRowDescription.mockRejectedValue(new Error('503 Service Unavailable'));
    const onSaved = vi.fn();
    render(<EditableDescription {...fileProps({ initial: 'original', onSaved })} />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'changed{Enter}');
    await waitFor(() => expect(mockShowError).toHaveBeenCalledExactlyOnceWith(ROW_ERROR));
    await waitFor(() => expect(input).toHaveValue('original'));
    expect(mockSetFileDescription).not.toHaveBeenCalled();
    expect(mockNotifyCatalogChanged).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows an error and writes nothing else when the catalog no longer lists the file', async () => {
    const user = userEvent.setup();
    mockSetRowDescription.mockResolvedValue({ updated: false });
    render(<EditableDescription {...fileProps({ initial: 'original' })} />);
    const input = screen.getByRole('textbox');
    await user.type(input, ' more{Enter}');
    await waitFor(() => expect(mockShowError).toHaveBeenCalledExactlyOnceWith(ROW_ERROR));
    await waitFor(() => expect(input).toHaveValue('original'));
    expect(mockSetFileDescription).not.toHaveBeenCalled();
    expect(mockNotifyCatalogChanged).not.toHaveBeenCalled();
  });

  it.each([
    ['the file has no catalog row', { catalogEntryUri: undefined }],
    ['the catalog is not known yet', { catalogUri: undefined }],
  ])('saves nothing and shows an error when %s', async (_case, overrides) => {
    const user = userEvent.setup();
    render(<EditableDescription {...fileProps({ initial: 'original', ...overrides })} />);
    const input = screen.getByRole('textbox');
    await user.type(input, ' more{Enter}');
    await waitFor(() => expect(mockShowError).toHaveBeenCalledExactlyOnceWith(ROW_ERROR));
    await waitFor(() => expect(input).toHaveValue('original'));
    expect(mockSetRowDescription).not.toHaveBeenCalled();
    expect(mockSetFileDescription).not.toHaveBeenCalled();
  });

  it("keeps the catalog row only, and leaves index.ttl as it is, when the container holds more than one file", async () => {
    const user = userEvent.setup();
    mockContainerHoldsOnlyTheFile.mockResolvedValue(false);
    const onSaved = vi.fn();
    render(<EditableDescription {...fileProps({ initial: 'original', onSaved })} />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'changed{Enter}');
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());

    expect(mockContainerHoldsOnlyTheFile).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'file', containerUri: CONTAINER, metadataUri: METADATA }),
      mockFetch,
    );
    expect(mockSetRowDescription).toHaveBeenCalledWith(expect.objectContaining({ description: 'changed' }));
    expect(mockSetFileDescription).not.toHaveBeenCalled();
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it("leaves index.ttl as it is, and says so, when the container cannot be listed", async () => {
    const user = userEvent.setup();
    mockContainerHoldsOnlyTheFile.mockRejectedValue(new Error('503'));
    render(<EditableDescription {...fileProps({ initial: 'original' })} />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'changed{Enter}');
    await waitFor(() => expect(mockShowError).toHaveBeenCalledExactlyOnceWith(FILE_METADATA_ERROR));

    expect(mockSetFileDescription).not.toHaveBeenCalled();
  });

  it('keeps the saved text and says so when only index.ttl cannot be written', async () => {
    const user = userEvent.setup();
    mockSetFileDescription.mockRejectedValue(new Error('403 Forbidden'));
    const onSaved = vi.fn();
    render(<EditableDescription {...fileProps({ initial: 'original', onSaved })} />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'changed{Enter}');
    await waitFor(() => expect(mockShowError).toHaveBeenCalledExactlyOnceWith(FILE_METADATA_ERROR));
    await waitFor(() => expect(input).not.toBeDisabled());
    expect(input).toHaveValue('changed');
    expect(mockNotifyCatalogChanged).toHaveBeenCalledExactlyOnceWith(CATALOG);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('reloads the copy of index.ttl that LDO holds, so the classic file card shows the new text', async () => {
    const user = userEvent.setup();
    mockIsFetched.mockReturnValue(true);
    render(<EditableDescription {...fileProps()} />);
    await user.type(screen.getByRole('textbox'), 'x{Enter}');
    await waitFor(() => expect(mockRead).toHaveBeenCalledOnce());
    expect(mockGetResource).toHaveBeenCalledWith(METADATA);
  });

  it('does not load index.ttl into LDO when LDO does not hold it', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<EditableDescription {...fileProps({ onSaved })} />);
    await user.type(screen.getByRole('textbox'), 'x{Enter}');
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('removes the description when the trimmed value is empty', async () => {
    const user = userEvent.setup();
    render(<EditableDescription {...fileProps({ initial: 'old' })} />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, '   {Enter}');
    await waitFor(() => expect(mockSetFileDescription).toHaveBeenCalledOnce());
    expect(mockSetRowDescription).toHaveBeenCalledWith(expect.objectContaining({ description: '' }));
    expect(mockSetFileDescription).toHaveBeenCalledWith(expect.objectContaining({ description: '' }));
  });

  it('calls onSaved callback after a successful save', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<EditableDescription {...fileProps({ onSaved })} />);
    const input = screen.getByRole('textbox');
    await user.type(input, 'new value{Enter}');
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  });

  it('resets to the new initial when metadataUri changes', () => {
    const { rerender } = render(
      <EditableDescription
        {...fileProps({ metadataUri: 'https://pod/app/file-a/index.ttl', initial: "A's description" })}
      />,
    );
    expect(screen.getByDisplayValue("A's description")).toBeInTheDocument();
    rerender(
      <EditableDescription
        {...fileProps({ metadataUri: 'https://pod/app/file-b/index.ttl', initial: "B's description" })}
      />,
    );
    expect(screen.getByDisplayValue("B's description")).toBeInTheDocument();
  });

  it('drops text typed for one file when another file is selected', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <EditableDescription
        {...fileProps({ metadataUri: 'https://pod/app/file-a/index.ttl', initial: 'A' })}
      />,
    );
    await user.type(screen.getByRole('textbox'), ' typed but not saved');
    rerender(
      <EditableDescription
        {...fileProps({ metadataUri: 'https://pod/app/file-b/index.ttl', initial: 'B' })}
      />,
    );
    expect(screen.getByRole('textbox')).toHaveValue('B');
  });

  it('shows the stored description when it changes for the same file', () => {
    const { rerender } = render(<EditableDescription {...fileProps({ initial: 'before' })} />);
    rerender(<EditableDescription {...fileProps({ initial: 'after' })} />);
    expect(screen.getByRole('textbox')).toHaveValue('after');
  });

  it('keeps text the user has not saved yet when the stored description changes', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EditableDescription {...fileProps({ initial: 'before' })} />);
    const input = screen.getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'typing');
    rerender(<EditableDescription {...fileProps({ initial: 'after' })} />);
    expect(screen.getByRole('textbox')).toHaveValue('typing');
  });
});
