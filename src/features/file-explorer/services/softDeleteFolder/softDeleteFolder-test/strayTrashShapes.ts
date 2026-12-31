/**
 * The shapes a `trash/` folder at the top of a Pod can have when it holds
 * the user's own data instead of the Recycle bin, for the tests of both
 * moves to the Recycle bin.
 */
import { appendFolderToCatalog } from '@/infrastructure/solid/catalog';
import type { FakePod } from './fakePod';

const DOCUMENT = 'http://schema.org/DigitalDocument';
const OLDER_ENTRY = '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b/';

/** A shape of the user's own `trash/`: its label, and how to put it on a Pod. */
export interface StrayTrashShape {
  label: string;
  seed: (pod: FakePod, root: string, ownerWebId: string) => Promise<void>;
}

export const STRAY_TRASH_SHAPES: readonly StrayTrashShape[] = [
  {
    label: 'a user-owned file named trash',
    seed: async (pod, root) => {
      pod.write(`${root}trash/trash`, "the user's own file named trash");
      pod.write(`${root}trash/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
    },
  },
  {
    label: 'a user-owned folder',
    seed: async (pod, root) => {
      pod.write(`${root}trash/holidays/beach.jpg/beach.jpg`, "a photo in the user's own folder");
      pod.write(`${root}trash/holidays/beach.jpg/index.ttl`, `<> a <${DOCUMENT}> .`, 'text/turtle');
    },
  },
  {
    // Labels longer than 40 characters are cut off in the test title.
    // This is the folder an older Solid.Drive already moved an item into.
    label: 'a user-owned folder and an older entry',
    seed: async (pod, root, ownerWebId) => {
      pod.write(`${root}trash/holidays/beach.jpg/beach.jpg`, "a photo in the user's own folder");
      pod.write(`${root}trash/${OLDER_ENTRY}tombstone.ttl`, '', 'text/turtle');
      await appendFolderToCatalog({
        catalogUri: `${root}trash/catalog.ttl`, folderUri: `${root}trash/${OLDER_ENTRY}`, parentUri: '', title: 'older item',
        modified: '2026-01-01T00:00:00.000Z', publisherWebId: ownerWebId, fetch: pod.fetch,
      });
    },
  },
];
