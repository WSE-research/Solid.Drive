/**
 * Selection-mode toolbar for the Shared view. Reuses the same
 * `page-header` + `selection-actions` + `page-header-right` shell as
 * the My Files selection toolbar so the visual treatment and the
 * grid slot stay consistent across views.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { OpenIcon, DownloadIcon, CloseIcon, StarIcon, UnstarIcon } from '@/features/onedrive-layout/icons';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';

/**
 * Props for {@link SharedSelectionToolbar}. The actions are passed in
 * so the parent stays in charge of what Open and Download mean for the
 * currently selected entry.
 *
 * @public
 */
export interface SharedSelectionToolbarProps {
  count: number;
  onOpen: () => void;
  onDownload: () => void;
  onClear: () => void;
  /** The address the selected item is starred under (its container), and its name. Without it, no star action. */
  starUri?: string;
  starName?: string;
  /** False for a folder, which cannot be downloaded: no Download action then. Defaults to true. */
  canDownload?: boolean;
}

/**
 * Renders the Open, Download and Star (or Unstar) buttons next to a
 * clearable selection count, wrapped in the standard selection-mode
 * page-header shell. Download is left out for a folder (`canDownload`).
 *
 * @public
 */
export const SharedSelectionToolbar: FunctionComponent<SharedSelectionToolbarProps> = ({
  count,
  onOpen,
  onDownload,
  onClear,
  starUri,
  starName = '',
  canDownload = true,
}) => {
  const [translate] = useTranslation();
  const styleLabel = useStyleLabel();
  const { canStar, isStarred, setStarred } = useStarred();
  const starrable = !!starUri && canStar(starUri);
  const starred = !!starUri && isStarred(starUri);
  const starLabel = starred
    ? styleLabel('oneDriveLayout.action.unstar', 'Remove from starred')
    : styleLabel('oneDriveLayout.action.star', 'Add to starred');
  const StarGlyph = starred ? UnstarIcon : StarIcon;
  const openLabel = translate('oneDriveLayout.action.open', 'Open');
  const downloadLabel = translate('oneDriveLayout.action.download', 'Download');
  const clearLabel = translate(
    'oneDriveLayout.action.clearSelection',
    'Clear selection',
  );
  const countLabel = translate(
    'oneDriveLayout.action.selectionCount',
    '{{count}} selected',
    { count },
  );

  return (
    <page-header data-selection-active="true">
      <selection-actions>
        <button
          type="button"
          className="odl-toolbar-button"
          aria-label={openLabel}
          onClick={onOpen}
        >
          <OpenIcon aria-hidden focusable={false} />
          <span>{openLabel}</span>
        </button>
        {canDownload && (
          <button
            type="button"
            className="odl-toolbar-button"
            aria-label={downloadLabel}
            onClick={onDownload}
          >
            <DownloadIcon aria-hidden focusable={false} />
            <span>{downloadLabel}</span>
          </button>
        )}
        {starrable && (
          <button
            type="button"
            className="odl-toolbar-button"
            aria-label={starLabel}
            onClick={() => void setStarred(starUri, !starred, starName)}
          >
            <StarGlyph aria-hidden focusable={false} />
            <span>{starLabel}</span>
          </button>
        )}
      </selection-actions>

      <page-header-right>
        <button
          type="button"
          className="odl-selection-badge"
          aria-label={clearLabel}
          onClick={onClear}
        >
          <CloseIcon aria-hidden focusable={false} />
          <span>{countLabel}</span>
        </button>
      </page-header-right>
    </page-header>
  );
};
