/**
 * Reads the signed-in user's Solid profile and returns the WebID list of
 * agents they `foaf:knows`. Lifted out of `useDriveInitialization` so the
 * drive-bootstrap hook stays focused on storage/navigation concerns.
 *
 * @packageDocumentation
 */

import { useMemo } from 'react';
import { useSolidAuth } from '@ldo/solid-react';
import { useProfileFacts } from '@/shared/hooks/useProfileFacts';
import { useProfileDocument } from '@/shared/hooks/useProfileDocument';

/**
 * Returns the list of contact WebIDs from the current session profile.
 * The list is empty until the profile resolves. Memoised so repeated
 * renders with an unchanged contact list return the same array reference.
 *
 * Subscribes to the profile document so that a foaf:knows added in another
 * tab, or by another component on this page, is reflected here without a
 * full reload.
 *
 * Only the user's own profile document counts: a `foaf:knows` that some
 * other loaded document states about the user does not make a contact.
 *
 * @public
 */
export function useContacts(): string[] {
  const { session } = useSolidAuth();
  // Force a fetch + subscription on the signed-in profile so a freshly
  // added contact triggers a re-render of every consumer.
  void useProfileDocument(session.webId, { subscribe: true });
  const profile = useProfileFacts(session.webId);

  // `profile` is a new object whenever a fact changes, so it is the only
  // dependency needed.
  return useMemo(() => [...(profile?.knows ?? [])], [profile]);
}
