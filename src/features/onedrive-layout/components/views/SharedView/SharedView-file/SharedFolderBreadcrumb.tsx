/**
 * Path shown above a folder a contact shares while the Shared view shows
 * it: the With-you list, then each folder down to the open one.
 *
 * @packageDocumentation
 */

import { Fragment, type FunctionComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { safeDecodeUriTail } from '@/features/onedrive-layout/formatting';
import { isSameAddress, type SharedFolderCrumb } from './sharedFolders';

/**
 * Props for {@link SharedFolderBreadcrumb}.
 *
 * @public
 */
export interface SharedFolderBreadcrumbProps {
  /** The open folder. */
  folderUri: string;
  /** The folders leading to it, as the contact's catalog lists them; empty while not known. */
  trail: readonly SharedFolderCrumb[];
  /** Opens a folder of the path, or the With-you list for null. */
  onNavigate: (folderUri: string | null) => void;
}

/**
 * Renders the path as buttons, the open folder last and inactive. While
 * the folders leading to it are not known, the open folder is shown under
 * the last part of its address.
 *
 * @public
 */
export const SharedFolderBreadcrumb: FunctionComponent<SharedFolderBreadcrumbProps> = ({
  folderUri,
  trail,
  onNavigate,
}) => {
  const [translate] = useTranslation();
  const styleLabel = useStyleLabel();
  const endsAtFolder = trail.length > 0 && isSameAddress(trail[trail.length - 1].uri, folderUri);
  const crumbs: { uri: string | null; title: string }[] = [
    { uri: null, title: styleLabel('oneDriveLayout.sharedView.tab.withYou', 'With you') },
    ...(endsAtFolder ? trail : [{ uri: folderUri, title: safeDecodeUriTail(folderUri) }]),
  ];
  const lastIndex = crumbs.length - 1;

  return (
    <nav className="odl-breadcrumb odl-shared-breadcrumb" aria-label={translate('oneDriveLayout.breadcrumb', 'Breadcrumb')}>
      {crumbs.map((crumb, index) => {
        const isActive = index === lastIndex;
        return (
          <Fragment key={crumb.uri ?? ''}>
            {index > 0 && <span className="odl-breadcrumb__sep">›</span>}
            <button
              type="button"
              className={isActive ? 'odl-breadcrumb__item odl-breadcrumb__item--active' : 'odl-breadcrumb__item'}
              onClick={() => onNavigate(crumb.uri)}
              disabled={isActive}
              aria-current={isActive ? 'location' : undefined}
            >
              {crumb.title}
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
};
