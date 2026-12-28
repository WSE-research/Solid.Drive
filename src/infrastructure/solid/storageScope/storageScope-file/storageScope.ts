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
