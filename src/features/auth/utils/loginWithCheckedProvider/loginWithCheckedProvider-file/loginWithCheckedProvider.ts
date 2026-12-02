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
 * @packageDocumentation
 */

import {
  checkIdentityProvider,
  OPENID_CONFIGURATION_PATH,
  type CheckedIdentityProvider,
} from "@/features/auth/utils/checkIdentityProvider";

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

/**
 * Runs `action` while requests for the provider's discovery document are
 * answered with the checked one.
 *
 * @internal
 */
export async function withPinnedConfiguration<Result>(
  provider: CheckedIdentityProvider,
  action: () => Promise<Result>,
): Promise<Result> {
  const pinned = new URL(provider.discoveryUrl);
  const pinnedBody = JSON.stringify(provider.configuration);
  const originalFetch = globalThis.fetch;
  let active = true;

  const pinnedFetch: typeof fetch = (input, init) => {
    const url = active ? absoluteUrlOf(input) : null;
    // Only discovery requests to this provider are of interest. Everything
    // else, including the check of another provider while this sign-in is
    // still under way, goes to the network as usual.
    if (!url || url.origin !== pinned.origin || !url.pathname.endsWith(OPENID_CONFIGURATION_PATH)) {
      return originalFetch.call(globalThis, input, init);
    }
    if (url.href === pinned.href) {
      return Promise.resolve(
        new Response(pinnedBody, { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    }
    // A discovery document of this provider that nobody checked. This only
    // happens if the sign-in library starts looking somewhere else (for
    // example below the issuer's path); stopping here keeps the check from
    // being skipped silently.
    return Promise.reject(
      new Error(`Sign-in stopped: the OpenID configuration at ${url.href} was not checked.`),
    );
  };

  globalThis.fetch = pinnedFetch;
  try {
    return await action();
  } finally {
    active = false;
    // Two overlapping sign-ins stack their wrappers; only the top one may be
    // taken off, the other stays behind as a plain pass-through.
    if (globalThis.fetch === pinnedFetch) globalThis.fetch = originalFetch;
  }
}

/**
 * Checks the provider and, only if it passes, starts the sign-in with it.
 *
 * Rejects with a `ProviderRefusedError` before `login` is ever called when the
 * provider fails the check; rejects with whatever `login` rejects with
 * otherwise.
 *
 * @param login - `useSolidAuth().login`.
 * @param issuerUrl - The provider the user chose or typed.
 * @param redirectUrl - Where the provider sends the user back to.
 *
 * @public
 */
export async function loginWithCheckedProvider(
  login: ProviderLogin,
  issuerUrl: string,
  redirectUrl: string,
): Promise<void> {
  const provider = await checkIdentityProvider(issuerUrl);
  await withPinnedConfiguration(provider, () => login(provider.issuer, redirectUrl));
}
