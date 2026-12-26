/**
 * Home as an overview, in the styles whose product has a Recent
 * destination of its own (Google Drive): the folders that changed most
 * recently, the items most recently shared with the user, and the starred
 * items, each with a "See all" button that opens its destination. Home
 * lists no recent files there; that is the Recent view's job.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { RecentFoldersSection } from './RecentFoldersSection';
import { SharedWithYouSection } from './SharedWithYouSection';
import { StarredSection } from './StarredSection';

/**
 * Props for {@link HomeView}.
 *
 * @public
 */
export interface HomeViewProps {
  /** The signed-in user's storage root, or undefined while it is not known. */
  storageRootUri: string | undefined;
  /** The signed-in user's catalog, or undefined while it is not known. */
  catalogUri: string | undefined;
  /** Opens an own folder in My Files. */
  onOpenFolder: (uri: string) => void;
}

/**
 * Renders the three sections. Each reads its own data and shows its own
 * loading text, empty text and error, so one that fails leaves the others
 * working.
 *
 * @public
 */
export const HomeView: FunctionComponent<HomeViewProps> = ({ storageRootUri, catalogUri, onOpenFolder }) => (
  <onedrive-view data-view-id="home">
    <RecentFoldersSection storageRootUri={storageRootUri} catalogUri={catalogUri} onOpenFolder={onOpenFolder} />
    <SharedWithYouSection />
    <StarredSection onOpenFolder={onOpenFolder} />
  </onedrive-view>
);
