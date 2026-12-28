import { describe, expect, it, vi } from "vitest";
import * as fc from "fast-check";
import {
  getCandidateSharedCatalogUris,
  getAppContainerUri,
  getLegacySharedCatalogUris,
  getSharedCatalogFileName,
  getSharedCatalogUri,
  hasAccess,
  isSharedCatalogFile,
  normalizeShareCatalogId,
  sharedCatalogKey,
  toContainerUri,
} from '../sharedCatalog-file/sharedCatalog';

/** Reads a {@link sharedCatalogKey} back into the WebID, to show that no two WebIDs share a key. */
function decodeKey(key: string): string {
  const bytes: number[] = [];
  for (let index = 0; index < key.length; index += 1) {
    if (key[index] === "_") {
      bytes.push(parseInt(key.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(key.charCodeAt(index));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const APP = "https://alice.example/my-solid-app/";

// ─── normalizeShareCatalogId ───────────────────────────────────────────────────

describe("normalizeShareCatalogId", () => {
  it("strips the WebID fragment", () => {
    expect(normalizeShareCatalogId("https://bob.example/profile/card#me")).toBe("https://bob.example/profile/card");
  });

  it("returns the value unchanged when there is no fragment", () => {
    expect(normalizeShareCatalogId("https://bob.example/profile/card")).toBe("https://bob.example/profile/card");
  });

  it("trims leading/trailing whitespace", () => {
    expect(normalizeShareCatalogId("  https://bob.example/profile/card#me  ")).toBe("https://bob.example/profile/card");
  });
});

// ─── getAppContainerUri ────────────────────────────────────────────────────────

describe("getAppContainerUri", () => {
  it("appends the app container path to the storage root", () => {
    const result = getAppContainerUri("https://alice.example/");
    expect(result).toContain("https://alice.example/");
    expect(result.length).toBeGreaterThan("https://alice.example/".length);
  });
});

// ─── sharedCatalogKey ──────────────────────────────────────────────────────────

describe("sharedCatalogKey", () => {
  it("keeps lower-case letters, digits, dots and hyphens, and escapes every other byte", () => {
    expect(sharedCatalogKey("https://bob.example/profile/card#me")).toBe(
      "https_3a_2f_2fbob.example_2fprofile_2fcard_23me"
    );
  });

  it("escapes upper-case letters, so a case-insensitive file system cannot merge two keys", () => {
    expect(sharedCatalogKey("https://pod.example/People/Alice#me")).toBe(
      "https_3a_2f_2fpod.example_2f_50eople_2f_41lice_23me"
    );
    expect(sharedCatalogKey("https://pod.example/People/Alice#me").toLowerCase()).not.toBe(
      sharedCatalogKey("https://pod.example/people/alice#me")
    );
  });

  it("escapes the escape character itself and non-ASCII characters byte by byte", () => {
    expect(sharedCatalogKey("https://pod.example/a_b/ü#me")).toBe(
      "https_3a_2f_2fpod.example_2fa_5fb_2f_c3_bc_23me"
    );
  });

  it("ignores surrounding white space", () => {
    expect(sharedCatalogKey("  https://bob.example/profile/card#me  ")).toBe(
      sharedCatalogKey("https://bob.example/profile/card#me")
    );
  });

  it("gives agents described in one document different keys", () => {
    expect(sharedCatalogKey("https://pod.example/profile/card#me")).not.toBe(
      sharedCatalogKey("https://pod.example/profile/card#bot")
    );
    expect(sharedCatalogKey("https://pod.example/profile/card#me")).not.toBe(
      sharedCatalogKey("https://pod.example/profile/card")
    );
  });

  it("can be read back into the WebID, so no two WebIDs share a key", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme" }), (webId) => {
        expect(decodeKey(sharedCatalogKey(webId))).toBe(webId.trim());
      })
    );
  });

  it("holds only characters that need no percent-encoding in a URL path segment", () => {
    fc.assert(
      fc.property(fc.webUrl({ withFragments: true, withQueryParameters: true }), (webId) => {
        const key = sharedCatalogKey(webId);
        expect(key).toMatch(/^[a-z0-9._-]*$/);
        expect(encodeURIComponent(key)).toBe(key);
      })
    );
  });
});

// ─── getSharedCatalogFileName ──────────────────────────────────────────────────

describe("getSharedCatalogFileName", () => {
  it("keeps the fragment, so agents described in one document get different catalogs", () => {
    expect(getSharedCatalogFileName("https://bob.example/profile/card#me")).not.toBe(
      getSharedCatalogFileName("https://bob.example/profile/card#bot")
    );
  });

  it("is .shared-, the key of the full WebID, and .ttl", () => {
    expect(getSharedCatalogFileName("https://bob.example/profile/card#me")).toBe(
      ".shared-https_3a_2f_2fbob.example_2fprofile_2fcard_23me.ttl"
    );
  });

  it("produces a .ttl filename", () => {
    expect(getSharedCatalogFileName("https://bob.example/profile/card#me")).toMatch(/\.ttl$/);
  });
});

// ─── getSharedCatalogUri ───────────────────────────────────────────────────────

describe("getSharedCatalogUri", () => {
  it("creates a hidden manifest inside the app container", () => {
    expect(getSharedCatalogUri(APP, "https://bob.example/profile/card#me")).toBe(
      `${APP}.shared-https_3a_2f_2fbob.example_2fprofile_2fcard_23me.ttl`
    );
  });
});

// ─── getLegacySharedCatalogUris ────────────────────────────────────────────────

describe("getLegacySharedCatalogUris", () => {
  it("names the catalog after the WebID without and with its fragment, percent-encoded", () => {
    expect(getLegacySharedCatalogUris(APP, "https://bob.example/profile/card#me")).toEqual([
      `${APP}.shared-https%3A%2F%2Fbob.example%2Fprofile%2Fcard.ttl`,
      `${APP}.shared-https%3A%2F%2Fbob.example%2Fprofile%2Fcard%23me.ttl`,
    ]);
  });

  it("gives agents described in one document the same first name, the collision of #273", () => {
    expect(getLegacySharedCatalogUris(APP, "https://bob.example/profile/card#me")[0]).toBe(
      getLegacySharedCatalogUris(APP, "https://bob.example/profile/card#bot")[0]
    );
  });

  it("returns one name when the WebID has no fragment", () => {
    expect(getLegacySharedCatalogUris(APP, "https://bob.example/profile/card")).toEqual([
      `${APP}.shared-https%3A%2F%2Fbob.example%2Fprofile%2Fcard.ttl`,
    ]);
  });
});

// ─── getCandidateSharedCatalogUris ─────────────────────────────────────────────

describe("getCandidateSharedCatalogUris", () => {
  it("lists the current name first, then the names of earlier versions", () => {
    expect(getCandidateSharedCatalogUris(APP, "https://bob.example/profile/card#me")).toEqual([
      `${APP}.shared-https_3a_2f_2fbob.example_2fprofile_2fcard_23me.ttl`,
      `${APP}.shared-https%3A%2F%2Fbob.example%2Fprofile%2Fcard.ttl`,
      `${APP}.shared-https%3A%2F%2Fbob.example%2Fprofile%2Fcard%23me.ttl`,
    ]);
  });

  it("lists the current name and one earlier name when the WebID has no fragment", () => {
    expect(getCandidateSharedCatalogUris(APP, "https://bob.example/profile/card")).toEqual([
      `${APP}.shared-https_3a_2f_2fbob.example_2fprofile_2fcard.ttl`,
      `${APP}.shared-https%3A%2F%2Fbob.example%2Fprofile%2Fcard.ttl`,
    ]);
  });
});

// ─── isSharedCatalogFile ───────────────────────────────────────────────────────

describe("isSharedCatalogFile", () => {
  it("returns true for a filename starting with the shared catalog prefix and ending in .ttl", () => {
    const fileName = getSharedCatalogFileName("https://bob.example/profile/card#me");
    expect(isSharedCatalogFile(fileName)).toBe(true);
  });

  it("returns false for a regular catalog filename", () => {
    expect(isSharedCatalogFile("catalog.ttl")).toBe(false);
  });

  it("returns false for a shared-prefix file without .ttl extension", () => {
    expect(isSharedCatalogFile(".shared-something.json")).toBe(false);
  });

  it("returns false for an empty string", () => {
    expect(isSharedCatalogFile("")).toBe(false);
  });
});

// ─── toContainerUri ────────────────────────────────────────────────────────────

describe("toContainerUri", () => {
  it("strips index.ttl from the end of a catalog entry URI", () => {
    expect(toContainerUri("https://pod.example/my-app/photo/index.ttl")).toBe(
      "https://pod.example/my-app/photo/"
    );
  });

  it("returns container URIs unchanged", () => {
    expect(toContainerUri("https://pod.example/my-app/photo/")).toBe(
      "https://pod.example/my-app/photo/"
    );
  });

  it("strips the final path segment for legacy entries that point at the binary directly", () => {
    expect(toContainerUri("https://pod.example/my-app/photo/photo.jpg")).toBe(
      "https://pod.example/my-app/photo/"
    );
  });

  it("returns the input unchanged when there is no slash to anchor on", () => {
    expect(toContainerUri("noslash")).toBe("noslash");
  });
});

// ─── hasAccess ─────────────────────────────────────────────────────────────────

describe("hasAccess", () => {
  const makeFetch = (status: number) =>
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
    })) as unknown as typeof fetch;

  it("returns true when HEAD returns 200", async () => {
    expect(await hasAccess("https://pod.example/container/", makeFetch(200))).toBe(true);
  });

  it("returns false when HEAD returns 403", async () => {
    expect(await hasAccess("https://pod.example/container/", makeFetch(403))).toBe(false);
  });

  it("returns false when HEAD returns 404", async () => {
    expect(await hasAccess("https://pod.example/container/", makeFetch(404))).toBe(false);
  });

  it("returns false when fetch throws a network error", async () => {
    const errorFetch = vi.fn(async () => { throw new Error("network error"); }) as unknown as typeof fetch;
    expect(await hasAccess("https://pod.example/container/", errorFetch)).toBe(false);
  });
});
