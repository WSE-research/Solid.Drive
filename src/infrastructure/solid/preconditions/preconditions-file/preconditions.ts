/**
 * @packageDocumentation
 * Requests that take effect only while a resource is in the state the
 * caller expects, so that two clients writing the same place cannot
 * silently undo each other's work: create a resource only where nothing
 * is ({@link putIfAbsent}), and delete a document only while it is the
 * version the caller read ({@link deleteIfUnchanged}).
 *
 * `putIfAbsent`, `ResourceExistsError`, `PutIfAbsentOutcome`, and
 * `ResourceContent` keep the contract of the module `conditionalWrite`
 * that pull request #233 adds; once both are merged, one of the two
 * copies should go.
 */

import type { FetchFn } from "@/types/solid";

/**
 * Validators of one representation of a resource, as a response sent
 * them, so that a later request can check that the resource is still that
 * version.
 *
 * @public
 */
export interface ResourceVersion {
  /** The `ETag` header as sent, possibly weak (`W/"…"`), or null when absent. */
  etag: string | null;
  /** The `Last-Modified` header, or null when absent. */
  lastModified: string | null;
  /**
   * The `Content-Length` header as sent, or null when absent. It is the
   * length on the wire, so compare it with another response's header,
   * never with the decoded body size.
   */
  contentLength: string | null;
}

/**
 * The validators a response carries.
 *
 * @public
 */
export function versionOf(response: Response): ResourceVersion {
  return {
    etag: response.headers.get("ETag"),
    lastModified: response.headers.get("Last-Modified"),
    contentLength: response.headers.get("Content-Length"),
  };
}

/** Opaque part of an entity tag, for weak comparison (RFC 9110, 8.8.3.2). */
function opaqueTag(etag: string): string {
  return etag.startsWith("W/") ? etag.slice(2) : etag;
}

/** A weak or missing tag cannot be used with `If-Match`, which compares strongly. */
function isStrongEtag(etag: string | null): etag is string {
  return !!etag && !etag.startsWith("W/");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

/**
 * A resource right now, compared with a version read earlier.
 *
 * @public
 */
export type VersionState = "unchanged" | "changed" | "gone";

/**
 * Reads a resource's current validators with `HEAD`, past the HTTP cache,
 * and compares them with `version`: the tag by weak comparison,
 * `Last-Modified`, and `Content-Length`. A validator that either side
 * lacks is not compared.
 *
 * @param accept - The `Accept` header of the request that `version` came
 * from, if it had one. A server that negotiates the representation
 * answers the `HEAD` for the same one only when asked the same way;
 * another representation has another length and tag.
 *
 * @throws Error when the `HEAD` fails with anything but 404 or 410: the
 * state is unknown.
 *
 * @public
 */
export async function versionStateSince(uri: string, version: ResourceVersion, fetch: FetchFn, accept?: string): Promise<VersionState> {
  const response = await fetch(uri, { method: "HEAD", cache: "no-store", ...(accept && { headers: { Accept: accept } }) });
  if (response.status === 404 || response.status === 410) return "gone";
  if (!response.ok) throw new Error(`${uri}: ${response.status} ${response.statusText}`);
  const current = versionOf(response);
  if (version.etag && current.etag && opaqueTag(version.etag) !== opaqueTag(current.etag)) return "changed";
  if (version.lastModified && current.lastModified && version.lastModified !== current.lastModified) return "changed";
  if (version.contentLength !== null && current.contentLength !== null && version.contentLength !== current.contentLength) {
    return "changed";
  }
  return "unchanged";
}

/**
 * Outcome of {@link deleteIfUnchanged}:
 * - `deleted`: the document is gone, deleted here or already by someone else.
 * - `changed`: someone else wrote it since `version`; it was kept.
 * - `kept`: it was not deleted for another reason (a refusal, a failed
 *   check), so it is certainly still in place.
 * - `uncertain`: the `DELETE` failed in a way that leaves its effect
 *   unknown (5xx, network error).
 *
 * @public
 */
export type ConditionalDeleteOutcome =
  | { kind: "deleted" }
  | { kind: "changed" }
  | { kind: "kept"; reason: string }
  | { kind: "uncertain"; reason: string };

/**
 * Deletes a document only if it is still `version`. Never throws.
 *
 * @remarks
 * With a strong entity tag the `DELETE` carries `If-Match`, so the server
 * refuses it (412) when another client wrote the document in between. A
 * 412 is followed by a `HEAD` that tells "changed" from "gone": some
 * servers answer 412 rather than 404 when the document no longer exists.
 *
 * RFC 9110 compares `If-Match` strongly, so a weak or missing tag cannot
 * guard the delete. Then the document is checked with
 * {@link versionStateSince} right before the `DELETE`, which also carries
 * `If-Unmodified-Since` when `version` has a `Last-Modified`. That leaves
 * a window: a write that lands between the check and the `DELETE`, within
 * the same second as `version`'s `Last-Modified` (or with none at all),
 * with the same length and weak tag, is deleted.
 *
 * @public
 */
export async function deleteIfUnchanged(uri: string, version: ResourceVersion, fetch: FetchFn): Promise<ConditionalDeleteOutcome> {
  const headers: Record<string, string> = {};
  if (isStrongEtag(version.etag)) {
    headers["If-Match"] = version.etag;
  } else {
    let state: VersionState;
    try {
      state = await versionStateSince(uri, version, fetch);
    } catch (error) {
      return { kind: "kept", reason: errorMessage(error) };
    }
    if (state === "gone") return { kind: "deleted" };
    if (state === "changed") return { kind: "changed" };
    if (version.lastModified) headers["If-Unmodified-Since"] = version.lastModified;
  }

  let response: Response;
  try {
    response = await fetch(uri, { method: "DELETE", headers });
  } catch (error) {
    return { kind: "uncertain", reason: errorMessage(error) };
  }
  if (response.status === 412) {
    try {
      const state = await versionStateSince(uri, version, fetch);
      return state === "gone" ? { kind: "deleted" } : { kind: "changed" };
    } catch (error) {
      return { kind: "uncertain", reason: errorMessage(error) };
    }
  }
  if (response.ok || response.status === 404 || response.status === 410) return { kind: "deleted" };
  const reason = `${uri}: ${response.status} ${response.statusText}`;
  return response.status < 500 ? { kind: "kept", reason } : { kind: "uncertain", reason };
}

/**
 * What a {@link putIfAbsent} did.
 *
 * @public
 */
export type PutIfAbsentOutcome =
  | { kind: "created" }
  | { kind: "exists" }
  | { kind: "failed"; status: number };

/**
 * The body of a resource to write and its media type.
 *
 * @public
 */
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
 * The check and the write are one request (`PUT` with `If-None-Match: *`),
 * so another client that creates the same resource at the same moment
 * makes this call report `exists` instead of being overwritten. A URL
 * ending in `/` creates a container.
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
