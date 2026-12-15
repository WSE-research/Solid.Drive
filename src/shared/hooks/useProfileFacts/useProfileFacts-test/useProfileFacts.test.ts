import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { dataset } from "@ldo/solid-react";
import { DataFactory } from "n3";
import { useProfileFacts } from "../useProfileFacts-file/useProfileFacts";

// Runs against the real LDO dataset the app uses, with only the network
// replaced, so the tests cover how LDO stores and replaces a document.

const { namedNode } = DataFactory;

const USER_DOC = "https://user.example/profile/card";
const USER = `${USER_DOC}#me`;
const CONTACT_DOC = "https://contact.example/profile/card";
const CONTACT = `${CONTACT_DOC}#me`;
const OTHER_DOC = "https://other.example/profile";

const PREFIXES = `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
`;

const USER_PROFILE = `${PREFIXES}
<#me> a foaf:Person ; foaf:name "User" ;
  foaf:img <https://user.example/avatar.png> ;
  pim:storage <https://user.example/> ;
  dcat:catalog <https://user.example/catalog.ttl> ;
  foaf:knows <${CONTACT}> .
`;

const CONTACT_PROFILE = `${PREFIXES}
<#me> a foaf:Person ; foaf:name "Contact" ; pim:storage <https://contact.example/> .
`;

// Describes itself and, uninvited, the user and the contact.
const OTHER_PROFILE = `${PREFIXES}
<#me> a foaf:Person ; foaf:name "Other" .
<${USER}> dcat:catalog <https://other.example/catalog.ttl> ;
  pim:storage <https://other.example/> ;
  foaf:knows <https://other.example/profile#me> ;
  foaf:name "Renamed" .
<${CONTACT}> dcat:catalog <https://other.example/contact-catalog.ttl> ;
  foaf:name "Renamed contact" .
`;

let documents: Record<string, string>;

const fetchDocuments = (async (input: RequestInfo | URL) => {
  const body = documents[String(input)];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}) as typeof fetch;

async function load(document: string): Promise<void> {
  await act(async () => {
    await dataset.getResource(document as `https://${string}`).read();
  });
}

const USER_FACTS = {
  webId: USER,
  documentUri: USER_DOC,
  name: "User",
  img: "https://user.example/avatar.png",
  knows: [CONTACT],
  storage: ["https://user.example/"],
  catalog: "https://user.example/catalog.ttl",
  catalogOnWebId: true,
};

describe("useProfileFacts", () => {
  beforeEach(() => {
    documents = {
      [USER_DOC]: USER_PROFILE,
      [CONTACT_DOC]: CONTACT_PROFILE,
      [OTHER_DOC]: OTHER_PROFILE,
    };
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: fetchDocuments });
  });

  it("returns undefined without a WebID", () => {
    expect(renderHook(() => useProfileFacts(undefined)).result.current).toBeUndefined();
    expect(renderHook(() => useProfileFacts(null)).result.current).toBeUndefined();
  });

  it("returns undefined for a WebID that is not an http(s) URL", () => {
    expect(renderHook(() => useProfileFacts("did:example:user")).result.current).toBeUndefined();
  });

  it("returns empty facts until the profile document is loaded, then the document's facts", async () => {
    const { result } = renderHook(() => useProfileFacts(USER));
    expect(result.current).toEqual({ webId: USER, documentUri: USER_DOC, knows: [], storage: [], catalogOnWebId: false });

    await load(USER_DOC);

    expect(result.current).toEqual(USER_FACTS);
  });

  it("keeps the user's facts when another origin's document makes statements about the user", async () => {
    const { result } = renderHook(() => useProfileFacts(USER));
    await load(USER_DOC);
    const before = result.current;

    await load(OTHER_DOC);

    expect(result.current).toEqual(USER_FACTS);
    expect(result.current).toBe(before);
  });

  it("does not take facts about the user from another origin's document that was loaded first", async () => {
    await load(OTHER_DOC);
    const { result } = renderHook(() => useProfileFacts(USER));
    expect(result.current).toEqual({ webId: USER, documentUri: USER_DOC, knows: [], storage: [], catalogOnWebId: false });
  });

  it("reads a contact's facts from the contact's own document only", async () => {
    const { result } = renderHook(() => useProfileFacts(CONTACT));
    await load(OTHER_DOC);
    await load(CONTACT_DOC);

    expect(result.current).toEqual({
      webId: CONTACT,
      documentUri: CONTACT_DOC,
      name: "Contact",
      knows: [],
      storage: ["https://contact.example/"],
      catalogOnWebId: false,
    });
  });

  it("returns the same object when the document is reloaded unchanged", async () => {
    const { result } = renderHook(() => useProfileFacts(USER));
    await load(USER_DOC);
    const before = result.current;

    await load(USER_DOC);

    expect(result.current).toBe(before);
  });

  it("returns new facts when the profile document changes", async () => {
    const { result } = renderHook(() => useProfileFacts(USER));
    await load(USER_DOC);
    const before = result.current;

    documents[USER_DOC] = USER_PROFILE.replace('"User"', '"User Two"');
    await load(USER_DOC);

    expect(result.current).not.toBe(before);
    expect(result.current).toEqual({ ...USER_FACTS, name: "User Two" });
  });

  it("drops the facts when the profile document is gone", async () => {
    const { result } = renderHook(() => useProfileFacts(USER));
    await load(USER_DOC);

    delete documents[USER_DOC];
    await load(USER_DOC);

    expect(result.current).toEqual({ webId: USER, documentUri: USER_DOC, knows: [], storage: [], catalogOnWebId: false });
  });

  it("follows the WebID it is given", async () => {
    await load(USER_DOC);
    await load(CONTACT_DOC);
    const { result, rerender } = renderHook(({ webId }: { webId: string | undefined }) => useProfileFacts(webId), {
      initialProps: { webId: USER as string | undefined },
    });
    expect(result.current?.name).toBe("User");

    rerender({ webId: CONTACT });
    expect(result.current?.name).toBe("Contact");

    rerender({ webId: undefined });
    expect(result.current).toBeUndefined();
  });

  describe("listening to the dataset", () => {
    const documentGraph: [null, null, null, ReturnType<typeof namedNode>] = [null, null, null, namedNode(USER_DOC)];

    it("stops listening when unmounted", () => {
      const { unmount } = renderHook(() => useProfileFacts(USER));
      expect(dataset.listenerCount(documentGraph)).toBe(1);

      unmount();

      expect(dataset.listenerCount(documentGraph)).toBe(0);
    });

    it("shares one dataset listener between all readers of a profile document and updates each of them", async () => {
      const readers = Array.from({ length: 12 }, () => renderHook(() => useProfileFacts(USER)));
      expect(dataset.listenerCount(documentGraph)).toBe(1);

      await load(USER_DOC);
      for (const reader of readers) expect(reader.result.current).toEqual(USER_FACTS);

      readers.slice(1).forEach((reader) => reader.unmount());
      expect(dataset.listenerCount(documentGraph)).toBe(1);

      documents[USER_DOC] = USER_PROFILE.replace('"User"', '"User Two"');
      await load(USER_DOC);
      expect(readers[0].result.current?.name).toBe("User Two");

      readers[0].unmount();
      expect(dataset.listenerCount(documentGraph)).toBe(0);
    });

    it("listens again for a WebID after its last reader was unmounted", async () => {
      renderHook(() => useProfileFacts(USER)).unmount();
      const { result } = renderHook(() => useProfileFacts(USER));

      await load(USER_DOC);

      expect(result.current).toEqual(USER_FACTS);
    });

    it("keeps readers of different WebIDs apart", async () => {
      const user = renderHook(() => useProfileFacts(USER));
      const contact = renderHook(() => useProfileFacts(CONTACT));
      await load(USER_DOC);
      const contactBefore = contact.result.current;

      user.unmount();
      await load(CONTACT_DOC);

      expect(contact.result.current).not.toBe(contactBefore);
      expect(contact.result.current?.name).toBe("Contact");
      expect(dataset.listenerCount(documentGraph)).toBe(0);
    });
  });
});
