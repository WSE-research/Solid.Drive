/**
 * A contact's catalogs are read the way the file list reads a catalog
 * (`readCatalog`), not with a parser of its own: Turtle preferred, JSON-LD
 * accepted, and only the rows of the catalog itself.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const CONTACT_ROOT = 'https://contact.example/';
const SHARED_CATALOG = `${CONTACT_ROOT}my-solid-app/.shared-viewer.ttl`;
const MAIN_CATALOG = `${CONTACT_ROOT}catalog.ttl`;
const PHOTO = `${CONTACT_ROOT}my-solid-app/photo.png/index.ttl`;
const DCAT = 'http://www.w3.org/ns/dcat#';
const DCTERMS = 'http://purl.org/dc/terms/';

const documents = new Map<string, { body: string; contentType: string }>();
const requests: { url: string; accept: string | undefined }[] = [];
const fetchFromPod = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  requests.push({ url, accept: new Headers(init?.headers).get('Accept') ?? undefined });
  const document = documents.get(url);
  return document
    ? new Response(document.body, { status: 200, headers: { 'Content-Type': document.contentType } })
    : new Response(null, { status: 404 });
});

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ fetch: fetchFromPod }),
  useResource: () => ({ isLoading: () => false }),
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: () => ({ storage: [CONTACT_ROOT], catalog: MAIN_CATALOG }),
}));

vi.mock('@/infrastructure/solid/sharedCatalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/sharedCatalog')>()),
  getCandidateSharedCatalogUris: () => [SHARED_CATALOG],
  hasAccess: async () => true,
}));

import { __resetSharedCatalogCacheForTests, useSharedCatalog } from '../useSharedCatalog-file/useSharedCatalog';

describe('useSharedCatalog reads a contact catalog as the file list does', () => {
  beforeEach(() => {
    __resetSharedCatalogCacheForTests();
    documents.clear();
    requests.length = 0;
  });

  it('lists the rows of a shared catalog stored as JSON-LD', async () => {
    documents.set(SHARED_CATALOG, {
      contentType: 'application/ld+json',
      body: JSON.stringify({
        '@context': { dcat: DCAT, dcterms: DCTERMS },
        '@graph': [
          { '@id': SHARED_CATALOG, '@type': 'dcat:Catalog', 'dcat:dataset': { '@id': PHOTO } },
          { '@id': PHOTO, '@type': 'dcat:Dataset', 'dcterms:title': 'Holiday photo' },
        ],
      }),
    });

    const { result } = renderHook(() => useSharedCatalog(`${CONTACT_ROOT}profile/card#me`, 'https://viewer.example/profile/card#me'));

    await waitFor(() => expect(result.current.sharedEntries.map((entry) => entry.title)).toEqual(['Holiday photo']));
    expect(requests.find((request) => request.url === SHARED_CATALOG)?.accept).toBe('text/turtle, application/ld+json;q=0.9, */*;q=0.1');
  });

  it('does not list a dataset link of another subject in the shared catalog', async () => {
    documents.set(SHARED_CATALOG, {
      contentType: 'text/turtle',
      body: `<${CONTACT_ROOT}notes> <${DCAT}dataset> <${PHOTO}> .\n<${PHOTO}> <${DCTERMS}title> "Holiday photo" .\n`,
    });

    const { result } = renderHook(() => useSharedCatalog(`${CONTACT_ROOT}profile/card#me`, 'https://viewer.example/profile/card#me'));

    await waitFor(() => expect(result.current.catalogAccessible).toBe(true));
    expect(result.current.sharedEntries).toEqual([]);
  });
});
