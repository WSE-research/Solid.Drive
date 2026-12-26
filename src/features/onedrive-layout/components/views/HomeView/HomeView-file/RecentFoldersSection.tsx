/**
 * The Home overview's first section: the own folders that changed most
 * recently, as cards.
 *
 * @packageDocumentation
 */

import { useMemo } from 'react';
import type { FunctionComponent } from 'react';
import { useCatalog } from '@/features/file-explorer/hooks/useCatalog';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useViewParam } from '@/features/onedrive-layout/hooks/useViewParam';
import { StarMark } from '@/features/onedrive-layout/components/StarMark';
import { SHORT_DATE_FORMAT_OPTIONS } from '@/config';
import { formatRowDate, pickFolderIcon } from '@/features/onedrive-layout/formatting';
import { HomeSection, HomeSectionNote } from './HomeSection';
import { recentFolders, type RecentFolder } from './recentFolders';

const FolderCard: FunctionComponent<{ folder: RecentFolder; onOpen: (uri: string) => void }> = ({ folder, onOpen }) => {
  const translate = useStyleLabel();
  const { Icon } = pickFolderIcon();
  const date = formatRowDate(folder.modified, SHORT_DATE_FORMAT_OPTIONS, '');
  return (
    <li className="odl-home-cards__item">
      <button type="button" className="odl-home-card" data-uri={folder.uri} title={folder.name} onClick={() => onOpen(folder.uri)}>
        <span className="odl-home-card__icon" aria-hidden>
          <Icon width={24} height={24} />
        </span>
        <span className="odl-home-card__text">
          <span className="odl-home-card__name">{folder.name}</span>
          {date && (
            <span className="odl-home-card__meta">
              {translate('oneDriveLayout.homeView.folders.changed', { date, defaultValue: 'Changed {{date}}' })}
            </span>
          )}
        </span>
        <StarMark itemUri={folder.uri} />
      </button>
    </li>
  );
};

/**
 * Props for {@link RecentFoldersSection}.
 *
 * @public
 */
export interface RecentFoldersSectionProps {
  storageRootUri: string | undefined;
  catalogUri: string | undefined;
  /** Opens an own folder in My Files. */
  onOpenFolder: (uri: string) => void;
}

/**
 * Lists up to eight folders as cards, newest change first (see
 * `recentFolders`). A card opens its folder in My Files; "See all" opens
 * My Files.
 *
 * @public
 */
export const RecentFoldersSection: FunctionComponent<RecentFoldersSectionProps> = ({ storageRootUri, catalogUri, onOpenFolder }) => {
  const translate = useStyleLabel();
  const [, setView] = useViewParam();
  const { entries, folderEntries, loading, problem } = useCatalog(catalogUri);
  const folders = useMemo(
    () => recentFolders({ files: entries ?? [], folders: folderEntries ?? [], storageRootUri }),
    [entries, folderEntries, storageRootUri],
  );

  const title = translate('oneDriveLayout.homeView.folders.title', 'Recently changed folders');
  const waiting = !catalogUri || !storageRootUri || (loading && folders.length === 0);

  let body;
  if (problem === 'unreadable') {
    body = (
      <HomeSectionNote kind="problem">
        {translate('oneDriveLayout.homeView.folders.failed', 'Your folders could not be loaded.')}
      </HomeSectionNote>
    );
  } else if (waiting) {
    body = <HomeSectionNote kind="note">{translate('oneDriveLayout.homeView.folders.loading', 'Loading folders…')}</HomeSectionNote>;
  } else if (folders.length === 0) {
    body = (
      <HomeSectionNote kind="note">
        {translate('oneDriveLayout.homeView.folders.empty', 'Folders you create or change will show up here.')}
      </HomeSectionNote>
    );
  } else {
    body = (
      <ul className="odl-home-cards">
        {folders.map((folder) => (
          <FolderCard key={folder.uri} folder={folder} onOpen={onOpenFolder} />
        ))}
      </ul>
    );
  }

  return (
    <HomeSection id="folders" title={title} onSeeAll={() => setView('my-files')}>
      {body}
    </HomeSection>
  );
};
