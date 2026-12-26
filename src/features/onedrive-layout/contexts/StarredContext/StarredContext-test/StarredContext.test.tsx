import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { StarRecord } from '@/infrastructure/solid/starredItems';

const mockFetch = vi.fn();
const auth = { session: { webId: 'https://alice.example/profile/card#me' as string | undefined }, fetch: mockFetch };
vi.mock('@ldo/solid-react', () => ({ useSolidAuth: () => auth }));

const mockShowError = vi.fn();
vi.mock('@/shared/contexts/NotificationContext', () => ({
  useNotifications: () => ({ showError: mockShowError, showSuccess: vi.fn() }),
}));

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, options: { name: string; defaultValue: string }) =>
    options.defaultValue.replace('{{name}}', options.name),
}));

const mockReadStars = vi.fn();
const mockStarItem = vi.fn();
const mockUnstarItem = vi.fn();
vi.mock('@/infrastructure/solid/starredItems', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/solid/starredItems')>()),
  readStars: (...args: unknown[]) => mockReadStars(...args),
  starItem: (...args: unknown[]) => mockStarItem(...args),
  unstarItem: (...args: unknown[]) => mockUnstarItem(...args),
}));

import { StarredProvider, useStarred } from '../index';
import { __resetStarredVersionForTests, notifyStarsChanged } from '@/shared/hooks/useStarredVersion';

const ROOT = 'https://alice.example/';
const DOCUMENT = 'https://alice.example/my-solid-app/starred.ttl';
const REPORT = 'https://alice.example/my-solid-app/report.pdf/';
const PHOTOS = 'https://alice.example/photos/';

const star = (itemUri: string, created = '2026-12-01T10:00:00.000Z'): StarRecord => ({ itemUri, created });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The provider's props; a test may change them and rerender. */
let providerProps: { storageRootUri: string | undefined; catalogUri: string | undefined };

const renderStarred = (storageRootUri: string | undefined) => {
  providerProps = { storageRootUri, catalogUri: storageRootUri ? `${storageRootUri}my-solid-app/catalog.ttl` : undefined };
  const wrapper = ({ children }: { children: ReactNode }) => <StarredProvider {...providerProps}>{children}</StarredProvider>;
  return renderHook(() => useStarred(), { wrapper });
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetStarredVersionForTests();
  auth.session.webId = 'https://alice.example/profile/card#me';
  mockReadStars.mockResolvedValue([]);
  mockStarItem.mockResolvedValue(undefined);
  mockUnstarItem.mockResolvedValue(undefined);
});

describe('useStarred outside a provider', () => {
  it('has no stars and refuses to star', async () => {
    const { result } = renderHook(() => useStarred());
    expect(result.current.enabled).toBe(false);
    expect(result.current.isStarred(REPORT)).toBe(false);
    expect(result.current.canStar(REPORT)).toBe(false);
    expect(() => result.current.reportError('x')).not.toThrow();
    await expect(result.current.setStarred(REPORT, true, 'Report')).resolves.toBe(false);
  });
});

describe('StarredProvider', () => {
  it('stays off and reads nothing while the storage root or the user is unknown', async () => {
    const { result } = renderStarred(undefined);
    expect(result.current.enabled).toBe(false);
    expect(result.current.canStar(REPORT)).toBe(false);
    await expect(result.current.setStarred(REPORT, true, 'Report')).resolves.toBe(false);
    expect(mockReadStars).not.toHaveBeenCalled();

    auth.session.webId = undefined;
    const signedOut = renderStarred(ROOT);
    expect(signedOut.result.current.enabled).toBe(false);
    expect(mockReadStars).not.toHaveBeenCalled();
  });

  it('reads the starred document of the user and answers for every spelling of an address', async () => {
    mockReadStars.mockResolvedValue([star(REPORT)]);
    const { result } = renderStarred(ROOT);
    expect(result.current.loaded).toBe(false);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(mockReadStars).toHaveBeenCalledWith(DOCUMENT, mockFetch);
    expect(result.current.enabled).toBe(true);
    expect(result.current.stars).toEqual([star(REPORT)]);
    expect(result.current.isStarred(REPORT)).toBe(true);
    expect(result.current.isStarred('https://ALICE.example/my-solid-app/report.pdf/')).toBe(true);
    expect(result.current.isStarred(PHOTOS)).toBe(false);
    expect(result.current.canStar(PHOTOS)).toBe(true);
    expect(result.current.canStar('javascript:alert(1)')).toBe(false);
    expect(result.current.storageRootUri).toBe(ROOT);
    expect(result.current.catalogUri).toBe(`${ROOT}my-solid-app/catalog.ttl`);
    expect(result.current.webId).toBe('https://alice.example/profile/card#me');
    expect(result.current.solidFetch).toBe(mockFetch);
    result.current.reportError('Something failed');
    expect(mockShowError).toHaveBeenCalledWith('Something failed');
  });

  it('keeps the stars it has when a later read fails, and says that the read failed', async () => {
    mockReadStars.mockResolvedValueOnce([star(REPORT)]).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.isStarred(REPORT)).toBe(true));
    act(() => notifyStarsChanged());
    await waitFor(() => expect(result.current.readFailed).toBe(true));
    expect(result.current.isStarred(REPORT)).toBe(true);
    expect(result.current.loaded).toBe(true);
  });

  it('counts a first read that fails as loaded, with no stars', async () => {
    mockReadStars.mockRejectedValue(new Error('offline'));
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.readFailed).toBe(true));
    expect(result.current.loaded).toBe(true);
    expect(result.current.stars).toEqual([]);
  });

  it('reads again when the tab gets the focus back or becomes visible', async () => {
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(mockReadStars).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(mockReadStars).toHaveBeenCalledTimes(2));
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    visibility.mockReturnValue('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(mockReadStars).toHaveBeenCalledTimes(3));
    visibility.mockRestore();
  });

  it('shows a star at once, writes it as the user, and keeps it after the write', async () => {
    const write = deferred<void>();
    mockStarItem.mockReturnValue(write.promise);
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let outcome: Promise<boolean> = Promise.resolve(false);
    act(() => {
      outcome = result.current.setStarred(PHOTOS, true, 'photos');
    });
    expect(result.current.isStarred(PHOTOS)).toBe(true);
    expect(mockStarItem).toHaveBeenCalledWith(
      expect.objectContaining({
        documentUri: DOCUMENT,
        itemUri: PHOTOS,
        ownerWebId: 'https://alice.example/profile/card#me',
        fetch: mockFetch,
      }),
    );

    // The read that follows the write has not caught up yet: the star stays.
    mockReadStars.mockReturnValue(new Promise(() => undefined));
    await act(async () => {
      write.resolve();
      await expect(outcome).resolves.toBe(true);
    });
    expect(result.current.isStarred(PHOTOS)).toBe(true);
    expect(mockShowError).not.toHaveBeenCalled();
  });

  it('takes a star back and names the item when it cannot be written', async () => {
    mockStarItem.mockRejectedValue(new Error('403'));
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => {
      await expect(result.current.setStarred(PHOTOS, true, 'photos')).resolves.toBe(false);
    });
    expect(result.current.isStarred(PHOTOS)).toBe(false);
    expect(mockShowError).toHaveBeenCalledWith('Could not add "photos" to Starred');
  });

  it('removes a star at once, and puts it back when the removal fails', async () => {
    mockReadStars.mockResolvedValue([star(REPORT)]);
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.isStarred(REPORT)).toBe(true));

    await act(async () => {
      await expect(result.current.setStarred(REPORT, false, 'Report')).resolves.toBe(true);
    });
    expect(mockUnstarItem).toHaveBeenCalledWith({ documentUri: DOCUMENT, itemUri: REPORT, fetch: mockFetch });
    mockReadStars.mockResolvedValue([star(REPORT)]);
    await waitFor(() => expect(result.current.isStarred(REPORT)).toBe(true));

    mockUnstarItem.mockRejectedValue(new Error('offline'));
    const write = deferred<void>();
    mockUnstarItem.mockReturnValueOnce(write.promise);
    let outcome: Promise<boolean> = Promise.resolve(true);
    act(() => {
      outcome = result.current.setStarred(REPORT, false, 'Report');
    });
    expect(result.current.isStarred(REPORT)).toBe(false);
    await act(async () => {
      write.reject(new Error('offline'));
      await expect(outcome).resolves.toBe(false);
    });
    expect(result.current.isStarred(REPORT)).toBe(true);
    expect(mockShowError).toHaveBeenCalledWith('Could not remove "Report" from Starred');
  });

  it('keeps the earlier date of an item that was starred already', async () => {
    mockReadStars.mockResolvedValue([star(REPORT, '2026-01-01T00:00:00.000Z')]);
    const write = deferred<void>();
    mockStarItem.mockReturnValue(write.promise);
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => {
      void result.current.setStarred(REPORT, true, 'Report');
    });
    expect(result.current.stars).toEqual([star(REPORT, '2026-01-01T00:00:00.000Z')]);
    await act(async () => write.resolve());
  });

  it('refuses an address that cannot be starred, without writing', async () => {
    const { result } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await expect(result.current.setStarred('javascript:alert(1)', true, 'x')).resolves.toBe(false);
    expect(mockStarItem).not.toHaveBeenCalled();
  });

  it('never shows the stars of another storage while that storage is read', async () => {
    mockReadStars.mockResolvedValueOnce([star(REPORT)]);
    const { result, rerender } = renderStarred(ROOT);
    await waitFor(() => expect(result.current.isStarred(REPORT)).toBe(true));
    mockReadStars.mockReturnValue(new Promise(() => undefined));
    providerProps = { storageRootUri: 'https://bob.example/', catalogUri: 'https://bob.example/my-solid-app/catalog.ttl' };
    rerender();
    expect(result.current.loaded).toBe(false);
    expect(result.current.isStarred(REPORT)).toBe(false);
  });

  it('ignores a read that ends after the provider is gone', async () => {
    const read = deferred<StarRecord[]>();
    mockReadStars.mockReturnValue(read.promise);
    const { unmount } = render(
      <StarredProvider storageRootUri={ROOT} catalogUri={undefined}>
        <span />
      </StarredProvider>,
    );
    unmount();
    await act(async () => read.resolve([star(REPORT)]));
    const failing = deferred<StarRecord[]>();
    mockReadStars.mockReturnValue(failing.promise);
    const second = render(
      <StarredProvider storageRootUri={ROOT} catalogUri={undefined}>
        <span />
      </StarredProvider>,
    );
    second.unmount();
    await act(async () => failing.reject(new Error('late')));
  });
});
