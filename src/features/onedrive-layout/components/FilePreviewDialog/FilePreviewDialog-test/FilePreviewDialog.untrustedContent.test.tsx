/**
 * The preview dialog shows files from other people's Pods. Both things a
 * browser could go by are theirs: the media type the catalog row declares
 * and the `Content-Type` their server sends with the bytes. These tests
 * render the real dialog with the real preview element and hold that
 * neither can make the app show the bytes as a document with script.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(_key: string, fallback?: string) => fallback ?? _key],
}));

import { FilePreviewDialog } from '../FilePreviewDialog-file/FilePreviewDialog';
import en from '@/app/locales/en.json';
import de from '@/app/locales/de.json';

const SCRIPT = "<script>parent.document.title='ran'</script>";

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
let handedOver: Blob[];

/** A server that answers every request with `body`, labelled `contentType`. */
const serverSending = (contentType: string, body = SCRIPT) =>
  vi.fn(async () => new Response(body, { status: 200, headers: { 'Content-Type': contentType } })) as unknown as typeof fetch;

const openDialog = (declaredMediaType: string, solidFetch: typeof fetch) =>
  render(
    <FilePreviewDialog
      open
      onOpenChange={() => {}}
      binaryUri="https://other.example/files/notes"
      title="notes"
      mediaType={declaredMediaType}
      solidFetch={solidFetch}
      onDownload={() => {}}
    />,
  );

const whenLoaded = () => waitFor(() => expect(handedOver).toHaveLength(1));

describe('FilePreviewDialog with content the app does not control', () => {
  beforeEach(() => {
    handedOver = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      handedOver.push(blob);
      return 'blob:https://app.example/1234';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('shows a file declared as text in a sandboxed frame as plain text, although the server sends HTML', async () => {
    openDialog('text/plain', serverSending('text/html'));
    await whenLoaded();

    const frame = document.querySelector('iframe');
    expect(handedOver[0].type).toBe('text/plain;charset=utf-8');
    expect(frame?.getAttribute('src')).toBe('blob:https://app.example/1234');
    expect(frame?.getAttribute('sandbox')).toBe('');
  });

  it.each(['text/html', 'TEXT/HTML; charset=utf-8', 'text/xml'])(
    'shows a file declared as %s in a sandboxed frame as plain text',
    async (declared) => {
      openDialog(declared, serverSending('text/html'));
      await whenLoaded();

      expect(handedOver[0].type).toBe('text/plain;charset=utf-8');
      expect(document.querySelector('iframe')?.getAttribute('sandbox')).toBe('');
    },
  );

  it('types a file declared as PDF as exactly application/pdf, although the server sends HTML', async () => {
    openDialog('application/pdf', serverSending('text/html'));
    await whenLoaded();

    // This frame stays unsandboxed for the browser's PDF viewer, so its
    // bytes must never be typed as anything a browser renders as a page.
    expect(handedOver[0].type).toBe('application/pdf');
    expect(document.querySelector('iframe')?.hasAttribute('sandbox')).toBe(false);
  });

  it.each(['image/svg+xml', 'application/xhtml+xml', 'application/xml', 'application/zip', ''])(
    'shows no frame and no image for a file declared as %j, and says that it can be downloaded',
    async (declared) => {
      openDialog(declared, serverSending(declared || 'text/html'));
      await whenLoaded();

      expect(handedOver[0].type).toBe('application/octet-stream');
      expect(document.querySelector('iframe')).toBeNull();
      expect(document.querySelector('img')).toBeNull();
      expect(screen.getByText('This file type cannot be previewed. Download the file to open it.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    },
  );

  it('shows a file declared as an image in an image element, typed as that image type, although the server sends HTML', async () => {
    openDialog('image/png', serverSending('text/html'));
    await whenLoaded();

    expect(handedOver[0].type).toBe('image/png');
    expect(document.querySelector('img')?.getAttribute('src')).toBe('blob:https://app.example/1234');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it.each([
    ['text/plain', 'text/html'],
    ['text/plain', 'application/xhtml+xml'],
    ['text/plain', 'image/svg+xml'],
    ['application/pdf', 'image/svg+xml'],
    ['image/png', 'image/svg+xml'],
    ['video/mp4', 'text/html'],
    ['audio/mpeg', 'text/html'],
    ['application/octet-stream', 'text/html'],
  ])('never passes on the Content-Type of the server (declared %s, served %s)', async (declared, servedType) => {
    openDialog(declared, serverSending(servedType));
    await whenLoaded();

    expect(handedOver[0].type).not.toBe(servedType);
  });

  it('keeps the bytes of the file unchanged', async () => {
    openDialog('text/plain', serverSending('text/html', 'the content of the file'));
    await whenLoaded();

    expect(await handedOver[0].text()).toBe('the content of the file');
  });

  it.each([
    ['en', en],
    ['de', de],
  ])('has the notice for a file without a preview in %s.json', (_language, locale) => {
    expect(locale.oneDriveLayout.preview.unavailable.length).toBeGreaterThan(0);
  });
});
