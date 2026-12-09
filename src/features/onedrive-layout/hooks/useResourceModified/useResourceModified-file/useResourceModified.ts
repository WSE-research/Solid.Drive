/**
 * Reads a resource's last-modified timestamp straight from its RDF
 * metadata. Solid servers describe each container and file with
 * `dcterms:modified` (and, on some servers, a POSIX `stat:mtime`), so a
 * bare folder can show a date without any catalog entry backing it.
 *
 * @packageDocumentation
 */

import { useLdo, useResource } from '@ldo/solid-react';
import { readResourceModified } from '@/infrastructure/solid/fileMetadata';

/**
 * Returns the last-modified ISO timestamp for a resource, read from the
 * resource's own RDF metadata. Triggers (and subscribes to) the fetch
 * via `useResource`, so the value fills in once the resource loads.
 * Returns undefined while loading or when the resource is undefined.
 *
 * @remarks
 * The date is the one the resource's own document states
 * (`readResourceModified`); what another loaded document says about the
 * resource is not used.
 *
 * @public
 */
export function useResourceModified(uri: string | undefined): string | undefined {
  useResource(uri);
  const { dataset } = useLdo();
  return readResourceModified(dataset, uri);
}
