import { describe, it, expect } from 'vitest';
import * as api from '../index';

describe('useThemePreference index', () => {
  it('re-exports the style and appearance hooks, guards, and the early apply', () => {
    expect(typeof api.useStylePreference).toBe('function');
    expect(typeof api.useAppearancePreference).toBe('function');
    expect(typeof api.isStyle).toBe('function');
    expect(typeof api.isAppearance).toBe('function');
    expect(typeof api.applyStoredTheme).toBe('function');
    expect(typeof api.resolveAppearance).toBe('function');
    expect(typeof api.migrateLegacyTheme).toBe('function');
  });
});
