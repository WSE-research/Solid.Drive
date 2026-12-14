/**
 * With `onlyCopied`, a delete removes only what the caller copied, and
 * each document only as the version it copied. Runs deleteResource
 * against an in-memory pod with entity tags.
 */
import { describe, it, expect, vi } from 'vitest';
import { RESOURCE_CHANGED_DURING_DELETE, deleteResource, type CopiedResources } from '../deleteResource-file/deleteResource';
import { versionOf } from '@/infrastructure/solid/preconditions';
import { writeResourceAcl } from '@/infrastructure/wac/aclManager';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';

vi.mock('@/shared/hooks/useCatalogVersion', () => ({ notifyCatalogChanged: vi.fn() }));

const root = 'https://pod.example/';
const owner = `${root}profile/card#me`;
const folder = `${root}docs/`;
const fileContainer = `${folder}a.txt/`;
const binary = `${fileContainer}a.txt`;
const index = `${fileContainer}index.ttl`;

function seedFolder(): FakePod {
  const pod = new FakePod(root);
  pod.write(binary, 'copied text');
  pod.write(index, '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');
  return pod;
}

/** What a caller that copied the whole folder just now passes. */
async function copiedNow(pod: FakePod, documents = [binary, index]): Promise<CopiedResources> {
  const versions = new Map();
  for (const uri of documents) versions.set(uri, versionOf(await pod.fetch(uri, { method: 'HEAD' })));
  return { uris: new Set([fileContainer, binary, index]), versions };
}

const documentDeletes = (pod: FakePod) =>
  pod.requests.filter(({ method, url }) => method === 'DELETE' && !url.endsWith('/') && !url.endsWith('.acl')).map(({ url }) => url);

describe('deleteResource with onlyCopied', () => {
  it('deletes a file\'s description after its binary, so a kept binary keeps its description', async () => {
    const pod = seedFolder();

    const result = await deleteResource({ containerUri: folder, fetch: pod.fetch, onlyCopied: await copiedNow(pod) });

    expect(result).toEqual({ ok: true });
    expect(documentDeletes(pod)).toEqual([binary, index]);
    expect(pod.has(folder)).toBe(false);
  });

  it('keeps a document whose copied version is not known, as if it had changed', async () => {
    const pod = seedFolder();

    const result = await deleteResource({ containerUri: folder, fetch: pod.fetch, onlyCopied: await copiedNow(pod, [index]) });

    expect(result).toEqual({ ok: false, reason: RESOURCE_CHANGED_DURING_DELETE });
    expect(pod.has(binary)).toBe(true);
    expect(pod.has(index)).toBe(true);
    expect(documentDeletes(pod)).toEqual([]);
  });

  it('stops with the server\'s answer, and keeps the access rule, when the delete of an unchanged document is refused', async () => {
    const pod = seedFolder();
    await writeResourceAcl(`${binary}.acl`, binary, owner, [], pod.fetch);
    pod.intercept = (request) =>
      request.method === 'DELETE' && request.url === binary ? new Response(null, { status: 403, statusText: 'Forbidden' }) : undefined;

    const result = await deleteResource({ containerUri: folder, fetch: pod.fetch, onlyCopied: await copiedNow(pod) });

    expect(result).toEqual({ ok: false, reason: expect.stringContaining('403') });
    expect(pod.has(binary)).toBe(true);
    expect(pod.has(`${binary}.acl`)).toBe(true);
    expect(pod.has(index)).toBe(true);
  });

  it('keeps a document that another client writes again under a copied name after its delete, and the container that holds it', async () => {
    const pod = seedFolder();
    let rewritten = false;
    pod.intercept = (request) => {
      if (!rewritten && request.method === 'DELETE' && request.url === fileContainer) {
        rewritten = true;
        pod.write(binary, 'written again by someone else');
      }
      return undefined;
    };

    const result = await deleteResource({ containerUri: folder, fetch: pod.fetch, onlyCopied: await copiedNow(pod) });

    expect(result).toEqual({ ok: false, reason: RESOURCE_CHANGED_DURING_DELETE });
    expect(pod.body(binary)).toBe('written again by someone else');
    expect(pod.has(fileContainer)).toBe(true);
  });
});
