/**
 * Shared i18n description builder for inbox access requests.
 *
 * Picks the correct translation key and interpolation values for a
 * single {@link AccessRequest} so every surface that renders a request
 * (notification bell, toast, OneDrive card, classic panel) reads the
 * same sentence.
 *
 * @packageDocumentation
 */

import type { TFunction } from "i18next";
import type { AccessRequest } from "@/infrastructure/inbox/inboxAccess";
import { getFileTypeInfo } from "@/infrastructure/validation/fileTypeRegistry";

const REQUEST_FILE_KEY = "requestsPanel.requestsFileAccess";
const REQUEST_TYPE_KEY = "requestsPanel.requestsTypeAccess";
const REQUEST_DEFAULT_KEY = "requestsPanel.requestsAccess";
const REQUEST_TARGET_KEY = "requestsPanel.requestTarget";
const INVALID_REQUEST_KEY = "requestsPanel.invalidRequest";
const INVALID_REASON_KEYS = {
  requester: "requestsPanel.invalidRequester",
  target: "requestsPanel.invalidTarget",
  type: "requestsPanel.invalidType",
  catalog: "requestsPanel.invalidCatalog",
} as const;

/**
 * Final path segment of a container or resource URI, percent-decoded.
 * The value comes from somebody else's message, so a segment that is not
 * valid percent-encoding is returned as it is instead of throwing.
 *
 * @public
 */
export const getResourceLabel = (accessTo: string): string => {
  const tail = accessTo.replace(/\/$/, "").split("/").pop() ?? accessTo;
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
};

/**
 * Human-readable label for the schema.org class behind a type request.
 *
 * @public
 */
export const getTypeLabel = (forClass: string): string =>
  getFileTypeInfo(forClass).label;

/**
 * Builds the translated description for an access request.
 *
 * @public
 */
export const buildRequestDescription = (
  request: AccessRequest,
  translate: TFunction,
): string => {
  if (request.requestType === "file") {
    return translate(REQUEST_FILE_KEY, {
      resource: getResourceLabel(request.accessTo),
    });
  }
  if (request.requestType === "type" && request.forClass) {
    return translate(REQUEST_TYPE_KEY, { type: getTypeLabel(request.forClass) });
  }
  return translate(REQUEST_DEFAULT_KEY);
};

/**
 * The complete IRI a request asks access to: the file container of a
 * file request, the class of a type request. A catalog request names no
 * target of its own.
 *
 * @remarks
 * Shown where a request is approved, next to the short description, so
 * the decision is made on the whole address and not on its last segment.
 *
 * @public
 */
export const getRequestTarget = (request: AccessRequest): string | null => {
  if (request.requestType === "file") return request.accessTo;
  if (request.requestType === "type") return request.forClass ?? null;
  return null;
};

/**
 * Translated line that names the complete target of a request, or null
 * for a request without one.
 *
 * @public
 */
export const buildRequestTargetLine = (
  request: AccessRequest,
  translate: TFunction,
): string | null => {
  const target = getRequestTarget(request);
  return target === null ? null : translate(REQUEST_TARGET_KEY, { target });
};

/**
 * Translated notice for a request that cannot be approved, or null for a
 * request that has not been found invalid.
 *
 * @public
 */
export const buildInvalidRequestNotice = (
  request: AccessRequest,
  translate: TFunction,
): string | null => {
  if (!request.invalidReason) return null;
  return `${translate(INVALID_REQUEST_KEY)} ${translate(INVALID_REASON_KEYS[request.invalidReason])}`;
};
