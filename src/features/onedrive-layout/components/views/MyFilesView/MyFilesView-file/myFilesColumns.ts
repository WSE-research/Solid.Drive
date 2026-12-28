import type { Style } from '@/features/onedrive-layout/hooks/useThemePreference';

/**
 * Column descriptor for the My Files table. Co-located with the table
 * head so adding a column is a single-file change.
 *
 * @packageDocumentation
 */

export interface MyFilesColumn {
  readonly id: 'name' | 'owner' | 'modified' | 'size' | 'sharing';
  readonly i18nKey: string;
  readonly fallbackLabel: string;
  /** Whether the header offers a sort button. Sharing resolves asynchronously per row, so it cannot be sorted. */
  readonly sortable: boolean;
}

export const MY_FILES_COLUMNS: readonly MyFilesColumn[] = [
  { id: 'name',     i18nKey: 'oneDriveLayout.column.name',     fallbackLabel: 'Name', sortable: true },
  { id: 'modified', i18nKey: 'oneDriveLayout.column.modified', fallbackLabel: 'Modified', sortable: true },
  { id: 'size',     i18nKey: 'oneDriveLayout.column.size',     fallbackLabel: 'File size', sortable: true },
  { id: 'sharing',  i18nKey: 'oneDriveLayout.column.sharing',  fallbackLabel: 'Sharing', sortable: false },
];

const OWNER_COLUMN: MyFilesColumn = {
  id: 'owner',
  i18nKey: 'oneDriveLayout.column.owner',
  fallbackLabel: 'Owner',
  // Every item in My Files is the user's own, so there is nothing to sort by.
  sortable: false,
};

const byId = (id: MyFilesColumn['id']): MyFilesColumn =>
  MY_FILES_COLUMNS.find((column) => column.id === id) as MyFilesColumn;

const GDRIVE_COLUMNS: readonly MyFilesColumn[] = [
  byId('name'),
  OWNER_COLUMN,
  byId('modified'),
  byId('size'),
];

/**
 * The columns the My Files table shows in a style. Google Drive lists
 * Name, Owner, Date modified and File size and has no Sharing column; the
 * other styles keep Name, Modified, File size and Sharing.
 *
 * @public
 */
export const columnsForStyle = (style: Style): readonly MyFilesColumn[] =>
  style === 'gdrive' ? GDRIVE_COLUMNS : MY_FILES_COLUMNS;
