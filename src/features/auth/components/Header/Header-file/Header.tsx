/**
 * Site header with Solid authentication controls.
 *
 * @packageDocumentation
 */

import { useState } from "react";
import type { FunctionComponent } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { useLoginWithFeedback } from "@/features/auth/hooks/useLoginWithFeedback";
import { isValidIssuerUrl } from "@/features/auth/utils/isValidIssuerUrl";
import { useTranslation } from "react-i18next";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { useProfileDocument } from "@/shared/hooks/useProfileDocument";
import { isLoadable } from "@/infrastructure/solid/resourceGuards";
import { LanguageSwitcher } from "@/features/auth/components/LanguageSwitcher";
import { ExperienceSwitcher, NotificationBell, InstallAppButton } from "@/features/onedrive-layout";
import { getProfileDisplayName } from "@/shared/utils/getProfileDisplayName";
import { APP_NAME, SOLID_PROVIDERS, CUSTOM_PROVIDER_VALUE, EXTERNAL_LINKS } from "@/config";

const PROVIDER_SELECT_ID = "header-provider-select";
const CUSTOM_PROVIDER_ERROR_ID = "header-custom-provider-error";

/**
 * Renders the site header and handles Solid authentication state.
 * Displays provider selection when logged out, user info when logged in.
 *
 * @public
 */
export const Header: FunctionComponent = () => {
  const [translate] = useTranslation();
  const { session, logout } = useSolidAuth();
  const login = useLoginWithFeedback();
  const [selectedProvider, setSelectedProvider] = useState("");
  const [customIssuerUrl, setCustomIssuerUrl] = useState("");

  const webIdResource = useProfileDocument(session.webId);
  const profile = useProfileFacts(session.webId);

  const displayName = isLoadable(webIdResource) && webIdResource.isLoading()
    ? translate("header.loading", "Loading…")
    : getProfileDisplayName(profile, session.webId ?? "");

  const isCustomProvider = selectedProvider === CUSTOM_PROVIDER_VALUE;
  const trimmedCustomIssuerUrl = customIssuerUrl.trim();
  const issuerUrl = isCustomProvider ? trimmedCustomIssuerUrl : selectedProvider;
  const registerUrl = SOLID_PROVIDERS.find((provider) => provider.value === selectedProvider)?.registerUrl;

  // Same rule as the landing page: a typed provider must be an https URL
  // (http only on a local development host) before Login is offered.
  const isCustomIssuerInvalid =
    isCustomProvider && trimmedCustomIssuerUrl.length > 0 && !isValidIssuerUrl(trimmedCustomIssuerUrl);
  const podRegistrationUrl = registerUrl ?? EXTERNAL_LINKS.defaultGetPod;
  const isLoginDisabled = !issuerUrl || isCustomIssuerInvalid;

  const handleLogin = () => void login(issuerUrl);
  const handleProviderChange = (event: React.ChangeEvent<HTMLSelectElement>) =>
    setSelectedProvider(event.target.value);
  const handleCustomUrlChange = (event: React.ChangeEvent<HTMLInputElement>) =>
    setCustomIssuerUrl(event.target.value);

  return (
    <header className="site-header">
      <site-header-brand>
        {APP_NAME}
      </site-header-brand>

      {session.isActive ? (
        <auth-logged-in>
          <p className="auth-webid">
            {translate("header.loggedInAs")} <span className="auth-webid__name">{displayName}</span>
          </p>
          <InstallAppButton />
          <NotificationBell onNavigateToRequests={() => {}} />
          <ExperienceSwitcher />
          <LanguageSwitcher />
          <button className="btn btn--ghost" onClick={logout}>
            {translate("header.logOut")}
          </button>
        </auth-logged-in>
      ) : (
        <auth-logged-out>
          <auth-input-row>
            <InstallAppButton />
            <ExperienceSwitcher />
            <auth-field>
              {/* Tied to the select with htmlFor: the header now holds three
                  comboboxes (experience, provider, language), so each one
                  needs its own accessible name. */}
              <label className="auth-provider-label" htmlFor={PROVIDER_SELECT_ID}>
                {translate("header.provider")}
              </label>
              <auth-provider-row>
                <select
                  id={PROVIDER_SELECT_ID}
                  value={selectedProvider}
                  onChange={handleProviderChange}
                >
                  <option value="" disabled>{translate("header.selectProvider")}</option>
                  {SOLID_PROVIDERS.map((provider) => (
                    <option key={provider.value} value={provider.value}>{provider.label}</option>
                  ))}
                </select>
                {isCustomProvider && (
                  <input
                    type="text"
                    value={customIssuerUrl}
                    onChange={handleCustomUrlChange}
                    placeholder={translate("header.customProviderPlaceholder")}
                    aria-invalid={isCustomIssuerInvalid}
                    aria-describedby={isCustomIssuerInvalid ? CUSTOM_PROVIDER_ERROR_ID : undefined}
                  />
                )}
              </auth-provider-row>
              {isCustomIssuerInvalid && (
                <p id={CUSTOM_PROVIDER_ERROR_ID} className="auth-field-error" role="alert">
                  {translate("header.customProviderInvalid")}
                </p>
              )}
            </auth-field>
            <LanguageSwitcher />
            <button
              className="btn btn--primary"
              onClick={handleLogin}
              disabled={isLoginDisabled}
            >
              {translate("header.logIn")}
            </button>
          </auth-input-row>
          <span className="auth-signup">
            <span className="auth-signup-text">
              {translate("header.podDescription")}{" "}
              <a href={EXTERNAL_LINKS.solidProjectAbout} target="_blank" rel="noopener noreferrer" className="auth-hint-link">
                {translate("header.learnMore")}
              </a>
            </span>
            <a
              href={podRegistrationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="auth-hint-link auth-signup__create"
            >
              {translate("header.createPod")}
            </a>
          </span>
        </auth-logged-out>
      )}
    </header>
  );
};
