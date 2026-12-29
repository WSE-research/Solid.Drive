import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';

const mockContacts: { current: string[] } = { current: [] };
let mockWebId: string | undefined = 'https://owner.example/profile/card#me';
const mockSolidFetch = vi.fn();
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: mockWebId }, fetch: mockSolidFetch }),
}));

const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (_key: string, fallbackOrOpts?: unknown) =>
      typeof fallbackOrOpts === 'string'
        ? fallbackOrOpts
        : ((fallbackOrOpts as { defaultValue?: string } | undefined)?.defaultValue ?? _key),
  ],
}));

const mockDownloadResource = vi.fn();
vi.mock('@/features/file-explorer/services/downloadResource', () => ({
  downloadResource: (...args: unknown[]) => mockDownloadResource(...args),
}));

vi.mock('@/features/onedrive-layout/components/FilePreviewDialog', () => ({
  FilePreviewDialog: (props: Record<string, unknown>) => {
    if (!props.open) return null;
    return (
      <onedrive-view
        data-testid="preview-dialog"
        data-binary-uri={String(props.binaryUri)}
        data-title={String(props.title)}
        data-media-type={String(props.mediaType)}
      >
        <button
          data-testid="preview-close"
          onClick={() => (props.onOpenChange as (next: boolean) => void)(false)}
        >
          close
        </button>
        <button
          data-testid="preview-download"
          onClick={() => (props.onDownload as () => void)()}
        >
          download
        </button>
      </onedrive-view>
    );
  },
}));

vi.mock('@/features/file-explorer/hooks/useContacts', () => ({
  useContacts: () => mockContacts.current,
}));

let lastToolbarProps: Record<string, unknown> | undefined;
vi.mock('@/features/onedrive-layout/components/views/SharedView/SharedView-file/SharedToolbar', () => ({
  SharedToolbar: (props: Record<string, unknown>) => {
    lastToolbarProps = props;
    return (
      <shared-toolbar data-testid="shared-toolbar" data-tab={String(props.tab)}>
        <button data-testid="select-by-you" onClick={() => (props.onTabChange as (next: string) => void)('by-you')}>
          By you
        </button>
      </shared-toolbar>
    );
  },
}));

let lastBodyProps: Record<string, unknown> | undefined;
const FOLDER_SELECTION = {
  entryUri: 'https://alice.example/trips/',
  binaryUri: 'https://alice.example/trips/',
  title: 'Trips',
  mediaType: '',
  folderUri: 'https://alice.example/trips/',
};
vi.mock('@/features/onedrive-layout/components/views/SharedView/SharedView-file/SharedBody', () => ({
  SharedBody: (props: Record<string, unknown>) => {
    lastBodyProps = props;
    const onSelect = props.onSelect as (next: {
      entryUri: string;
      binaryUri: string;
      title: string;
      mediaType: string;
    }) => void;
    return (
      <shared-body
        data-testid="shared-body"
        data-tab={String(props.tab)}
        data-contact-count={(props.contacts as string[]).length}
        data-selected-entry={String(props.selectedEntryUri ?? '')}
        data-folder-uri={String(props.folderUri ?? '')}
        data-trail={JSON.stringify(props.folderTrail ?? [])}
      >
        <button data-testid="select-folder" onClick={() => onSelect(FOLDER_SELECTION)}>
          select folder
        </button>
        <button
          data-testid="double-click-folder"
          onClick={() => (props.onOpenFolder as (next: typeof FOLDER_SELECTION) => void)(FOLDER_SELECTION)}
        >
          open folder
        </button>
        <button
          data-testid="double-click-file"
          onClick={() => (props.onOpenFolder as (next: object) => void)({ ...FOLDER_SELECTION, folderUri: undefined })}
        >
          open file as folder
        </button>
        <button
          data-testid="navigate-top"
          onClick={() => (props.onNavigateFolder as (next: string | null) => void)(null)}
        >
          top
        </button>
        <button
          data-testid="report-trail"
          onClick={() =>
            (props.onFolderTrail as (folderUri: string, trail: object[]) => void)(FOLDER_SELECTION.folderUri, [
              { uri: FOLDER_SELECTION.folderUri, title: 'Trips' },
            ])
          }
        >
          trail
        </button>
        <button
          data-testid="select-entry"
          onClick={() =>
            onSelect({
              entryUri: 'https://alice.example/files/notes/index.ttl',
              binaryUri: 'https://alice.example/files/notes/binary',
              title: 'Game design',
              mediaType: 'application/pdf',
            })
          }
        >
          select
        </button>
      </shared-body>
    );
  },
}));

vi.mock('@/features/onedrive-layout/components/views/SharedView/SharedView-file/SharedSelectionToolbar', () => ({
  SharedSelectionToolbar: (props: Record<string, unknown>) => (
    <page-header
      data-testid="shared-selection-toolbar"
      data-count={String(props.count)}
      data-can-download={String(props.canDownload)}
    >
      <button
        data-testid="selection-open"
        onClick={() => (props.onOpen as () => void)()}
      >
        open
      </button>
      <button
        data-testid="selection-download"
        onClick={() => (props.onDownload as () => void)()}
      >
        download
      </button>
      <button
        data-testid="selection-clear"
        onClick={() => (props.onClear as () => void)()}
      >
        clear
      </button>
    </page-header>
  ),
}));

import { SharedView } from '../SharedView-file/SharedView';

describe('SharedView', () => {
  beforeEach(() => {
    mockContacts.current = [];
    lastToolbarProps = undefined;
    lastBodyProps = undefined;
    mockWebId = 'https://owner.example/profile/card#me';
    mockShowError.mockReset();
    mockDownloadResource.mockReset();
    mockDownloadResource.mockResolvedValue({ ok: true });
    mockSolidFetch.mockReset();
    window.history.replaceState({}, '', '/?view=shared');
  });

  it('renders both the toolbar and the body siblings', () => {
    render(<SharedView />);
    expect(screen.getByTestId('shared-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('shared-body')).toBeInTheDocument();
  });

  it('starts on the "with-you" tab and routes the tab id to both children', () => {
    render(<SharedView />);
    expect(screen.getByTestId('shared-toolbar').getAttribute('data-tab')).toBe('with-you');
    expect(screen.getByTestId('shared-body').getAttribute('data-tab')).toBe('with-you');
  });

  it('switches the active tab when the toolbar fires onTabChange', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-by-you'));
    expect(screen.getByTestId('shared-toolbar').getAttribute('data-tab')).toBe('by-you');
    expect(screen.getByTestId('shared-body').getAttribute('data-tab')).toBe('by-you');
  });

  it('filters out the owner WebID from the contacts list passed to the body', () => {
    mockContacts.current = [
      'https://owner.example/profile/card#me',
      'https://alice.example/profile/card#me',
    ];
    render(<SharedView />);
    expect(screen.getByTestId('shared-body').getAttribute('data-contact-count')).toBe('1');
    expect(lastBodyProps?.contacts).toEqual(['https://alice.example/profile/card#me']);
  });

  it('shares the same filters reference between toolbar and body', () => {
    render(<SharedView />);
    expect(lastToolbarProps?.filters).toBe(lastBodyProps?.filters);
  });

  it('shares the same chip list reference between toolbar and body', () => {
    render(<SharedView />);
    expect(lastToolbarProps?.chips).toBe(lastBodyProps?.chips);
  });

  it('does not switch tab when onTabChange is called with the same tab', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-by-you'));
    expect(screen.getByTestId('shared-toolbar').getAttribute('data-tab')).toBe('by-you');
    // Clicking the same tab again should hit the early-return branch and leave the tab unchanged.
    fireEvent.click(screen.getByTestId('select-by-you'));
    expect(screen.getByTestId('shared-toolbar').getAttribute('data-tab')).toBe('by-you');
  });

  it('falls back to empty string ownerWebId when session.webId is undefined', () => {
    mockWebId = undefined;
    mockContacts.current = ['https://alice.example/profile/card#me'];
    render(<SharedView />);
    // When ownerWebId is the empty string, alice still passes the `webId !== ownerWebId` filter and stays in the list.
    expect(screen.getByTestId('shared-body').getAttribute('data-contact-count')).toBe('1');
  });

  it('swaps the toolbar for the selection toolbar when a row is selected', () => {
    render(<SharedView />);
    expect(screen.getByTestId('shared-toolbar')).toBeInTheDocument();
    expect(screen.queryByTestId('shared-selection-toolbar')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('select-entry'));

    expect(screen.queryByTestId('shared-toolbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('shared-selection-toolbar')).toBeInTheDocument();
    expect(
      screen.getByTestId('shared-selection-toolbar').getAttribute('data-count'),
    ).toBe('1');
    expect(screen.getByTestId('shared-body').getAttribute('data-selected-entry')).toBe(
      'https://alice.example/files/notes/index.ttl',
    );
  });

  it('clears the selection when the toolbar fires onClear', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    fireEvent.click(screen.getByTestId('selection-clear'));
    expect(screen.getByTestId('shared-toolbar')).toBeInTheDocument();
    expect(screen.queryByTestId('shared-selection-toolbar')).not.toBeInTheDocument();
  });

  it('toggles the selection off when the same entry is selected twice', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    expect(screen.getByTestId('shared-selection-toolbar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('select-entry'));
    expect(screen.queryByTestId('shared-selection-toolbar')).not.toBeInTheDocument();
  });

  it('clears the selection on Escape', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('shared-selection-toolbar')).not.toBeInTheDocument();
  });

  it('opens the in-app preview dialog with the selected entry on Open', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    expect(screen.queryByTestId('preview-dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('selection-open'));
    const dialog = screen.getByTestId('preview-dialog');
    expect(dialog.getAttribute('data-binary-uri')).toBe(
      'https://alice.example/files/notes/binary',
    );
    expect(dialog.getAttribute('data-title')).toBe('Game design');
    expect(dialog.getAttribute('data-media-type')).toBe('application/pdf');
  });

  it('closes the preview dialog when the dialog signals onOpenChange(false)', () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    fireEvent.click(screen.getByTestId('selection-open'));
    fireEvent.click(screen.getByTestId('preview-close'));
    expect(screen.queryByTestId('preview-dialog')).not.toBeInTheDocument();
  });

  it('downloads from inside the preview dialog via the same download handler', async () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    fireEvent.click(screen.getByTestId('selection-open'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('preview-download'));
    });
    expect(mockDownloadResource).toHaveBeenCalledWith(
      'https://alice.example/files/notes/binary',
      'Game design',
      mockSolidFetch,
    );
  });

  it('downloads the selected binary via downloadResource', async () => {
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('selection-download'));
    });
    expect(mockDownloadResource).toHaveBeenCalledWith(
      'https://alice.example/files/notes/binary',
      'Game design',
      mockSolidFetch,
    );
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('surfaces a toast when downloadResource fails', async () => {
    mockDownloadResource.mockResolvedValueOnce({ ok: false, reason: '404 Not Found' });
    render(<SharedView />);
    fireEvent.click(screen.getByTestId('select-entry'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('selection-download'));
    });
    expect(mockShowError).toHaveBeenCalledWith(
      expect.stringContaining('404 Not Found'),
    );
  });

  describe('folders', () => {
    const folderParam = () => new URLSearchParams(window.location.search).get('shared-folder');

    it('offers no Download for a folder, and opens it in the view instead of the preview', () => {
      render(<SharedView />);
      fireEvent.click(screen.getByTestId('select-entry'));
      expect(screen.getByTestId('shared-selection-toolbar').getAttribute('data-can-download')).toBe('true');
      fireEvent.click(screen.getByTestId('select-entry'));
      fireEvent.click(screen.getByTestId('select-folder'));
      expect(screen.getByTestId('shared-selection-toolbar').getAttribute('data-can-download')).toBe('false');
      fireEvent.click(screen.getByTestId('selection-open'));
      expect(screen.queryByTestId('preview-dialog')).not.toBeInTheDocument();
      expect(folderParam()).toBe('https://alice.example/trips/');
      expect(screen.getByTestId('shared-body').getAttribute('data-folder-uri')).toBe('https://alice.example/trips/');
      // Opening leaves the selection, so the toolbar is back.
      expect(screen.getByTestId('shared-toolbar')).toBeInTheDocument();
    });

    it('downloads nothing for a folder', async () => {
      render(<SharedView />);
      fireEvent.click(screen.getByTestId('select-folder'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('selection-download'));
      });
      expect(mockDownloadResource).not.toHaveBeenCalled();
    });

    it('opens a folder row on a double click, and ignores a row that is no folder', () => {
      render(<SharedView />);
      fireEvent.click(screen.getByTestId('double-click-file'));
      expect(folderParam()).toBeNull();
      fireEvent.click(screen.getByTestId('double-click-folder'));
      expect(folderParam()).toBe('https://alice.example/trips/');
    });

    it('shows the folder the address names, and goes back to the top through the path', () => {
      window.history.replaceState({}, '', `/?view=shared&shared-folder=${encodeURIComponent('https://alice.example/trips/')}`);
      render(<SharedView />);
      expect(screen.getByTestId('shared-body').getAttribute('data-folder-uri')).toBe('https://alice.example/trips/');
      fireEvent.click(screen.getByTestId('navigate-top'));
      expect(folderParam()).toBeNull();
      expect(screen.getByTestId('shared-body').getAttribute('data-folder-uri')).toBe('');
    });

    it('lets go of a picked type when a folder is opened or left, since the chips follow the rows listed', () => {
      render(<SharedView />);
      const filters = () => lastToolbarProps?.filters as { selectedClasses: ReadonlySet<string>; toggleClass: (id: string) => void };
      act(() => filters().toggleClass('http://schema.org/ImageObject'));
      expect(filters().selectedClasses.size).toBe(1);
      fireEvent.click(screen.getByTestId('double-click-folder'));
      expect(filters().selectedClasses.size).toBe(0);
      act(() => filters().toggleClass('http://schema.org/ImageObject'));
      fireEvent.click(screen.getByTestId('navigate-top'));
      expect(filters().selectedClasses.size).toBe(0);
    });

    it('passes the reported path on only for the open folder', () => {
      render(<SharedView />);
      fireEvent.click(screen.getByTestId('report-trail'));
      expect(screen.getByTestId('shared-body').getAttribute('data-trail')).toBe('[]');
      fireEvent.click(screen.getByTestId('double-click-folder'));
      expect(JSON.parse(screen.getByTestId('shared-body').getAttribute('data-trail') ?? '')).toEqual([
        { uri: 'https://alice.example/trips/', title: 'Trips' },
      ]);
    });

    it('opens either tab at its top, also the one already open', () => {
      window.history.replaceState({}, '', `/?view=shared&shared-folder=${encodeURIComponent('https://alice.example/trips/')}`);
      render(<SharedView />);
      fireEvent.click(screen.getByTestId('select-by-you'));
      expect(folderParam()).toBeNull();
      expect(screen.getByTestId('shared-body').getAttribute('data-folder-uri')).toBe('');
      act(() => (lastToolbarProps?.onTabChange as (next: string) => void)('with-you'));
      fireEvent.click(screen.getByTestId('double-click-folder'));
      expect(folderParam()).toBe('https://alice.example/trips/');
      act(() => (lastToolbarProps?.onTabChange as (next: string) => void)('with-you'));
      expect(folderParam()).toBeNull();
    });

    it('shows no folder of a contact on the By-you tab, and opens an own folder there in My Files', () => {
      window.history.replaceState({}, '', `/?view=shared&shared-folder=${encodeURIComponent('https://alice.example/trips/')}`);
      const onOpenOwnFolder = vi.fn();
      render(<SharedView onOpenOwnFolder={onOpenOwnFolder} />);
      fireEvent.click(screen.getByTestId('select-by-you'));
      fireEvent.click(screen.getByTestId('select-folder'));
      fireEvent.click(screen.getByTestId('selection-open'));
      expect(onOpenOwnFolder).toHaveBeenCalledWith('https://alice.example/trips/');
      expect(folderParam()).toBeNull();
      expect(screen.getByTestId('shared-body').getAttribute('data-folder-uri')).toBe('');
      expect(screen.getByTestId('shared-toolbar')).toBeInTheDocument();
    });

    it('does nothing for an own folder without onOpenOwnFolder', () => {
      render(<SharedView />);
      fireEvent.click(screen.getByTestId('select-by-you'));
      fireEvent.click(screen.getByTestId('double-click-folder'));
      expect(folderParam()).toBeNull();
    });
  });
});
