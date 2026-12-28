/**
 * Opens an item of a starred list the way its neighbouring views do.
 *
 * @packageDocumentation
 */

import { useCallback, useState } from 'react';
import { resolveCatalogRowTarget, rowBinaryUri } from '@/infrastructure/solid/catalogRowTarget';
import { downloadResource } from '@/features/file-explorer/services/downloadResource';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useSharedFolderParam, useViewParam } from '@/features/onedrive-layout/hooks/useViewParam';
import type { StarredItem } from './resolveStarredItems';

/**
 * A file shown in the preview dialog.
 *
 * @public
 */
export interface StarredPreview {
  binaryUri: string;
  title: string;
  mediaType: string;
}

/**
 * What {@link useStarredItemOpener} gives a starred list.
 *
 * @public
 */
export interface StarredItemOpener {
  /** Opens a folder, or shows a file in the preview dialog. */
  open: (item: StarredItem) => void;
  /** The file the preview dialog shows, or null. */
  preview: StarredPreview | null;
  closePreview: () => void;
  downloadPreview: () => Promise<void>;
}

/**
 * Opens starred items.
 *
 * @remarks
 * - An own folder opens in My Files (`onOpenFolder`).
 * - An own file Solid.Drive catalogued opens in the preview only when its
 *   row stands for a file of the owner's storage, and only through the
 *   binary the row names, the same rules Home and My Files follow
 *   (`catalogRowTarget`). For any other row a message says why.
 * - An own file outside Solid.Drive's layout opens through its address.
 * - An item a contact shares opens like a row of the Shared view: a file
 *   in the preview, through the address the contact's catalog names; a
 *   folder in the Shared view, which then lists what is in it.
 *
 * @param onOpenFolder - Opens an own folder in My Files.
 *
 * @public
 */
export function useStarredItemOpener(onOpenFolder: (uri: string) => void): StarredItemOpener {
  const translate = useStyleLabel();
  const { storageRootUri, catalogUri, webId, solidFetch, reportError: showError } = useStarred();
  const [, setView] = useViewParam();
  const [, setSharedFolder] = useSharedFolderParam();
  const [preview, setPreview] = useState<StarredPreview | null>(null);

  const open = useCallback(
    (item: StarredItem) => {
      if (item.kind === 'folder') {
        if (item.sharedBy) {
          setView('shared');
          setSharedFolder(item.uri);
        } else onOpenFolder(item.uri);
        return;
      }
      if (item.sharedBy) {
        const binaryUri = item.row?.accessURL || item.row?.uri || item.uri;
        setPreview({ binaryUri, title: item.name, mediaType: item.row?.mediaType ?? '' });
        return;
      }
      const row = item.row;
      if (!row) {
        setPreview({ binaryUri: item.uri, title: item.name, mediaType: '' });
        return;
      }
      const result = resolveCatalogRowTarget(row.uri, { storageRootUri, webId, catalogUri });
      const binaryUri = result.ok ? rowBinaryUri(result.target, row.accessURL) : undefined;
      if (!binaryUri) {
        // A file row of the owner that names no binary at all is no foreign row.
        const namesNoBinary = result.ok && result.target.kind === 'file' && !row.accessURL;
        const problem = result.ok ? (namesNoBinary ? 'binaryUnknown' : 'notInLayout') : result.problem;
        showError(translate('catalogRowTarget.openRefused', { reason: translate(`catalogRowTarget.${problem}`) }));
        return;
      }
      setPreview({ binaryUri, title: item.name, mediaType: row.mediaType });
    },
    [onOpenFolder, setView, setSharedFolder, storageRootUri, webId, catalogUri, showError, translate],
  );

  const closePreview = useCallback(() => setPreview(null), []);

  const downloadPreview = useCallback(async () => {
    if (!preview || !solidFetch) return;
    const result = await downloadResource(preview.binaryUri, preview.title, solidFetch);
    if (!result.ok) {
      showError(`${translate('oneDriveLayout.toast.downloadFail', 'Download failed')}: ${result.reason}`);
    }
  }, [preview, solidFetch, showError, translate]);

  return { open, preview, closePreview, downloadPreview };
}
