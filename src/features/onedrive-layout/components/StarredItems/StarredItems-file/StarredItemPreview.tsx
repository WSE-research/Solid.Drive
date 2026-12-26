/**
 * The preview dialog of a starred list, and the icon of a starred item.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import { FilePreviewDialog } from '@/features/onedrive-layout/components/FilePreviewDialog';
import { pickFileIcon, pickFolderIcon } from '@/features/onedrive-layout/formatting';
import type { StarredItem } from './resolveStarredItems';
import type { StarredItemOpener } from './useStarredItemOpener';

/**
 * Shows the file an opener has open in the preview dialog, or nothing.
 *
 * @public
 */
export const StarredItemPreview: FunctionComponent<{ opener: StarredItemOpener }> = ({ opener }) => {
  const { solidFetch } = useStarred();
  const { preview, closePreview, downloadPreview } = opener;
  if (!preview || !solidFetch) return null;
  return (
    <FilePreviewDialog
      open
      onOpenChange={(open) => {
        if (!open) closePreview();
      }}
      binaryUri={preview.binaryUri}
      title={preview.title}
      mediaType={preview.mediaType}
      solidFetch={solidFetch}
      onDownload={() => void downloadPreview()}
    />
  );
};

/**
 * The icon of a starred item: the folder icon, or the file type's icon.
 *
 * @public
 */
export const StarredItemIcon: FunctionComponent<{ item: StarredItem; size: number }> = ({ item, size }) => {
  const { Icon } =
    item.kind === 'folder'
      ? pickFolderIcon()
      : pickFileIcon({ name: item.name, mediaType: item.row?.mediaType, conformsTo: item.row?.conformsTo });
  return <Icon width={size} height={size} aria-hidden focusable={false} />;
};
