/**
 * Runs the profile reader against the real LDO dataset, loaded the way
 * the app loads documents, to pin down the property the unit tests assume:
 * LDO stores each fetched document in a graph named after that document.
 */
import { describe, it, expect } from "vitest";
import { createSolidLdoDataset } from "@ldo/connected-solid";
import { DataFactory } from "n3";
import { profileDocumentUri, profileStorageRoot, readProfileFacts } from "../profileFacts-file/profileFacts";
import { resolveCatalogUri } from "@/infrastructure/solid/catalog";

const { namedNode } = DataFactory;

const USER_DOC = "https://user.example/profile/card";
const USER = `${USER_DOC}#me`;
const USER_STORAGE = "https://user.example/";
const CONTACT_DOC = "https://contact.example/profile/card";
const CONTACT = `${CONTACT_DOC}#me`;
const OTHER_DOC = "https://other.example/profile";

const DCAT_CATALOG = namedNode("http://www.w3.org/ns/dcat#catalog");

const DOCUMENTS: Record<string, string> = {
  [USER_DOC]: `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
@prefix ldp: <http://www.w3.org/ns/ldp#> .
<#me> a foaf:Person ; foaf:name "User" ;
  pim:storage <${USER_STORAGE}> ; ldp:inbox <https://user.example/inbox/> ;
  foaf:knows <${CONTACT}> .
`,
  [CONTACT_DOC]: `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
<#me> a foaf:Person ; foaf:name "Contact" ;
  pim:storage <https://contact.example/> ;
  dcat:catalog <https://contact.example/catalog.ttl> .
`,
  // A profile the app loads only to show a name, for example the sender of
  // an access request. Besides describing itself, it talks about others.
  [OTHER_DOC]: `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
<#me> a foaf:Person ; foaf:name "Other" .
<${USER}> dcat:catalog <https://other.example/catalog.ttl> ;
  pim:storage <https://other.example/> ;
  foaf:knows <https://other.example/profile#me> ;
  foaf:name "Renamed" ;
  foaf:img <https://other.example/face.png> .
<${CONTACT}> dcat:catalog <https://other.example/contact-catalog.ttl> ;
  pim:storage <https://other.example/contact/> ;
  foaf:name "Renamed contact" .
`,
};

const fetchDocuments = (async (input: RequestInfo | URL) => {
  const body = DOCUMENTS[String(input)];
  if (body === undefined) return new Response("", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}) as typeof fetch;

async function loadedDataset(...documents: string[]) {
  const dataset = createSolidLdoDataset();
  dataset.setContext("solid", { fetch: fetchDocuments });
  for (const document of documents) {
    await dataset.getResource(document as `https://${string}`).read();
  }
  return dataset;
}

describe("profile facts in a dataset that holds documents from several origins", () => {
  it("another origin's document does not change the user's catalog, storage root, contacts, name or avatar", async () => {
    const before = readProfileFacts(await loadedDataset(USER_DOC), USER);
    const dataset = await loadedDataset(USER_DOC, OTHER_DOC);

    // The statements about the user are in the dataset: a read that
    // ignores graphs would return them.
    const catalogStatements = dataset.match(namedNode(USER), DCAT_CATALOG, null, null).toArray();
    expect(catalogStatements.map((statement) => statement.graph.value)).toEqual([OTHER_DOC]);

    const facts = readProfileFacts(dataset, USER);

    expect(facts).toEqual(before);
    expect(resolveCatalogUri(facts, profileStorageRoot(facts))).toBe(`${USER_STORAGE}catalog.ttl`);
    expect(profileStorageRoot(facts)).toBe(USER_STORAGE);
    expect(facts?.storage).toEqual([USER_STORAGE]);
    expect(facts?.knows).toEqual([CONTACT]);
    expect(facts?.name).toBe("User");
    expect(facts?.img).toBeUndefined();
  });

  it("the order in which the documents are loaded makes no difference", async () => {
    const dataset = await loadedDataset(OTHER_DOC, USER_DOC);
    const facts = readProfileFacts(dataset, USER);
    expect(facts?.catalog).toBeUndefined();
    expect(facts?.storage).toEqual([USER_STORAGE]);
    expect(facts?.knows).toEqual([CONTACT]);
  });

  it("nothing is known about the user while only another origin's document is loaded", async () => {
    const dataset = await loadedDataset(OTHER_DOC);
    const facts = readProfileFacts(dataset, USER);
    expect(facts?.catalog).toBeUndefined();
    expect(facts?.storage).toEqual([]);
    expect(facts?.knows).toEqual([]);
    expect(facts?.name).toBeUndefined();
    expect(profileStorageRoot(facts)).toBeUndefined();
  });

  it("a contact's catalog link and storage root are read from the contact's own document only", async () => {
    const dataset = await loadedDataset(USER_DOC, CONTACT_DOC, OTHER_DOC);
    const facts = readProfileFacts(dataset, CONTACT);
    expect(facts?.catalog).toBe("https://contact.example/catalog.ttl");
    expect(facts?.storage).toEqual(["https://contact.example/"]);
    expect(facts?.name).toBe("Contact");
  });

  it("a document describes its own WebID as before", async () => {
    const dataset = await loadedDataset(USER_DOC, OTHER_DOC);
    expect(readProfileFacts(dataset, `${OTHER_DOC}#me`)?.name).toBe("Other");
  });
});

/**
 * LDO names the graph of a document after the string the document was
 * loaded under: verbatim for a container, parsed and without fragment for
 * anything else. The reader looks in the graph `profileDocumentUri` names,
 * so a profile is loaded under that same string. These cases pin the two
 * names to each other for every shape a WebID has.
 */
describe("the graph a profile is stored in is the graph the reader reads, for every shape of WebID", () => {
  const profile = (subject: string, storage: string) => `
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix pim: <http://www.w3.org/ns/pim/space#> .
${subject} a foaf:Person ; foaf:name "Alice" ; pim:storage <${storage}> ;
  foaf:knows <https://bob.example/profile/card#me> .
`;

  /**
   * A dataset whose network serves `documents` by the address a request
   * reaches a server under: as a browser sends it, in normal form and
   * without fragment.
   */
  function datasetServing(documents: Record<string, string>) {
    const requested: string[] = [];
    const dataset = createSolidLdoDataset();
    dataset.setContext("solid", {
      fetch: (async (input: RequestInfo | URL) => {
        const address = new URL(String(input));
        address.hash = "";
        const url = address.toString();
        requested.push(url);
        const body = documents[url];
        if (body === undefined) return new Response("", { status: 404 });
        return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
      }) as typeof fetch,
    });
    return { dataset, requested };
  }

  const graphsHolding = (dataset: ReturnType<typeof createSolidLdoDataset>, predicate: string) => [
    ...new Set(dataset.match(null, namedNode(predicate), null, null).toArray().map((statement) => statement.graph.value)),
  ];

  const shapes: { shape: string; webId: string; document: string; subject: string }[] = [
    {
      shape: "a document with a fragment (https://alice.example/profile/card#me)",
      webId: "https://alice.example/profile/card#me",
      document: "https://alice.example/profile/card",
      subject: "<#me>",
    },
    {
      shape: "no fragment (https://id.example/alice)",
      webId: "https://id.example/alice",
      document: "https://id.example/alice",
      subject: "<>",
    },
    {
      shape: "a document that is the root container (https://alice.example/#me)",
      webId: "https://alice.example/#me",
      document: "https://alice.example/",
      subject: "<#me>",
    },
    {
      shape: "a document that is a container below the root (https://ruben.example/profile/#me)",
      webId: "https://ruben.example/profile/#me",
      document: "https://ruben.example/profile/",
      subject: "<#me>",
    },
    {
      shape: "a document address with a query (https://id.example/profile?user=alice#me)",
      webId: "https://id.example/profile?user=alice#me",
      document: "https://id.example/profile?user=alice",
      subject: "<#me>",
    },
    {
      shape: "host in upper case and default port, the document names the WebID in that spelling",
      webId: "https://Alice.Example:443/profile/card#me",
      document: "https://alice.example/profile/card",
      subject: "<https://Alice.Example:443/profile/card#me>",
    },
    {
      shape: "host in upper case, the document names the WebID relative to itself",
      webId: "https://Alice.Example/profile/card#me",
      document: "https://alice.example/profile/card",
      subject: "<#me>",
    },
    {
      shape: "host in upper case and a document that is a container",
      webId: "https://Alice.Example/#me",
      document: "https://alice.example/",
      subject: "<#me>",
    },
  ];

  it.each(shapes)("$shape", async ({ webId, document, subject }) => {
    const { dataset, requested } = datasetServing({ [document]: profile(subject, "https://pod.example/alice/") });

    // The way the app loads a profile: under the document's own address.
    expect(profileDocumentUri(webId)).toBe(document);
    await dataset.getResource(profileDocumentUri(webId) as `https://${string}`).read();

    expect(requested).toEqual([document]);
    expect(graphsHolding(dataset, "http://xmlns.com/foaf/0.1/name")).toEqual([document]);
    const facts = readProfileFacts(dataset, webId);
    expect(facts?.documentUri).toBe(document);
    expect(facts?.name).toBe("Alice");
    expect(facts?.storage).toEqual(["https://pod.example/alice/"]);
    expect(facts?.knows).toEqual(["https://bob.example/profile/card#me"]);
  });

  // The app loads profiles under the document's address. Code that hands
  // LDO the WebID itself gets a graph named after the WebID for a container
  // document; that graph holds the same document and is read as well.
  it.each(shapes)("also when the document was loaded under the WebID itself: $shape", async ({ webId, document, subject }) => {
    const { dataset, requested } = datasetServing({ [document]: profile(subject, "https://pod.example/alice/") });

    await dataset.getResource(webId as `https://${string}`).read();

    expect(requested).toEqual([document]);
    const facts = readProfileFacts(dataset, webId);
    expect(facts?.name).toBe("Alice");
    expect(facts?.storage).toEqual(["https://pod.example/alice/"]);
    expect(facts?.knows).toEqual(["https://bob.example/profile/card#me"]);
  });

  it("a WebID on an identity host names a storage and a catalog on another origin", async () => {
    const webId = "https://id.example/alice#me";
    const { dataset } = datasetServing({
      "https://id.example/alice": `
@prefix pim: <http://www.w3.org/ns/pim/space#> .
@prefix dcat: <http://www.w3.org/ns/dcat#> .
<#me> pim:storage <https://pod.example/alice/> ; dcat:catalog <https://pod.example/alice/data/catalog.ttl> .
`,
    });
    await dataset.getResource(profileDocumentUri(webId) as `https://${string}`).read();

    const facts = readProfileFacts(dataset, webId);

    expect(profileStorageRoot(facts)).toBe("https://pod.example/alice/");
    expect(resolveCatalogUri(facts, profileStorageRoot(facts))).toBe("https://pod.example/alice/data/catalog.ttl");
  });

  it.each([
    [["https://b.example/", "https://a.example/"]],
    [["https://a.example/", "https://b.example/"]],
    [["https://z.example/x/", "https://a.example/", "https://m.example/"]],
  ])("of several storages %j the first in the dataset's order is the storage root, as before", async (storages) => {
    const webId = "https://alice.example/profile/card#me";
    const { dataset } = datasetServing({
      "https://alice.example/profile/card": `
@prefix pim: <http://www.w3.org/ns/pim/space#> .
<#me> pim:storage ${storages.map((storage) => `<${storage}>`).join(", ")} .
`,
    });
    await dataset.getResource(profileDocumentUri(webId) as `https://${string}`).read();

    // What a read of the subject across the dataset lists first, which is what the app used before.
    const firstInDataset = dataset
      .match(namedNode(webId), namedNode("http://www.w3.org/ns/pim/space#storage"), null, null)
      .toArray()[0]?.object.value;

    expect(profileStorageRoot(readProfileFacts(dataset, webId))).toBe(firstInDataset);
    expect(storages).toContain(firstInDataset);
  });

  it("a document that differs from the profile only in its query does not lend its statements to the WebID", async () => {
    const webId = "https://id.example/profile?user=alice#me";
    const { dataset } = datasetServing({
      "https://id.example/profile?user=alice": profile("<#me>", "https://pod.example/alice/"),
      "https://id.example/profile?user=other": profile(`<${webId}>`, "https://pod.example/other/"),
    });

    // LDO keeps one resource per address without query, so whichever of the
    // two is asked for first is the only one it ever fetches.
    await dataset.getResource("https://id.example/profile?user=other").read();
    await dataset.getResource(profileDocumentUri(webId) as `https://${string}`).read();

    expect(graphsHolding(dataset, "http://xmlns.com/foaf/0.1/name")).toEqual(["https://id.example/profile?user=other"]);
    const facts = readProfileFacts(dataset, webId);
    expect(facts?.name).toBeUndefined();
    expect(facts?.storage).toEqual([]);
    expect(facts?.knows).toEqual([]);
  });
});
