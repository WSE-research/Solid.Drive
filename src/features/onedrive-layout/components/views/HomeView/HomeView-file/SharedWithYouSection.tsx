/**
 * The Home overview's second section: the items contacts shared with the
 * user most recently.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FunctionComponent } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import { useContacts } from '@/features/file-explorer/hooks/useContacts';
import { useSharedCatalog } from '@/features/file-explorer/hooks/useSharedCatalog';
import { downloadResource } from '@/features/file-explorer/services/downloadResource';
import { isFolderEntry } from '@/infrastructure/solid/catalog';
import { useContactProfile } from '@/shared/hooks/useContactProfile';
import { useNotifications } from '@/shared/contexts/NotificationContext';
import { SHORT_DATE_FORMAT_OPTIONS } from '@/config';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useSharedFolderParam, useViewParam } from '@/features/onedrive-layout/hooks/useViewParam';
import { FilePreviewDialog } from '@/features/onedrive-layout/components/FilePreviewDialog';
import { StarMark } from '@/features/onedrive-layout/components/StarMark';
import {
  containerUriFromCatalogUri,
  formatRowDate,
  isActivationKey,
  pickFileIcon,
  pickFolderIcon,
  safeDecodeUriTail,
} from '@/features/onedrive-layout/formatting';
import type { CatalogEntry } from '@/types';
import { topLevelEntries } from '@/features/onedrive-layout/components/views/SharedView/SharedView-file/sharedFolders';
import { HomeSection, HomeSectionNote } from './HomeSection';

/**
 * How many shared items the Home overview shows at most.
 *
 * @public
 */
export const RECENTLY_SHARED_LIMIT = 5;

/** What one contact shares with the user, once their catalogs have been read. */
interface ContactShares {
  entries: readonly CatalogEntry[];
  unreachable: boolean;
}

/** An item one contact shares with the user. */
interface SharedItem {
  entry: CatalogEntry;
  contactWebId: string;
  title: string;
  isFolder: boolean;
}

/** The file the preview dialog shows. */
interface SharedPreview {
  binaryUri: string;
  title: string;
  mediaType: string;
}

/**
 * Reads what one contact shares with the user, as the Shared view does
 * (`useSharedCatalog`), and reports it once read. While the contact's
 * profile is still loading, the catalogs read come from a guessed storage,
 * so they are not reported yet. Renders nothing.
 */
const ContactSharesSource: FunctionComponent<{
  contactWebId: string;
  viewerWebId: string;
  onShares: (contactWebId: string, shares: ContactShares) => void;
}> = ({ contactWebId, viewerWebId, onShares }) => {
  const { sharedEntries, loaded, unreachable, isProfileLoading } = useSharedCatalog(contactWebId, viewerWebId);
  const settled = loaded && !isProfileLoading;
  useEffect(() => {
    if (settled) onShares(contactWebId, { entries: sharedEntries, unreachable });
  }, [contactWebId, settled, sharedEntries, unreachable, onShares]);
  return null;
};

const timeOf = (modified: string | undefined): number => {
  const time = modified ? Date.parse(modified) : Number.NaN;
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

/**
 * The items the contacts share, newest first, at most
 * {@link RECENTLY_SHARED_LIMIT}. As at the top of the Shared view, a folder
 * a contact shares is listed, not what is inside it (`topLevelEntries`). A
 * contact's storage root is not among them: `useSharedCatalog` leaves it
 * out for every view, since it stands for the contact's whole Pod.
 */
const newestShared = (contacts: readonly string[], shares: ReadonlyMap<string, ContactShares>): SharedItem[] => {
  const all: SharedItem[] = [];
  for (const contactWebId of contacts) {
    for (const entry of topLevelEntries(shares.get(contactWebId)?.entries ?? [])) {
      all.push({ entry, contactWebId, title: entry.title || safeDecodeUriTail(entry.uri), isFolder: isFolderEntry(entry) });
    }
  }
  return all
    .sort((left, right) => {
      const leftTime = timeOf(left.entry.modified);
      const rightTime = timeOf(right.entry.modified);
      return leftTime !== rightTime ? rightTime - leftTime : left.title.localeCompare(right.title);
    })
    .slice(0, RECENTLY_SHARED_LIMIT);
};

const SharerName: FunctionComponent<{ webId: string }> = ({ webId }) => {
  const { displayName } = useContactProfile(webId);
  return <>{displayName}</>;
};

const SharedRow: FunctionComponent<{ item: SharedItem; onOpen: (item: SharedItem) => void }> = ({ item, onOpen }) => {
  const { entry } = item;
  const { Icon } = item.isFolder
    ? pickFolderIcon()
    : pickFileIcon({ name: item.title, mediaType: entry.mediaType, conformsTo: entry.conformsTo });
  const open = () => onOpen(item);
  return (
    <div
      role="row"
      tabIndex={0}
      data-uri={entry.uri}
      className={`odl-files-row odl-home-row odl-files-row--${item.isFolder ? 'folder' : 'file'}`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !isActivationKey(event.key)) return;
        event.preventDefault();
        open();
      }}
    >
      <span role="cell" className="odl-files-cell odl-files-cell--name">
        <span className="odl-files-row__icon" aria-hidden>
          <Icon width={24} height={24} />
        </span>
        <span className="odl-files-row__title">{item.title}</span>
        <StarMark itemUri={containerUriFromCatalogUri(entry.uri)} />
      </span>
      <span role="cell" className="odl-files-cell">
        <SharerName webId={item.contactWebId} />
      </span>
      <span role="cell" className="odl-files-cell">
        {formatRowDate(entry.modified, SHORT_DATE_FORMAT_OPTIONS, '')}
      </span>
    </div>
  );
};

/**
 * Lists up to five items contacts shared with the user, newest first, by
 * the date the Shared view shows as "Date shared" (the row's modified
 * date). A file row opens the file in the preview dialog, as the Shared
 * view does, and a folder row opens the Shared view; "See all" opens the
 * Shared view too. When a contact's Pod cannot be
 * reached, the section says so and still lists what the others share.
 *
 * @public
 */
export const SharedWithYouSection: FunctionComponent = () => {
  const translate = useStyleLabel();
  const { session, fetch: solidFetch } = useSolidAuth();
  const { showError } = useNotifications();
  const [, setView] = useViewParam();
  const [, setSharedFolder] = useSharedFolderParam();
  const contacts = useContacts();
  const viewerWebId = session.webId ?? '';
  const otherContacts = useMemo(() => contacts.filter((webId) => webId !== viewerWebId), [contacts, viewerWebId]);

  const [shares, setShares] = useState<ReadonlyMap<string, ContactShares>>(new Map());
  const [preview, setPreview] = useState<SharedPreview | null>(null);

  const handleShares = useCallback((contactWebId: string, next: ContactShares) => {
    setShares((current) => {
      const known = current.get(contactWebId);
      if (known && known.entries === next.entries && known.unreachable === next.unreachable) return current;
      return new Map(current).set(contactWebId, next);
    });
  }, []);

  // Only the current contacts count; one removed since keeps no rows here.
  const reported = otherContacts.filter((contact) => shares.has(contact));
  const items = newestShared(otherContacts, shares);
  const someUnreachable = reported.some((contact) => shares.get(contact)?.unreachable);
  const waiting = reported.length < otherContacts.length;

  // A file opens in the preview, as in the Shared view; a folder a contact
  // shares opens in the Shared view, as a starred one does.
  const open = useCallback((item: SharedItem) => {
    if (item.isFolder) {
      setView('shared');
      setSharedFolder(containerUriFromCatalogUri(item.entry.uri));
      return;
    }
    setPreview({
      binaryUri: item.entry.accessURL || item.entry.uri,
      title: item.title,
      mediaType: item.entry.mediaType ?? '',
    });
  }, [setView, setSharedFolder]);

  const download = useCallback(async () => {
    if (!preview) return;
    const result = await downloadResource(preview.binaryUri, preview.title, solidFetch);
    if (!result.ok) {
      showError(`${translate('oneDriveLayout.toast.downloadFail', 'Download failed')}: ${result.reason}`);
    }
  }, [preview, solidFetch, showError, translate]);

  let list = null;
  if (items.length > 0) {
    list = (
      <div className="odl-files-table odl-home-table" role="table">
        <div className="odl-files-table__head odl-home-table__head" role="row">
          <span role="columnheader">{translate('oneDriveLayout.sharedView.column.name', 'Name')}</span>
          <span role="columnheader">{translate('oneDriveLayout.sharedView.column.sharedBy', 'Shared by')}</span>
          <span role="columnheader">{translate('oneDriveLayout.sharedView.column.dateShared', 'Date Shared')}</span>
        </div>
        <div className="odl-files-table__body" role="rowgroup">
          {items.map((item) => (
            <SharedRow key={`${item.contactWebId}::${item.entry.uri}`} item={item} onOpen={open} />
          ))}
        </div>
      </div>
    );
  } else if (waiting) {
    list = <HomeSectionNote kind="note">{translate('oneDriveLayout.homeView.shared.loading', 'Loading shared items…')}</HomeSectionNote>;
  } else if (!someUnreachable) {
    list = (
      <HomeSectionNote kind="note">
        {translate('oneDriveLayout.homeView.shared.empty', 'Nothing has been shared with you yet.')}
      </HomeSectionNote>
    );
  }

  return (
    <HomeSection
      id="shared"
      title={translate('oneDriveLayout.homeView.shared.title', 'Recently shared with you')}
      onSeeAll={() => setView('shared')}
    >
      {viewerWebId &&
        otherContacts.map((contact) => (
          <ContactSharesSource key={contact} contactWebId={contact} viewerWebId={viewerWebId} onShares={handleShares} />
        ))}
      {someUnreachable && (
        <HomeSectionNote kind="problem">
          {translate(
            'oneDriveLayout.homeView.shared.failed',
            'Items of some contacts could not be loaded: their Pod could not be reached.',
          )}
        </HomeSectionNote>
      )}
      {list}
      {preview && solidFetch && (
        <FilePreviewDialog
          open
          onOpenChange={(next) => {
            if (!next) setPreview(null);
          }}
          binaryUri={preview.binaryUri}
          title={preview.title}
          mediaType={preview.mediaType}
          solidFetch={solidFetch}
          onDownload={() => void download()}
        />
      )}
    </HomeSection>
  );
};
