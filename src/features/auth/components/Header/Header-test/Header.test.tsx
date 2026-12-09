import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Header } from '../Header-file/Header';

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: vi.fn(),
  useResource: vi.fn(() => null),
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: vi.fn(() => undefined),
}));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isLoadable: vi.fn(() => false),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => key],
}));

vi.mock('@/features/auth/components/LanguageSwitcher/LanguageSwitcher-file/LanguageSwitcher', () => ({
  LanguageSwitcher: () => null,
}));

vi.mock('@/features/onedrive-layout/components/NotificationBell', () => ({
  NotificationBell: () => null,
}));

import { useSolidAuth, useResource } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import type { ProfileFacts } from '@/shared/hooks/useProfileFacts';
import { isLoadable } from '@/infrastructure/solid/resourceGuards';
import { EXTERNAL_LINKS, SOLID_PROVIDERS } from '@/config';

// The login button now reports failures through the notification toast, so the
// components under test consume NotificationContext. Mocked rather than wrapped
// in a real provider: these tests assert on login wiring and on which message
// is handed to the toast, not on the toast itself.
const showErrorMock = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({
    showError: showErrorMock,
    showToast: vi.fn(),
    showSuccess: vi.fn(),
    showInfo: vi.fn(),
    confirm: vi.fn(),
  }),
}));


const mockLogin = vi.fn();
const mockLogout = vi.fn();

// Login reads the provider's discovery document before it calls the session's
// login. This stands in for the provider.
const fetchMock = vi.fn<typeof fetch>();
const providerAnnounces = (issuer: string, overrides: Record<string, unknown> = {}): void => {
  const base = issuer.replace(/\/$/, '');
  fetchMock.mockImplementation(async () =>
    new Response(
      JSON.stringify({
        issuer,
        authorization_endpoint: `${base}/auth`,
        token_endpoint: `${base}/token`,
        jwks_uri: `${base}/jwks`,
        registration_endpoint: `${base}/reg`,
        ...overrides,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(isLoadable).mockReturnValue(false);
  vi.mocked(useResource).mockReturnValue(null);
  vi.mocked(useProfileFacts).mockReturnValue(undefined);
});

const profileFacts = (overrides: Partial<ProfileFacts>): ProfileFacts => ({
  webId: 'https://user.solidcommunity.net/profile/card#me',
  documentUri: 'https://user.solidcommunity.net/profile/card',
  knows: [],
  storage: [],
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Header — logged out', () => {
  beforeEach(() => {
    vi.mocked(useSolidAuth).mockReturnValue({
      session: { isActive: false, webId: undefined },
      login: mockLogin,
      logout: mockLogout,
    } as unknown as ReturnType<typeof useSolidAuth>);
  });

  it('renders the brand name', () => {
    render(<Header />);
    expect(screen.getByText(/solid/i, { selector: 'site-header-brand' })).toBeInTheDocument();
  });

  it('renders the provider select dropdown', () => {
    render(<Header />);
    expect(screen.getByRole('combobox', { name: 'header.provider' })).toBeInTheDocument();
  });

  it('renders the login button', () => {
    render(<Header />);
    expect(screen.getByRole('button', { name: 'header.logIn' })).toBeInTheDocument();
  });

  it('disables the login button when no provider is selected', () => {
    render(<Header />);
    expect(screen.getByRole('button', { name: 'header.logIn' })).toBeDisabled();
  });

  it('enables the login button after a provider is selected', () => {
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), {
      target: { value: 'https://solidcommunity.net' },
    });
    expect(screen.getByRole('button', { name: 'header.logIn' })).not.toBeDisabled();
  });

  it('calls login with the selected provider URL once the provider has passed the check', async () => {
    providerAnnounces('https://solidcommunity.net/');
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), {
      target: { value: 'https://solidcommunity.net' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'header.logIn' }));
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith('https://solidcommunity.net', window.location.href),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://solidcommunity.net/.well-known/openid-configuration',
      expect.objectContaining({ credentials: 'omit' }),
    );
    expect(showErrorMock).not.toHaveBeenCalled();
  });

  it('shows a custom URL input when "Custom…" is selected', () => {
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: 'custom' } });
    expect(screen.getByPlaceholderText('header.customProviderPlaceholder')).toBeInTheDocument();
  });

  it('calls login with the custom URL when entered and submitted', async () => {
    providerAnnounces('https://my.custom.provider');
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: 'custom' } });
    fireEvent.change(screen.getByPlaceholderText('header.customProviderPlaceholder'), {
      target: { value: '  https://my.custom.provider ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'header.logIn' }));
    await waitFor(() =>
      expect(mockLogin).toHaveBeenCalledWith('https://my.custom.provider', window.location.href),
    );
  });

  it('does not call login and reports the reason when the custom provider announces an address that is not a secure web address', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    providerAnnounces('https://my.custom.provider', { authorization_endpoint: 'javascript:void(0)//' });
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: 'custom' } });
    fireEvent.change(screen.getByPlaceholderText('header.customProviderPlaceholder'), {
      target: { value: 'https://my.custom.provider' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'header.logIn' }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalledWith('auth.loginError.unsafeEndpoint'));
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('does not call login and reports the reason when the provider cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), {
      target: { value: 'https://solidcommunity.net' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'header.logIn' }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalledWith('auth.loginError.unreachable'));
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it.each(['not a url', 'http://my.custom.provider', 'javascript:alert(1)'])(
    'shows an inline error and keeps Login disabled for the custom URL %j',
    (value) => {
      render(<Header />);
      fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: 'custom' } });
      const input = screen.getByPlaceholderText('header.customProviderPlaceholder');
      fireEvent.change(input, { target: { value } });

      expect(screen.getByRole('alert')).toHaveTextContent('header.customProviderInvalid');
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('button', { name: 'header.logIn' })).toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'header.logIn' }));
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockLogin).not.toHaveBeenCalled();
    },
  );

  it('shows no error and keeps Login disabled while the custom URL is still empty', () => {
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: 'custom' } });
    fireEvent.change(screen.getByPlaceholderText('header.customProviderPlaceholder'), { target: { value: '   ' } });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'header.logIn' })).toBeDisabled();
  });

  it('accepts an http URL on localhost as custom provider', () => {
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: 'custom' } });
    fireEvent.change(screen.getByPlaceholderText('header.customProviderPlaceholder'), {
      target: { value: 'http://localhost:3001/' },
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'header.logIn' })).not.toBeDisabled();
  });

  it('renders a "learn more" link pointing to the Solid project page', () => {
    render(<Header />);
    const link = screen.getByText('header.learnMore');
    expect(link).toHaveAttribute('href', EXTERNAL_LINKS.solidProjectAbout);
  });

  it('renders a "create pod" link with the default URL when no provider is selected', () => {
    render(<Header />);
    const link = screen.getByText('header.createPod');
    expect(link).toHaveAttribute('href', EXTERNAL_LINKS.defaultGetPod);
  });

  it('renders a "create pod" link with the provider registerUrl when a provider is selected', () => {
    const provider = SOLID_PROVIDERS.find((solidProvider) => solidProvider.registerUrl);
    if (!provider) return; // skip if no provider has a registerUrl
    render(<Header />);
    fireEvent.change(screen.getByRole('combobox', { name: 'header.provider' }), { target: { value: provider.value } });
    const link = screen.getByText('header.createPod');
    expect(link).toHaveAttribute('href', provider.registerUrl);
  });
});

describe('Header — logged in', () => {
  beforeEach(() => {
    vi.mocked(useSolidAuth).mockReturnValue({
      session: { isActive: true, webId: 'https://user.solidcommunity.net/profile/card#me' },
      login: mockLogin,
      logout: mockLogout,
    } as unknown as ReturnType<typeof useSolidAuth>);
  });

  it('renders the logout button', () => {
    render(<Header />);
    expect(screen.getByRole('button', { name: 'header.logOut' })).toBeInTheDocument();
  });

  it('calls logout when the logout button is clicked', () => {
    render(<Header />);
    fireEvent.click(screen.getByRole('button', { name: 'header.logOut' }));
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('does not render the login button when logged in', () => {
    render(<Header />);
    expect(screen.queryByRole('button', { name: 'header.logIn' })).not.toBeInTheDocument();
  });

  it('does not render the provider dropdown when logged in', () => {
    render(<Header />);
    expect(screen.queryByRole('combobox', { name: 'header.provider' })).not.toBeInTheDocument();
  });

  it('falls back to a webId-derived identifier when no profile is loaded', () => {
    render(<Header />);
    // Extracts the leftmost subdomain for Pod per-subdomain
    // WebIDs (e.g. user.solidcommunity.net → "user") so a profile without a
    // vcard:fn / foaf:name still shows a friendly identifier.
    expect(screen.getByText('user')).toBeInTheDocument();
  });

  it("takes the display name from the signed-in user's own profile facts", () => {
    render(<Header />);
    expect(useProfileFacts).toHaveBeenCalledWith('https://user.solidcommunity.net/profile/card#me');
  });

  it("loads the profile under its document's address, the name its facts are read from", () => {
    render(<Header />);
    expect(useResource).toHaveBeenCalledWith('https://user.solidcommunity.net/profile/card', undefined);
    expect(useResource).not.toHaveBeenCalledWith('https://user.solidcommunity.net/profile/card#me', undefined);
  });

  it('displays profile.fn as display name when available', () => {
    vi.mocked(useProfileFacts).mockReturnValue(profileFacts({ fn: 'Alice Doe' }));
    render(<Header />);
    expect(screen.getByText('Alice Doe')).toBeInTheDocument();
  });

  it('displays profile.name as display name when fn is absent', () => {
    vi.mocked(useProfileFacts).mockReturnValue(profileFacts({ name: 'Bob Smith' }));
    render(<Header />);
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('displays loading text while the profile resource is loading', () => {
    vi.mocked(useResource).mockReturnValue({
      isLoading: () => true,
      isUnfetched: () => false,
      isFetched: () => false,
    });
    vi.mocked(isLoadable).mockReturnValue(true);
    render(<Header />);
    expect(screen.getByText('header.loading')).toBeInTheDocument();
  });

  it('renders the experience switcher in the logged-in branch', () => {
    render(<Header />);
    expect(
      screen.getByRole('combobox', { name: /oneDriveLayout\.experience|experience/i }),
    ).toBeInTheDocument();
  });
});

describe('Header — experience switcher visible logged out', () => {
  beforeEach(() => {
    vi.mocked(useSolidAuth).mockReturnValue({
      session: { isActive: false, webId: undefined },
      login: mockLogin,
      logout: mockLogout,
    } as unknown as ReturnType<typeof useSolidAuth>);
  });

  it('renders the experience switcher when logged out', () => {
    render(<Header />);
    expect(
      screen.getByRole('combobox', { name: /oneDriveLayout\.experience|experience/i }),
    ).toBeInTheDocument();
  });
});
