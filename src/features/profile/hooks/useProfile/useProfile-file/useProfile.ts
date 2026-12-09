/**
 * @packageDocumentation
 * Manages the current user's Solid profile fields.
 */

import { useState } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { useProfileDocument } from "@/shared/hooks/useProfileDocument";
import { profileStorageRoot } from "@/infrastructure/solid/profileFacts";
import { isLoadable, isReloadable } from "@/infrastructure/solid/resourceGuards";
import { saveProfileFields, ensureProfileDocType } from "@/infrastructure/solid/profile";
import type { ProfileFields } from "@/types";

interface UseProfileReturn {
  name: string;
  imgUrl: string;
  displayName: string;
  isLoading: boolean;
  isUploadingAvatar: boolean;
  setName: (value: string) => void;
  setImgUrl: (value: string) => void;
  save: (original: ProfileFields) => Promise<void>;
  uploadAvatar: (file: File) => Promise<void>;
  reload: () => Promise<void>;
}

interface UseProfileOptions {
  suspendSync?: boolean;
}

/** Sentinel for "no profile synced yet", distinct from a real `undefined` profile. */
const NOT_YET_SYNCED = Symbol("not-yet-synced");

/**
 * Provides read/write access to the logged-in user's profile.
 *
 * @public
 */
export function useProfile({ suspendSync = false }: UseProfileOptions = {}): UseProfileReturn {
  const { session, fetch: solidFetch } = useSolidAuth();
  // Subscribe to profile changes so name, avatar, contacts edits made
  // elsewhere flow back into the UI without a manual reload.
  const webIdResource = useProfileDocument(session.webId, { subscribe: true });
  const profile = useProfileFacts(session.webId);
  const [name, setName] = useState("");
  const [imgUrl, setImgUrl] = useState("");
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [syncedProfile, setSyncedProfile] = useState<typeof profile | typeof NOT_YET_SYNCED>(NOT_YET_SYNCED);

  if (!suspendSync && profile && profile !== syncedProfile) {
    setSyncedProfile(profile);
    setName(profile.name ?? "");
    setImgUrl(profile.img ?? "");
  }

  const isLoading = isLoadable(webIdResource) && webIdResource.isLoading();
  const displayName = profile?.name ?? profile?.fn ?? "";

  const save = async (original: ProfileFields) => {
    if (!session.webId) return;
    await saveProfileFields(session.webId, original, { name, imgUrl }, solidFetch);
    await ensureProfileDocType(session.webId, solidFetch).catch(() => {});
    if (isReloadable(webIdResource)) await webIdResource.reload();
  };

  const uploadAvatar = async (file: File) => {
    if (!session.webId) return;
    // The avatar goes to the storage the user's own profile document
    // names, never to one another loaded document claims for the user.
    const storageRoot =
      profileStorageRoot(profile) ??
      session.webId.replace(/\/profile\/card.*/, "/");
    /* v8 ignore next */
    const ext = file.name.split(".").pop() ?? "jpg";
    const avatarUri = `${storageRoot}public/avatar.${ext}`;
    setIsUploadingAvatar(true);
    try {
      const res = await solidFetch(avatarUri, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      setImgUrl(avatarUri);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const reload = async () => {
    if (isReloadable(webIdResource)) await webIdResource.reload();
  };

  return { name, imgUrl, displayName, isLoading, isUploadingAvatar, setName, setImgUrl, save, uploadAvatar, reload };
}
