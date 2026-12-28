import { describe, it, expect } from 'vitest';
import {
  getTrashContainerUri,
  getTrashCatalogUri,
  getTrashItemContainerUri,
  getTrashPayloadUri,
  getTrashFolderPayloadContainerUri,
  getTrashCatalogSnapshotUri,
  getTombstoneUri,
  getAclSnapshotUri,
  getTrashNestedAclSnapshotsContainerUri,
  getTrashNestedAclSnapshotUri,
  getNestedAclSnapshotRelativePath,
  isNestedAclSnapshotsSubcontainer,
} from '../trashPaths-file/trashPaths';

describe('trashPaths', () => {
  const storageRootUri = 'https://pod.example/';
  const trashItemContainerUri = 'https://pod.example/trash/abc123/';

  it('builds the trash container URI under the storage root', () => {
    expect(getTrashContainerUri(storageRootUri)).toBe('https://pod.example/trash/');
  });

  it('builds the trash catalog URI reusing the default catalog filename', () => {
    expect(getTrashCatalogUri(storageRootUri)).toBe('https://pod.example/trash/catalog.ttl');
  });

  it('builds the trash item container URI from the caller-supplied id', () => {
    expect(getTrashItemContainerUri(storageRootUri, 'abc123')).toBe(trashItemContainerUri);
  });

  it('builds the fixed-name payload URI, ignoring the original filename', () => {
    expect(getTrashPayloadUri(trashItemContainerUri)).toBe(
      'https://pod.example/trash/abc123/payload',
    );
  });

  it('builds the folder payload container URI', () => {
    expect(getTrashFolderPayloadContainerUri(trashItemContainerUri)).toBe(
      'https://pod.example/trash/abc123/payload/',
    );
  });

  it('builds the catalog snapshot URI', () => {
    expect(getTrashCatalogSnapshotUri(trashItemContainerUri)).toBe(
      'https://pod.example/trash/abc123/catalog-snapshot.ttl',
    );
  });

  it('builds the tombstone URI', () => {
    expect(getTombstoneUri(trashItemContainerUri)).toBe(
      'https://pod.example/trash/abc123/tombstone.ttl',
    );
  });

  it('builds the ACL snapshot URI', () => {
    expect(getAclSnapshotUri(trashItemContainerUri)).toBe(
      'https://pod.example/trash/abc123/acl-snapshot.ttl',
    );
  });

  describe('access rules of the items inside a trashed folder', () => {
    const saved = 'https://pod.example/trash/abc123/acl-snapshots/';

    it('keeps them in their own container of the trash entry, beside the parts already there', () => {
      expect(getTrashNestedAclSnapshotsContainerUri(trashItemContainerUri)).toBe(saved);
    });

    it.each([
      ['sub/', `${saved}sub/acl-snapshot.ttl`],
      ['sub/deeper/', `${saved}sub/deeper/acl-snapshot.ttl`],
      ['sub/x.pdf', `${saved}sub/x.pdf.acl-snapshot.ttl`],
      ['report.txt/index.ttl', `${saved}report.txt/index.ttl.acl-snapshot.ttl`],
      ['a%20b/c%3Ad.txt', `${saved}a%20b/c%3Ad.txt.acl-snapshot.ttl`],
    ])('saves the rule of %s at a path that mirrors it', (relativePath, snapshotUri) => {
      expect(getTrashNestedAclSnapshotUri(trashItemContainerUri, relativePath)).toBe(snapshotUri);
      expect(getNestedAclSnapshotRelativePath(trashItemContainerUri, snapshotUri)).toBe(relativePath);
    });

    it('keeps a container and a document of the same name apart', () => {
      const container = getTrashNestedAclSnapshotUri(trashItemContainerUri, 'x/');
      const document = getTrashNestedAclSnapshotUri(trashItemContainerUri, 'x');
      expect(container).not.toBe(document);
      expect(getNestedAclSnapshotRelativePath(trashItemContainerUri, container)).toBe('x/');
      expect(getNestedAclSnapshotRelativePath(trashItemContainerUri, document)).toBe('x');
    });

    it('never names a saved rule like an access-control or description resource of the server', () => {
      for (const relativePath of ['sub/', 'sub/x.acl', 'sub/x.meta', 'x']) {
        const uri = getTrashNestedAclSnapshotUri(trashItemContainerUri, relativePath);
        expect(uri.endsWith('.acl')).toBe(false);
        expect(uri.endsWith('.meta')).toBe(false);
      }
    });

    it.each([
      ['a document that is not a saved rule', `${saved}sub/notes.txt`],
      ['the folder\'s own saved rule', `${trashItemContainerUri}acl-snapshot.ttl`],
      ['a saved rule of another trash entry', 'https://pod.example/trash/other/acl-snapshots/sub/acl-snapshot.ttl'],
      ['a saved rule without a path', `${saved}acl-snapshot.ttl`],
      ['a saved rule without a path, written as a document', `${saved}.acl-snapshot.ttl`],
      ['a path that starts with a slash', `${saved}/sub/acl-snapshot.ttl`],
      ['a document whose name ends in a slash', `${saved}sub/.acl-snapshot.ttl`],
      ['a path through ..', `${saved}../acl-snapshot.ttl`],
      ['a path through an encoded ..', `${saved}%2e%2E/x.acl-snapshot.ttl`],
      ['a path that is ..', `${saved}%2e%2e.acl-snapshot.ttl`],
      ['a path through .', `${saved}./sub/acl-snapshot.ttl`],
    ])('does not read %s as the rule of an item in the folder', (_case, uri) => {
      expect(getNestedAclSnapshotRelativePath(trashItemContainerUri, uri)).toBeNull();
    });

    it('accepts names that only contain dots', () => {
      expect(getNestedAclSnapshotRelativePath(trashItemContainerUri, `${saved}v1./...x.acl-snapshot.ttl`)).toBe('v1./...x');
    });

    it.each([
      [`${saved}sub/`, true],
      [`${saved}sub/deeper/`, true],
      [saved, false],
      [`${saved}sub`, false],
      [`${saved}/sub/`, false],
      [`${saved}%2e%2e/`, false],
      [`${saved}sub/../`, false],
      ['https://pod.example/trash/abc123/payload/sub/', false],
    ])('walks into %s only when it lies inside the saved rules: %s', (containerUri, inside) => {
      expect(isNestedAclSnapshotsSubcontainer(trashItemContainerUri, containerUri)).toBe(inside);
    });
  });
});
