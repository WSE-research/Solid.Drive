import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockUseSolidAuth = vi.fn();
const mockUseProfileFacts = vi.fn();
const mockUseDriveInitialization = vi.fn();
const mockResolveCatalogUri = vi.fn();
const mockProvider = vi.fn();

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => mockUseSolidAuth(),
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (...args: unknown[]) => mockUseProfileFacts(...args),
}));

vi.mock('@/features/file-explorer/hooks/useDriveInitialization', () => ({
  useDriveInitialization: () => mockUseDriveInitialization(),
}));

vi.mock('@/infrastructure/solid/catalog', () => ({
  resolveCatalogUri: (...args: unknown[]) => mockResolveCatalogUri(...args),
}));

vi.mock('@/features/profile/contexts/RequestNotificationsContext', () => ({
  RequestNotificationsProvider: (props: { children: React.ReactNode }) => {
    mockProvider(props);
    return <div data-testid="provider">{props.children}</div>;
  },
}));

import { RequestNotificationsGate } from '../RequestNotificationsGate-file/RequestNotificationsGate';

describe('RequestNotificationsGate', () => {
  beforeEach(() => {
    mockProvider.mockClear();
    mockUseProfileFacts.mockReset();
    mockUseProfileFacts.mockReturnValue(undefined);
    mockResolveCatalogUri.mockReset();
    mockUseDriveInitialization.mockReturnValue({ storageRootUri: undefined });
    mockResolveCatalogUri.mockReturnValue(undefined);
  });

  it('passes children through when the user is logged out', () => {
    mockUseSolidAuth.mockReturnValue({ session: { isActive: false, webId: undefined } });
    render(
      <RequestNotificationsGate>
        <div data-testid="child" />
      </RequestNotificationsGate>,
    );
    expect(screen.getByTestId('child')).toBeInTheDocument();
    expect(mockProvider).not.toHaveBeenCalled();
  });

  it('mounts the provider once the user has a known WebID', () => {
    mockUseSolidAuth.mockReturnValue({
      session: { isActive: true, webId: 'https://alice.example/profile/card#me' },
    });
    mockUseDriveInitialization.mockReturnValue({ storageRootUri: 'https://alice.example/' });
    mockResolveCatalogUri.mockReturnValue('https://alice.example/catalog.ttl');
    render(
      <RequestNotificationsGate>
        <div data-testid="child" />
      </RequestNotificationsGate>,
    );
    expect(screen.getByTestId('child')).toBeInTheDocument();
    expect(mockProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerWebId: 'https://alice.example/profile/card#me',
        storageRoot: 'https://alice.example/',
        catalogUri: 'https://alice.example/catalog.ttl',
      }),
    );
  });

  it("resolves the catalog from the signed-in user's own profile facts and the discovered storage root", () => {
    const ownFacts = {
      webId: 'https://alice.example/profile/card#me',
      documentUri: 'https://alice.example/profile/card',
      knows: [],
      storage: [],
      catalog: 'https://alice.example/my-catalog.ttl',
    };
    mockUseSolidAuth.mockReturnValue({
      session: { isActive: true, webId: 'https://alice.example/profile/card#me' },
    });
    mockUseProfileFacts.mockReturnValue(ownFacts);
    mockUseDriveInitialization.mockReturnValue({ storageRootUri: 'https://alice.example/' });
    render(
      <RequestNotificationsGate>
        <div data-testid="child" />
      </RequestNotificationsGate>,
    );
    expect(mockUseProfileFacts).toHaveBeenCalledWith('https://alice.example/profile/card#me');
    expect(mockResolveCatalogUri).toHaveBeenCalledWith(ownFacts, 'https://alice.example/');
  });

  it('mounts the provider with empty strings while storage and catalog are still loading', () => {
    mockUseSolidAuth.mockReturnValue({
      session: { isActive: true, webId: 'https://alice.example/profile/card#me' },
    });
    render(
      <RequestNotificationsGate>
        <div data-testid="child" />
      </RequestNotificationsGate>,
    );
    expect(mockProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        storageRoot: '',
        catalogUri: '',
      }),
    );
  });
});
