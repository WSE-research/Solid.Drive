/**
 * @packageDocumentation
 * Forgets the stars of an item that was deleted for good, and of
 * everything that was inside it.
 */

import type { FetchFn } from "@/types";
import { forgetStarsOfDeletedItem, getStarredDocumentUri } from "@/infrastructure/solid/starredItems";
import { notifyStarsChanged } from "@/shared/hooks/useStarredVersion";

/**
 * After an item was deleted for good, removes its star and the stars of
 * everything inside it, and wakes the starred lists when one was removed.
 *
 * @remarks
 * Best effort, and never throws: a deletion has already happened when this
 * runs, and a star that could not be forgotten does no harm, since no view
 * lists a star whose item is not there. Only stars whose item the Pod
 * reports as gone are removed (see `forgetStarsOfDeletedItem`).
 *
 * @param storageRootUri - The owner's storage root, whose starred document is meant.
 * @param itemUri - The address the item had: a file's container, a folder, or a plain file.
 *
 * @public
 */
export async function forgetDeletedStars(
  storageRootUri: string | null | undefined,
  itemUri: string | undefined,
  fetch: FetchFn,
): Promise<void> {
  if (!storageRootUri || !itemUri) return;
  try {
    const forgotten = await forgetStarsOfDeletedItem({ documentUri: getStarredDocumentUri(storageRootUri), itemUri, fetch });
    if (forgotten.length > 0) notifyStarsChanged();
  } catch {
    // The star stays; it is not listed while its item is gone.
  }
}
