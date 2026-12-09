/**
 * Runs the app's own hooks against the real LDO dataset, with only the
 * network replaced, to check one rule end to end: what the app believes
 * about a person comes from that person's own profile document.
 *
 * The app loads documents it did not choose. The sender of an access
 * request is named by the inbox message, and showing the sender's name
 * loads the sender's profile. LDO keeps every loaded document in one
 * dataset, so that profile can also contain statements about the signed-in
 * user. None of them may change where the user's catalog and storage are,
 * who the user's contacts are, or what a contact's profile says.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { dataset } from "@ldo/solid-react";
import { DataFactory } from "n3";

const { namedNode } = DataFactory;

const USER_DOC = "https://user.example/pod/profile/card";
const USER = `${USER_DOC}#me`;
const USER_STORAGE = "https://user.example/pod/";
const CONTACT_DOC = "https://contact.example/profile/card";
const CONTACT = `${CONTACT_DOC}#me`;
const SENDER_DOC = "https://sender.example/profile";
const SENDER = `${SENDER_DOC}#me`;

const PREFIXES = `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix ldp: <http://www.w3.org/ns/ldp#> .
`;

/** What the user's Pod server links from the storage root, and from nothing else. */
const STORAGE_LINK = '<http://www.w3.org/ns/pim/space#Storage>; rel="type"';

let documents: Record<string, string>;
/** The signed-in user, and the storage root that user's Pod server declares. */
let sessionWebId: string;
let declaredStorage: string;
const requests: { method: string; url: string }[] = [];

const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  requests.push({ method, url });
  if (method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: url === declaredStorage ? { Link: STORAGE_LINK } : {},
    });
  }
  const body = method === "GET" ? documents[url] : undefined;
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}) as unknown as typeof fetch;

vi.mock("@ldo/solid-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ldo/solid-react")>()),
  useSolidAuth: () => ({ session: { webId: sessionWebId, isActive: true }, fetch: network }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => [(key: string) => key],
}));

import { useProfileFacts } from "@/shared/hooks/useProfileFacts";
import { useProfileDocument } from "@/shared/hooks/useProfileDocument";
import { useContactProfile } from "@/shared/hooks/useContactProfile";
import { useRequesterProfile } from "@/features/profile/hooks/useRequesterProfile";
import { usePodDiscovery } from "@/features/file-explorer/hooks/usePodDiscovery";
import {
  __resetSharedCatalogCacheForTests,
  useSharedCatalog,
} from "@/features/file-explorer/hooks/useSharedCatalog";
import { resolveCatalogUri } from "@/infrastructure/solid/catalog";

/** True once LDO holds the document, that is, once its graph has statements. */
const isLoaded = (document: string): boolean =>
  dataset.match(null, null, null, namedNode(document)).size > 0;

/**
 * The user's view of the app while an access request from the sender is on
 * screen: pod discovery and catalog resolution as in the shell, the user's
 * contacts, and the sender's name as in the request toast, bell, and list.
 */
function useAppWithRequestFromSender() {
  useProfileDocument(sessionWebId);
  const sender = useRequesterProfile(SENDER);
  const ownProfile = useProfileFacts(sessionWebId);
  const { storageRootUri, noStorageDetected } = usePodDiscovery(60_000);
  return {
    senderName: sender.displayName,
    ownName: useContactProfile(sessionWebId).displayName,
    contacts: ownProfile?.knows ?? [],
    storageRootUri,
    noStorageDetected,
    catalogUri: resolveCatalogUri(ownProfile, storageRootUri),
  };
}

describe("a profile the app loads to show a name makes statements about other people", () => {
  beforeEach(() => {
    sessionWebId = USER;
    declaredStorage = USER_STORAGE;
    requests.length = 0;
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: network });
    __resetSharedCatalogCacheForTests();
    documents = {
      [USER_DOC]: `${PREFIXES}
<#me> a foaf:Person ; foaf:name "User" ;
  pim:storage <${USER_STORAGE}> ; ldp:inbox <${USER_STORAGE}inbox/> ;
  foaf:knows <${CONTACT}> .
`,
      [CONTACT_DOC]: `${PREFIXES}
<#me> a foaf:Person ; foaf:name "Contact" ; pim:storage <https://contact.example/> .
`,
      [SENDER_DOC]: `${PREFIXES}
<#me> a foaf:Person ; foaf:name "Sender" .
<${USER}> dcat:catalog <https://sender.example/catalog.ttl> ;
  pim:storage <https://sender.example/> ;
  foaf:knows <${SENDER}> ;
  foaf:name "Renamed by sender" .
<${CONTACT}> dcat:catalog <https://sender.example/contact-catalog.ttl> ;
  pim:storage <https://sender.example/contact/> ;
  foaf:name "Renamed contact" .
`,
    };
  });

  it("the user's catalog, storage root, contacts and name stay those of the user's own profile", async () => {
    const { result } = renderHook(() => useAppWithRequestFromSender());

    await waitFor(() => {
      expect(isLoaded(USER_DOC)).toBe(true);
      expect(isLoaded(SENDER_DOC)).toBe(true);
      expect(result.current.senderName).toBe("Sender");
    });

    expect(result.current.storageRootUri).toBe(USER_STORAGE);
    expect(result.current.catalogUri).toBe(`${USER_STORAGE}catalog.ttl`);
    expect(result.current.contacts).toEqual([CONTACT]);
    expect(result.current.ownName).toBe("User");
  });

  it("a user whose profile names no storage gets the root the Pod server declares, not one the sender names", async () => {
    documents[USER_DOC] = `${PREFIXES}
<#me> a foaf:Person ; foaf:name "User" ; ldp:inbox <${USER_STORAGE}inbox/> .
`;
    const { result } = renderHook(() => useAppWithRequestFromSender());

    await waitFor(() => {
      expect(isLoaded(SENDER_DOC)).toBe(true);
      expect(result.current.storageRootUri).toBeDefined();
    });

    expect(result.current.storageRootUri).toBe(USER_STORAGE);
    expect(result.current.noStorageDetected).toBe(false);
    expect(result.current.catalogUri).toBe(`${USER_STORAGE}catalog.ttl`);
    expect(result.current.contacts).toEqual([]);
    expect(requests.filter((request) => request.url.startsWith("https://sender.example/"))).toEqual([
      { method: "GET", url: SENDER_DOC },
    ]);
  });

  it("the sender's document loaded before the user's own changes nothing either", async () => {
    await dataset.getResource(SENDER_DOC).read();
    const { result } = renderHook(() => useAppWithRequestFromSender());

    await waitFor(() => {
      expect(isLoaded(USER_DOC)).toBe(true);
      expect(result.current.storageRootUri).toBeDefined();
    });

    expect(result.current.storageRootUri).toBe(USER_STORAGE);
    expect(result.current.catalogUri).toBe(`${USER_STORAGE}catalog.ttl`);
    expect(result.current.contacts).toEqual([CONTACT]);
  });

  it("a contact's shared files are looked up in the storage the contact's own profile names", async () => {
    await dataset.getResource(SENDER_DOC).read();
    const { result } = renderHook(() => ({
      shared: useSharedCatalog(CONTACT, USER),
      contactName: useContactProfile(CONTACT).displayName,
    }));

    await waitFor(() => {
      expect(isLoaded(CONTACT_DOC)).toBe(true);
      expect(requests.some((request) => request.url === "https://contact.example/catalog.ttl")).toBe(true);
    });

    expect(result.current.contactName).toBe("Contact");
    const fetched = requests.filter((request) => request.method === "GET").map((request) => request.url);
    expect(fetched.filter((url) => url.startsWith("https://sender.example/"))).toEqual([SENDER_DOC]);
    expect(fetched.some((url) => url.startsWith("https://contact.example/my-solid-app/.shared-"))).toBe(true);
  });
});

/**
 * A WebID does not have to look like `…/profile/card#me`. Its document can
 * be a container (`https://solo.example/#me`), and its address can carry a
 * query. LDO stores a document under the string it was loaded with, so the
 * app loads every profile under the document's own address; these cases run
 * the app's hooks for such users.
 */
describe("a user whose WebID document is a container or has a query in its address", () => {
  const profileOf = (name: string, storage: string, contact: string) => `${PREFIXES}
<#me> a foaf:Person ; foaf:name "${name}" ; pim:storage <${storage}> ; foaf:knows <${contact}> .
`;

  beforeEach(() => {
    requests.length = 0;
    dataset.deleteMatches(undefined, undefined, undefined, undefined);
    dataset.forgetAllResources();
    dataset.setContext("solid", { fetch: network });
    __resetSharedCatalogCacheForTests();
    documents = {
      [SENDER_DOC]: `${PREFIXES}
<#me> a foaf:Person ; foaf:name "Sender" .
`,
    };
  });

  it.each([
    {
      shape: "the root container of the Pod",
      webId: "https://solo.example/#me",
      document: "https://solo.example/",
      storage: "https://solo.example/",
    },
    {
      shape: "a container below the root",
      webId: "https://solo.example/profile/#me",
      document: "https://solo.example/profile/",
      storage: "https://solo.example/",
    },
    {
      shape: "an address with a query",
      webId: "https://id.example/profile?user=solo#me",
      document: "https://id.example/profile?user=solo",
      storage: "https://pod.example/solo/",
    },
  ])("signed in with a WebID whose document is $shape: name, contacts and storage come from the profile", async ({ webId, document, storage }) => {
    sessionWebId = webId;
    declaredStorage = "https://nowhere.example/";
    documents[document] = profileOf("Solo", storage, CONTACT);

    const { result } = renderHook(() => useAppWithRequestFromSender());

    await waitFor(() => {
      expect(result.current.ownName).toBe("Solo");
      expect(result.current.storageRootUri).toBeDefined();
    });

    expect(result.current.storageRootUri).toBe(storage);
    expect(result.current.catalogUri).toBe(`${storage}catalog.ttl`);
    expect(result.current.contacts).toEqual([CONTACT]);
    expect(result.current.noStorageDetected).toBe(false);
    // The storage came from the profile: nobody had to be asked which container is a storage.
    expect(requests.filter((request) => request.method === "HEAD")).toEqual([]);
  });

  it("a contact with such a WebID is shown by the name in the contact's own document, and shared files are looked up in the contact's storage", async () => {
    const contact = "https://friend.example/#me";
    documents["https://friend.example/"] = profileOf("Friend", "https://friend.example/", USER);

    const { result } = renderHook(() => ({
      shared: useSharedCatalog(contact, USER),
      contactName: useContactProfile(contact).displayName,
      requesterName: useRequesterProfile(contact).displayName,
    }));

    await waitFor(() => {
      expect(result.current.contactName).toBe("Friend");
      expect(requests.some((request) => request.url === "https://friend.example/catalog.ttl")).toBe(true);
    });

    expect(result.current.requesterName).toBe("Friend");
    const fetched = requests.filter((request) => request.method === "GET").map((request) => request.url);
    expect(fetched.some((url) => url.startsWith("https://friend.example/my-solid-app/.shared-"))).toBe(true);
  });
});
