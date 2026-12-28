import { describe, it, expect } from "vitest";
import { Store, DataFactory } from "n3";
import {
  profileDocumentUri,
  profileStorageRoot,
  readProfileFacts,
} from "../profileFacts-file/profileFacts";
import type { ProfileFacts } from "../profileFacts-file/profileFacts";

const { namedNode, literal, quad, blankNode } = DataFactory;

const FOAF = "http://xmlns.com/foaf/0.1/";
const VCARD = "http://www.w3.org/2006/vcard/ns#";
const PIM = "http://www.w3.org/ns/pim/space#";
const DCAT = "http://www.w3.org/ns/dcat#";

const OWN_DOC = "https://alice.example/profile/card";
const WEB_ID = `${OWN_DOC}#me`;
const OTHER_DOC = "https://mallory.example/profile/card";

/** Adds `<subject> <predicate> <object>` to the graph of `document`. */
function state(store: Store, document: string, subject: string, predicate: string, object: string | ReturnType<typeof literal>) {
  store.addQuad(
    quad(
      namedNode(subject),
      namedNode(predicate),
      typeof object === "string" ? namedNode(object) : object,
      namedNode(document),
    ),
  );
}

describe("profileDocumentUri", () => {
  it("drops the fragment of a WebID", () => {
    expect(profileDocumentUri(WEB_ID)).toBe(OWN_DOC);
  });

  it("returns a WebID without fragment unchanged", () => {
    expect(profileDocumentUri("https://id.example/alice")).toBe("https://id.example/alice");
  });

  it("keeps a query, which is part of the document's address", () => {
    expect(profileDocumentUri("https://id.example/profile?user=alice#me")).toBe("https://id.example/profile?user=alice");
  });

  it("returns a document that is a container as it is", () => {
    expect(profileDocumentUri("https://alice.example/#me")).toBe("https://alice.example/");
    expect(profileDocumentUri("https://alice.example/profile/#me")).toBe("https://alice.example/profile/");
  });

  it("writes host and default port in the URL parser's normal form", () => {
    expect(profileDocumentUri("https://Alice.Example:443/profile/card#me")).toBe(OWN_DOC);
  });

  it("returns undefined for a relative reference or another scheme", () => {
    expect(profileDocumentUri("profile/card#me")).toBeUndefined();
    expect(profileDocumentUri("urn:uuid:1234")).toBeUndefined();
    expect(profileDocumentUri("javascript:alert(1)")).toBeUndefined();
  });
});

describe("readProfileFacts", () => {
  it("returns undefined without a WebID", () => {
    expect(readProfileFacts(new Store(), undefined)).toBeUndefined();
    expect(readProfileFacts(new Store(), null)).toBeUndefined();
    expect(readProfileFacts(new Store(), "")).toBeUndefined();
  });

  it("returns undefined for a WebID that is not an http(s) URL", () => {
    expect(readProfileFacts(new Store(), "did:example:alice")).toBeUndefined();
  });

  it("returns empty facts while the profile document is not loaded", () => {
    expect(readProfileFacts(new Store(), WEB_ID)).toEqual({
      webId: WEB_ID,
      documentUri: OWN_DOC,
      name: undefined,
      fn: undefined,
      img: undefined,
      knows: [],
      storage: [],
      catalog: undefined,
      catalogOnWebId: false,
    });
  });

  it("reads name, avatar, contacts, storage and catalog from the WebID's own document", () => {
    const store = new Store();
    state(store, OWN_DOC, WEB_ID, `${FOAF}name`, literal("Alice"));
    state(store, OWN_DOC, WEB_ID, `${VCARD}fn`, literal("Alice A."));
    state(store, OWN_DOC, WEB_ID, `${FOAF}img`, "https://alice.example/public/avatar.png");
    state(store, OWN_DOC, WEB_ID, `${FOAF}knows`, "https://bob.example/profile/card#me");
    state(store, OWN_DOC, WEB_ID, `${FOAF}knows`, "https://carol.example/profile/card#me");
    state(store, OWN_DOC, WEB_ID, `${PIM}storage`, "https://alice.example/");
    state(store, OWN_DOC, WEB_ID, `${DCAT}catalog`, "https://alice.example/catalog.ttl");

    expect(readProfileFacts(store, WEB_ID)).toEqual({
      webId: WEB_ID,
      documentUri: OWN_DOC,
      name: "Alice",
      fn: "Alice A.",
      img: "https://alice.example/public/avatar.png",
      knows: ["https://bob.example/profile/card#me", "https://carol.example/profile/card#me"],
      storage: ["https://alice.example/"],
      catalog: "https://alice.example/catalog.ttl",
      catalogOnWebId: true,
    });
  });

  it("ignores every statement another document makes about the WebID", () => {
    const store = new Store();
    state(store, OWN_DOC, WEB_ID, `${FOAF}name`, literal("Alice"));
    state(store, OWN_DOC, WEB_ID, `${PIM}storage`, "https://alice.example/");
    state(store, OTHER_DOC, WEB_ID, `${FOAF}name`, literal("Not Alice"));
    state(store, OTHER_DOC, WEB_ID, `${VCARD}fn`, literal("Not Alice"));
    state(store, OTHER_DOC, WEB_ID, `${FOAF}img`, "https://mallory.example/face.png");
    state(store, OTHER_DOC, WEB_ID, `${FOAF}knows`, "https://mallory.example/profile/card#me");
    state(store, OTHER_DOC, WEB_ID, `${PIM}storage`, "https://mallory.example/");
    state(store, OTHER_DOC, WEB_ID, `${DCAT}catalog`, "https://mallory.example/catalog.ttl");

    const facts = readProfileFacts(store, WEB_ID);

    expect(facts).toEqual({
      webId: WEB_ID,
      documentUri: OWN_DOC,
      name: "Alice",
      fn: undefined,
      img: undefined,
      knows: [],
      storage: ["https://alice.example/"],
      catalog: undefined,
      catalogOnWebId: false,
    });
  });

  it("ignores statements in the default graph", () => {
    const store = new Store();
    store.addQuad(quad(namedNode(WEB_ID), namedNode(`${DCAT}catalog`), namedNode("https://mallory.example/catalog.ttl")));
    expect(readProfileFacts(store, WEB_ID)?.catalog).toBeUndefined();
  });

  it("reads a contact's facts from the contact's document, not from the reader's own", () => {
    const store = new Store();
    const bob = "https://bob.example/profile/card#me";
    state(store, "https://bob.example/profile/card", bob, `${DCAT}catalog`, "https://bob.example/catalog.ttl");
    state(store, OTHER_DOC, bob, `${DCAT}catalog`, "https://mallory.example/catalog.ttl");
    state(store, OWN_DOC, bob, `${FOAF}name`, literal("Bobby, as Alice calls him"));

    const facts = readProfileFacts(store, bob);

    expect(facts?.catalog).toBe("https://bob.example/catalog.ttl");
    expect(facts?.name).toBeUndefined();
  });

  it("accepts only IRIs where an IRI is expected and only literals for names", () => {
    const store = new Store();
    state(store, OWN_DOC, WEB_ID, `${DCAT}catalog`, literal("https://alice.example/catalog.ttl"));
    state(store, OWN_DOC, WEB_ID, `${PIM}storage`, literal("https://alice.example/"));
    state(store, OWN_DOC, WEB_ID, `${FOAF}knows`, literal("https://bob.example/profile/card#me"));
    state(store, OWN_DOC, WEB_ID, `${FOAF}img`, literal("https://alice.example/avatar.png"));
    state(store, OWN_DOC, WEB_ID, `${FOAF}name`, "https://alice.example/name");
    store.addQuad(quad(namedNode(WEB_ID), namedNode(`${FOAF}knows`), blankNode("someone"), namedNode(OWN_DOC)));

    expect(readProfileFacts(store, WEB_ID)).toEqual({
      webId: WEB_ID,
      documentUri: OWN_DOC,
      name: undefined,
      fn: undefined,
      img: undefined,
      knows: [],
      storage: [],
      catalog: undefined,
      catalogOnWebId: false,
    });
  });

  it("lists a repeated contact once", () => {
    const store = new Store();
    state(store, OWN_DOC, WEB_ID, `${FOAF}knows`, "https://bob.example/profile/card#me");
    state(store, OWN_DOC, WEB_ID, `${FOAF}knows`, "https://bob.example/profile/card#me");
    expect(readProfileFacts(store, WEB_ID)?.knows).toEqual(["https://bob.example/profile/card#me"]);
  });

  it("does not read statements about another subject in the same document", () => {
    const store = new Store();
    state(store, OWN_DOC, `${OWN_DOC}#other`, `${DCAT}catalog`, "https://alice.example/other-catalog.ttl");
    state(store, OWN_DOC, `${OWN_DOC}#other`, `${FOAF}name`, literal("Someone else"));
    const facts = readProfileFacts(store, WEB_ID);
    expect(facts?.catalog).toBeUndefined();
    expect(facts?.name).toBeUndefined();
  });

  it("reads the catalog link that earlier versions wrote on the profile document itself", () => {
    const store = new Store();
    state(store, OWN_DOC, OWN_DOC, `${DCAT}catalog`, "https://alice.example/catalog.ttl");
    expect(readProfileFacts(store, WEB_ID)).toMatchObject({ catalog: "https://alice.example/catalog.ttl", catalogOnWebId: false });
  });

  it("prefers the catalog link on the WebID to the one on the profile document", () => {
    const store = new Store();
    state(store, OWN_DOC, OWN_DOC, `${DCAT}catalog`, "https://alice.example/old-catalog.ttl");
    state(store, OWN_DOC, WEB_ID, `${DCAT}catalog`, "https://alice.example/catalog.ttl");
    expect(readProfileFacts(store, WEB_ID)).toMatchObject({ catalog: "https://alice.example/catalog.ttl", catalogOnWebId: true });
  });

  it("does not take a catalog link on the profile document from another document", () => {
    const store = new Store();
    state(store, OTHER_DOC, OWN_DOC, `${DCAT}catalog`, "https://mallory.example/catalog.ttl");
    expect(readProfileFacts(store, WEB_ID)?.catalog).toBeUndefined();
  });
});

describe("profileStorageRoot", () => {
  const factsWith = (storage: string[]): ProfileFacts => ({
    webId: WEB_ID,
    documentUri: OWN_DOC,
    knows: [],
    storage,
  });

  it("returns undefined without facts or without a declared storage", () => {
    expect(profileStorageRoot(undefined)).toBeUndefined();
    expect(profileStorageRoot(null)).toBeUndefined();
    expect(profileStorageRoot(factsWith([]))).toBeUndefined();
  });

  it("returns the first declared storage", () => {
    expect(profileStorageRoot(factsWith(["https://alice.example/", "https://alice.example/second/"]))).toBe(
      "https://alice.example/",
    );
  });

  it("skips a storage that is not an http(s) URL", () => {
    expect(profileStorageRoot(factsWith(["urn:storage:1", "javascript:alert(1)", "http://localhost:3001/alice/"]))).toBe(
      "http://localhost:3001/alice/",
    );
    expect(profileStorageRoot(factsWith(["not a url"]))).toBeUndefined();
  });
});
