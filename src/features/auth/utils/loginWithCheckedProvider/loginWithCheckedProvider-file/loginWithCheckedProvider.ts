/**
 * The one way the app starts a sign-in: check the provider, then hand the
 * sign-in library exactly the document that was checked.
 *
 * @remarks
 * `@uvdsl/solid-oidc-client-browser` fetches the provider's discovery document
 * itself and offers no way to pass one in. Checking a copy and then letting the
 * library fetch its own would prove nothing, because a provider can answer the
 * two requests differently. So while `login` runs, the library's request for
 * that one address is answered with the checked document, and no other
 * discovery document of that provider can be fetched. Every other request
 * passes through untouched. This also keeps the check free of a second network
 * round trip.
 *
 * The wrapper around `fetch` is in place only while a sign-in is under way,
 * and a sign-in has a time limit: the library sets none on its own requests,
 * so a provider that never answers would otherwise keep the wrapper installed
 * for the life of the page.
 *
 * @packageDocumentation
 */

import {
  checkIdentityProvider,
  OPENID_CONFIGURATION_PATH,
  ProviderRefusedError,
  type CheckedIdentityProvider,
} from "@/features/auth/utils/checkIdentityProvider";

/**
 * How long the sign-in library may take from the call of `login` until it
 * redirects (it registers the app with the provider in between). After that
 * the sign-in is given up and `fetch` is put back.
 */
export const SIGN_IN_TIME_LIMIT_MS = 30_000;

/**
 * The sign-in function of the Solid session (`useSolidAuth().login`).
 *
 * @public
 */
export type ProviderLogin = (issuerUrl: string, redirectUrl: string) => Promise<void>;

const requestUrlOf = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  return "href" in input ? input.href : input.url;
};

/** Absolute form of a request URL, or `null` when it cannot be parsed. */
const absoluteUrlOf = (input: RequestInfo | URL): URL | null => {
  try {
    return new URL(requestUrlOf(input), window.location.href);
  } catch {
    return null;
  }
};

/** A checked discovery document that is being handed to a sign-in under way. */
interface PinnedConfiguration {
  readonly discoveryUrl: URL;
  readonly body: string;
}

/**
 * The documents of all sign-ins under way. One wrapper around `fetch` serves
 * them all, so overlapping sign-ins never stack wrappers that would have to
 * be taken off in the right order.
 */
const pinnedConfigurations = new Set<PinnedConfiguration>();

/** The wrapper that is installed at the moment, and the `fetch` it stands in for. */
let installed: { readonly wrapper: typeof fetch; readonly original: typeof fetch } | undefined;

/**
 * Answers a discovery request for a provider that is signing in from the
 * checked document and sends everything else to `original`.
 */
const route = (original: typeof fetch, input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = pinnedConfigurations.size > 0 ? absoluteUrlOf(input) : null;
  // Only discovery requests are of interest. Everything else, including the
  // check of another provider while a sign-in is still under way, goes to the
  // network as usual.
  if (url && url.pathname.endsWith(OPENID_CONFIGURATION_PATH)) {
    const ofThisProvider = [...pinnedConfigurations].filter((pinned) => pinned.discoveryUrl.origin === url.origin);
    const checked = ofThisProvider.find((pinned) => pinned.discoveryUrl.href === url.href);
    if (checked) {
      return Promise.resolve(
        new Response(checked.body, { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    }
    if (ofThisProvider.length > 0) {
      // A discovery document of this provider that nobody checked. This only
      // happens if the sign-in library starts looking somewhere else (for
      // example below the issuer's path); stopping here keeps the check from
      // being skipped silently.
      return Promise.reject(
        new Error(`Sign-in stopped: the OpenID configuration at ${url.href} was not checked.`),
      );
    }
  }
  return original.call(globalThis, input, init);
};

/**
 * Starts answering discovery requests for `provider` with its checked
 * document. Returns the function that stops it again.
 */
const pinConfiguration = (provider: CheckedIdentityProvider): (() => void) => {
  const pinned: PinnedConfiguration = {
    discoveryUrl: new URL(provider.discoveryUrl),
    body: JSON.stringify(provider.configuration),
  };

  // Install the wrapper unless ours is the current `fetch` already.
  if (!installed || globalThis.fetch !== installed.wrapper) {
    const original = globalThis.fetch;
    const wrapper: typeof fetch = (input, init) => route(original, input, init);
    installed = { wrapper, original };
    globalThis.fetch = wrapper;
  }
  pinnedConfigurations.add(pinned);

  return () => {
    pinnedConfigurations.delete(pinned);
    // The wrapper comes off with the last sign-in, and only if it is still
    // the current `fetch`: a `fetch` somebody else installed in the meantime
    // is left alone. A wrapper that stays behind that way passes everything
    // through, because no document is pinned any more.
    if (pinnedConfigurations.size === 0 && installed?.wrapper === globalThis.fetch) {
      globalThis.fetch = installed.original;
      installed = undefined;
    }
  };
};

/**
 * Runs `action` while requests for the provider's discovery document are
 * answered with the checked one, for at most `timeLimitMs`.
 *
 * @remarks
 * When `action` has not settled within the time limit, `fetch` is put back
 * and the returned promise rejects with a `ProviderRefusedError` of reason
 * `timeout`. The sign-in library cannot be cancelled; if the provider answers
 * after all, the library carries on with the document it already holds, which
 * is the checked one. Its late result is ignored, and it cannot put a `fetch`
 * back that a later sign-in has replaced.
 *
 * @internal
 */
export async function withPinnedConfiguration<Result>(
  provider: CheckedIdentityProvider,
  action: () => Promise<Result>,
  timeLimitMs: number = SIGN_IN_TIME_LIMIT_MS,
): Promise<Result> {
  const release = pinConfiguration(provider);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const signIn = Promise.resolve(action());
    // If the time limit wins, nobody waits for the sign-in any more; a late
    // failure must not surface as an unhandled rejection.
    signIn.catch(() => undefined);
    const timeLimit = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new ProviderRefusedError(
              "timeout",
              `The sign-in with ${provider.issuer} did not get under way within ${timeLimitMs} ms.`,
            ),
          ),
        timeLimitMs,
      );
    });
    return await Promise.race([signIn, timeLimit]);
  } finally {
    clearTimeout(timer);
    release();
  }
}

/**
 * Checks the provider and, only if it passes, starts the sign-in with it.
 *
 * Rejects with a `ProviderRefusedError` before `login` is ever called when the
 * provider fails the check, and with one of reason `timeout` when the sign-in
 * does not get under way in time; rejects with whatever `login` rejects with
 * otherwise.
 *
 * @param login - `useSolidAuth().login`.
 * @param issuerUrl - The provider the user chose or typed.
 * @param redirectUrl - Where the provider sends the user back to.
 * @param timeLimitMs - Time limit for the sign-in library, see {@link SIGN_IN_TIME_LIMIT_MS}.
 *
 * @public
 */
export async function loginWithCheckedProvider(
  login: ProviderLogin,
  issuerUrl: string,
  redirectUrl: string,
  timeLimitMs: number = SIGN_IN_TIME_LIMIT_MS,
): Promise<void> {
  const provider = await checkIdentityProvider(issuerUrl);
  await withPinnedConfiguration(provider, () => login(provider.issuer, redirectUrl), timeLimitMs);
}
