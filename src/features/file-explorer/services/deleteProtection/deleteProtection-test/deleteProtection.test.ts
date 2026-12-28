import { describe, it, expect } from 'vitest';
import {
  DELETE_PROTECTION_REASONS,
  deleteProtectionKindOfReason,
  findDeleteProtection,
  isDeleteProtected,
} from '../deleteProtection-file/deleteProtection';

const storageRootUri = 'https://pod.example/alice/';
const webId = 'https://pod.example/alice/profile/card#me';
const context = { storageRootUri, webId, catalogUri: `${storageRootUri}catalog.ttl` };

describe('findDeleteProtection', () => {
  it.each([
    ['the storage root', storageRootUri, 'storageRoot'],
    ['a container above the storage root', 'https://pod.example/', 'storageRoot'],
    ['the container of the WebID document', `${storageRootUri}profile/`, 'profile'],
    ['the WebID document itself', `${storageRootUri}profile/card`, 'profile'],
    ['the WebID itself, with its fragment', webId, 'profile'],
    ['the catalog', `${storageRootUri}catalog.ttl`, 'catalog'],
    ['the app container', `${storageRootUri}my-solid-app/`, 'appContainer'],
    ['the Recycle Bin', `${storageRootUri}trash/`, 'trash'],
  ] as const)('protects %s', (_label, uri, kind) => {
    expect(findDeleteProtection(uri, context)).toBe(kind);
    expect(isDeleteProtected(uri, context)).toBe(true);
  });

  it.each([
    ['a folder the user created at the storage root', `${storageRootUri}holidays/`],
    ['a file container the user created at the storage root', `${storageRootUri}notes.txt/`],
    ['a plain file at the storage root', `${storageRootUri}todo.txt`],
    ['a folder inside the app container', `${storageRootUri}my-solid-app/photos/`],
    ['a file container inside the app container', `${storageRootUri}my-solid-app/photo.jpg/`],
    ['an entry inside the Recycle Bin', `${storageRootUri}trash/3f2a/`],
    ['a resource of an entry inside the Recycle Bin', `${storageRootUri}trash/3f2a/payload`],
    ['another file inside the profile container', `${storageRootUri}profile/avatar.png`],
    ['a folder whose name only starts like a protected one', `${storageRootUri}profile-backup/`],
    ['a file whose name is the start of a protected folder name', `${storageRootUri}pro`],
    ['a folder named "trash" elsewhere in the tree', `${storageRootUri}holidays/trash/`],
    ['a resource on another server', 'https://elsewhere.example/alice/profile/'],
  ])('leaves %s deletable', (_label, uri) => {
    expect(findDeleteProtection(uri, context)).toBeNull();
    expect(isDeleteProtected(uri, context)).toBe(false);
  });

  it('protects the container of the WebID document wherever it is, and every container above it', () => {
    const elsewhere = { storageRootUri, webId: `${storageRootUri}identity/public/me.ttl#i` };
    expect(findDeleteProtection(`${storageRootUri}identity/public/`, elsewhere)).toBe('profile');
    expect(findDeleteProtection(`${storageRootUri}identity/`, elsewhere)).toBe('profile');
    expect(findDeleteProtection(`${storageRootUri}identity/public/me.ttl`, elsewhere)).toBe('profile');
    // A folder that merely has the usual name is the user's own here.
    expect(findDeleteProtection(`${storageRootUri}profile/`, elsewhere)).toBeNull();
    expect(findDeleteProtection(`${storageRootUri}identity/private/`, elsewhere)).toBeNull();
  });

  it('protects the container of a catalog that the profile links to, next to the default location', () => {
    const linked = { storageRootUri, webId, catalogUri: `${storageRootUri}data/index/catalog.ttl` };
    expect(findDeleteProtection(`${storageRootUri}data/`, linked)).toBe('catalog');
    expect(findDeleteProtection(`${storageRootUri}data/index/`, linked)).toBe('catalog');
    expect(findDeleteProtection(`${storageRootUri}data/index/catalog.ttl`, linked)).toBe('catalog');
    expect(findDeleteProtection(`${storageRootUri}catalog.ttl`, linked)).toBe('catalog');
    expect(findDeleteProtection(`${storageRootUri}data/other/`, linked)).toBeNull();
  });

  it.each([
    ['without its trailing slash', `${storageRootUri}profile`],
    ['with percent-encoded letters', `${storageRootUri}%70rofile/`],
    ['with lower-case percent-encoding', 'https://pod.example/alice/my%2dsolid%2dapp/'],
    ['with dot segments', `${storageRootUri}holidays/../profile/`],
    ['with an upper-case host', 'https://POD.example/alice/profile/'],
    ['with the default port spelled out', 'https://pod.example:443/alice/profile/'],
    ['with a query', `${storageRootUri}profile/?x=1`],
  ])('recognizes a protected container written %s', (_label, uri) => {
    expect(isDeleteProtected(uri, context)).toBe(true);
  });

  it('keeps a segment as it is when its percent-encoding is malformed', () => {
    expect(findDeleteProtection(`${storageRootUri}100%/`, context)).toBeNull();
  });

  it('accepts a storage root given without its trailing slash', () => {
    const noSlash = { storageRootUri: 'https://pod.example/alice', webId };
    expect(findDeleteProtection('https://pod.example/alice/', noSlash)).toBe('storageRoot');
    expect(findDeleteProtection('https://pod.example/alice/my-solid-app/', noSlash)).toBe('appContainer');
    expect(findDeleteProtection('https://pod.example/alice/holidays/', noSlash)).toBeNull();
  });

  it('protects what it knows when only part of the context is resolved', () => {
    expect(findDeleteProtection(`${storageRootUri}profile/`, { webId })).toBe('profile');
    expect(findDeleteProtection(`${storageRootUri}my-solid-app/`, { webId })).toBeNull();
    expect(findDeleteProtection(`${storageRootUri}my-solid-app/`, { storageRootUri })).toBe('appContainer');
    expect(findDeleteProtection(`${storageRootUri}profile/`, { storageRootUri, webId: null, catalogUri: null })).toBeNull();
    expect(findDeleteProtection(`${storageRootUri}profile/`, {})).toBeNull();
  });

  it('protects nothing for a URI it cannot read, and ignores a context entry it cannot read', () => {
    expect(findDeleteProtection('profile/', context)).toBeNull();
    expect(findDeleteProtection(`${storageRootUri}profile/`, { storageRootUri, webId: 'not a url' })).toBeNull();
  });
});

describe('deleteProtectionKindOfReason', () => {
  it.each(Object.entries(DELETE_PROTECTION_REASONS))('maps the reason for "%s" back to its kind', (kind, reason) => {
    expect(deleteProtectionKindOfReason(reason)).toBe(kind);
  });

  it('answers null for any other failure reason', () => {
    expect(deleteProtectionKindOfReason('403 Forbidden')).toBeNull();
    expect(deleteProtectionKindOfReason('')).toBeNull();
  });
});
