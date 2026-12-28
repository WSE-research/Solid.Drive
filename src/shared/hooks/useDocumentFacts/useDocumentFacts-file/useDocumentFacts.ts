/**
 * @packageDocumentation
 * Keeps a component up to date with what a resource's own document says
 * about that resource in the LDO dataset.
 *
 * @remarks
 * The shared machinery of `useProfileFacts` and `useFileMetadata`: both
 * read a plain snapshot through a reader built on `ownStatementsOf` and
 * must re-render when the document changes. Use those two hooks in
 * components; use this one to add a reader for another kind of resource.
 */

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useLdo } from "@ldo/solid-react";
import { DataFactory } from "n3";
import type { DatasetCore } from "@rdfjs/types";
import { ownGraphUrisOf } from "@/infrastructure/solid/ownStatements";

const { namedNode } = DataFactory;

type LdoDataset = ReturnType<typeof useLdo>["dataset"];

/**
 * Reads the facts about one resource from the dataset. Must be built on
 * `ownStatementsOf`, and must return plain JSON data.
 *
 * @public
 */
export type DocumentFactsReader<Facts> = (dataset: DatasetCore, resourceUri: string) => Facts | undefined;

/** Snapshot for "nothing to read". */
const NO_FACTS = "";

/**
 * The hook instances that read one document graph, behind a single
 * dataset listener. A profile is read in many components at once (every
 * file card reads its owner's), and the dataset warns of a leak beyond ten
 * listeners per event.
 *
 * @internal
 */
interface GraphChannel {
  readonly subscribers: Set<() => void>;
  readonly detach: () => void;
}

const channelsByDataset = new WeakMap<LdoDataset, Map<string, GraphChannel>>();

/**
 * Calls `onChange` whenever the graph named `graphUri` changes.
 *
 * @internal
 */
function subscribeToGraph(dataset: LdoDataset, graphUri: string, onChange: () => void): () => void {
  const channels = channelsByDataset.get(dataset) ?? new Map<string, GraphChannel>();
  channelsByDataset.set(dataset, channels);

  let channel = channels.get(graphUri);
  if (!channel) {
    const subscribers = new Set<() => void>();
    const wholeGraph: [null, null, null, ReturnType<typeof namedNode>] = [null, null, null, namedNode(graphUri)];
    const notifyAll = () => [...subscribers].forEach((notify) => notify());
    dataset.on(wholeGraph, notifyAll);
    channel = { subscribers, detach: () => dataset.off(wholeGraph, notifyAll) };
    channels.set(graphUri, channel);
  }

  const joined = channel;
  joined.subscribers.add(onChange);
  return () => {
    joined.subscribers.delete(onChange);
    if (joined.subscribers.size === 0 && channels.get(graphUri) === joined) {
      joined.detach();
      channels.delete(graphUri);
    }
  };
}

/**
 * Returns what `read` finds about `resourceUri`, and re-renders when the
 * resource's own document changes in the dataset.
 *
 * @remarks
 * Only the graphs of the resource's own document can change the facts, so
 * those are the only changes listened for. The returned object keeps its
 * identity until a fact changes, also across a reload that removes and
 * re-adds the same statements, so it is safe as a dependency of `useMemo`
 * and `useEffect`. The hook only reads; loading the document stays with
 * the caller.
 *
 * @param resourceUri - The resource to read about; nothing is read while
 * it is missing
 * @param read - The reader; pass a function with a stable identity (a
 * module-level function), or every render subscribes anew
 *
 * @public
 */
export function useDocumentFacts<Facts>(
  resourceUri: string | undefined | null,
  read: DocumentFactsReader<Facts>,
): Facts | undefined {
  const { dataset } = useLdo();

  const subscribe = useCallback(
    (onChange: () => void) => {
      const unsubscribers = (resourceUri ? ownGraphUrisOf(resourceUri) : []).map((graphUri) =>
        subscribeToGraph(dataset, graphUri, onChange),
      );
      return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
    },
    [dataset, resourceUri],
  );

  // The snapshot is a string, so a reload that removes and re-adds the
  // same statements yields an equal snapshot and no new object.
  const getSnapshot = useCallback(() => {
    const facts = resourceUri ? read(dataset, resourceUri) : undefined;
    return facts === undefined ? NO_FACTS : JSON.stringify(facts);
  }, [dataset, resourceUri, read]);

  const snapshot = useSyncExternalStore(subscribe, getSnapshot);

  return useMemo(() => (snapshot === NO_FACTS ? undefined : (JSON.parse(snapshot) as Facts)), [snapshot]);
}
