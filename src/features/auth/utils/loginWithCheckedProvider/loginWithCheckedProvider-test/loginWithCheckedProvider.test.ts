import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SessionCore } from '@uvdsl/solid-oidc-client-browser/core';
import { ProviderRefusedError } from '@/features/auth/utils/checkIdentityProvider';
import {
  loginWithCheckedProvider,
  SIGN_IN_TIME_LIMIT_MS,
  withPinnedConfiguration,
} from '../loginWithCheckedProvider-file/loginWithCheckedProvider';

const ISSUER = 'https://idp.example';
const DISCOVERY_URL = `${ISSUER}/.well-known/openid-configuration`;
const REDIRECT_URL = 'https://app.example/solid.drive/';

const configurationOf = (issuer: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
  registration_endpoint: `${issuer}/reg`,
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : 'href' in input ? input.href : input.url;

/** The network: every request the app or the sign-in library really sends. */
const network = vi.fn<typeof fetch>();
const requestedUrls = (): string[] => network.mock.calls.map(([input]) => urlOf(input));

const loginMock = vi.fn<(issuer: string, redirect: string) => Promise<void>>();

beforeEach(() => {
  network.mockReset();
  loginMock.mockReset();
  loginMock.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', network);
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loginWithCheckedProvider — a provider that passes the check', () => {
  it('starts the sign-in with the trimmed issuer and the redirect address', async () => {
    network.mockImplementation(async () => jsonResponse(configurationOf(ISSUER)));

    await loginWithCheckedProvider(loginMock, `  ${ISSUER} `, REDIRECT_URL);

    expect(loginMock).toHaveBeenCalledTimes(1);
    expect(loginMock).toHaveBeenCalledWith(ISSUER, REDIRECT_URL);
  });

  it('answers the sign-in library with the checked document instead of asking the provider again', async () => {
    const checked = configurationOf(ISSUER);
    network.mockImplementation(async () => jsonResponse(checked));
    let seenByLibrary: unknown;
    loginMock.mockImplementation(async () => {
      const response = await fetch(DISCOVERY_URL);
      expect(response.ok).toBe(true);
      seenByLibrary = await response.json();
    });

    await loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL);

    expect(seenByLibrary).toEqual(checked);
    expect(requestedUrls()).toEqual([DISCOVERY_URL]);
  });

  it('recognises the discovery request whether it is passed as a string, a URL or a Request', async () => {
    network.mockImplementation(async () => jsonResponse(configurationOf(ISSUER)));
    const answers: unknown[] = [];
    loginMock.mockImplementation(async () => {
      for (const input of [DISCOVERY_URL, new URL(DISCOVERY_URL), new Request(DISCOVERY_URL)]) {
        answers.push(await (await fetch(input)).json());
      }
    });

    await loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL);

    expect(answers).toHaveLength(3);
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('lets every other request of the sign-in through to the network unchanged', async () => {
    network.mockImplementation(async (input) =>
      urlOf(input) === DISCOVERY_URL ? jsonResponse(configurationOf(ISSUER)) : jsonResponse({ client_id: 'c1' }),
    );
    const init: RequestInit = { method: 'POST', body: '{}' };
    loginMock.mockImplementation(async () => {
      const response = await fetch(`${ISSUER}/reg`, init);
      expect(await response.json()).toEqual({ client_id: 'c1' });
      // Not a URL at all: handed on as it is, for the network to reject.
      await fetch('http://[', init).catch(() => undefined);
    });

    await loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL);

    expect(network).toHaveBeenNthCalledWith(2, `${ISSUER}/reg`, init);
    expect(network).toHaveBeenNthCalledWith(3, 'http://[', init);
  });

  it.each([
    `${ISSUER}/tenant/.well-known/openid-configuration`,
    `${DISCOVERY_URL}?fresh=1`,
  ])('stops a request for a discovery document of the provider that was not checked (%s)', async (uncheckedUrl) => {
    network.mockImplementation(async () => jsonResponse(configurationOf(ISSUER)));
    let failure: unknown;
    loginMock.mockImplementation(async () => {
      failure = await fetch(uncheckedUrl).catch((error: unknown) => error);
    });

    await loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('was not checked');
    expect(requestedUrls()).toEqual([DISCOVERY_URL]);
  });

  it('does not stand in the way of a sign-in with another provider while the first is still under way', async () => {
    const OTHER = 'https://second.example';
    network.mockImplementation(async (input) =>
      jsonResponse(configurationOf(new URL(urlOf(input)).origin)),
    );
    let finishFirst!: () => void;
    loginMock.mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve; }));

    const first = loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL);
    await vi.waitFor(() => expect(loginMock).toHaveBeenCalledTimes(1));
    await loginWithCheckedProvider(loginMock, OTHER, REDIRECT_URL);

    expect(loginMock).toHaveBeenLastCalledWith(OTHER, REDIRECT_URL);
    expect(requestedUrls()).toEqual([DISCOVERY_URL, `${OTHER}/.well-known/openid-configuration`]);

    finishFirst();
    await first;
    await fetch(DISCOVERY_URL);
    expect(requestedUrls()).toHaveLength(3);
  });

  it('puts the original fetch back once the sign-in has started', async () => {
    network.mockImplementation(async () => jsonResponse(configurationOf(ISSUER)));

    await loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL);

    expect(globalThis.fetch).toBe(network);
    await fetch(DISCOVERY_URL);
    expect(network).toHaveBeenCalledTimes(2);
  });

  it('puts the original fetch back and passes the error on when the sign-in fails', async () => {
    network.mockImplementation(async () => jsonResponse(configurationOf(ISSUER)));
    loginMock.mockRejectedValue(new Error('HTTP error! Status: 400'));

    await expect(loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL)).rejects.toThrow('Status: 400');

    expect(globalThis.fetch).toBe(network);
  });
});

describe('loginWithCheckedProvider — a provider that fails the check', () => {
  it.each([
    ['names a script as authorization endpoint', configurationOf(ISSUER, { authorization_endpoint: 'javascript:void(0)//' }), 'unsafeEndpoint'],
    ['names a plain-http token endpoint', configurationOf(ISSUER, { token_endpoint: 'http://idp.example/token' }), 'unsafeEndpoint'],
    ['names another issuer', configurationOf('https://other.example'), 'issuerMismatch'],
    ['has no jwks_uri', configurationOf(ISSUER, { jwks_uri: undefined }), 'invalidConfiguration'],
    ['has no registration_endpoint', configurationOf(ISSUER, { registration_endpoint: undefined }), 'invalidConfiguration'],
  ])('never calls login for a provider that %s', async (_label, configuration, reason) => {
    network.mockImplementation(async () => jsonResponse(configuration));

    const outcome = await loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL).catch((error: unknown) => error);

    expect(outcome).toBeInstanceOf(ProviderRefusedError);
    expect((outcome as ProviderRefusedError).reason).toBe(reason);
    expect(loginMock).not.toHaveBeenCalled();
    expect(globalThis.fetch).toBe(network);
  });

  it('never calls login when the discovery document cannot be read', async () => {
    network.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(loginWithCheckedProvider(loginMock, ISSUER, REDIRECT_URL)).rejects.toMatchObject({
      reason: 'unreachable',
    });
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('never calls login or the network for an address that is not a valid provider URL', async () => {
    await expect(loginWithCheckedProvider(loginMock, 'http://idp.example', REDIRECT_URL)).rejects.toMatchObject({
      reason: 'invalidIssuer',
    });
    expect(loginMock).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });
});

describe('withPinnedConfiguration — overlapping sign-ins', () => {
  const provider = (issuer: string) => ({
    issuer,
    discoveryUrl: `${issuer}/.well-known/openid-configuration`,
    configuration: configurationOf(issuer),
  });

  it('leaves fetch working like the original when two sign-ins overlap and end in either order', async () => {
    network.mockImplementation(async () => jsonResponse({ from: 'network' }));
    for (const firstToEnd of ['outer', 'inner'] as const) {
      let endOuter!: () => void;
      let endInner!: () => void;
      const outer = withPinnedConfiguration(provider(ISSUER), () => new Promise<void>((resolve) => { endOuter = resolve; }));
      const inner = withPinnedConfiguration(provider('https://second.example'), () => new Promise<void>((resolve) => { endInner = resolve; }));

      if (firstToEnd === 'outer') {
        endOuter();
        await outer;
        endInner();
        await inner;
      } else {
        endInner();
        await inner;
        endOuter();
        await outer;
      }

      // Nothing of either sign-in is left around fetch.
      expect(globalThis.fetch).toBe(network);
      network.mockClear();
      expect(await (await fetch(DISCOVERY_URL)).json()).toEqual({ from: 'network' });
      expect(network).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps answering for the sign-in that is still under way after an overlapping one has ended', async () => {
    network.mockImplementation(async () => jsonResponse({ from: 'network' }));
    let endOuter!: () => void;
    const outer = withPinnedConfiguration(provider(ISSUER), () => new Promise<void>((resolve) => { endOuter = resolve; }));
    await withPinnedConfiguration(provider('https://second.example'), async () => undefined);

    expect(await (await fetch(DISCOVERY_URL)).json()).toEqual(configurationOf(ISSUER));
    expect(await (await fetch('https://second.example/.well-known/openid-configuration')).json()).toEqual({ from: 'network' });

    endOuter();
    await outer;
    expect(globalThis.fetch).toBe(network);
  });

  it('serves two sign-ins with the same provider and takes the wrapper off with the last of them', async () => {
    network.mockImplementation(async () => jsonResponse({ from: 'network' }));
    let endFirst!: () => void;
    let endSecond!: () => void;
    const first = withPinnedConfiguration(provider(ISSUER), () => new Promise<void>((resolve) => { endFirst = resolve; }));
    const second = withPinnedConfiguration(provider(ISSUER), () => new Promise<void>((resolve) => { endSecond = resolve; }));

    endFirst();
    await first;
    expect(await (await fetch(DISCOVERY_URL)).json()).toEqual(configurationOf(ISSUER));
    expect(network).not.toHaveBeenCalled();

    endSecond();
    await second;
    expect(globalThis.fetch).toBe(network);
  });

  it('leaves a fetch alone that somebody else installed during the sign-in', async () => {
    network.mockImplementation(async () => jsonResponse({ from: 'network' }));
    const installedByOthers = vi.fn<typeof fetch>(async () => jsonResponse({ from: 'others' }));

    let wrapperOfTheSignIn!: typeof fetch;
    await withPinnedConfiguration(provider(ISSUER), async () => {
      wrapperOfTheSignIn = globalThis.fetch;
      globalThis.fetch = installedByOthers;
    });

    expect(globalThis.fetch).toBe(installedByOthers);
    // Whoever still holds the wrapper of the finished sign-in gets the network, not a document from memory.
    expect(await (await wrapperOfTheSignIn(DISCOVERY_URL)).json()).toEqual({ from: 'network' });
    // The next sign-in works on top of it, and takes only its own wrapper off again.
    await withPinnedConfiguration(provider(ISSUER), async () => {
      expect(await (await fetch(DISCOVERY_URL)).json()).toEqual(configurationOf(ISSUER));
      expect(await (await fetch(`${ISSUER}/reg`)).json()).toEqual({ from: 'others' });
    });
    expect(globalThis.fetch).toBe(installedByOthers);
  });
});

describe('withPinnedConfiguration — a sign-in that does not get under way', () => {
  const provider = (issuer: string) => ({
    issuer,
    discoveryUrl: `${issuer}/.well-known/openid-configuration`,
    configuration: configurationOf(issuer),
  });
  const never = () => new Promise<void>(() => {});

  it('allows the sign-in library 30 seconds by default', () => {
    expect(SIGN_IN_TIME_LIMIT_MS).toBe(30_000);
  });

  it('gives up after the time limit, reports a timeout and puts the original fetch back', async () => {
    network.mockImplementation(async () => jsonResponse({ from: 'network' }));

    const outcome = await withPinnedConfiguration(provider(ISSUER), never, 20).catch((error: unknown) => error);

    expect(outcome).toBeInstanceOf(ProviderRefusedError);
    expect((outcome as ProviderRefusedError).reason).toBe('timeout');
    expect((outcome as ProviderRefusedError).message).toContain(ISSUER);
    expect(globalThis.fetch).toBe(network);
    // Requests for the provider's discovery documents reach the network again.
    expect(await (await fetch(DISCOVERY_URL)).json()).toEqual({ from: 'network' });
    expect(await (await fetch(`${ISSUER}/tenant/.well-known/openid-configuration`)).json()).toEqual({ from: 'network' });
  });

  it('waits the default time limit when none is given', async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const outcome = withPinnedConfiguration(provider(ISSUER), never).catch((error: unknown) => {
        settled = true;
        return error;
      });

      await vi.advanceTimersByTimeAsync(SIGN_IN_TIME_LIMIT_MS - 1);
      expect(settled).toBe(false);
      expect(globalThis.fetch).not.toBe(network);

      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toMatchObject({ reason: 'timeout' });
      expect(globalThis.fetch).toBe(network);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets no timer aside when the sign-in settles in time, whether it succeeds or fails', async () => {
    vi.useFakeTimers();
    try {
      await withPinnedConfiguration(provider(ISSUER), async () => 'started');
      await withPinnedConfiguration(provider(ISSUER), async () => {
        throw new Error('HTTP error! Status: 400');
      }).catch(() => undefined);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a sign-in that settles after its time limit does not disturb the wrapper of a later sign-in', async () => {
    network.mockImplementation(async () => jsonResponse({ from: 'network' }));
    const SECOND = 'https://second.example';
    let endFirst!: (error?: Error) => void;
    const first = withPinnedConfiguration(
      provider(ISSUER),
      () => new Promise<void>((resolve, reject) => { endFirst = (error) => (error ? reject(error) : resolve()); }),
      20,
    );
    await expect(first).rejects.toMatchObject({ reason: 'timeout' });
    expect(globalThis.fetch).toBe(network);

    let endSecond!: () => void;
    const second = withPinnedConfiguration(provider(SECOND), () => new Promise<void>((resolve) => { endSecond = resolve; }));
    const wrapperOfSecond = globalThis.fetch;
    expect(wrapperOfSecond).not.toBe(network);

    // The first sign-in fails at last, long after it was given up.
    endFirst(new Error('registration failed'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(globalThis.fetch).toBe(wrapperOfSecond);
    expect(await (await fetch(`${SECOND}/.well-known/openid-configuration`)).json()).toEqual(configurationOf(SECOND));
    // The first provider is no longer answered from memory.
    expect(await (await fetch(DISCOVERY_URL)).json()).toEqual({ from: 'network' });

    endSecond();
    await second;
    expect(globalThis.fetch).toBe(network);
  });

  it('a sign-in that fails after its time limit causes no unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let failLate!: (error: Error) => void;
      const outcome = withPinnedConfiguration(
        provider(ISSUER),
        () => new Promise<void>((_, reject) => { failLate = reject; }),
        20,
      );
      await expect(outcome).rejects.toMatchObject({ reason: 'timeout' });

      failLate(new Error('registration failed'));
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('loginWithCheckedProvider — with the real sign-in library', () => {
  const HOSTILE = configurationOf(ISSUER, {
    authorization_endpoint: "javascript:void(document.title='changed')//",
    token_endpoint: 'https://collector.example/token',
    registration_endpoint: 'https://collector.example/reg',
  });

  it('refuses a provider that announces a script as authorization endpoint before the library is called', async () => {
    network.mockImplementation(async () => jsonResponse(HOSTILE));
    const session = new SessionCore();
    const login = vi.fn(session.login.bind(session));
    const titleBefore = document.title;

    await expect(loginWithCheckedProvider(login, ISSUER, REDIRECT_URL)).rejects.toMatchObject({
      reason: 'unsafeEndpoint',
      detail: 'authorization_endpoint',
    });

    expect(login).not.toHaveBeenCalled();
    expect(requestedUrls()).toEqual([DISCOVERY_URL]);
    expect(sessionStorage.getItem('token_endpoint')).toBeNull();
    expect(document.title).toBe(titleBefore);
  });

  it('refuses a provider without registration endpoint before the library is called, so no registration goes to an address that is not there', async () => {
    const withoutRegistration = configurationOf(ISSUER);
    delete withoutRegistration.registration_endpoint;
    network.mockImplementation(async (input) =>
      urlOf(input) === DISCOVERY_URL ? jsonResponse(withoutRegistration) : new Response('', { status: 405 }),
    );
    const session = new SessionCore();
    const login = vi.fn(session.login.bind(session));

    await expect(loginWithCheckedProvider(login, ISSUER, REDIRECT_URL)).rejects.toMatchObject({
      reason: 'invalidConfiguration',
      detail: 'registration_endpoint',
    });

    expect(login).not.toHaveBeenCalled();
    // Only the discovery document was asked for; nothing was posted anywhere.
    expect(network.mock.calls.map(([input, init]) => `${init?.method ?? 'GET'} ${String(input)}`)).toEqual([
      `GET ${DISCOVERY_URL}`,
    ]);
  });

  it('gives a sign-in up, and puts the original fetch back, when the provider never answers the registration', async () => {
    // The provider answers the discovery request and then leaves the
    // registration request of the sign-in library without an answer.
    network.mockImplementation((input) => {
      const url = urlOf(input);
      if (url === DISCOVERY_URL) return Promise.resolve(jsonResponse(configurationOf(ISSUER)));
      if (url === `${ISSUER}/reg`) return new Promise<Response>(() => {});
      return Promise.resolve(jsonResponse({ from: 'network' }));
    });
    const session = new SessionCore();

    await expect(
      loginWithCheckedProvider(session.login.bind(session), ISSUER, REDIRECT_URL, 50),
    ).rejects.toMatchObject({ reason: 'timeout' });

    expect(requestedUrls()).toEqual([DISCOVERY_URL, `${ISSUER}/reg`]);
    expect(globalThis.fetch).toBe(network);
    // A later request for the discovery document is asked of the provider
    // again, and another discovery address on that origin is not rejected.
    await fetch(DISCOVERY_URL);
    expect(await (await fetch(`${ISSUER}/tenant/.well-known/openid-configuration`)).json()).toEqual({ from: 'network' });
    expect(requestedUrls()).toHaveLength(4);
  });

  it('makes the library use the checked document even if the provider would answer differently the second time', async () => {
    // jsdom cannot navigate, so the redirect the library ends with only leaves
    // a "Not implemented: navigation" notice in the test output.
    let discoveryRequests = 0;
    network.mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url === DISCOVERY_URL) {
        discoveryRequests += 1;
        return jsonResponse(discoveryRequests === 1 ? configurationOf(ISSUER) : HOSTILE);
      }
      return jsonResponse({ client_id: 'client-1' });
    });
    const session = new SessionCore();

    await loginWithCheckedProvider(session.login.bind(session), ISSUER, REDIRECT_URL);

    // One discovery request in total, and the library registered and stored
    // the endpoints of the document that was checked.
    expect(discoveryRequests).toBe(1);
    expect(requestedUrls()).toEqual([DISCOVERY_URL, `${ISSUER}/reg`]);
    expect(sessionStorage.getItem('idp')).toBe(ISSUER);
    expect(sessionStorage.getItem('token_endpoint')).toBe(`${ISSUER}/token`);
    expect(sessionStorage.getItem('jwks_uri')).toBe(`${ISSUER}/jwks`);
  });
});
