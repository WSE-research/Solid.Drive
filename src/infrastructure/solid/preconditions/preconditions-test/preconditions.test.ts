import { describe, it, expect, vi } from 'vitest';
import {
  deleteIfUnchanged,
  putIfAbsent,
  ResourceExistsError,
  versionOf,
  versionStateSince,
  type ResourceVersion,
} from '../preconditions-file/preconditions';
import type { FetchFn } from '@/types/solid';

const uri = 'https://pod.example/docs/report.txt';
const strong: ResourceVersion = { etag: '"v1"', lastModified: 'Thu, 01 Jan 2026 00:00:00 GMT', contentLength: '5' };
const weak: ResourceVersion = { etag: 'W/"v1"', lastModified: 'Thu, 01 Jan 2026 00:00:00 GMT', contentLength: '5' };

const head = (headers: Record<string, string>, status = 200): Response => new Response(null, { status, headers });
const answer = (status: number, statusText = ''): Response => new Response(null, { status, statusText });

/** A fetch that answers each request in turn and records what it was asked. */
function scripted(...answers: Array<Response | Error>) {
  return vi.fn<FetchFn>(async () => {
    const next = answers.shift();
    if (!next) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    return next;
  });
}

describe('versionOf', () => {
  it('reads the tag, the modification time, and the length a response carries', () => {
    expect(versionOf(head({ ETag: '"a"', 'Last-Modified': 'x', 'Content-Length': '3' }))).toEqual({
      etag: '"a"', lastModified: 'x', contentLength: '3',
    });
    expect(versionOf(head({}))).toEqual({ etag: null, lastModified: null, contentLength: null });
  });
});

describe('versionStateSince', () => {
  it('reads the resource past the HTTP cache', async () => {
    const fetch = scripted(head({ ETag: '"v1"' }));
    await versionStateSince(uri, strong, fetch);
    expect(fetch).toHaveBeenCalledWith(uri, { method: 'HEAD', cache: 'no-store' });
  });

  it.each([
    ['the same strong tag', { ETag: '"v1"', 'Last-Modified': strong.lastModified!, 'Content-Length': '5' }, 'unchanged'],
    ['the weak form of the same tag', { ETag: 'W/"v1"' }, 'unchanged'],
    ['another tag', { ETag: '"v2"' }, 'changed'],
    ['another modification time', { 'Last-Modified': 'Fri, 02 Jan 2026 00:00:00 GMT' }, 'changed'],
    ['another length', { 'Content-Length': '6' }, 'changed'],
    ['no validators at all', {}, 'unchanged'],
  ])('compares %s', async (_label, headers, expected) => {
    expect(await versionStateSince(uri, strong, scripted(head(headers)))).toBe(expected);
  });

  it.each([404, 410])('says "gone" when the resource answers %i', async (status) => {
    expect(await versionStateSince(uri, strong, scripted(answer(status)))).toBe('gone');
  });

  it('throws when the state cannot be read', async () => {
    await expect(versionStateSince(uri, strong, scripted(answer(503, 'Service Unavailable')))).rejects.toThrow(
      `${uri}: 503 Service Unavailable`,
    );
  });
});

describe('deleteIfUnchanged with a strong tag', () => {
  it('sends the DELETE with If-Match and nothing else', async () => {
    const fetch = scripted(answer(205));
    expect(await deleteIfUnchanged(uri, strong, fetch)).toEqual({ kind: 'deleted' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(uri, { method: 'DELETE', headers: { 'If-Match': '"v1"' } });
  });

  it('reports "changed" when the server refuses with 412 and the document is still there', async () => {
    expect(await deleteIfUnchanged(uri, strong, scripted(answer(412), head({ ETag: '"v2"' })))).toEqual({ kind: 'changed' });
  });

  it('reports "deleted" when the server refuses with 412 because the document is gone', async () => {
    expect(await deleteIfUnchanged(uri, strong, scripted(answer(412), answer(404)))).toEqual({ kind: 'deleted' });
  });

  it('reports "uncertain" when the check after a 412 fails', async () => {
    expect(await deleteIfUnchanged(uri, strong, scripted(answer(412), answer(503, 'Busy')))).toEqual({
      kind: 'uncertain', reason: `${uri}: 503 Busy`,
    });
  });

  it.each([404, 410])('reports "deleted" when the DELETE answers %i', async (status) => {
    expect(await deleteIfUnchanged(uri, strong, scripted(answer(status)))).toEqual({ kind: 'deleted' });
  });

  it('reports "kept" for a refusal, which leaves the document in place', async () => {
    expect(await deleteIfUnchanged(uri, strong, scripted(answer(403, 'Forbidden')))).toEqual({
      kind: 'kept', reason: `${uri}: 403 Forbidden`,
    });
  });

  it('reports "uncertain" for a server error or a lost connection', async () => {
    expect(await deleteIfUnchanged(uri, strong, scripted(answer(502, 'Bad Gateway')))).toEqual({
      kind: 'uncertain', reason: `${uri}: 502 Bad Gateway`,
    });
    expect(await deleteIfUnchanged(uri, strong, scripted(new Error('network down')))).toEqual({
      kind: 'uncertain', reason: 'network down',
    });
  });

  it('says "Unknown error" for a rejection that is not an Error', async () => {
    const fetch = vi.fn<FetchFn>(async () => Promise.reject('offline'));
    expect(await deleteIfUnchanged(uri, strong, fetch)).toEqual({ kind: 'uncertain', reason: 'Unknown error' });
  });
});

describe('deleteIfUnchanged with a weak or missing tag', () => {
  it('checks the document first and sends If-Unmodified-Since instead of If-Match', async () => {
    const fetch = scripted(head({ ETag: 'W/"v1"', 'Last-Modified': weak.lastModified!, 'Content-Length': '5' }), answer(205));
    expect(await deleteIfUnchanged(uri, weak, fetch)).toEqual({ kind: 'deleted' });
    expect(fetch).toHaveBeenLastCalledWith(uri, { method: 'DELETE', headers: { 'If-Unmodified-Since': weak.lastModified } });
  });

  it('keeps a document whose validators changed, without sending a DELETE', async () => {
    const fetch = scripted(head({ ETag: 'W/"v2"' }));
    expect(await deleteIfUnchanged(uri, weak, fetch)).toEqual({ kind: 'changed' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reports "deleted" without a DELETE when the document is already gone', async () => {
    const fetch = scripted(answer(404));
    expect(await deleteIfUnchanged(uri, weak, fetch)).toEqual({ kind: 'deleted' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the document when it cannot be checked', async () => {
    expect(await deleteIfUnchanged(uri, weak, scripted(answer(500, 'Server Error')))).toEqual({
      kind: 'kept', reason: `${uri}: 500 Server Error`,
    });
  });

  it('sends a plain DELETE when the version has no validator at all, as the documented window allows', async () => {
    const none: ResourceVersion = { etag: null, lastModified: null, contentLength: null };
    const fetch = scripted(head({}), answer(205));
    expect(await deleteIfUnchanged(uri, none, fetch)).toEqual({ kind: 'deleted' });
    expect(fetch).toHaveBeenLastCalledWith(uri, { method: 'DELETE', headers: {} });
  });
});

describe('putIfAbsent', () => {
  const content = { body: 'hello', contentType: 'text/plain' };

  it('creates the resource with If-None-Match: *', async () => {
    const fetch = scripted(answer(201));
    expect(await putIfAbsent(uri, content, fetch)).toEqual({ kind: 'created' });
    expect(fetch).toHaveBeenCalledWith(uri, {
      method: 'PUT', headers: { 'Content-Type': 'text/plain', 'If-None-Match': '*' }, body: 'hello',
    });
  });

  it('reports "exists" for a 412, and for the 409 that Community Solid Server sends for an existing container', async () => {
    expect(await putIfAbsent(uri, content, scripted(answer(412)))).toEqual({ kind: 'exists' });
    expect(await putIfAbsent(`${uri}/`, content, scripted(answer(409)))).toEqual({ kind: 'exists' });
  });

  it('reports any other refusal with its status', async () => {
    expect(await putIfAbsent(uri, content, scripted(answer(403)))).toEqual({ kind: 'failed', status: 403 });
  });

  it('throws when the request does not reach the server', async () => {
    await expect(putIfAbsent(uri, content, scripted(new Error('offline')))).rejects.toThrow('offline');
  });
});

describe('ResourceExistsError', () => {
  it('names the resource that is in the way', () => {
    const error = new ResourceExistsError(uri);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ResourceExistsError');
    expect(error.uri).toBe(uri);
    expect(error.message).toBe(`${uri} already exists.`);
  });
});
