import { describe, it, expect } from "vitest";
import { isInsideStorage, segmentsBelowStorage } from "../storageScope-file/storageScope";

const ROOT = "https://pod.example/alice/";

describe("isInsideStorage", () => {
  it("accepts the storage root itself", () => {
    expect(isInsideStorage(ROOT, ROOT)).toBe(true);
  });

  it("accepts a resource and a container below the root", () => {
    expect(isInsideStorage("https://pod.example/alice/catalog.ttl", ROOT)).toBe(true);
    expect(isInsideStorage("https://pod.example/alice/my-solid-app/photos/", ROOT)).toBe(true);
  });

  it("treats a root given without a trailing slash as a container", () => {
    expect(isInsideStorage("https://pod.example/alice/catalog.ttl", "https://pod.example/alice")).toBe(true);
    expect(isInsideStorage("https://pod.example/alice-other/catalog.ttl", "https://pod.example/alice")).toBe(false);
  });

  it("accepts a root at the origin", () => {
    expect(isInsideStorage("https://pod.example/catalog.ttl", "https://pod.example/")).toBe(true);
    expect(isInsideStorage("https://pod.example/catalog.ttl", "https://pod.example")).toBe(true);
  });

  it("ignores query and fragment of the candidate", () => {
    expect(isInsideStorage("https://pod.example/alice/catalog.ttl?v=1#it", ROOT)).toBe(true);
  });

  it("rejects another origin", () => {
    expect(isInsideStorage("https://evil.example/alice/catalog.ttl", ROOT)).toBe(false);
    expect(isInsideStorage("http://pod.example/alice/catalog.ttl", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example:8443/alice/catalog.ttl", ROOT)).toBe(false);
  });

  it("rejects a host that only starts with the storage's host", () => {
    expect(isInsideStorage("https://pod.example.evil.example/alice/x", "https://pod.example")).toBe(false);
    expect(isInsideStorage("https://pod.example@evil.example/alice/x", ROOT)).toBe(false);
  });

  it("rejects a sibling whose name starts with the root's name", () => {
    expect(isInsideStorage("https://pod.example/alice2/catalog.ttl", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice", ROOT)).toBe(false);
  });

  it("rejects a path that leaves the root through dot segments", () => {
    expect(isInsideStorage("https://pod.example/alice/../bob/", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice/x/../../bob/catalog.ttl", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice/%2e%2e/bob/", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice/.%2E/bob/", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice\\..\\bob/", ROOT)).toBe(false);
  });

  it("accepts a path whose dot segments stay inside the root", () => {
    expect(isInsideStorage("https://pod.example/alice/x/../catalog.ttl", ROOT)).toBe(true);
    expect(isInsideStorage("https://pod.example/alice/./catalog.ttl", ROOT)).toBe(true);
  });

  it("compares scheme, host and default port in normalised form", () => {
    expect(isInsideStorage("HTTPS://POD.example:443/alice/catalog.ttl", ROOT)).toBe(true);
  });

  it("compares the path case-sensitively", () => {
    expect(isInsideStorage("https://pod.example/Alice/catalog.ttl", ROOT)).toBe(false);
  });

  it("rejects addresses that carry a user name or password", () => {
    expect(isInsideStorage("https://user:secret@pod.example/alice/catalog.ttl", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice/catalog.ttl", "https://user@pod.example/alice/")).toBe(false);
  });

  it("rejects anything that is not an http(s) URL", () => {
    expect(isInsideStorage("javascript:alert(1)", ROOT)).toBe(false);
    expect(isInsideStorage("file:///alice/catalog.ttl", "file:///alice/")).toBe(false);
    expect(isInsideStorage("/alice/catalog.ttl", ROOT)).toBe(false);
    expect(isInsideStorage("", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice/catalog.ttl", "not a url")).toBe(false);
  });

  it("accepts http on the same origin, as used by a local development server", () => {
    expect(isInsideStorage("http://localhost:3001/peach/catalog.ttl", "http://localhost:3001/peach/")).toBe(true);
  });

  it("rejects a host that differs by a trailing dot, another port, or its punycode look-alike", () => {
    expect(isInsideStorage("https://pod.example./alice/x", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example:444/alice/x", ROOT)).toBe(false);
    expect(isInsideStorage("https://xn--pod-example/alice/x", ROOT)).toBe(false);
  });

  it("rejects a backslash that moves the storage's host into the user part or the path", () => {
    expect(isInsideStorage("https://pod.example\\@evil.example/alice/x", ROOT)).toBe(false);
    expect(isInsideStorage("https://evil.example\\@pod.example/alice/x", ROOT)).toBe(false);
  });

  it("rejects a tab or line break that hides a dot segment", () => {
    expect(isInsideStorage("https://pod.example/alice/\t../bob/", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/alice/.\n./bob/", ROOT)).toBe(false);
  });

  it("rejects a path that reaches the root's name only through an extra slash or an encoded letter", () => {
    expect(isInsideStorage("https://pod.example//alice/x", ROOT)).toBe(false);
    expect(isInsideStorage("https://pod.example/%61lice/x", ROOT)).toBe(false);
  });

  it("keeps a double slash below the root inside the root", () => {
    expect(isInsideStorage("https://pod.example/alice//evil.example/x", ROOT)).toBe(true);
  });

  it("normalises the storage root as well", () => {
    expect(isInsideStorage("https://pod.example/alice/x", "https://pod.example/alice/#frag")).toBe(true);
    expect(isInsideStorage("https://pod.example/alice/x", "https://pod.example/alice?x")).toBe(true);
    expect(isInsideStorage("https://pod.example/bob/x", "https://pod.example/alice/../")).toBe(true);
  });

  // Known limit, kept visible: the URL parser does not decode `%2f`, and
  // `..;` is an ordinary segment to it, so these stay below the root's path.
  // They leave the root only on a server that decodes them before it
  // resolves dot segments; such a server is at fault itself.
  it("counts a path as inside when only an encoded slash or a `..;` segment would lead out", () => {
    expect(isInsideStorage("https://pod.example/alice/..%2f..%2fbob/x", ROOT)).toBe(true);
    expect(isInsideStorage("https://pod.example/alice/%2e%2e%2fbob/x", ROOT)).toBe(true);
    expect(isInsideStorage("https://pod.example/alice/x/..;/..;/bob", ROOT)).toBe(true);
  });
});

describe("segmentsBelowStorage", () => {
  it("returns the path segments between the storage root and a resource", () => {
    expect(segmentsBelowStorage(`${ROOT}photos/beach.jpg`, ROOT)).toEqual(["photos", "beach.jpg"]);
  });

  it("omits the empty segment of a trailing slash, returning an empty list for the root itself", () => {
    expect(segmentsBelowStorage(`${ROOT}photos/`, ROOT)).toEqual(["photos"]);
    expect(segmentsBelowStorage(ROOT, ROOT)).toEqual([]);
  });

  it("returns undefined for the storage root written without its trailing slash", () => {
    expect(segmentsBelowStorage("https://pod.example/alice", ROOT)).toBeUndefined();
    expect(isInsideStorage("https://pod.example/alice", ROOT)).toBe(false);
  });

  it("decodes percent-encoded characters in each path segment", () => {
    expect(segmentsBelowStorage(`${ROOT}%74rash/`, ROOT)).toEqual(["trash"]);
    expect(segmentsBelowStorage(`${ROOT}Notes%3A%20draft.txt`, ROOT)).toEqual(["Notes: draft.txt"]);
    expect(segmentsBelowStorage(`${ROOT}a%2Fb/`, ROOT)).toEqual(["a/b"]);
  });

  it("preserves path segments containing invalid percent-encoding", () => {
    expect(segmentsBelowStorage(`${ROOT}100%/`, ROOT)).toEqual(["100%"]);
  });

  it("decodes percent-encoded characters in the storage root path", () => {
    expect(segmentsBelowStorage(`${ROOT}inbox/`, "https://pod.example/%61lice")).toEqual(["inbox"]);
  });

  it("preserves empty segments within a path", () => {
    expect(segmentsBelowStorage(`${ROOT}inbox//`, ROOT)).toEqual(["inbox", ""]);
  });

  it("returns undefined for resources outside the storage root, URLs with credentials, or invalid URLs", () => {
    expect(segmentsBelowStorage("https://pod.example/bob/inbox/", ROOT)).toBeUndefined();
    expect(segmentsBelowStorage("https://pod.example/alice-other/", ROOT)).toBeUndefined();
    expect(segmentsBelowStorage(`${ROOT}../bob/`, ROOT)).toBeUndefined();
    expect(segmentsBelowStorage("http://pod.example/alice/inbox/", ROOT)).toBeUndefined();
    expect(segmentsBelowStorage("https://user:secret@pod.example/alice/inbox/", ROOT)).toBeUndefined();
    expect(segmentsBelowStorage("not a url", ROOT)).toBeUndefined();
  });
});
