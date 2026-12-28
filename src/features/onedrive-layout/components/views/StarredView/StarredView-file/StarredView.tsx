/**
 * The starred list as a destination of its own: "Starred" in the Google
 * Drive style, "Favorites" in the OneDrive style. The Dropbox style lists
 * its starred items in the sidebar instead (see `QuickAccessGroup`).
 *
 * Lists the user's starred files and folders, their own and those
 * contacts share with them, newest star first, in the My Files table's
 * look. A folder opens in My Files, a file in the preview, under the same
 * rules as Home and Shared. Every row has a button that removes its star.
 *
 * @packageDocumentation
 */

import type { FunctionComponent, MouseEvent } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { useContactProfile } from '@/shared/hooks/useContactProfile';
import { Avatar } from '@/shared/components/Avatar';
import { getInitial } from '@/shared/utils/getInitial';
import { getProfileDisplayName } from '@/shared/utils/getProfileDisplayName';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import {
  StarredItemIcon,
  StarredItemPreview,
  StarredItemsSource,
  useStarredItemOpener,
  type StarredItem,
} from '@/features/onedrive-layout/components/StarredItems';
import { StarMark } from '@/features/onedrive-layout/components/StarMark';
import { UnstarIcon } from '@/features/onedrive-layout/icons';
import { formatModifiedDate, isActivationKey } from '@/features/onedrive-layout/formatting';

/** The signed-in user as the owner of an item: their avatar and "Me". */
const OwnLabel: FunctionComponent = () => {
  const translate = useStyleLabel();
  const { session } = useSolidAuth();
  const profile = useProfileFacts(session.webId);
  const name = getProfileDisplayName(profile, session.webId ?? '');
  return (
    <span className="odl-owner">
      <Avatar size="sm" src={profile?.img} alt="" initial={getInitial(name)} />
      <span className="odl-owner__label">{translate('oneDriveLayout.ownerMe', 'Me')}</span>
    </span>
  );
};

/** A contact as the owner of an item they share: their avatar and name. */
const ContactLabel: FunctionComponent<{ webId: string }> = ({ webId }) => {
  const { displayName, avatarUrl, initial } = useContactProfile(webId);
  return (
    <span className="odl-owner">
      <Avatar size="sm" src={avatarUrl} alt="" initial={initial} />
      <span className="odl-owner__label">{displayName}</span>
    </span>
  );
};

const StarredRow: FunctionComponent<{ item: StarredItem; onOpen: (item: StarredItem) => void }> = ({ item, onOpen }) => {
  const translate = useStyleLabel();
  const { setStarred } = useStarred();
  const unstarLabel = translate('oneDriveLayout.action.unstar', 'Remove from starred');
  const handleOpen = () => onOpen(item);
  const handleUnstar = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    void setStarred(item.uri, false, item.name);
  };
  return (
    <div
      role="row"
      tabIndex={0}
      data-uri={item.uri}
      className={`odl-files-row odl-starred-row odl-files-row--${item.kind}`}
      onClick={handleOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !isActivationKey(event.key)) return;
        event.preventDefault();
        handleOpen();
      }}
    >
      <span role="cell" className="odl-files-cell odl-files-cell--name">
        <span className="odl-files-row__icon" aria-hidden>
          <StarredItemIcon item={item} size={24} />
        </span>
        <span className="odl-files-row__title">{item.name}</span>
        <StarMark itemUri={item.uri} />
      </span>
      <span role="cell" className="odl-files-cell">
        {item.sharedBy ? <ContactLabel webId={item.sharedBy} /> : <OwnLabel />}
      </span>
      <span role="cell" className="odl-files-cell">{formatModifiedDate(item.modified)}</span>
      <span role="cell" className="odl-files-cell odl-starred-row__actions">
        <button
          type="button"
          className="odl-starred-row__unstar"
          aria-label={`${unstarLabel}: ${item.name}`}
          title={unstarLabel}
          onClick={handleUnstar}
        >
          <UnstarIcon aria-hidden focusable={false} />
        </button>
      </span>
    </div>
  );
};

/**
 * Props of {@link StarredView}.
 *
 * @public
 */
export interface StarredViewProps {
  /** Opens an own folder in My Files. */
  onOpenFolder: (uri: string) => void;
}

/**
 * Renders the starred list.
 *
 * @public
 */
export const StarredView: FunctionComponent<StarredViewProps> = ({ onOpenFolder }) => {
  const translate = useStyleLabel();
  const { readFailed } = useStarred();
  const opener = useStarredItemOpener(onOpenFolder);

  return (
    <onedrive-view data-view-id="starred">
      <StarredItemsSource>
        {({ items, loading }) => {
          if (loading && items.length === 0) {
            return (
              <>
                <div className="spinner" />
                <span>{translate('oneDriveLayout.starredView.loading', 'Loading starred items…')}</span>
              </>
            );
          }
          return (
            <>
              {readFailed && (
                <p className="odl-starred-problem" role="status">
                  {translate(
                    'oneDriveLayout.starredView.readFailed',
                    'The starred items could not be loaded. The list shows what was loaded before.',
                  )}
                </p>
              )}
              {items.length === 0 ? (
                <p className="odl-starred-empty">
                  {translate(
                    'oneDriveLayout.starredView.empty',
                    'Nothing is starred yet. Star files and folders to find them here quickly.',
                  )}
                </p>
              ) : (
                <div className="odl-files-table odl-starred-table" role="table">
                  <div className="odl-files-table__head odl-starred-head" role="row">
                    <span role="columnheader">{translate('oneDriveLayout.column.name', 'Name')}</span>
                    <span role="columnheader">{translate('oneDriveLayout.column.owner', 'Owner')}</span>
                    <span role="columnheader">{translate('oneDriveLayout.column.modified', 'Modified')}</span>
                    <span role="columnheader" aria-label={translate('oneDriveLayout.action.unstar', 'Remove from starred')} />
                  </div>
                  <div className="odl-files-table__body" role="rowgroup">
                    {items.map((item) => (
                      <StarredRow key={item.uri} item={item} onOpen={opener.open} />
                    ))}
                  </div>
                </div>
              )}
            </>
          );
        }}
      </StarredItemsSource>
      <StarredItemPreview opener={opener} />
    </onedrive-view>
  );
};
