/**
 * Turns a file or folder name into the URL of the resource that holds it.
 *
 * @packageDocumentation
 */

import { INDEX_FILE } from "@/config";

/** Why a name cannot be stored as a resource. */
export type ResourceNameProblem =
  | "empty"
  | "dot-segment"
  | "path-separator"
  | "control-character"
  | "reserved"
  | "malformed"
  | "windows-reserved-character"
  | "pod-system-name";

const DOTS_AND_SPACES = /^[. ]+$/;
const PATH_SEPARATOR = /[/\\]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/;
// CSS's file backend keeps Windows-restricted characters
// escaped on disk and encodes them again when listing resources.
// This causes a mismatch between the written and listed resource URLs.
const WINDOWS_RESERVED_CHARACTER = /[:*?"<>|]/;
// Community Solid Server treats a URL ending in one of these as the access
// rule or the description of another resource.
const AUXILIARY_SUFFIXES = [".acl", ".meta"];

/**
 * Thrown when a name cannot be turned into a URL.
 *
 * @public
 */
export class InvalidResourceNameError extends Error {
  readonly problem: ResourceNameProblem;
  readonly resourceName: string;

  constructor(resourceName: string, problem: ResourceNameProblem) {
    super(`The name "${resourceName}" cannot be used (${problem}).`);
    this.name = "InvalidResourceNameError";
    this.problem = problem;
    this.resourceName = resourceName;
  }
}

/**
 * Returns why `name` cannot be stored as a resource, or null if it can.
 *
 * @remarks
 * The first four checks are also in Solid.Sync's path rule. Sync refuses
 * a few more names that only its local file system cannot hold, such as
 * `C:notes.txt`. This adds the names reserved for a file's description and
 * for the server's access rules and descriptions.
 *
 * @public
 */
export function whyNameCannotBeStored(name: string): ResourceNameProblem | null {
  if (name === "") return "empty";
  if (DOTS_AND_SPACES.test(name)) return "dot-segment";
  if (PATH_SEPARATOR.test(name)) return "path-separator";
  if (CONTROL_CHARACTER.test(name)) return "control-character";
  if (isReservedName(name)) return "reserved";
  if (!isEncodable(name)) return "malformed";
  return null;
}

/**
 * Returns the reason why `name` is invalid for a new file, or `null`
 * if it is valid.
 *
 * @remarks
 * Extends {@link whyNameCannotBeStored} by rejecting `: * ? " < > |`.
 * Disk-backed servers may expose resources containing these characters
 * under different URLs, causing files to appear as folders and preventing
 * them from being moved to the Recycle Bin.
 *
 * These restrictions apply only to new names. Existing resources,
 * including files in the Recycle Bin, can still be addressed using
 * {@link childResourceUri}.
 *
 * @public
 */
export function whyNameCannotBeUploaded(name: string): ResourceNameProblem | null {
  const problem = whyNameCannotBeStored(name);
  if (problem) return problem;
  return WINDOWS_RESERVED_CHARACTER.test(name) ? "windows-reserved-character" : null;
}

function isReservedName(name: string): boolean {
  return name === INDEX_FILE || AUXILIARY_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** False for text with a lone UTF-16 surrogate, which has no UTF-8 form. */
function isEncodable(name: string): boolean {
  try {
    encodeURIComponent(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the URL of the resource named `name` directly inside `containerUri`.
 *
 * @remarks
 * The name is percent-encoded once, in the form the server keeps, so the
 * URL a client builds is the URL the server answers on.
 *
 * @throws {@link InvalidResourceNameError} if the name cannot be stored.
 *
 * @public
 */
export function childResourceUri(containerUri: string, name: string): string {
  const problem = whyNameCannotBeStored(name);
  if (problem) throw new InvalidResourceNameError(name, problem);
  const parent = containerUri.endsWith("/") ? containerUri : `${containerUri}/`;
  return `${parent}${encodeURIComponent(name)}`;
}

/**
 * Returns the URL of the container named `name` directly inside `containerUri`.
 *
 * @throws {@link InvalidResourceNameError} if the name cannot be stored.
 *
 * @public
 */
export function childContainerUri(containerUri: string, name: string): string {
  return `${childResourceUri(containerUri, name)}/`;
}
