/**
 * A small in-memory Solid server for tests that run uploads and the
 * Recycle Bin end to end, with the real catalog, copy, delete, and
 * access-control code. It behaves like Community Solid Server wherever
 * that code depends on how the server answers.
 *
 * A container lists its children with `ldp:contains` and leaves out `.acl`
 * files. Creating a container that already exists, or deleting one that
 * still has children, answers 409. Deleting a resource deletes its `.acl`
 * as well.
 *
 * Every resource has a strong ETag, and writes honour `If-Match` and
 * `If-None-Match: *`. The pod does not offer PATCH, so catalog writes
 * always take the conditional PUT path. `GET` and `HEAD` send the `Link`
 * header that points to the access rule and a `WAC-Allow` header that
 * grants the user everything, so the real permission checks run.
 *
 * URLs are checked the way the server checks them for a signed-in
 * request, which is how the app always asks. A path segment the server
 * would encode differently, such as `a+b.txt` for `a%2Bb.txt`, answers
 * 401: Community Solid Server serves the canonical URL, and the URL in
 * the DPoP proof of an authenticated request then no longer matches it.
 * An unauthenticated request for the same path would be served. A segment
 * that cannot be decoded, such as `100%.txt`, answers 500. The query and fragment are dropped, so a raw `what?.txt`
 * or `hash#tag.txt` is stored as `what` or `hash`.
 *
 * Access rules are stored but not enforced. Tests read them with
 * {@link FakePod.accessModes}, which applies them the way Web Access
 * Control does.
 */

import { Parser } from 'n3';
import type { FetchFn } from '@/types/solid';

const LDP_CONTAINS = 'http://www.w3.org/ns/ldp#contains';
const ACL = 'http://www.w3.org/ns/auth/acl#';
const FOAF_AGENT = 'http://xmlns.com/foaf/0.1/Agent';

/** One request the pod received. */
export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

interface StoredResource {
  body: string;
  contentType: string;
  version: number;
  /** When it was last written, in milliseconds; sent as `Last-Modified`. */
  modified: number;
}

/** Options of {@link FakePod}. */
export interface FakePodOptions {
  /**
   * Send weak entity tags (`W/"…"`), as some servers do. `If-Match`
   * compares strongly (RFC 9110), so it then never matches, and a client
   * has to fall back to `If-Unmodified-Since`, which the pod honours at
   * one-second resolution.
   */
  weakTags?: boolean;
}

function parentOf(url: string): string {
  return url.slice(0, url.lastIndexOf('/', url.length - 2) + 1);
}

/** The path as the server stores it, or null if a segment cannot be decoded. */
function canonicalPath(path: string): string | null {
  try {
    return path.split('/').map((segment) => encodeURIComponent(decodeURIComponent(segment))).join('/');
  } catch {
    return null;
  }
}

export class FakePod {
  readonly root: string;
  /** Every request, in order. */
  readonly requests: RecordedRequest[] = [];
  /**
   * Answers (or fails) a request before the pod handles it, when it
   * returns something. `nth` counts the requests with this method and URL,
   * starting at 1.
   */
  intercept: (request: RecordedRequest, nth: number) => Response | Error | undefined = () => undefined;

  private readonly resources = new Map<string, StoredResource>();
  private readonly containers = new Set<string>();
  private readonly seen = new Map<string, number>();
  private readonly weakTags: boolean;
  /** Advances two seconds per write, so every version has its own `Last-Modified`. */
  private clock = Date.UTC(2026, 0, 1);

  constructor(root = 'https://pod.example/', options: FakePodOptions = {}) {
    this.root = root;
    this.containers.add(root);
    this.weakTags = options.weakTags ?? false;
  }

  body(url: string): string | undefined {
    return this.resources.get(url)?.body;
  }

  has(url: string): boolean {
    return this.resources.has(url) || this.containers.has(url);
  }

  /** Stores a resource directly, creating its parent containers. */
  write(url: string, body: string, contentType = 'text/plain'): void {
    const version = (this.resources.get(url)?.version ?? 0) + 1;
    this.clock += 2000;
    this.resources.set(url, { body, contentType, version, modified: this.clock });
    this.ensureParents(url);
  }

  /** Creates a container directly, with its parents. */
  mkdir(url: string): void {
    this.containers.add(url);
    this.ensureParents(url);
  }

  /** The URLs of every stored resource whose body equals `body`. */
  urlsWithBody(body: string): string[] {
    return [...this.resources.entries()].filter(([, stored]) => stored.body === body).map(([url]) => url);
  }

  /** Every resource and container below `containerUrl`, access rules included. */
  descendants(containerUrl: string): string[] {
    return [...this.resources.keys(), ...this.containers].filter((url) => url !== containerUrl && url.startsWith(containerUrl)).sort();
  }

  /** The requests that changed something (`PUT`, `DELETE`, `PATCH`, `POST`), as `"METHOD url"`. */
  writes(): string[] {
    return this.requests.filter(({ method }) => method !== 'GET' && method !== 'HEAD').map(({ method, url }) => `${method} ${url}`);
  }

  /**
   * The access modes (`Read`, `Write`, `Append`, `Control`) that Web Access
   * Control gives `webId` on `url`: from the resource's own access-control
   * document through `acl:accessTo`, or else from the nearest one up the
   * tree through `acl:default`. A document in which no authorization
   * applies gives nobody anything; rules further up are not consulted.
   */
  accessModes(webId: string, url: string): string[] {
    let holder = url;
    while (!this.resources.has(`${holder}.acl`)) {
      if (holder === this.root) return [];
      holder = parentOf(holder);
    }
    const aclUrl = `${holder}.acl`;
    const quads = new Parser({ baseIRI: aclUrl }).parse(this.resources.get(aclUrl)!.body);
    const scope = holder === url ? `${ACL}accessTo` : `${ACL}default`;
    const modes = new Set<string>();
    for (const scoped of quads.filter((quad) => quad.predicate.value === scope && quad.object.value === holder)) {
      const authorization = quads.filter((quad) => quad.subject.equals(scoped.subject));
      const namesAgent = authorization.some(
        (quad) =>
          (quad.predicate.value === `${ACL}agent` && quad.object.value === webId) ||
          (quad.predicate.value === `${ACL}agentClass` && quad.object.value === FOAF_AGENT),
      );
      if (!namesAgent) continue;
      for (const quad of authorization) {
        if (quad.predicate.value === `${ACL}mode`) modes.add(quad.object.value.slice(ACL.length));
      }
    }
    return [...modes].sort();
  }

  readonly fetch: FetchFn = async (input, init) => {
    const parsed = new URL(String(input));
    parsed.hash = '';
    // The server names a resource by its path alone, as #211 measured (`Why?.txt` stored as `Why`).
    parsed.search = '';
    const url = parsed.href;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers as HeadersInit | undefined).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const request = { method, url, headers };
    this.requests.push(request);
    const key = `${method} ${url}`;
    const nth = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, nth);
    const injected = this.intercept(request, nth);
    if (injected instanceof Error) throw injected;
    if (injected) return injected;
    const canonical = canonicalPath(parsed.pathname);
    if (canonical === null) return new Response(null, { status: 500, statusText: 'Internal Server Error' });
    if (canonical !== parsed.pathname) return new Response(null, { status: 401, statusText: 'Unauthorized' });
    return this.handle(url, method, headers, init);
  };

  private ensureParents(url: string): void {
    let parent = parentOf(url);
    while (parent.length >= this.root.length) {
      this.containers.add(parent);
      parent = parentOf(parent);
    }
  }

  private children(containerUrl: string): string[] {
    return [...this.resources.keys(), ...this.containers].filter((url) => {
      if (url === containerUrl || !url.startsWith(containerUrl)) return false;
      const rest = url.slice(containerUrl.length);
      if (rest.endsWith('.acl')) return false;
      return !rest.replace(/\/$/, '').includes('/');
    });
  }

  private etagOf(url: string): string {
    const tag = `"v${this.resources.get(url)?.version ?? 0}"`;
    return this.weakTags ? `W/${tag}` : tag;
  }

  /** `If-Unmodified-Since` fails when the resource changed after that second. */
  private modifiedSince(resource: StoredResource, since: string): boolean {
    return Math.floor(resource.modified / 1000) > Math.floor(Date.parse(since) / 1000);
  }

  private commonHeaders(url: string): Record<string, string> {
    return {
      Link: `<${url}.acl>; rel="acl"`,
      'WAC-Allow': 'user="read write append control"',
    };
  }

  private async handle(url: string, method: string, headers: Record<string, string>, init?: RequestInit): Promise<Response> {
    const notFound = () => new Response(null, { status: 404, statusText: 'Not Found' });
    const resource = this.resources.get(url);
    const isContainerUrl = url.endsWith('/');

    if (method === 'GET' || method === 'HEAD') {
      if (isContainerUrl) {
        if (!this.containers.has(url)) return notFound();
        const listing = this.children(url).map((child) => `<${url}> <${LDP_CONTAINS}> <${child}> .`).join('\n');
        return new Response(method === 'HEAD' ? null : listing, {
          status: 200,
          headers: { 'Content-Type': 'text/turtle', ...this.commonHeaders(url) },
        });
      }
      if (!resource) return notFound();
      return new Response(method === 'HEAD' ? null : resource.body, {
        status: 200,
        headers: {
          'Content-Type': resource.contentType,
          'Content-Length': String(new Blob([resource.body]).size),
          ETag: this.etagOf(url),
          'Last-Modified': new Date(resource.modified).toUTCString(),
          ...this.commonHeaders(url),
        },
      });
    }

    const ifMatch = headers['if-match'];
    if (ifMatch !== undefined && (!resource || this.weakTags || ifMatch !== this.etagOf(url))) {
      return new Response(null, { status: 412, statusText: 'Precondition Failed' });
    }
    const ifUnmodifiedSince = headers['if-unmodified-since'];
    if (ifMatch === undefined && ifUnmodifiedSince !== undefined && resource && this.modifiedSince(resource, ifUnmodifiedSince)) {
      return new Response(null, { status: 412, statusText: 'Precondition Failed' });
    }
    if (headers['if-none-match'] === '*' && resource) {
      return new Response(null, { status: 412, statusText: 'Precondition Failed' });
    }

    if (method === 'PUT') {
      if (isContainerUrl) {
        if (this.containers.has(url)) return new Response(null, { status: 409, statusText: 'Conflict' });
        this.mkdir(url);
        return new Response(null, { status: 201, statusText: 'Created' });
      }
      // Duck-typed: under jsdom a fetched Blob is not an instance of the global Blob.
      const raw = init?.body as Blob | string | null | undefined;
      const body = raw && typeof raw === 'object' ? await raw.text() : String(raw ?? '');
      this.write(url, body, headers['content-type'] ?? 'application/octet-stream');
      return new Response(null, { status: resource ? 205 : 201 });
    }

    if (method === 'DELETE') {
      if (isContainerUrl) {
        if (!this.containers.has(url)) return notFound();
        if (this.children(url).length > 0) return new Response(null, { status: 409, statusText: 'Conflict' });
        this.containers.delete(url);
      } else {
        if (!resource) return notFound();
        this.resources.delete(url);
      }
      this.resources.delete(`${url}.acl`);
      return new Response(null, { status: 205 });
    }

    return new Response(null, { status: 405, statusText: 'Method Not Allowed' });
  }
}
