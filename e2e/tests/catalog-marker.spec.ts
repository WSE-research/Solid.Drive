import type { Page } from "@playwright/test";
import { Parser, Writer } from "n3";
import type { Quad } from "n3";
import { test, expect, freshLogin, type UserFixture } from "../helpers/fixtures";
import { seedFile } from "../helpers/seed";
import { openMyFiles } from "../helpers/onedrive";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * The Solid.Drive marker on the catalog and the catalog address, against
 * Community Solid Server (#234): a new catalog is marked, a catalog an
 * earlier version wrote gets the marker and keeps every statement (when it
 * holds comments, only with the next write the owner starts), another
 * app's catalog or an address book at the catalog address is left byte for
 * byte, a catalog link outside the storage is not used, and the profile
 * does not get a second catalog link. The e2e profile links the catalog
 * twice, from the WebID and from the profile document (`ensureProfileBasics`),
 * so every test here runs with a profile that has two catalog links.
 */

const DCAT = "http://www.w3.org/ns/dcat#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const DCTERMS = "http://purl.org/dc/terms/";
const SPECIFICATION = "https://purl.org/solid-drive/spec";

const profileDocumentOf = (user: UserFixture) => user.pod.webId.split("#")[0];

async function getDocument(user: UserFixture, url: string): Promise<{ body: string; quads: Quad[] }> {
  const response = await user.authedFetch(url, { headers: { Accept: "text/turtle" } });
  expect(response.ok, `GET ${url} returned ${response.status}`).toBe(true);
  const body = await response.text();
  return { body, quads: new Parser({ baseIRI: url }).parse(body) };
}

async function putDocument(user: UserFixture, url: string, body: string): Promise<void> {
  const response = await user.authedFetch(url, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body });
  expect(response.ok, `PUT ${url} returned ${response.status}`).toBe(true);
}

const isMarked = (quads: Quad[], catalogUri: string) =>
  quads.some((q) => q.subject.value === catalogUri && q.predicate.value === `${DCTERMS}conformsTo` && q.object.value === SPECIFICATION);

const nTriples = (quads: Quad[]) => new Set(new Writer({ format: "N-Triples" }).quadsToString(quads).trim().split("\n"));

/** The `dcat:catalog` statements of the profile document, as `subject -> object`. */
async function profileCatalogLinks(user: UserFixture): Promise<string[]> {
  const profileDocument = profileDocumentOf(user);
  const { quads } = await getDocument(user, profileDocument);
  return quads.filter((q) => q.predicate.value === `${DCAT}catalog`).map((q) => `${q.subject.value} -> ${q.object.value}`).sort();
}

async function patchProfile(user: UserFixture, change: { deletes?: string; inserts?: string }): Promise<void> {
  const profileDocument = profileDocumentOf(user);
  const clauses = [change.deletes ? `solid:deletes { ${change.deletes} }` : "", change.inserts ? `solid:inserts { ${change.inserts} }` : ""].filter(Boolean);
  const response = await user.authedFetch(profileDocument, {
    method: "PATCH",
    headers: { "Content-Type": "text/n3" },
    body: `@prefix solid: <http://www.w3.org/ns/solid/terms#> .\n_:patch a solid:InsertDeletePatch ;\n  ${clauses.join(" ;\n  ")} .`,
  });
  expect(response.ok, `PATCH ${profileDocument} returned ${response.status}`).toBe(true);
}

/** The two catalog links that `ensureProfileBasics` gives every e2e profile. */
const defaultLinks = (user: UserFixture) => `<${user.pod.webId}> <${DCAT}catalog> <${user.pod.catalogUri}> . <${profileDocumentOf(user)}> <${DCAT}catalog> <${user.pod.catalogUri}> .`;

async function uploadThroughCreateMenu(page: Page, fileName: string): Promise<void> {
  await page.locator("create-slot input[type=file]").setInputFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.getByPlaceholder("Add a title…").fill(fileName);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
}

const notice = (page: Page) => page.locator(".catalog-problem-notice");

function seedHoliday(user: UserFixture) {
  return seedFile({
    authedFetch: user.authedFetch,
    pod: user.pod,
    fileName: `holiday-${Date.now()}.png`,
    classUri: "http://schema.org/ImageObject",
    mediaType: "image/png",
    title: "Holiday Snapshot",
    asset: "Holiday_Photo.png",
  });
}

async function expectHolidayListed(page: Page): Promise<void> {
  await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  await expect(page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
}

test("a new catalog carries the marker", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  const fileName = `first-${Date.now()}.txt`;
  await uploadThroughCreateMenu(page, fileName);
  await expect(page.getByText("File uploaded successfully")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await close();

  const { body, quads } = await getDocument(peach, peach.pod.catalogUri);
  expect(isMarked(quads, peach.pod.catalogUri)).toBe(true);
  expect(quads.some((q) => q.subject.value === peach.pod.catalogUri && q.predicate.value === RDF_TYPE && q.object.value === `${DCAT}Catalog`)).toBe(true);
  expect(body).toContain(fileName);
});

const otherAppCatalog = `@prefix dcat: <${DCAT}> .
@prefix dcterms: <${DCTERMS}> .
<#catalog> a dcat:Catalog ;
  dcterms:title "Open weather data" ;
  dcat:dataset <#rainfall> .
<#rainfall> a dcat:Dataset ;
  dcterms:title "Rainfall 2026" ;
  dcat:distribution [ a dcat:Distribution ; dcat:downloadURL <https://data.example/rainfall.csv> ] .
`;

const addressBook = `@prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
@prefix dc: <http://purl.org/dc/elements/1.1/> .
<#this> a vcard:AddressBook ;
  dc:title "Contacts" .
<#alice> a vcard:Individual ;
  vcard:fn "Alice Example" ;
  vcard:inAddressBook <#this> .
`;

for (const [label, document, shownName] of [
  ["another app's catalog", otherAppCatalog, "Rainfall 2026"],
  ["an address book", addressBook, "Alice Example"],
] as const) {
  test(`${label} at the catalog address is left alone, and the owner is told that it is not a Solid.Drive catalog`, async ({ browser, peach }) => {
    test.setTimeout(TEST_TIMEOUTS.medium);
    await putDocument(peach, peach.pod.catalogUri, document);

    const { page, close } = await freshLogin(browser, peach);
    await openMyFiles(page);
    await expect(notice(page)).toContainText("is not a Solid.Drive catalog", { timeout: UI_TIMEOUTS.medium });
    await expect(notice(page)).toContainText(`<${peach.pod.catalogUri}> <${DCTERMS}conformsTo> <${SPECIFICATION}>`);
    await expect(notice(page)).toContainText("Move the document to another address, and Solid.Drive starts a new catalog here");
    await expect(page.getByText(shownName)).toHaveCount(0);

    await uploadThroughCreateMenu(page, `notes-${Date.now()}.txt`);
    await expect(
      page.getByText("Upload failed: The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved."),
    ).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await close();

    expect((await getDocument(peach, peach.pod.catalogUri)).body).toBe(document);
  });
}

for (const withoutType of [false, true]) {
  test(`a catalog an earlier version wrote${withoutType ? " without a type, as version 1.0 did on this server," : ""} gets the marker when My Files opens and keeps every statement`, async ({ browser, peach }) => {
    test.setTimeout(TEST_TIMEOUTS.medium);
    await seedHoliday(peach);
    if (withoutType) {
      const { quads } = await getDocument(peach, peach.pod.catalogUri);
      const untyped = quads.filter((q) => !(q.subject.value === peach.pod.catalogUri && q.predicate.value === RDF_TYPE));
      await putDocument(peach, peach.pod.catalogUri, new Writer({ format: "N-Triples" }).quadsToString(untyped));
    }
    const before = await getDocument(peach, peach.pod.catalogUri);
    expect(isMarked(before.quads, peach.pod.catalogUri)).toBe(false);

    const { page, close } = await freshLogin(browser, peach);
    await openMyFiles(page);
    await expect(notice(page)).toHaveCount(0);
    await expect
      .poll(async () => isMarked((await getDocument(peach, peach.pod.catalogUri)).quads, peach.pod.catalogUri), { timeout: UI_TIMEOUTS.medium })
      .toBe(true);
    await expectHolidayListed(page);
    await close();

    const after = nTriples((await getDocument(peach, peach.pod.catalogUri)).quads);
    for (const statement of nTriples(before.quads)) expect(after.has(statement), statement).toBe(true);
  });
}

test("a catalog an earlier version wrote that holds comments keeps its text when My Files opens, and gets the marker with the next upload", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  await seedHoliday(peach);
  const seeded = await getDocument(peach, peach.pod.catalogUri);
  expect(isMarked(seeded.quads, peach.pod.catalogUri)).toBe(false);
  const commented = `# My own notes about this catalog. Keep them.\n${seeded.body}`;
  await putDocument(peach, peach.pod.catalogUri, commented);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await expect(notice(page)).toHaveCount(0);
  await expectHolidayListed(page);
  // The write that opening My Files made into such a catalog followed its
  // first read at once; three seconds after the files are listed it would
  // have gone out. (The app keeps a connection open, so the network is
  // never idle.)
  await page.waitForTimeout(3_000);
  expect((await getDocument(peach, peach.pod.catalogUri)).body).toBe(commented);

  const fileName = `notes-${Date.now()}.txt`;
  await uploadThroughCreateMenu(page, fileName);
  await expect(page.getByText("File uploaded successfully")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await close();

  const after = await getDocument(peach, peach.pod.catalogUri);
  expect(isMarked(after.quads, peach.pod.catalogUri)).toBe(true);
  expect(after.body).toContain(fileName);
  const kept = nTriples(after.quads);
  for (const statement of nTriples(seeded.quads)) expect(kept.has(statement), statement).toBe(true);
});

test("a catalog link outside the storage is not used", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const elsewhere = "https://elsewhere.example/catalog.ttl";
  await seedHoliday(peach);
  await patchProfile(peach, { deletes: defaultLinks(peach), inserts: `<${peach.pod.webId}> <${DCAT}catalog> <${elsewhere}> .` });
  try {
    const { page, close } = await freshLogin(browser, peach);
    const requestedElsewhere: string[] = [];
    page.on("request", (request) => {
      if (request.url().startsWith("https://elsewhere.example/")) requestedElsewhere.push(request.url());
    });
    await openMyFiles(page);
    await expectHolidayListed(page);
    await close();
    expect(requestedElsewhere).toEqual([]);
  } finally {
    await patchProfile(peach, { deletes: `<${peach.pod.webId}> <${DCAT}catalog> <${elsewhere}> .`, inserts: defaultLinks(peach) });
  }
});

test("an upload does not give a profile with two catalog links a third", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const linksBefore = await profileCatalogLinks(peach);
  expect(linksBefore).toHaveLength(2);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await uploadThroughCreateMenu(page, `notes-${Date.now()}.txt`);
  await expect(page.getByText("File uploaded successfully")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await close();

  expect(await profileCatalogLinks(peach)).toEqual(linksBefore);
});

test("an upload does not give a profile that has only the old catalog link on the profile document a second link", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const webIdLink = `<${peach.pod.webId}> <${DCAT}catalog> <${peach.pod.catalogUri}> .`;
  await patchProfile(peach, { deletes: webIdLink });
  try {
    const linksBefore = await profileCatalogLinks(peach);
    expect(linksBefore).toEqual([`${profileDocumentOf(peach)} -> ${peach.pod.catalogUri}`]);

    const { page, close } = await freshLogin(browser, peach);
    await openMyFiles(page);
    const fileName = `notes-${Date.now()}.txt`;
    await uploadThroughCreateMenu(page, fileName);
    await expect(page.getByText("File uploaded successfully")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await close();

    expect(await profileCatalogLinks(peach)).toEqual(linksBefore);
    expect((await getDocument(peach, peach.pod.catalogUri)).body).toContain(fileName);
  } finally {
    await patchProfile(peach, { inserts: webIdLink });
  }
});

test("an upload links the catalog from the WebID when the only link, on the profile document, points outside the storage", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const outside = `<${profileDocumentOf(peach)}> <${DCAT}catalog> <https://elsewhere.example/catalog.ttl> .`;
  const webIdLink = `<${peach.pod.webId}> <${DCAT}catalog> <${peach.pod.catalogUri}> .`;
  await patchProfile(peach, { deletes: defaultLinks(peach), inserts: outside });
  try {
    const { page, close } = await freshLogin(browser, peach);
    await openMyFiles(page);
    await uploadThroughCreateMenu(page, `notes-${Date.now()}.txt`);
    await expect(page.getByText("File uploaded successfully")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await close();

    expect(await profileCatalogLinks(peach)).toEqual(
      [`${profileDocumentOf(peach)} -> https://elsewhere.example/catalog.ttl`, `${peach.pod.webId} -> ${peach.pod.catalogUri}`].sort(),
    );
  } finally {
    const links = await profileCatalogLinks(peach);
    await patchProfile(peach, { deletes: [outside, ...(links.includes(`${peach.pod.webId} -> ${peach.pod.catalogUri}`) ? [webIdLink] : [])].join(" "), inserts: defaultLinks(peach) });
  }
});
