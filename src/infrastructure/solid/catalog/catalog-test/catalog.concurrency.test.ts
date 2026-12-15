import { describe, it, expect, vi } from 'vitest';
import { Parser as N3Parser, Store as N3Store, Writer as N3Writer } from 'n3';
import type { Quad, Term } from 'n3';
import { appendTombstones, purgeExpiredTombstones, readTombstonedTags, resolveTombstoneLogUri } from '@/infrastructure/solid/catalogTombstones';
import { parseCatalog } from '../catalog-file/catalog';
import type { FetchFn } from '@/types';

const SOLID = 'http://www.w3.org/ns/solid/terms#';
const STORAGE = 'https://pod.example/';
const PUBLISHER = 'https://pod.example/profile/card#me';

type ServerKind = 'n3-patch' | 'put-only';

/**
 * What the server sends to tell versions apart: a strong entity tag; a
 * weak one with a `Last-Modified` date that stays in the same second (so
 * `If-Unmodified-Since` cannot see a change); or nothing at all.
 */
type Validators = 'strong-etag' | 'weak-etag-same-second' | 'none';

/** Every version gets this date, as when all writes land within one second. */
const SAME_SECOND = 'Sun, 13 Dec 2026 10:00:00 GMT';

/**
 * An in-memory Solid server with faithful concurrency semantics: every
 * write gets a new strong ETag, PUT honors If-Match and If-None-Match per
 * RFC 9110 (412 on mismatch), and, for 'n3-patch', N3 Patch is applied
 * atomically and answers 409 when a statement to delete is not present,
 * 404 when the document is missing, and 422 when inserts or deletes
 * contain blank nodes, as CSS does (Solid Protocol, 5.3.1).
 * A 'put-only' server answers 405 to PATCH, like a server without N3 Patch.
 * `validators` chooses what the server sends to tell versions apart; it
 * honours `If-Unmodified-Since` at one-second resolution.
 *
 * `beforeResponding` runs before a response is returned, so a test can
 * let another client complete a whole write in the middle of this one.
 */
class FakePod {
  private readonly docs = new Map<string, { text: string; version: number }>();
  private nextVersion = 1;
  beforeResponding: (method: string, url: string) => Promise<void> = async () => {};
  readonly requests: { method: string; url: string }[] = [];
  private readonly kind: ServerKind;
  private readonly validators: Validators;

  constructor(kind: ServerKind, validators: Validators = 'strong-etag') {
    this.kind = kind;
    this.validators = validators;
  }

  text(url: string): string {
    return this.docs.get(url)?.text ?? '';
  }

  /** Another client writes or deletes a document directly. */
  seed(url: string, text: string): void {
    this.store(url, text);
  }

  remove(url: string): void {
    this.docs.delete(url);
  }

  private store(url: string, text: string): void {
    this.docs.set(url, { text, version: this.nextVersion++ });
  }

  readonly fetch: FetchFn = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    this.requests.push({ method, url });
    const response = this.handle(url, method, (init?.headers as Record<string, string> | undefined) ?? {}, String(init?.body ?? ''));
    await this.beforeResponding(method, url);
    return response;
  };

  private handle(url: string, method: string, headers: Record<string, string>, body: string): Response {
    const doc = this.docs.get(url);
    const etag = doc ? `"v${doc.version}"` : null;
    if (method === 'GET' || method === 'HEAD') {
      if (!doc) return new Response(null, { status: 404, statusText: 'Not Found' });
      const responseHeaders: Record<string, string> = { 'Content-Type': 'text/turtle' };
      if (this.validators === 'strong-etag') responseHeaders.ETag = etag!;
      if (this.validators === 'weak-etag-same-second') {
        responseHeaders.ETag = `W/${etag}`;
        responseHeaders['Last-Modified'] = SAME_SECOND;
      }
      if (this.kind === 'n3-patch') responseHeaders['Accept-Patch'] = 'text/n3, application/sparql-update';
      return new Response(method === 'HEAD' ? null : doc.text, { status: 200, headers: responseHeaders });
    }
    if (method === 'PUT') {
      const ifMatch = headers['If-Match'];
      if (ifMatch !== undefined && ifMatch !== '*' && (ifMatch.startsWith('W/') || ifMatch !== etag)) return new Response(null, { status: 412 });
      if (ifMatch === '*' && !doc) return new Response(null, { status: 412 });
      if (headers['If-None-Match'] === '*' && doc) return new Response(null, { status: 412 });
      const since = headers['If-Unmodified-Since'];
      if (since !== undefined && (!doc || Date.parse(SAME_SECOND) > Date.parse(since))) return new Response(null, { status: 412 });
      this.store(url, body);
      return new Response(null, { status: doc ? 205 : 201 });
    }
    if (method === 'PATCH') {
      if (this.kind === 'put-only') return new Response(null, { status: 405, statusText: 'Method Not Allowed' });
      if (!doc) return new Response(null, { status: 404, statusText: 'Not Found' });
      return this.applyN3Patch(url, doc.text, body);
    }
    return new Response(null, { status: 405 });
  }

  private applyN3Patch(url: string, current: string, patch: string): Response {
    const patchQuads = new N3Parser({ format: 'text/n3', baseIRI: url }).parse(patch);
    const formula = (predicate: string): Term | undefined => patchQuads.find((q) => q.predicate.value === `${SOLID}${predicate}`)?.object;
    const inFormula = (graph: Term | undefined): Quad[] =>
      graph ? patchQuads.filter((q) => q.graph.equals(graph)).map((q) => new N3Store([q]).getQuads(q.subject, q.predicate, q.object, null)[0]) : [];
    const docStore = new N3Store(new N3Parser({ baseIRI: url }).parse(current));
    const deletes = inFormula(formula('deletes'));
    const inserts = inFormula(formula('inserts'));
    if ([...deletes, ...inserts].some((q) => q.subject.termType === 'BlankNode' || q.object.termType === 'BlankNode')) {
      return new Response(null, { status: 422, statusText: 'Unprocessable Entity' });
    }
    const present = (q: Quad) => docStore.countQuads(q.subject, q.predicate, q.object, null) > 0;
    if (!deletes.every(present)) return new Response(null, { status: 409, statusText: 'Conflict' });
    for (const q of deletes) docStore.removeQuads(docStore.getQuads(q.subject, q.predicate, q.object, null));
    for (const q of inserts) docStore.addQuad(q.subject, q.predicate, q.object);
    this.store(url, new N3Writer({ format: 'N-Triples' }).quadsToString(docStore.getQuads(null, null, null, null)));
    return new Response(null, { status: 205 });
  }
}

type CatalogModule = typeof import('../catalog-file/catalog');

/** A fresh module instance per client, so each has its own in-process write queue, like two apps. */
async function loadClient(): Promise<CatalogModule> {
  vi.resetModules();
  return import('../catalog-file/catalog');
}

function appendFile(client: CatalogModule, pod: FakePod, catalogUri: string, name: string) {
  return client.appendToCatalog({
    catalogUri,
    instanceUri: `${STORAGE}files/${name}/index.ttl`,
    binaryUri: `${STORAGE}files/${name}/${name}.txt`,
    classUri: 'http://schema.org/TextDigitalDocument',
    parentUri: `${STORAGE}files/`,
    mediaType: 'text/plain',
    byteSize: 1,
    title: name,
    description: '',
    modified: '2026-11-01T00:00:00.000Z',
    publisherWebId: PUBLISHER,
    fetch: pod.fetch,
  });
}

const instance = (name: string) => `${STORAGE}files/${name}/index.ttl`;
const rows = (pod: FakePod, catalogUri: string) => parseCatalog(pod.text(catalogUri), catalogUri).map((row) => row.uri).sort();

/** Runs `other` to completion right after `client` has read the catalog and before it writes. */
function interleaveAfterFirstRead(pod: FakePod, catalogUri: string, other: () => Promise<unknown>): void {
  let done = false;
  pod.beforeResponding = async (method, url) => {
    if (done || method !== 'GET' || url !== catalogUri) return;
    done = true;
    await other();
  };
}

describe.each(['n3-patch', 'put-only'] as const)('two concurrent catalog writers on a %s server', (kind) => {
  it.each([`${STORAGE}catalog.ttl`, `${STORAGE}trash/catalog.ttl`])('loses no row when both append to %s at once', async (catalogUri) => {
    const pod = new FakePod(kind);
    const [first, second] = [await loadClient(), await loadClient()];
    await appendFile(first, pod, catalogUri, 'existing');

    interleaveAfterFirstRead(pod, catalogUri, () => appendFile(second, pod, catalogUri, 'from-second'));
    await appendFile(first, pod, catalogUri, 'from-first');

    expect(rows(pod, catalogUri)).toEqual([instance('existing'), instance('from-first'), instance('from-second')].sort());
  });

  it('does not bring back a row that the other writer removed during an append', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [appender, remover] = [await loadClient(), await loadClient()];
    await appendFile(appender, pod, catalogUri, 'kept');
    await appendFile(appender, pod, catalogUri, 'removed');

    interleaveAfterFirstRead(pod, catalogUri, () => remover.removeFromCatalog(catalogUri, instance('removed'), pod.fetch));
    await appendFile(appender, pod, catalogUri, 'appended');

    expect(rows(pod, catalogUri)).toEqual([instance('appended'), instance('kept')].sort());
  });

  it('does not lose a row that the other writer appended during a removal', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [appender, remover] = [await loadClient(), await loadClient()];
    await appendFile(appender, pod, catalogUri, 'kept');
    await appendFile(appender, pod, catalogUri, 'removed');

    let reads = 0;
    pod.beforeResponding = async (method, url) => {
      // The remover's first GET of the catalog itself (after its HEAD).
      if (method === 'GET' && url === catalogUri && ++reads === 1) await appendFile(appender, pod, catalogUri, 'appended');
    };
    await remover.removeFromCatalog(catalogUri, instance('removed'), pod.fetch);

    expect(rows(pod, catalogUri)).toEqual([instance('appended'), instance('kept')].sort());
  });

  it('does not bring back a row that the other writer removed during a description change', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [editor, remover] = [await loadClient(), await loadClient()];
    await appendFile(editor, pod, catalogUri, 'kept');
    await appendFile(editor, pod, catalogUri, 'removed');

    interleaveAfterFirstRead(pod, catalogUri, () => remover.removeFromCatalog(catalogUri, instance('removed'), pod.fetch));
    const result = await editor.setCatalogEntryDescription({
      catalogUri,
      instanceUri: instance('removed'),
      description: 'Typed before the delete',
      fetch: pod.fetch,
    });

    expect(result).toEqual({ updated: false });
    expect(rows(pod, catalogUri)).toEqual([instance('kept')]);
    expect(pod.text(catalogUri)).not.toContain('Typed before the delete');
  });

  it('keeps a row that the other writer appended during a description change', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [editor, appender] = [await loadClient(), await loadClient()];
    await appendFile(editor, pod, catalogUri, 'described');

    interleaveAfterFirstRead(pod, catalogUri, () => appendFile(appender, pod, catalogUri, 'appended'));
    await editor.setCatalogEntryDescription({
      catalogUri,
      instanceUri: instance('described'),
      description: 'New text',
      fetch: pod.fetch,
    });

    expect(rows(pod, catalogUri)).toEqual([instance('appended'), instance('described')].sort());
    const described = parseCatalog(pod.text(catalogUri), catalogUri).find((row) => row.uri === instance('described'));
    expect(described?.description).toBe('New text');
  });

  it('keeps both rows when both writers create a missing catalog at once', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [first, second] = [await loadClient(), await loadClient()];

    interleaveAfterFirstRead(pod, catalogUri, () => appendFile(second, pod, catalogUri, 'from-second'));
    await appendFile(first, pod, catalogUri, 'from-first');

    expect(rows(pod, catalogUri)).toEqual([instance('from-first'), instance('from-second')].sort());
  });

  it('keeps every tombstone when two writers create the deletion log at once', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [firstTag, secondTag] = [crypto.randomUUID(), crypto.randomUUID()];

    let interleaved = false;
    pod.beforeResponding = async (method, url) => {
      if (interleaved || url === catalogUri || (method !== 'PATCH' && method !== 'GET')) return;
      interleaved = true;
      await appendTombstones(catalogUri, [secondTag], pod.fetch);
    };
    await appendTombstones(catalogUri, [firstTag], pod.fetch);

    expect([...(await readTombstonedTags(catalogUri, pod.fetch)).keys()].sort()).toEqual([firstTag, secondTag].sort());
  });

  it('does not leave a half entry behind when the other writer removes the entry during a re-append', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [appender, remover] = [await loadClient(), await loadClient()];
    await appendFile(appender, pod, catalogUri, 'kept');
    await appendFile(appender, pod, catalogUri, 'doc');

    // Re-appending an existing entry only adds statements (a new tag), so without a guard the
    // patch would land after the removal and leave statements about the entry without its row.
    interleaveAfterFirstRead(pod, catalogUri, () => remover.removeFromCatalog(catalogUri, instance('doc'), pod.fetch));
    await appendFile(appender, pod, catalogUri, 'doc');

    const listed = rows(pod, catalogUri).includes(instance('doc'));
    expect(listed || !pod.text(catalogUri).includes(instance('doc'))).toBe(true);
    expect(rows(pod, catalogUri)).toContain(instance('kept'));
  });

  it('creates the catalog again when the other writer deletes it during an append', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [appender] = [await loadClient()];
    await appendFile(appender, pod, catalogUri, 'gone');

    interleaveAfterFirstRead(pod, catalogUri, async () => pod.remove(catalogUri));
    await appendFile(appender, pod, catalogUri, 'new');

    expect(rows(pod, catalogUri)).toEqual([instance('new')]);
    expect(pod.text(catalogUri)).toMatch(/dcat:Catalog\b|dcat#Catalog>/);
  });

  it('removes an entry that another tool wrote with blank nodes', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod(kind);
    const [client] = [await loadClient()];
    await appendFile(client, pod, catalogUri, 'kept');
    await appendFile(client, pod, catalogUri, 'third-party');
    pod.seed(
      catalogUri,
      `${pod.text(catalogUri)}\n<${instance('third-party')}> <http://purl.org/dc/terms/spatial> _:place .\n_:place <http://www.w3.org/2000/01/rdf-schema#label> "Leipzig" .\n`,
    );

    await client.removeFromCatalog(catalogUri, instance('third-party'), pod.fetch);

    expect(rows(pod, catalogUri)).toEqual([instance('kept')]);
  });

  it('purges expired tombstones, also when another device purges the same ones at once', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const logUri = resolveTombstoneLogUri(catalogUri);
    const pod = new FakePod(kind);
    const [oldTag, freshTag] = [crypto.randomUUID(), crypto.randomUUID()];
    await appendTombstones(catalogUri, [oldTag], pod.fetch, new Date('2026-01-01T00:00:00.000Z'));
    await appendTombstones(catalogUri, [freshTag], pod.fetch, new Date('2026-03-01T00:00:00.000Z'));
    const now = new Date('2026-03-05T00:00:00.000Z');

    let logReads = 0;
    let interleaved = false;
    pod.beforeResponding = async (method, url) => {
      // After this device's second read (the one its write is based on), the other device purges.
      if (interleaved || method !== 'GET' || url !== logUri || ++logReads !== 2) return;
      interleaved = true;
      await purgeExpiredTombstones(catalogUri, pod.fetch, 30, now);
    };
    await purgeExpiredTombstones(catalogUri, pod.fetch, 30, now);

    expect([...(await readTombstonedTags(catalogUri, pod.fetch)).keys()]).toEqual([freshTag]);
  });
});

describe('catalog writes against a catalog that keeps changing', () => {
  it('tombstones a removed entry once, even when its write is retried', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod('put-only');
    const [appender, remover] = [await loadClient(), await loadClient()];
    await appendFile(appender, pod, catalogUri, 'kept');
    await appendFile(appender, pod, catalogUri, 'removed');

    let reads = 0;
    pod.beforeResponding = async (method, url) => {
      // A concurrent append after the remover's first read forces a 412 and a retry.
      if (method === 'GET' && url === catalogUri && ++reads === 1) await appendFile(appender, pod, catalogUri, 'appended');
    };
    await remover.removeFromCatalog(catalogUri, instance('removed'), pod.fetch);

    expect(rows(pod, catalogUri)).toEqual([instance('appended'), instance('kept')].sort());
    const tombstoneLines = pod.text(resolveTombstoneLogUri(catalogUri)).split('\n').filter((line) => line.includes('activitystreams#deleted'));
    expect(tombstoneLines).toHaveLength(1);
  });

  it('gives up after a bounded number of attempts instead of overwriting', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod('put-only');
    const [writer, busy] = [await loadClient(), await loadClient()];
    await appendFile(busy, pod, catalogUri, 'existing');

    let otherWrites = 0;
    let busyWriting = false;
    pod.beforeResponding = async (method, url) => {
      // After each read by `writer`, `busy` completes a write of its own.
      if (busyWriting || method !== 'GET' || url !== catalogUri || otherWrites >= 50) return;
      busyWriting = true;
      otherWrites++;
      await appendFile(busy, pod, catalogUri, `busy-${otherWrites}`);
      busyWriting = false;
    };

    await expect(appendFile(writer, pod, catalogUri, 'blocked')).rejects.toThrow(/kept changing/);
    pod.beforeResponding = async () => {};
    expect(rows(pod, catalogUri)).toHaveLength(otherWrites + 1);
    expect(rows(pod, catalogUri)).not.toContain(instance('blocked'));
    vi.restoreAllMocks();
  });
});

describe('a server without strong entity tags', () => {
  const catalogUri = `${STORAGE}catalog.ttl`;

  it('keeps both rows on a server with N3 Patch, which needs no entity tag', async () => {
    const pod = new FakePod('n3-patch', 'none');
    const [first, second] = [await loadClient(), await loadClient()];
    await appendFile(first, pod, catalogUri, 'existing');

    interleaveAfterFirstRead(pod, catalogUri, () => appendFile(second, pod, catalogUri, 'from-other-app'));
    await appendFile(first, pod, catalogUri, 'from-solid-drive');

    expect(rows(pod, catalogUri)).toEqual([instance('existing'), instance('from-other-app'), instance('from-solid-drive')].sort());
    expect(pod.requests.filter((request) => request.method === 'PUT' && request.url === catalogUri)).toHaveLength(1);
  });

  it('keeps both rows when the other write lands in the same second, which If-Unmodified-Since alone cannot see', async () => {
    const pod = new FakePod('put-only', 'weak-etag-same-second');
    const [first, second] = [await loadClient(), await loadClient()];
    await appendFile(first, pod, catalogUri, 'existing');

    interleaveAfterFirstRead(pod, catalogUri, () => appendFile(second, pod, catalogUri, 'from-other-app'));
    await appendFile(first, pod, catalogUri, 'from-solid-drive');

    expect(rows(pod, catalogUri)).toEqual([instance('existing'), instance('from-other-app'), instance('from-solid-drive')].sort());
  });

  it('writes nothing, and so loses no row, on a server that offers no way to make the write conditional', async () => {
    const pod = new FakePod('put-only', 'none');
    pod.seed(catalogUri, `<${catalogUri}> <http://www.w3.org/ns/dcat#dataset> <${instance('existing')}> .\n`);
    const [client] = [await loadClient()];

    interleaveAfterFirstRead(pod, catalogUri, async () => {
      pod.seed(catalogUri, `${pod.text(catalogUri)}<${catalogUri}> <http://www.w3.org/ns/dcat#dataset> <${instance('from-other-app')}> .\n`);
    });
    await expect(appendFile(client, pod, catalogUri, 'from-solid-drive')).rejects.toMatchObject({ name: 'NoWritePreconditionError' });

    expect(rows(pod, catalogUri)).toEqual([instance('existing'), instance('from-other-app')].sort());
    expect(pod.requests.filter((request) => request.method === 'PUT')).toEqual([]);
  });
});

describe('a catalog that another writer changes before every write', () => {
  it('reports a catalog that kept changing with its own error', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const catalogUri = `${STORAGE}catalog.ttl`;
    const pod = new FakePod('put-only');
    const [writer, busy] = [await loadClient(), await loadClient()];
    await appendFile(busy, pod, catalogUri, 'existing');
    let busyWriting = false;
    pod.beforeResponding = async (method, url) => {
      if (busyWriting || method !== 'GET' || url !== catalogUri) return;
      busyWriting = true;
      await appendFile(busy, pod, catalogUri, `busy-${crypto.randomUUID()}`);
      busyWriting = false;
    };

    await expect(appendFile(writer, pod, catalogUri, 'blocked')).rejects.toMatchObject({ name: 'RdfDocumentKeptChangingError', documentUri: catalogUri });
    vi.restoreAllMocks();
  });
});

describe('a server that negotiates the representation and sends weak entity tags', () => {
  it('re-checks the version it read with the same Accept header, and so writes', async () => {
    const catalogUri = `${STORAGE}catalog.ttl`;
    const turtle = `<${catalogUri}> <http://www.w3.org/ns/dcat#dataset> <${instance('existing')}> .\n`;
    let stored = turtle;
    const requests: { method: string; accept: string | undefined }[] = [];
    const fetch: FetchFn = async (_input, init) => {
      const method = init?.method ?? 'GET';
      const accept = (init?.headers as Record<string, string> | undefined)?.Accept;
      requests.push({ method, accept });
      const asTurtle = (accept ?? '').startsWith('text/turtle');
      // Without an Accept header this server prefers JSON-LD, a representation of another length.
      const body = asTurtle ? stored : JSON.stringify({ '@id': catalogUri, other: 'representation' });
      const headers = {
        'Content-Type': asTurtle ? 'text/turtle' : 'application/ld+json',
        'Content-Length': String(new TextEncoder().encode(body).length),
        ETag: 'W/"1700000000000"',
        'Last-Modified': SAME_SECOND,
      };
      if (method === 'HEAD') return new Response(null, { status: 200, headers });
      if (method === 'GET') return new Response(body, { status: 200, headers });
      if (method === 'PUT') {
        stored = String(init?.body ?? '');
        return new Response(null, { status: 205 });
      }
      return new Response(null, { status: 405 });
    };
    const [client] = [await loadClient()];
    const appended = appendFile(client, { fetch } as unknown as FakePod, catalogUri, 'new');

    await expect(appended).resolves.toEqual({ suppressed: false });
    expect(requests.filter((request) => request.method === 'PUT')).toHaveLength(1);
    expect(requests.filter((request) => request.method === 'HEAD').every((request) => request.accept?.startsWith('text/turtle'))).toBe(true);
    expect(parseCatalog(stored, catalogUri).map((row) => row.uri).sort()).toEqual([instance('existing'), instance('new')].sort());
  });
});
