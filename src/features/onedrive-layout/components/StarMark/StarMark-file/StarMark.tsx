/**
 * The filled star next to the name of a starred item, in every list of
 * the OneDrive-inspired layout.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from 'react';
import { useStarred } from '@/features/onedrive-layout/contexts/StarredContext';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { StarIconActive } from '@/features/onedrive-layout/icons';

/**
 * Props of {@link StarMark}.
 *
 * @public
 */
export interface StarMarkProps {
  /** The item's address, as it is starred: a file's container, a folder, or a plain file. */
  itemUri: string;
}

/**
 * Renders a filled star, labelled for screen readers ("Starred",
 * "Favorite"), when the item is starred, and nothing otherwise.
 *
 * @public
 */
export const StarMark: FunctionComponent<StarMarkProps> = ({ itemUri }) => {
  const { isStarred } = useStarred();
  const translate = useStyleLabel();
  if (!isStarred(itemUri)) return null;
  const label = translate('oneDriveLayout.starMark', 'Starred');
  return (
    <span className="odl-star-mark" role="img" aria-label={label} title={label}>
      <StarIconActive aria-hidden focusable={false} />
    </span>
  );
};
