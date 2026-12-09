import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  checkIdentityProvider,
  ProviderRefusedError,
  PROVIDER_CHECK_TIMEOUT_MS,
  type ProviderRefusalReason,
} from '../checkIdentityProvider-file/checkIdentityProvider';

const ISSUER = 'https://idp.example';
const DISCOVERY_URL = `${ISSUER}/.well-known/openid-configuration`;

const configurationOf = (issuer: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
  registration_endpoint: `${issuer}/reg`,
  end_session_endpoint: `${issuer}/session/end`,
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const fetchMock = vi.fn<typeof fetch>();

const answerWith = (body: unknown, status = 200): void => {
  fetchMock.mockImplementation(async () => jsonResponse(body, status));
};

/** Runs the check and returns the refusal it must end in. */
const refusalOf = async (issuer: string): Promise<ProviderRefusedError> => {
  const outcome = await checkIdentityProvider(issuer).then(
    () => null,
    (error: unknown) => error,
  );
  expect(outcome).toBeInstanceOf(ProviderRefusedError);
  return outcome as ProviderRefusedError;
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('checkIdentityProvider — a provider that passes', () => {
  it('resolves with the issuer, the discovery address and the checked document', async () => {
    const configuration = configurationOf(ISSUER);
    answerWith(configuration);

    await expect(checkIdentityProvider(ISSUER)).resolves.toEqual({
      issuer: ISSUER,
      discoveryUrl: DISCOVERY_URL,
      configuration,
    });
  });

  it('reads the document once, without credentials and with an abort signal', async () => {
    answerWith(configurationOf(ISSUER));

    await checkIdentityProvider(ISSUER);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(DISCOVERY_URL);
    expect(init?.credentials).toBe('omit');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('looks the document up at the origin root, as the sign-in library does, for a provider hosted under a path', async () => {
    const issuer = 'https://host.example/solid-community-server/';
    answerWith(configurationOf(issuer));

    const checked = await checkIdentityProvider(issuer);

    expect(checked.discoveryUrl).toBe('https://host.example/.well-known/openid-configuration');
  });

  it('accepts an issuer that differs from the requested address only by a trailing slash', async () => {
    answerWith(configurationOf(`${ISSUER}/`));
    await expect(checkIdentityProvider(ISSUER)).resolves.toMatchObject({ issuer: ISSUER });

    answerWith(configurationOf(ISSUER));
    await expect(checkIdentityProvider(`${ISSUER}/`)).resolves.toMatchObject({ issuer: `${ISSUER}/` });
  });

  it('trims the requested address before using it', async () => {
    answerWith(configurationOf(ISSUER));
    await expect(checkIdentityProvider(`  ${ISSUER}  `)).resolves.toMatchObject({ issuer: ISSUER });
  });

  it('accepts http endpoints on a local development host', async () => {
    for (const issuer of ['http://localhost:3001/', 'http://127.0.0.1:3001/']) {
      answerWith(configurationOf(issuer.slice(0, -1), { issuer }));
      await expect(checkIdentityProvider(issuer)).resolves.toMatchObject({ issuer });
    }
  });

  it('accepts a document without the optional end-session endpoint', async () => {
    const configuration = configurationOf(ISSUER);
    delete configuration.end_session_endpoint;
    answerWith(configuration);

    await expect(checkIdentityProvider(ISSUER)).resolves.toMatchObject({ configuration });
  });
});

describe('checkIdentityProvider — the requested address', () => {
  it.each(['', 'not a url', 'http://idp.example', 'ftp://idp.example', 'javascript:alert(1)'])(
    'refuses %j without sending a request',
    async (issuer) => {
      const refusal = await refusalOf(issuer);
      expect(refusal.reason).toBe('invalidIssuer');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('checkIdentityProvider — reading the document', () => {
  it('refuses a provider that answers with an error status, in the wording of the sign-in library', async () => {
    for (const status of [404, 500, 403]) {
      answerWith('nothing here', status);
      const refusal = await refusalOf(ISSUER);
      expect(refusal.reason).toBe('httpStatus');
      expect(refusal.message).toBe(`HTTP error! Status: ${status}`);
    }
  });

  it('refuses a provider that cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const refusal = await refusalOf(ISSUER);
    expect(refusal.reason).toBe('unreachable');
    expect(refusal.message).toContain('Failed to fetch');
  });

  it('refuses when the request fails with something that is not an Error', async () => {
    fetchMock.mockRejectedValue('offline');
    const refusal = await refusalOf(ISSUER);
    expect(refusal.reason).toBe('unreachable');
    expect(refusal.message).toContain('offline');
  });

  it('refuses a provider that does not answer within the time limit, and aborts the request', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal ?? undefined;
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );

    const pending = refusalOf(ISSUER);
    await vi.advanceTimersByTimeAsync(PROVIDER_CHECK_TIMEOUT_MS);
    const refusal = await pending;

    expect(refusal.reason).toBe('timeout');
    expect(signal?.aborted).toBe(true);
  });

  it('applies the time limit to a body that never ends', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (_url, init) => {
      const endless = new Response('{}');
      vi.spyOn(endless, 'text').mockImplementation(
        () =>
          new Promise<string>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
      );
      return endless;
    });

    const pending = refusalOf(ISSUER);
    await vi.advanceTimersByTimeAsync(PROVIDER_CHECK_TIMEOUT_MS);

    expect((await pending).reason).toBe('timeout');
  });

  it('honours a shorter time limit passed by the caller', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );

    const pending = checkIdentityProvider(ISSUER, 50).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(50);

    expect(((await pending) as ProviderRefusedError).reason).toBe('timeout');
  });

  it.each([
    ['a page that is not JSON', '<!doctype html><title>Single-page app</title>'],
    ['a JSON array', '[]'],
    ['a JSON string', '"https://idp.example"'],
    ['JSON null', 'null'],
  ])('refuses %s', async (_label, body) => {
    answerWith(body);
    expect((await refusalOf(ISSUER)).reason).toBe('invalidConfiguration');
  });
});

describe('checkIdentityProvider — the issuer in the document', () => {
  it('refuses a document that names another issuer', async () => {
    answerWith(configurationOf('https://other.example'));
    const refusal = await refusalOf(ISSUER);
    expect(refusal.reason).toBe('issuerMismatch');
    expect(refusal.detail).toBe(`https://other.example !== ${ISSUER}`);
    expect(refusal.message).toContain('RFC 9207');
  });

  it('refuses an issuer that differs by more than one trailing slash, by case or by path', async () => {
    for (const announced of [`${ISSUER}//`, 'https://IDP.example', `${ISSUER}/path`]) {
      answerWith(configurationOf(ISSUER, { issuer: announced }));
      expect((await refusalOf(ISSUER)).reason).toBe('issuerMismatch');
    }
  });

  it('refuses a document whose issuer is missing or not a string', async () => {
    for (const issuer of [undefined, null, 42, [ISSUER]]) {
      answerWith(configurationOf(ISSUER, { issuer }));
      const refusal = await refusalOf(ISSUER);
      expect(refusal.reason).toBe('invalidConfiguration');
      expect(refusal.detail).toBe('issuer');
    }
  });

  it('shortens a very long announced issuer in the message', async () => {
    answerWith(configurationOf(ISSUER, { issuer: `https://${'a'.repeat(500)}.example` }));
    const refusal = await refusalOf(ISSUER);
    expect(refusal.reason).toBe('issuerMismatch');
    expect(refusal.detail.length).toBeLessThan(200);
    expect(refusal.detail).toContain('…');
  });
});

describe('checkIdentityProvider — the endpoints in the document', () => {
  // registration_endpoint is required: the app registers itself with every
  // provider, and the sign-in library posts that registration to whatever
  // the document names.
  const REQUIRED = ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'registration_endpoint'] as const;
  const CHECKED = [...REQUIRED, 'end_session_endpoint'] as const;

  it.each(REQUIRED)('refuses a document without %s', async (field) => {
    const configuration = configurationOf(ISSUER);
    delete configuration[field];
    answerWith(configuration);

    const refusal = await refusalOf(ISSUER);
    expect(refusal.reason).toBe('invalidConfiguration');
    expect(refusal.detail).toBe(field);
  });

  const UNSAFE_VALUES: ReadonlyArray<readonly [string, unknown]> = [
    ['a javascript: URL', "javascript:void(document.title='x')//"],
    ['a javascript: URL in mixed case with leading whitespace', '  JavaScript:void(0)'],
    ['a javascript: URL split by a tab', 'java\tscript:void(0)'],
    ['a data: URL', 'data:text/html,<p>hello</p>'],
    ['a blob: URL', 'blob:https://idp.example/5d1c2a4e'],
    ['a file: URL', 'file:///etc/hosts'],
    ['plain http on a remote host', 'http://idp.example/auth'],
    ['http on a host that only starts with localhost', 'http://localhost.idp.example/auth'],
    ['http on a host that only starts with 127.0.0.1', 'http://127.0.0.1.idp.example/auth'],
    ['an https URL without the slashes, which a browser resolves against the page', 'https:auth'],
    ['an https URL behind a no-break space, which hides the scheme from a browser', '\u00a0https://idp.example/auth'],
    ['an https URL behind a space', ' https://idp.example/auth'],
    ['a relative reference', '/auth'],
    ['a scheme-relative reference', '//idp.example/auth'],
    ['an empty string', ''],
    ['null', null],
    ['a number', 7],
    ['a list of URLs', ['https://idp.example/auth']],
    ['an object', { href: 'https://idp.example/auth' }],
  ];

  describe.each(CHECKED)('%s', (field) => {
    it.each(UNSAFE_VALUES)('is refused when it is %s', async (_label, value) => {
      answerWith(configurationOf(ISSUER, { [field]: value }));

      const refusal = await refusalOf(ISSUER);
      const expected: ProviderRefusalReason = 'unsafeEndpoint';
      expect(refusal.reason).toBe(expected);
      expect(refusal.detail).toBe(field);
    });
  });

  it('accepts https endpoints written in upper case or on another host', async () => {
    const configuration = configurationOf(ISSUER, {
      authorization_endpoint: 'HTTPS://login.idp.example/auth',
      jwks_uri: 'https://keys.example/jwks',
    });
    answerWith(configuration);

    await expect(checkIdentityProvider(ISSUER)).resolves.toMatchObject({ configuration });
  });

  it('takes the last value when the document repeats a field, as every JSON reader in the browser does', async () => {
    answerWith(
      `{"issuer":"${ISSUER}","authorization_endpoint":"${ISSUER}/auth","token_endpoint":"${ISSUER}/token",` +
        `"jwks_uri":"${ISSUER}/jwks","registration_endpoint":"${ISSUER}/reg","authorization_endpoint":"javascript:void(0)"}`,
    );

    const refusal = await refusalOf(ISSUER);
    expect(refusal.reason).toBe('unsafeEndpoint');
    expect(refusal.detail).toBe('authorization_endpoint');
  });
});
