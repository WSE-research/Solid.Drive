/**
 * A small in-memory stand-in for a Solid server, enough for the starred
 * document: GET and HEAD with an entity tag and `Accept-Patch: text/n3`,
 * `PUT` with `If-None-Match: *` and `If-Match`, N3 Patch
 * (`solid:InsertDeletePatch`, 409 when a statement to delete is missing),
 * and an access rule `<doc>.acl` announced with `Link: rel="acl"`.
 */

import { Parser as N3Parser, Store as N3Store, Writer as N3Writer } from "n3";
import { vi } from "vitest";
import type { FetchFn } from "@/types";

export interface FakeRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export interface FakePodOptions {
  /** Whether reads advertise N3 Patch. Default true. */
  n3Patch?: boolean;
  /** Whether HEAD answers announce an access rule. Default true. */
  aclLink?: boolean;
  /**
   * Called before each request is handled. Returning a Response answers the
   * request with it instead.
   */
  intercept?: (request: FakeRequest, pod: FakePod) => Response | undefined | Promise<Response | undefined>;
}

export interface FakePod {
  documents: Map<string, { body: string; version: number }>;
  requests: FakeRequest[];
  fetch: FetchFn;
  /** The statements of a document, as N-Triples, sorted. */
  statements: (uri: string) => string[];
  /** Puts a document in place, as another client would. */
  put: (uri: string, body: string) => void;
}

const toNTriples = (body: string, baseIRI: string): string[] =>
  new N3Writer({ format: "N-Triples" })
    .quadsToString(new N3Parser({ baseIRI }).parse(body))
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .sort();

function block(patch: string, name: "inserts" | "deletes"): string {
  const match = new RegExp(`solid:${name} \\{\\n([\\s\\S]*?)\\}`).exec(patch);
  return match ? match[1] : "";
}

export function createFakePod(options: FakePodOptions = {}): FakePod {
  const { n3Patch = true, aclLink = true } = options;
  const documents = new Map<string, { body: string; version: number }>();
  const requests: FakeRequest[] = [];
  let versionCounter = 0;

  const store = (uri: string, body: string) => {
    versionCounter += 1;
    documents.set(uri, { body, version: versionCounter });
  };

  const fetchMock = vi.fn();
  const pod: FakePod = {
    documents,
    requests,
    fetch: fetchMock as unknown as FetchFn,
    statements: (uri) => {
      const document = documents.get(uri);
      return document ? toNTriples(document.body, uri) : [];
    },
    put: store,
  };

  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = { ...((init?.headers as Record<string, string> | undefined) ?? {}) };
    const body = typeof init?.body === "string" ? init.body : undefined;
    const request: FakeRequest = { url, method, headers, body };
    requests.push(request);

    const intercepted = await options.intercept?.(request, pod);
    if (intercepted) return intercepted;

    const document = documents.get(url);
    const etag = document ? `"v${document.version}"` : undefined;

    if (method === "GET" || method === "HEAD") {
      if (!document) return new Response(null, { status: 404, statusText: "Not Found" });
      const responseHeaders: Record<string, string> = { "Content-Type": "text/turtle", ETag: etag! };
      if (n3Patch) responseHeaders["Accept-Patch"] = "text/n3";
      if (aclLink && !url.endsWith(".acl")) responseHeaders.Link = `<${url}.acl>; rel="acl"`;
      return new Response(method === "HEAD" ? null : document.body, { status: 200, headers: responseHeaders });
    }

    if (method === "PUT") {
      if (headers["If-None-Match"] === "*" && document) return new Response(null, { status: 412 });
      if (headers["If-Match"] && headers["If-Match"] !== etag) return new Response(null, { status: 412 });
      store(url, body ?? "");
      return new Response(null, { status: document ? 205 : 201 });
    }

    if (method === "PATCH") {
      if (!n3Patch) return new Response(null, { status: 415 });
      if (!document) return new Response(null, { status: 404 });
      const current = new N3Store(new N3Parser({ baseIRI: url }).parse(document.body));
      const deletes = new N3Parser({ baseIRI: url }).parse(block(body ?? "", "deletes"));
      const inserts = new N3Parser({ baseIRI: url }).parse(block(body ?? "", "inserts"));
      if (deletes.some((q) => current.countQuads(q.subject, q.predicate, q.object, q.graph) === 0)) {
        return new Response(null, { status: 409, statusText: "Conflict" });
      }
      current.removeQuads(deletes);
      current.addQuads(inserts);
      store(url, new N3Writer({ format: "N-Triples" }).quadsToString(current.getQuads(null, null, null, null)));
      return new Response(null, { status: 205 });
    }

    if (method === "DELETE") {
      documents.delete(url);
      return new Response(null, { status: 205 });
    }

    return new Response(null, { status: 405 });
  });

  return pod;
}
