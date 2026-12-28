import type { Page, Route } from "@playwright/test";
import { Parser } from "n3";
import { test, expect, freshLogin, type UserFixture } from "../helpers/fixtures";
import { loginAsViaUI } from "../helpers/login-ui";
import { seedFile } from "../helpers/seed";
import { openMyFiles } from "../helpers/onedrive";
import { shot } from "../helpers/screenshots";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * Reading and writing the catalog against Community Solid Server (#235):
 * a damaged catalog, a document that is not a catalog, or one that cannot
 * be loaded is reported and never written to; a catalog stored as JSON-LD
 * works; and a write keeps a row that another app adds at the same time,
 * also when the server sends no strong ETag. The unit suites cover the
 * same rules against an in-memory pod; this spec checks them against the
 * conversions, entity tags, and N3 Patch of a real server.
 */

const DCAT = "http://www.w3.org/ns/dcat#";
const DCTERMS = "http://purl.org/dc/terms/";
const SD = "https://purl.org/solid-drive/catalog#";

/** The catalog's statements for the pod root and one row per name, as N-Triples lines. */
function catalogRows(user: UserFixture, ...names: string[]): string {
  const { catalogUri, storageRoot, appContainer, webId } = user.pod;
  const lines = [
    `<${catalogUri}> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <${DCAT}Catalog> .`,
    `<${catalogUri}> <${DCAT}dataset> <${storageRoot}> .`,
    `<${storageRoot}> <${DCTERMS}conformsTo> <${SD}Folder> .`,
    `<${storageRoot}> <${DCTERMS}publisher> <${webId}> .`,
  ];
  for (const name of names) {
    const instance = `${appContainer}${name}/index.ttl`;
    lines.push(
      `<${catalogUri}> <${DCAT}dataset> <${instance}> .`,
      `<${instance}> <${DCTERMS}title> "${name}" .`,
      `<${instance}> <${SD}hasParent> <${appContainer}> .`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function putCatalog(user: UserFixture, body: string, contentType: string): Promise<void> {
  const response = await user.authedFetch(user.pod.catalogUri, { method: "PUT", headers: { "Content-Type": contentType }, body });
  expect(response.ok, `PUT ${user.pod.catalogUri} as ${contentType} returned ${response.status}`).toBe(true);
}

async function catalogAsStored(user: UserFixture, accept = "text/turtle, */*;q=0.1"): Promise<{ body: string; contentType: string }> {
  const response = await user.authedFetch(user.pod.catalogUri, { headers: { Accept: accept } });
  expect(response.ok).toBe(true);
  return { body: await response.text(), contentType: response.headers.get("Content-Type") ?? "" };
}

/** The rows of the stored catalog and each row's description, read as RDF, not as text. */
async function storedRows(user: UserFixture): Promise<Map<string, string | undefined>> {
  const { body } = await catalogAsStored(user, "text/turtle");
  const quads = new Parser({ baseIRI: user.pod.catalogUri }).parse(body);
  const rows = new Map<string, string | undefined>();
  for (const quad of quads) {
    if (quad.subject.value === user.pod.catalogUri && quad.predicate.value === `${DCAT}dataset`) rows.set(quad.object.value, undefined);
  }
  for (const quad of quads) {
    if (rows.has(quad.subject.value) && quad.predicate.value === `${DCTERMS}description`) rows.set(quad.subject.value, quad.object.value);
  }
  return rows;
}

/** Another app adds a row to the catalog with N3 Patch, the way the app itself does. */
async function anotherAppAddsRow(user: UserFixture, name: string): Promise<void> {
  const instance = `${user.pod.appContainer}${name}/index.ttl`;
  const response = await user.authedFetch(user.pod.catalogUri, {
    method: "PATCH",
    headers: { "Content-Type": "text/n3" },
    body: `@prefix solid: <http://www.w3.org/ns/solid/terms#> .
_:patch a solid:InsertDeletePatch ;
  solid:inserts { <${user.pod.catalogUri}> <${DCAT}dataset> <${instance}> . <${instance}> <${DCTERMS}title> "${name}" . } .`,
  });
  expect(response.ok, `PATCH by the other app returned ${response.status}`).toBe(true);
}

/** Picks a file in the Create menu, gives it a title, and submits the upload form. */
async function uploadThroughCreateMenu(page: Page, fileName: string): Promise<void> {
  await page.locator("create-slot input[type=file]").setInputFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.getByPlaceholder("Add a title…").fill(fileName);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
}

/**
 * Creates a folder through the Create menu. The dialog closes only after
 * the catalog write is done, so a caller that expects success waits for
 * that before it reads the catalog.
 */
async function createFolderThroughCreateMenu(page: Page, folderName: string, expectSuccess: boolean): Promise<void> {
  await page.locator("create-slot").getByRole("button", { name: "Create or upload", exact: true }).click();
  await page.getByRole("menuitem", { name: "New folder" }).click();
  const dialog = page.locator(".odl-dialog--new-folder");
  await dialog.locator("#odl-new-folder-name").fill(folderName);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  if (expectSuccess) await expect(dialog).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
}

const notice = (page: Page) => page.locator(".catalog-problem-notice");

test("a damaged catalog is reported, and opening My Files and uploading keep every row", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const damaged = `${catalogRows(peach, "before")}this line is not Turtle at all\n${catalogRows(peach, "after")}`;
  await putCatalog(peach, damaged, "text/turtle");

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);

  await expect(notice(page)).toContainText("Part of the catalog of your files", { timeout: UI_TIMEOUTS.medium });
  await expect(notice(page)).toContainText(peach.pod.catalogUri);
  await shot(page, "damaged catalog notice");

  await uploadThroughCreateMenu(page, `notes-${Date.now()}.txt`);
  await expect(page.getByText(/^Upload failed: Part of the catalog of your files cannot be read, so nothing was saved/)).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  expect((await catalogAsStored(peach)).body).toBe(damaged);
  await close();
});

test("text in the catalog document is not overwritten when My Files opens", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const commentsOnly = "# Notes on my catalog\n# Keep this document.\n";
  await putCatalog(peach, commentsOnly, "text/turtle");

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await expect(notice(page)).toContainText("is not a Solid.Drive catalog", { timeout: UI_TIMEOUTS.medium });
  await close();

  expect((await catalogAsStored(peach)).body).toBe(commentsOnly);

  const turtleThenText = `${catalogRows(peach, "kept")}Remember to back up the photos before Friday.\n`;
  await putCatalog(peach, turtleThenText, "text/turtle");
  const second = await freshLogin(browser, peach);
  await openMyFiles(second.page);
  await expect(notice(second.page)).toContainText("Part of the catalog of your files", { timeout: UI_TIMEOUTS.medium });
  await second.close();

  expect((await catalogAsStored(peach)).body).toBe(turtleThenText);
});

test("an upload or a new folder into plain text at the catalog address says that it is not a catalog", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const plainText = "Shopping list: milk, eggs, bread\n";
  await putCatalog(peach, plainText, "text/plain");

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await expect(notice(page)).toContainText("is not a Solid.Drive catalog", { timeout: UI_TIMEOUTS.medium });

  await uploadThroughCreateMenu(page, `notes-${Date.now()}.txt`);
  await expect(
    page.getByText("Upload failed: The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved."),
  ).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  await createFolderThroughCreateMenu(page, `folder-${Date.now()}`, false);
  await expect(
    page.getByText("Failed to create folder: The document at the address of your catalog is not a Solid.Drive catalog, so nothing was saved."),
  ).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  const stored = await catalogAsStored(peach);
  expect(stored.body).toBe(plainText);
  expect(stored.contentType).toContain("text/plain");
  await close();
});

test("a catalog that cannot be loaded is reported, not shown as empty", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  await putCatalog(peach, catalogRows(peach, "kept"), "text/turtle");

  // The server fails every read of the catalog from the first page load on.
  const context = await browser.newContext();
  await context.route(peach.pod.catalogUri, (route) =>
    route.request().method() === "GET" ? route.fulfill({ status: 500, body: "Internal Server Error" }) : route.continue(),
  );
  const page = await context.newPage();
  await loginAsViaUI(page, peach.email, peach.password);
  await openMyFiles(page);

  await expect(notice(page)).toContainText("could not be loaded", { timeout: UI_TIMEOUTS.medium });
  await context.close();
  expect((await catalogAsStored(peach)).body).toBe(catalogRows(peach, "kept"));
});

test("a catalog stored as JSON-LD lists its rows, and an upload and a new folder keep them", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    classUri: "http://schema.org/ImageObject",
    mediaType: "image/png",
    title: "Holiday Snapshot",
    asset: "Holiday_Photo.png",
  });
  // Store the seeded catalog as JSON-LD, the way another app might have written it.
  const asJsonLd = await catalogAsStored(peach, "application/ld+json");
  expect(asJsonLd.contentType).toContain("application/ld+json");
  await putCatalog(peach, asJsonLd.body, "application/ld+json");

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await expect(notice(page)).toHaveCount(0);
  await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  await expect(page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" })).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  const uploadName = `notes-${Date.now()}.txt`;
  await uploadThroughCreateMenu(page, uploadName);
  await expect(page.getByText("File uploaded successfully")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  const folderName = `folder-${Date.now()}`;
  await createFolderThroughCreateMenu(page, folderName, true);
  await expect(page.locator(".odl-files-row--folder").filter({ hasText: folderName })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await close();

  const stored = await catalogAsStored(peach, "application/ld+json");
  expect(stored.contentType).toContain("application/ld+json");
  for (const expected of ["Holiday Snapshot", uploadName, folderName]) {
    expect(stored.body).toContain(expected);
  }
});

/**
 * Serves the catalog to the app without a strong ETag (and, if asked,
 * without N3 Patch), and lets another app add a row right after the app's
 * first read of it, before the app writes.
 */
async function serveWithoutStrongEtag(page: Page, user: UserFixture, options: { withoutN3Patch: boolean }): Promise<void> {
  let otherAppWrote = false;
  await page.route(user.pod.catalogUri, async (route: Route) => {
    const method = route.request().method();
    if (method !== "GET" && method !== "HEAD") return route.continue();
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers.etag;
    if (options.withoutN3Patch) delete headers["accept-patch"];
    const body = method === "GET" ? await response.body() : undefined;
    if (method === "GET" && !otherAppWrote && response.ok()) {
      otherAppWrote = true;
      // Past the one-second resolution of Last-Modified, so the change is visible to it.
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      await anotherAppAddsRow(user, "from-other-app");
    }
    await route.fulfill({ status: response.status(), headers, body });
  });
}

for (const withoutN3Patch of [false, true]) {
  test(`a description change keeps a row another app adds at the same time, on a server without strong ETags${withoutN3Patch ? " or N3 Patch" : ""}`, async ({ browser, peach }) => {
    test.setTimeout(TEST_TIMEOUTS.medium);
    const seeded = await seedFile({
      authedFetch: peach.authedFetch,
      pod: peach.pod,
      fileName: `holiday-${Date.now()}.png`,
      classUri: "http://schema.org/ImageObject",
      mediaType: "image/png",
      title: "Holiday Snapshot",
      asset: "Holiday_Photo.png",
    });

    const { page, close } = await freshLogin(browser, peach);
    await openMyFiles(page);
    await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
    await page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" }).click({ timeout: UI_TIMEOUTS.medium });
    await page.getByRole("button", { name: "Details", exact: true }).click();
    const description = page.locator("detail-panel .odl-editable-description__input");
    await expect(description).toBeEnabled({ timeout: UI_TIMEOUTS.medium });

    // The description goes into the catalog row through the session's own fetch, past this route.
    await serveWithoutStrongEtag(page, peach, { withoutN3Patch });
    await description.fill("Taken at the lake");
    await description.press("Enter");
    await expect
      .poll(async () => (await storedRows(peach)).get(seeded.instanceUri), { timeout: UI_TIMEOUTS.medium })
      .toBe("Taken at the lake");
    await expect(page.getByText("Could not save description")).toHaveCount(0);
    // A later reload may still be inside the route when the page closes.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await close();

    expect((await storedRows(peach)).has(`${peach.pod.appContainer}from-other-app/index.ttl`)).toBe(true);
  });
}
