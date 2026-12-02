import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FileMediaPreview } from '../FileCard-file/FileMediaPreview';

const previewUrl = 'blob:https://app.example/1234';

describe('FileMediaPreview', () => {
  it('renders an img for an image preview', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="image" name="pic.png" />
    );
    const img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img!.src).toContain(previewUrl);
    expect(img!.alt).toBe('pic.png');
    expect(img!.className).toBe('file-card__preview');
  });

  it('uses "Preview" alt when name is not provided for images', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="image" />
    );
    const img = container.querySelector('img');
    expect(img!.alt).toBe('Preview');
  });

  it('renders a video element for a video preview', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="video" name="clip.mp4" />
    );
    const video = container.querySelector('video');
    expect(video).toBeInTheDocument();
    expect(video!.src).toContain(previewUrl);
    expect(video!.hasAttribute('controls')).toBe(true);
    expect(video!.className).toBe('file-card__preview');
  });

  it('renders an audio element for an audio preview', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="audio" name="song.mp3" />
    );
    const audio = container.querySelector('audio');
    expect(audio).toBeInTheDocument();
    expect(audio!.src).toContain(previewUrl);
    expect(audio!.hasAttribute('controls')).toBe(true);
    expect(audio!.className).toBe('file-card__preview--audio');
  });

  it('renders an iframe for a PDF preview', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="pdf" name="doc.pdf" />
    );
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeInTheDocument();
    expect(iframe!.src).toContain(previewUrl);
    expect(iframe!.title).toBe('doc.pdf');
    expect(iframe!.className).toBe('file-card__preview--doc');
  });

  it('leaves the PDF frame unsandboxed, because the browser\'s PDF viewer does not load in a sandbox', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="pdf" name="doc.pdf" />
    );
    expect(container.querySelector('iframe')!.hasAttribute('sandbox')).toBe(false);
  });

  it('renders a text preview in a frame that allows neither script nor access to the app', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="text" name="readme.txt" />
    );
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeInTheDocument();
    expect(iframe!.src).toContain(previewUrl);
    expect(iframe!.title).toBe('readme.txt');
    // An empty sandbox attribute grants nothing: no allow-scripts, no allow-same-origin.
    expect(iframe!.getAttribute('sandbox')).toBe('');
    expect(iframe!.classList.contains('file-card__preview--doc')).toBe(true);
    expect(iframe!.classList.contains('file-card__preview--text')).toBe(true);
  });

  it('uses "Preview" title for iframe when name not provided', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="text" />
    );
    const iframe = container.querySelector('iframe');
    expect(iframe!.title).toBe('Preview');
  });

  it('renders nothing for a file without a preview', () => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind="none" name="archive.zip" />
    );
    expect(container.innerHTML).toBe('');
  });

  it.each(['text', 'pdf'] as const)('attaches no handler that reaches into the %s frame', (kind) => {
    const { container } = render(
      <FileMediaPreview previewUrl={previewUrl} kind={kind} name="doc" />
    );
    const iframe = container.querySelector('iframe')!;
    let touched = false;
    Object.defineProperty(iframe, 'contentDocument', {
      configurable: true,
      get() {
        touched = true;
        return null;
      },
    });
    iframe.dispatchEvent(new Event('load'));
    expect(touched).toBe(false);
  });
});
