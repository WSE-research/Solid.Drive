/**
 * Runs the profile reader against the real LDO dataset, loaded the way
 * the app loads documents, to pin down the property the unit tests assume:
 * LDO stores each fetched document in a graph named after that document.
 */
import { describe, it, expect } from "vitest";
import { createSolidLdoDataset } from "@ldo/connected-solid";
import { DataFactory } from "n3";
import { profileStorageRoot, readProfileFacts } from "../profileFacts-file/profileFacts";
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
