/**
 * @packageDocumentation
 * Manages the user's foaf:knows contact list.
 */

import { useState } from "react";
import { useSolidAuth } from "@ldo/solid-react";
import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { useProfileDocument } from "@/shared/hooks/useProfileDocument";
import { isReloadable } from "@/infrastructure/solid/resourceGuards";
import { addContact as addProfileContact, removeContact as removeProfileContact } from "@/infrastructure/solid/profile";

interface UseContactsReturn {
  contacts: string[];
  addContact: (webId: string) => Promise<void>;
  removeContact: (webId: string) => Promise<void>;
  isAdding: boolean;
}

/** Sentinel for "no profile synced yet", distinct from a real `undefined` profile. */
const NOT_YET_SYNCED = Symbol("not-yet-synced");

/**
 * Reads and modifies the foaf:knows triples in a user's profile.
 *
 * @remarks
 * The list is read from the profile document of `ownerWebId` only; a
 * `foaf:knows` that another loaded document states about the owner is
 * not a contact.
 *
 * @param ownerWebId - WebID of the profile to manage
 *
 * @public
 */
export function useContacts(ownerWebId: string): UseContactsReturn {
  const { fetch: solidFetch } = useSolidAuth();
  // Subscribe so an added or removed foaf:knows from another tab or
  // device is picked up without a reload.
  const webIdResource = useProfileDocument(ownerWebId, { subscribe: true });
  const profile = useProfileFacts(ownerWebId);
  const [contacts, setContacts] = useState<string[]>([]);
  const [isAdding, setIsAdding] = useState(false);
 
  const [syncedProfile, setSyncedProfile] = useState<typeof profile | typeof NOT_YET_SYNCED>(NOT_YET_SYNCED);

  if (profile && profile !== syncedProfile) {
    setSyncedProfile(profile);
    setContacts([...profile.knows]);
  }

  const addContact = async (webId: string) => {
    const trimmed = webId.trim();
    if (contacts.includes(trimmed)) {
      throw new Error("This contact is already in your list.");
    }
    setIsAdding(true);
    try {
      await addProfileContact(ownerWebId, trimmed, solidFetch);
      setContacts((prev) => [...prev, trimmed]);
      if (isReloadable(webIdResource)) webIdResource.reload();
    } finally {
      setIsAdding(false);
    }
  };

  const removeContact = async (webId: string) => {
    await removeProfileContact(ownerWebId, webId, solidFetch);
    setContacts((prev) => prev.filter((contactWebId) => contactWebId !== webId));
    if (isReloadable(webIdResource)) webIdResource.reload();
  };

  return { contacts, addContact, removeContact, isAdding };
}
