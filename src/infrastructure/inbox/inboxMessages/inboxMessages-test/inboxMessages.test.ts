import { describe, it, expect, vi, afterEach } from "vitest";
import type { Quad } from "n3";
import { CONTENT_TYPES } from "@/config";
import {
  discoverInboxUriFromProfile,
  buildAccessRequestMessage,
  buildAccessRejectionMessage,
  buildAccessApprovalMessage,
  parseContainedResourceUris,
  parseAccessRequestMessage,
  parseAccessRejectionMessage,
  parseAccessApprovalMessage,
  parseInboxDocument,
} from '../inboxMessages-file/inboxMessages';
import type { InboxMessageContentType } from '../inboxMessages-file/inboxMessages';

const LDP_NS = "http://www.w3.org/ns/ldp#";
const ACL_NS = "http://www.w3.org/ns/auth/acl#";
const SOLID_ACCESS_NS = "http://www.w3.org/ns/solid/access#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/** The statements of a message in the syntax the builders write by default, JSON-LD. */
function parseQuads(message: string, baseIRI: string) {
  return parseInboxDocument(baseIRI, message, CONTENT_TYPES.JSON_LD);
}

// ─── discoverInboxUriFromProfile ────────────────────────────────────────────

describe("discoverInboxUriFromProfile", () => {
  it("returns absolute inbox URI from profile", () => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <https://alice.example/profile/card#me> ldp:inbox <https://alice.example/inbox/> .
    `;
    const result = discoverInboxUriFromProfile(
      "https://alice.example/profile/card",
      "https://alice.example/profile/card#me",
      turtle
    );
    expect(result).toBe("https://alice.example/inbox/");
  });

  it("resolves relative inbox URI against the profile document URI", () => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <https://alice.example/profile/card#me> ldp:inbox </inbox/> .
    `;
    const result = discoverInboxUriFromProfile(
      "https://alice.example/profile/card",
      "https://alice.example/profile/card#me",
      turtle
    );
    expect(result).toBe("https://alice.example/inbox/");
  });

  it("throws when no ldp:inbox triple exists", () => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <https://alice.example/profile/card#me> <http://xmlns.com/foaf/0.1/name> "Alice" .
    `;
    expect(() =>
      discoverInboxUriFromProfile(
        "https://alice.example/profile/card",
        "https://alice.example/profile/card#me",
        turtle
      )
    ).toThrow("No ldp:inbox found");
  });

  // An inbox stated for another subject of the same document belongs to that
  // subject (issue #271): it is never taken for the WebID's inbox.
  it.each([
    ["the profile document itself", "<https://alice.example/profile/card>"],
    ["the document, written as a relative IRI", "<>"],
    ["another person", "<https://bob.example/profile/card#me>"],
    ["a bot described in the profile", "<#bot>"],
    ["a blank node", "[]"],
  ])("does not use an inbox stated for %s", (_subject, subject) => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <#me> <http://xmlns.com/foaf/0.1/name> "Alice" .
      ${subject} ldp:inbox <https://elsewhere.example/inbox/> .
    `;
    expect(() =>
      discoverInboxUriFromProfile(
        "https://alice.example/profile/card",
        "https://alice.example/profile/card#me",
        turtle
      )
    ).toThrow("No ldp:inbox found");
  });

  it("uses the WebID's own inbox when another subject's inbox comes first", () => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <#bot> ldp:inbox <https://elsewhere.example/inbox/> .
      <https://bob.example/profile/card#me> ldp:inbox <https://bob.example/inbox/> .
      <#me> ldp:inbox <https://alice.example/inbox/> .
    `;
    expect(
      discoverInboxUriFromProfile("https://alice.example/profile/card", "https://alice.example/profile/card#me", turtle)
    ).toBe("https://alice.example/inbox/");
  });

  it("finds the WebID's inbox when the WebID is not written in normal form", () => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <https://alice.example/profile/card#me> ldp:inbox <https://alice.example/inbox/> .
    `;
    expect(
      discoverInboxUriFromProfile("https://ALICE.example/profile/card", "https://ALICE.example/profile/card#me", turtle)
    ).toBe("https://alice.example/inbox/");
  });

  it("does not take a literal for the WebID's inbox", () => {
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <https://alice.example/profile/card#me> ldp:inbox "inbox/" .
    `;
    expect(() =>
      discoverInboxUriFromProfile(
        "https://alice.example/profile/card",
        "https://alice.example/profile/card#me",
        turtle
      )
    ).toThrow("No ldp:inbox found");
  });

  it("finds no inbox for a WebID that is not an http(s) URL", () => {
    const turtle = `<urn:alice> <${LDP_NS}inbox> <https://alice.example/inbox/> .`;
    expect(() => discoverInboxUriFromProfile("urn:alice", "urn:alice", turtle)).toThrow("No ldp:inbox found");
  });
});

// ─── buildAccessRequestMessage ───────────────────────────────────────────────

describe("buildAccessRequestMessage", () => {
  it("builds a catalog access request with the correct RDF type", async () => {
    const message = buildAccessRequestMessage(
      "catalog",
      "https://requester.example/profile/card#me",
      "https://owner.example/profile/card#me"
    );
    const quads = await parseQuads(message, "https://owner.example/inbox/msg1");
    expect(
      quads.some(
        (quad) =>
          quad.predicate.value === RDF_TYPE &&
          quad.object.value === `${SOLID_ACCESS_NS}CatalogAccessRequest`
      )
    ).toBe(true);
  });

  it("builds a file access request with the correct RDF type", async () => {
    const message = buildAccessRequestMessage(
      "file",
      "https://requester.example/profile/card#me",
      "https://owner.example/files/videos/"
    );
    const quads = await parseQuads(message, "https://owner.example/inbox/msg2");
    expect(
      quads.some(
        (quad) =>
          quad.predicate.value === RDF_TYPE &&
          quad.object.value === `${SOLID_ACCESS_NS}FileAccessRequest`
      )
    ).toBe(true);
  });

  it("includes acl:agent pointing to the requester", async () => {
    const requesterWebId = "https://requester.example/profile/card#me";
    const message = buildAccessRequestMessage("catalog", requesterWebId, "https://owner.example/profile/card#me");
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(
      quads.some(
        (quad) => quad.predicate.value === `${ACL_NS}agent` && quad.object.value === requesterWebId
      )
    ).toBe(true);
  });

  it("includes acl:accessTo pointing to the target resource", async () => {
    const accessTo = "https://owner.example/files/videos/";
    const message = buildAccessRequestMessage("file", "https://requester.example/profile/card#me", accessTo);
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(
      quads.some(
        (quad) => quad.predicate.value === `${ACL_NS}accessTo` && quad.object.value === accessTo
      )
    ).toBe(true);
  });

  it("includes a dcterms:created timestamp", async () => {
    const message = buildAccessRequestMessage("catalog", "https://r.example/#me", "https://o.example/#me");
    const quads = await parseQuads(message, "https://o.example/inbox/msg");
    expect(
      quads.some((quad) => quad.predicate.value === "http://purl.org/dc/terms/created")
    ).toBe(true);
  });
});

// ─── buildAccessRejectionMessage ─────────────────────────────────────────────

describe("buildAccessRejectionMessage", () => {
  it("builds a rejection with the correct RDF type", async () => {
    const message = buildAccessRejectionMessage("https://owner.example/files/videos/");
    const quads = await parseQuads(message, "https://requester.example/inbox/msg");
    expect(
      quads.some(
        (quad) =>
          quad.predicate.value === RDF_TYPE &&
          quad.object.value === `${SOLID_ACCESS_NS}AccessRejected`
      )
    ).toBe(true);
  });

  it("includes acl:accessTo with the rejected resource URI", async () => {
    const accessTo = "https://owner.example/files/videos/";
    const message = buildAccessRejectionMessage(accessTo);
    const quads = await parseQuads(message, "https://requester.example/inbox/msg");
    expect(
      quads.some(
        (quad) => quad.predicate.value === `${ACL_NS}accessTo` && quad.object.value === accessTo
      )
    ).toBe(true);
  });
});

// ─── buildAccessApprovalMessage / parseAccessApprovalMessage ─────────────────

describe("access approval messages", () => {
  const accessTo = "https://owner.example/profile/card#me";
  const messageUri = "https://requester.example/inbox/approval";

  it("builds an approval with the AccessApproved RDF type and acl:accessTo", async () => {
    const quads = await parseQuads(buildAccessApprovalMessage(accessTo), messageUri);
    expect(quads.some((q) => q.predicate.value === RDF_TYPE && q.object.value === `${SOLID_ACCESS_NS}AccessApproved`)).toBe(true);
    expect(quads.some((q) => q.predicate.value === `${ACL_NS}accessTo` && q.object.value === accessTo)).toBe(true);
  });

  it("round-trips through parseAccessApprovalMessage", async () => {
    const result = parseAccessApprovalMessage(messageUri, await parseQuads(buildAccessApprovalMessage(accessTo), messageUri));
    expect(result).toEqual({ messageUri, accessTo });
  });

  it("returns null for a non-approval message (a rejection)", async () => {
    expect(parseAccessApprovalMessage(messageUri, await parseQuads(buildAccessRejectionMessage(accessTo), messageUri))).toBeNull();
  });

  it("returns null for an approval missing acl:accessTo", () => {
    const turtle = `@prefix solid-access: <${SOLID_ACCESS_NS}> . <> a solid-access:AccessApproved .`;
    expect(parseAccessApprovalMessage(messageUri, turtle)).toBeNull();
  });
});

// ─── parseContainedResourceUris ───────────────────────────────────────────────

describe("parseContainedResourceUris", () => {
  it("returns all ldp:contains object URIs", () => {
    const inboxUri = "https://alice.example/inbox/";
    const turtle = `
      @prefix ldp: <${LDP_NS}> .
      <${inboxUri}> ldp:contains <${inboxUri}msg1>, <${inboxUri}msg2> .
    `;
    const result = parseContainedResourceUris(inboxUri, turtle);
    expect(result).toContain(`${inboxUri}msg1`);
    expect(result).toContain(`${inboxUri}msg2`);
    expect(result).toHaveLength(2);
  });

  it("returns an empty array when no ldp:contains triples are present", () => {
    const inboxUri = "https://alice.example/inbox/";
    const turtle = `@prefix ldp: <${LDP_NS}> . <${inboxUri}> a ldp:Container .`;
    expect(parseContainedResourceUris(inboxUri, turtle)).toEqual([]);
  });
});

// ─── parseAccessRequestMessage ────────────────────────────────────────────────

describe("parseAccessRequestMessage", () => {
  it("parses a catalog access request built by buildAccessRequestMessage", async () => {
    const messageUri = "https://owner.example/inbox/msg1";
    const requesterWebId = "https://requester.example/profile/card#me";
    const accessTo = "https://owner.example/profile/card#me";

    const message = buildAccessRequestMessage("catalog", requesterWebId, accessTo);
    const result = parseAccessRequestMessage(messageUri, await parseQuads(message, messageUri));

    expect(result).not.toBeNull();
    expect(result?.messageUri).toBe(messageUri);
    expect(result?.requesterWebId).toBe(requesterWebId);
    expect(result?.accessTo).toBe(accessTo);
    expect(result?.requestType).toBe("catalog");
  });

  it("parses a file access request built by buildAccessRequestMessage", async () => {
    const messageUri = "https://owner.example/inbox/msg2";
    const requesterWebId = "https://requester.example/profile/card#me";
    const accessTo = "https://owner.example/files/videos/";

    const message = buildAccessRequestMessage("file", requesterWebId, accessTo);
    const result = parseAccessRequestMessage(messageUri, await parseQuads(message, messageUri));

    expect(result).not.toBeNull();
    expect(result?.requestType).toBe("file");
    expect(result?.accessTo).toBe(accessTo);
  });

  it("returns null for a non-request message", () => {
    const turtle = `
      @prefix foaf: <http://xmlns.com/foaf/0.1/> .
      <> foaf:name "Not a request" .
    `;
    expect(parseAccessRequestMessage("https://owner.example/inbox/msg", turtle)).toBeNull();
  });

  it("returns null when acl:agent is missing", () => {
    const turtle = `
      @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
      @prefix acl: <${ACL_NS}> .
      @prefix solid-access: <${SOLID_ACCESS_NS}> .
      <> rdf:type solid-access:CatalogAccessRequest ;
         acl:accessTo <https://owner.example/#me> .
    `;
    expect(parseAccessRequestMessage("https://owner.example/inbox/msg", turtle)).toBeNull();
  });

  it("returns empty timestamp when dcterms:created is missing", () => {
    const turtle = `
      @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
      @prefix acl: <${ACL_NS}> .
      @prefix solid-access: <${SOLID_ACCESS_NS}> .
      <> rdf:type solid-access:CatalogAccessRequest ;
         acl:agent <https://requester.example/profile/card#me> ;
         acl:accessTo <https://owner.example/profile/card#me> .
    `;
    const result = parseAccessRequestMessage("https://owner.example/inbox/msg", turtle);
    expect(result).not.toBeNull();
    expect(result?.timestamp).toBe("");
  });
});

// ─── parseAccessRejectionMessage ─────────────────────────────────────────────

describe("parseAccessRejectionMessage", () => {
  it("parses a rejection message built by buildAccessRejectionMessage", async () => {
    const messageUri = "https://requester.example/inbox/msg1";
    const accessTo = "https://owner.example/files/videos/";

    const message = buildAccessRejectionMessage(accessTo);
    const result = parseAccessRejectionMessage(messageUri, await parseQuads(message, messageUri));

    expect(result).not.toBeNull();
    expect(result?.messageUri).toBe(messageUri);
    expect(result?.accessTo).toBe(accessTo);
  });

  it("returns null for a non-rejection message", () => {
    const turtle = `
      @prefix foaf: <http://xmlns.com/foaf/0.1/> .
      <> foaf:name "Not a rejection" .
    `;
    expect(parseAccessRejectionMessage("https://requester.example/inbox/msg", turtle)).toBeNull();
  });

  it("returns null when acl:accessTo is missing from the rejection", () => {
    const turtle = `
      @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
      @prefix solid-access: <${SOLID_ACCESS_NS}> .
      <> rdf:type solid-access:AccessRejected .
    `;
    expect(parseAccessRejectionMessage("https://requester.example/inbox/msg", turtle)).toBeNull();
  });
});

// ─── buildAccessRequestMessage (type) ────────────────────────────────────────

describe('buildAccessRequestMessage("type", ...)', () => {
  const requesterWebId = "https://requester.example/profile/card#me";
  const classUri = "http://schema.org/ImageObject";

  it("builds a type access request with the correct RDF type", async () => {
    const message = buildAccessRequestMessage("type", requesterWebId, classUri);
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(
      quads.some(
        (quad) =>
          quad.predicate.value === RDF_TYPE &&
          quad.object.value === `${SOLID_ACCESS_NS}TypeAccessRequest`
      )
    ).toBe(true);
  });

  it("includes acl:agent pointing to the requester", async () => {
    const message = buildAccessRequestMessage("type", requesterWebId, classUri);
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(
      quads.some(
        (quad) => quad.predicate.value === `${ACL_NS}agent` && quad.object.value === requesterWebId
      )
    ).toBe(true);
  });

  it("includes solid-access:forClass pointing to the class URI", async () => {
    const message = buildAccessRequestMessage("type", requesterWebId, classUri);
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(
      quads.some(
        (quad) =>
          quad.predicate.value === `${SOLID_ACCESS_NS}forClass` && quad.object.value === classUri
      )
    ).toBe(true);
  });

  it("does not include acl:accessTo on a type request", async () => {
    const message = buildAccessRequestMessage("type", requesterWebId, classUri);
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(quads.some((quad) => quad.predicate.value === `${ACL_NS}accessTo`)).toBe(false);
  });

  it("includes a dcterms:created timestamp", async () => {
    const message = buildAccessRequestMessage("type", requesterWebId, classUri);
    const quads = await parseQuads(message, "https://owner.example/inbox/msg");
    expect(
      quads.some((quad) => quad.predicate.value === "http://purl.org/dc/terms/created")
    ).toBe(true);
  });
});

// ─── parseAccessRequestMessage (type) ────────────────────────────────────────

describe('parseAccessRequestMessage (type)', () => {
  it("parses a type access request built by buildAccessRequestMessage", async () => {
    const messageUri = "https://owner.example/inbox/msg-type";
    const requesterWebId = "https://requester.example/profile/card#me";
    const classUri = "http://schema.org/ImageObject";

    const message = buildAccessRequestMessage("type", requesterWebId, classUri);
    const result = parseAccessRequestMessage(messageUri, await parseQuads(message, messageUri));

    expect(result).not.toBeNull();
    expect(result?.messageUri).toBe(messageUri);
    expect(result?.requesterWebId).toBe(requesterWebId);
    expect(result?.requestType).toBe("type");
    expect(result?.forClass).toBe(classUri);
  });

  it("does not populate accessTo for a type request", async () => {
    const message = buildAccessRequestMessage(
      "type",
      "https://requester.example/profile/card#me",
      "http://schema.org/ImageObject"
    );
    const result = parseAccessRequestMessage("https://owner.example/inbox/msg", await parseQuads(message, "https://owner.example/inbox/msg"));
    expect(result?.accessTo).toBe("");
  });

  it("returns null when solid-access:forClass is missing on a type request", () => {
    const turtle = `
      @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
      @prefix acl: <${ACL_NS}> .
      @prefix solid-access: <${SOLID_ACCESS_NS}> .
      <> rdf:type solid-access:TypeAccessRequest ;
         acl:agent <https://requester.example/profile/card#me> .
    `;
    expect(parseAccessRequestMessage("https://owner.example/inbox/msg", turtle)).toBeNull();
  });
});

// ─── only the message's own IRI statements count ────────────────────────────

describe("inbox message parsers read only what the message states about itself", () => {
  const MESSAGE = "https://owner.example/inbox/msg-1";
  const REQUESTER = "https://requester.example/profile/card#me";
  const FILE = "https://owner.example/my-solid-app/photo/";
  const IMAGE_CLASS = "http://schema.org/ImageObject";
  const PREFIXES = `
    @prefix acl: <${ACL_NS}> .
    @prefix sa: <${SOLID_ACCESS_NS}> .
    @prefix dcterms: <http://purl.org/dc/terms/> .
  `;
  // What a value that tries to end its own IRI token looks like.
  const BREAKOUT = "https://owner.example/#> ; acl:agent <https://evil.example/#me";

  it("accepts a request whose requester, target and class are IRIs stated about the message", () => {
    expect(
      parseAccessRequestMessage(MESSAGE, `${PREFIXES} <> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> .`),
    ).toMatchObject({ requestType: "file", requesterWebId: REQUESTER, accessTo: FILE });
    expect(
      parseAccessRequestMessage(MESSAGE, `${PREFIXES} <> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <${IMAGE_CLASS}> .`),
    ).toMatchObject({ requestType: "type", requesterWebId: REQUESTER, forClass: IMAGE_CLASS });
  });

  it.each([
    ["acl:accessTo", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo "${BREAKOUT}" .`],
    ["acl:agent", `<> a sa:CatalogAccessRequest ; acl:agent "${BREAKOUT}" ; acl:accessTo <${FILE}> .`],
    ["solid-access:forClass", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass "${IMAGE_CLASS}" .`],
    ["acl:agent next to an IRI", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}>, "${BREAKOUT}" ; acl:accessTo <${FILE}> .`],
  ])("is not a request when %s is a literal", (_label, body) => {
    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${body}`)).toBeNull();
  });

  it.each([
    ["the request class", `<https://other.example/doc> a sa:FileAccessRequest . <> acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> .`],
    ["the requester", `<> a sa:FileAccessRequest ; acl:accessTo <${FILE}> . <https://other.example/doc> acl:agent <${REQUESTER}> .`],
    ["the target", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> . <https://other.example/doc> acl:accessTo <${FILE}> .`],
    ["the class", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> . _:other sa:forClass <${IMAGE_CLASS}> .`],
  ])("is not a request when %s is stated about another subject", (_label, body) => {
    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${body}`)).toBeNull();
  });

  it.each([
    ["two requesters", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}>, <https://second.example/#me> ; acl:accessTo <${FILE}> .`],
    ["two targets", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}>, <https://owner.example/> .`],
    ["two classes", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <${IMAGE_CLASS}>, <http://schema.org/VideoObject> .`],
    ["two request classes", `<> a sa:FileAccessRequest, sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> ; sa:forClass <${IMAGE_CLASS}> .`],
  ])("is not a request when the message gives %s", (_label, body) => {
    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${body}`)).toBeNull();
  });

  it("still reads a request that repeats the same statement", () => {
    const body = `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> . <> acl:agent <${REQUESTER}> .`;

    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${body}`)?.requesterWebId).toBe(REQUESTER);
  });

  it("takes the timestamp only from a literal stated about the message", () => {
    const stated = `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> ; dcterms:created "2026-05-20T10:00:00Z" .`;
    const elsewhere = `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> . <https://other.example/doc> dcterms:created "2099-01-01T00:00:00Z" .`;
    const asIri = `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> ; dcterms:created <https://other.example/when> .`;

    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${stated}`)?.timestamp).toBe("2026-05-20T10:00:00Z");
    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${elsewhere}`)?.timestamp).toBe("");
    expect(parseAccessRequestMessage(MESSAGE, `${PREFIXES} ${asIri}`)?.timestamp).toBe("");
  });

  it("never sets invalidReason itself", () => {
    const request = parseAccessRequestMessage(MESSAGE, `${PREFIXES} <> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${FILE}> .`);

    expect(request).not.toBeNull();
    expect(request).not.toHaveProperty("invalidReason");
  });

  it.each([
    ["rejection", "sa:AccessRejected", parseAccessRejectionMessage],
    ["approval", "sa:AccessApproved", parseAccessApprovalMessage],
  ])("applies the same rule to a %s", (_label, messageClass, parse) => {
    expect(parse(MESSAGE, `${PREFIXES} <> a ${messageClass} ; acl:accessTo <${FILE}> .`)).toEqual({
      messageUri: MESSAGE,
      accessTo: FILE,
    });
    expect(parse(MESSAGE, `${PREFIXES} <> a ${messageClass} ; acl:accessTo "${FILE}" .`)).toBeNull();
    expect(parse(MESSAGE, `${PREFIXES} <> a ${messageClass} . <https://other.example/doc> acl:accessTo <${FILE}> .`)).toBeNull();
    expect(parse(MESSAGE, `${PREFIXES} <https://other.example/doc> a ${messageClass} . <> acl:accessTo <${FILE}> .`)).toBeNull();
  });
});

// ─── Messages as JSON-LD (#270) ──────────────────────────────────────────────

describe("messages as JSON-LD (#270)", () => {
  const MESSAGE_URI = "https://owner.example/inbox/msg-jsonld";
  const REQUESTER = "https://requester.example/profile/card#me";
  const OWNER = "https://owner.example/profile/card#me";
  const FOLDER = "https://owner.example/files/videos/";
  const IMAGE_CLASS = "http://schema.org/ImageObject";

  const BUILDERS: Array<[string, (contentType?: InboxMessageContentType) => string]> = [
    ["catalog access request", (contentType) => buildAccessRequestMessage("catalog", REQUESTER, OWNER, contentType)],
    ["file access request", (contentType) => buildAccessRequestMessage("file", REQUESTER, FOLDER, contentType)],
    ["type access request", (contentType) => buildAccessRequestMessage("type", REQUESTER, IMAGE_CLASS, contentType)],
    ["approval", (contentType) => buildAccessApprovalMessage(OWNER, contentType)],
    ["rejection", (contentType) => buildAccessRejectionMessage(FOLDER, contentType)],
  ];

  /** The statements in a form that compares by value, in a fixed order. */
  const asText = (quads: readonly Quad[]) =>
    quads
      .map(({ subject, predicate, object }) =>
        [subject.value, predicate.value, object.termType, object.value, object.termType === "Literal" ? object.datatype.value : ""].join(" "),
      )
      .sort();

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(BUILDERS)("writes a %s as JSON-LD by default, with the same statements as its Turtle form", async (_kind, build) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T10:00:00.000Z") });
    const jsonLd = build();
    const turtle = build(CONTENT_TYPES.TURTLE);
    vi.useRealTimers();

    const fromJsonLd = await parseInboxDocument(MESSAGE_URI, jsonLd, CONTENT_TYPES.JSON_LD);
    const fromTurtle = await parseInboxDocument(MESSAGE_URI, turtle, CONTENT_TYPES.TURTLE);

    expect(fromJsonLd.length).toBeGreaterThanOrEqual(3);
    expect(asText(fromJsonLd)).toEqual(asText(fromTurtle));
    expect(fromJsonLd.every(({ subject }) => subject.value === MESSAGE_URI)).toBe(true);
  });

  it.each(BUILDERS)("writes a %s with its context inside the message", (_kind, build) => {
    const message = JSON.parse(build());
    expect(message["@id"]).toBe("");
    expect(message["@context"]).toEqual({
      acl: ACL_NS,
      dcterms: "http://purl.org/dc/terms/",
      "solid-access": SOLID_ACCESS_NS,
      xsd: "http://www.w3.org/2001/XMLSchema#",
    });
  });

  it.each([
    ["a compact IRI with a prefix of the message", "acl:Read"],
    ["a blank node", "_:b0"],
    ["a keyword", "@type"],
  ])("refuses to write %s where an IRI belongs", (_what, iri) => {
    expect(() => buildAccessRequestMessage("file", REQUESTER, iri)).toThrow("Refusing to write an IRI");
    expect(() => buildAccessRequestMessage("file", iri, FOLDER)).toThrow("Refusing to write an IRI");
    expect(() => buildAccessApprovalMessage(iri)).toThrow("Refusing to write an IRI");
  });

  it("reads only what a JSON-LD message states about itself", async () => {
    const message = JSON.stringify({
      "@context": { acl: ACL_NS, sa: SOLID_ACCESS_NS },
      "@graph": [
        { "@id": "", "@type": "sa:FileAccessRequest", "acl:accessTo": { "@id": FOLDER } },
        { "@id": "https://other.example/doc", "acl:agent": { "@id": REQUESTER } },
      ],
    });
    const statements = await parseInboxDocument(MESSAGE_URI, message, CONTENT_TYPES.JSON_LD);
    expect(statements).toHaveLength(3);
    expect(parseAccessRequestMessage(MESSAGE_URI, statements)).toBeNull();
  });
});

// ─── parseInboxDocument ──────────────────────────────────────────────────────

describe("parseInboxDocument", () => {
  const INBOX = "https://alice.example/inbox/";
  const TURTLE_LISTING = `<> <${LDP_NS}contains> <msg1> .`;
  const JSON_LD_LISTING = JSON.stringify({ "@id": "", [`${LDP_NS}contains`]: [{ "@id": "msg1" }] });

  it.each([null, "", "text/turtle", "text/turtle; charset=utf-8", "text/plain"])(
    "reads Turtle when the content type is %j",
    async (contentType) => {
      const statements = await parseInboxDocument(INBOX, TURTLE_LISTING, contentType);
      expect(parseContainedResourceUris(INBOX, statements)).toEqual([`${INBOX}msg1`]);
    },
  );

  it.each(["application/ld+json", "application/ld+json; charset=utf-8", "Application/LD+JSON"])(
    "reads JSON-LD when the content type is %j",
    async (contentType) => {
      const statements = await parseInboxDocument(INBOX, JSON_LD_LISTING, contentType);
      expect(parseContainedResourceUris(INBOX, statements)).toEqual([`${INBOX}msg1`]);
    },
  );

  it("rejects JSON-LD whose context lies elsewhere, without loading it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const message = JSON.stringify({ "@context": "https://www.w3.org/ns/activitystreams", "@id": "", type: "Offer" });
    try {
      await expect(parseInboxDocument(`${INBOX}msg1`, message, CONTENT_TYPES.JSON_LD)).rejects.toThrow(
        "https://www.w3.org/ns/activitystreams",
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("rejects a JSON-LD body that is not JSON", async () => {
    await expect(parseInboxDocument(`${INBOX}msg1`, TURTLE_LISTING, CONTENT_TYPES.JSON_LD)).rejects.toThrow();
  });

  it("rejects a Turtle body that is not Turtle", async () => {
    await expect(parseInboxDocument(`${INBOX}msg1`, JSON_LD_LISTING, CONTENT_TYPES.TURTLE)).rejects.toThrow();
  });
});
