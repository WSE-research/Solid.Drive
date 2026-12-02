/**
 * Resolves a requester's Solid profile (display name, avatar URL, and
 * loading state) from a WebID.
 *
 * Centralises the LDO-resource + profile-facts boilerplate that the
 * request-related UI surfaces (bell dropdown, toast, OneDrive card,
 * classic panel row) used to duplicate inline.
 *
 * A requester is whoever an inbox message names, so this hook loads a
 * document chosen by a stranger. Name and avatar are read from that
 * document about its own WebID only (`useProfileFacts`).
 *
 * @packageDocumentation
 */

import { useResource } from "@ldo/solid-react";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import type { ProfileFacts } from "@/shared/hooks/useProfileFacts";
import { isLoadable } from "@/infrastructure/solid/resourceGuards";
import { getProfileDisplayName } from "@/shared/utils";

/**
 * Return value of {@link useRequesterProfile}.
 *
 * @public
 */
export interface UseRequesterProfileResult {
  profile: ProfileFacts | undefined;
  profileLoading: boolean;
  displayName: string;
  avatarUrl: string | undefined;
}

const getProfileDocUri = (webId: string): string => webId.split("#")[0];

/**
 * Subscribes to a WebID's profile document and exposes the bits the
 * request UI needs.
 *
 * @public
 */
export const useRequesterProfile = (webId: string): UseRequesterProfileResult => {
  const profileResource = useResource(getProfileDocUri(webId));
  const profile = useProfileFacts(webId);
  const profileLoading = isLoadable(profileResource) && profileResource.isLoading();
  const displayName = getProfileDisplayName(profile, webId);
  const avatarUrl = profile?.img;
  return { profile, profileLoading, displayName, avatarUrl };
};
