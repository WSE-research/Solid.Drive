/**
 * Load-state union shared by the preview dialog and its body. Split
 * out so the dialog owns the fetch lifecycle while the body owns the
 * rendering branch, and they meet at a stable contract.
 *
 * @packageDocumentation
 */

import type { PreviewKind } from '@/features/file-explorer/services/previewSource';

/**
 * Lifecycle states for the binary backing the preview. A ready state
 * carries the object URL together with the element it was built for.
 *
 * @public
 */
export type LoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; objectUrl: string; kind: PreviewKind }
  | { status: 'error'; reason: string };

/** Fallback reason used when the binary fetch throws something that is not an Error. */
export const UNKNOWN_ERROR_REASON = 'Unknown error';

export const IDLE_STATE: LoadState = { status: 'idle' };
export const LOADING_STATE: LoadState = { status: 'loading' };
