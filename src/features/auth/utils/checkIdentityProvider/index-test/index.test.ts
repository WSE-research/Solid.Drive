import { describe, it, expect } from 'vitest';
import * as Module from '..';

describe('features/auth/utils/checkIdentityProvider/index exports', () => {
  it('exports checkIdentityProvider as a function', () => {
    expect(typeof Module.checkIdentityProvider).toBe('function');
  });

  it('exports the ProviderRefusedError class', () => {
    expect(new Module.ProviderRefusedError('timeout', 'late')).toBeInstanceOf(Error);
  });

  it('exports the discovery path and the time limit', () => {
    expect(Module.OPENID_CONFIGURATION_PATH).toBe('/.well-known/openid-configuration');
    expect(Module.PROVIDER_CHECK_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('exports exactly 4 items', () => {
    expect(Object.keys(Module)).toHaveLength(4);
  });
});
