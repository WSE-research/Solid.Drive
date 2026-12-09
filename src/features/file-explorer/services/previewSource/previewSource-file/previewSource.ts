/**
 * Decides how a file from a Pod may be shown inside the app, and builds
 * the object URL the preview element loads.
 *
 * @remarks
 * An object URL has the origin of the page that created it. A document
 * loaded from it in a frame, or opened from it in a tab, is a page of this
 * app: if the browser treats the bytes as HTML, XHTML, SVG or XML, any
 * script in them runs with the user's session. Which of these the browser
 * picks depends on the media type of the blob alone.
 *
 * So the app chooses that type itself, from the short list below, and
 * never passes on what the server sent with the bytes or what a catalog
 * row or metadata document claims beyond that list. The bytes may be
 * anything; with these types the worst a mismatch does is a preview that
 * does not render.
 *
 * @packageDocumentation
 */

import { CONTENT_TYPES, MIME_PREFIXES } from "@/config";

/**
 * How a file is shown: in an image, video or audio element, in a frame
 * with the browser's PDF viewer, in a frame as plain text, or not at all.
 *
 * @public
 */
export type PreviewKind = "image" | "video" | "audio" | "pdf" | "text" | "none";

/**
 * The element a file is shown in and the media type its bytes are given.
 *
 * @public
 */
export type PreviewPlan = {
  kind: PreviewKind;
  blobType: string;
};

/**
 * An object URL together with the element it was built for.
 *
 * @public
 */
export type PreviewSource = {
  url: string;
  kind: PreviewKind;
};

/**
 * Text is shown in a sandboxed frame. That frame has an origin of its own
 * and takes no encoding from the app's page, so without a charset the
 * browser falls back to windows-1252 and shows UTF-8 text with non-ASCII
 * characters as mojibake ("GrÃ¼ÃŸe" for "Grüße").
 */
const PLAIN_TEXT = "text/plain;charset=utf-8";
const SVG = "image/svg+xml";

/**
 * Image, video and audio types a preview blob may carry. A browser shows
 * each of them as a picture or a player, also when the URL is opened on
 * its own; none is a document that can run script.
 */
const MEDIA_BLOB_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "audio/aac",
  "audio/flac",
]);

const MEDIA_KINDS = [
  ["image", MIME_PREFIXES.IMAGE],
  ["video", MIME_PREFIXES.VIDEO],
  ["audio", MIME_PREFIXES.AUDIO],
] as const;

/** The media type without parameters, lower-cased: `Text/HTML; charset=utf-8` becomes `text/html`. */
function baseMediaType(mediaType: string | null | undefined): string {
  return (mediaType ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Chooses the preview element and the blob type for a file from the media
 * type its catalog row or metadata document declares.
 *
 * @remarks
 * - PDF: a frame with the browser's PDF viewer; the blob is exactly
 *   `application/pdf`.
 * - Any `text/…` type, HTML and XML included: a frame that shows the bytes
 *   as plain text; the blob is `text/plain;charset=utf-8`, whatever the
 *   subtype and the declared charset.
 * - Image, video, audio: the matching element; the blob keeps the declared
 *   type when it is on the list and is plain binary otherwise (the element
 *   recognises the common formats from the bytes). SVG is a document that
 *   can run script and gets no preview.
 * - Everything else: no preview; the blob is plain binary, which a browser
 *   saves instead of showing.
 *
 * @param declaredMediaType - Media type from the catalog row or the file's metadata
 *
 * @public
 */
export function planPreview(declaredMediaType: string | null | undefined): PreviewPlan {
  const type = baseMediaType(declaredMediaType);

  if (type === CONTENT_TYPES.PDF) return { kind: "pdf", blobType: CONTENT_TYPES.PDF };
  if (type.startsWith(MIME_PREFIXES.TEXT)) return { kind: "text", blobType: PLAIN_TEXT };

  const media = MEDIA_KINDS.find(([, prefix]) => type.startsWith(prefix));
  if (media && type !== SVG) {
    return { kind: media[0], blobType: MEDIA_BLOB_TYPES.has(type) ? type : CONTENT_TYPES.OCTET_STREAM };
  }

  return { kind: "none", blobType: CONTENT_TYPES.OCTET_STREAM };
}

/**
 * Builds the object URL for a file's bytes, typed as {@link planPreview}
 * decides. The type `content` arrived with (the server's `Content-Type`)
 * is dropped.
 *
 * @remarks
 * Every object URL that a preview element, a frame, or a link in the app
 * points at is to be built here. The caller revokes `url` when done.
 *
 * @param content - The file's bytes
 * @param declaredMediaType - Media type from the catalog row or the file's metadata
 *
 * @public
 */
export function createPreviewSource(
  content: Blob,
  declaredMediaType: string | null | undefined,
): PreviewSource {
  const { kind, blobType } = planPreview(declaredMediaType);
  return { url: URL.createObjectURL(content.slice(0, content.size, blobType)), kind };
}

/**
 * Builds the object URL for a download of `content`, typed as plain
 * binary whatever type the bytes arrived with. The bytes are not changed.
 *
 * @remarks
 * A download leaves the app through a link with a `download` attribute. A
 * browser that ignores that attribute for an object URL opens the URL
 * instead, and one typed as HTML, XML or SVG would then be a page of this
 * app. Typed as plain binary it is saved in any case. The caller revokes
 * the URL when done.
 *
 * @param content - The file's bytes
 *
 * @public
 */
export function createDownloadUrl(content: Blob): string {
  return URL.createObjectURL(content.slice(0, content.size, CONTENT_TYPES.OCTET_STREAM));
}
