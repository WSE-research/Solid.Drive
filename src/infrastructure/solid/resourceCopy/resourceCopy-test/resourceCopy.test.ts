import { describe, it, expect, vi } from 'vitest';
import {
  copyResource,
  ensureContainer,
  copyContainerTree,
  createContainerIfAbsent,
  ownCopyState,
  versionOfOwnCopy,
} from '../resourceCopy-file/resourceCopy';
import { ResourceExistsError } from '@/infrastructure/solid/preconditions';
import type { FetchFn } from '@/types/solid';

const turtleWithChildren = (containerUri: string, children: string[]): string =>
  [
    '@prefix ldp: <http://www.w3.org/ns/ldp#> .',
    `<${containerUri}> ${children.map((child) => `ldp:contains <${child}>`).join(' ; ')} .`,
  ].join('\n');

describe('copyResource', () => {
  const sourceUri = 'https://pod.example/app/file/photo.jpg';
  const targetUri = 'https://pod.example/app/trash/photo-abc/photo.jpg';

  it('GETs the source and PUTs the body to the target with the source content type', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      calls.push({ url: String(input), init });
      if ((init?.method ?? 'GET') === 'GET') return new Response('binary-data', { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      return new Response('', { status: 201 });
    });

    await copyResource(sourceUri, targetUri, fetchFn);

    expect(calls[0]).toEqual({ url: sourceUri, init: { cache: 'no-store' } });
    expect(calls[1].url).toBe(targetUri);
    expect(calls[1].init?.method).toBe('PUT');
    expect((calls[1].init?.headers as Record<string, string>)['Content-Type']).toBe('image/jpeg');
  });

  // A string Response body auto-sets `Content-Type: text/plain`, so a
  // headerless source response is simulated with a raw byte body instead.
  const responseWithNoContentType = () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });

  it('falls back to the provided content type when the source has none', async () => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') return responseWithNoContentType();
      return new Response('', { status: 201 });
    });

    await copyResource(sourceUri, targetUri, fetchFn, 'text/turtle');

    const putInit = fetchFn.mock.calls[1][1] as RequestInit;
    expect((putInit.headers as Record<string, string>)['Content-Type']).toBe('text/turtle');
  });

  it('falls back to octet-stream when neither the source header nor a fallback is available', async () => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') return responseWithNoContentType();
      return new Response('', { status: 201 });
    });

    await copyResource(sourceUri, targetUri, fetchFn);

    const putInit = fetchFn.mock.calls[1][1] as RequestInit;
    expect((putInit.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream');
  });

  it('throws when the GET fails', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status: 404, statusText: 'Not Found' }));
    await expect(copyResource(sourceUri, targetUri, fetchFn)).rejects.toThrow('404');
  });

  it('throws when the PUT fails', async () => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('data', { status: 200 });
      return new Response('', { status: 403, statusText: 'Forbidden' });
    });
    await expect(copyResource(sourceUri, targetUri, fetchFn)).rejects.toThrow('403');
  });
});

describe('ensureContainer', () => {
  const containerUri = 'https://pod.example/app/trash/';

  it('PUTs an empty turtle body to the container', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status: 201 }));
    await ensureContainer(containerUri, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(containerUri, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/turtle' },
      body: '',
    });
  });

  it('tolerates 409 (already exists)', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status: 409, statusText: 'Conflict' }));
    await expect(ensureContainer(containerUri, fetchFn)).resolves.toBeUndefined();
  });

  it('throws on other failures', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status: 500, statusText: 'Server Error' }));
    await expect(ensureContainer(containerUri, fetchFn)).rejects.toThrow('500');
  });
});

describe('copyContainerTree', () => {
  const sourceRoot = 'https://pod.example/app/folder/';
  const targetRoot = 'https://pod.example/trash/abc/payload/';

  it('mirrors a flat container of leaves to the target root', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET' });
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      if (url === sourceRoot) {
        return new Response(turtleWithChildren(sourceRoot, [`${sourceRoot}a.txt`, `${sourceRoot}b.txt`]), {
          status: 200,
          headers: { 'Content-Type': 'text/turtle' },
        });
      }
      return new Response('leaf-body', { status: 200 });
    });

    await copyContainerTree(sourceRoot, targetRoot, fetchFn);

    const puts = calls.filter((call) => call.method === 'PUT').map((call) => call.url);
    expect(puts).toEqual([targetRoot, `${targetRoot}a.txt`, `${targetRoot}b.txt`]);
  });

  it('recurses into nested containers, mirroring the same relative structure', async () => {
    const sub = `${sourceRoot}sub/`;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      if (url === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [sub]), { status: 200 });
      if (url === sub) return new Response(turtleWithChildren(sub, [`${sub}nested.txt`]), { status: 200 });
      return new Response('leaf-body', { status: 200 });
    });

    await copyContainerTree(sourceRoot, targetRoot, fetchFn);

    const putUrls = fetchFn.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
      .map(([url]) => String(url));
    expect(putUrls).toEqual([targetRoot, `${targetRoot}sub/`, `${targetRoot}sub/nested.txt`]);
  });

  it('returns the path of every copied resource inside the root, each container before its contents, and the version of each document', async () => {
    const sub = `${sourceRoot}sub/`;
    const deeper = `${sub}deeper/`;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      if (url === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [`${sourceRoot}a.txt`, sub]), { status: 200 });
      if (url === sub) return new Response(turtleWithChildren(sub, [deeper, `${sub}nested.txt`]), { status: 200 });
      if (url === deeper) return new Response('', { status: 200 });
      return new Response('leaf-body', { status: 200, headers: { ETag: `"${url.length}"` } });
    });

    const copied = await copyContainerTree(sourceRoot, targetRoot, fetchFn);

    expect(copied.paths).toEqual(['a.txt', 'sub/', 'sub/deeper/', 'sub/nested.txt']);
    expect([...copied.versions.keys()]).toEqual(['a.txt', 'sub/nested.txt']);
    expect(copied.versions.get('sub/nested.txt')?.etag).toBe(`"${`${sub}nested.txt`.length}"`);
  });

  it('creates just the target root when the source has no children', async () => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      return new Response(`<${sourceRoot}> a <http://www.w3.org/ns/ldp#Container> .`, { status: 200 });
    });

    await copyContainerTree(sourceRoot, targetRoot, fetchFn);

    expect(fetchFn).toHaveBeenCalledWith(targetRoot, expect.objectContaining({ method: 'PUT' }));
    const putCalls = fetchFn.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
    expect(putCalls).toHaveLength(1);
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [404, 'Not Found'],
    [429, 'Too Many Requests'],
    [503, 'Service Unavailable'],
  ])('fails when the source root cannot be listed (%i), instead of copying an empty folder', async (status, statusText) => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      return new Response('', { status, statusText });
    });

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn)).rejects.toThrow(
      `Failed to list ${sourceRoot}: ${status} ${statusText}`,
    );
  });

  it('fails when a nested container cannot be listed, instead of copying it as an empty folder', async () => {
    const sub = `${sourceRoot}sub/`;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      if (url === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [sub]), { status: 200 });
      if (url === sub) return new Response('', { status: 503, statusText: 'Service Unavailable' });
      return new Response('leaf-body', { status: 200 });
    });

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn)).rejects.toThrow(`Failed to list ${sub}: 503`);
  });

  it('fails when a listing is not valid Turtle', async () => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) => {
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      return new Response('<html>Bad gateway</html>', { status: 200 });
    });

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn)).rejects.toThrow('not valid Turtle');
  });

  it('propagates a failure copying a leaf', async () => {
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT' && url === targetRoot) return new Response('', { status: 201 });
      if (url === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [`${sourceRoot}a.txt`]), { status: 200 });
      if (url === `${sourceRoot}a.txt`) return new Response('', { status: 403, statusText: 'Forbidden' });
      return new Response('', { status: 500 });
    });

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn)).rejects.toThrow('403');
  });

  it('refuses to loop forever when a malformed listing cycles a container back to itself', async () => {
    // sub lists itself as its own child — malformed data, but the walk must
    // still stop instead of recursing until the stack overflows.
    const sub = `${sourceRoot}sub/`;
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      if (url === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [sub]), { status: 200 });
      if (url === sub) return new Response(turtleWithChildren(sub, [sub]), { status: 200 });
      return new Response('', { status: 404 });
    });

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn)).rejects.toThrow(/cycles/);
  });

  it('refuses to copy a listed child that isn\'t actually nested under its own container', async () => {
    // Malformed data: the source root's listing includes a URI that lives
    // entirely outside sourceRoot's own path.
    const strayUri = 'https://pod.example/somewhere-else/stray.txt';
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') return new Response('', { status: 201 });
      if (url === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [strayUri]), { status: 200 });
      return new Response('', { status: 404 });
    });

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn)).rejects.toThrow(/nested under it/);
  });
});

describe('copyResource with createOnly', () => {
  const sourceUri = 'https://pod.example/trash/abc/payload';
  const targetUri = 'https://pod.example/app/photo.jpg/photo.jpg';
  const answering = (putStatus: number) =>
    vi.fn<FetchFn>(async (_input, init) =>
      (init?.method ?? 'GET') === 'GET' ? new Response('bytes', { status: 200, headers: { ETag: '"s1"' } }) : new Response(null, { status: putStatus }),
    );

  it('writes only where nothing exists, and returns the validators of the source', async () => {
    const fetchFn = answering(201);

    await expect(copyResource(sourceUri, targetUri, fetchFn, undefined, { createOnly: true })).resolves.toMatchObject({ etag: '"s1"' });

    const [, put] = fetchFn.mock.calls[1];
    expect(new Headers(put?.headers).get('If-None-Match')).toBe('*');
  });

  it.each([412, 409])('throws a ResourceExistsError, and writes nothing over it, when the target exists (%i)', async (status) => {
    await expect(copyResource(sourceUri, targetUri, answering(status), undefined, { createOnly: true })).rejects.toBeInstanceOf(ResourceExistsError);
  });

  it('throws when the write fails for another reason', async () => {
    await expect(copyResource(sourceUri, targetUri, answering(500), undefined, { createOnly: true })).rejects.toThrow(`Failed to write ${targetUri}: 500`);
  });
});

describe('createContainerIfAbsent', () => {
  const containerUri = 'https://pod.example/app/new/';

  it('tells that it created the container, which it creates only where nothing exists', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response(null, { status: 201 }));

    await expect(createContainerIfAbsent(containerUri, fetchFn)).resolves.toBe(true);
    expect(new Headers(fetchFn.mock.calls[0][1]?.headers).get('If-None-Match')).toBe('*');
  });

  it('tells that the container existed when the server says so', async () => {
    await expect(createContainerIfAbsent(containerUri, async () => new Response(null, { status: 409 }))).resolves.toBe(false);
  });

  it('throws on other failures', async () => {
    await expect(createContainerIfAbsent(containerUri, async () => new Response(null, { status: 403 }))).rejects.toThrow('403');
  });
});

describe('versionOfOwnCopy', () => {
  const sourceUri = 'https://pod.example/trash/abc/payload';
  const targetUri = 'https://pod.example/app/photo.jpg/photo.jpg';
  const serving = (target: Response, source: Response): FetchFn => async (input) => (String(input) === targetUri ? target : source);

  it('returns the validators of a copy that still holds the bytes of its source', async () => {
    const fetchFn = serving(new Response('bytes', { headers: { ETag: '"t1"' } }), new Response('bytes'));

    await expect(versionOfOwnCopy(sourceUri, targetUri, fetchFn)).resolves.toMatchObject({ etag: '"t1"' });
  });

  it('returns null for a copy that someone wrote over', async () => {
    const fetchFn = serving(new Response('their bytes', { headers: { ETag: '"t2"' } }), new Response('bytes'));

    await expect(versionOfOwnCopy(sourceUri, targetUri, fetchFn)).resolves.toBeNull();
  });

  it('returns null for a copy of the same length with other bytes', async () => {
    const fetchFn = serving(new Response('BYTES'), new Response('bytes'));

    await expect(versionOfOwnCopy(sourceUri, targetUri, fetchFn)).resolves.toBeNull();
  });

  it('returns null when the copy is gone', async () => {
    const fetchFn = serving(new Response(null, { status: 404 }), new Response('bytes'));

    await expect(versionOfOwnCopy(sourceUri, targetUri, fetchFn)).resolves.toBeNull();
  });

  it('returns null when a read fails', async () => {
    await expect(versionOfOwnCopy(sourceUri, targetUri, async () => { throw new TypeError('network down'); })).resolves.toBeNull();
  });

  it('reads both past the HTTP cache', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('bytes'));

    await versionOfOwnCopy(sourceUri, targetUri, fetchFn);

    expect(fetchFn.mock.calls.map(([, init]) => init?.cache)).toEqual(['no-store', 'no-store']);
  });
});

describe('ownCopyState', () => {
  const sourceUri = 'https://pod.example/trash/abc/payload';
  const targetUri = 'https://pod.example/app/photo.jpg/photo.jpg';
  const serving = (target: Response, source: Response): FetchFn => async (input) => (String(input) === targetUri ? target : source);

  it('tells the own copy, with its validators, from one that is gone and one that someone wrote over', async () => {
    await expect(ownCopyState(sourceUri, targetUri, serving(new Response('bytes', { headers: { ETag: '"t1"' } }), new Response('bytes'))))
      .resolves.toMatchObject({ kind: 'own', version: { etag: '"t1"' } });
    await expect(ownCopyState(sourceUri, targetUri, serving(new Response(null, { status: 404 }), new Response('bytes')))).resolves.toEqual({ kind: 'gone' });
    await expect(ownCopyState(sourceUri, targetUri, serving(new Response(null, { status: 410 }), new Response('bytes')))).resolves.toEqual({ kind: 'gone' });
    await expect(ownCopyState(sourceUri, targetUri, serving(new Response('their bytes'), new Response('bytes')))).resolves.toEqual({ kind: 'other' });
  });

  it('cannot tell, so that the copy may still be its own, when the copy or its source cannot be read', async () => {
    await expect(ownCopyState(sourceUri, targetUri, serving(new Response(null, { status: 503 }), new Response('bytes')))).resolves.toEqual({ kind: 'unknown' });
    await expect(ownCopyState(sourceUri, targetUri, serving(new Response('bytes'), new Response(null, { status: 500 })))).resolves.toEqual({ kind: 'unknown' });
    await expect(ownCopyState(sourceUri, targetUri, async () => { throw new TypeError('network down'); })).resolves.toEqual({ kind: 'unknown' });
  });
});

describe('copyContainerTree with createOnly', () => {
  const sourceRoot = 'https://pod.example/trash/abc/payload/';
  const targetRoot = 'https://pod.example/app/folder/';

  it('creates every container and document only where nothing exists, and reports each write before it is made', async () => {
    const written: string[] = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'PUT') return new Response(null, { status: 201 });
      if (String(input) === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [`${sourceRoot}a.txt`]), { status: 200 });
      return new Response('leaf-body', { status: 200 });
    });

    await copyContainerTree(sourceRoot, targetRoot, fetchFn, { createOnly: true, onWrite: (uri) => written.push(uri) });

    expect(written).toEqual([targetRoot, `${targetRoot}a.txt`]);
    const puts = fetchFn.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(puts.map(([, init]) => new Headers(init?.headers).get('If-None-Match'))).toEqual(['*', '*']);
  });

  it('lets the caller act on each container once it exists and before anything is copied into it', async () => {
    const events: string[] = [];
    const fetchFn = vi.fn<FetchFn>(async (input, init) => {
      if (init?.method === 'PUT') {
        events.push(`PUT ${String(input)}`);
        return new Response(null, { status: 201 });
      }
      if (String(input) === sourceRoot) return new Response(turtleWithChildren(sourceRoot, [`${sourceRoot}sub/`]), { status: 200 });
      if (String(input) === `${sourceRoot}sub/`) return new Response(turtleWithChildren(`${sourceRoot}sub/`, [`${sourceRoot}sub/a.txt`]), { status: 200 });
      return new Response('leaf-body', { status: 200 });
    });

    await copyContainerTree(sourceRoot, targetRoot, fetchFn, {
      createOnly: true,
      onContainer: async (uri) => {
        events.push(`container ${uri}`);
      },
    });

    expect(events).toEqual([
      `PUT ${targetRoot}`, `container ${targetRoot}`,
      `PUT ${targetRoot}sub/`, `container ${targetRoot}sub/`,
      `PUT ${targetRoot}sub/a.txt`,
    ]);
  });

  it('throws a ResourceExistsError, before it writes anything, when the target root exists', async () => {
    const fetchFn = vi.fn<FetchFn>(async (_input, init) =>
      init?.method === 'PUT' ? new Response(null, { status: 409 }) : new Response('', { status: 200 }),
    );

    await expect(copyContainerTree(sourceRoot, targetRoot, fetchFn, { createOnly: true })).rejects.toEqual(new ResourceExistsError(targetRoot));
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
  });
});
