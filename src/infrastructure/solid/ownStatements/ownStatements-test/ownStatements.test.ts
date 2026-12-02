import { describe, it, expect } from "vitest";
import { Store, DataFactory } from "n3";
import { documentUriOf, ownGraphUrisOf, ownStatementsOf } from "../ownStatements-file/ownStatements";

const { namedNode, literal, quad, blankNode } = DataFactory;

const NAME = namedNode("http://schema.org/name");
const PUBLISHER = namedNode("http://schema.org/publisher");

/** Adds `<subject> <predicate> <object>` to the graph of `document`. */
function state(
  store: Store,
  document: string,
  subject: string,
  predicate: ReturnType<typeof namedNode>,
  object: string | ReturnType<typeof literal>,
) {
  store.addQuad(
    quad(namedNode(subject), predicate, typeof object === "string" ? namedNode(object) : object, namedNode(document)),
  );
}

describe("documentUriOf", () => {
  it("drops the fragment", () => {
    expect(documentUriOf("https://alice.example/profile/card#me")).toBe("https://alice.example/profile/card");
  });

  it("returns a URI without fragment unchanged", () => {
    expect(documentUriOf("https://alice.example/files/report/index.ttl")).toBe(
      "https://alice.example/files/report/index.ttl",
    );
  });

  it("keeps a query, which is part of the document's address", () => {
    expect(documentUriOf("https://id.example/profile?user=alice#me")).toBe("https://id.example/profile?user=alice");
  });

  it("keeps the trailing slash of a document that is a container", () => {
    expect(documentUriOf("https://alice.example/#me")).toBe("https://alice.example/");
    expect(documentUriOf("https://alice.example/profile/#me")).toBe("https://alice.example/profile/");
  });

  it("writes scheme, host and default port in the URL parser's normal form", () => {
    expect(documentUriOf("HTTPS://Alice.Example:443/profile/card#me")).toBe("https://alice.example/profile/card");
  });

  it("returns the same value when applied to its own result", () => {
    for (const uri of [
      "https://alice.example/#me",
      "https://id.example/profile?user=alice#me",
      "https://Alice.Example:443/a/../profile/card#me",
    ]) {
      const once = documentUriOf(uri)!;
      expect(documentUriOf(once)).toBe(once);
    }
  });

  it("returns undefined for a relative reference or another scheme", () => {
    expect(documentUriOf("profile/card#me")).toBeUndefined();
    expect(documentUriOf("urn:uuid:1234")).toBeUndefined();
    expect(documentUriOf("javascript:alert(1)")).toBeUndefined();
    expect(documentUriOf("")).toBeUndefined();
  });
});

describe("ownGraphUrisOf", () => {
  it("names one graph for a resource URI that is its own document address", () => {
    expect(ownGraphUrisOf("https://alice.example/files/report/index.ttl")).toEqual([
      "https://alice.example/files/report/index.ttl",
    ]);
  });

  it("names the document's address first, then the resource URI as written", () => {
    expect(ownGraphUrisOf("https://alice.example/#me")).toEqual(["https://alice.example/", "https://alice.example/#me"]);
    expect(ownGraphUrisOf("https://Alice.Example/files/")).toEqual([
      "https://alice.example/files/",
      "https://Alice.Example/files/",
    ]);
  });

  it("never names an address that differs in its query", () => {
    expect(ownGraphUrisOf("https://id.example/profile?user=alice#me")).toEqual([
      "https://id.example/profile?user=alice",
      "https://id.example/profile?user=alice#me",
    ]);
  });

  it("names no graph for anything that is not an http(s) URL", () => {
    expect(ownGraphUrisOf("urn:uuid:1234")).toEqual([]);
    expect(ownGraphUrisOf("")).toEqual([]);
  });
});

describe("ownStatementsOf", () => {
  const DOC = "https://alice.example/files/report/index.ttl";
  const OTHER_DOC = "https://other.example/profile";

  it("returns undefined without a resource URI or for one that is not an http(s) URL", () => {
    expect(ownStatementsOf(new Store(), undefined)).toBeUndefined();
    expect(ownStatementsOf(new Store(), null)).toBeUndefined();
    expect(ownStatementsOf(new Store(), "")).toBeUndefined();
    expect(ownStatementsOf(new Store(), "did:example:alice")).toBeUndefined();
  });

  it("names the document the statements are read from", () => {
    expect(ownStatementsOf(new Store(), `${DOC}#it`)?.documentUri).toBe(DOC);
  });

  it("returns empty lists while the document is not loaded", () => {
    const own = ownStatementsOf(new Store(), DOC);
    expect(own?.literals(NAME)).toEqual([]);
    expect(own?.iris(PUBLISHER)).toEqual([]);
  });

  it("reads what the resource's own document states about it", () => {
    const store = new Store();
    state(store, DOC, DOC, NAME, literal("report.pdf"));
    state(store, DOC, DOC, PUBLISHER, "https://alice.example/profile/card#me");

    const own = ownStatementsOf(store, DOC);

    expect(own?.literals(NAME)).toEqual(["report.pdf"]);
    expect(own?.iris(PUBLISHER)).toEqual(["https://alice.example/profile/card#me"]);
  });

  it("ignores what any other document, or the default graph, states about the resource", () => {
    const store = new Store();
    state(store, DOC, DOC, NAME, literal("report.pdf"));
    state(store, OTHER_DOC, DOC, NAME, literal("invoice.html"));
    state(store, OTHER_DOC, DOC, PUBLISHER, "https://other.example/profile#me");
    store.addQuad(quad(namedNode(DOC), NAME, literal("from nowhere")));

    const own = ownStatementsOf(store, DOC);

    expect(own?.literals(NAME)).toEqual(["report.pdf"]);
    expect(own?.iris(PUBLISHER)).toEqual([]);
  });

  it("does not read statements about another resource in the same document", () => {
    const store = new Store();
    state(store, DOC, `${DOC}#other`, NAME, literal("something else"));
    expect(ownStatementsOf(store, DOC)?.literals(NAME)).toEqual([]);
  });

  it("separates IRIs from literals and skips blank nodes", () => {
    const store = new Store();
    state(store, DOC, DOC, NAME, "https://alice.example/a-name");
    state(store, DOC, DOC, PUBLISHER, literal("https://alice.example/profile/card#me"));
    store.addQuad(quad(namedNode(DOC), PUBLISHER, blankNode("someone"), namedNode(DOC)));

    const own = ownStatementsOf(store, DOC);

    expect(own?.literals(NAME)).toEqual([]);
    expect(own?.iris(NAME)).toEqual(["https://alice.example/a-name"]);
    expect(own?.iris(PUBLISHER)).toEqual([]);
  });

  it("lists a repeated value once", () => {
    const store = new Store();
    state(store, DOC, DOC, NAME, literal("report.pdf"));
    state(store, DOC, DOC, NAME, literal("report.pdf"));
    expect(ownStatementsOf(store, DOC)?.literals(NAME)).toEqual(["report.pdf"]);
  });

  describe("a document that was loaded under the resource URI as written", () => {
    // LDO keeps a container's string verbatim, so a container loaded under
    // "https://alice.example/#me" is stored in a graph of that name.
    const WEB_ID = "https://alice.example/#me";

    it("reads the graph named like the resource URI as well", () => {
      const store = new Store();
      state(store, WEB_ID, WEB_ID, NAME, literal("Alice"));
      expect(ownStatementsOf(store, WEB_ID)?.literals(NAME)).toEqual(["Alice"]);
    });

    it("lists the document address's graph first and each value once", () => {
      const store = new Store();
      state(store, WEB_ID, WEB_ID, NAME, literal("Alice"));
      state(store, WEB_ID, WEB_ID, NAME, literal("Alice, as written"));
      state(store, "https://alice.example/", WEB_ID, NAME, literal("Alice"));
      expect(ownStatementsOf(store, WEB_ID)?.literals(NAME)).toEqual(["Alice", "Alice, as written"]);
    });

    it("does not read a graph whose name differs in query, path or fragment", () => {
      const store = new Store();
      state(store, "https://alice.example/?x", WEB_ID, NAME, literal("by query"));
      state(store, "https://alice.example/#other", WEB_ID, NAME, literal("by fragment"));
      state(store, "https://alice.example/sub/", WEB_ID, NAME, literal("by path"));
      expect(ownStatementsOf(store, WEB_ID)?.literals(NAME)).toEqual([]);
    });
  });

  describe("a resource URI that is not written in normal form", () => {
    const WRITTEN = "https://Alice.Example:443/profile/card#me";
    const NORMAL_DOC = "https://alice.example/profile/card";

    it("reads the graph of the document in normal form, the name LDO stores it under", () => {
      expect(ownStatementsOf(new Store(), WRITTEN)?.documentUri).toBe(NORMAL_DOC);
    });

    it("finds the resource as the caller wrote it", () => {
      const store = new Store();
      state(store, NORMAL_DOC, WRITTEN, NAME, literal("Alice"));
      expect(ownStatementsOf(store, WRITTEN)?.literals(NAME)).toEqual(["Alice"]);
    });

    it("finds the resource as a relative IRI in the document resolves", () => {
      const store = new Store();
      state(store, NORMAL_DOC, `${NORMAL_DOC}#me`, NAME, literal("Alice"));
      expect(ownStatementsOf(store, WRITTEN)?.literals(NAME)).toEqual(["Alice"]);
    });

    it("lists a value once when the document uses both spellings", () => {
      const store = new Store();
      state(store, NORMAL_DOC, WRITTEN, NAME, literal("Alice"));
      state(store, NORMAL_DOC, `${NORMAL_DOC}#me`, NAME, literal("Alice"));
      state(store, NORMAL_DOC, `${NORMAL_DOC}#me`, NAME, literal("Alice A."));
      expect(ownStatementsOf(store, WRITTEN)?.literals(NAME)).toEqual(["Alice", "Alice A."]);
    });

    it("still ignores both spellings in another document", () => {
      const store = new Store();
      state(store, OTHER_DOC, WRITTEN, NAME, literal("Not Alice"));
      state(store, OTHER_DOC, `${NORMAL_DOC}#me`, NAME, literal("Not Alice"));
      expect(ownStatementsOf(store, WRITTEN)?.literals(NAME)).toEqual([]);
    });
  });
});
