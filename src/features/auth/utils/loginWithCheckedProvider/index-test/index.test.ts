import { describe, it, expect } from 'vitest';
import * as Module from '..';

describe('features/auth/utils/loginWithCheckedProvider/index exports', () => {
  it('exports loginWithCheckedProvider as a function', () => {
    expect(typeof Module.loginWithCheckedProvider).toBe('function');
  });

  it('exports exactly 1 item', () => {
    expect(Object.keys(Module)).toHaveLength(1);
  });
});
