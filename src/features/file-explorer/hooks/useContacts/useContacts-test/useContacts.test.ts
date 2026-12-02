import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const SESSION_WEB_ID = 'https://pod.example/profile/card#me';

let mockProfileOverride: { knows: string[] } | undefined = undefined;
const mockUseProfileFacts = vi.fn((webId: string | undefined) => {
  void webId;
  return mockProfileOverride;
});
const mockUseResource = vi.fn((uri: string | undefined, options?: { subscribe?: boolean }) => {
  void uri;
  void options;
  return undefined;
});

vi.mock('@ldo/solid-react', () => ({
  useSolidAuth: () => ({ session: { webId: SESSION_WEB_ID } }),
  useResource: (uri: string | undefined, options?: { subscribe?: boolean }) => mockUseResource(uri, options),
}));

vi.mock('@/shared/hooks/useProfileFacts', () => ({
  useProfileFacts: (webId: string | undefined) => mockUseProfileFacts(webId),
}));

import { useContacts } from '../useContacts-file/useContacts';

describe('useContacts', () => {
  beforeEach(() => {
    mockUseProfileFacts.mockClear();
    mockUseResource.mockClear();
    mockProfileOverride = {
      knows: ['https://alice.example/profile/card#me', 'https://bob.example/profile/card#me'],
    };
  });

  it("reads the contacts from the signed-in user's own profile facts and keeps the profile document subscribed", () => {
    renderHook(() => useContacts());
    expect(mockUseProfileFacts).toHaveBeenCalledWith(SESSION_WEB_ID);
    // Loaded under the document's own address (no fragment), the name the facts are read from.
    expect(mockUseResource).toHaveBeenCalledWith('https://pod.example/profile/card', { subscribe: true });
  });

  it('returns the WebID list from profile.knows', () => {
    const { result } = renderHook(() => useContacts());
    expect(result.current).toEqual([
      'https://alice.example/profile/card#me',
      'https://bob.example/profile/card#me',
    ]);
  });

  it('returns an empty list when the profile has not loaded yet', () => {
    mockProfileOverride = undefined;
    const { result } = renderHook(() => useContacts());
    expect(result.current).toEqual([]);
  });

  it('returns an empty list when the profile has no knows triples', () => {
    mockProfileOverride = { knows: [] };
    const { result } = renderHook(() => useContacts());
    expect(result.current).toEqual([]);
  });

  it('returns a stable reference between renders for the same profile', () => {
    const { result, rerender } = renderHook(() => useContacts());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('returns the new list when the profile facts change', () => {
    const { result, rerender } = renderHook(() => useContacts());
    mockProfileOverride = { knows: ['https://carol.example/profile/card#me'] };
    rerender();
    expect(result.current).toEqual(['https://carol.example/profile/card#me']);
  });
});
