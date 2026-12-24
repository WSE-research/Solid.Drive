import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: vi.fn(),
}));

let observedWidth = 0;
vi.mock('@/features/auth/hooks/useResizeObserver', () => ({
  useResizeObserver: () => ({ width: observedWidth, height: 0 }),
}));

const renderWithRouter = (ui: ReactElement, initialPath: string = '/') =>
  render(<MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>);

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string) => key],
}));

vi.mock('@/features/auth/components/LanguageSwitcher', () => ({
  LanguageSwitcher: () => null,
}));

const layoutSetter = vi.fn();
let currentLayout: 'classic' | 'onedrive' = 'classic';
const styleSetter = vi.fn();
let currentStyle: 'onedrive' | 'dropbox' | 'gdrive' = 'onedrive';
const appearanceSetter = vi.fn();
let currentAppearance: 'system' | 'light' | 'dark' = 'system';
// Every shipped style has a dark variant; the note is driven by hasDarkVariant,
// so a test marks a style as having none.
const noDarkVariantStyles: string[] = [];

// The two preferences are mocked at their own module paths, so the real
// useExperiencePreference below runs its translation rule against them: the
// picker assertions still pin what a card click writes to each axis.
vi.mock('@/features/onedrive-layout/hooks/useLayoutPreference', () => ({
  useLayoutPreference: () => [currentLayout, layoutSetter],
  isLayout: (value: unknown) => value === 'classic' || value === 'onedrive',
}));

vi.mock('@/features/onedrive-layout/hooks/useThemePreference', () => ({
  useStylePreference: () => [currentStyle, styleSetter],
  STYLES: ['onedrive', 'dropbox', 'gdrive'],
  isStyle: (value: unknown) => ['onedrive', 'dropbox', 'gdrive'].includes(value as string),
}));

vi.mock('@/features/onedrive-layout', async () => {
  const experience = await import(
    '@/features/onedrive-layout/hooks/useExperiencePreference'
  );
  return {
    ...experience,
    useLayoutPreference: () => [currentLayout, layoutSetter],
    isLayout: (value: unknown) => value === 'classic' || value === 'onedrive',
    useStylePreference: () => [currentStyle, styleSetter],
    useAppearancePreference: () => [currentAppearance, appearanceSetter],
    APPEARANCES: ['system', 'light', 'dark'],
    hasDarkVariant: (style: string) => !noDarkVariantStyles.includes(style),
    STYLES: ['onedrive', 'dropbox', 'gdrive'],
    InstallAppButton: () => null,
  };
});

import { useSolidAuth } from '@ldo/solid-react';
import { CUSTOM_PROVIDER_VALUE, SOLID_PROVIDERS } from '@/config';
import { LandingPage } from '../LandingPage-file/LandingPage';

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


const loginMock = vi.fn();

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

const realProviders = SOLID_PROVIDERS.filter(
  (provider) => provider.value !== CUSTOM_PROVIDER_VALUE,
);
const [recommendedProvider, secondProvider] = realProviders;

const openProviderListbox = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'landing.providers.expand' }));
};

const getProviderOption = (label: string): HTMLElement =>
  screen.getByRole('option', { name: new RegExp(label, 'i') });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  currentLayout = 'classic';
  currentStyle = 'onedrive';
  currentAppearance = 'system';
  noDarkVariantStyles.length = 0;
  observedWidth = 0;
  (useSolidAuth as ReturnType<typeof vi.fn>).mockReturnValue({
    session: { isActive: false, webId: undefined },
    login: loginMock,
    logout: vi.fn(),
  });
});

describe('LandingPage — structure', () => {
  it('renders the page heading with the app name', () => {
    renderWithRouter(<LandingPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/solid\.drive/i);
  });

  it('renders the four onboarding steps on the /no-pod route', () => {
    renderWithRouter(<LandingPage />, '/no-pod');
    expect(screen.getByText('landing.onboarding.step1')).toBeInTheDocument();
    expect(screen.getByText('landing.onboarding.step2')).toBeInTheDocument();
    expect(screen.getByText('landing.onboarding.step3')).toBeInTheDocument();
    expect(screen.getByText('landing.onboarding.step4')).toBeInTheDocument();
  });

  it('renders a provider listbox option for every non-custom provider', () => {
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    const listbox = screen.getByRole('listbox', {
      name: 'landing.providers.heading',
    });
    expect(listbox.querySelectorAll('[role="option"]')).toHaveLength(realProviders.length);
  });

  it('renders the classic choice plus one card per available style', () => {
    renderWithRouter(<LandingPage />);
    expect(screen.getByText('landing.layoutPicker.classic.label')).toBeInTheDocument();
    expect(screen.getByText('landing.layoutPicker.onedrive.label')).toBeInTheDocument();
    expect(screen.getByText('landing.layoutPicker.dropbox.label')).toBeInTheDocument();
    expect(screen.getByText('landing.layoutPicker.gdrive.label')).toBeInTheDocument();
  });
});

describe('LandingPage — provider selection', () => {
  it('preselects the first provider in the trigger', () => {
    renderWithRouter(<LandingPage />);
    const trigger = screen.getByRole('button', { name: 'landing.providers.expand' });
    expect(trigger).toHaveTextContent(recommendedProvider.label);
    openProviderListbox();
    expect(getProviderOption(recommendedProvider.label)).toHaveAttribute('aria-selected', 'true');
  });

  it('switches the active provider when another option is clicked', () => {
    if (!secondProvider) return;
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    fireEvent.click(getProviderOption(secondProvider.label));
    const trigger = screen.getByRole('button', { name: 'landing.providers.expand' });
    expect(trigger).toHaveTextContent(secondProvider.label);
  });
});

describe('LandingPage — custom issuer', () => {
  it('clears the preselected provider when a custom issuer is typed', () => {
    renderWithRouter(<LandingPage />);
    fireEvent.change(screen.getByPlaceholderText('landing.customIssuer.placeholder'), {
      target: { value: 'https://typed.example' },
    });
    openProviderListbox();
    expect(getProviderOption(recommendedProvider.label)).toHaveAttribute('aria-selected', 'false');
  });

  it('shows an inline error for an invalid custom URL', () => {
    renderWithRouter(<LandingPage />);
    fireEvent.change(screen.getByPlaceholderText('landing.customIssuer.placeholder'), {
      target: { value: 'not a url' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('landing.customIssuer.invalid');
  });

  it('disables the login button while the custom URL is invalid', () => {
    renderWithRouter(<LandingPage />);
    fireEvent.change(screen.getByPlaceholderText('landing.customIssuer.placeholder'), {
      target: { value: 'not a url' },
    });
    expect(screen.getByRole('button', { name: 'landing.actions.loginAria' })).toBeDisabled();
  });
});

describe('LandingPage — login action', () => {
  it('calls login with the selected provider value once the provider has passed the check', async () => {
    providerAnnounces(recommendedProvider.value);
    renderWithRouter(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: 'landing.actions.loginAria' }));
    await waitFor(() =>
      expect(loginMock).toHaveBeenCalledWith(recommendedProvider.value, window.location.href),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `${new URL(recommendedProvider.value).origin}/.well-known/openid-configuration`,
      expect.objectContaining({ credentials: 'omit' }),
    );
    expect(showErrorMock).not.toHaveBeenCalled();
  });

  it('calls login with a valid custom URL', async () => {
    providerAnnounces('https://typed.example/');
    renderWithRouter(<LandingPage />);
    fireEvent.change(screen.getByPlaceholderText('landing.customIssuer.placeholder'), {
      target: { value: 'https://typed.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'landing.actions.loginAria' }));
    await waitFor(() =>
      expect(loginMock).toHaveBeenCalledWith('https://typed.example', window.location.href),
    );
  });

  it.each([
    ['announces a script as authorization endpoint', { authorization_endpoint: "javascript:void(document.title='x')//" }, 'auth.loginError.unsafeEndpoint'],
    ['announces a plain-http token endpoint', { token_endpoint: 'http://typed.example/token' }, 'auth.loginError.unsafeEndpoint'],
    ['announces a registration endpoint that is not a URL', { registration_endpoint: 'data:text/html,x' }, 'auth.loginError.unsafeEndpoint'],
    ['names another issuer', { issuer: 'https://other.example' }, 'auth.loginError.issuerMismatch'],
    ['announces no key set', { jwks_uri: undefined }, 'auth.loginError.invalidConfiguration'],
  ])('does not call login and reports the reason when the custom provider %s', async (_label, overrides, messageKey) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    providerAnnounces('https://typed.example', overrides);
    renderWithRouter(<LandingPage />);
    fireEvent.change(screen.getByPlaceholderText('landing.customIssuer.placeholder'), {
      target: { value: 'https://typed.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'landing.actions.loginAria' }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalledWith(messageKey));
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('does not call login and reports the reason when the provider cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    renderWithRouter(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: 'landing.actions.loginAria' }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalledWith('auth.loginError.unreachable'));
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('does not call login when nothing is selected and no valid URL is typed', () => {
    renderWithRouter(<LandingPage />);
    fireEvent.change(screen.getByPlaceholderText('landing.customIssuer.placeholder'), {
      target: { value: 'not a url' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'landing.actions.loginAria' }));
    expect(loginMock).not.toHaveBeenCalled();
  });
});

describe('LandingPage — experience picker', () => {
  const getCard = (key: 'classic' | 'onedrive' | 'dropbox'): HTMLElement =>
    screen.getByRole('radio', {
      name: new RegExp(`landing\\.layoutPicker\\.${key}\\.label`, 'i'),
    });

  it('marks the classic card as checked on the classic layout', () => {
    renderWithRouter(<LandingPage />);
    expect(getCard('classic')).toHaveAttribute('aria-checked', 'true');
  });

  it('marks the card of the active style as checked on the OneDrive layout', () => {
    currentLayout = 'onedrive';
    currentStyle = 'dropbox';
    renderWithRouter(<LandingPage />);
    expect(getCard('dropbox')).toHaveAttribute('aria-checked', 'true');
    expect(getCard('onedrive')).toHaveAttribute('aria-checked', 'false');
    expect(getCard('classic')).toHaveAttribute('aria-checked', 'false');
  });

  it('offers OneDrive as one card, not one per light and dark', () => {
    renderWithRouter(<LandingPage />);
    const labels = screen
      .getAllByRole('radio')
      .map((radio) => radio.textContent)
      .filter((text) => text?.startsWith('landing.layoutPicker.') && !text.includes('appearance'));
    expect(labels).toEqual([
      'landing.layoutPicker.classic.label',
      'landing.layoutPicker.onedrive.label',
      'landing.layoutPicker.dropbox.label',
      'landing.layoutPicker.gdrive.label',
    ]);
  });

  it('selecting a style card sets the OneDrive layout and that style', () => {
    renderWithRouter(<LandingPage />);
    fireEvent.click(getCard('dropbox'));
    expect(layoutSetter).toHaveBeenCalledWith('onedrive');
    expect(styleSetter).toHaveBeenCalledWith('dropbox');
  });

  it('selecting the card of the already-active style only moves the layout axis', () => {
    currentStyle = 'onedrive';
    renderWithRouter(<LandingPage />);
    fireEvent.click(getCard('onedrive'));
    expect(layoutSetter).toHaveBeenCalledWith('onedrive');
    expect(styleSetter).not.toHaveBeenCalled();
  });

  it('selecting Classic never touches the style axis', () => {
    currentLayout = 'onedrive';
    currentStyle = 'dropbox';
    renderWithRouter(<LandingPage />);
    fireEvent.click(getCard('classic'));
    expect(layoutSetter).toHaveBeenCalledWith('classic');
    expect(styleSetter).not.toHaveBeenCalled();
  });
});

describe('LandingPage — appearance picker', () => {
  const getAppearance = (key: 'system' | 'light' | 'dark'): HTMLElement =>
    screen.getByRole('radio', { name: `landing.layoutPicker.appearance.${key}` });

  it('is a labelled radio group with System, Light and Dark', () => {
    renderWithRouter(<LandingPage />);
    const group = screen.getByRole('radiogroup', {
      name: 'landing.layoutPicker.appearance.heading',
    });
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(3);
  });

  it('announces the current choice and defaults to System', () => {
    renderWithRouter(<LandingPage />);
    expect(getAppearance('system')).toHaveAttribute('aria-checked', 'true');
    expect(getAppearance('light')).toHaveAttribute('aria-checked', 'false');
    expect(getAppearance('dark')).toHaveAttribute('aria-checked', 'false');
  });

  it('every option is a focusable button', () => {
    renderWithRouter(<LandingPage />);
    for (const key of ['system', 'light', 'dark'] as const) {
      expect(getAppearance(key).tagName).toBe('BUTTON');
    }
  });

  it('choosing an appearance stores it without touching layout or style', () => {
    renderWithRouter(<LandingPage />);
    fireEvent.click(getAppearance('dark'));
    expect(appearanceSetter).toHaveBeenCalledWith('dark');
    expect(layoutSetter).not.toHaveBeenCalled();
    expect(styleSetter).not.toHaveBeenCalled();
  });

  it('tells the user when the style has no dark variant and Dark is chosen', () => {
    noDarkVariantStyles.push('dropbox');
    currentStyle = 'dropbox';
    currentAppearance = 'dark';
    renderWithRouter(<LandingPage />);
    expect(screen.getByText('landing.layoutPicker.appearance.darkUnavailable')).toBeInTheDocument();
    expect(getAppearance('dark')).toHaveAttribute('aria-checked', 'true');
  });

  it('shows no note for Dropbox with Dark, now that it has a dark variant', () => {
    currentStyle = 'dropbox';
    currentAppearance = 'dark';
    renderWithRouter(<LandingPage />);
    expect(screen.queryByText('landing.layoutPicker.appearance.darkUnavailable')).toBeNull();
  });

  it('shows no note for Google Drive with Dark', () => {
    currentStyle = 'gdrive';
    currentAppearance = 'dark';
    renderWithRouter(<LandingPage />);
    expect(screen.queryByText('landing.layoutPicker.appearance.darkUnavailable')).toBeNull();
  });

  it('shows no note for OneDrive with Dark, nor for Dropbox with System', () => {
    currentAppearance = 'dark';
    const { unmount } = renderWithRouter(<LandingPage />);
    expect(screen.queryByText('landing.layoutPicker.appearance.darkUnavailable')).toBeNull();
    unmount();
    noDarkVariantStyles.push('dropbox');
    currentStyle = 'dropbox';
    currentAppearance = 'system';
    renderWithRouter(<LandingPage />);
    expect(screen.queryByText('landing.layoutPicker.appearance.darkUnavailable')).toBeNull();
  });
});

describe('LandingPage — pod registration link', () => {
  it('uses the active provider registerUrl when available', () => {
    const providerWithRegister = realProviders.find((provider) => provider.registerUrl);
    if (!providerWithRegister) return;
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    fireEvent.click(getProviderOption(providerWithRegister.label));
    expect(screen.getByText('landing.actions.createPod')).toHaveAttribute(
      'href',
      providerWithRegister.registerUrl,
    );
  });
});

describe('LandingPage — video sub-route', () => {
  it('renders the video walkthrough page on /video', () => {
    renderWithRouter(<LandingPage />, '/video');
    expect(screen.getByText('landing.pages.video.title')).toBeInTheDocument();
    expect(screen.getByText('landing.pages.video.lead')).toBeInTheDocument();
    expect(screen.getByText('landing.onboarding.videoCaption')).toBeInTheDocument();
    expect(screen.getByLabelText('landing.onboarding.videoAria')).toBeInTheDocument();
  });
});

describe('LandingPage — provider listbox close behaviour', () => {
  const PROVIDERS_LISTBOX_ID = 'landing-providers-heading-listbox';

  const isListboxOpen = (): boolean => {
    const listbox = document.getElementById(PROVIDERS_LISTBOX_ID);
    return listbox?.getAttribute('data-state') === 'open';
  };

  const getProviderTrigger = (): HTMLElement =>
    screen.getByRole('button', {
      name: /landing\.providers\.(expand|collapse)/,
    });

  it('closes the listbox when the Escape key is pressed', () => {
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    expect(isListboxOpen()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isListboxOpen()).toBe(false);
  });

  it('leaves the listbox open when a non-Escape key is pressed', () => {
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    fireEvent.keyDown(document, { key: 'a' });
    expect(isListboxOpen()).toBe(true);
  });

  it('closes the listbox when a pointerdown lands outside the combobox', () => {
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    expect(isListboxOpen()).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(isListboxOpen()).toBe(false);
  });

  it('keeps the listbox open when a pointerdown lands inside the combobox', () => {
    renderWithRouter(<LandingPage />);
    openProviderListbox();
    fireEvent.pointerDown(getProviderTrigger());
    expect(isListboxOpen()).toBe(true);
  });
});

describe('LandingPage — responsive data attributes', () => {
  const landingMain = (): HTMLElement => {
    const main = document.querySelector('main.landing');
    if (!main) throw new Error('landing <main> not rendered');
    return main as HTMLElement;
  };

  it('marks the shell as narrow when the observed width crosses the narrow breakpoint', () => {
    observedWidth = 800;
    renderWithRouter(<LandingPage />);
    expect(landingMain()).toHaveAttribute('data-narrow');
    expect(landingMain()).not.toHaveAttribute('data-compact');
    expect(landingMain()).not.toHaveAttribute('data-phone');
  });

  it('marks the shell as compact when the observed width crosses the compact breakpoint', () => {
    observedWidth = 560;
    renderWithRouter(<LandingPage />);
    expect(landingMain()).toHaveAttribute('data-narrow');
    expect(landingMain()).toHaveAttribute('data-compact');
    expect(landingMain()).not.toHaveAttribute('data-phone');
  });

  it('marks the shell as phone-sized when the observed width crosses the phone breakpoint', () => {
    observedWidth = 360;
    renderWithRouter(<LandingPage />);
    expect(landingMain()).toHaveAttribute('data-narrow');
    expect(landingMain()).toHaveAttribute('data-compact');
    expect(landingMain()).toHaveAttribute('data-phone');
  });
});
