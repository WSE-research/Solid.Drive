import { describe, it, expect, vi } from 'vitest';
import { Parser } from 'n3';
import { snapshotAcl, restoreAclFromSnapshot, restoreAclOrKeepPrivate, writeOwnerOnlyAcl } from '../aclSnapshot-file/aclSnapshot';
import { buildAclTurtle, buildResourceAclTurtle } from '@/infrastructure/wac/aclManager';
import type { FetchFn } from '@/types/solid';

const resourceUri = 'https://pod.example/app/file/';
const aclUri = 'https://pod.example/app/file/.acl';
const snapshotUri = 'https://pod.example/app/trash/file-abc/acl-snapshot.ttl';

const makeFetch = (responses: Record<string, { status: number; headers?: Record<string, string>; body?: string }>) =>
  vi.fn<FetchFn>(async (input, init) => {
    const url = String(input);
    const key = `${init?.method ?? 'GET'} ${url}`;
    const mocked = responses[key] ?? responses[url] ?? { status: 404 };
    return new Response(mocked.body ?? '', {
      status: mocked.status,
      headers: mocked.headers,
    });
  });

describe('snapshotAcl', () => {
  // acl:Control and acl:agentClass foaf:Agent grants that readAclAgents/buildAclTurtle
  // would silently drop, to lock in that the raw-bytes snapshot preserves everything.
  const richAcl = [
    '@prefix acl: <http://www.w3.org/ns/auth/acl#> .',
    `<#owner> a acl:Authorization ; acl:agent <https://owner.example/#me> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read, acl:Write, acl:Control .`,
    `<#public> a acl:Authorization ; acl:agentClass <http://xmlns.com/foaf/0.1/Agent> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read .`,
  ].join('\n');

  it('copies the ACL document byte-for-byte to the snapshot URI, preserving Control and public grants', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [aclUri]: { status: 200, body: richAcl },
      [`PUT ${snapshotUri}`]: { status: 201 },
    });

    const result = await snapshotAcl(resourceUri, snapshotUri, fetchFn);

    expect(result).toBe(true);
    const putCall = fetchFn.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
    expect((putCall![1] as RequestInit).body).toBe(richAcl);
    expect((putCall![1] as RequestInit).headers).toEqual({ 'Content-Type': 'text/turtle' });
  });

  it('returns false and does not PUT when the Link header points at an ACL that 404s', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [aclUri]: { status: 404 },
    });

    const result = await snapshotAcl(resourceUri, snapshotUri, fetchFn);

    expect(result).toBe(false);
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
  });

  it('throws when the resource has no Link header at all', async () => {
    const fetchFn = makeFetch({ [`HEAD ${resourceUri}`]: { status: 200 } });
    await expect(snapshotAcl(resourceUri, snapshotUri, fetchFn)).rejects.toThrow('No ACL link header');
  });

  it('returns false, and writes nothing, for a resource the server announces no ACL for, when asked to count that as no ACL', async () => {
    const fetchFn = makeFetch({ [`HEAD ${resourceUri}`]: { status: 200 } });

    expect(await snapshotAcl(resourceUri, snapshotUri, fetchFn, { noAclLinkMeansNoAcl: true })).toBe(false);
    expect(fetchFn.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false);
  });

  it('still throws when the request for the resource fails, even when a missing ACL link counts as no ACL', async () => {
    const fetchFn = makeFetch({ [`HEAD ${resourceUri}`]: { status: 503 } });

    await expect(snapshotAcl(resourceUri, snapshotUri, fetchFn, { noAclLinkMeansNoAcl: true })).rejects.toThrow('503');
  });

  it('still throws when the ACL cannot be read, even when a missing ACL link counts as no ACL', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [aclUri]: { status: 503 },
    });

    await expect(snapshotAcl(resourceUri, snapshotUri, fetchFn, { noAclLinkMeansNoAcl: true })).rejects.toThrow('503');
  });
});

describe('restoreAclFromSnapshot', () => {
  const owner = 'https://owner.example/#me';
  const alice = 'https://alice.example/#me';
  const ACL = 'http://www.w3.org/ns/auth/acl#';
  const PREFIX = `@prefix acl: <${ACL}> .\n@prefix foaf: <http://xmlns.com/foaf/0.1/> .`;
  const savedAcl = buildAclTurtle(resourceUri, owner, [alice]);

  const restoreArgs = (fetchFn: FetchFn, overrides: Partial<Parameters<typeof restoreAclFromSnapshot>[0]> = {}) => ({
    snapshotUri,
    originalResourceUri: resourceUri,
    targetResourceUri: resourceUri,
    ownerWebId: owner as string | undefined,
    fetch: fetchFn,
    ...overrides,
  });

  /** A pod that serves `snapshot` and accepts an ACL for `target`. */
  const fetchFor = (snapshot: string, target = resourceUri, targetAclUri = `${target}.acl`) =>
    makeFetch({
      [snapshotUri]: { status: 200, body: snapshot },
      [`HEAD ${target}`]: { status: 200, headers: { Link: `<${targetAclUri}>; rel="acl"` } },
      [`PUT ${targetAclUri}`]: { status: 201 },
    });

  const writtenAcl = (fetchFn: ReturnType<typeof makeFetch>): string | undefined => {
    const put = fetchFn.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
    return put ? String((put[1] as RequestInit).body) : undefined;
  };

  /** The access modes an ACL document gives `agent` on `resource` itself (`acl:accessTo`) or on its children (`acl:default`). */
  const modes = (turtle: string, aclUrl: string, scope: 'accessTo' | 'default', resource: string, agent: string): string[] => {
    const quads = new Parser({ baseIRI: aclUrl }).parse(turtle);
    const authorizations = quads
      .filter((quad) => quad.predicate.value === `${ACL}${scope}` && quad.object.value === resource)
      .map((quad) => quad.subject.value)
      .filter((subject) => quads.some((quad) => quad.subject.value === subject && quad.predicate.value === `${ACL}agent` && quad.object.value === agent));
    return quads
      .filter((quad) => authorizations.includes(quad.subject.value) && quad.predicate.value === `${ACL}mode`)
      .map((quad) => quad.object.value.slice(ACL.length))
      .sort();
  };

  describe('to the resource the snapshot was taken from', () => {
    it('PUTs the snapshot content back to the resource ACL URI, byte for byte', async () => {
      const fetchFn = fetchFor(savedAcl);

      const result = await restoreAclFromSnapshot(restoreArgs(fetchFn));

      expect(result).toBe(true);
      const putCall = fetchFn.mock.calls.find(([url, init]) => url === aclUri && (init as RequestInit | undefined)?.method === 'PUT');
      expect((putCall![1] as RequestInit).body).toBe(savedAcl);
    });

    it('returns false and does not touch the resource ACL when no snapshot exists', async () => {
      const fetchFn = makeFetch({ [snapshotUri]: { status: 404 } });

      const result = await restoreAclFromSnapshot(restoreArgs(fetchFn));

      expect(result).toBe(false);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('throws when the snapshot GET fails with a non-404 error', async () => {
      const fetchFn = makeFetch({ [snapshotUri]: { status: 500 } });
      await expect(restoreAclFromSnapshot(restoreArgs(fetchFn))).rejects.toThrow('500');
    });

    it('throws when the target advertises no ACL', async () => {
      const fetchFn = makeFetch({ [snapshotUri]: { status: 200, body: savedAcl }, [`HEAD ${resourceUri}`]: { status: 200 } });
      await expect(restoreAclFromSnapshot(restoreArgs(fetchFn))).rejects.toThrow('No ACL link header');
    });

    it('throws, and writes nothing, when the snapshot is not valid Turtle', async () => {
      const fetchFn = fetchFor('this is not <turtle');
      await expect(restoreAclFromSnapshot(restoreArgs(fetchFn))).rejects.toThrow();
      expect(writtenAcl(fetchFn)).toBeUndefined();
    });

    it('throws when the server refuses the ACL', async () => {
      const fetchFn = makeFetch({
        [snapshotUri]: { status: 200, body: savedAcl },
        [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
        [`PUT ${aclUri}`]: { status: 403 },
      });
      await expect(restoreAclFromSnapshot(restoreArgs(fetchFn))).rejects.toThrow('403');
    });

    it('resolves relative IRIs against the ACL URL, as the server will', async () => {
      const relative = `${PREFIX}\n<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <./> ; acl:default <./> ; acl:mode acl:Read, acl:Write, acl:Control .`;
      const fetchFn = fetchFor(relative);

      expect(await restoreAclFromSnapshot(restoreArgs(fetchFn))).toBe(true);
      expect(writtenAcl(fetchFn)).toBe(relative);
    });

    it.each([
      ['everyone', 'acl:agentClass foaf:Agent'],
      ['every signed-in agent', 'acl:agentClass acl:AuthenticatedAgent'],
    ])('accepts a rule that gives control to %s, the owner included', async (_who, agentStatement) => {
      const rule = `${PREFIX}\n<#all> a acl:Authorization ; ${agentStatement} ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read, acl:Control .`;
      const fetchFn = fetchFor(rule);

      expect(await restoreAclFromSnapshot(restoreArgs(fetchFn))).toBe(true);
      expect(writtenAcl(fetchFn)).toBe(rule);
    });

    it.each([
      [
        'names the file instead of its container, as a snapshot written by another client can',
        `<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <https://pod.example/app/file> ; acl:mode acl:Read, acl:Write, acl:Control .`,
      ],
      [
        'gives the owner read and write, but not control',
        `<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <${resourceUri}> ; acl:default <${resourceUri}> ; acl:mode acl:Read, acl:Write .`,
      ],
      [
        'gives control only to someone else',
        `<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read .\n<#other> a acl:Authorization ; acl:agent <${alice}> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Control .`,
      ],
      [
        'gives the owner control over the children only (acl:default without acl:accessTo)',
        `<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:default <${resourceUri}> ; acl:mode acl:Read, acl:Write, acl:Control .`,
      ],
      [
        'is not typed acl:Authorization',
        `<#owner> acl:agent <${owner}> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read, acl:Write, acl:Control .`,
      ],
      [
        'gives control only through a group, which is not read',
        `<#owner> a acl:Authorization ; acl:agentGroup <https://pod.example/groups#admins> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read, acl:Write, acl:Control .`,
      ],
      ['holds no authorization at all', ''],
    ])('writes nothing and returns false for a rule that %s', async (_label, authorizations) => {
      const fetchFn = fetchFor(`${PREFIX}\n${authorizations}`);

      const result = await restoreAclFromSnapshot(restoreArgs(fetchFn));

      expect(result).toBe(false);
      expect(writtenAcl(fetchFn)).toBeUndefined();
    });

    it.each([
      ['acl:agent', `acl:agent <${owner}>`],
      ['acl:AuthenticatedAgent', 'acl:agentClass acl:AuthenticatedAgent'],
    ])('writes nothing when nobody is signed in and control comes through %s', async (_label, agentStatement) => {
      const rule = `${PREFIX}\n<#owner> a acl:Authorization ; ${agentStatement} ; acl:accessTo <${resourceUri}> ; acl:mode acl:Control .`;
      const fetchFn = fetchFor(rule);

      expect(await restoreAclFromSnapshot(restoreArgs(fetchFn, { ownerWebId: undefined }))).toBe(false);
      expect(writtenAcl(fetchFn)).toBeUndefined();
    });
  });

  describe('to another resource ("keep both")', () => {
    const targetUri = 'https://pod.example/app/file%20(restored)/';
    const targetAclUri = `${targetUri}.acl`;
    const relocated = (fetchFn: FetchFn) => restoreArgs(fetchFn, { targetResourceUri: targetUri });

    it('rewrites absolute acl:accessTo and acl:default to the target, so the owner and the grantee keep their access', async () => {
      const fetchFn = fetchFor(savedAcl, targetUri);

      const result = await restoreAclFromSnapshot(relocated(fetchFn));

      expect(result).toBe(true);
      const written = writtenAcl(fetchFn)!;
      expect(modes(written, targetAclUri, 'accessTo', targetUri, owner)).toEqual(['Control', 'Read', 'Write']);
      expect(modes(written, targetAclUri, 'default', targetUri, owner)).toEqual(['Control', 'Read', 'Write']);
      expect(modes(written, targetAclUri, 'accessTo', targetUri, alice)).toEqual(['Read']);
      expect(modes(written, targetAclUri, 'default', targetUri, alice)).toEqual(['Read']);
      // Nothing in the new document still names the original location or its ACL document.
      const quads = new Parser({ baseIRI: targetAclUri }).parse(written);
      expect(quads.filter((quad) => [quad.subject.value, quad.object.value].some((value) => value.startsWith(resourceUri)))).toEqual([]);
      expect(new Set(quads.map((quad) => quad.subject.value))).toEqual(new Set([`${targetAclUri}#owner`, `${targetAclUri}#read-0`]));
    });

    it('rewrites relative IRIs, which meant the original container', async () => {
      const relative = `${PREFIX}\n<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <./> ; acl:default <./> ; acl:mode acl:Read, acl:Write, acl:Control .\n<#friend> a acl:Authorization ; acl:agent <${alice}> ; acl:accessTo <> ; acl:default <./> ; acl:mode acl:Read .`;
      const fetchFn = fetchFor(relative, targetUri);

      expect(await restoreAclFromSnapshot(relocated(fetchFn))).toBe(true);
      const written = writtenAcl(fetchFn)!;
      expect(modes(written, targetAclUri, 'accessTo', targetUri, owner)).toEqual(['Control', 'Read', 'Write']);
      expect(modes(written, targetAclUri, 'default', targetUri, alice)).toEqual(['Read']);
      // `<>` meant the original ACL document; it now means the target's.
      expect(modes(written, targetAclUri, 'accessTo', targetAclUri, alice)).toEqual(['Read']);
    });

    it('rewrites the rule of a single file as well as that of a container', async () => {
      const fileUri = 'https://pod.example/app/notes.txt';
      const movedFileUri = 'https://pod.example/app/notes%20(restored).txt';
      const fetchFn = fetchFor(buildResourceAclTurtle(fileUri, owner, [alice]), movedFileUri);

      const result = await restoreAclFromSnapshot(restoreArgs(fetchFn, { originalResourceUri: fileUri, targetResourceUri: movedFileUri }));

      expect(result).toBe(true);
      const written = writtenAcl(fetchFn)!;
      expect(modes(written, `${movedFileUri}.acl`, 'accessTo', movedFileUri, owner)).toEqual(['Control', 'Read', 'Write']);
      expect(modes(written, `${movedFileUri}.acl`, 'accessTo', movedFileUri, alice)).toEqual(['Read']);
    });

    it('keeps every other grant: public read, a group, an origin, and an authorization without a name', async () => {
      const rich = [
        PREFIX,
        `<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:origin <https://app.example> ; acl:accessTo <${resourceUri}> ; acl:default <${resourceUri}> ; acl:mode acl:Read, acl:Write, acl:Control .`,
        `<#public> a acl:Authorization ; acl:agentClass foaf:Agent ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read .`,
        `[] a acl:Authorization ; acl:agentGroup <https://pod.example/groups#team> ; acl:default <${resourceUri}> ; acl:mode acl:Read, acl:Append .`,
      ].join('\n');
      const fetchFn = fetchFor(rich, targetUri);

      expect(await restoreAclFromSnapshot(relocated(fetchFn))).toBe(true);
      const quads = new Parser({ baseIRI: targetAclUri }).parse(writtenAcl(fetchFn)!);
      const objectsOf = (predicate: string) => quads.filter((quad) => quad.predicate.value === `${ACL}${predicate}`).map((quad) => quad.object.value).sort();
      expect(quads).toHaveLength(new Parser({ baseIRI: aclUri }).parse(rich).length);
      expect(objectsOf('accessTo')).toEqual([targetUri, targetUri]);
      expect(objectsOf('default')).toEqual([targetUri, targetUri]);
      expect(objectsOf('origin')).toEqual(['https://app.example']);
      expect(objectsOf('agentClass')).toEqual(['http://xmlns.com/foaf/0.1/Agent']);
      expect(objectsOf('agentGroup')).toEqual(['https://pod.example/groups#team']);
      expect(quads.filter((quad) => quad.subject.termType === 'BlankNode')).toHaveLength(5);
    });

    it('writes nothing and returns false when the rule names something other than the original resource', async () => {
      const stray = `${PREFIX}\n<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <https://pod.example/app/file> ; acl:mode acl:Read, acl:Write, acl:Control .`;
      const fetchFn = fetchFor(stray, targetUri);

      expect(await restoreAclFromSnapshot(relocated(fetchFn))).toBe(false);
      expect(writtenAcl(fetchFn)).toBeUndefined();
    });

    it('writes nothing and returns false when the owner had no control in the original rule either', async () => {
      const readOnly = `${PREFIX}\n<#owner> a acl:Authorization ; acl:agent <${owner}> ; acl:accessTo <${resourceUri}> ; acl:mode acl:Read .`;
      const fetchFn = fetchFor(readOnly, targetUri);

      expect(await restoreAclFromSnapshot(relocated(fetchFn))).toBe(false);
      expect(writtenAcl(fetchFn)).toBeUndefined();
    });

    it('writes nothing and returns false when the ACL URL of the target is not below the target, so the original ACL URL is unknown', async () => {
      const fetchFn = fetchFor(savedAcl, targetUri, 'https://pod.example/acl-store/abc123');

      expect(await restoreAclFromSnapshot(relocated(fetchFn))).toBe(false);
      expect(writtenAcl(fetchFn)).toBeUndefined();
    });
  });
});

describe('writeOwnerOnlyAcl', () => {
  const owner = 'https://owner.example/#me';
  const documentUri = 'https://pod.example/app/file/photo.jpg';
  const documentAclUri = `${documentUri}.acl`;
  const putBody = (fetchFn: ReturnType<typeof makeFetch>, uri: string) =>
    String(fetchFn.mock.calls.find(([url, init]) => String(url) === uri && init?.method === 'PUT')?.[1]?.body);

  it('gives a container a rule, and a default for what it holds, that admits only the owner', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [`PUT ${aclUri}`]: { status: 201 },
    });

    await writeOwnerOnlyAcl(resourceUri, owner, fetchFn);

    expect(putBody(fetchFn, aclUri)).toBe(buildAclTurtle(resourceUri, owner, []));
  });

  it('gives a document a rule that admits only the owner', async () => {
    const fetchFn = makeFetch({
      [`HEAD ${documentUri}`]: { status: 200, headers: { Link: `<${documentAclUri}>; rel="acl"` } },
      [`PUT ${documentAclUri}`]: { status: 201 },
    });

    await writeOwnerOnlyAcl(documentUri, owner, fetchFn);

    expect(putBody(fetchFn, documentAclUri)).toBe(buildResourceAclTurtle(documentUri, owner, []));
  });

  it('writes nothing, and throws, when nobody is signed in', async () => {
    const fetchFn = makeFetch({});

    await expect(writeOwnerOnlyAcl(resourceUri, undefined, fetchFn)).rejects.toThrow(resourceUri);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('restoreAclOrKeepPrivate', () => {
  const owner = 'https://owner.example/#me';
  const bob = 'https://bob.example/#me';
  const args = (fetchFn: FetchFn) => ({ snapshotUri, originalResourceUri: resourceUri, targetResourceUri: resourceUri, ownerWebId: owner, fetch: fetchFn });
  const aclPuts = (fetchFn: ReturnType<typeof makeFetch>) =>
    fetchFn.mock.calls.filter(([url, init]) => String(url) === aclUri && init?.method === 'PUT').map(([, init]) => String(init?.body));

  it('writes the saved rule back when it keeps the owner in control', async () => {
    const saved = buildAclTurtle(resourceUri, owner, [bob]);
    const fetchFn = makeFetch({
      [snapshotUri]: { status: 200, body: saved },
      [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [`PUT ${aclUri}`]: { status: 201 },
    });

    await expect(restoreAclOrKeepPrivate(args(fetchFn))).resolves.toBe(true);
    expect(aclPuts(fetchFn)).toEqual([saved]);
  });

  it.each([
    ['the saved rule would leave the owner without control', { status: 200, body: buildAclTurtle(resourceUri, bob, []) }],
    ['the snapshot is gone', { status: 404 }],
  ])('admits only the owner when %s, instead of leaving the resource under the rule of its folder', async (_label, snapshot) => {
    const fetchFn = makeFetch({
      [snapshotUri]: snapshot,
      [`HEAD ${resourceUri}`]: { status: 200, headers: { Link: `<${aclUri}>; rel="acl"` } },
      [`PUT ${aclUri}`]: { status: 201 },
    });

    await expect(restoreAclOrKeepPrivate(args(fetchFn))).resolves.toBe(false);
    expect(aclPuts(fetchFn)).toEqual([buildAclTurtle(resourceUri, owner, [])]);
  });

  it('throws, and writes no rule, when the snapshot cannot be read', async () => {
    const fetchFn = makeFetch({ [snapshotUri]: { status: 503 } });

    await expect(restoreAclOrKeepPrivate(args(fetchFn))).rejects.toThrow('503');
    expect(aclPuts(fetchFn)).toEqual([]);
  });
});
