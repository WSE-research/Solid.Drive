/**
 * Writes to a Pod that only succeed when the target is in the expected state.
 *
 * `putIfAbsent` and `ResourceExistsError` live in `preconditions` and are
 * re-exported here, so that every create-only write in the app throws the
 * same error class and one `instanceof` check recognizes it.
 *
 * @packageDocumentation
 */

import { CONTENT_TYPES } from "@/config";
import type { FetchFn } from "@/types/solid";
import { putIfAbsent, ResourceExistsError, type ResourceContent } from "@/infrastructure/solid/preconditions";

export { putIfAbsent, ResourceExistsError };
export type { PutIfAbsentOutcome, ResourceContent } from "@/infrastructure/solid/preconditions";

/**
 * Creates the resource at `uri`, and throws if it could not.
 *
 * @throws {@link ResourceExistsError} if something is already at `uri`.
 * @throws Error with the status for any other refusal.
 *
 * @public
 */
export async function createResource(uri: string, content: ResourceContent, fetch: FetchFn): Promise<void> {
  const outcome = await putIfAbsent(uri, content, fetch);
  if (outcome.kind === "exists") throw new ResourceExistsError(uri);
  if (outcome.kind === "failed") throw new Error(`Could not create ${uri}: ${outcome.status}`);
}

/**
 * Creates an empty container at `uri`, which ends in `/`, and throws if it could not.
 *
 * @throws {@link ResourceExistsError} if something is already at `uri`.
 * @throws Error with the status for any other refusal.
 *
 * @public
 */
export async function createContainer(uri: string, fetch: FetchFn): Promise<void> {
  await createResource(uri, { body: "", contentType: CONTENT_TYPES.TURTLE }, fetch);
}
