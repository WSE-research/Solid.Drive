import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CatalogEntry } from '@/types';

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, opts?: Record<string, unknown>) => {
      if (opts?.query !== undefined) return `${key}:${opts.query as string}`;
      if (opts?.count !== undefined) return `${key}:${opts.count as number}`;
      if (opts?.reason !== undefined) return `${key}:${opts.reason as string}`;
      return key;
    },
  ],
}));

vi.mock('@/features/file-explorer/components/FileCard', () => ({
  FileCard: ({ containerUri, catalogUri, catalogRow }: { containerUri: string; catalogUri: string; catalogRow?: { uri: string } }) => (
    <div data-testid="file-card" data-container={containerUri} data-catalog={catalogUri} data-row={catalogRow?.uri ?? ''} />
  ),
}));

import { SearchResults } from '../SearchResults-file/SearchResults';

const makeEntry = (uri: string, title = 'Untitled'): CatalogEntry => ({
  uri, conformsTo: '', title, description: '', modified: '',
  publisher: '', mediaType: 'application/pdf', byteSize: 0, accessURL: '',
});

const CATALOG_URI = 'https://pod.example/catalog.ttl';
const ROW_CONTEXT = { storageRootUri: 'https://pod.example/', webId: 'https://pod.example/profile/card#me', catalogUri: CATALOG_URI };
const REPORT_ENTRY_URI = 'https://pod.example/report/index.ttl';
const INVOICE_ENTRY_URI = 'https://pod.example/invoice/index.ttl';

describe('SearchResults', () => {
  it('renders the empty state with the query interpolated when results is empty', () => {
    render(<SearchResults query="report" results={[]} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    expect(screen.getByText('fileExplorer.searchNoResults:report')).toBeInTheDocument();
    expect(screen.queryAllByTestId('file-card')).toHaveLength(0);
  });

  it('renders one FileCard per hit with containerUri derived from the entry URI', () => {
    const matchingEntries = [
      makeEntry(REPORT_ENTRY_URI, 'Report'),
      makeEntry(INVOICE_ENTRY_URI, 'Invoice'),
    ];
    render(<SearchResults query="report" results={matchingEntries} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    const renderedCards = screen.getAllByTestId('file-card');
    expect(renderedCards).toHaveLength(2);
    expect(renderedCards[0]).toHaveAttribute('data-container', 'https://pod.example/report/');
    expect(renderedCards[0]).toHaveAttribute('data-catalog', CATALOG_URI);
    expect(renderedCards[1]).toHaveAttribute('data-container', 'https://pod.example/invoice/');
  });

  it('hands each file card its row, so that the card acts only on a container that holds that one file', () => {
    render(<SearchResults query="report" results={[makeEntry(REPORT_ENTRY_URI, 'Report')]} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    expect(screen.getByTestId('file-card')).toHaveAttribute('data-row', REPORT_ENTRY_URI);
  });

  it('shows a hit whose row stands for a folder as that folder, not as a row of another app', () => {
    render(<SearchResults query="docs" results={[makeEntry('https://pod.example/docs/', 'Docs')]} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    const card = screen.getByTestId('file-card');
    expect(card).toHaveAttribute('data-container', 'https://pod.example/docs/');
    // A folder row is no file row: the card acts on the folder as it is listed.
    expect(card).toHaveAttribute('data-row', '');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('renders the match count above the results', () => {
    const matchingEntries = [
      makeEntry(REPORT_ENTRY_URI, 'Report'),
      makeEntry(INVOICE_ENTRY_URI, 'Invoice'),
    ];
    render(<SearchResults query="report" results={matchingEntries} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    expect(screen.getByText('fileExplorer.searchMatchCount:2')).toBeInTheDocument();
  });

  it.each([
    ['a plain file in a folder', 'https://pod.example/private/diary.txt', 'catalogRowTarget.notInLayout'],
    ['the profile', 'https://pod.example/profile/card', 'catalogRowTarget.profile'],
  ])('offers no card, and so no action, for a row of another app for %s, and says why', (_label, rowUri, reason) => {
    render(<SearchResults query="x" results={[makeEntry(REPORT_ENTRY_URI, 'Report'), makeEntry(rowUri, 'Foreign')]} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    expect(screen.getAllByTestId('file-card')).toHaveLength(1);
    expect(screen.getByRole('note')).toHaveTextContent('Foreign');
    expect(screen.getByRole('note')).toHaveTextContent(`catalogRowTarget.detailsNotice:${reason}`);
  });

  it('names a refused row without a title by its URI', () => {
    render(<SearchResults query="x" results={[makeEntry('https://pod.example/private/diary.txt', '')]} catalogUri={CATALOG_URI} rowContext={ROW_CONTEXT} />);
    expect(screen.getByRole('note')).toHaveTextContent('https://pod.example/private/diary.txt');
  });
});
