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
 * and `tests/integration/merged-read-guard.test.ts` keep the profile shape
 * type from being imported anywhere.
 */

import { useDocumentFacts } from "@/shared/hooks/useDocumentFacts";
import { readProfileFacts } from "@/infrastructure/solid/profileFacts";
import type { ProfileFacts } from "@/infrastructure/solid/profileFacts";

export type { ProfileFacts };

/**
 * Returns what the profile document of `webId` states about `webId`, and
 * re-renders when those statements change.
 *
 * @remarks
 * The hook only reads; loading the document stays with the caller, who
 * does it with `useProfileDocument(webId)`. That hook loads the document
 * under the name this one reads. The returned object keeps its identity
 * until a fact changes, so it is safe as a dependency of `useMemo` and
 * `useEffect`.
 *
 * @param webId - The WebID to read, the signed-in user's or a contact's
 * @returns The facts, with empty lists until the document is loaded, or
 * undefined when `webId` is missing or is not an `http(s)` URL
 *
 * @public
 */
export function useProfileFacts(webId: string | undefined | null): ProfileFacts | undefined {
  return useDocumentFacts(webId, readProfileFacts);
}
