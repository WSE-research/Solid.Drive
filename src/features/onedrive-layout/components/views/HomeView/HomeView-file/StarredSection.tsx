/**
 * The Home overview's third section: the starred items, newest star first.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useContactProfile } from '@/shared/hooks/useContactProfile';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useViewParam } from '@/features/onedrive-layout/hooks/useViewParam';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import {
  StarredItemIcon,
  StarredItemPreview,
  StarredItemsSource,
  useStarredItemOpener,
  type StarredItem,
} from '@/features/onedrive-layout/components/StarredItems';
import { StarMark } from '@/features/onedrive-layout/components/StarMark';
import { formatModifiedDate, isActivationKey } from '@/features/onedrive-layout/formatting';
import { HomeSection, HomeSectionNote } from './HomeSection';

/**
 * How many starred items the Home overview shows at most.
 *
 * @public
 */
export const HOME_STARRED_LIMIT = 5;

const ContactName: FunctionComponent<{ webId: string }> = ({ webId }) => {
  const { displayName } = useContactProfile(webId);
  return <>{displayName}</>;
};

const StarredHomeRow: FunctionComponent<{ item: StarredItem; onOpen: (item: StarredItem) => void }> = ({ item, onOpen }) => {
  const translate = useStyleLabel();
  const open = () => onOpen(item);
  return (
    <div
      role="row"
      tabIndex={0}
      data-uri={item.uri}
      className={`odl-files-row odl-home-row odl-files-row--${item.kind}`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !isActivationKey(event.key)) return;
        event.preventDefault();
        open();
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
        {item.sharedBy ? <ContactName webId={item.sharedBy} /> : translate('oneDriveLayout.ownerMe', 'Me')}
      </span>
      <span role="cell" className="odl-files-cell">
        {formatModifiedDate(item.modified)}
      </span>
    </div>
  );
};

/**
 * Props for {@link StarredSection}.
 *
 * @public
 */
export interface StarredSectionProps {
  /** Opens an own folder in My Files. */
  onOpenFolder: (uri: string) => void;
}

/**
 * Lists up to five starred items, newest star first, from the user's
 * stars (`StarredItemsSource`). A row opens the item as the Starred view
 * does (`useStarredItemOpener`); "See all" opens the Starred view. When the
 * stars cannot be read, the section says so and keeps what was read
 * before.
 *
 * @public
 */
export const StarredSection: FunctionComponent<StarredSectionProps> = ({ onOpenFolder }) => {
  const translate = useStyleLabel();
  const [, setView] = useViewParam();
  const { readFailed } = useStarred();
  const opener = useStarredItemOpener(onOpenFolder);

  return (
    <HomeSection id="starred" title={translate('oneDriveLayout.starred', 'Starred')} onSeeAll={() => setView('starred')}>
      {readFailed && (
        <HomeSectionNote kind="problem">
          {translate(
            'oneDriveLayout.starredView.readFailed',
            'The starred items could not be loaded. The list shows what was loaded before.',
          )}
        </HomeSectionNote>
      )}
      <StarredItemsSource>
        {({ items, loading }) => {
          if (loading && items.length === 0) {
            return (
              <HomeSectionNote kind="note">
                {translate('oneDriveLayout.starredView.loading', 'Loading starred items…')}
              </HomeSectionNote>
            );
          }
          if (items.length === 0) {
            return readFailed ? null : (
              <HomeSectionNote kind="note">
                {translate('oneDriveLayout.starredView.empty', 'Nothing is starred yet. Star files and folders to find them here quickly.')}
              </HomeSectionNote>
            );
          }
          return (
            <div className="odl-files-table odl-home-table" role="table">
              <div className="odl-files-table__head odl-home-table__head" role="row">
                <span role="columnheader">{translate('oneDriveLayout.column.name', 'Name')}</span>
                <span role="columnheader">{translate('oneDriveLayout.column.owner', 'Owner')}</span>
                <span role="columnheader">{translate('oneDriveLayout.column.modified', 'Modified')}</span>
              </div>
              <div className="odl-files-table__body" role="rowgroup">
                {items.slice(0, HOME_STARRED_LIMIT).map((item) => (
                  <StarredHomeRow key={item.uri} item={item} onOpen={opener.open} />
                ))}
              </div>
            </div>
          );
        }}
      </StarredItemsSource>
      <StarredItemPreview opener={opener} />
    </HomeSection>
  );
};
