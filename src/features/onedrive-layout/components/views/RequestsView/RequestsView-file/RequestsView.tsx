/**
 * Requests view for the OneDrive inspired layout.
 *
 * OneDrive itself has no direct access-requests surface, so this view
 * borrows the rest of the layout's vocabulary: an elevated panel, the
 * shared design tokens, and the same card, action, and empty-state
 * patterns used by SharedView and the file table.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { useDriveInitialization } from '@/features/file-explorer/hooks/useDriveInitialization';
import { resolveCatalogUri } from '@/infrastructure/solid/catalog';
import { RequestsList } from './RequestsList';

/**
 * Renders the access-requests view inside the OneDrive view shell.
 *
 * @public
 */
export const RequestsView: FunctionComponent = () => {
  const translate = useStyleLabel();
  const { session } = useSolidAuth();
  const { storageRootUri } = useDriveInitialization();
  const profile = useProfileFacts(session.webId);
  const catalogUri = resolveCatalogUri(profile, storageRootUri);

  if (!storageRootUri || !catalogUri) {
    return (
      <onedrive-view data-view-id="requests">
        <p className="odl-view-placeholder">
          {translate('oneDriveLayout.requestsView.connecting', 'Connecting…')}
        </p>
      </onedrive-view>
    );
  }

  return (
    <onedrive-view data-view-id="requests">
      <RequestsList />
    </onedrive-view>
  );
};
