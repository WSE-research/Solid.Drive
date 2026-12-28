import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(__dirname, '../DropboxTheme.css'), 'utf8');
const lightCss = readFileSync(resolve(__dirname, '../OneDriveLayout.light.css'), 'utf8');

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
  ['light', '#050505', '#ffffff', 4.5], // text on the page
  ['light', '#050505', '#f3f4f5', 4.5], // text on the top bar and rail
  ['light', '#050505', '#ebecef', 4.5], // active navigation pill on the rail
  ['light', '#65696e', '#ffffff', 4.5], // secondary text, column headers
  ['light', '#65696e', '#f3f4f5', 4.5], // inactive navigation text
  ['light', '#65696e', '#ebecef', 4.5], // secondary text on the pill
  ['light', '#65696e', '#f6f6f8', 4.5], // secondary text on the hover wash
  ['light', '#6b7075', '#f3f4f5', 4.5], // faint text, placeholders
  ['light', '#f7f5f2', '#050505', 4.5], // New button
  ['light', '#050505', '#deebff', 4.5], // selected row
  ['light', '#3080ff', '#ffffff', 3], // focus ring on the page
  ['light', '#3080ff', '#f3f4f5', 3], // focus ring on the top bar and rail
  ['light', '#3080ff', '#deebff', 3], // focus ring on the selected row
  ['light', '#3080ff', '#f6f6f8', 3], // focus ring on the hover wash
  ['light', '#3080ff', '#050505', 3], // focus ring against the New button
  ['light', '#0061fe', '#ffffff', 3], // checked box on the page
  ['light', '#0061fe', '#deebff', 3], // checked box on the selected row
  ['light', '#ffffff', '#0061fe', 3], // mark on the checked box
  ['dark', '#ffffff', '#1e1e1f', 4.5],
  ['dark', '#ffffff', '#121212', 4.5],
  ['dark', '#ffffff', '#2a2a2a', 4.5], // active navigation pill on the rail
  ['dark', '#ffffff', '#343435', 4.5], // text on the hover wash
  ['dark', '#b0b4ba', '#1e1e1f', 4.5],
  ['dark', '#b0b4ba', '#121212', 4.5],
  ['dark', '#b0b4ba', '#343435', 4.5],
  ['dark', '#9a9fa6', '#1e1e1f', 4.5], // faint text, placeholders
  ['dark', '#9a9fa6', '#343435', 4.5],
  ['dark', '#1e1919', '#f7f5f2', 4.5], // New button
  ['dark', '#ffffff', '#003280', 4.5], // selected row
  ['dark', '#5f9dff', '#1e1e1f', 3], // focus ring on the page
  ['dark', '#5f9dff', '#121212', 3], // focus ring on the top bar and rail
  ['dark', '#5f9dff', '#003280', 3], // focus ring on the selected row
  ['dark', '#5f9dff', '#343435', 3], // focus ring on the hover wash
  ['dark', '#5f9dff', '#003280', 3], // checked box on the selected row
  ['dark', '#050505', '#5f9dff', 3], // mark on the checked box
];

/** Colours that exist only as a tint composed over a surface (rgba in the CSS). */
const COMPOSITED = new Set(['#ebecef', '#2a2a2a']);

describe('Dropbox theme colours', () => {
  it.each(PAIRS)('%s: %s on %s reaches %s:1', (_variant, foreground, background, needed) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(needed);
  });

  it.each(PAIRS)('%s: %s and %s are declared in the theme', (_variant, foreground, background) => {
    for (const colour of [foreground, background]) {
      if (!COMPOSITED.has(colour)) expect(css).toContain(colour);
    }
  });
});

describe('Dropbox theme contract', () => {
  it('keys the dark variant off data-appearance="dark"', () => {
    expect(css).toContain(':root[data-theme="dropbox"][data-appearance="dark"]');
  });

  it('uses a 3px focus outline with a 1px offset', () => {
    expect(css).toMatch(/:focus-visible \{\s*outline: 3px solid var\(--db-focus\);\s*outline-offset: 1px;/);
  });

  it('leaves no unscoped light-only rule for Dropbox in the shared light file', () => {
    expect(lightCss).not.toMatch(/:root\[data-theme="dropbox"\](?!\[data-appearance="light"\])/);
  });

  it('touches no other style', () => {
    expect(css).not.toContain('data-theme="gdrive"');
    expect(css).not.toContain('data-theme="onedrive"');
  });
});
