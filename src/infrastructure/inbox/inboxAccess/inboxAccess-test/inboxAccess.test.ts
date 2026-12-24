import { describe, it, expect, vi } from "vitest";
import type { FetchFn } from "@/types/solid";
import {
  discoverInboxUri,
  postCatalogAccessRequest,
  postFileAccessRequest,
  postTypeAccessRequest,
  postRejectionNotification,
  postApprovalNotification,
  listOutcomeNotifications,
  listAccessRequests,
  deleteAccessRequest,
} from '../inboxAccess-file/inboxAccess';
import {
  buildAccessRequestMessage,
  buildAccessRejectionMessage,
  buildAccessApprovalMessage,
  parseAccessApprovalMessage,
  parseAccessRejectionMessage,
  parseAccessRequestMessage,
  parseInboxDocument,
} from "../../inboxMessages";
import { CONTENT_TYPES } from "@/config";

const LDP_NS = "http://www.w3.org/ns/ldp#";

const PROFILE_WITH_INBOX = `
  @prefix ldp: <${LDP_NS}> .
  <https://alice.example/profile/card#me> ldp:inbox <https://alice.example/inbox/> .
`;

const INBOX_WITH_TWO_MESSAGES = `
  @prefix ldp: <${LDP_NS}> .
  <https://alice.example/inbox/> ldp:contains <https://alice.example/inbox/msg1>, <https://alice.example/inbox/msg2> .
`;

/** A response header that says the body is JSON-LD. */
const JSON_LD_HEADERS = { "Content-Type": "application/ld+json" };

const makeFetch = (responses: Record<string, { status: number; headers?: Record<string, string>; body?: string }>) =>
  vi.fn(async (url: RequestInfo, init?: RequestInit) => {
    const urlStr = url as string;
    const key = `${init?.method ?? "GET"} ${urlStr}`;
    const match = responses[key] ?? responses[urlStr] ?? { status: 404 };
    return {
      ok: match.status >= 200 && match.status < 300,
      status: match.status,
      statusText: String(match.status),
      headers: { get: (header: string) => match.headers?.[header] ?? null },
      text: async () => match.body ?? "",
    } as unknown as Response;
  });

// ─── discoverInboxUri ─────────────────────────────────────────────────────────

describe("discoverInboxUri", () => {
  it("fetches the profile and returns the inbox URI", async () => {
    const mockFetch = makeFetch({
      "https://alice.example/profile/card": { status: 200, body: PROFILE_WITH_INBOX },
    });
    const result = await discoverInboxUri("https://alice.example/profile/card#me", mockFetch);
    expect(result).toBe("https://alice.example/inbox/");
  });

  it("throws when the profile fetch fails", async () => {
    const mockFetch = makeFetch({
      "https://alice.example/profile/card": { status: 404 },
    });
    await expect(discoverInboxUri("https://alice.example/profile/card#me", mockFetch)).rejects.toThrow("404");
  });

  it("strips the WebID fragment to fetch the profile document", async () => {
    const mockFetch = makeFetch({
      "https://alice.example/profile/card": { status: 200, body: PROFILE_WITH_INBOX },
    });
    await discoverInboxUri("https://alice.example/profile/card#me", mockFetch);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://alice.example/profile/card",
      expect.objectContaining({ headers: expect.objectContaining({ Accept: "text/turtle" }) })
    );
  });

  it("rejects when the profile states an inbox only for another subject (#271)", async () => {
    const mockFetch = makeFetch({
      "https://alice.example/profile/card": {
        status: 200,
        body: `
          @prefix ldp: <${LDP_NS}> .
          <#me> <http://xmlns.com/foaf/0.1/knows> <https://bob.example/profile/card#me> .
          <https://bob.example/profile/card#me> ldp:inbox <https://bob.example/inbox/> .
        `,
      },
    });
    await expect(discoverInboxUri("https://alice.example/profile/card#me", mockFetch)).rejects.toThrow("No ldp:inbox found");
  });
});

// ─── postCatalogAccessRequest ─────────────────────────────────────────────────

describe("postCatalogAccessRequest", () => {
  it("POSTs to the inbox URI as JSON-LD (#270)", async () => {
    const mockFetch = makeFetch({ "POST https://alice.example/inbox/": { status: 201 } });
    await postCatalogAccessRequest(
      "https://alice.example/inbox/",
      "https://requester.example/profile/card#me",
      "https://alice.example/profile/card#me",
      mockFetch
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "https://alice.example/inbox/",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "Content-Type": "application/ld+json" }),
      })
    );
  });

  it("throws when POST fails with non-2xx status", async () => {
    const mockFetch = makeFetch({ "POST https://alice.example/inbox/": { status: 403 } });
    await expect(
      postCatalogAccessRequest(
        "https://alice.example/inbox/",
        "https://requester.example/profile/card#me",
        "https://alice.example/profile/card#me",
        mockFetch
      )
    ).rejects.toThrow("403");
  });
});

// ─── postFileAccessRequest ────────────────────────────────────────────────────

describe("postFileAccessRequest", () => {
  it("POSTs a file access request to the inbox", async () => {
    const mockFetch = makeFetch({ "POST https://alice.example/inbox/": { status: 201 } });
    await postFileAccessRequest(
      "https://alice.example/inbox/",
      "https://requester.example/profile/card#me",
      "https://alice.example/files/videos/",
      mockFetch
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "https://alice.example/inbox/",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("throws an error when POST returns a non-2xx status code", async () => {
    const mockFetch = makeFetch({ "POST https://alice.example/inbox/": { status: 500 } });
    await expect(
      postFileAccessRequest(
        "https://alice.example/inbox/",
        "https://requester.example/profile/card#me",
        "https://alice.example/files/videos/",
        mockFetch
      )
    ).rejects.toThrow("500");
  });
});

// ─── postTypeAccessRequest ────────────────────────────────────────────────────

describe("postTypeAccessRequest", () => {
  it("POSTs a type access request to the inbox as JSON-LD (#270)", async () => {
    const mockFetch = makeFetch({ "POST https://alice.example/inbox/": { status: 201 } });
    await postTypeAccessRequest(
      "https://alice.example/inbox/",
      "https://requester.example/profile/card#me",
      "http://schema.org/ImageObject",
      mockFetch
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "https://alice.example/inbox/",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "Content-Type": "application/ld+json" }),
      })
    );
  });

  it("sends a body containing solid-access:forClass with the class URI", async () => {
    let capturedBody = "";
    const mockFetch = vi.fn(async (_url: RequestInfo, init?: RequestInit) => {
      capturedBody = (init?.body as string) ?? "";
      return { ok: true, status: 201, statusText: "Created", text: async () => "" } as unknown as Response;
    });
    await postTypeAccessRequest(
      "https://alice.example/inbox/",
      "https://requester.example/profile/card#me",
      "http://schema.org/ImageObject",
      mockFetch as unknown as FetchFn
    );
    expect(capturedBody).toContain("forClass");
    expect(capturedBody).toContain("http://schema.org/ImageObject");
  });

  it("throws when POST returns a non-2xx status code", async () => {
    const mockFetch = makeFetch({ "POST https://alice.example/inbox/": { status: 500 } });
    await expect(
      postTypeAccessRequest(
        "https://alice.example/inbox/",
        "https://requester.example/profile/card#me",
        "http://schema.org/ImageObject",
        mockFetch
      )
    ).rejects.toThrow("500");
  });
});

// ─── postRejectionNotification ────────────────────────────────────────────────

describe("postRejectionNotification", () => {
  it("POSTs a rejection message to the requester's inbox", async () => {
    const mockFetch = makeFetch({ "POST https://requester.example/inbox/": { status: 201 } });
    await postRejectionNotification(
      "https://requester.example/inbox/",
      "https://alice.example/files/videos/",
      mockFetch
    );
    expect(mockFetch).toHaveBeenCalledWith(
      "https://requester.example/inbox/",
      expect.objectContaining({ method: "POST" })
    );
  });
});

// ─── postApprovalNotification ─────────────────────────────────────────────────

describe("postApprovalNotification", () => {
  it("POSTs an approval message to the requester's inbox", async () => {
    const mockFetch = makeFetch({ "POST https://requester.example/inbox/": { status: 201 } });
    await postApprovalNotification("https://requester.example/inbox/", "https://owner.example/profile/card#me", mockFetch);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://requester.example/inbox/",
      expect.objectContaining({ method: "POST" })
    );
  });
});

// ─── listAccessRequests ───────────────────────────────────────────────────────

describe("listAccessRequests", () => {
  it("returns an empty array when the inbox returns 404", async () => {
    const mockFetch = makeFetch({ "https://alice.example/inbox/": { status: 404 } });
    const result = await listAccessRequests("https://alice.example/inbox/", mockFetch);
    expect(result).toEqual([]);
  });

  it("throws when the inbox returns a non-404 error", async () => {
    const mockFetch = makeFetch({ "https://alice.example/inbox/": { status: 403 } });
    await expect(listAccessRequests("https://alice.example/inbox/", mockFetch)).rejects.toThrow("403");
  });

  it("returns parsed access requests from inbox messages", async () => {
    const requesterWebId = "https://requester.example/profile/card#me";
    const accessTo = "https://alice.example/profile/card#me";
    const requestTurtle = buildAccessRequestMessage("catalog", requesterWebId, accessTo, CONTENT_TYPES.TURTLE);

    const mockFetch = makeFetch({
      "https://alice.example/inbox/": { status: 200, body: INBOX_WITH_TWO_MESSAGES },
      "https://alice.example/inbox/msg1": { status: 200, body: requestTurtle },
      "https://alice.example/inbox/msg2": { status: 404 },
    });

    const result = await listAccessRequests("https://alice.example/inbox/", mockFetch);
    expect(result).toHaveLength(1);
    expect(result[0].requesterWebId).toBe(requesterWebId);
    expect(result[0].accessTo).toBe(accessTo);
    expect(result[0].requestType).toBe("catalog");
  });

  it("skips messages that are not access requests", async () => {
    const nonRequestTurtle = `@prefix foaf: <http://xmlns.com/foaf/0.1/> . <> foaf:name "irrelevant" .`;
    const mockFetch = makeFetch({
      "https://alice.example/inbox/": { status: 200, body: INBOX_WITH_TWO_MESSAGES },
      "https://alice.example/inbox/msg1": { status: 200, body: nonRequestTurtle },
      "https://alice.example/inbox/msg2": { status: 200, body: nonRequestTurtle },
    });

    const result = await listAccessRequests("https://alice.example/inbox/", mockFetch);
    expect(result).toEqual([]);
  });

  it("skips messages and returns them excluded when individual message fetch throws", async () => {
    const mockFetch = vi.fn(async (url: RequestInfo) => {
      const urlStr = url as string;
      if (urlStr === "https://alice.example/inbox/") {
        return { ok: true, status: 200, headers: new Headers(), text: () => Promise.resolve(INBOX_WITH_TWO_MESSAGES) };
      }
      throw new Error("network error");
    });

    const result = await listAccessRequests("https://alice.example/inbox/", mockFetch as unknown as FetchFn);
    expect(result).toEqual([]);
  });
});

// ─── listOutcomeNotifications ─────────────────────────────────────────────────

describe("listOutcomeNotifications", () => {
  const INBOX = "https://requester.example/inbox/";
  const inboxTurtle = `
    @prefix ldp: <${LDP_NS}> .
    <${INBOX}> ldp:contains <${INBOX}msg1>, <${INBOX}msg2> .
  `;

  it("returns empty outcomes when the inbox fetch fails", async () => {
    const mockFetch = makeFetch({ [INBOX]: { status: 500 } });
    expect(await listOutcomeNotifications(INBOX, mockFetch)).toEqual({ approvals: [], rejections: [] });
  });

  it("sorts each message into approvals or rejections in a single pass", async () => {
    const accessTo = "https://owner.example/profile/card#me";
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: inboxTurtle },
      [`${INBOX}msg1`]: { status: 200, body: buildAccessApprovalMessage(accessTo, CONTENT_TYPES.TURTLE) },
      [`${INBOX}msg2`]: { status: 200, body: buildAccessRejectionMessage(accessTo, CONTENT_TYPES.TURTLE) },
    });

    const { approvals, rejections } = await listOutcomeNotifications(INBOX, mockFetch);
    expect(approvals.map((a) => a.messageUri)).toEqual([`${INBOX}msg1`]);
    expect(rejections.map((r) => r.messageUri)).toEqual([`${INBOX}msg2`]);
  });

  it("fetches each message only once", async () => {
    const accessTo = "https://owner.example/profile/card#me";
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: inboxTurtle },
      [`${INBOX}msg1`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessApprovalMessage(accessTo) },
      [`${INBOX}msg2`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessRejectionMessage(accessTo) },
    });

    await listOutcomeNotifications(INBOX, mockFetch);
    const messageFetches = mockFetch.mock.calls.filter(([url]) => String(url).startsWith(`${INBOX}msg`));
    expect(messageFetches).toHaveLength(2);
  });

  it("skips messages that fail or are neither approval nor rejection", async () => {
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: inboxTurtle },
      [`${INBOX}msg1`]: { status: 403 },
      [`${INBOX}msg2`]: { status: 200, body: `<> a <http://example.org/Other> .` },
    });

    expect(await listOutcomeNotifications(INBOX, mockFetch)).toEqual({ approvals: [], rejections: [] });
  });
});

// ─── Linked Data Notifications syntax (#270) ──────────────────────────────────

describe("inbox messages in JSON-LD (#270)", () => {
  const INBOX = "https://alice.example/inbox/";
  const REQUESTER = "https://requester.example/profile/card#me";
  const OWNER = "https://alice.example/profile/card#me";
  const FOLDER = "https://alice.example/files/videos/";
  const IMAGE_CLASS = "http://schema.org/ImageObject";

  /** A fetch whose inbox, like an LDN receiver that only takes JSON-LD, refuses every other syntax. */
  const jsonLdOnlyInbox = () =>
    vi.fn(async (_url: RequestInfo, init?: RequestInit) => {
      const contentType = new Headers(init?.headers).get("Content-Type");
      const status = contentType === CONTENT_TYPES.JSON_LD ? 201 : 415;
      return { ok: status === 201, status, statusText: String(status), headers: new Headers(), text: async () => "" } as unknown as Response;
    });

  /** What the message posted by `mockFetch` states, read as its Content-Type says. */
  async function postedStatements(mockFetch: ReturnType<typeof jsonLdOnlyInbox>, messageUri: string) {
    const [, init] = mockFetch.mock.calls[0];
    return parseInboxDocument(messageUri, init?.body as string, new Headers(init?.headers).get("Content-Type"));
  }

  it.each([
    ["catalog access request", (f: FetchFn) => postCatalogAccessRequest(INBOX, REQUESTER, OWNER, f), { requestType: "catalog", requesterWebId: REQUESTER, accessTo: OWNER }],
    ["file access request", (f: FetchFn) => postFileAccessRequest(INBOX, REQUESTER, FOLDER, f), { requestType: "file", requesterWebId: REQUESTER, accessTo: FOLDER }],
    ["file type access request", (f: FetchFn) => postTypeAccessRequest(INBOX, REQUESTER, IMAGE_CLASS, f), { requestType: "type", requesterWebId: REQUESTER, forClass: IMAGE_CLASS }],
  ])("delivers a %s to an inbox that accepts only JSON-LD", async (_kind, send, expected) => {
    const mockFetch = jsonLdOnlyInbox();
    await expect(send(mockFetch as unknown as FetchFn)).resolves.toBeUndefined();
    const messageUri = `${INBOX}msg`;
    expect(parseAccessRequestMessage(messageUri, await postedStatements(mockFetch, messageUri))).toMatchObject({ messageUri, ...expected });
  });

  it("delivers an approval to an inbox that accepts only JSON-LD", async () => {
    const mockFetch = jsonLdOnlyInbox();
    await postApprovalNotification(INBOX, OWNER, mockFetch as unknown as FetchFn);
    const messageUri = `${INBOX}msg`;
    expect(parseAccessApprovalMessage(messageUri, await postedStatements(mockFetch, messageUri))).toEqual({ messageUri, accessTo: OWNER });
  });

  it("delivers a rejection to an inbox that accepts only JSON-LD", async () => {
    const mockFetch = jsonLdOnlyInbox();
    await postRejectionNotification(INBOX, FOLDER, mockFetch as unknown as FetchFn);
    const messageUri = `${INBOX}msg`;
    expect(parseAccessRejectionMessage(messageUri, await postedStatements(mockFetch, messageUri))).toEqual({ messageUri, accessTo: FOLDER });
  });

  it("asks for Turtle or JSON-LD when it reads the inbox and its messages", async () => {
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: INBOX_WITH_TWO_MESSAGES },
      [`${INBOX}msg1`]: { status: 404 },
      [`${INBOX}msg2`]: { status: 404 },
    });
    await listAccessRequests(INBOX, mockFetch);
    await listOutcomeNotifications(INBOX, mockFetch);
    const accepts = mockFetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("Accept"));
    expect(accepts).toHaveLength(6);
    expect(accepts.every((accept) => accept === "text/turtle, application/ld+json;q=0.9")).toBe(true);
  });

  it("lists requests from an inbox whose listing and messages come as JSON-LD", async () => {
    const listing = JSON.stringify({ "@id": "", [`${LDP_NS}contains`]: [{ "@id": "msg1" }, { "@id": "msg2" }] });
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, headers: { "Content-Type": "application/ld+json; charset=utf-8" }, body: listing },
      [`${INBOX}msg1`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessRequestMessage("file", REQUESTER, FOLDER) },
      [`${INBOX}msg2`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessRequestMessage("type", REQUESTER, IMAGE_CLASS) },
    });

    const requests = await listAccessRequests(INBOX, mockFetch);
    expect(requests.map(({ messageUri, requestType }) => [messageUri, requestType]).sort()).toEqual([
      [`${INBOX}msg1`, "file"],
      [`${INBOX}msg2`, "type"],
    ]);
  });

  it("lists requests from an inbox that holds one message in each syntax", async () => {
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: INBOX_WITH_TWO_MESSAGES },
      [`${INBOX}msg1`]: { status: 200, headers: { "Content-Type": "text/turtle" }, body: buildAccessRequestMessage("catalog", REQUESTER, OWNER, CONTENT_TYPES.TURTLE) },
      [`${INBOX}msg2`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessRequestMessage("file", REQUESTER, FOLDER) },
    });

    const requests = await listAccessRequests(INBOX, mockFetch);
    expect(requests.map(({ requestType }) => requestType).sort()).toEqual(["catalog", "file"]);
  });

  it("reads approvals and rejections that come as JSON-LD", async () => {
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: INBOX_WITH_TWO_MESSAGES },
      [`${INBOX}msg1`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessApprovalMessage(OWNER) },
      [`${INBOX}msg2`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessRejectionMessage(FOLDER) },
    });

    expect(await listOutcomeNotifications(INBOX, mockFetch)).toEqual({
      approvals: [{ messageUri: `${INBOX}msg1`, accessTo: OWNER }],
      rejections: [{ messageUri: `${INBOX}msg2`, accessTo: FOLDER }],
    });
  });

  it("skips a JSON-LD message whose context would have to be loaded from elsewhere", async () => {
    const remote = JSON.stringify({ "@context": "https://www.w3.org/ns/activitystreams", "@id": "", type: "Offer" });
    const mockFetch = makeFetch({
      [INBOX]: { status: 200, body: INBOX_WITH_TWO_MESSAGES },
      [`${INBOX}msg1`]: { status: 200, headers: JSON_LD_HEADERS, body: remote },
      [`${INBOX}msg2`]: { status: 200, headers: JSON_LD_HEADERS, body: buildAccessRequestMessage("catalog", REQUESTER, OWNER) },
    });

    const requests = await listAccessRequests(INBOX, mockFetch);
    expect(requests.map(({ messageUri }) => messageUri)).toEqual([`${INBOX}msg2`]);
    expect(mockFetch.mock.calls.map(([url]) => url)).not.toContain("https://www.w3.org/ns/activitystreams");
  });
});

// ─── deleteAccessRequest ──────────────────────────────────────────────────────

describe("deleteAccessRequest", () => {
  it("sends a DELETE request to the message URI", async () => {
    const mockFetch = makeFetch({ "DELETE https://alice.example/inbox/msg1": { status: 200 } });
    await deleteAccessRequest("https://alice.example/inbox/msg1", mockFetch);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://alice.example/inbox/msg1",
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("does not throw when DELETE returns 404", async () => {
    const mockFetch = makeFetch({ "DELETE https://alice.example/inbox/msg1": { status: 404 } });
    await expect(deleteAccessRequest("https://alice.example/inbox/msg1", mockFetch)).resolves.toBeUndefined();
  });

  it("throws when DELETE returns a non-404 error", async () => {
    const mockFetch = makeFetch({ "DELETE https://alice.example/inbox/msg1": { status: 403 } });
    await expect(deleteAccessRequest("https://alice.example/inbox/msg1", mockFetch)).rejects.toThrow("403");
  });
});
