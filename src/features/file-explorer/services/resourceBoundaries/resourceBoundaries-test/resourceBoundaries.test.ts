import { describe, it, expect } from 'vitest';
import { FakePod } from '@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod';
import {
  ensureRecycleBin,
  findRestoreTargetProblem,
  holdsAtMostOneFile,
  isDirectChildOf,
  isRecycleBinListing,
  isSameResource,
  isTrashEntryContainer,
} from '../resourceBoundaries-file/resourceBoundaries';

const root = 'https://pod.example/alice/';
const webId = `${root}profile/card#me`;
const context = { storageRootUri: root, webId, catalogUri: `${root}catalog.ttl` };

describe('isSameResource', () => {
  it.each([
    ['the same string', `${root}docs/a.txt`, `${root}docs/a.txt`],
    ['another percent-encoding', `${root}docs/my%20file%281%29.txt`, `${root}docs/my%20file(1).txt`],
    ['another host case and the default port', 'https://POD.example:443/alice/docs/a.txt', `${root}docs/a.txt`],
    ['dot segments', `${root}docs/x/../a.txt`, `${root}docs/a.txt`],
  ])('recognizes %s', (_label, first, second) => {
    expect(isSameResource(first, second)).toBe(true);
  });

  it('tells different resources apart, and never equates what it cannot read', () => {
    expect(isSameResource(`${root}docs/a.txt`, `${root}docs/b.txt`)).toBe(false);
    expect(isSameResource(`${root}docs/`, `${root}docs`)).toBe(false);
    expect(isSameResource('not a url', 'not a url')).toBe(false);
  });
});

describe('isDirectChildOf', () => {
  const container = `${root}docs/report.txt/`;

  it.each([
    ['a file in the container', `${container}report.txt`],
    ['a file whose name has spaces and brackets', `${container}my report (1).txt`],
    ['a container in the container', `${container}sub/`],
    ['a file named by another spelling of the container', 'https://POD.example/alice/docs/x/../report.txt/report.txt'],
  ])('accepts %s', (_label, uri) => {
    expect(isDirectChildOf(uri, container)).toBe(true);
  });

  it.each([
    ['the container itself', container],
    ['a resource two levels down', `${container}sub/deep.txt`],
    ['a sibling of the container', `${root}docs/other.txt`],
    ['a name that climbs out with dot segments', `${container}../../profile/card`],
    ['a name that climbs out with encoded dot segments', `${container}%2e%2e/%2e%2e/profile/card`],
    ['a name that climbs out with backslashes', `${container}..\\..\\profile\\card`],
    ['a name with a slash in it', `${container}a/b.txt`],
    ['an empty name', `${container}`],
    ['a resource on another server', 'https://elsewhere.example/alice/docs/report.txt/report.txt'],
    ['something that is no URL', 'report.txt'],
  ])('rejects %s', (_label, uri) => {
    expect(isDirectChildOf(uri, container)).toBe(false);
  });

  it('accepts a container given without its trailing slash, and rejects one it cannot read', () => {
    expect(isDirectChildOf(`${root}docs/a.txt`, `${root}docs`)).toBe(true);
    expect(isDirectChildOf(`${root}docs/a.txt`, 'docs/')).toBe(false);
  });
});

describe('holdsAtMostOneFile', () => {
  const container = `${root}docs/report.txt/`;

  it.each([
    ['nothing', []],
    ['only index.ttl', [`${container}index.ttl`]],
    ['only a file', [`${container}report.txt`]],
    ['a file and index.ttl', [`${container}report.txt`, `${container}index.ttl`]],
  ])('accepts a container that lists %s', (_label, children) => {
    expect(holdsAtMostOneFile(container, children)).toBe(true);
  });

  it.each([
    ['two files next to index.ttl', [`${container}index.ttl`, `${container}people.ttl`, `${container}groups.ttl`]],
    ['two files', [`${container}a.txt`, `${container}b.txt`]],
    ['a nested container', [`${container}index.ttl`, `${container}Person/`]],
    ['a file and a nested container', [`${container}report.txt`, `${container}index.ttl`, `${container}versions/`]],
  ])('rejects a container that lists %s', (_label, children) => {
    expect(holdsAtMostOneFile(container, children)).toBe(false);
  });
});

describe('isTrashEntryContainer', () => {
  it.each([
    ['an entry', `${root}trash/3f2a/`],
    ['an entry under another spelling of the trash', 'https://POD.example/alice/docs/../trash/3f2a/'],
  ])('accepts %s', (_label, uri) => {
    expect(isTrashEntryContainer(uri, root)).toBe(true);
    expect(isTrashEntryContainer(uri, 'https://pod.example/alice')).toBe(true);
  });

  it.each([
    ['the Recycle Bin itself', `${root}trash/`],
    ['the trash catalog', `${root}trash/catalog.ttl`],
    ['a container inside an entry', `${root}trash/3f2a/payload/`],
    ['a file inside an entry', `${root}trash/3f2a/tombstone.ttl`],
    ['a user file container', `${root}docs/thesis.pdf/`],
    ['the folder of the WebID document', `${root}profile/`],
    ['the storage root', root],
    ['a folder named "trash" elsewhere', `${root}docs/trash/3f2a/`],
    ['an entry of another Pod', 'https://elsewhere.example/bob/trash/3f2a/'],
    ['an entry reached by climbing out of the trash', `${root}trash/../docs/thesis.pdf/`],
  ])('rejects %s', (_label, uri) => {
    expect(isTrashEntryContainer(uri, root)).toBe(false);
  });
});

describe('findRestoreTargetProblem', () => {
  it.each([
    ['a file container', `${root}docs/report.txt/`],
    ['a folder at the storage root', `${root}holidays/`],
    ['a "keep both" copy next to a protected folder', `${root}my-solid-app%20(restored)/`],
    ['a folder inside the app container', `${root}my-solid-app/photos/`],
    ['a folder named inbox inside an ordinary folder', `${root}docs/inbox/`],
    ['a "keep both" copy next to the inbox', `${root}inbox%20(1)/`],
    ['a folder inside the public folder', `${root}public/photos/`],
    ['a folder whose name only looks like a Windows short name', `${root}Q1~2024/`],
  ])('lets a restore write to %s', (_label, uri) => {
    expect(findRestoreTargetProblem(uri, context)).toBeNull();
  });

  it.each([
    ['another server', 'https://elsewhere.example/alice/docs/report.txt/', 'outsideStorage'],
    ['another Pod on the same server', 'https://pod.example/bob/docs/', 'outsideStorage'],
    ['a container above the storage root', 'https://pod.example/', 'outsideStorage'],
    ['a "keep both" copy of the storage root, which lies next to it', 'https://pod.example/alice%20(restored)/', 'outsideStorage'],
    ['a location that climbs out of the storage', `${root}docs/../../bob/docs/`, 'outsideStorage'],
    ['something that is no URL', 'docs/', 'outsideStorage'],
    ['the Recycle Bin folder itself', `${root}trash/`, 'protected'],
    ['the Recycle Bin folder in another letter case', `${root}Trash/`, 'protected'],
    ['another trash entry', `${root}trash/3f2a/`, 'insideTrash'],
    ['a container inside a trash entry', `${root}trash/3f2a/payload/sub/`, 'insideTrash'],
    ['the Recycle Bin under another spelling', `${root}tr%61sh/3f2a/`, 'insideTrash'],
    ['a trash entry in another letter case', `${root}Trash/3f2a/`, 'insideTrash'],
    ['a trash entry behind a repeated slash', `${root}/trash//3f2a/`, 'insideTrash'],
    ['a trash entry whose capital letter is percent-encoded', `${root}%54rash/3f2a/`, 'insideTrash'],
    ['the inbox with a percent-encoded capital letter', `${root}%49nbox/`, 'protected'],
    ['a location whose storage root path is in another letter case', 'https://pod.example/ALICE/trash/3f2a/', 'outsideStorage'],
    ['the inbox', `${root}inbox/`, 'protected'],
    ['the settings folder in another letter case', `${root}Settings/`, 'protected'],
    ['the public folder', `${root}public/`, 'protected'],
    ['a folder named like the catalog', `${root}catalog.ttl/`, 'protected'],
    ['a Windows short name', `${root}MY-SOL~1/`, 'protected'],
    ['the inbox behind a repeated slash', `${root}/inbox/`, 'protected'],
    ['the storage root behind a repeated slash', `${root}/`, 'protected'],
    ['the storage root behind several repeated slashes', `${root}//`, 'protected'],
    ['the storage root', root, 'protected'],
    ['the folder of the WebID document', `${root}profile/`, 'protected'],
    ['the folder of the WebID document without its slash', `${root}profile`, 'protected'],
    ['the app container', `${root}my-solid-app/`, 'protected'],
  ] as const)('refuses %s', (_label, uri, problem) => {
    expect(findRestoreTargetProblem(uri, context)).toBe(problem);
  });

  it('refuses the folder of a catalog that the context names', () => {
    const linked = { storageRootUri: root, webId, catalogUri: `${root}data/catalog.ttl` };
    expect(findRestoreTargetProblem(`${root}data/`, linked)).toBe('protected');
    expect(findRestoreTargetProblem(`${root}data/`, context)).toBeNull();
  });

  it('refuses everything when the storage root cannot be read', () => {
    expect(findRestoreTargetProblem(`${root}docs/`, { storageRootUri: 'nowhere' })).toBe('outsideStorage');
  });

  it('refuses everything, without throwing, when the storage root is not a web address', () => {
    expect(findRestoreTargetProblem('urn:pod:alice/docs/', { storageRootUri: 'urn:pod:alice/' })).toBe('outsideStorage');
  });
});

describe('isRecycleBinListing', () => {
  const trash = `${root}trash/`;
  const entry = `${trash}3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b/`;

  it.each([
    ['an empty folder', []],
    ['only the Recycle bin catalog', [`${trash}catalog.ttl`]],
    ['the catalog, its deletion log, and entries', [`${trash}catalog.ttl`, `${trash}catalog-tombstones.ttl`, entry]],
    ['entries named by a UUID, before the catalog was written', [entry]],
    ['an entry named by a UUID in capital letters', [`${trash}3F2A9C1E-5B7D-4E8F-9A0B-1C2D3E4F5A6B/`]],
    ['access rule and description files', [`${trash}.acl`, `${trash}.meta`, entry]],
    ['only the access rule', [`${trash}.acl`]],
  ])('accepts %s as the Recycle bin', (_label, children) => {
    expect(isRecycleBinListing(trash, children)).toBe(true);
  });

  it.each([
    ['a file named trash, stored the way an upload stores it', [`${trash}trash`, `${trash}index.ttl`]],
    ['a folder of the user with files in it', [`${trash}report.pdf/`, `${trash}notes.txt/`]],
    ['a folder of the user that holds a folder', [`${trash}holidays/`]],
    ['an entry with another name next to the catalog', [`${trash}catalog.ttl`, `${trash}item-x/`]],
    ['a folder whose name only starts with a UUID', [`${trash}3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b-old/`]],
    ['a folder whose name only ends with a UUID', [`${trash}old-3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b/`]],
    ['a folder of the user next to the catalog and an entry', [`${trash}catalog.ttl`, entry, `${trash}holidays/`]],
    ['the catalog next to a document that is no catalog', [`${trash}catalog.ttl`, `${trash}notes.txt`]],
    ['a folder named like the catalog', [`${trash}catalog.ttl/`]],
    ['something that lies deeper than the trash itself', [`${entry}payload`]],
    ['something outside the trash', [`${root}docs/`]],
    ['a file whose name cannot be decoded', [`${trash}%E0%A4`]],
  ])('refuses %s', (_label, children) => {
    expect(isRecycleBinListing(trash, children)).toBe(false);
  });
});

describe('ensureRecycleBin', () => {
  const trash = `${root}trash/`;

  it('creates the Recycle bin when the Pod has none yet', async () => {
    const pod = new FakePod(root);

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('ready');
    expect(pod.has(trash)).toBe(true);
  });

  it('uses an existing Recycle bin as it is', async () => {
    const pod = new FakePod(root);
    pod.write(`${trash}catalog.ttl`, '', 'text/turtle');
    const writesBefore = pod.writes().length;

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('ready');
    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });

  it('refuses a folder of the user that an older Solid.Drive already moved an item into, and writes nothing', async () => {
    const pod = new FakePod(root);
    const olderEntry = `${trash}3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b/`;
    pod.write(`${trash}holidays/beach.jpg`, 'my photo');
    pod.write(`${olderEntry}tombstone.ttl`, '', 'text/turtle');
    pod.write(`${trash}catalog.ttl`, '', 'text/turtle');
    const writesBefore = pod.writes().length;

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('notRecycleBin');
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${trash}holidays/beach.jpg`)).toBe('my photo');
  });

  it('refuses a trash folder that holds a file of the user, and writes nothing', async () => {
    const pod = new FakePod(root);
    pod.write(`${trash}trash`, 'my notes');
    pod.write(`${trash}index.ttl`, '<> a <http://schema.org/DigitalDocument> .', 'text/turtle');
    const writesBefore = pod.writes().length;

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('notRecycleBin');
    expect(pod.writes().slice(writesBefore)).toEqual([]);
    expect(pod.body(`${trash}trash`)).toBe('my notes');
  });

  it('uses the Recycle bin that another app creates while this one is about to create it', async () => {
    const pod = new FakePod(root);
    pod.intercept = (request) => {
      if (request.url === trash && request.method === 'PUT') pod.write(`${trash}catalog.ttl`, '', 'text/turtle');
      return undefined;
    };

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('ready');
  });

  it('refuses a trash folder that another app fills with a file of the user while this one is about to create it', async () => {
    const pod = new FakePod(root);
    pod.intercept = (request) => {
      if (request.url === trash && request.method === 'PUT') pod.write(`${trash}notes.txt`, 'my notes');
      return undefined;
    };

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('notRecycleBin');
    expect(pod.body(`${trash}notes.txt`)).toBe('my notes');
  });

  it.each([403, 503])('reports the Recycle bin as unavailable, without writing, when trash/ answers %i', async (status) => {
    const pod = new FakePod(root);
    pod.intercept = (request) => (request.url === trash && request.method === 'GET' ? new Response(null, { status }) : undefined);
    const writesBefore = pod.writes().length;

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('unavailable');
    expect(pod.writes().slice(writesBefore)).toEqual([]);
  });

  it('reports the Recycle bin as unavailable when trash/ cannot be created', async () => {
    const pod = new FakePod(root);
    pod.intercept = (request) => (request.url === trash && request.method === 'PUT' ? new Response(null, { status: 403 }) : undefined);

    expect(await ensureRecycleBin(root, pod.fetch)).toBe('unavailable');
    expect(pod.has(trash)).toBe(false);
  });
});
