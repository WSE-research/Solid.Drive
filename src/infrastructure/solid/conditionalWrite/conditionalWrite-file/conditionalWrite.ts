/**
 * Writes to a Pod that only succeed when the target is in the expected state.
 *
 * @packageDocumentation
 */

import { CONTENT_TYPES } from "@/config";
import type { FetchFn } from "@/types/solid";

/** What a {@link putIfAbsent} did. */
export type PutIfAbsentOutcome =
  | { kind: "created" }
  | { kind: "exists" }
  | { kind: "failed"; status: number };

/** The body of a resource to write and its media type. */
export interface ResourceContent {
  body: BodyInit;
  contentType: string;
}

const PRECONDITION_FAILED = 412;
// Community Solid Server answers 409 to a PUT on an existing container,
// before it looks at the precondition.
const CONFLICT = 409;

/**
 * Creates the resource at `uri` unless something is already there.
 *
 * @remarks
 * The check and the write are one request, so another client that creates
 * the same resource at the same moment makes this call report `exists`
 * instead of overwriting it. A URL ending in `/` creates a container.
 *
 * @throws The fetch error when the request does not reach the server.
 *
 * @public
 */
export async function putIfAbsent(uri: string, content: ResourceContent, fetch: FetchFn): Promise<PutIfAbsentOutcome> {
  const response = await fetch(uri, {
    method: "PUT",
    headers: { "Content-Type": content.contentType, "If-None-Match": "*" },
    body: content.body,
  });
  if (response.ok) return { kind: "created" };
  if (response.status === PRECONDITION_FAILED || response.status === CONFLICT) return { kind: "exists" };
  return { kind: "failed", status: response.status };
}

/**
 * Thrown when a resource could not be created because one is already there.
 *
 * @public
 */
export class ResourceExistsError extends Error {
  readonly uri: string;

  constructor(uri: string) {
    super(`${uri} already exists.`);
    this.name = "ResourceExistsError";
    this.uri = uri;
  }
}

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
