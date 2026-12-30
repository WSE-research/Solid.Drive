import { describe, it, expect } from 'vitest';
import {
  findRestoreTargetProblem,
  holdsAtMostOneFile,
  isDirectChildOf,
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
    ['the Recycle Bin', `${root}trash/`, 'insideTrash'],
    ['another trash entry', `${root}trash/3f2a/`, 'insideTrash'],
    ['a container inside a trash entry', `${root}trash/3f2a/payload/sub/`, 'insideTrash'],
    ['the Recycle Bin under another spelling', `${root}tr%61sh/3f2a/`, 'insideTrash'],
    ['a trash entry in another letter case', `${root}Trash/3f2a/`, 'insideTrash'],
    ['a trash entry behind a repeated slash', `${root}/trash//3f2a/`, 'insideTrash'],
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
