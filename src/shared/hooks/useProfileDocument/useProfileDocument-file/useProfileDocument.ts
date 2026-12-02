/**
 * @packageDocumentation
 * The one way React code loads a Solid profile: under the name
 * `useProfileFacts` reads it from.
 *
 * @remarks
 * LDO stores a fetched document in a graph named after the string it was
 * loaded under. For a document that is a container it keeps that string
 * as given, fragment included, so `useResource("https://alice.example/#me")`
 * fills the graph `https://alice.example/#me`, while the profile reader
 * looks in the graph of the document, `https://alice.example/`. Loading
 * every profile through this hook makes the two names the same string for
 * every WebID: with or without fragment, with a query, with a document
 * that is a container.
 */

import { useResource } from "@ldo/solid-react";
// The same function `profileDocumentUri` and `readProfileFacts` are built on.
import { documentUriOf } from "@/infrastructure/solid/ownStatements";

interface UseProfileDocumentOptions {
  /** Keep the document up to date through the server's notifications. */
  subscribe?: boolean;
}

/**
 * Loads the profile document of `webId` into the LDO dataset and returns
 * its LDO resource, as `useResource` does.
 *
 * @param webId - The WebID whose profile to load, the signed-in user's or
 * anyone else's; nothing is loaded while it is missing or is not an
 * `http(s)` URL
 * @param options - Pass `subscribe: true` to follow changes made elsewhere
 *
 * @public
 */
export function useProfileDocument(webId: string | undefined | null, options?: UseProfileDocumentOptions) {
  const documentUri = webId ? documentUriOf(webId) : undefined;
  return useResource(documentUri, options);
}
