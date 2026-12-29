/**
 * @packageDocumentation
 * Decides whether a URI lies inside a Pod storage.
 *
 * The comparison runs on parsed URLs, so `..` segments, a default port,
 * or a host in another case cannot make an outside address look like an
 * inside one, the way a prefix test on the raw strings would.
 */

/**
 * Parses an `http(s)` URL that carries no user name or password.
 * The URL parser resolves dot segments, lower-cases scheme and host, and
 * drops a default port, which is the same normalisation `fetch` applies
 * before it sends a request.
 *
 * @internal
 */
function parseHttpUrl(uri: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.username || url.password) return undefined;
  return url;
}

/**
 * True when `candidate` is `storageRoot` itself or a resource below it.
 *
 * @remarks
 * Both addresses must be `http(s)` URLs of the same origin, and the
 * candidate's normalised path must start with the root's path, taken as a
 * container (with a trailing slash). Anything that cannot be parsed is
 * outside.
 *
 * @param candidate - The URI to test
 * @param storageRoot - The storage root the candidate must lie in
 *
 * @public
 */
export function isInsideStorage(candidate: string, storageRoot: string): boolean {
  const root = parseHttpUrl(storageRoot);
  const target = parseHttpUrl(candidate);
  if (!root || !target) return false;
  if (target.origin !== root.origin) return false;
  const rootPath = root.pathname.endsWith("/") ? root.pathname : `${root.pathname}/`;
  return target.pathname.startsWith(rootPath);
}

/**
 * The names on the path from `storageRoot` down to `candidate`, each
 * percent-decoded, without the empty name a container's address ends with.
 *
 * @remarks
 * Decoding makes two spellings of one address give the same names, as the
 * server reads them: `%74rash/` is `trash/`. A name that is not valid
 * percent-encoding is kept as written. The storage root is compared the
 * same way, so it may be spelled either way too.
 *
 * @returns The names, empty for the storage root itself, or undefined when
 * `candidate` is not inside the storage (see {@link isInsideStorage}).
 *
 * @public
 */
export function segmentsBelowStorage(candidate: string, storageRoot: string): string[] | undefined {
  const root = parseHttpUrl(storageRoot);
  const target = parseHttpUrl(candidate);
  if (!root || !target || target.origin !== root.origin) return undefined;
  const rootSegments = decodedSegments(root.pathname.endsWith("/") ? root.pathname : `${root.pathname}/`).slice(0, -1);
  const targetSegments = decodedSegments(target.pathname);
  const isBelowRoot = rootSegments.every((segment, index) => targetSegments[index] === segment);
  if (!isBelowRoot || targetSegments.length <= rootSegments.length) return undefined;
  const below = targetSegments.slice(rootSegments.length);
  return below.at(-1) === "" ? below.slice(0, -1) : below;
}

/** @internal */
function decodedSegments(pathname: string): string[] {
  return pathname.split("/").map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}
