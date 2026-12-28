import { describe, it, expect } from 'vitest';
import { STYLES } from '@/features/onedrive-layout/hooks/useThemePreference';
import { MY_FILES_COLUMNS, columnsForStyle } from '../MyFilesView-file/myFilesColumns';

const ids = (style: (typeof STYLES)[number]) => columnsForStyle(style).map((column) => column.id);

describe('columnsForStyle', () => {
  it('gives Google Drive Name, Owner, Date modified and File size without Sharing', () => {
    expect(ids('gdrive')).toEqual(['name', 'owner', 'modified', 'size']);
  });

  it.each(['onedrive', 'dropbox'] as const)('keeps Name, Modified, File size and Sharing for %s', (style) => {
    expect(ids(style)).toEqual(['name', 'modified', 'size', 'sharing']);
    expect(columnsForStyle(style)).toBe(MY_FILES_COLUMNS);
  });

  it('knows a column set for every style', () => {
    for (const style of STYLES) expect(columnsForStyle(style).length).toBe(4);
  });

  it('does not offer sorting by Owner or Sharing', () => {
    const sortable = columnsForStyle('gdrive').filter((column) => column.sortable).map((column) => column.id);
    expect(sortable).toEqual(['name', 'modified', 'size']);
  });
});
