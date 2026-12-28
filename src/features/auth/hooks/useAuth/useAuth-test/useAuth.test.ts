import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: vi.fn(),
}));

import { useSolidAuth } from '@ldo/solid-react';
import { useAuth } from '../useAuth-file/useAuth';

const mockLogin = vi.fn();
const mockLogout = vi.fn();

// login reads the provider's discovery document before it calls the session's
// login. This stands in for the provider.
const fetchMock = vi.fn<typeof fetch>();
const providerAnnounces = (configuration: Record<string, unknown>): void => {
  fetchMock.mockImplementation(async () =>
    new Response(JSON.stringify(configuration), { status: 200, headers: { 'content-type': 'application/json' } }),
  );
};
const SOLIDCOMMUNITY_CONFIGURATION = {
  issuer: 'https://solidcommunity.net/',
  authorization_endpoint: 'https://solidcommunity.net/.oidc/auth',
  token_endpoint: 'https://solidcommunity.net/.oidc/token',
  jwks_uri: 'https://solidcommunity.net/.oidc/jwks',
  registration_endpoint: 'https://solidcommunity.net/.oidc/reg',
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAuth — logged out', () => {
  beforeEach(() => {
    (useSolidAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      session: { isActive: false, webId: undefined },
      login: mockLogin,
      logout: mockLogout,
    });
  });

  it('returns isLoggedIn as false', () => {
    const { result } = renderHook(() => useAuth());
    expect(result.current.isLoggedIn).toBe(false);
  });

  it('returns webId as undefined', () => {
    const { result } = renderHook(() => useAuth());
    expect(result.current.webId).toBeUndefined();
  });

  it('exposes login as a callable function from useSolidAuth', () => {
    const { result } = renderHook(() => useAuth());
    expect(typeof result.current.login).toBe('function');
  });

  it('exposes logout as a callable function from useSolidAuth', () => {
    const { result } = renderHook(() => useAuth());
    expect(typeof result.current.logout).toBe('function');
  });

  it('exposes the raw session object reflecting logged-out state', () => {
    const { result } = renderHook(() => useAuth());
    expect(result.current.session).toEqual({ isActive: false, webId: undefined });
  });

  it('calls login with the issuer URL once the provider has passed the check', async () => {
    providerAnnounces(SOLIDCOMMUNITY_CONFIGURATION);
    const { result } = renderHook(() => useAuth());
    await result.current.login('https://solidcommunity.net');
    expect(mockLogin).toHaveBeenCalledWith('https://solidcommunity.net', window.location.href);
  });

  it('rejects without calling login when the provider announces an address that is not a secure web address', async () => {
    providerAnnounces({ ...SOLIDCOMMUNITY_CONFIGURATION, authorization_endpoint: 'javascript:void(0)//' });
    const { result } = renderHook(() => useAuth());
    await expect(result.current.login('https://solidcommunity.net')).rejects.toMatchObject({
      name: 'ProviderRefusedError',
      reason: 'unsafeEndpoint',
    });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('calls logout on the underlying session and completes once', async () => {
    const { result } = renderHook(() => useAuth());
    await result.current.logout();
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });
});

describe('useAuth — logged in', () => {
  beforeEach(() => {
    (useSolidAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      session: { isActive: true, webId: 'https://user.solidcommunity.net/profile/card#me' },
      login: mockLogin,
      logout: mockLogout,
    });
  });

  it('returns isLoggedIn as true', () => {
    const { result } = renderHook(() => useAuth());
    expect(result.current.isLoggedIn).toBe(true);
  });

  it('returns the correct webId', () => {
    const { result } = renderHook(() => useAuth());
    expect(result.current.webId).toBe('https://user.solidcommunity.net/profile/card#me');
  });

  it('exposes the raw session object with webId', () => {
    const { result } = renderHook(() => useAuth());
    expect(result.current.session).toEqual({
      isActive: true,
      webId: 'https://user.solidcommunity.net/profile/card#me',
    });
  });
});
