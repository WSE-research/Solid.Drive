import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { CatalogEntry } from '@/types';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

const ME = 'https://alice.example/profile/card#me';
const BOB = 'https://bob.example/profile/card#me';
const CAROL = 'https://carol.example/profile/card#me';

const mockFetch = vi.fn();
const auth = { webId: ME as string | undefined };
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: auth.webId }, fetch: mockFetch }),
}));

const showError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError }),
}));

const contacts = { current: [] as string[] };
vi.mock('@/features/file-explorer/hooks/useContacts', () => ({
  useContacts: () => contacts.current,
}));

interface Shares {
  sharedEntries: CatalogEntry[];
  loaded: boolean;
  unreachable: boolean;
  isProfileLoading?: boolean;
}
const shares = new Map<string, Shares>();
const mockUseSharedCatalog = vi.fn();
vi.mock('@/features/file-explorer/hooks/useSharedCatalog', () => ({
  useSharedCatalog: (contact: string, viewer: string) => {
    mockUseSharedCatalog(contact, viewer);
    return shares.get(contact) ?? { sharedEntries: [], loaded: false, unreachable: false };
  },
}));

vi.mock('@/shared/hooks/useContactProfile', () => ({
  useContactProfile: (webId: string) => ({ displayName: webId === BOB ? 'Bob' : 'Carol' }),
}));

const mockDownloadResource = vi.fn();
vi.mock('@/features/file-explorer/services/downloadResource', () => ({
  downloadResource: (...args: unknown[]) => mockDownloadResource(...args),
}));

vi.mock('@/features/onedrive-layout/components/FilePreviewDialog', () => ({
  FilePreviewDialog: (props: {
    binaryUri: string;
    title: string;
    mediaType: string;
    onOpenChange: (next: boolean) => void;
    onDownload: () => void;
  }) => (
    <div data-testid="preview" data-uri={props.binaryUri} data-title={props.title} data-media-type={props.mediaType}>
      <button type="button" onClick={() => props.onOpenChange(true)}>
        keep
      </button>
      <button type="button" onClick={() => props.onOpenChange(false)}>
        close
      </button>
      <button type="button" onClick={props.onDownload}>
        download
      </button>
    </div>
  ),
}));

const mockSetView = vi.fn();
const mockSetSharedFolder = vi.fn();
vi.mock('@/features/onedrive-layout/hooks/useViewParam', () => ({
  useViewParam: () => ['recent', mockSetView],
  useSharedFolderParam: () => [null, mockSetSharedFolder],
}));

vi.mock('@/features/onedrive-layout/components/StarMark', () => ({
  StarMark: ({ itemUri }: { itemUri: string }) => <span data-testid="star-mark" data-uri={itemUri} />,
}));

import { RECENTLY_SHARED_LIMIT, SharedWithYouSection } from '../HomeView-file/SharedWithYouSection';

const entry = (owner: 'bob' | 'carol', name: string, modified: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  uri: `https://${owner}.example/my-solid-app/${name}/index.ttl`,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: name,
  description: '',
  modified,
  publisher: '',
  mediaType: 'application/pdf',
  byteSize: 1,
  accessURL: `https://${owner}.example/my-solid-app/${name}/${name}.pdf`,
  ...overrides,
});
const loaded = (sharedEntries: CatalogEntry[], unreachable = false): Shares => ({ sharedEntries, loaded: true, unreachable });

const titles = () =>
  screen
    .queryAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('.odl-files-row__title')?.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  auth.webId = ME;
  contacts.current = [ME, BOB, CAROL];
  shares.clear();
});

describe('SharedWithYouSection', () => {
  it('reads what every other contact shares with the user, not what the user shares', () => {
    render(<SharedWithYouSection />);
    const readers = mockUseSharedCatalog.mock.calls.map(([contact, viewer]) => `${contact} ${viewer}`);
    expect(new Set(readers)).toEqual(new Set([`${BOB} ${ME}`, `${CAROL} ${ME}`]));
  });

  it('says it is loading until every contact has been read', () => {
    shares.set(BOB, loaded([]));
    render(<SharedWithYouSection />);
    expect(screen.getByText('Loading shared items…')).toBeInTheDocument();
  });

  it('waits for a contact whose profile is still loading, though a guessed catalog was read', () => {
    shares.set(BOB, loaded([]));
    shares.set(CAROL, { ...loaded([], true), isProfileLoading: true });
    render(<SharedWithYouSection />);
    expect(screen.getByText('Loading shared items…')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says that nothing has been shared yet when no contact shares anything', () => {
    shares.set(BOB, loaded([]));
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    expect(screen.getByText('Nothing has been shared with you yet.')).toBeInTheDocument();
  });

  it('says that nothing has been shared yet when the user has no contacts', () => {
    contacts.current = [];
    render(<SharedWithYouSection />);
    expect(screen.getByText('Nothing has been shared with you yet.')).toBeInTheDocument();
  });

  it('lists the five items shared most recently, from all contacts, newest first, with who shared them', () => {
    shares.set(
      BOB,
      loaded([
        entry('bob', 'b1', '2026-12-01T10:00:00Z'),
        entry('bob', 'b2', '2026-12-05T10:00:00Z'),
        entry('bob', 'b3', '2026-11-01T10:00:00Z'),
        entry('bob', 'undated', ''),
      ]),
    );
    shares.set(
      CAROL,
      loaded([
        entry('carol', 'c1', '2026-12-03T10:00:00Z'),
        entry('carol', 'c2', '2026-12-07T10:00:00Z'),
        entry('carol', 'same-a', '2026-10-01T10:00:00Z'),
        entry('carol', 'same-b', '2026-10-01T10:00:00Z', { title: '' }),
      ]),
    );
    render(<SharedWithYouSection />);
    expect(RECENTLY_SHARED_LIMIT).toBe(5);
    expect(titles()).toEqual(['c2', 'b2', 'c1', 'b1', 'b3']);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Carol')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Bob')).toBeInTheDocument();
    expect(within(rows[0]).getByTestId('star-mark')).toHaveAttribute('data-uri', 'https://carol.example/my-solid-app/c2/');
  });

  it('orders items shared at the same time by name, puts undated items last, and names an untitled item as the Shared view does', () => {
    shares.set(BOB, loaded([entry('bob', 'undated', 'not a date'), entry('bob', 'zeta', '2026-10-01T10:00:00Z')]));
    shares.set(CAROL, loaded([entry('carol', 'alpha', '2026-10-01T10:00:00Z'), entry('carol', 'no-title', '', { title: '' })]));
    render(<SharedWithYouSection />);
    expect(titles()).toEqual(['alpha', 'zeta', 'index.ttl', 'undated']);
  });

  it('shows the items of the contacts it could read and says that some Pods could not be reached', () => {
    shares.set(BOB, loaded([entry('bob', 'b1', '2026-12-01T10:00:00Z')]));
    shares.set(CAROL, loaded([], true));
    render(<SharedWithYouSection />);
    expect(screen.getByRole('status')).toHaveTextContent('Items of some contacts could not be loaded: their Pod could not be reached.');
    expect(titles()).toEqual(['b1']);
  });

  it('shows only the error, without the empty text, when no reached contact shares anything', () => {
    shares.set(BOB, loaded([], true));
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('Nothing has been shared with you yet.')).toBeNull();
  });

  it('opens the file in the preview, as the Shared view does, by click or key, and closes it', () => {
    shares.set(BOB, loaded([entry('bob', 'report', '2026-12-01T10:00:00Z')]));
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    const row = screen.getAllByRole('row')[1];
    fireEvent.keyDown(row, { key: 'a' });
    fireEvent.keyDown(row.querySelector('.odl-files-row__title') as Element, { key: 'Enter' });
    expect(screen.queryByTestId('preview')).toBeNull();

    fireEvent.keyDown(row, { key: 'Enter' });
    const preview = screen.getByTestId('preview');
    expect(preview).toHaveAttribute('data-uri', 'https://bob.example/my-solid-app/report/report.pdf');
    expect(preview).toHaveAttribute('data-title', 'report');
    expect(preview).toHaveAttribute('data-media-type', 'application/pdf');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    expect(screen.getByTestId('preview')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(screen.queryByTestId('preview')).toBeNull();

    fireEvent.click(row);
    expect(screen.getByTestId('preview')).toBeInTheDocument();
  });

  it('previews the row itself when it names no file, and with no media type when it has none', () => {
    shares.set(BOB, loaded([entry('bob', 'plain', '2026-12-01T10:00:00Z', { accessURL: '', mediaType: undefined as unknown as string })]));
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    fireEvent.click(screen.getAllByRole('row')[1]);
    expect(screen.getByTestId('preview')).toHaveAttribute('data-uri', 'https://bob.example/my-solid-app/plain/index.ttl');
    expect(screen.getByTestId('preview')).toHaveAttribute('data-media-type', '');
  });

  it('downloads the previewed file, and says so when the download fails', async () => {
    shares.set(BOB, loaded([entry('bob', 'report', '2026-12-01T10:00:00Z')]));
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    fireEvent.click(screen.getAllByRole('row')[1]);

    mockDownloadResource.mockResolvedValueOnce({ ok: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'download' })));
    expect(mockDownloadResource).toHaveBeenCalledWith('https://bob.example/my-solid-app/report/report.pdf', 'report', mockFetch);
    expect(showError).not.toHaveBeenCalled();

    mockDownloadResource.mockResolvedValueOnce({ ok: false, reason: 'HTTP 403' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'download' })));
    expect(showError).toHaveBeenCalledWith('Download failed: HTTP 403');
  });

  it('opens a folder a contact shares in the Shared view, inside that folder', () => {
    const folder = (uri: string, title: string, modified: string, parentUri?: string): CatalogEntry => ({
      ...entry('bob', title, modified),
      uri,
      conformsTo: 'https://purl.org/solid-drive/catalog#Folder',
      mediaType: '',
      accessURL: '',
      parentUri,
    });
    shares.set(
      BOB,
      loaded([
        folder('https://bob.example/trips/', 'Trips', '2026-12-02T10:00:00Z', 'https://bob.example/'),
        entry('bob', 'b1', '2026-12-01T10:00:00Z'),
      ]),
    );
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    expect(titles()).toEqual(['Trips', 'b1']);
    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveClass('odl-files-row--folder');
    fireEvent.click(row);
    expect(mockSetView).toHaveBeenCalledWith('shared');
    expect(mockSetSharedFolder).toHaveBeenCalledWith('https://bob.example/trips/');
    expect(mockSetView.mock.invocationCallOrder[0]).toBeLessThan(mockSetSharedFolder.mock.invocationCallOrder[0]);
    expect(screen.queryByTestId('preview')).toBeNull();
  });

  it('lists a folder a contact shares, not what is inside it, as the Shared view does', () => {
    const trips: CatalogEntry = {
      ...entry('bob', 'Trips', '2026-12-02T10:00:00Z'),
      uri: 'https://bob.example/trips/',
      conformsTo: 'https://purl.org/solid-drive/catalog#Folder',
      parentUri: 'https://bob.example/',
    };
    shares.set(
      BOB,
      loaded([
        trips,
        entry('bob', 'menu', '2026-12-03T10:00:00Z', { uri: 'https://bob.example/trips/menu/index.ttl', parentUri: 'https://bob.example/trips/' }),
        entry('bob', 'b1', '2026-12-01T10:00:00Z', { parentUri: 'https://bob.example/my-solid-app/' }),
      ]),
    );
    shares.set(CAROL, loaded([]));
    render(<SharedWithYouSection />);
    expect(titles()).toEqual(['Trips', 'b1']);
  });

  it('opens the Shared view on See all', () => {
    render(<SharedWithYouSection />);
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));
    expect(mockSetView).toHaveBeenCalledWith('shared');
  });

  it('reads nothing while nobody is signed in', () => {
    auth.webId = undefined;
    render(<SharedWithYouSection />);
    expect(mockUseSharedCatalog).not.toHaveBeenCalled();
  });

  it('keeps one report per contact when a contact is read again with the same result', () => {
    const bobShares = loaded([entry('bob', 'b1', '2026-12-01T10:00:00Z')]);
    shares.set(BOB, bobShares);
    shares.set(CAROL, loaded([]));
    const { rerender } = render(<SharedWithYouSection />);
    rerender(<SharedWithYouSection />);
    expect(titles()).toEqual(['b1']);
  });
});
