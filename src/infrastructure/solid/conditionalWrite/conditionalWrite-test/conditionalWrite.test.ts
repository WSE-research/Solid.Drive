/**
 * These tests use a stand-in server that gives every request the same
 * answer and records what it received, so each status can be checked on
 * its own. The upload and folder tests run the same functions against the
 * in-memory pod.
 */
import { describe, it, expect } from 'vitest';
import { createContainer, createResource, putIfAbsent, ResourceExistsError } from '../conditionalWrite-file/conditionalWrite';
import { ResourceExistsError as PreconditionsResourceExistsError } from '@/infrastructure/solid/preconditions';
import type { FetchFn } from '@/types/solid';

interface ReceivedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

function serverAnswering(answer: number | Error) {
  const received: ReceivedRequest[] = [];
  const fetch: FetchFn = async (input, init) => {
    received.push({ url: String(input), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: init?.body });
    if (answer instanceof Error) throw answer;
    return new Response(null, { status: answer });
  };
  return { fetch, received };
}

const uri = 'https://pod.example/docs/notes.txt';
const text = { body: 'hello', contentType: 'text/plain' };

describe('putIfAbsent', () => {
  it('sends a single PUT that only succeeds if nothing is at the URL yet', async () => {
    const server = serverAnswering(201);

    await putIfAbsent(uri, text, server.fetch);

    expect(server.received).toHaveLength(1);
    const [request] = server.received;
    expect(request).toMatchObject({ url: uri, method: 'PUT', body: 'hello' });
    expect(request.headers.get('If-None-Match')).toBe('*');
    expect(request.headers.get('Content-Type')).toBe('text/plain');
  });

  it.each([200, 201, 204])('treats a %i answer as created', async (status) => {
    expect(await putIfAbsent(uri, text, serverAnswering(status).fetch)).toEqual({ kind: 'created' });
  });

  it.each([
    [412, 'a file is already at the URL'],
    [409, 'the server says this about an existing container before it checks the precondition'],
  ])('treats a %i answer as already there, because %s', async (status) => {
    expect(await putIfAbsent(uri, text, serverAnswering(status).fetch)).toEqual({ kind: 'exists' });
  });

  it.each([401, 403, 500, 507])('treats a %i answer as a failure and keeps the status', async (status) => {
    expect(await putIfAbsent(uri, text, serverAnswering(status).fetch)).toEqual({ kind: 'failed', status });
  });

  it('passes the network error on when the request never reaches the server', async () => {
    await expect(putIfAbsent(uri, text, serverAnswering(new TypeError('Failed to fetch')).fetch)).rejects.toThrow('Failed to fetch');
  });
});

describe('createResource', () => {
  it('finishes without an error when the resource is created', async () => {
    await expect(createResource(uri, text, serverAnswering(201).fetch)).resolves.toBeUndefined();
  });

  it('throws an already-exists error that names the URL when something is there', async () => {
    const attempt = createResource(uri, text, serverAnswering(412).fetch);

    await expect(attempt).rejects.toThrow(ResourceExistsError);
    await expect(attempt).rejects.toThrow(expect.objectContaining({ uri }));
  });

  it('throws an error that includes the status for any other refusal', async () => {
    await expect(createResource(uri, text, serverAnswering(507).fetch)).rejects.toThrow('507');
  });
});

describe('createContainer', () => {
  const folder = 'https://pod.example/docs/';

  it('sends an empty Turtle PUT that only succeeds if nothing is at the URL yet', async () => {
    const server = serverAnswering(201);

    await createContainer(folder, server.fetch);

    const [request] = server.received;
    expect(request).toMatchObject({ url: folder, method: 'PUT', body: '' });
    expect(request.headers.get('Content-Type')).toBe('text/turtle');
    expect(request.headers.get('If-None-Match')).toBe('*');
  });

  it('throws an already-exists error that names the URL when the container is there', async () => {
    await expect(createContainer(folder, serverAnswering(409).fetch)).rejects.toThrow(expect.objectContaining({ uri: folder }));
  });
});

describe('the error for a resource that is already there', () => {
  it('is the class the Recycle Bin services check for, so an upload refusal and a restore refusal read the same way', async () => {
    const error = await createResource(uri, text, serverAnswering(412).fetch).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(PreconditionsResourceExistsError);
  });
});
