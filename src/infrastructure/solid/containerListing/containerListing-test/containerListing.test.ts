import { describe, it, expect, vi } from 'vitest';
import { listContainerChildren } from '../containerListing-file/containerListing';
import type { FetchFn } from '@/types/solid';

const turtleWithChildren = (containerUri: string, children: string[]): string =>
  [
    '@prefix ldp: <http://www.w3.org/ns/ldp#> .',
    `<${containerUri}> ${children.map((child) => `ldp:contains <${child}>`).join(' ; ')} .`,
  ].join('\n');

describe('listContainerChildren', () => {
  it('returns the URI of every child listed in the container', async () => {
    const containerUri = 'https://pod.example/app/folder/';
    const children = ['https://pod.example/app/folder/a.txt', 'https://pod.example/app/folder/sub/'];
    const fetchFn = vi.fn<FetchFn>(async () => new Response(turtleWithChildren(containerUri, children), { status: 200 }));

    expect(await listContainerChildren(containerUri, fetchFn)).toEqual(children);
  });

  it('resolves a child listed by a relative URI against the container itself', async () => {
    const containerUri = 'https://pod.example/app/folder/';
    const turtle = '@prefix ldp: <http://www.w3.org/ns/ldp#> .\n<> ldp:contains <a.txt> .';
    const fetchFn = vi.fn<FetchFn>(async () => new Response(turtle, { status: 200 }));

    expect(await listContainerChildren(containerUri, fetchFn)).toEqual(['https://pod.example/app/folder/a.txt']);
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [404, 'Not Found'],
    [429, 'Too Many Requests'],
    [502, 'Bad Gateway'],
    [503, 'Service Unavailable'],
    [504, 'Gateway Timeout'],
  ])('throws for a %i answer instead of reporting an empty container', async (status, statusText) => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status, statusText }));
    await expect(listContainerChildren('https://pod.example/app/folder/', fetchFn)).rejects.toThrow(
      `Failed to list https://pod.example/app/folder/: ${status} ${statusText}`,
    );
  });

  it('lets a network failure through to the caller', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => {
      throw new Error('offline');
    });
    await expect(listContainerChildren('https://pod.example/app/folder/', fetchFn)).rejects.toThrow('offline');
  });

  it.each([404, 410])('answers an empty list for a missing container (%i) when the caller asks for it', async (status) => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status }));
    expect(await listContainerChildren('https://pod.example/app/folder/', fetchFn, { missingAsEmpty: true })).toEqual([]);
  });

  it.each([401, 403, 429, 500, 503])('still throws for a %i answer when only a missing container may count as empty', async (status) => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status }));
    await expect(
      listContainerChildren('https://pod.example/app/folder/', fetchFn, { missingAsEmpty: true }),
    ).rejects.toThrow(String(status));
  });

  it('returns an empty list for an empty container', async () => {
    const containerUri = 'https://pod.example/app/folder/';
    const fetchFn = vi.fn<FetchFn>(async () => new Response(`<${containerUri}> a <http://www.w3.org/ns/ldp#Container> .`, { status: 200 }));
    expect(await listContainerChildren(containerUri, fetchFn)).toEqual([]);
  });

  it.each([{}, { missingAsEmpty: true }])('throws for a 2xx answer that is not valid Turtle (options: %o)', async (options) => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('not valid turtle @@@ <<<', { status: 200 }));
    await expect(listContainerChildren('https://pod.example/app/folder/', fetchFn, options)).rejects.toThrow(
      'the listing is not valid Turtle',
    );
  });

  it('requests the container as Turtle and past the HTTP cache, so a listing that decides about deletes is current', async () => {
    const containerUri = 'https://pod.example/app/folder/';
    const fetchFn = vi.fn<FetchFn>(async () => new Response('', { status: 200 }));
    await listContainerChildren(containerUri, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(containerUri, { headers: { Accept: 'text/turtle' }, cache: 'no-store' });
  });
});
