import { describe, it, expect } from 'vitest';
import { CREATE_PLACEMENT_BY_STYLE, createPlacementFor } from '../CreateMenu-file/createPlacement';

describe('createPlacementFor', () => {
  it('puts the create control of the OneDrive style on the title row', () => {
    expect(createPlacementFor('onedrive')).toBe('title-row');
  });

  it('keeps the create control of the Dropbox and Google Drive styles in the rail', () => {
    expect(createPlacementFor('dropbox')).toBe('rail');
    expect(createPlacementFor('gdrive')).toBe('rail');
  });

  it('lists only the styles that deviate from the rail', () => {
    expect(Object.keys(CREATE_PLACEMENT_BY_STYLE)).toEqual(['onedrive']);
  });
});
