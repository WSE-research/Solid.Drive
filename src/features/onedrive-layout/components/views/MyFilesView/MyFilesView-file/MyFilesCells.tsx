/**
 * The cells after the Name cell of a My Files row, in the column order of
 * the current style (see {@link columnsForStyle}). Every table row renders
 * these instead of listing the cells itself, so a row always matches its
 * header.
 *
 * @packageDocumentation
 */

import type { FunctionComponent, ReactNode } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { Avatar } from '@/shared/components/Avatar';
import { getInitial } from '@/shared/utils/getInitial';
import { getProfileDisplayName } from '@/shared/utils/getProfileDisplayName';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';
import { useStylePreference } from '@/features/onedrive-layout/hooks/useThemePreference';
import { columnsForStyle, type MyFilesColumn } from './myFilesColumns';

/**
 * The owner of an item in My Files: always the signed-in user, shown as
 * "me" next to their avatar (their picture, or their initial).
 *
 * @internal
 */
const OwnerCell: FunctionComponent = () => {
  const translate = useStyleLabel();
  const { session } = useSolidAuth();
  const webId = session.webId ?? '';
  const profile = useProfileFacts(session.webId);
  const name = getProfileDisplayName(profile, webId);
  return (
    <span className="odl-owner">
      <Avatar size="sm" src={profile?.img} alt="" initial={getInitial(name)} />
      <span className="odl-owner__label">{translate('oneDriveLayout.ownerMe', 'Me')}</span>
    </span>
  );
};

/** The content of each column after Name; a column missing here renders as empty. */
export type MyFilesCellContent = Partial<Record<Exclude<MyFilesColumn['id'], 'name' | 'owner'>, ReactNode>>;

/**
 * Renders one `role="cell"` per column after Name.
 *
 * @public
 */
export const MyFilesCells: FunctionComponent<{ cells: MyFilesCellContent }> = ({ cells }) => {
  const [style] = useStylePreference();
  return (
    <>
      {columnsForStyle(style)
        .filter((column) => column.id !== 'name')
        .map((column) => (
          <span key={column.id} role="cell" className="odl-files-cell">
            {column.id === 'owner' ? <OwnerCell /> : cells[column.id as keyof MyFilesCellContent]}
          </span>
        ))}
    </>
  );
};
