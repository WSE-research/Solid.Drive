import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(_key: string, fallback?: string) => fallback ?? _key],
}));

const mockSession: { current: { webId?: string } } = {
  current: { webId: 'https://owner.example/profile/card#me' },
};
vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: mockSession.current }),
}));

const OWNER_FACTS = {
  webId: 'https://owner.example/profile/card#me',
  documentUri: 'https://owner.example/profile/card',
  knows: [],
  storage: [],
};
const mockUseProfileFacts = vi.fn<(webId: string | undefined) => typeof OWNER_FACTS | undefined>();
vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (webId: string | undefined) => mockUseProfileFacts(webId),
}));

const mockDriveState: { current: { storageRootUri: string | undefined } } = {
  current: { storageRootUri: 'https://owner.example/' },
};
vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => mockDriveState.current,
}));

const mockResolveCatalogUri = vi.fn<(profile: unknown, storageRoot: unknown) => string | null>();
vi.mock('@/infrastructure/solid/catalog', () => ({
  resolveCatalogUri: (profile: unknown, storageRoot: unknown) => mockResolveCatalogUri(profile, storageRoot),
}));

vi.mock('../RequestsView-file/RequestsList', () => ({
  RequestsList: () => <div data-testid="requests-list" />,
}));

import { RequestsView } from '../RequestsView-file/RequestsView';

describe('RequestsView', () => {
  beforeEach(() => {
    mockSession.current = { webId: 'https://owner.example/profile/card#me' };
    mockDriveState.current = { storageRootUri: 'https://owner.example/' };
    mockUseProfileFacts.mockReset();
    mockUseProfileFacts.mockReturnValue(OWNER_FACTS);
    mockResolveCatalogUri.mockReset();
    mockResolveCatalogUri.mockReturnValue(
      'https://owner.example/my-solid-app/catalog.ttl',
    );
  });

  it('renders the RequestsList once storage and catalog are resolved', () => {
    render(<RequestsView />);
    expect(screen.getByTestId('requests-list')).toBeInTheDocument();
  });

  it("resolves the catalog from the signed-in user's own profile facts and the discovered storage root", () => {
    render(<RequestsView />);
    expect(mockUseProfileFacts).toHaveBeenCalledWith('https://owner.example/profile/card#me');
    expect(mockResolveCatalogUri).toHaveBeenCalledWith(OWNER_FACTS, 'https://owner.example/');
  });

  it('shows the connecting placeholder while storage root is unknown', () => {
    mockDriveState.current = { storageRootUri: undefined };
    render(<RequestsView />);
    expect(screen.queryByTestId('requests-list')).not.toBeInTheDocument();
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
  });

  it('shows the connecting placeholder while catalog URI is unknown', () => {
    mockResolveCatalogUri.mockReturnValue(null);
    render(<RequestsView />);
    expect(screen.queryByTestId('requests-list')).not.toBeInTheDocument();
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
  });
});
