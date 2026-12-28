import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SolidContainer, SolidLeaf } from '@ldo/connected-solid';
import type { CatalogEntry } from '@/types';
import { MyFilesTable } from '../MyFilesView-file/MyFilesTable';

/* ────── mocks ─────────────────────────────────────────────────────────── */

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, fallback?: string, vars?: Record<string, unknown>) => {
      if (vars?.count !== undefined && fallback) {
        return fallback.replace('{{count}}', String(vars.count));
      }
      return fallback ?? key;
    },
  ],
}));

vi.mock('@ldo/solid-react', () => ({
  useResource: (uri: string) => ({
    uri,
    children: () => mockChildrenByUri.get(uri) ?? [],
  }),
  useLdo: () => ({ dataset: { match: () => [] } }),
}));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isSolidContainer: (entry: { uri?: string } | null | undefined) =>
    typeof entry?.uri === 'string' && entry.uri.endsWith('/'),
}));

vi.mock('../MyFilesView-file/SharingCell', () => ({
  SharingCell: ({ uri }: { uri: string }) => (
    <span data-testid="mock-sharing-cell" data-uri={uri} />
  ),
}));

vi.mock('../MyFilesView-file/MyFilesTableHead', () => ({
  MyFilesTableHead: () => <div data-testid="mock-table-head" />,
}));

/* ────── helpers ───────────────────────────────────────────────────────── */

const mockChildrenByUri = new Map<string, Array<{ uri: string }>>();

// MyFilesTable only reads `.uri` and the `useResource` mock supplies
// `children()` lookups by URI, so a stub with just `uri` is sufficient.
// The cast through `unknown` documents this — if the table ever starts
// reading more LDO fields, these stubs need to grow accordingly.
function makeContainer(uri: string): SolidContainer {
  return { uri } as unknown as SolidContainer;
}

function makeLeaf(uri: string): SolidLeaf {
  return { uri } as unknown as SolidLeaf;
}

const baseSort = { key: 'name' as const, direction: 'asc' as const };

const baseProps = {
  folderEntries: [] as SolidContainer[],
  leafEntries: [] as SolidLeaf[],
  catalogEntries: [] as CatalogEntry[],
  catalogContainerUris: new Set<string>(),
  sort: baseSort,
  onNavigate: vi.fn(),
  onSelect: vi.fn(),
};

/* ────── tests ─────────────────────────────────────────────────────────── */

describe('MyFilesTable — leaf rows', () => {
  beforeEach(() => {
    mockChildrenByUri.clear();
    vi.clearAllMocks();
  });

  it('renders a row for each leaf with the URL-decoded tail as the name', () => {
    render(
      <MyFilesTable
        {...baseProps}
        leafEntries={[
          makeLeaf('https://pod/app/notes.txt'),
          makeLeaf('https://pod/app/my%20file.pdf'),
        ]}
      />,
    );
    expect(screen.getByText('notes.txt')).toBeInTheDocument();
    expect(screen.getByText('my file.pdf')).toBeInTheDocument();
  });

  it('clicking a leaf row calls onSelect with kind: file', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        leafEntries={[makeLeaf('https://pod/app/notes.txt')]}
      />,
    );
    await user.click(screen.getByText('notes.txt'));
    expect(onSelect).toHaveBeenCalledWith({
      kind: 'file',
      uri: 'https://pod/app/notes.txt',
      name: 'notes.txt',
    });
  });

  it('pressing Enter on a focused leaf row activates select', () => {
    const onSelect = vi.fn();
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        leafEntries={[makeLeaf('https://pod/app/notes.txt')]}
      />,
    );
    fireEvent.keyDown(screen.getAllByRole('row')[0], { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('pressing an unrelated key on a focused leaf row does nothing', () => {
    const onSelect = vi.fn();
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        leafEntries={[makeLeaf('https://pod/app/notes.txt')]}
      />,
    );
    fireEvent.keyDown(screen.getAllByRole('row')[0], { key: 'Escape' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('marks the leaf row matching selectedUri with aria-selected', () => {
    render(
      <MyFilesTable
        {...baseProps}
        leafEntries={[makeLeaf('https://pod/app/notes.txt')]}
        selectedUri="https://pod/app/notes.txt"
      />,
    );
    expect(screen.getByRole('row')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('MyFilesTable — folder rows that look like files (index.ttl)', () => {
  beforeEach(() => {
    mockChildrenByUri.clear();
    vi.clearAllMocks();
  });

  it('treats a folder containing index.ttl as a file row and falls back to the URL tail when no catalog entry exists', async () => {
    const folderUri = 'https://pod/app/doc/';
    mockChildrenByUri.set(folderUri, [{ uri: `${folderUri}index.ttl` }]);
    const onSelect = vi.fn();
    const onNavigate = vi.fn();
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        onNavigate={onNavigate}
        folderEntries={[makeContainer(folderUri)]}
      />,
    );
    const row = screen.getByRole('row');
    expect(row.className).toContain('odl-files-row--file');
    fireEvent.keyDown(row, { key: ' ' });
    expect(onSelect).toHaveBeenCalledWith({
      kind: 'file',
      uri: folderUri,
      name: 'doc',
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('MyFilesTable — bare folder rows', () => {
  beforeEach(() => {
    mockChildrenByUri.clear();
    vi.clearAllMocks();
  });

  it('renders a folder row using the URL tail and shows a child count', () => {
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, [
      { uri: `${folderUri}a/` },
      { uri: `${folderUri}b/` },
      { uri: `${folderUri}c/` },
    ]);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
      />,
    );
    expect(screen.getByText('photos')).toBeInTheDocument();
    expect(screen.getByText('3 items')).toBeInTheDocument();
  });

  it('shows the catalog title instead of the URL tail when a folder catalog entry exists', () => {
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        folderTitles={new Map([[folderUri, 'Vacation Photos']])}
      />,
    );
    expect(screen.getByText('Vacation Photos')).toBeInTheDocument();
    expect(screen.queryByText('photos')).not.toBeInTheDocument();
  });

  it('clicking a bare folder row navigates and does not call onSelect', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onNavigate = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        onNavigate={onNavigate}
        folderEntries={[makeContainer(folderUri)]}
      />,
    );
    await user.click(screen.getByText('photos'));
    expect(onNavigate).toHaveBeenCalledWith(folderUri, 'photos');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('pressing Enter on a bare folder row also navigates', () => {
    const onNavigate = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        onNavigate={onNavigate}
        folderEntries={[makeContainer(folderUri)]}
      />,
    );
    fireEvent.keyDown(screen.getByRole('row'), { key: 'Enter' });
    expect(onNavigate).toHaveBeenCalled();
  });

  it('drag-enter with Files data fires onFolderDragOverChange(true)', () => {
    const onFolderDragOverChange = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDragOverChange={onFolderDragOverChange}
        onFolderDrop={vi.fn()}
      />,
    );
    fireEvent.dragEnter(screen.getByRole('row'), {
      dataTransfer: { types: ['Files'] },
    });
    expect(onFolderDragOverChange).toHaveBeenCalledWith(true);
  });

  it('drag-enter with non-Files data is ignored', () => {
    const onFolderDragOverChange = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDragOverChange={onFolderDragOverChange}
        onFolderDrop={vi.fn()}
      />,
    );
    fireEvent.dragEnter(screen.getByRole('row'), {
      dataTransfer: { types: ['text/plain'] },
    });
    expect(onFolderDragOverChange).not.toHaveBeenCalled();
  });

  it('drag-leave fires onFolderDragOverChange(false)', () => {
    const onFolderDragOverChange = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDragOverChange={onFolderDragOverChange}
        onFolderDrop={vi.fn()}
      />,
    );
    fireEvent.dragLeave(screen.getByRole('row'));
    expect(onFolderDragOverChange).toHaveBeenCalledWith(false);
  });

  it('drop on a bare folder row calls onFolderDrop with the dropped files', () => {
    const onFolderDrop = vi.fn();
    const onFolderDragOverChange = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDrop={onFolderDrop}
        onFolderDragOverChange={onFolderDragOverChange}
      />,
    );
    const file = new File(['hi'], 'hi.txt', { type: 'text/plain' });
    fireEvent.drop(screen.getByRole('row'), {
      dataTransfer: { files: [file], types: ['Files'] },
    });
    expect(onFolderDragOverChange).toHaveBeenLastCalledWith(false);
    expect(onFolderDrop).toHaveBeenCalledWith(
      [file],
      folderUri,
      expect.any(Object),
    );
  });

  it('drop with zero files does not call onFolderDrop', () => {
    const onFolderDrop = vi.fn();
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDrop={onFolderDrop}
        onFolderDragOverChange={vi.fn()}
      />,
    );
    fireEvent.drop(screen.getByRole('row'), {
      dataTransfer: { files: [], types: ['Files'] },
    });
    expect(onFolderDrop).not.toHaveBeenCalled();
  });

  it('renders a folder row with no drag handlers when onFolderDrop is not provided', () => {
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        // onFolderDrop and onFolderDragOverChange are intentionally omitted
      />,
    );
    // The folder row should still render normally with no drop event handlers
    expect(screen.getByText('photos')).toBeInTheDocument();
    // Dragging over should silently do nothing (no onFolderDragOverChange to call)
    fireEvent.dragEnter(screen.getByRole('row'), {
      dataTransfer: { types: ['Files'] },
    });
    // No error thrown = the empty dropHandlers {} branch was exercised
  });

  it('drag-over with Files preventDefaults the event so the drop handler fires', () => {
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDrop={vi.fn()}
        onFolderDragOverChange={vi.fn()}
      />,
    );
    const prevented = !fireEvent.dragOver(screen.getByRole('row'), {
      dataTransfer: { types: ['Files'] },
    });
    expect(prevented).toBe(true);
  });

  it('drag-over with non-Files data is ignored and does not preventDefault', () => {
    const folderUri = 'https://pod/app/photos/';
    mockChildrenByUri.set(folderUri, []);
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        onFolderDrop={vi.fn()}
        onFolderDragOverChange={vi.fn()}
      />,
    );
    const prevented = !fireEvent.dragOver(screen.getByRole('row'), {
      dataTransfer: { types: ['text/plain'] },
    });
    expect(prevented).toBe(false);
  });
});

describe('MyFilesTable — row checkbox selection', () => {
  const folderUri = 'https://pod/app/photos/';

  beforeEach(() => {
    mockChildrenByUri.clear();
    mockChildrenByUri.set(folderUri, []);
    vi.clearAllMocks();
  });

  // Folders navigate on click, so the checkbox is the only way to select
  // one without leaving it.
  it('selects a bare folder via its checkbox, without navigating', () => {
    const onSelect = vi.fn();
    const onNavigate = vi.fn();
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        onNavigate={onNavigate}
        folderEntries={[makeContainer(folderUri)]}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select' }));
    expect(onSelect).toHaveBeenCalledWith({
      kind: 'folder',
      uri: folderUri,
      name: 'photos',
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('renders the folder checkbox as checked once selected', () => {
    render(
      <MyFilesTable
        {...baseProps}
        folderEntries={[makeContainer(folderUri)]}
        selectedUri={folderUri}
      />,
    );
    expect(screen.getByRole('checkbox', { name: 'Select' })).toHaveAttribute('aria-checked', 'true');
  });

  it('selecting a leaf row via its checkbox does not double-toggle the selection', () => {
    const onSelect = vi.fn();
    render(
      <MyFilesTable
        {...baseProps}
        onSelect={onSelect}
        leafEntries={[makeLeaf('https://pod/app/notes.txt')]}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('MyFilesTable — column sorting', () => {
  beforeEach(() => {
    mockChildrenByUri.clear();
    vi.clearAllMocks();
  });

  const leaves = [
    makeLeaf('https://pod/app/file10.txt'),
    makeLeaf('https://pod/app/file2.txt'),
    makeLeaf('https://pod/app/file1.txt'),
  ];
  const renderedNames = () =>
    screen.getAllByText(/^file\d+\.txt$/).map((node) => node.textContent);

  it('orders leaf names naturally when ascending', () => {
    render(<MyFilesTable {...baseProps} leafEntries={leaves} />);
    expect(renderedNames()).toEqual(['file1.txt', 'file2.txt', 'file10.txt']);
  });

  it('reverses leaf rows when the sort is descending', () => {
    render(
      <MyFilesTable
        {...baseProps}
        leafEntries={leaves}
        sort={{ key: 'name', direction: 'desc' }}
      />,
    );
    expect(renderedNames()).toEqual(['file10.txt', 'file2.txt', 'file1.txt']);
  });
});
