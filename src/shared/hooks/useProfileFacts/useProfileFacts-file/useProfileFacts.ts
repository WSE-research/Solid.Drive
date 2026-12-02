/**
 * @packageDocumentation
 * The one way React code reads a Solid profile: the facts a WebID's own
 * profile document states about it.
 *
 * @remarks
 * Use this hook instead of `useSubject(SolidProfileShapeType, webId)`.
 * LDO's subject proxies merge every loaded document, so another person's
 * document could add a catalog link, a storage root, a contact, or a name
 * to the signed-in user (or to any contact). This hook reads only the
 * graph of the WebID's own document. The lint rule in `eslint.config.js`
 * and `tests/integration/profile-read-guard.test.ts` keep the profile shape
 * type from being imported anywhere.
 */

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useLdo } from "@ldo/solid-react";
import { DataFactory } from "n3";
import { profileDocumentUri, readProfileFacts } from "@/infrastructure/solid/profileFacts";
import type { ProfileFacts } from "@/infrastructure/solid/profileFacts";

export type { ProfileFacts };

const { namedNode } = DataFactory;

type ProfileDataset = ReturnType<typeof useLdo>["dataset"];

/** Snapshot for "no WebID": no facts to read. */
const NO_FACTS = "";

/**
 * The hook instances that read one profile document, behind a single
 * dataset listener. A profile is read in many components at once (every
 * file card reads its owner's), and the dataset warns of a leak beyond ten
 * listeners per event.
 *
 * @internal
 */
interface ProfileChannel {
  readonly subscribers: Set<() => void>;
  readonly detach: () => void;
}

const channelsByDataset = new WeakMap<ProfileDataset, Map<string, ProfileChannel>>();

/**
 * Calls `onChange` whenever the graph of the profile document changes.
 * Only statements in that graph can change the facts, so that is the only
 * change listened for.
 *
 * @internal
 */
function subscribeToDocument(
  dataset: ProfileDataset,
  documentUri: string,
  onChange: () => void,
): () => void {
  const channels = channelsByDataset.get(dataset) ?? new Map<string, ProfileChannel>();
  channelsByDataset.set(dataset, channels);

  let channel = channels.get(documentUri);
  if (!channel) {
    const subscribers = new Set<() => void>();
    const documentGraph: [null, null, null, ReturnType<typeof namedNode>] = [null, null, null, namedNode(documentUri)];
    const notifyAll = () => [...subscribers].forEach((notify) => notify());
    dataset.on(documentGraph, notifyAll);
    channel = { subscribers, detach: () => dataset.off(documentGraph, notifyAll) };
    channels.set(documentUri, channel);
  }

  const joined = channel;
  joined.subscribers.add(onChange);
  return () => {
    joined.subscribers.delete(onChange);
    if (joined.subscribers.size === 0 && channels.get(documentUri) === joined) {
      joined.detach();
      channels.delete(documentUri);
    }
  };
}

/**
 * Returns what the profile document of `webId` states about `webId`, and
 * re-renders when those statements change.
 *
 * @remarks
 * The hook only reads; loading the document stays with the caller, who
 * does it with `useProfileDocument(webId)`. That hook loads the document
 * under the name this one reads; a plain `useResource(webId)` does not for
 * every WebID. The returned object keeps its identity until a fact
 * changes, so it is safe as a dependency of `useMemo` and `useEffect`.
 *
 * @param webId - The WebID to read, the signed-in user's or a contact's
 * @returns The facts, with empty lists until the document is loaded, or
 * undefined when `webId` is missing or is not an `http(s)` URL
 *
 * @public
 */
export function useProfileFacts(webId: string | undefined | null): ProfileFacts | undefined {
  const { dataset } = useLdo();

  const subscribe = useCallback(
    (onChange: () => void) => {
      const documentUri = webId ? profileDocumentUri(webId) : undefined;
      if (!documentUri) return () => {};
      return subscribeToDocument(dataset, documentUri, onChange);
    },
    [dataset, webId],
  );

  // The snapshot is a string, so a reload that removes and re-adds the
  // same statements yields an equal snapshot and no new object.
  const getSnapshot = useCallback(() => {
    const facts = readProfileFacts(dataset, webId);
    return facts ? JSON.stringify(facts) : NO_FACTS;
  }, [dataset, webId]);

  const snapshot = useSyncExternalStore(subscribe, getSnapshot);

  return useMemo(
    () => (snapshot === NO_FACTS ? undefined : (JSON.parse(snapshot) as ProfileFacts)),
    [snapshot],
  );
}
