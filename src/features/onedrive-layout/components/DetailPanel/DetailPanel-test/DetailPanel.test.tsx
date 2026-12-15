import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DetailPanel } from '../DetailPanel-file/DetailPanel';

vi.mock('react-i18next', () => ({
  useTranslation: () => [
    (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key),
  ],
}));

vi.mock('../EditableDescription', () => ({
  EditableDescription: ({
    initial,
    metadataUri,
    catalogUri,
    catalogEntryUri,
  }: {
    initial: string | undefined;
    metadataUri: string;
    catalogUri: string | undefined;
    catalogEntryUri: string | undefined;
  }) => (
    <div
      data-testid="mock-editable-description"
      data-initial={initial ?? ''}
      data-metadata-uri={metadataUri}
      data-catalog-uri={catalogUri ?? ''}
      data-catalog-entry-uri={catalogEntryUri ?? ''}
    />
  ),
}));

vi.mock('../HasAccessRow', () => ({
  HasAccessRow: ({ uri }: { uri: string }) => (
    <div data-testid="mock-has-access-row" data-uri={uri} />
  ),
}));

let mockPreviewUrl: string | undefined;
let mockPreviewCalls: Array<string | undefined> = [];
let mockPreviewMediaTypes: Array<string | null | undefined> = [];
// The hook is replaced, its decision is not: the element comes from the
// real planPreview, as it does in the app.
vi.mock('@/features/file-explorer', async () => {
  const { planPreview } = await vi.importActual<
    typeof import('@/features/file-explorer/services/previewSource')
  >('@/features/file-explorer/services/previewSource');
  return {
    useFilePreview: (uri: string | undefined, mediaType?: string | null) => {
      mockPreviewCalls.push(uri);
      mockPreviewMediaTypes.push(mediaType);
      return {
        previewUrl: mockPreviewUrl,
        previewKind: mockPreviewUrl ? planPreview(mediaType).kind : 'none',
      };
    },
  };
});

let mockResource: unknown = null;
vi.mock('@ldo/solid-react', () => ({
  useResource: () => mockResource,
}));

let mockIsContainer: (entry: unknown) => boolean = () => false;
vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isSolidContainer: (entry: unknown) => mockIsContainer(entry),
}));

const fileSelected = {
  kind: 'file' as const,
  uri: 'https://pod/app/report/',
  name: 'report.pdf',
};

const folderSelected = {
  kind: 'folder' as const,
  uri: 'https://pod/app/docs/',
  name: 'docs',
};

const fileDetails = {
  kind: 'file' as const,
  uri: 'https://pod/app/report/',
  name: 'report.pdf',
  metadataUri: 'https://pod/app/report/index.ttl',
  catalogEntryUri: 'https://pod/app/report/index.ttl',
  binaryUri: undefined,
  description: undefined,
  mediaType: 'application/pdf',
  conformsTo: undefined,
  byteSize: 12345,
  modified: '2026-04-01T00:00:00Z',
  created: undefined,
  rowRefusal: null,
};

const folderDetails = {
  kind: 'folder' as const,
  uri: 'https://pod/app/docs/',
  name: 'docs',
  itemCount: 4,
  modified: undefined,
};

describe('DetailPanel', () => {
  it('is aria-hidden when closed', () => {
    const { container } = render(
      <DetailPanel
        open={false}
        selected={null}
        details={null}
        onClose={vi.fn()}
      />,
    );
    expect(container.querySelector('detail-panel')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
  });

  it('is visible when open is true', () => {
    const { container } = render(
      <DetailPanel
        open
        selected={null}
        details={null}
        onClose={vi.fn()}
      />,
    );
    expect(container.querySelector('detail-panel')).toHaveAttribute(
      'aria-hidden',
      'false',
    );
  });

  it('shows the empty hint when nothing is selected', () => {
    render(
      <DetailPanel open selected={null} details={null} onClose={vi.fn()} />,
    );
    expect(screen.getByText(/select an item/i)).toBeInTheDocument();
  });

  it('renders the file name when a file is selected', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={fileDetails}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'report.pdf' }),
    ).toBeInTheDocument();
  });

  it('Close button forwards onClose', () => {
    const onClose = vi.fn();
    render(
      <DetailPanel
        open
        selected={folderSelected}
        details={folderDetails}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows the More details divider when a file is selected', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={fileDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/more details/i)).toBeInTheDocument();
  });

  it('renders the Type row with the mediaType for files', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={fileDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('application/pdf')).toBeInTheDocument();
  });

  it('renders the Items count for folders instead of file size', () => {
    render(
      <DetailPanel
        open
        selected={folderSelected}
        details={folderDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('4')).toBeInTheDocument();
  });

  it('does not render the Type row for folders', () => {
    render(
      <DetailPanel
        open
        selected={folderSelected}
        details={folderDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/^type$/i)).not.toBeInTheDocument();
  });

  it('renders the EditableDescription only for files', () => {
    const { rerender } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={fileDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('mock-editable-description')).toBeInTheDocument();
    rerender(
      <DetailPanel
        open
        selected={folderSelected}
        details={folderDetails}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId('mock-editable-description'),
    ).not.toBeInTheDocument();
  });

  it('offers no description field for a file without a catalog row, which has no index.ttl to hold one', () => {
    const plainFile = { kind: 'file' as const, uri: 'https://pod/notes/todo.txt', name: 'todo.txt' };
    render(
      <DetailPanel
        open
        selected={plainFile}
        details={{ ...fileDetails, uri: plainFile.uri, name: plainFile.name, metadataUri: undefined, mediaType: undefined, byteSize: undefined }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('mock-editable-description')).not.toBeInTheDocument();
  });

  it('says why a row that points at the profile is not acted on, and offers no description field', () => {
    const profileHit = { kind: 'file' as const, uri: 'https://pod/profile/card', name: 'card' };
    render(
      <DetailPanel
        open
        selected={profileHit}
        details={{ ...fileDetails, uri: profileHit.uri, name: profileHit.name, metadataUri: undefined, rowRefusal: 'profile' }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('note')).toHaveTextContent('catalogRowTarget.detailsNotice');
    expect(screen.queryByTestId('mock-editable-description')).not.toBeInTheDocument();
  });

  it('shows no notice for a file whose row stands for it', () => {
    render(<DetailPanel open selected={fileSelected} details={fileDetails} onClose={vi.fn()} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('renders HasAccessRow for both files and folders', () => {
    const { rerender } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={fileDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('mock-has-access-row')).toHaveAttribute(
      'data-uri',
      'https://pod/app/report/',
    );
    rerender(
      <DetailPanel
        open
        selected={folderSelected}
        details={folderDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('mock-has-access-row')).toHaveAttribute(
      'data-uri',
      'https://pod/app/docs/',
    );
  });

  it('passes the description through to EditableDescription', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, description: 'The Q1 report' }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId('mock-editable-description')).toHaveAttribute(
      'data-initial',
      'The Q1 report',
    );
  });

  it('has the description saved to the catalog row it was read from', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, catalogEntryUri: 'https://pod/app/report/index.ttl' }}
        catalogUri="https://pod/catalog.ttl"
        onClose={vi.fn()}
      />,
    );
    const editor = screen.getByTestId('mock-editable-description');
    expect(editor).toHaveAttribute('data-catalog-uri', 'https://pod/catalog.ttl');
    expect(editor).toHaveAttribute('data-catalog-entry-uri', 'https://pod/app/report/index.ttl');
    expect(editor).toHaveAttribute('data-metadata-uri', 'https://pod/app/report/index.ttl');
  });

  it('renders the Pod URI row with the resource URI', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={fileDetails}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('https://pod/app/report/')).toBeInTheDocument();
  });

  it('renders the Created row when details.created is set', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, created: '2026-01-15T00:00:00Z' }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/created/i)).toBeInTheDocument();
  });

  it('renders an <img> preview for image files when a previewUrl is available', () => {
    mockPreviewUrl = 'blob:preview-image';
    const { container } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'image/png', name: 'pic.png' }}
        onClose={vi.fn()}
      />,
    );
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('blob:preview-image');
    mockPreviewUrl = undefined;
  });

  it('renders an <iframe> preview for PDF documents when a previewUrl is available', () => {
    mockPreviewUrl = 'blob:preview-pdf';
    const { container } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'application/pdf' }}
        onClose={vi.fn()}
      />,
    );
    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('src')).toBe('blob:preview-pdf');
    // The browser's PDF viewer does not load in a sandboxed frame.
    expect(iframe?.hasAttribute('sandbox')).toBe(false);
    expect(container.querySelector('[data-preview-kind="document"]')).not.toBeNull();
    mockPreviewUrl = undefined;
  });

  it.each(['text/plain', 'text/markdown', 'text/html', 'text/xml'])(
    'renders a %s file in a frame that allows neither script nor access to the app',
    (mediaType) => {
      mockPreviewUrl = 'blob:preview-text';
      const { container } = render(
        <DetailPanel
          open
          selected={fileSelected}
          details={{ ...fileDetails, mediaType, name: 'notes' }}
          onClose={vi.fn()}
        />,
      );
      const iframe = container.querySelector('iframe');
      expect(iframe?.getAttribute('src')).toBe('blob:preview-text');
      expect(iframe?.getAttribute('sandbox')).toBe('');
      expect(container.querySelector('[data-preview-kind="document"]')).not.toBeNull();
      mockPreviewUrl = undefined;
    },
  );

  it.each(['image/svg+xml', 'application/xhtml+xml', 'application/xml'])(
    'shows the icon and no frame or image for a %s file',
    (mediaType) => {
      mockPreviewUrl = 'blob:preview-scriptable';
      const { container } = render(
        <DetailPanel
          open
          selected={fileSelected}
          details={{ ...fileDetails, mediaType, name: 'drawing' }}
          onClose={vi.fn()}
        />,
      );
      expect(container.querySelector('iframe')).toBeNull();
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('[data-preview-kind="icon"]')).not.toBeNull();
      mockPreviewUrl = undefined;
    },
  );

  it('asks the preview hook for a URL typed by the declared media type of the file', () => {
    mockPreviewUrl = undefined;
    mockPreviewMediaTypes = [];
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'text/plain' }}
        onClose={vi.fn()}
      />,
    );
    expect(mockPreviewMediaTypes).toContain('text/plain');
  });

  it('renders a <video> preview for video files when a previewUrl is available', () => {
    mockPreviewUrl = 'blob:preview-video';
    const { container } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'video/mp4' }}
        onClose={vi.fn()}
      />,
    );
    expect(container.querySelector('video')).not.toBeNull();
    mockPreviewUrl = undefined;
  });

  it('renders an <audio> preview for audio files when a previewUrl is available', () => {
    mockPreviewUrl = 'blob:preview-audio';
    const { container } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'audio/mpeg' }}
        onClose={vi.fn()}
      />,
    );
    expect(container.querySelector('audio')).not.toBeNull();
    mockPreviewUrl = undefined;
  });

  it('falls back to icon thumbnail when previewUrl is available but mediaType is unsupported', () => {
    mockPreviewUrl = 'blob:preview-archive';
    const { container } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'application/zip' }}
        onClose={vi.fn()}
      />,
    );
    // No media element; should show the icon thumbnail instead
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('audio')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(
      container.querySelector('[data-preview-kind="icon"]'),
    ).not.toBeNull();
    mockPreviewUrl = undefined;
  });

  it('shows icon thumbnail when previewUrl is absent (no container resource)', () => {
    mockPreviewUrl = undefined;
    const { container } = render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'image/png' }}
        onClose={vi.fn()}
      />,
    );
    // useResource returns null → isSolidContainer returns false → binaryUri is undefined
    expect(container.querySelector('img')).toBeNull();
    expect(
      container.querySelector('[data-preview-kind="icon"]'),
    ).not.toBeNull();
  });

  it('uses details.binaryUri directly when the catalog already knows it (no container scan)', () => {
    mockPreviewUrl = 'blob:preview-direct';
    mockPreviewCalls = [];
    mockResource = null;
    mockIsContainer = () => false;
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{
          ...fileDetails,
          mediaType: 'image/png',
          binaryUri: 'https://pod/app/report/photo.png',
        }}
        onClose={vi.fn()}
      />,
    );
    expect(mockPreviewCalls).toContain('https://pod/app/report/photo.png');
    mockPreviewUrl = undefined;
  });

  it('renders the Type row with the empty-cell placeholder when mediaType is missing', () => {
    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: undefined }}
        onClose={vi.fn()}
      />,
    );
    // No mediaType, no preview kind, no preview element.
    expect(screen.queryByText('application/pdf')).not.toBeInTheDocument();
  });

  it('falls back to a container scan when binaryUri is missing and picks the non-index leaf', () => {
    mockPreviewUrl = 'blob:preview-scanned';
    mockPreviewCalls = [];
    const binaryChild = { uri: 'https://pod/app/report/photo.png' };
    const indexChild = { uri: 'https://pod/app/report/index.ttl' };
    mockResource = {
      uri: 'https://pod/app/report/',
      children: () => [binaryChild, indexChild],
    };
    mockIsContainer = (entry: unknown) => {
      if (entry === binaryChild || entry === indexChild) return false;
      return entry === mockResource;
    };

    render(
      <DetailPanel
        open
        selected={fileSelected}
        details={{ ...fileDetails, mediaType: 'image/png', binaryUri: undefined }}
        onClose={vi.fn()}
      />,
    );

    expect(mockPreviewCalls).toContain('https://pod/app/report/photo.png');

    mockPreviewUrl = undefined;
    mockResource = null;
    mockIsContainer = () => false;
  });
});
