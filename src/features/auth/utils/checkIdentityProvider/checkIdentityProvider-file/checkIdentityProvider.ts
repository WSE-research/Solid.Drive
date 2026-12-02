/**
 * Check of an identity provider's OpenID configuration before sign-in.
 *
 * @remarks
 * The sign-in library reads the provider's discovery document and then uses
 * what it found there without looking at it: it assigns `authorization_endpoint`
 * to `window.location.href` and sends requests to `token_endpoint`, `jwks_uri`
 * and `registration_endpoint`. A provider is whatever address the user typed,
 * so the document is untrusted input. This module reads it first and refuses
 * the provider unless it names itself as issuer and every address the sign-in
 * uses is a web address the browser may be sent to.
 *
 * @packageDocumentation
 */

import { isValidIssuerUrl } from "@/features/auth/utils/isValidIssuerUrl";

/** How long the provider may take to answer before sign-in is refused. */
export const PROVIDER_CHECK_TIMEOUT_MS = 10_000;

/**
 * Path of the discovery document. The sign-in library looks it up at the
 * origin root of the issuer (see `docs/SOLID_OIDC_PATH_PREFIX.adoc`), so the
 * check reads the same address.
 */
export const OPENID_CONFIGURATION_PATH = "/.well-known/openid-configuration";

/**
 * Addresses every provider must announce.
 *
 * `registration_endpoint` is among them because the app registers itself
 * with each provider at sign-in (`App.tsx` gives the session no client
 * details). The sign-in library sends that registration to whatever the
 * document names, so without the field the request would go to the
 * relative address "undefined" on the app's own host. A provider without
 * dynamic client registration cannot be used; if the app ever signs in
 * with a client identifier of its own, the field can become optional
 * again.
 */
const REQUIRED_ENDPOINTS = [
  "authorization_endpoint",
  "token_endpoint",
  "jwks_uri",
  "registration_endpoint",
] as const;

/** Addresses a provider may leave out, but which must be safe when present. */
const OPTIONAL_ENDPOINTS = ["end_session_endpoint"] as const;

/** Longest piece of provider-supplied text repeated in an error message. */
const MAX_QUOTED_LENGTH = 120;

/**
 * Why a provider was refused.
 *
 * - `invalidIssuer`: the address itself is not `https:` (or `http:` on a local development host).
 * - `timeout`: the provider did not answer within the time limit.
 * - `unreachable`: the request failed (DNS, refused connection, CORS).
 * - `httpStatus`: the provider answered with an error status.
 * - `invalidConfiguration`: the answer is not a JSON object or lacks a required field.
 * - `issuerMismatch`: the document names a different issuer than the one asked for.
 * - `unsafeEndpoint`: an address in the document is not `https:` (or `http:` on a local development host).
 *
 * @public
 */
export type ProviderRefusalReason =
  | "invalidIssuer"
  | "timeout"
  | "unreachable"
  | "httpStatus"
  | "invalidConfiguration"
  | "issuerMismatch"
  | "unsafeEndpoint";

/**
 * Raised when a provider does not pass the check. Sign-in must not continue.
 *
 * @public
 */
export class ProviderRefusedError extends Error {
  readonly reason: ProviderRefusalReason;
  /** The field or value the refusal is about, for the user-facing message. */
  readonly detail: string;

  constructor(reason: ProviderRefusalReason, message: string, detail = "") {
    super(message);
    this.name = "ProviderRefusedError";
    this.reason = reason;
    this.detail = detail;
  }
}

/**
 * A provider that passed the check, with the document that was checked.
 *
 * @public
 */
export interface CheckedIdentityProvider {
  /** The issuer to sign in with (the requested address, trimmed). */
  readonly issuer: string;
  /** Where the discovery document was read from. */
  readonly discoveryUrl: string;
  /** The discovery document that passed the check. */
  readonly configuration: Readonly<Record<string, unknown>>;
}

const trimTrailingSlash = (url: string): string => (url.endsWith("/") ? url.slice(0, -1) : url);

/**
 * True for an address the sign-in may use: the same rule as for the issuer
 * itself (https, or http on a local development host), and written out in
 * full. The sign-in library hands the raw string to the browser, which reads
 * some spellings differently from `new URL()` (`https:path` is relative on an
 * https page, a leading no-break space hides the scheme), so anything that
 * does not literally start with `http://` or `https://` is refused as well.
 */
const isSafeEndpoint = (value: unknown): value is string =>
  typeof value === "string" && /^https?:\/\//i.test(value) && isValidIssuerUrl(value);

const quote = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > MAX_QUOTED_LENGTH ? `${text.slice(0, MAX_QUOTED_LENGTH)}…` : text;
};

const parseConfiguration = (body: string): Record<string, unknown> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new ProviderRefusedError("invalidConfiguration", "The OpenID configuration is not JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ProviderRefusedError("invalidConfiguration", "The OpenID configuration is not a JSON object.");
  }
  return parsed as Record<string, unknown>;
};

const fetchConfiguration = async (
  discoveryUrl: string,
  timeoutMs: number,
): Promise<Record<string, unknown>> => {
  const controller = new AbortController();
  let timedOut = false;
  // Covers the body as well as the headers, so a provider that never finishes
  // its answer cannot keep the sign-in button waiting.
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    // No credentials and not the session's fetch: the document is public, and
    // the provider is not yet trusted with anything.
    const response = await fetch(discoveryUrl, { credentials: "omit", signal: controller.signal });
    if (!response.ok) {
      // Same wording as the sign-in library, so one mapping covers both.
      throw new ProviderRefusedError("httpStatus", `HTTP error! Status: ${response.status}`, String(response.status));
    }
    return parseConfiguration(await response.text());
  } catch (error) {
    if (error instanceof ProviderRefusedError) throw error;
    if (timedOut) {
      throw new ProviderRefusedError("timeout", `No answer from ${discoveryUrl} within ${timeoutMs} ms.`);
    }
    const cause = error instanceof Error ? error.message : String(error);
    throw new ProviderRefusedError("unreachable", `Could not read ${discoveryUrl}: ${cause}`);
  } finally {
    clearTimeout(timer);
  }
};

const assertIssuerMatches = (issuer: string, configuration: Record<string, unknown>): void => {
  const announced = configuration.issuer;
  if (typeof announced !== "string") {
    throw new ProviderRefusedError("invalidConfiguration", "The OpenID configuration names no issuer.", "issuer");
  }
  // RFC 9207, compared the way the sign-in library compares it: exact, apart
  // from one trailing slash.
  if (trimTrailingSlash(announced) !== trimTrailingSlash(issuer)) {
    const detail = `${quote(announced)} !== ${issuer}`;
    throw new ProviderRefusedError("issuerMismatch", `RFC 9207 - iss !== idp - ${detail}`, detail);
  }
};

const assertEndpointsAreSafe = (configuration: Record<string, unknown>): void => {
  for (const field of REQUIRED_ENDPOINTS) {
    if (configuration[field] === undefined) {
      throw new ProviderRefusedError("invalidConfiguration", `The OpenID configuration has no ${field}.`, field);
    }
  }
  for (const field of [...REQUIRED_ENDPOINTS, ...OPTIONAL_ENDPOINTS]) {
    const value = configuration[field];
    if (value === undefined) continue;
    // Refuses javascript:, data:, plain http on a remote host, a relative
    // reference and anything that is not a string.
    if (!isSafeEndpoint(value)) {
      throw new ProviderRefusedError(
        "unsafeEndpoint",
        `The OpenID configuration names an unsafe ${field}: ${quote(value)}`,
        field,
      );
    }
  }
};

/**
 * Reads the provider's discovery document and checks it.
 *
 * Resolves with the checked document when `issuer` matches the requested
 * address and `authorization_endpoint`, `token_endpoint`, `jwks_uri`,
 * `registration_endpoint` and, if present, `end_session_endpoint` are
 * `https:` URLs (`http:` only on `localhost`, `127.0.0.1` and `[::1]`).
 * Rejects with a {@link ProviderRefusedError} otherwise, including when a
 * required address is missing or the document cannot be read in time.
 *
 * @param issuerUrl - The provider the user wants to sign in with.
 * @param timeoutMs - Time limit for the request, body included.
 *
 * @public
 */
export async function checkIdentityProvider(
  issuerUrl: string,
  timeoutMs: number = PROVIDER_CHECK_TIMEOUT_MS,
): Promise<CheckedIdentityProvider> {
  const issuer = issuerUrl.trim();
  if (!isValidIssuerUrl(issuer)) {
    throw new ProviderRefusedError("invalidIssuer", `Not a valid provider address: ${quote(issuer)}`);
  }

  const discoveryUrl = `${new URL(issuer).origin}${OPENID_CONFIGURATION_PATH}`;
  const configuration = await fetchConfiguration(discoveryUrl, timeoutMs);
  assertIssuerMatches(issuer, configuration);
  assertEndpointsAreSafe(configuration);

  return { issuer, discoveryUrl, configuration };
}
