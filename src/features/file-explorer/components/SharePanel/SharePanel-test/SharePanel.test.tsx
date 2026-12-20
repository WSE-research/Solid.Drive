import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SharePanel } from '../SharePanel-file/SharePanel';

const mockGrant = vi.fn();
const mockRevoke = vi.fn();
const mockLoadAcl = vi.fn();

let mockAclState = {
  refusal: null as string | null,
  shareRefusal: null as string | null,
  grantees: [] as string[],
  hasOtherRules: false,
  loading: false,
  error: null as string | null,
  isSaving: false,
  loadAcl: mockLoadAcl,
  grant: mockGrant,
  revoke: mockRevoke,
};

let mockSessionWebId: string | undefined = 'https://owner.example/profile/card#me';
let mockResourceLoading = false;
let mockProfileFactsByWebId: Record<string, { name?: string; fn?: string }> = {
  'https://alice.example/profile/card#me': { name: 'Alice' },
  'https://bob.example/profile/card#me': { name: 'Bob' },
};

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, options?: { reason?: string }) => (options?.reason ? `${key} [${options.reason}]` : key)],
}));

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: mockSessionWebId } }),
  useResource: () => ({ isLoading: () => mockResourceLoading }),
}));

// Each contact's name comes from the facts of that contact's own WebID.
vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (webId: string) => mockProfileFactsByWebId[webId],
}));

vi.mock('@/infrastructure/solid/resourceGuards', () => ({
  isLoadable: () => true,
}));

vi.mock('@/features/sharing/hooks/useAclManager', () => ({
  useAclManager: () => mockAclState,
}));

vi.mock('@/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/utils')>();
  return {
    ...actual,
    getInitial: (name: string) => name.charAt(0).toUpperCase(),
  };
});

const baseProps = {
  containerUri: 'https://pod.example/my-solid-app/files/doc/',
  catalogUri: 'https://pod.example/catalog.ttl',
  appContainerUri: 'https://pod.example/my-solid-app/',
  contacts: [
    'https://owner.example/profile/card#me',
    'https://alice.example/profile/card#me',
    'https://bob.example/profile/card#me',
  ],
  storageRootUri: 'https://pod.example/',
  sharedEntry: {
    metadataUri: 'https://pod.example/my-solid-app/files/doc/index.ttl',
    binaryUri: 'https://pod.example/my-solid-app/files/doc/file.pdf',
    classUri: 'http://schema.org/DigitalDocument',
    mediaType: 'application/pdf',
    byteSize: 1024,
    title: 'Test',
    description: 'Desc',
    modified: '2024-01-01',
  },
};

describe('SharePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionWebId = 'https://owner.example/profile/card#me';
    mockResourceLoading = false;
    mockProfileFactsByWebId = {
      'https://alice.example/profile/card#me': { name: 'Alice' },
      'https://bob.example/profile/card#me': { name: 'Bob' },
    };
    mockAclState = {
      refusal: null,
      shareRefusal: null,
      grantees: [],
      hasOtherRules: false,
      loading: false,
      error: null,
      isSaving: false,
      loadAcl: mockLoadAcl,
      grant: mockGrant,
      revoke: mockRevoke,
    };
  });

  it('says why an item that is no file or folder of the owner cannot be shared, and offers no contact', () => {
    mockAclState.refusal = 'profile';
    mockAclState.shareRefusal = 'profile';
    render(<SharePanel {...baseProps} />);
    expect(screen.getByRole('alert')).toHaveTextContent('catalogRowTarget.shareRefused [catalogRowTarget.profile]');
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('lists who can read a file whose container holds more than the file, offers Revoke and no contact, and says why', () => {
    mockAclState.shareRefusal = 'notOneFile';
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);

    expect(screen.getByRole('alert')).toHaveTextContent('catalogRowTarget.shareLimited [catalogRowTarget.notOneFile]');
    expect(screen.getByText('Alice')).toBeInTheDocument();
    fireEvent.click(screen.getByText('sharePanel.revoke'));
    expect(mockRevoke).toHaveBeenCalledWith('https://alice.example/profile/card#me');
    expect(screen.queryByText('Bob')).not.toBeInTheDocument();
    expect(screen.queryByText('sharePanel.shareWith')).not.toBeInTheDocument();
    expect(screen.queryByText('sharePanel.grant')).not.toBeInTheDocument();
  });

  it('calls loadAcl on mount to discover existing grantees', () => {
    render(<SharePanel {...baseProps} />);
    expect(mockLoadAcl).toHaveBeenCalled();
  });

  it('shows access management heading', () => {
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.access')).toBeInTheDocument();
  });

  it('shows loading access list message while ACL is loading', () => {
    mockAclState.loading = true;
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.loadingAccessList')).toBeInTheDocument();
  });

  it('shows ACL error message when loading fails', () => {
    mockAclState.error = 'Something went wrong';
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('shows translated error for "No ACL link header"', () => {
    mockAclState.error = 'No ACL link header found';
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.notSupported')).toBeInTheDocument();
  });

  it('shows "not shared" when no grantees', () => {
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.notShared')).toBeInTheDocument();
  });

  it('says that other access rules exist, and does not say "not shared", when someone may read through a rule Solid.drive did not write', () => {
    mockAclState.hasOtherRules = true;
    render(<SharePanel {...baseProps} />);
    expect(screen.getByRole('note')).toHaveTextContent('sharePanel.otherAccessRules');
    expect(screen.queryByText('sharePanel.notShared')).not.toBeInTheDocument();
    expect(screen.getByText('sharePanel.notSharedByApp')).toBeInTheDocument();
  });

  it('shows no note about other access rules when there are none', () => {
    render(<SharePanel {...baseProps} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('renders GranteeRow for each grantee with revoke button', () => {
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('sharePanel.revoke')).toBeInTheDocument();
  });

  it('revoke button calls revoke with webId', () => {
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    fireEvent.click(screen.getByText('sharePanel.revoke'));
    expect(mockRevoke).toHaveBeenCalledWith('https://alice.example/profile/card#me');
  });

  it('shows available contacts to grant access to (excluding owner and grantees)', () => {
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.shareWith')).toBeInTheDocument();
    expect(screen.getByText('sharePanel.grant')).toBeInTheDocument();
  });

  it('grant button calls grant with webId', () => {
    render(<SharePanel {...baseProps} />);
    const grantButtons = screen.getAllByText('sharePanel.grant');
    fireEvent.click(grantButtons[0]);
    expect(mockGrant).toHaveBeenCalled();
  });

  it('shows "all have access" when all contacts are grantees', () => {
    mockAclState.grantees = [
      'https://alice.example/profile/card#me',
      'https://bob.example/profile/card#me',
    ];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.allHaveAccess')).toBeInTheDocument();
  });

  it('shows "add contacts" when no non-owner contacts exist', () => {
    render(
      <SharePanel
        {...baseProps}
        contacts={['https://owner.example/profile/card#me']}
      />
    );
    expect(screen.getByText('sharePanel.addContacts')).toBeInTheDocument();
  });

  it('disables buttons when isSaving', () => {
    mockAclState.isSaving = true;
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.revoke')).toBeDisabled();
    const grantBtns = screen.queryAllByText('sharePanel.grant');
    grantBtns.forEach((btn) => expect(btn).toBeDisabled());
  });

  it('shows access mode label for grantees', () => {
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('sharePanel.accessMode')).toBeInTheDocument();
  });

  // --- Branch coverage additions ---

  it('returns null when ownerWebId is empty (session.webId is undefined)', () => {
    mockSessionWebId = undefined;
    const { container } = render(<SharePanel {...baseProps} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows spinner in GranteeRow when contact resource is loading', () => {
    mockResourceLoading = true;
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(document.querySelector('.avatar .spinner')).toBeInTheDocument();
    expect(screen.getAllByText('sharePanel.loading').length).toBeGreaterThan(0);
  });

  it('shows spinner in ContactPickerRow when contact resource is loading', () => {
    mockResourceLoading = true;
    render(<SharePanel {...baseProps} />);
    // Alice and Bob are available contacts → ContactPickerRow renders for each
    const spinners = document.querySelectorAll('.avatar .spinner');
    expect(spinners.length).toBeGreaterThan(0);
  });

  it('uses contact.name as display name when it is set', () => {
    mockProfileFactsByWebId = {
      'https://alice.example/profile/card#me': { name: 'Alice Name' },
    };
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('Alice Name')).toBeInTheDocument();
  });

  it('displays contact.fn fallback when contact.name is null', () => {
    mockProfileFactsByWebId = {
      'https://alice.example/profile/card#me': { fn: 'Alice FN' },
    };
    mockAclState.grantees = ['https://alice.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    expect(screen.getByText('Alice FN')).toBeInTheDocument();
  });

  it('uses webIdFallbackName when contact is null (both name and fn undefined)', () => {
    mockProfileFactsByWebId = {};
    mockAclState.grantees = ['https://unknown.example/profile/card#me'];
    render(<SharePanel {...baseProps} />);
    // host 'unknown.example' has only 2 parts → no subdomain to extract;
    // path is '/profile/card' → all scaffolding → fall back to the host.
    expect(screen.getByText('unknown.example')).toBeInTheDocument();
  });

  it('falls back to the host when subdomain and path are uninformative', () => {
    // host has a single label and path segments are all scaffolding
    // ('card' / 'profile'), so we fall back to the host itself.
    mockProfileFactsByWebId = {};
    const webId = 'https://profile/card#me';
    mockAclState.grantees = [webId];
    render(<SharePanel {...baseProps} contacts={[
      'https://owner.example/profile/card#me',
      webId,
    ]} />);
    expect(screen.getByText('profile')).toBeInTheDocument();
  });
});
