import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CatalogEntry } from '@/types';
import type { SharedFilters as SharedFiltersState } from '@/features/onedrive-layout/hooks/useSharedFilters';
import type { FilterChipDef } from '@/features/onedrive-layout/components/filters/TypeFilterChips/TypeFilterChips-file/chipCatalog';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(_key: string, fallback?: string) => fallback ?? _key],
}));

const mockUseProfileFacts = vi.fn<(webId: string) => { name?: string } | undefined>(() => undefined);
vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (webId: string) => mockUseProfileFacts(webId),
}));

const mockSharedCatalog = vi.fn<
  (contactWebId: string, viewerWebId: string) => {
    sharedEntries: CatalogEntry[];
    grantedEntries: CatalogEntry[];
    typeGroups: Map<string, CatalogEntry[]>;
    resolvedCatalogUri: string | null;
    catalogAccessible: boolean;
    isProfileLoading: boolean;
  }
>();
vi.mock('@/features/file-explorer/hooks/useSharedCatalog', () => ({
  useSharedCatalog: (contact: string, viewer: string) => mockSharedCatalog(contact, viewer),
}));

vi.mock('@/shared/hooks/useContactProfile', () => ({
  useContactProfile: () => ({ displayName: 'Alice' }),
}));

vi.mock('@/shared/utils/getProfileDisplayName', () => ({
  getProfileDisplayName: (_profile: unknown, webId: string) =>
    webId === 'https://alice.example/profile/card#me' ? 'Alice' : 'Bob',
}));

vi.mock('@/features/onedrive-layout/icons', () => {
  const Stub = () => <span />;
  return {
    WordChipIcon: Stub,
    ExcelChipIcon: Stub,
    PowerPointChipIcon: Stub,
    PdfChipIcon: Stub,
    FolderChipIcon: Stub,
    ImageChipIcon: Stub,
    VideoChipIcon: Stub,
    AudioChipIcon: Stub,
    GenericFileChipIcon: Stub,
  };
});

vi.mock('@/infrastructure/validation/fileTypeRegistry', () => ({
  getFileTypeInfo: (uri: string) => {
    const tail = uri.split('/').pop() ?? uri;
    return { label: tail, description: '' };
  },
}));

import { SharedFilesTable } from '../SharedView-file/SharedFilesTable';

const makeEntry = (overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  uri: 'https://alice.example/files/notes/index.ttl',
  conformsTo: 'http://schema.org/PresentationDigitalDocument',
  title: 'Game design',
  description: '',
  modified: '2026-04-01T00:00:00Z',
  publisher: 'https://alice.example/profile/card#me',
  mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  byteSize: 0,
  accessURL: '',
  ...overrides,
});

const passingFilters = (overrides: Partial<SharedFiltersState> = {}): SharedFiltersState => ({
  selectedClasses: new Set(),
  toggleClass: vi.fn(),
  resetClasses: vi.fn(),
  personQuery: '',
  setPersonQuery: vi.fn(),
  isActive: false,
  matchesEntry: () => true,
  matchesContact: () => true,
  ...overrides,
});

const NO_CHIPS: readonly FilterChipDef[] = [];

beforeEach(() => {
  mockSharedCatalog.mockReset();
});

describe('SharedFilesTable:empty states', () => {
  it('shows the empty hint when there are no contacts', () => {
    render(
      <SharedFilesTable
        contacts={[]}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('No contacts yet.')).toBeInTheDocument();
  });
});

describe('SharedFilesTable:column headers', () => {
  it('renders Name / Date Shared / Shared by columns', () => {
    mockSharedCatalog.mockReturnValue({
      sharedEntries: [],
      grantedEntries: [],
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: false,
      isProfileLoading: false,
    });
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Date Shared')).toBeInTheDocument();
    expect(screen.getByText('Shared by')).toBeInTheDocument();
  });
});

describe('SharedFilesTable:row rendering', () => {
  beforeEach(() => {
    const entries = [makeEntry()];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: entries,
      grantedEntries: entries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
  });

  it("names the sharer from that contact's own profile facts", () => {
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(mockUseProfileFacts).toHaveBeenCalledWith('https://alice.example/profile/card#me');
    expect(mockUseProfileFacts).not.toHaveBeenCalledWith('https://owner.example/profile/card#me');
  });

  it('renders one row per shared entry (title + sharer)', () => {
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('Game design')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });

  it('skips contacts whose catalog is not accessible', () => {
    mockSharedCatalog.mockReturnValue({
      sharedEntries: [],
      grantedEntries: [],
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: false,
      isProfileLoading: false,
    });
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText('Game design')).not.toBeInTheDocument();
  });

  it('skips entries that fail the entry filter', () => {
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters({ matchesEntry: () => false })}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText('Game design')).not.toBeInTheDocument();
  });

  it('skips contacts that fail the person filter', () => {
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters({ matchesContact: () => false })}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText('Game design')).not.toBeInTheDocument();
  });

  it('reports the observed schema.org classes via onObserve, keyed by direction', async () => {
    const onObserve = vi.fn();
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={onObserve}
        onSelect={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(onObserve).toHaveBeenCalled();
    });
    const [reportKey, report] = onObserve.mock.calls[0];
    expect(reportKey).toBe('with-you::https://alice.example/profile/card#me');
    expect([...report.classes]).toEqual(['http://schema.org/PresentationDigitalDocument']);
    expect(report.hasPdf).toBe(false);
  });

  it('flags hasPdf=true for entries with application/pdf media type', async () => {
    const pdfEntries = [makeEntry({ uri: 'https://alice.example/files/paper.pdf', mediaType: 'application/pdf' })];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: pdfEntries,
      grantedEntries: pdfEntries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    const onObserve = vi.fn();
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={onObserve}
        onSelect={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(onObserve).toHaveBeenCalled();
    });
    const [, report] = onObserve.mock.calls.at(-1) as [string, { hasPdf: boolean }];
    expect(report.hasPdf).toBe(true);
  });
});

describe('SharedFilesTable:empty date cell', () => {
  it('shows an empty date cell when entry.modified is undefined', async () => {
    const noDateEntries = [makeEntry({ modified: undefined })];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: noDateEntries,
      grantedEntries: noDateEntries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    const { container } = render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    const dateCell = container.querySelector('.odl-shared-row__date');
    expect(dateCell?.textContent).toBe('');
  });

  it('shows an empty date cell when entry.modified is an invalid date', async () => {
    const badDateEntries = [makeEntry({ modified: 'not-a-date' })];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: badDateEntries,
      grantedEntries: badDateEntries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    const { container } = render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    const dateCell = container.querySelector('.odl-shared-row__date');
    expect(dateCell?.textContent).toBe('');
  });
});

describe('SharedFilesTable:pickEntryVisual branches', () => {
  it('uses the PDF icon for entries with application/pdf mediaType', () => {
    const pdfVisualEntries = [
      makeEntry({
        uri: 'https://alice.example/files/paper.pdf',
        title: '',
        mediaType: 'application/pdf',
        conformsTo: undefined,
      }),
    ];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: pdfVisualEntries,
      grantedEntries: pdfVisualEntries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    // title is '' so the row shows the URI tail 'paper.pdf'
    expect(screen.getByText('paper.pdf')).toBeInTheDocument();
  });

  it('uses the generic DigitalDocument fallback when conformsTo is undefined and not PDF', () => {
    const genericEntries = [
      makeEntry({
        uri: 'https://alice.example/files/unknown.bin',
        title: '',
        mediaType: 'application/octet-stream',
        conformsTo: undefined,
      }),
    ];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: genericEntries,
      grantedEntries: genericEntries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('unknown.bin')).toBeInTheDocument();
  });
});

describe('SharedFilesTable:selection wiring', () => {
  beforeEach(() => {
    const entries = [
      makeEntry({ accessURL: 'https://alice.example/files/notes/binary' }),
    ];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: entries,
      grantedEntries: entries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
  });

  it('fires onSelect with the entry uri, accessURL, and display title when a row is clicked', () => {
    const onSelect = vi.fn();
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByText('Game design'));
    expect(onSelect).toHaveBeenCalledWith({
      entryUri: 'https://alice.example/files/notes/index.ttl',
      binaryUri: 'https://alice.example/files/notes/binary',
      title: 'Game design',
      mediaType:
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
  });

  it('falls back to the entry uri as the binary uri when accessURL is empty', () => {
    const entries = [makeEntry({ accessURL: '' })];
    mockSharedCatalog.mockReturnValue({
      sharedEntries: entries,
      grantedEntries: entries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    const onSelect = vi.fn();
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByText('Game design'));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        binaryUri: 'https://alice.example/files/notes/index.ttl',
      }),
    );
  });

  it('marks the matching row aria-selected when selectedEntryUri matches', () => {
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        selectedEntryUri="https://alice.example/files/notes/index.ttl"
        onSelect={vi.fn()}
      />,
    );
    const selectedRow = screen
      .getByText('Game design')
      .closest('[role="row"]');
    expect(selectedRow).not.toBeNull();
    expect(selectedRow?.getAttribute('aria-selected')).toBe('true');
  });

  it('leaves rows aria-selected=false when nothing is selected', () => {
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    const row = screen.getByText('Game design').closest('[role="row"]');
    expect(row?.getAttribute('aria-selected')).toBe('false');
  });

  it('fires onSelect when the user presses Enter on a focused row', () => {
    const onSelect = vi.fn();
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={onSelect}
      />,
    );
    const row = screen.getByText('Game design').closest('[role="row"]')!;
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalled();
  });

  it('renders rows as static (no role, tabIndex, or aria-selected) when onSelect is omitted, so PeopleView can reuse the table read-only', () => {
    const { container } = render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
      />,
    );
    const row = container.querySelector('shared-files-row');
    expect(row).not.toBeNull();
    expect(row?.hasAttribute('role')).toBe(false);
    expect(row?.hasAttribute('tabindex')).toBe(false);
    expect(row?.hasAttribute('aria-selected')).toBe(false);
    expect(row?.getAttribute('onclick')).toBeNull();
  });
});

describe('SharedFilesTable:by-you direction', () => {
  it('reads the catalog from the OWNER\'s pod (swapped useSharedCatalog args)', () => {
    mockSharedCatalog.mockReturnValue({
      sharedEntries: [],
      grantedEntries: [],
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: false,
      isProfileLoading: false,
    });
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        direction="by-you"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(mockSharedCatalog).toHaveBeenCalledWith(
      'https://owner.example/profile/card#me',
      'https://alice.example/profile/card#me',
    );
  });

  it('shows the by-you empty hint when there are no contacts in by-you direction', () => {
    render(
      <SharedFilesTable
        contacts={[]}
        viewerWebId="https://owner.example/profile/card#me"
        direction="by-you"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(
      screen.getByText('Add contacts to share files with them.'),
    ).toBeInTheDocument();
  });

  it('renders "Shared with" instead of "Shared by" in the third column', () => {
    mockSharedCatalog.mockReturnValue({
      sharedEntries: [],
      grantedEntries: [],
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: false,
      isProfileLoading: false,
    });
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        direction="by-you"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('Shared with')).toBeInTheDocument();
    expect(screen.queryByText('Shared by')).not.toBeInTheDocument();
  });

  it('keys observations with "by-you::" so they do not collide with with-you', async () => {
    mockSharedCatalog.mockReturnValue({
      sharedEntries: [],
      grantedEntries: [makeEntry()],
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
    const onObserve = vi.fn();
    render(
      <SharedFilesTable
        contacts={['https://alice.example/profile/card#me']}
        viewerWebId="https://owner.example/profile/card#me"
        direction="by-you"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={onObserve}
        onSelect={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(onObserve).toHaveBeenCalled();
    });
    const [reportKey] = onObserve.mock.calls[0];
    expect(reportKey).toBe('by-you::https://alice.example/profile/card#me');
  });
});

describe('SharedFilesTable:folders a contact shares', () => {
  const ALICE = 'https://alice.example/profile/card#me';
  const FOLDER = 'https://purl.org/solid-drive/catalog#Folder';
  const trips = makeEntry({
    uri: 'https://alice.example/trips/',
    title: 'Trips',
    conformsTo: FOLDER,
    mediaType: '',
    parentUri: 'https://alice.example/',
  });
  const rome = makeEntry({
    uri: 'https://alice.example/trips/rome/',
    title: 'Rome',
    conformsTo: FOLDER,
    mediaType: '',
    parentUri: 'https://alice.example/trips/',
  });
  const menu = makeEntry({
    uri: 'https://alice.example/trips/menu/index.ttl',
    title: 'Menu',
    conformsTo: 'http://schema.org/ImageObject',
    mediaType: 'image/png',
    accessURL: 'https://alice.example/trips/menu/menu.png',
    parentUri: 'https://alice.example/trips/',
  });
  const photo = makeEntry({
    uri: 'https://alice.example/trips/rome/photo/index.ttl',
    title: 'Photo',
    conformsTo: 'http://schema.org/ImageObject',
    mediaType: 'image/png',
    parentUri: 'https://alice.example/trips/rome/',
  });
  const notes = makeEntry({ uri: 'https://alice.example/notes/index.ttl', title: 'Notes', parentUri: 'https://alice.example/' });
  const beach = makeEntry({
    uri: 'https://alice.example/beach/index.ttl',
    title: 'Beach',
    conformsTo: 'http://schema.org/ImageObject',
    mediaType: 'image/png',
    parentUri: 'https://alice.example/',
  });

  const shares = (entries: CatalogEntry[]) =>
    mockSharedCatalog.mockReturnValue({
      sharedEntries: entries,
      grantedEntries: entries,
      typeGroups: new Map(),
      resolvedCatalogUri: null,
      catalogAccessible: true,
      isProfileLoading: false,
    });
  const titles = () => [...document.querySelectorAll('.odl-shared-row__title')].map((node) => node.textContent);
  const renderTable = (props: Partial<Parameters<typeof SharedFilesTable>[0]> = {}) =>
    render(
      <SharedFilesTable
        contacts={[ALICE]}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
        {...props}
      />,
    );

  it('marks a folder row as a folder, and gives it the folder chip when filtering', () => {
    shares([trips, notes]);
    const matchesEntry = vi.fn(() => true);
    renderTable({ filters: passingFilters({ matchesEntry }) });
    const rows = document.querySelectorAll('shared-files-row');
    expect([...rows].map((row) => row.getAttribute('data-kind'))).toEqual(['folder', 'file']);
    expect(matchesEntry).toHaveBeenCalledWith(expect.objectContaining({ isFolder: true, name: 'trips' }), NO_CHIPS);
    expect(matchesEntry).toHaveBeenCalledWith(expect.objectContaining({ isFolder: false, name: 'index.ttl' }), NO_CHIPS);
  });

  it('reports folders as such, not their class, so the toolbar shows the Folder chip', async () => {
    shares([trips, beach]);
    const onObserve = vi.fn();
    renderTable({ onObserve });
    await waitFor(() => expect(onObserve).toHaveBeenCalled());
    const [, report] = onObserve.mock.calls[onObserve.mock.calls.length - 1];
    expect(report.hasFolder).toBe(true);
    expect([...report.classes]).toEqual(['http://schema.org/ImageObject']);
  });

  it('reports the types of the rows it lists: at the top, not those inside a shared folder', async () => {
    shares([trips, rome, menu]);
    const onObserve = vi.fn();
    const { unmount } = renderTable({ onObserve });
    await waitFor(() => expect(onObserve).toHaveBeenCalled());
    let [, report] = onObserve.mock.calls[onObserve.mock.calls.length - 1];
    expect(report.hasFolder).toBe(true);
    expect([...report.classes]).toEqual([]);
    unmount();
    onObserve.mockClear();
    renderTable({ onObserve, folderUri: 'https://alice.example/trips/' });
    await waitFor(() => expect(onObserve).toHaveBeenCalled());
    [, report] = onObserve.mock.calls[onObserve.mock.calls.length - 1];
    expect(report.hasFolder).toBe(true);
    expect([...report.classes]).toEqual(['http://schema.org/ImageObject']);
  });

  it('selects a folder with the folder it opens, and a file without one', () => {
    shares([trips, notes]);
    const onSelect = vi.fn();
    renderTable({ onSelect });
    fireEvent.click(screen.getByText('Trips'));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ entryUri: trips.uri, folderUri: 'https://alice.example/trips/' }));
    fireEvent.click(screen.getByText('Notes'));
    expect(onSelect.mock.calls[1][0]).not.toHaveProperty('folderUri');
  });

  it("opens the folder of a contact's shared catalog row, which names the folder's index.ttl", () => {
    const granted = { ...trips, uri: 'https://alice.example/trips/index.ttl', accessURL: 'https://alice.example/trips/' };
    shares([granted]);
    const onSelect = vi.fn();
    renderTable({ onSelect });
    fireEvent.click(screen.getByText('Trips'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ folderUri: 'https://alice.example/trips/' }));
  });

  it('opens a folder row on a double click, and nothing on a double click of a file row', () => {
    shares([trips, notes]);
    const onOpenFolder = vi.fn();
    renderTable({ onOpenFolder });
    fireEvent.doubleClick(screen.getByText('Notes'));
    expect(onOpenFolder).not.toHaveBeenCalled();
    fireEvent.doubleClick(screen.getByText('Trips'));
    expect(onOpenFolder).toHaveBeenCalledWith(expect.objectContaining({ folderUri: 'https://alice.example/trips/' }));
  });

  it('does nothing on a double click without onOpenFolder', () => {
    shares([trips]);
    const onSelect = vi.fn();
    renderTable({ onSelect });
    fireEvent.doubleClick(screen.getByText('Trips'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('Trips')).toBeInTheDocument();
  });

  it('lists only the rows directly in the open folder', () => {
    shares([trips, rome, menu, photo, notes]);
    renderTable({ folderUri: 'https://alice.example/trips/' });
    expect(titles()).toEqual(['Rome', 'Menu']);
  });

  it('lists a shared folder at the top, not what is inside it', () => {
    shares([trips, rome, menu, photo, notes]);
    renderTable();
    expect(titles()).toEqual(['Trips', 'Notes']);
  });

  it('lists every share on the By-you tab, also one inside a shared folder', () => {
    shares([trips, menu]);
    renderTable({ direction: 'by-you' });
    expect(titles()).toEqual(['Trips', 'Menu']);
  });

  it('reports the path to the open folder once, from the contact whose rows hold it', async () => {
    shares([trips, rome, photo]);
    const onFolderTrail = vi.fn();
    const { rerender } = renderTable({ folderUri: 'https://alice.example/trips/rome/', onFolderTrail });
    await waitFor(() => expect(onFolderTrail).toHaveBeenCalledTimes(1));
    expect(onFolderTrail).toHaveBeenCalledWith('https://alice.example/trips/rome/', [
      { uri: 'https://alice.example/trips/', title: 'Trips' },
      { uri: 'https://alice.example/trips/rome/', title: 'Rome' },
    ]);
    rerender(
      <SharedFilesTable
        contacts={[ALICE]}
        viewerWebId="https://owner.example/profile/card#me"
        filters={passingFilters()}
        chips={NO_CHIPS}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
        folderUri="https://alice.example/trips/rome/"
        onFolderTrail={onFolderTrail}
      />,
    );
    expect(onFolderTrail).toHaveBeenCalledTimes(1);
  });

  it('reports no path when no row is the open folder, or no folder is open', () => {
    shares([trips]);
    const onFolderTrail = vi.fn();
    renderTable({ folderUri: 'https://alice.example/elsewhere/', onFolderTrail });
    renderTable({ onFolderTrail });
    expect(onFolderTrail).not.toHaveBeenCalled();
  });
});
