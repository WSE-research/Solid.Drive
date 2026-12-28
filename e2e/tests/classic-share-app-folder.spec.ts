import { test, expect, freshLogin } from "../helpers/fixtures";
import { addContact, seedFile } from "../helpers/seed";
import { shot } from "../helpers/screenshots";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * The classic file list shows every folder that holds an `index.ttl` as a
 * one-file card. Sharing from such a card grants read access to the whole
 * folder, so a folder of another Solid app that has no catalog row must
 * not be shared that way, while a file that Solid.drive uploaded (it has a
 * row) still can.
 */

const TURTLE = "text/turtle";

test("Sharing a card of another app's folder without a catalog row shares nothing and says why", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  // A folder of another app in the app container: an index.ttl that reads like a file's, and another document.
  const folderName = `address-book-${Date.now()}`;
  const folder = `${peach.pod.appContainer}${folderName}/`;
  const index = await peach.authedFetch(`${folder}index.ttl`, {
    method: "PUT",
    headers: { "Content-Type": TURTLE },
    body: `@prefix schema: <http://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
<> a <http://schema.org/DigitalDocument> ;
  schema:name "Address book of another app" ;
  schema:encodingFormat "text/turtle" ;
  schema:contentSize "10" ;
  schema:uploadDate "${new Date().toISOString()}"^^xsd:dateTime ;
  schema:publisher <${peach.pod.webId}> .
`,
  });
  expect(index.ok).toBe(true);
  const secret = `${folder}taxes.pdf`;
  expect((await peach.authedFetch(secret, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: "secret" })).ok).toBe(true);
  await addContact(peach.authedFetch, peach.pod.webId, parni.pod.webId);

  const { page, close } = await freshLogin(browser, peach);
  await page.getByText("my-solid-app", { exact: true }).click();
  const card = page.locator("file-card").filter({ hasText: "Address book of another app" });
  await expect(card).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await card.getByRole("button", { name: /^(Share|Teilen)$/ }).click();

  // The owner is told why, and no contact is offered.
  const sharePanel = card.locator("share-panel");
  await expect(sharePanel.getByRole("alert")).toContainText("cannot be shared with anyone else", { timeout: UI_TIMEOUTS.medium });
  await expect(sharePanel.getByRole("button", { name: /^(Grant|Share|Freigeben)/ })).toHaveCount(0);
  await shot(page, "share refused for a folder without a row");

  // Nothing was granted: no access rule for the folder, and the contact cannot read the other document.
  expect((await peach.authedFetch(`${folder}.acl`)).status).toBe(404);
  expect((await parni.authedFetch(secret)).ok).toBe(false);
  expect((await parni.authedFetch(`${folder}index.ttl`)).ok).toBe(false);

  await close();
});

test("A file uploaded by Solid.drive can still be shared from its card", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `shareable-${Date.now()}.png`,
    classUri: "http://schema.org/ImageObject",
    mediaType: "image/png",
    title: "Shareable Photo",
    asset: "Birthday_Photo.png",
  });
  await addContact(peach.authedFetch, peach.pod.webId, parni.pod.webId);

  const { page, close } = await freshLogin(browser, peach);
  await page.getByText("my-solid-app", { exact: true }).click();
  const card = page.locator("file-card").filter({ hasText: "Shareable Photo" });
  await expect(card).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await card.getByRole("button", { name: /^(Share|Teilen)$/ }).click();
  const sharePanel = card.locator("share-panel");
  await sharePanel.locator("share-panel-row").getByRole("button").first().click();
  await expect(sharePanel.locator("share-panel-row").getByRole("button", { name: /^(Revoke|Widerrufen)$/ })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await expect(sharePanel.getByRole("alert")).toHaveCount(0);

  expect((await parni.authedFetch(seeded.binaryUri)).ok).toBe(true);

  await close();
});
