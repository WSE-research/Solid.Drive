import { Parser } from "n3";
import { test, expect, freshLogin } from "../helpers/fixtures";
import { postFileAccessRequest, type PodIdentity } from "../helpers/seed";
import { openRequestsPanel } from "../helpers/ui-actions";
import { openMyFiles } from "../helpers/onedrive";
import { shot } from "../helpers/screenshots";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * The catalog is a document that other Solid apps can write as well. A row
 * that another app wrote for something that is no file or folder of
 * Solid.drive (the profile, a plain file in a folder, a whole folder named
 * through its `index.ttl`) must not make the app act on what it points
 * to: nothing is moved or opened to anyone, and the owner is told why.
 */

const TURTLE = "text/turtle";
const DOCUMENT_CLASS = "http://schema.org/DigitalDocument";

/**
 * Every IRI the owner's catalog names, as subject or object. Read as RDF,
 * not as text: once the app or a server has written the catalog, the server
 * may spell its IRIs relative to the catalog.
 */
async function catalogIris(authedFetch: typeof fetch, pod: PodIdentity): Promise<string[]> {
  const response = await authedFetch(pod.catalogUri, { headers: { Accept: TURTLE } });
  expect(response.ok).toBe(true);
  return new Parser({ baseIRI: pod.catalogUri })
    .parse(await response.text())
    .flatMap((statement) => [statement.subject, statement.object])
    .filter((term) => term.termType === "NamedNode")
    .map((term) => term.value);
}

/** Writes the owner's catalog with the storage root's row and one row that another app wrote. */
async function writeCatalogWithForeignRow(
  authedFetch: typeof fetch,
  pod: PodIdentity,
  row: { uri: string; title: string; accessUrl?: string },
): Promise<void> {
  const body = `@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <https://purl.org/solid-drive/catalog#> .
<${pod.catalogUri}> a dcat:Catalog ; dcat:dataset <${pod.storageRoot}>, <${row.uri}> .
<${pod.storageRoot}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${pod.webId}> .
<${row.uri}> a dcat:Dataset ; dcterms:conformsTo <${DOCUMENT_CLASS}> ;
  dcterms:title "${row.title}" ; dcterms:publisher <${pod.webId}> ;
  dcterms:modified "${new Date().toISOString()}" ;
  dcat:distribution <${row.uri}#dist> .
<${row.uri}#dist> a dcat:Distribution ; dcat:accessURL <${row.accessUrl ?? row.uri}> ; dcat:mediaType "text/plain" ; dcat:byteSize 5 .
`;
  const put = await authedFetch(pod.catalogUri, { method: "PUT", headers: { "Content-Type": TURTLE }, body });
  expect(put.ok).toBe(true);
}

/** Posts a request for every file of a class into an inbox, as another person's app would. */
async function postTypeAccessRequest(requesterFetch: typeof fetch, inboxUri: string, requesterWebId: string, classUri: string): Promise<void> {
  const body = `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix solid: <http://www.w3.org/ns/solid/access#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

<> a solid:TypeAccessRequest ;
   acl:agent <${requesterWebId}> ;
   solid:forClass <${classUri}> ;
   dcterms:created "${new Date().toISOString()}"^^xsd:dateTime .
`;
  const response = await requesterFetch(inboxUri, { method: "POST", headers: { "Content-Type": TURTLE }, body });
  expect(response.ok).toBe(true);
}

/** Searches My Files for a row's title and selects the hit. */
async function selectSearchHit(page: import("@playwright/test").Page, title: string): Promise<void> {
  await page.getByRole("searchbox", { name: "Search" }).fill(title);
  const hit = page.locator(".odl-files-row--file").filter({ hasText: title });
  await expect(hit).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await hit.click();
  await shot(page, `${title} selected`);
}

test("Moving a row of another app for a file in a folder to the Recycle bin leaves the folder's files where they are", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  // A folder with three files, and a catalog row that another app wrote for one of them.
  const folderName = `private-${Date.now()}`;
  const folder = `${peach.pod.storageRoot}${folderName}/`;
  const diary = `${folder}diary.txt`;
  const files = [diary, `${folder}taxes.txt`, `${folder}letters/2026.txt`];
  for (const file of files) {
    const put = await peach.authedFetch(file, { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "kept" });
    expect(put.ok).toBe(true);
  }
  const title = `Diary of another app ${Date.now()}`;
  await writeCatalogWithForeignRow(peach.authedFetch, peach.pod, { uri: diary, title });

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);

  // The row does not turn the folder into a file.
  await expect(page.locator(".odl-files-row--folder").filter({ hasText: folderName })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".odl-files-row--file").filter({ hasText: folderName })).toHaveCount(0);

  await selectSearchHit(page, title);
  await page.locator("selection-actions").getByRole("button", { name: "Move to bin", exact: true }).click();
  const dialog = page.locator("confirm-dialog");
  await expect(dialog).toContainText("does not stand for a file or folder that Solid.drive stores");
  await expect(dialog).toContainText("Remove only the entry");
  await shot(page, "remove only the entry");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(page.locator(".toast").last()).toContainText("was removed from your file list", { timeout: UI_TIMEOUTS.medium });

  for (const file of files) {
    expect((await peach.authedFetch(file)).status, file).toBe(200);
  }
  expect((await peach.authedFetch(`${peach.pod.storageRoot}trash/catalog.ttl`)).status).toBe(404);
  expect((await catalogIris(peach.authedFetch, peach.pod)).filter((iri) => iri.startsWith(diary))).toEqual([]);

  await close();
});

test("A row of another app that points at the profile does not change who can read the profile", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  const profile = `${peach.pod.storageRoot}profile/card`;
  const title = `Card of another app ${Date.now()}`;
  await writeCatalogWithForeignRow(peach.authedFetch, peach.pod, { uri: profile, title });
  const profileAclBefore = await (await peach.authedFetch(`${profile}.acl`)).text();
  expect((await fetch(profile)).status).toBe(200);

  // Parni asks for the row's container, and for every file of the row's class.
  await postFileAccessRequest(parni.authedFetch, peach.pod.inboxUri, parni.pod.webId, `${peach.pod.storageRoot}profile/`);
  await postTypeAccessRequest(parni.authedFetch, peach.pod.inboxUri, parni.pod.webId, DOCUMENT_CLASS);

  const { page, close } = await freshLogin(browser, peach);
  await openRequestsPanel(page);
  const items = page.locator("requests-panel-item");
  await expect(items).toHaveCount(2, { timeout: UI_TIMEOUTS.medium });

  // The file request names no file of Peach and offers nothing to approve.
  const fileRequest = items.filter({ hasText: `${peach.pod.storageRoot}profile/` });
  await expect(fileRequest).toHaveAttribute("data-invalid", "true", { timeout: UI_TIMEOUTS.medium });
  await expect(fileRequest.getByRole("button", { name: /^(Approve|Genehmigen)$/ })).toHaveCount(0);

  // The type request may be approved; it opens no row that is not a file of Peach.
  const typeRequest = items.filter({ hasNotText: `${peach.pod.storageRoot}profile/` });
  await typeRequest.getByRole("button", { name: /^(Approve|Genehmigen)$/ }).click();
  await expect(page.locator("requests-panel-item")).toHaveCount(1, { timeout: UI_TIMEOUTS.medium });
  await shot(page, "type request approved");

  // Sharing the row says why it cannot be shared, and offers nobody.
  await openMyFiles(page);
  await selectSearchHit(page, title);
  await page.locator("selection-actions").getByRole("button", { name: "Share", exact: true }).click();
  const sharePanel = page.locator(".odl-dialog-content share-panel");
  await expect(sharePanel.getByRole("alert")).toContainText("cannot be shared", { timeout: UI_TIMEOUTS.medium });
  await expect(sharePanel.getByRole("alert")).toContainText("points at your profile");
  await shot(page, "share refused for the profile");

  // Anyone can still read the profile, its access rule is as it was, and no rule was added for its container.
  expect((await fetch(profile)).status).toBe(200);
  expect(await (await peach.authedFetch(`${profile}.acl`)).text()).toBe(profileAclBefore);
  expect((await peach.authedFetch(`${peach.pod.storageRoot}profile/.acl`)).status).toBe(404);
  expect((await parni.authedFetch(`${peach.pod.storageRoot}profile/`)).ok).toBe(false);

  await close();
});

test("A row of another app that names a whole folder through its index.ttl moves, shares, and opens nothing in that folder", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  // A folder with a description of another app, three files, and a subfolder; the row names the folder as one file.
  const folderName = `private-${Date.now()}`;
  const folder = `${peach.pod.storageRoot}${folderName}/`;
  const files = [`${folder}diary.txt`, `${folder}taxes.txt`, `${folder}letters/2026.txt`];
  const description = await peach.authedFetch(`${folder}index.ttl`, {
    method: "PUT",
    headers: { "Content-Type": TURTLE },
    body: "<> a <http://example.org/FolderDescription> .",
  });
  expect(description.ok).toBe(true);
  for (const file of files) {
    const put = await peach.authedFetch(file, { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "kept" });
    expect(put.ok).toBe(true);
  }
  const title = `Folder of another app ${Date.now()}`;
  await writeCatalogWithForeignRow(peach.authedFetch, peach.pod, { uri: `${folder}index.ttl`, title, accessUrl: files[0] });

  // Parni asks for the folder, as for a file.
  await postFileAccessRequest(parni.authedFetch, peach.pod.inboxUri, parni.pod.webId, folder);

  const { page, close } = await freshLogin(browser, peach);

  // Approving the request grants nothing, says why, and leaves the request to be denied.
  await openRequestsPanel(page);
  const request = page.locator("requests-panel-item").filter({ hasText: folder });
  await expect(request).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await request.getByRole("button", { name: /^(Approve|Genehmigen)$/ }).click();
  await expect(page.locator(".requests-panel__error")).toContainText("holds more than one file", { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator("requests-panel-item").filter({ hasText: folder })).toHaveCount(1);
  await shot(page, "approval refused for a folder");

  // Sharing the row says why it cannot be shared.
  await openMyFiles(page);
  await selectSearchHit(page, title);
  await page.locator("selection-actions").getByRole("button", { name: "Share", exact: true }).click();
  const sharePanel = page.locator(".odl-dialog-content share-panel");
  await expect(sharePanel.getByRole("alert")).toContainText("cannot be shared", { timeout: UI_TIMEOUTS.medium });
  await expect(sharePanel.getByRole("alert")).toContainText("holds more than one file");
  await shot(page, "share refused for a folder");
  // Close, not Escape: Escape also clears the selection.
  await page.locator(".odl-dialog-content").getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".odl-dialog-content")).toHaveCount(0);

  // Moving it to the Recycle bin moves nothing: it offers to remove only the row from the list.
  await page.locator("selection-actions").getByRole("button", { name: "Move to bin", exact: true }).click();
  const dialog = page.locator("confirm-dialog");
  await expect(dialog).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await expect(dialog).toContainText("holds more than one file");
  await expect(dialog).toContainText("Remove only the entry");
  await shot(page, "only the row of a folder can be removed");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect.poll(async () => await catalogIris(peach.authedFetch, peach.pod), { timeout: UI_TIMEOUTS.medium }).not.toContain(`${folder}index.ttl`);

  // Every file is where it was, only the row is gone, nothing went to the Recycle bin, and nobody else can read any of it.
  for (const file of [`${folder}index.ttl`, ...files]) {
    expect((await peach.authedFetch(file)).status, file).toBe(200);
    expect((await parni.authedFetch(file)).ok, file).toBe(false);
  }
  expect((await peach.authedFetch(`${peach.pod.storageRoot}trash/catalog.ttl`)).status).toBe(404);
  expect((await peach.authedFetch(`${folder}.acl`)).status).toBe(404);
  expect(await catalogIris(peach.authedFetch, peach.pod)).not.toContain(`${folder}index.ttl`);

  await close();
});
