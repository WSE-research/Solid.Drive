import { describe, it, expect, beforeEach } from "vitest";
import { Parser as N3Parser } from "n3";
import {
  __resetStarredItemsForTests,
  canBeStarred,
  forgetStarsOfDeletedItem,
  getStarredDocumentUri,
  isStarredDocumentUri,
  readStars,
  starItem,
  starKey,
  starsFromQuads,
  StarredDocumentNotPrivateError,
  StarredDocumentReadError,
  unstarItem,
} from "../starredItems-file/starredItems";
import { createFakePod } from "./fakePod";

const ROOT = "https://alice.example/";
const DOC = "https://alice.example/my-solid-app/starred.ttl";
const ACL = `${DOC}.acl`;
const OWNER = "https://alice.example/profile/card#me";
const REPORT = "https://alice.example/documents/report/";
const PHOTO = "https://alice.example/documents/photo/";
const BOOKM = "http://www.w3.org/2002/01/bookmark#";
const NOW = new Date("2026-12-26T10:00:00.000Z");

const PREFIXES = `@prefix bookm: <${BOOKM}> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;

const star = (id: string, item: string, created = "2026-12-01T09:00:00Z") =>
  `<#${id}> a bookm:Bookmark ; bookm:recalls <${item}> ; dcterms:created "${created}"^^xsd:dateTime .\n`;

const OWNER_ONLY_ACL = `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
<#owner> a acl:Authorization ; acl:agent <${OWNER}> ; acl:accessTo <${DOC}> ; acl:mode acl:Read, acl:Write, acl:Control .`;

beforeEach(() => {
  __resetStarredItemsForTests();
});

describe("the starred document's address", () => {
  it("is starred.ttl in the app container of the storage root", () => {
    expect(getStarredDocumentUri(ROOT)).toBe(DOC);
  });

  it("is recognized by its exact address, in any spelling of the host", () => {
    expect(isStarredDocumentUri(DOC, ROOT)).toBe(true);
    expect(isStarredDocumentUri("https://ALICE.example:443/my-solid-app/starred.ttl", ROOT)).toBe(true);
  });

  it("is not a file called starred.ttl anywhere else", () => {
    expect(isStarredDocumentUri("https://alice.example/documents/starred.ttl", ROOT)).toBe(false);
    expect(isStarredDocumentUri("https://bob.example/my-solid-app/starred.ttl", ROOT)).toBe(false);
  });
});

describe("starKey and canBeStarred", () => {
  it("puts an address in normal form and leaves a non-URL as it is", () => {
    expect(starKey("https://Alice.Example:443/a/../b/")).toBe("https://alice.example/b/");
    expect(starKey("not a url")).toBe("not a url");
  });

  it("accepts only http(s) addresses that Turtle can carry", () => {
    expect(canBeStarred(REPORT)).toBe(true);
    expect(canBeStarred("https://alice.example/a b/")).toBe(false);
    expect(canBeStarred("https://alice.example/x> <#evil")).toBe(false);
    expect(canBeStarred("urn:uuid:1")).toBe(false);
  });
});

describe("starsFromQuads", () => {
  const parse = (body: string) => new N3Parser({ baseIRI: DOC }).parse(PREFIXES + body);

  it("reads every bookmark with the item it recalls and when it was starred", () => {
    const stars = starsFromQuads(parse(star("a", REPORT, "2026-12-01T09:00:00Z") + star("b", PHOTO, "2026-12-02T09:00:00Z")));
    expect(stars).toEqual([
      { itemUri: REPORT, created: "2026-12-01T09:00:00.000Z" },
      { itemUri: PHOTO, created: "2026-12-02T09:00:00.000Z" },
    ]);
  });

  it("lists an item once when two bookmarks recall it, with the earlier time", () => {
    const stars = starsFromQuads(parse(star("a", REPORT, "2026-12-03T09:00:00Z") + star("b", REPORT, "2026-12-01T09:00:00Z")));
    expect(stars).toEqual([{ itemUri: REPORT, created: "2026-12-01T09:00:00.000Z" }]);
  });

  it("ignores what is no bookmark, a recall of a literal, and a time that is no date", () => {
    const stars = starsFromQuads(
      parse(
        `<#x> bookm:recalls <${PHOTO}> .\n` +
          `<#y> a bookm:Bookmark ; bookm:recalls "${REPORT}" .\n` +
          `<#z> a bookm:Bookmark ; bookm:recalls <${REPORT}> ; dcterms:created "yesterday" .\n`,
      ),
    );
    expect(stars).toEqual([{ itemUri: REPORT, created: undefined }]);
  });
});

describe("readStars", () => {
  it("holds no stars while the document does not exist", async () => {
    const pod = createFakePod();
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([]);
  });

  it("reads the stars of the document", async () => {
    const pod = createFakePod();
    pod.put(DOC, PREFIXES + star("a", REPORT));
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([{ itemUri: REPORT, created: "2026-12-01T09:00:00.000Z" }]);
  });

  it("throws when the server answers with another error, instead of reporting no stars", async () => {
    const pod = createFakePod({ intercept: () => new Response(null, { status: 503, statusText: "Unavailable" }) });
    await expect(readStars(DOC, pod.fetch)).rejects.toBeInstanceOf(StarredDocumentReadError);
  });

  it("throws for a document that is not valid Turtle or not Turtle at all", async () => {
    const pod = createFakePod();
    pod.put(DOC, "this is {{ not turtle");
    await expect(readStars(DOC, pod.fetch)).rejects.toThrow();
    const jsonLd = createFakePod({
      intercept: () => new Response("{}", { status: 200, headers: { "Content-Type": "application/ld+json" } }),
    });
    await expect(readStars(DOC, jsonLd.fetch)).rejects.toThrow(/not as Turtle/);
  });
});

describe("starItem", () => {
  it("creates the document empty, gives it an owner-only access rule, and only then writes the star", async () => {
    const pod = createFakePod();
    await starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });

    const writes = pod.requests.filter((request) => request.method === "PUT" || request.method === "PATCH");
    expect(writes.map((request) => `${request.method} ${request.url}`)).toEqual([`PUT ${DOC}`, `PUT ${ACL}`, `PATCH ${DOC}`]);
    expect(writes[0].headers["If-None-Match"]).toBe("*");
    expect(writes[0].body).toBe("");

    // The access rule names the owner and nobody else, for this document only.
    const acl = pod.statements(ACL).join("\n");
    expect(acl).toContain(`<${OWNER}>`);
    expect(acl).toContain("<http://www.w3.org/ns/auth/acl#Read>");
    expect(acl).toContain("<http://www.w3.org/ns/auth/acl#Write>");
    expect(acl).toContain("<http://www.w3.org/ns/auth/acl#Control>");
    expect(acl).toContain(`<http://www.w3.org/ns/auth/acl#accessTo> <${DOC}>`);
    expect(acl).not.toContain("acl#default");
    expect(acl).not.toContain("agentClass");
    expect(pod.statements(ACL).filter((line) => line.includes("acl#agent>"))).toHaveLength(1);

    const statements = pod.statements(DOC).join("\n");
    const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(statements).toMatch(
      new RegExp(`${literally(`<${DOC}#star-`)}[0-9a-f-]+${literally(`> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <${BOOKM}Bookmark>`)}`),
    );
    expect(statements).toContain(`<${BOOKM}recalls> <${REPORT}>`);
    expect(statements).toContain(`"2026-12-26T10:00:00.000Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>`);
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([{ itemUri: REPORT, created: NOW.toISOString() }]);
  });

  it("keeps the access rule of an existing document and every statement it does not know", async () => {
    const pod = createFakePod();
    pod.put(DOC, `${PREFIXES}<#note> <http://purl.org/dc/terms/title> "My stars" .\n${star("a", PHOTO)}`);
    pod.put(ACL, OWNER_ONLY_ACL);
    const aclBefore = pod.documents.get(ACL)!.body;

    await starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });

    expect(pod.documents.get(ACL)!.body).toBe(aclBefore);
    expect(pod.requests.some((request) => request.method === "PUT" && request.url === ACL)).toBe(false);
    expect(pod.statements(DOC).join("\n")).toContain('"My stars"');
    const stars = await readStars(DOC, pod.fetch);
    expect(stars.map((record) => record.itemUri).sort()).toEqual([PHOTO, REPORT].sort());
  });

  it("gives an existing document without an access rule of its own one before writing the star", async () => {
    const pod = createFakePod();
    pod.put(DOC, "");
    await starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });
    const writes = pod.requests.filter((request) => request.method === "PUT" || request.method === "PATCH");
    expect(writes.map((request) => `${request.method} ${request.url}`)).toEqual([`PUT ${DOC}`, `PUT ${ACL}`, `PATCH ${DOC}`]);
  });

  it("adds no second bookmark for an item that is starred already", async () => {
    const pod = createFakePod();
    await starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });
    await starItem({ documentUri: DOC, itemUri: "https://ALICE.example/documents/report/", ownerWebId: OWNER, fetch: pod.fetch });
    expect(pod.statements(DOC).filter((line) => line.includes("recalls"))).toHaveLength(1);
    // The document was made private once in this session.
    expect(pod.requests.filter((request) => request.method === "PUT" && request.url === ACL)).toHaveLength(1);
  });

  it("refuses an address that Turtle cannot carry, without a request", async () => {
    const pod = createFakePod();
    await expect(
      starItem({ documentUri: DOC, itemUri: "https://alice.example/x> <#evil", ownerWebId: OWNER, fetch: pod.fetch }),
    ).rejects.toThrow(/Cannot star/);
    expect(pod.requests).toHaveLength(0);
  });

  it("writes no star when the server announces no access rule for the document", async () => {
    const pod = createFakePod({ aclLink: false });
    await expect(
      starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch }),
    ).rejects.toBeInstanceOf(StarredDocumentNotPrivateError);
    expect(pod.statements(DOC)).toEqual([]);
    expect(pod.requests.some((request) => request.method === "PATCH")).toBe(false);
  });

  it("makes the document private again when it disappeared after it was made private", async () => {
    let deleteOnce = true;
    const pod = createFakePod({
      intercept: (request, fake) => {
        // Another app deletes the document right after this tab made it private.
        if (deleteOnce && request.method === "GET" && request.url === DOC) {
          deleteOnce = false;
          fake.documents.delete(DOC);
          fake.documents.delete(ACL);
        }
        return undefined;
      },
    });
    await starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });
    const writes = pod.requests.filter((request) => request.method === "PUT" || request.method === "PATCH");
    expect(writes.map((request) => `${request.method} ${request.url}`)).toEqual([
      `PUT ${DOC}`,
      `PUT ${ACL}`,
      `PUT ${DOC}`,
      `PUT ${ACL}`,
      `PATCH ${DOC}`,
    ]);
    expect(pod.statements(ACL).join("\n")).toContain(OWNER);
  });

  it("fails when the document keeps disappearing, rather than create it with the star in it", async () => {
    const pod = createFakePod({
      intercept: (request, fake) => {
        if (request.method === "GET" && request.url === DOC) fake.documents.delete(DOC);
        return undefined;
      },
    });
    await expect(starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch })).rejects.toThrow(/disappeared/);
    expect(pod.requests.some((request) => request.method === "PATCH")).toBe(false);
  });

  it("does not lose a star another tab wrote in between, on a server without N3 Patch", async () => {
    let otherTabWrites = true;
    const pod = createFakePod({
      n3Patch: false,
      intercept: (request, fake) => {
        // Another tab stars the photo between this tab's read and its write.
        if (otherTabWrites && request.method === "PUT" && request.url === DOC && request.headers["If-Match"]) {
          otherTabWrites = false;
          fake.put(DOC, PREFIXES + star("other", PHOTO));
        }
        return undefined;
      },
    });
    pod.put(DOC, "");
    pod.put(ACL, OWNER_ONLY_ACL);

    await starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });

    // The first conditional PUT was refused with 412 and the write was retried on the new version.
    expect(pod.requests.filter((request) => request.method === "PUT" && request.url === DOC && request.headers["If-Match"])).toHaveLength(2);
    const stars = await readStars(DOC, pod.fetch);
    expect(stars.map((record) => record.itemUri).sort()).toEqual([PHOTO, REPORT].sort());
  });

  it("reports a write the server refuses", async () => {
    const pod = createFakePod({
      intercept: (request) => (request.method === "PATCH" ? new Response(null, { status: 500, statusText: "Boom" }) : undefined),
    });
    await expect(starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch })).rejects.toThrow(/500/);
  });

  it("lands a star and an unstar of the same item in the order they were made", async () => {
    const pod = createFakePod();
    const starring = starItem({ documentUri: DOC, itemUri: REPORT, ownerWebId: OWNER, fetch: pod.fetch, now: NOW });
    const unstarring = unstarItem({ documentUri: DOC, itemUri: REPORT, fetch: pod.fetch });
    await Promise.all([starring, unstarring]);
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([]);
  });
});

describe("unstarItem", () => {
  it("removes the item's bookmark and keeps the other stars and unknown statements", async () => {
    const pod = createFakePod();
    pod.put(DOC, `${PREFIXES}<#note> <http://purl.org/dc/terms/title> "My stars" .\n${star("a", REPORT)}${star("b", PHOTO)}`);
    await unstarItem({ documentUri: DOC, itemUri: REPORT, fetch: pod.fetch });
    const statements = pod.statements(DOC).join("\n");
    expect(statements).not.toContain(`#a>`);
    expect(statements).toContain('"My stars"');
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([{ itemUri: PHOTO, created: "2026-12-01T09:00:00.000Z" }]);
  });

  it("keeps a bookmark that also recalls another item, without the removed recall", async () => {
    const pod = createFakePod();
    pod.put(DOC, `${PREFIXES}<#both> a bookm:Bookmark ; bookm:recalls <${REPORT}>, <${PHOTO}> .\n`);
    await unstarItem({ documentUri: DOC, itemUri: REPORT, fetch: pod.fetch });
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([{ itemUri: PHOTO, created: undefined }]);
  });

  it("writes nothing when the document does not exist or does not star the item", async () => {
    const pod = createFakePod();
    await unstarItem({ documentUri: DOC, itemUri: REPORT, fetch: pod.fetch });
    pod.put(DOC, PREFIXES + star("b", PHOTO));
    await unstarItem({ documentUri: DOC, itemUri: REPORT, fetch: pod.fetch });
    expect(pod.requests.filter((request) => request.method !== "GET")).toHaveLength(0);
  });

  it("re-reads and settles when another tab removed the same star in between", async () => {
    let otherTabUnstars = true;
    const pod = createFakePod({
      intercept: (request, fake) => {
        if (otherTabUnstars && request.method === "PATCH") {
          otherTabUnstars = false;
          fake.put(DOC, PREFIXES + star("b", PHOTO));
        }
        return undefined;
      },
    });
    pod.put(DOC, PREFIXES + star("a", REPORT) + star("b", PHOTO));
    await unstarItem({ documentUri: DOC, itemUri: REPORT, fetch: pod.fetch });
    // The first patch failed with 409; the second read found nothing left to remove.
    expect(pod.requests.filter((request) => request.method === "PATCH")).toHaveLength(1);
    await expect(readStars(DOC, pod.fetch)).resolves.toEqual([{ itemUri: PHOTO, created: "2026-12-01T09:00:00.000Z" }]);
  });
});

describe("forgetStarsOfDeletedItem", () => {
  const FOLDER = "https://alice.example/projects/";
  const INSIDE = "https://alice.example/projects/plan/";
  const SIBLING = "https://alice.example/projects-old/";
  const RECREATED = "https://alice.example/projects/again/";
  const UNSURE = "https://alice.example/projects/unsure/";

  it("removes the stars of a deleted folder and of what was in it, once the Pod says they are gone", async () => {
    const pod = createFakePod({
      intercept: (request) => {
        if (request.method !== "HEAD") return undefined;
        if (request.url === RECREATED) return new Response(null, { status: 200 });
        if (request.url === UNSURE) return new Response(null, { status: 503 });
        return undefined;
      },
    });
    pod.put(DOC, PREFIXES + star("f", FOLDER) + star("i", INSIDE) + star("s", SIBLING) + star("r", RECREATED) + star("u", UNSURE));

    const forgotten = await forgetStarsOfDeletedItem({ documentUri: DOC, itemUri: FOLDER, fetch: pod.fetch });

    expect(forgotten.sort()).toEqual([FOLDER, INSIDE].sort());
    const left = (await readStars(DOC, pod.fetch)).map((record) => record.itemUri).sort();
    expect(left).toEqual([RECREATED, SIBLING, UNSURE].sort());
    // The sibling with a similar name was never even checked.
    expect(pod.requests.some((request) => request.method === "HEAD" && request.url === SIBLING)).toBe(false);
  });

  it("removes the star of a deleted file and keeps it when the check cannot reach the Pod", async () => {
    const FILE = "https://alice.example/notes.txt";
    const gone = createFakePod();
    gone.put(DOC, PREFIXES + star("n", FILE));
    await expect(forgetStarsOfDeletedItem({ documentUri: DOC, itemUri: FILE, fetch: gone.fetch })).resolves.toEqual([FILE]);
    await expect(readStars(DOC, gone.fetch)).resolves.toEqual([]);

    const offline = createFakePod({
      intercept: (request) => {
        if (request.method === "HEAD") throw new TypeError("Failed to fetch");
        return undefined;
      },
    });
    offline.put(DOC, PREFIXES + star("n", FILE));
    await expect(forgetStarsOfDeletedItem({ documentUri: DOC, itemUri: FILE, fetch: offline.fetch })).resolves.toEqual([]);
    await expect(readStars(DOC, offline.fetch)).resolves.toHaveLength(1);
  });

  it("does nothing when no star is affected", async () => {
    const pod = createFakePod();
    await expect(forgetStarsOfDeletedItem({ documentUri: DOC, itemUri: FOLDER, fetch: pod.fetch })).resolves.toEqual([]);
    pod.put(DOC, PREFIXES + star("s", SIBLING));
    await expect(forgetStarsOfDeletedItem({ documentUri: DOC, itemUri: FOLDER, fetch: pod.fetch })).resolves.toEqual([]);
    expect(pod.requests.filter((request) => request.method !== "GET")).toHaveLength(0);
  });
});
