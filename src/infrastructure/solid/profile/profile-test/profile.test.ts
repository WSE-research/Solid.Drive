import { describe, it, expect, vi } from "vitest";
import { DataFactory, Parser, Store } from "n3";
import type { Quad, Term } from "n3";
import { readProfileFacts } from "@/infrastructure/solid/profileFacts";
import { addContact, ensureProfileDocType, removeContact, saveProfileFields } from '../profile-file/profile';

const WEB_ID = "https://alice.example/profile/card#me";
const PROFILE_DOC = "https://alice.example/profile/card";


describe("ensureProfileDocType", () => {
  it("PATCHes the profile document with N3 Patch format", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await ensureProfileDocType(WEB_ID, mockFetch);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(PROFILE_DOC);
    expect(init.method).toBe("PATCH");
    expect(init.headers["Content-Type"]).toBe("text/n3");
    expect(init.body).toContain("foaf:PersonalProfileDocument");
    expect(init.body).toContain("foaf:primaryTopic");
    expect(init.body).toContain("solid:InsertDeletePatch");
  });

  it("throws when the server returns an error", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 500, statusText: "Internal Server Error" });
    await expect(ensureProfileDocType(WEB_ID, mockFetch)).rejects.toThrow("500 Internal Server Error");
  });

  it("derives profile document URI by stripping the fragment", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await ensureProfileDocType("https://bob.example/profile/card#me", mockFetch);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe("https://bob.example/profile/card");
    expect(url).not.toContain("#");
  });
});


const EMPTY = { name: "", imgUrl: "" };

describe("saveProfileFields", () => {
  it("does nothing when both original and fields are empty", async () => {
    const mockFetch = vi.fn();
    await saveProfileFields(WEB_ID, EMPTY, EMPTY, mockFetch);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends a single N3 PATCH with inserts only when original is empty", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(WEB_ID, EMPTY, { name: "Alice", imgUrl: "" }, mockFetch);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(PROFILE_DOC);
    expect(init.method).toBe("PATCH");
    expect(init.headers["Content-Type"]).toBe("text/n3");
    expect(init.body).toContain("solid:inserts");
    expect(init.body).toContain('foaf:name "Alice"');
    expect(init.body).not.toContain("solid:deletes");
  });

  it("sends deletes and inserts when updating an existing name", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(
      WEB_ID,
      { name: "Aurora", imgUrl: "" },
      { name: "Parnian", imgUrl: "" },
      mockFetch
    );

    const { body } = mockFetch.mock.calls[0][1];
    expect(body).toContain("solid:deletes");
    expect(body).toContain('foaf:name "Aurora"');
    expect(body).toContain("solid:inserts");
    expect(body).toContain('foaf:name "Parnian"');
  });

  it("sends only deletes when clearing a field", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(
      WEB_ID,
      { name: "Aurora", imgUrl: "" },
      EMPTY,
      mockFetch
    );

    const { body } = mockFetch.mock.calls[0][1];
    expect(body).toContain("solid:deletes");
    expect(body).toContain('foaf:name "Aurora"');
    expect(body).not.toContain("solid:inserts");
  });

  it("throws when the server returns an error", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 501, statusText: "Not Implemented" });
    await expect(
      saveProfileFields(WEB_ID, EMPTY, { name: "Alice", imgUrl: "" }, mockFetch)
    ).rejects.toThrow("501 Not Implemented");
  });

  it("states the fields about the absolute WebID, not about <#me>", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(WEB_ID, EMPTY, { name: "Alice", imgUrl: "" }, mockFetch);

    const { body } = mockFetch.mock.calls[0][1];
    expect(body).toContain(`<${WEB_ID}>`);
    expect(body).not.toContain("<#me>");
  });

  it("includes foaf:img in solid:inserts when imgUrl is provided", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(
      WEB_ID,
      EMPTY,
      { name: "", imgUrl: "https://alice.example/photo.jpg" },
      mockFetch
    );
    const { body } = mockFetch.mock.calls[0][1];
    expect(body).toContain("solid:inserts");
    expect(body).toContain("foaf:img");
    expect(body).toContain("<https://alice.example/photo.jpg>");
  });

  it("includes foaf:img in solid:deletes when old imgUrl is replaced", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(
      WEB_ID,
      { name: "", imgUrl: "https://alice.example/old.jpg" },
      { name: "", imgUrl: "https://alice.example/new.jpg" },
      mockFetch
    );
    const { body } = mockFetch.mock.calls[0][1];
    expect(body).toContain("solid:deletes");
    expect(body).toContain("<https://alice.example/old.jpg>");
    expect(body).toContain("solid:inserts");
    expect(body).toContain("<https://alice.example/new.jpg>");
  });

  it("throws when imgUrl is not a valid http(s) URL", async () => {
    const mockFetch = vi.fn();
    await expect(
      saveProfileFields(WEB_ID, EMPTY, { name: "", imgUrl: "not-a-url" }, mockFetch)
    ).rejects.toThrow("Invalid image URL");
  });

  it("throws when webId is not a valid http(s) URL", async () => {
    const mockFetch = vi.fn();
    await expect(
      saveProfileFields("not-a-webid", EMPTY, { name: "Alice", imgUrl: "" }, mockFetch)
    ).rejects.toThrow("Invalid webId");
  });
});

// ─── addContact ────────────────────────────────────────────────────────────────

describe("addContact", () => {
  it("PATCHes the profile document with solid:inserts containing foaf:knows", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await addContact(WEB_ID, "https://bob.example/profile/card#me", mockFetch);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(PROFILE_DOC);
    expect(init.method).toBe("PATCH");
    expect(init.headers["Content-Type"]).toBe("text/n3");
    expect(init.body).toContain("foaf:knows");
    expect(init.body).toContain("<https://bob.example/profile/card#me>");
    expect(init.body).toContain("solid:inserts");
  });

  it("derives profile document URI by stripping the WebID fragment", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await addContact(WEB_ID, "https://bob.example/profile/card#me", mockFetch);
    expect(mockFetch.mock.calls[0][0]).toBe(PROFILE_DOC);
  });

  it("throws when the PATCH request fails", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 403, statusText: "Forbidden" });
    await expect(addContact(WEB_ID, "https://bob.example/profile/card#me", mockFetch)).rejects.toThrow("403 Forbidden");
  });

  it("throws when given an invalid contactWebId URL", async () => {
    const mockFetch = vi.fn();
    await expect(addContact(WEB_ID, "not-a-url", mockFetch)).rejects.toThrow("Invalid contactWebId");
  });
});

// ─── removeContact ─────────────────────────────────────────────────────────────

describe("removeContact", () => {
  it("PATCHes the profile document with solid:deletes containing foaf:knows", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await removeContact(WEB_ID, "https://bob.example/profile/card#me", mockFetch);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(PROFILE_DOC);
    expect(init.method).toBe("PATCH");
    expect(init.headers["Content-Type"]).toBe("text/n3");
    expect(init.body).toContain("foaf:knows");
    expect(init.body).toContain("<https://bob.example/profile/card#me>");
    expect(init.body).toContain("solid:deletes");
    expect(init.body).not.toContain("solid:inserts");
  });

  it("throws when the PATCH request fails", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 403, statusText: "Forbidden" });
    await expect(removeContact(WEB_ID, "https://bob.example/profile/card#me", mockFetch)).rejects.toThrow("403 Forbidden");
  });

  it("throws when given an invalid contactWebId URL", async () => {
    const mockFetch = vi.fn();
    await expect(removeContact(WEB_ID, "not-a-url", mockFetch)).rejects.toThrow("Invalid contactWebId");
  });
});

// ─── The subject of every patch is the WebID (#272) ───────────────────────────

const FOAF = "http://xmlns.com/foaf/0.1/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const CONTACT = "https://bob.example/profile/card#me";

/**
 * The triples inside the `solid:inserts` or `solid:deletes` formula of an
 * N3 Patch, read the way a server reads it: relative IRIs resolved against
 * the URL the patch was sent to.
 */
function patchTriples(mockFetch: ReturnType<typeof vi.fn>, part: "inserts" | "deletes"): Quad[] {
  const [url, init] = mockFetch.mock.calls[0];
  const quads = new Parser({ baseIRI: url, format: "text/n3" }).parse(init.body);
  const formula: Term | undefined = quads.find((q) => q.predicate.value === `${SOLID}${part}`)?.object;
  if (!formula) return [];
  return quads.filter((q) => q.graph.equals(formula));
}

/** The triples as statements of the profile document, the graph the profile reader reads. */
function asProfileDocument(triples: Quad[], documentUri: string): Store {
  const store = new Store();
  for (const t of triples) {
    store.addQuad(DataFactory.quad(t.subject, t.predicate, t.object, DataFactory.namedNode(documentUri)));
  }
  return store;
}

describe.each([
  { webId: "https://pod.example/profile/card#me", documentUri: "https://pod.example/profile/card" },
  { webId: "https://pod.example/profile/card#i", documentUri: "https://pod.example/profile/card" },
  { webId: "https://id.example/people/alice#this", documentUri: "https://id.example/people/alice" },
])("patches for the WebID $webId", ({ webId, documentUri }) => {
  it("addContact states that the WebID knows the contact", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await addContact(webId, CONTACT, mockFetch);

    expect(mockFetch.mock.calls[0][0]).toBe(documentUri);
    const inserted = patchTriples(mockFetch, "inserts");
    expect(inserted.map((t) => [t.subject.value, t.predicate.value, t.object.value])).toEqual([
      [webId, `${FOAF}knows`, CONTACT],
    ]);
  });

  it("addContact writes a contact that the profile reader lists for the WebID", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await addContact(webId, CONTACT, mockFetch);

    const profile = readProfileFacts(asProfileDocument(patchTriples(mockFetch, "inserts"), documentUri), webId);
    expect(profile?.knows).toEqual([CONTACT]);
  });

  it("removeContact deletes the statement that the WebID knows the contact", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await removeContact(webId, CONTACT, mockFetch);

    const deleted = patchTriples(mockFetch, "deletes");
    expect(deleted.map((t) => [t.subject.value, t.predicate.value, t.object.value])).toEqual([
      [webId, `${FOAF}knows`, CONTACT],
    ]);
  });

  it("saveProfileFields states the name and picture about the WebID", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await saveProfileFields(
      webId,
      { name: "Aurora", imgUrl: "https://pod.example/old.jpg" },
      { name: "Alice", imgUrl: "https://pod.example/new.jpg" },
      mockFetch,
    );

    const inserted = patchTriples(mockFetch, "inserts");
    const deleted = patchTriples(mockFetch, "deletes");
    expect([...inserted, ...deleted].every((t) => t.subject.value === webId)).toBe(true);
    const profile = readProfileFacts(asProfileDocument(inserted, documentUri), webId);
    expect(profile?.name).toBe("Alice");
    expect(profile?.img).toBe("https://pod.example/new.jpg");
  });

  it("ensureProfileDocType names the WebID as primary topic and types it as a person", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    await ensureProfileDocType(webId, mockFetch);

    const inserted = patchTriples(mockFetch, "inserts").map((t) => [t.subject.value, t.predicate.value, t.object.value]);
    expect(inserted).toContainEqual([documentUri, `${FOAF}primaryTopic`, webId]);
    expect(inserted).toContainEqual([webId, RDF_TYPE, `${FOAF}Person`]);
    const others = inserted.flat().filter((value) => value.startsWith(`${documentUri}#`) && value !== webId);
    expect(others).toEqual([]);
  });
});
