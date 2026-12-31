import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { Parser } from "n3";
import { test, expect, freshLogin, type UserFixture } from "../helpers/fixtures";
import { seedFile } from "../helpers/seed";
import { navigateToView, openMyFiles } from "../helpers/onedrive";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * Names the Pod reserves at the top of My Files, against a real Community
 * Solid Server: a file or a folder named like one of the Pod's own folders
 * is refused there with a message that says why, and nothing is written.
 * The same names inside a folder still work. A Recycle Bin entry that points
 * at the inbox comes back next to the inbox, never into it, and the Recycle
 * Bin says so.
 * Nothing is moved into a `trash` folder that holds the user's own files.
 */

const english = JSON.parse(readFileSync(resolve(process.cwd(), "src/app/locales/en.json"), "utf8"));
const podNameMessage: string = english.fileExplorer.nameProblem["pod-system-name"];
const uploadSuccessMessage: string = english.fileUpload.uploadSuccess;
const restoredBesideMessage: string = english.oneDriveLayout.trashView.toast.restoredBesideReservedPlace;
const trashNotRecycleBinMessage: string = english.fileExplorer.deleteTrashNotRecycleBin;

/** The inbox's access rule, after checking that it really lets others send to the inbox. */
async function inboxRuleOf(user: UserFixture): Promise<string> {
  const rule = await bodyOf(user, `${user.pod.inboxUri}.acl`);
  expect(rule).toContain("Append");
  return rule;
}

const DCAT_DATASET = "http://www.w3.org/ns/dcat#dataset";
const DCTERMS_TITLE = "http://purl.org/dc/terms/title";

async function statusOf(user: UserFixture, uri: string): Promise<number> {
  return (await user.authedFetch(uri, { method: "HEAD" })).status;
}

async function bodyOf(user: UserFixture, uri: string): Promise<string> {
  const response = await user.authedFetch(uri);
  return response.ok ? response.text() : `status ${response.status}`;
}

async function uploadThroughCreateMenu(page: Page, fileName: string): Promise<void> {
  await page.locator("create-slot input[type=file]").setInputFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.getByPlaceholder("Add a title…").fill(fileName);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
}

async function createFolderThroughCreateMenu(page: Page, folderName: string): Promise<void> {
  await page.locator("create-slot").getByRole("button", { name: "Create or upload", exact: true }).click();
  await page.getByRole("menuitem", { name: "New folder" }).click();
  const dialog = page.locator(".odl-dialog--new-folder");
  await dialog.locator("#odl-new-folder-name").fill(folderName);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
}

/** Asks to move a file in the app folder to the Recycle Bin and confirms. */
async function confirmMoveToRecycleBin(page: Page, title: string): Promise<void> {
  await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  const fileRow = page.locator(".odl-files-row--file").filter({ hasText: title });
  await expect(fileRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await fileRow.click();
  await page.locator("selection-actions").getByRole("button", { name: "Move to bin", exact: true }).click();
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
}

/** Moves a file in the app folder to the Recycle Bin and waits until the move has finished. */
async function moveToRecycleBin(page: Page, title: string): Promise<void> {
  await confirmMoveToRecycleBin(page, title);
  await expect(page.locator(".toast").last()).toContainText("moved to the Recycle bin", { timeout: UI_TIMEOUTS.medium });
}

/** The Recycle Bin entry with this title, read from the Recycle Bin's catalog. */
async function recycleBinEntryTitled(user: UserFixture, title: string): Promise<string> {
  const catalogUri = `${user.pod.storageRoot}trash/catalog.ttl`;
  const quads = new Parser({ baseIRI: catalogUri }).parse(await bodyOf(user, catalogUri));
  const rows = quads.filter((quad) => quad.predicate.value === DCAT_DATASET).map((quad) => quad.object.value);
  const row = rows.find((rowUri) =>
    quads.some((quad) => quad.subject.value === rowUri && quad.predicate.value === DCTERMS_TITLE && quad.object.value === title),
  );
  if (!row) throw new Error(`No Recycle Bin entry titled "${title}" in ${catalogUri}`);
  return row.replace(/index\.ttl$/, "");
}

/** Rewrites a Recycle Bin entry's record of where it came from, as another app with write access could. */
async function pointEntryAt(user: UserFixture, entryUri: string, originalContainerUri: string, forgedContainerUri: string): Promise<void> {
  const tombstoneUri = `${entryUri}tombstone.ttl`;
  const tombstone = await bodyOf(user, tombstoneUri);
  const forged = tombstone.split(originalContainerUri).join(forgedContainerUri);
  expect(forged).not.toBe(tombstone);
  const response = await user.authedFetch(tombstoneUri, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body: forged });
  expect(response.ok).toBe(true);
}

test("refuses a file named inbox at the top of My Files, says why, and leaves the inbox and its access rule as they were", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.short);
  const inboxRuleBefore = await inboxRuleOf(peach);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await uploadThroughCreateMenu(page, "inbox");

  await expect(page.getByText(podNameMessage)).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  expect(await statusOf(peach, `${peach.pod.inboxUri}inbox`)).toBe(404);
  expect(await bodyOf(peach, `${peach.pod.inboxUri}.acl`)).toBe(inboxRuleBefore);

  await close();
});

test("refuses a folder named Settings at the top of My Files, says why, and creates nothing", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await createFolderThroughCreateMenu(page, "Settings");

  await expect(page.getByText(podNameMessage)).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  expect(await statusOf(peach, `${peach.pod.storageRoot}Settings/`)).toBe(404);
  expect(await statusOf(peach, `${peach.pod.storageRoot}settings/`)).toBe(404);

  await close();
});

test("refuses a file named Settings at the top of My Files, says why, and leaves an existing settings folder as it was", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.short);
  const prefsUri = `${peach.pod.storageRoot}settings/prefs.ttl`;
  const prefs = '<#me> <http://example.org/theme> "dark" .';
  const written = await peach.authedFetch(prefsUri, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body: prefs });
  expect(written.ok).toBe(true);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await uploadThroughCreateMenu(page, "Settings");

  await expect(page.getByText(podNameMessage)).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  expect(await bodyOf(peach, prefsUri)).toBe(prefs);
  expect(await statusOf(peach, `${peach.pod.storageRoot}Settings/`)).toBe(404);
  expect(await statusOf(peach, `${peach.pod.storageRoot}settings/Settings`)).toBe(404);

  await close();
});

test("accepts a folder named Settings and a file named inbox inside another folder", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const parentName = `e2e-docs-${Date.now()}`;
  const parentUri = `${peach.pod.storageRoot}${parentName}/`;

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await createFolderThroughCreateMenu(page, parentName);
  const parentRow = page.locator(".odl-files-row--folder").filter({ hasText: parentName });
  await expect(parentRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await parentRow.click();
  await expect(page.locator("nav.odl-breadcrumb")).toBeVisible();

  await createFolderThroughCreateMenu(page, "Settings");
  await expect(page.locator(".odl-files-row--folder").filter({ hasText: "Settings" })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  expect(await statusOf(peach, `${parentUri}Settings/`)).toBe(200);

  await uploadThroughCreateMenu(page, "inbox");
  await expect(page.getByText(uploadSuccessMessage)).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  expect(await statusOf(peach, `${parentUri}inbox/inbox`)).toBe(200);

  await close();
});

test("restores a Recycle Bin entry that points at the inbox next to the inbox, says so, and leaves the inbox and its access rule as they were", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const fileName = `holiday-${Date.now()}.png`;
  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName,
    classUri: "http://schema.org/ImageObject",
    mediaType: "image/png",
    title: "Holiday Snapshot",
    asset: "Holiday_Photo.png",
  });
  const inboxRuleBefore = await inboxRuleOf(peach);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToRecycleBin(page, "Holiday Snapshot");
  const entryUri = await recycleBinEntryTitled(peach, "Holiday Snapshot");
  await pointEntryAt(peach, entryUri, seeded.containerUri, peach.pod.inboxUri);

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Holiday Snapshot" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await trashRow.getByRole("button", { name: /^Restore/ }).click();

  await expect(page.getByText(restoredBesideMessage.replace("{{name}}", "Holiday Snapshot"))).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await expect(trashRow).toHaveCount(0);
  const besideInbox = `${peach.pod.storageRoot}inbox%20(restored)/`;
  expect(await statusOf(peach, `${besideInbox}${encodeURIComponent(fileName)}`)).toBe(200);
  expect(await statusOf(peach, `${peach.pod.inboxUri}index.ttl`)).toBe(404);
  expect(await statusOf(peach, `${peach.pod.inboxUri}${encodeURIComponent(fileName)}`)).toBe(404);
  expect(await bodyOf(peach, `${peach.pod.inboxUri}.acl`)).toBe(inboxRuleBefore);

  await close();
});

test("moves nothing to the Recycle Bin when the trash folder holds the user's own file, says why, keeps the photo in place, and leaves the user's own file unchanged", async ({ browser, peach }) => {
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
  const ownFileUri = `${peach.pod.storageRoot}trash/shopping%20list.txt`;
  const ownFile = await peach.authedFetch(ownFileUri, { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "milk, eggs" });
  expect(ownFile.ok).toBe(true);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await confirmMoveToRecycleBin(page, "Holiday Snapshot");

  await expect(page.getByText(trashNotRecycleBinMessage)).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  expect(await statusOf(peach, seeded.binaryUri)).toBe(200);
  expect(await bodyOf(peach, ownFileUri)).toBe("milk, eggs");
  expect(await statusOf(peach, `${peach.pod.storageRoot}trash/catalog.ttl`)).toBe(404);

  await close();
});
