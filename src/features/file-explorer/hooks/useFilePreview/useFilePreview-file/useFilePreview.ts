/**
 * @packageDocumentation
 * Creates a blob URL for previewing binary files.
 */

import { useMemo, useEffect } from "react";
import { useResource } from "@ldo/solid-react";
import { isBinary } from "@/infrastructure/solid/resourceGuards";
import { createPreviewSource } from "@/features/file-explorer/services/previewSource";
import type { PreviewKind } from "@/features/file-explorer/services/previewSource";

interface UseFilePreviewReturn {
  /** Object URL of the file's bytes, typed by the app; `undefined` until the bytes are loaded. */
  previewUrl: string | undefined;
  /** The element `previewUrl` may be shown in; `"none"` when the file gets no inline preview. */
  previewKind: PreviewKind;
}

/**
 * Loads a binary resource and returns an object URL for display.
 *
 * @remarks
 * The object URL never carries the media type the server sent: its type
 * and the element it may be shown in are chosen by
 * {@link createPreviewSource} from `mediaType`. A file without a preview
 * still gets a URL (typed as plain binary), which callers use for the
 * download link.
 *
 * Automatically revokes the URL on cleanup to prevent memory leaks.
 *
 * @param binaryUri - URI of the binary resource to preview
 * @param mediaType - Media type the catalog row or the file's metadata declares
 *
 * @public
 */
export function useFilePreview(
  binaryUri: string | undefined,
  mediaType?: string | null,
): UseFilePreviewReturn {
  const binaryResource = useResource(binaryUri);

  const preview = useMemo(() => {
    if (!isBinary(binaryResource) || !binaryResource.isBinary()) return undefined;
    const blob = binaryResource.getBlob();
    return blob ? createPreviewSource(blob, mediaType) : undefined;
  }, [binaryResource, mediaType]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  return { previewUrl: preview?.url, previewKind: preview?.kind ?? "none" };
}
