import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(__dirname, '../GoogleDriveTheme.css'), 'utf8');

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** Foreground, background, required ratio: 4.5 for text, 3 for focus and other non-text. */
const PAIRS: ReadonlyArray<readonly [string, string, string, number]> = [
  ['light', '#1f1f1f', '#ffffff', 4.5], // text on the list surface
  ['light', '#444746', '#ffffff', 4.5], // secondary text, column headers, chip text
  ['light', '#444746', '#f0f4f9', 4.5],
  ['light', '#5f6368', '#f0f4f9', 4.5], // faint text on the hover wash
  ['light', '#1f1f1f', '#f8fafd', 4.5], // text on page and sidebar
  ['light', '#004a77', '#c2e7ff', 4.5], // selected row, active chip
  ['light', '#1f1f1f', '#c2e7ff', 4.5], // active sidebar pill
  ['light', '#0b57d0', '#f0f4f9', 3], // focus ring on the hover wash
  ['light', '#0b57d0', '#ffffff', 3],
  ['light', '#004a77', '#c2e7ff', 3], // selected row ring, sort arrow
  ['light', '#747775', '#ffffff', 3], // chip border
  ['light', '#0b57d0', '#ffffff', 4.5], // Home's "See all" on the panel
  ['light', '#0b57d0', '#f0f4f9', 4.5], // "See all" on hover
  ['light', '#1f1f1f', '#f0f4f9', 4.5], // folder card name
  ['light', '#1f1f1f', '#e9eef6', 4.5], // folder card name on hover
  ['light', '#444746', '#e9eef6', 4.5], // folder card date on hover
  ['light', '#0b57d0', '#f0f4f9', 3], // focus ring next to a folder card
  ['dark', '#e3e3e3', '#131314', 4.5],
  ['dark', '#c4c7c5', '#131314', 4.5],
  ['dark', '#c4c7c5', '#2a2c2e', 4.5],
  ['dark', '#a8abad', '#2a2c2e', 4.5],
  ['dark', '#a8abad', '#282a2c', 4.5],
  ['dark', '#e3e3e3', '#1b1b1b', 4.5],
  ['dark', '#e3e3e3', '#004a77', 4.5], // selected row, active pill
  ['dark', '#e3e3e3', '#37393b', 4.5], // New button
  ['dark', '#e3e3e3', '#414446', 4.5], // New button on hover
  ['dark', '#c2e7ff', '#004a77', 3], // selected row ring, sort arrow
  ['dark', '#a8c7fa', '#2a2c2e', 3], // focus ring on the hover wash
  ['dark', '#a8c7fa', '#37393b', 3], // focus ring on the New button
  ['dark', '#8e918f', '#131314', 3], // chip border
  ['dark', '#041e49', '#a8c7fa', 3], // check mark on the checked box
  ['dark', '#a8c7fa', '#131314', 4.5], // Home's "See all" on the panel
  ['dark', '#a8c7fa', '#2a2c2e', 4.5], // "See all" on hover
  ['dark', '#e3e3e3', '#282a2c', 4.5], // folder card name
  ['dark', '#c4c7c5', '#282a2c', 4.5], // folder card date
  ['dark', '#e3e3e3', '#333537', 4.5], // folder card name on hover
  ['dark', '#c4c7c5', '#333537', 4.5], // folder card date on hover
];

describe('Google Drive theme colours', () => {
  it.each(PAIRS)('%s: %s on %s reaches %s:1', (_variant, foreground, background, needed) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(needed);
  });

  it.each(PAIRS)('%s: %s and %s are declared in the theme', (_variant, foreground, background) => {
    expect(css).toContain(foreground);
    expect(css).toContain(background);
  });
});

describe('Google Drive theme contract', () => {
  it('keys the dark variant off data-appearance="dark"', () => {
    expect(css).toContain(':root[data-theme="gdrive"][data-appearance="dark"]');
  });

  it.each([
    ['page and sidebar', '--odl-bg-page:       #1b1b1b'],
    ['list surface', '--odl-bg-panel:      #131314'],
    ['text', '--odl-text:          #e3e3e3'],
    ['secondary', '--odl-text-muted:    #c4c7c5'],
    ['divider', '--odl-divider:       #444746'],
  ])('uses the measured dark %s', (_name, declaration) => {
    expect(css).toContain(declaration);
  });

  it('sizes the New button 56px high with 16px corners and the measured shadow', () => {
    expect(css).toMatch(/\.rail-create \{[^}]*height: 56px;[^}]*border-radius: 16px;/);
    expect(css).toContain('0 1px 2px var(--gd-shadow-key), 0 1px 3px 1px var(--gd-shadow-ambient)');
    expect(css).toContain('--gd-shadow-key:     rgba(0, 0, 0, 0.30)');
    expect(css).toContain('--gd-shadow-ambient: rgba(0, 0, 0, 0.15)');
  });

  it('draws filter chips 32px high with 8px corners', () => {
    expect(css).toMatch(/\.odl-filter-chip \{[^}]*height: 32px;[^}]*border-radius: 8px;/);
  });

  it('draws the sort cue as a 24px circle', () => {
    expect(css).toMatch(/\.odl-files-table__sort-arrow \{[^}]*width: 24px;[^}]*height: 24px;[^}]*border-radius: 50%;/);
  });
});
