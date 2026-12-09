/**
 * Renders the preview element for a file card: image, video, audio, or an
 * inline document frame.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from "react";
import type { PreviewKind } from "@/features/file-explorer/services/previewSource";

/**
 * Props for {@link FileMediaPreview}.
 */
type FileMediaPreviewProps = {
  /** Object URL of the file, built by `createPreviewSource`. */
  previewUrl: string;
  /** The element `previewUrl` was built for; comes from the same `createPreviewSource` call. */
  kind: PreviewKind;
  /** Accessible label and frame title; falls back to "Preview". */
  name?: string;
};

/**
 * Renders the preview element for the given kind.
 * Supports images, videos, audio, PDFs, and text files.
 *
 * @remarks
 * The two frames differ on purpose:
 *
 * - Text is shown in a frame with an empty `sandbox`: no script, and an
 *   origin of its own. The app does not reach into it; its colors come
 *   from the stylesheet rules for `.file-card__preview--text`.
 * - PDF is shown in a frame without `sandbox`, because the PDF viewer
 *   built into Chromium does not load in a sandboxed frame at all. What
 *   keeps that frame safe is its source: `createPreviewSource` types the
 *   bytes of a `pdf` preview as `application/pdf` and nothing else.
 *
 * @public
 */
export const FileMediaPreview: FunctionComponent<FileMediaPreviewProps> = ({
  previewUrl,
  kind,
  name,
}) => {
  const previewLabel = name ?? "Preview";

  if (kind === "image")
    return (
      <img
        className="file-card__preview"
        src={previewUrl}
        alt={previewLabel}
        decoding="async"
        loading="lazy"
      />
    );
  if (kind === "video")
    return (
      <video
        className="file-card__preview"
        src={previewUrl}
        controls
        preload="metadata"
      />
    );
  if (kind === "audio")
    return (
      <audio
        className="file-card__preview--audio"
        src={previewUrl}
        controls
        preload="metadata"
      />
    );
  if (kind === "text")
    return (
      <iframe
        className="file-card__preview--doc file-card__preview--text"
        src={previewUrl}
        title={previewLabel}
        sandbox=""
      />
    );
  if (kind === "pdf")
    return (
      <iframe
        className="file-card__preview--doc"
        src={previewUrl}
        title={previewLabel}
      />
    );
  return null;
};
