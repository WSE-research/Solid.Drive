/**
 * @packageDocumentation
 * Functions for sending and reading inbox access requests.
 */

import {
  buildAccessApprovalMessage,
  buildAccessRejectionMessage,
  buildAccessRequestMessage,
  discoverInboxUriFromProfile,
  INBOX_DOCUMENT_ACCEPT,
  parseAccessApprovalMessage,
  parseAccessRejectionMessage,
  parseAccessRequestMessage,
  parseContainedResourceUris,
  parseInboxDocument,
} from "../../inboxMessages";
import type { AccessApproval, AccessRejection, AccessRequest } from "../../inboxMessages";
import type { Quad } from "n3";
import type { FetchFn } from "@/types";
import { CONTENT_TYPES } from "@/config";

export type {
  AccessApproval,
  AccessRejection,
  AccessRequest,
  AccessRequestInvalidReason,
  AccessRequestType,
} from "../../inboxMessages";

/**
 * Fetches a profile and returns its ldp:inbox URI.
 *
 * @public
 */
export async function discoverInboxUri(webId: string, fetch: FetchFn): Promise<string> {
  const profileDocUri = webId.split("#")[0];
  const response = await fetch(profileDocUri, { headers: { Accept: CONTENT_TYPES.TURTLE } });
  if (!response.ok) {
    throw new Error(`GET ${profileDocUri} returned ${response.status} ${response.statusText}`);
  }
  return discoverInboxUriFromProfile(profileDocUri, webId, await response.text());
}

/**
 * The syntax every message is sent in. Linked Data Notifications requires
 * JSON-LD unless the receiver negotiated another syntax, and every
 * receiver must accept it; Turtle is optional for receivers.
 */
const MESSAGE_CONTENT_TYPE = CONTENT_TYPES.JSON_LD;

async function postRequest(inboxUri: string, body: string, fetch: FetchFn): Promise<void> {
  const response = await fetch(inboxUri, {
    method: "POST",
    headers: { "Content-Type": MESSAGE_CONTENT_TYPE },
    body,
  });
  if (!response.ok) {
    throw new Error(`POST ${inboxUri} returned ${response.status} ${response.statusText}`);
  }
}

/**
 * Sends a catalog access request to a contact's inbox.
 *
 * @public
 */
export async function postCatalogAccessRequest(
  inboxUri: string,
  requesterWebId: string,
  contactWebId: string,
  fetch: FetchFn
): Promise<void> {
  await postRequest(inboxUri, buildAccessRequestMessage("catalog", requesterWebId, contactWebId, MESSAGE_CONTENT_TYPE), fetch);
}

/**
 * Sends a file access request to a contact's inbox.
 *
 * @public
 */
export async function postFileAccessRequest(
  inboxUri: string,
  requesterWebId: string,
  fileContainerUri: string,
  fetch: FetchFn
): Promise<void> {
  await postRequest(inboxUri, buildAccessRequestMessage("file", requesterWebId, fileContainerUri, MESSAGE_CONTENT_TYPE), fetch);
}

/**
 * Sends a category-level access request to a contact's inbox, asking for
 * access to every file conforming to the given schema.org class.
 *
 * @public
 */
export async function postTypeAccessRequest(
  inboxUri: string,
  requesterWebId: string,
  classUri: string,
  fetch: FetchFn
): Promise<void> {
  await postRequest(inboxUri, buildAccessRequestMessage("type", requesterWebId, classUri, MESSAGE_CONTENT_TYPE), fetch);
}

/**
 * Sends a rejection notice to a requester's inbox.
 *
 * @public
 */
export async function postRejectionNotification(
  requesterInboxUri: string,
  accessTo: string,
  fetch: FetchFn
): Promise<void> {
  await postRequest(requesterInboxUri, buildAccessRejectionMessage(accessTo, MESSAGE_CONTENT_TYPE), fetch);
}

/**
 * Sends an approval notice to a requester's inbox.
 *
 * @public
 */
export async function postApprovalNotification(
  requesterInboxUri: string,
  accessTo: string,
  fetch: FetchFn
): Promise<void> {
  await postRequest(requesterInboxUri, buildAccessApprovalMessage(accessTo, MESSAGE_CONTENT_TYPE), fetch);
}

/**
 * Reads an inbox listing or message from its response, as Turtle or as
 * JSON-LD, whichever the server returned.
 */
async function readInboxDocument(documentUri: string, response: Response): Promise<Quad[]> {
  return parseInboxDocument(documentUri, await response.text(), response.headers.get("Content-Type"));
}

/**
 * The approval and rejection notices found in a requester's inbox.
 *
 * @public
 */
export interface InboxOutcomes {
  approvals: AccessApproval[];
  rejections: AccessRejection[];
}

/**
 * Lists the request outcomes (approvals and rejections) in an inbox in a
 * single pass: the index is read once and each message fetched once, then
 * parsed as either kind. This keeps the requester's polling to one inbox
 * sweep instead of one per outcome type.
 *
 * @public
 */
export async function listOutcomeNotifications(inboxUri: string, fetch: FetchFn): Promise<InboxOutcomes> {
  const indexResponse = await fetch(inboxUri, { headers: { Accept: INBOX_DOCUMENT_ACCEPT } });
  if (!indexResponse.ok) return { approvals: [], rejections: [] };
  const childUris = parseContainedResourceUris(inboxUri, await readInboxDocument(inboxUri, indexResponse));

  const approvals: AccessApproval[] = [];
  const rejections: AccessRejection[] = [];

  await Promise.all(
    childUris.map(async (messageUri) => {
      try {
        const response = await fetch(messageUri, { headers: { Accept: INBOX_DOCUMENT_ACCEPT } });
        if (!response.ok) return;
        const statements = await readInboxDocument(messageUri, response);
        const approval = parseAccessApprovalMessage(messageUri, statements);
        if (approval) {
          approvals.push(approval);
          return;
        }
        const rejection = parseAccessRejectionMessage(messageUri, statements);
        if (rejection) rejections.push(rejection);
      } catch {
        // ignore unreadable messages
      }
    })
  );

  return { approvals, rejections };
}

/**
 * Lists access request messages in an inbox.
 *
 * @public
 */
export async function listAccessRequests(inboxUri: string, fetch: FetchFn): Promise<AccessRequest[]> {
  const indexResponse = await fetch(inboxUri, { headers: { Accept: INBOX_DOCUMENT_ACCEPT } });
  if (!indexResponse.ok) {
    if (indexResponse.status === 404) return [];
    throw new Error(`GET ${inboxUri} returned ${indexResponse.status} ${indexResponse.statusText}`);
  }
  const childUris = parseContainedResourceUris(inboxUri, await readInboxDocument(inboxUri, indexResponse));

  const requests: AccessRequest[] = [];

  await Promise.all(
    childUris.map(async (messageUri) => {
      try {
        const msgResponse = await fetch(messageUri, { headers: { Accept: INBOX_DOCUMENT_ACCEPT } });
        if (!msgResponse.ok) return;
        const request = parseAccessRequestMessage(messageUri, await readInboxDocument(messageUri, msgResponse));
        if (request) requests.push(request);
      } catch {
        // Ignore unreadable messages
      }
    })
  );

  return requests;
}

/**
 * Deletes an inbox message.
 *
 * @public
 */
export async function deleteAccessRequest(messageUri: string, fetch: FetchFn): Promise<void> {
  const response = await fetch(messageUri, { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`DELETE ${messageUri} returned ${response.status} ${response.statusText}`);
  }
}
