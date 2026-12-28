import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { SharedFilters as SharedFiltersState } from '@/features/onedrive-layout/hooks/useSharedFilters';

let lastTableProps: Record<string, unknown> | undefined;
vi.mock('@/features/onedrive-layout/components/views/SharedView/SharedView-file/SharedFilesTable', () => ({
  SharedFilesTable: (props: Record<string, unknown>) => {
    lastTableProps = props;
    return (
      <div
        data-testid="files-table"
        data-direction={String(props.direction)}
        data-count={(props.contacts as string[]).length}
      />
    );
  },
}));

vi.mock('@/features/onedrive-layout/components/views/SharedView/SharedView-file/SharedFolderBreadcrumb', () => ({
  SharedFolderBreadcrumb: (props: Record<string, unknown>) => (
    <nav data-testid="folder-breadcrumb" data-folder-uri={String(props.folderUri)} data-trail={JSON.stringify(props.trail)} />
  ),
}));

import { SharedBody } from '../SharedView-file/SharedBody';

const filtersStub = (): SharedFiltersState => ({
  selectedClasses: new Set(),
  toggleClass: vi.fn(),
  resetClasses: vi.fn(),
  personQuery: '',
  setPersonQuery: vi.fn(),
  isActive: false,
  matchesEntry: () => true,
  matchesContact: () => true,
});

beforeEach(() => {
  lastTableProps = undefined;
});

describe('SharedBody', () => {
  it('renders SharedFilesTable with direction=with-you on the with-you tab', () => {
    render(
      <SharedBody
        tab="with-you"
        contacts={['https://alice/me']}
        viewerWebId="https://owner/me"
        filters={filtersStub()}
        chips={[]}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByTestId('files-table').getAttribute('data-direction')).toBe('with-you');
  });

  it('renders SharedFilesTable with direction=by-you on the by-you tab', () => {
    render(
      <SharedBody
        tab="by-you"
        contacts={['https://alice/me']}
        viewerWebId="https://owner/me"
        filters={filtersStub()}
        chips={[]}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByTestId('files-table').getAttribute('data-direction')).toBe('by-you');
  });

  it('forwards contacts, viewerWebId, filters, chips, onObserve and selection wiring to the table', () => {
    const filters = filtersStub();
    const onObserve = vi.fn();
    const onSelect = vi.fn();
    render(
      <SharedBody
        tab="with-you"
        contacts={['https://alice/me', 'https://bob/me']}
        viewerWebId="https://owner/me"
        filters={filters}
        chips={[]}
        onObserve={onObserve}
        selectedEntryUri="https://alice/me/files/notes/index.ttl"
        onSelect={onSelect}
      />,
    );
    expect(lastTableProps?.contacts).toEqual(['https://alice/me', 'https://bob/me']);
    expect(lastTableProps?.viewerWebId).toBe('https://owner/me');
    expect(lastTableProps?.filters).toBe(filters);
    expect(lastTableProps?.onObserve).toBe(onObserve);
    expect(lastTableProps?.selectedEntryUri).toBe(
      'https://alice/me/files/notes/index.ttl',
    );
    expect(lastTableProps?.onSelect).toBe(onSelect);
  });

  it('shows the path above the table and passes the open folder on, with a folder open', () => {
    const onOpenFolder = vi.fn();
    const onFolderTrail = vi.fn();
    render(
      <SharedBody
        tab="with-you"
        contacts={['https://alice/me']}
        viewerWebId="https://owner/me"
        filters={filtersStub()}
        chips={[]}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
        folderUri="https://alice/trips/"
        folderTrail={[{ uri: 'https://alice/trips/', title: 'Trips' }]}
        onNavigateFolder={vi.fn()}
        onOpenFolder={onOpenFolder}
        onFolderTrail={onFolderTrail}
      />,
    );
    const breadcrumb = screen.getByTestId('folder-breadcrumb');
    expect(breadcrumb.getAttribute('data-folder-uri')).toBe('https://alice/trips/');
    expect(JSON.parse(breadcrumb.getAttribute('data-trail') ?? '')).toEqual([{ uri: 'https://alice/trips/', title: 'Trips' }]);
    expect(breadcrumb.compareDocumentPosition(screen.getByTestId('files-table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lastTableProps?.folderUri).toBe('https://alice/trips/');
    expect(lastTableProps?.onOpenFolder).toBe(onOpenFolder);
    expect(lastTableProps?.onFolderTrail).toBe(onFolderTrail);
  });

  it('shows no path at the top, and an empty one while the path is not known', () => {
    const { rerender } = render(
      <SharedBody
        tab="with-you"
        contacts={['https://alice/me']}
        viewerWebId="https://owner/me"
        filters={filtersStub()}
        chips={[]}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
        onNavigateFolder={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('folder-breadcrumb')).not.toBeInTheDocument();
    rerender(
      <SharedBody
        tab="with-you"
        contacts={['https://alice/me']}
        viewerWebId="https://owner/me"
        filters={filtersStub()}
        chips={[]}
        onObserve={vi.fn()}
        onSelect={vi.fn()}
        folderUri="https://alice/trips/"
        onNavigateFolder={vi.fn()}
      />,
    );
    expect(screen.getByTestId('folder-breadcrumb').getAttribute('data-trail')).toBe('[]');
  });
});
