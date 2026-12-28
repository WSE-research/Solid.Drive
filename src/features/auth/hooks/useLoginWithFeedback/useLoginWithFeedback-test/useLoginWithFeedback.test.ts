import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

vi.mock("@ldo/solid-react", () => ({
  useSolidAuth: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => [
    (key: string, options: Record<string, unknown>) => `${key}|${JSON.stringify(options)}`,
  ],
}));

const showErrorMock = vi.fn();
vi.mock("@/shared/contexts/NotificationContext", () => ({
  useNotifications: () => ({ showError: showErrorMock }),
}));

import { useSolidAuth } from "@ldo/solid-react";
import { ProviderRefusedError } from "@/features/auth/utils/checkIdentityProvider";
import { SIGN_IN_TIME_LIMIT_MS } from "@/features/auth/utils/loginWithCheckedProvider/loginWithCheckedProvider-file/loginWithCheckedProvider";
import { describeLoginError, useLoginWithFeedback } from "../useLoginWithFeedback-file/useLoginWithFeedback";

/** Echoes the key and its interpolations, so tests assert on mapping, not wording. */
const translate = (key: string, options: Record<string, unknown>) =>
  `${key}|${JSON.stringify(options)}`;

const keyOf = (message: string) => message.split("|")[0];

describe("describeLoginError", () => {
  it("maps a 404 to the not-a-provider message", () => {
    // What a path-hosted identity provider produces: the OIDC client looks the
    // configuration up at the origin root and finds nothing there.
    const message = describeLoginError(
      new Error("HTTP error! Status: 404"),
      "https://wse-research.org/solid-community-server/",
      translate,
    );
    expect(keyOf(message)).toBe("auth.loginError.notAProvider");
    expect(message).toContain("https://wse-research.org/solid-community-server/");
  });

  it("maps an RFC 9207 issuer mismatch, keeping the detail", () => {
    const raw = "RFC 9207 - iss !== idp - https://a/ !== https://b/";
    const message = describeLoginError(new Error(raw), "https://b/", translate);
    expect(keyOf(message)).toBe("auth.loginError.issuerMismatch");
    expect(message).toContain("iss !== idp");
  });

  it("maps 5xx to provider-unavailable", () => {
    for (const status of [500, 502, 503]) {
      const message = describeLoginError(new Error(`HTTP error! Status: ${status}`), "https://x/", translate);
      expect(keyOf(message)).toBe("auth.loginError.providerUnavailable");
    }
  });

  it("maps a TypeError from fetch to unreachable", () => {
    const message = describeLoginError(new TypeError("Failed to fetch"), "https://x/", translate);
    expect(keyOf(message)).toBe("auth.loginError.unreachable");
  });

  it("does not mistake a 404 inside a URL for a status code", () => {
    // Guards the regex: the digits have to follow "Status:", not merely appear.
    const message = describeLoginError(new Error("Failed to fetch"), "https://x/404/", translate);
    expect(keyOf(message)).toBe("auth.loginError.unreachable");
  });

  it("falls back to the generic message and keeps the raw detail", () => {
    const message = describeLoginError(new Error("something odd"), "https://x/", translate);
    expect(keyOf(message)).toBe("auth.loginError.generic");
    expect(message).toContain("something odd");
  });

  it("handles a non-Error rejection", () => {
    const message = describeLoginError("plain string", "https://x/", translate);
    expect(keyOf(message)).toBe("auth.loginError.generic");
    expect(message).toContain("plain string");
  });

  it("always names the provider, whatever the branch", () => {
    const issuer = "https://provider.example/pod/";
    for (const error of [
      new Error("HTTP error! Status: 404"),
      new Error("RFC 9207 - iss !== idp"),
      new Error("HTTP error! Status: 503"),
      new TypeError("Failed to fetch"),
      new Error("weird"),
      new ProviderRefusedError("invalidIssuer", "not a provider address"),
      new ProviderRefusedError("timeout", "no answer"),
      new ProviderRefusedError("unreachable", "could not read"),
      new ProviderRefusedError("httpStatus", "HTTP error! Status: 404", "404"),
      new ProviderRefusedError("invalidConfiguration", "not JSON"),
      new ProviderRefusedError("issuerMismatch", "RFC 9207 - iss !== idp", "a !== b"),
      new ProviderRefusedError("unsafeEndpoint", "unsafe", "authorization_endpoint"),
    ]) {
      expect(describeLoginError(error, issuer, translate)).toContain(issuer);
    }
  });
});

describe("describeLoginError — a provider refused by the app's own check", () => {
  it.each([
    ["invalidIssuer", "auth.loginError.invalidIssuer"],
    ["timeout", "auth.loginError.timeout"],
    ["unreachable", "auth.loginError.unreachable"],
    ["invalidConfiguration", "auth.loginError.invalidConfiguration"],
    ["issuerMismatch", "auth.loginError.issuerMismatch"],
    ["unsafeEndpoint", "auth.loginError.unsafeEndpoint"],
  ] as const)("maps the reason %s to its own message", (reason, key) => {
    const message = describeLoginError(new ProviderRefusedError(reason, "internal wording"), "https://x/", translate);
    expect(keyOf(message)).toBe(key);
  });

  it("names the refused field for an unsafe endpoint", () => {
    const error = new ProviderRefusedError("unsafeEndpoint", "unsafe", "authorization_endpoint");
    const message = describeLoginError(error, "https://x/", translate);
    expect(message).toContain('"detail":"authorization_endpoint"');
  });

  it("keeps both identities for an issuer mismatch", () => {
    const error = new ProviderRefusedError("issuerMismatch", "RFC 9207", "https://a !== https://b");
    const message = describeLoginError(error, "https://b", translate);
    expect(message).toContain("https://a !== https://b");
  });

  it("maps an error status of the discovery request like the same status from the sign-in library", () => {
    const notFound = new ProviderRefusedError("httpStatus", "HTTP error! Status: 404", "404");
    expect(keyOf(describeLoginError(notFound, "https://x/", translate))).toBe("auth.loginError.notAProvider");

    const unavailable = new ProviderRefusedError("httpStatus", "HTTP error! Status: 503", "503");
    expect(keyOf(describeLoginError(unavailable, "https://x/", translate))).toBe("auth.loginError.providerUnavailable");

    const forbidden = new ProviderRefusedError("httpStatus", "HTTP error! Status: 403", "403");
    expect(keyOf(describeLoginError(forbidden, "https://x/", translate))).toBe("auth.loginError.generic");
  });
});

describe("useLoginWithFeedback", () => {
  const ISSUER = "https://idp.example";
  const loginMock = vi.fn<(issuer: string, redirect: string) => Promise<void>>();
  const fetchMock = vi.fn<typeof fetch>();

  const answerDiscoveryWith = (overrides: Record<string, unknown> = {}): void => {
    fetchMock.mockImplementation(async () =>
      new Response(
        JSON.stringify({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/auth`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
          registration_endpoint: `${ISSUER}/reg`,
          ...overrides,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    loginMock.mockResolvedValue(undefined);
    vi.mocked(useSolidAuth).mockReturnValue({ login: loginMock } as unknown as ReturnType<typeof useSolidAuth>);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts the sign-in and resolves to true for a provider that passes the check", async () => {
    answerDiscoveryWith();
    const { result } = renderHook(() => useLoginWithFeedback());

    await expect(result.current(ISSUER)).resolves.toBe(true);

    expect(loginMock).toHaveBeenCalledWith(ISSUER, window.location.href);
    expect(showErrorMock).not.toHaveBeenCalled();
  });

  it("does not call login and tells the user when the provider announces an address that is not a web address", async () => {
    answerDiscoveryWith({ authorization_endpoint: "javascript:void(0)//" });
    const { result } = renderHook(() => useLoginWithFeedback());

    await expect(result.current(ISSUER)).resolves.toBe(false);

    expect(loginMock).not.toHaveBeenCalled();
    expect(showErrorMock).toHaveBeenCalledTimes(1);
    const message = showErrorMock.mock.calls[0][0] as string;
    expect(keyOf(message)).toBe("auth.loginError.unsafeEndpoint");
    expect(message).toContain(ISSUER);
    expect(message).toContain("authorization_endpoint");
  });

  it("does not call login and tells the user when the provider announces no registration endpoint", async () => {
    answerDiscoveryWith({ registration_endpoint: undefined });
    const { result } = renderHook(() => useLoginWithFeedback());

    await expect(result.current(ISSUER)).resolves.toBe(false);

    expect(loginMock).not.toHaveBeenCalled();
    // The discovery document is all that was asked for; no registration was sent anywhere.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(showErrorMock).toHaveBeenCalledTimes(1);
    const message = showErrorMock.mock.calls[0][0] as string;
    expect(keyOf(message)).toBe("auth.loginError.invalidConfiguration");
    expect(message).toContain(ISSUER);
  });

  it("tells the user the provider did not answer in time, and puts the original fetch back, when the sign-in never gets under way", async () => {
    vi.useFakeTimers();
    try {
      answerDiscoveryWith();
      // The provider passed the check, but the sign-in library never gets an
      // answer to its registration request.
      loginMock.mockImplementation(() => new Promise<void>(() => {}));
      const { result } = renderHook(() => useLoginWithFeedback());

      let outcome: boolean | undefined;
      void result.current(ISSUER).then((started) => {
        outcome = started;
      });

      await vi.advanceTimersByTimeAsync(SIGN_IN_TIME_LIMIT_MS - 1);
      expect(loginMock).toHaveBeenCalledTimes(1);
      expect(outcome).toBeUndefined();
      expect(globalThis.fetch).not.toBe(fetchMock);

      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toBe(false);
      expect(globalThis.fetch).toBe(fetchMock);
      expect(showErrorMock).toHaveBeenCalledTimes(1);
      const message = showErrorMock.mock.calls[0][0] as string;
      expect(keyOf(message)).toBe("auth.loginError.timeout");
      expect(message).toContain(ISSUER);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not call login and tells the user when the provider cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useLoginWithFeedback());

    await expect(result.current(ISSUER)).resolves.toBe(false);

    expect(loginMock).not.toHaveBeenCalled();
    expect(keyOf(showErrorMock.mock.calls[0][0] as string)).toBe("auth.loginError.unreachable");
  });

  it("does not call login or the network for an address that is not a valid provider URL", async () => {
    const { result } = renderHook(() => useLoginWithFeedback());

    await expect(result.current("http://idp.example")).resolves.toBe(false);

    expect(loginMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(keyOf(showErrorMock.mock.calls[0][0] as string)).toBe("auth.loginError.invalidIssuer");
  });

  it("reports a failure of the sign-in library itself", async () => {
    answerDiscoveryWith();
    loginMock.mockRejectedValue(new Error("HTTP error! Status: 503"));
    const { result } = renderHook(() => useLoginWithFeedback());

    await expect(result.current(ISSUER)).resolves.toBe(false);

    expect(keyOf(showErrorMock.mock.calls[0][0] as string)).toBe("auth.loginError.providerUnavailable");
  });
});
