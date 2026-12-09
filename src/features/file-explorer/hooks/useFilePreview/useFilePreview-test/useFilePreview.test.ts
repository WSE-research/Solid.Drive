import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useFilePreview } from '../useFilePreview-file/useFilePreview';

const mockBlob = new Blob(['test'], { type: 'image/png' });
const mockBinaryResource = {
  isBinary: () => true,
  getBlob: () => mockBlob,
};
const mockNonBinaryResource = {};
let mockResource: Record<string, unknown> = mockNonBinaryResource;

vi.mock('@ldo/solid-react', () => ({
  useResource: () => mockResource,
}));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isBinary: (res: unknown) => res != null && typeof (res as Record<string, unknown>).isBinary === 'function',
}));

// Save originals so they can be restored after each test
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

/** Media type of the blob the hook last handed to URL.createObjectURL. */
const typeOfCreatedBlob = (): string => {
  const calls = vi.mocked(URL.createObjectURL).mock.calls;
  return (calls[calls.length - 1][0] as Blob).type;
};

describe('useFilePreview', () => {
  beforeEach(() => {
    mockResource = mockNonBinaryResource;
    URL.createObjectURL = vi.fn(() => 'blob:http://localhost/fake-id');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    // Restore originals, falling back to no-op so deferred React passive
    // effect cleanup never encounters a non-function value in jsdom.
    URL.createObjectURL = originalCreateObjectURL ?? ((() => '') as typeof URL.createObjectURL);
    URL.revokeObjectURL = originalRevokeObjectURL ?? (() => {});
  });

  it('returns undefined previewUrl when resource is not binary', () => {
    mockResource = mockNonBinaryResource;
    const { result } = renderHook(() => useFilePreview('https://pod.example/file.png'));
    expect(result.current.previewUrl).toBeUndefined();
  });

  it('returns a blob URL and the element to show it in when resource is binary', () => {
    mockResource = mockBinaryResource;
    const { result } = renderHook(() => useFilePreview('https://pod.example/file.png', 'image/png'));
    expect(result.current.previewUrl).toBe('blob:http://localhost/fake-id');
    expect(result.current.previewKind).toBe('image');
    expect(typeOfCreatedBlob()).toBe('image/png');
  });

  it('reports no preview kind while there is no blob URL', () => {
    mockResource = mockNonBinaryResource;
    const { result } = renderHook(() => useFilePreview('https://pod.example/file.png', 'image/png'));
    expect(result.current.previewKind).toBe('none');
  });

  it.each([
    ['text/plain', 'text', 'text/plain;charset=utf-8'],
    ['application/pdf', 'pdf', 'application/pdf'],
    ['text/html', 'text', 'text/plain;charset=utf-8'],
    [undefined, 'none', 'application/octet-stream'],
  ] as const)(
    'types the bytes by the declared type %j and never by the type the server sent',
    (declared, kind, blobType) => {
      // The server answers with HTML, whatever the catalog row says.
      mockResource = {
        isBinary: () => true,
        getBlob: () => new Blob(['<script>parent.document.title="ran"</script>'], { type: 'text/html' }),
      };
      const { result } = renderHook(() => useFilePreview('https://pod.example/notes.txt', declared));
      expect(result.current.previewKind).toBe(kind);
      expect(typeOfCreatedBlob()).toBe(blobType);
    },
  );

  it('still returns a URL for a file without a preview, typed as plain binary, for the download link', () => {
    mockResource = mockBinaryResource;
    const { result } = renderHook(() => useFilePreview('https://pod.example/archive.zip', 'application/zip'));
    expect(result.current.previewUrl).toBe('blob:http://localhost/fake-id');
    expect(result.current.previewKind).toBe('none');
    expect(typeOfCreatedBlob()).toBe('application/octet-stream');
  });

  it('builds a new URL and revokes the old one when the declared type becomes known', () => {
    mockResource = mockBinaryResource;
    vi.mocked(URL.createObjectURL)
      .mockReturnValueOnce('blob:http://localhost/first')
      .mockReturnValueOnce('blob:http://localhost/second');
    const { result, rerender } = renderHook(
      ({ mediaType }: { mediaType: string | undefined }) => useFilePreview('https://pod.example/file.png', mediaType),
      { initialProps: { mediaType: undefined as string | undefined } },
    );
    expect(result.current.previewKind).toBe('none');

    rerender({ mediaType: 'image/png' });

    expect(result.current.previewUrl).toBe('blob:http://localhost/second');
    expect(result.current.previewKind).toBe('image');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/first');
  });

  it('returns undefined previewUrl when binaryUri is undefined', () => {
    mockResource = undefined as unknown as Record<string, unknown>;
    const { result } = renderHook(() => useFilePreview(undefined));
    expect(result.current.previewUrl).toBeUndefined();
  });

  it('revokes the blob URL on unmount to prevent memory leaks', () => {
    mockResource = mockBinaryResource;
    const { unmount } = renderHook(() => useFilePreview('https://pod.example/file.png'));
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/fake-id');
  });

  it('does not revoke URL on unmount when previewUrl is undefined', () => {
    mockResource = mockNonBinaryResource;
    const { unmount } = renderHook(() => useFilePreview('https://pod.example/file.png'));
    unmount();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });
});
