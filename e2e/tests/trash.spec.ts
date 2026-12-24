import { Parser } from "n3";
import { test, expect, freshLogin } from "../helpers/fixtures";
import { seedFile, shareFileWith, type PodIdentity } from "../helpers/seed";
import { openMyFiles, navigateToView } from "../helpers/onedrive";
import { shot } from "../helpers/screenshots";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

const DCAT_DATASET = "http://www.w3.org/ns/dcat#dataset";
const DCTERMS_TITLE = "http://purl.org/dc/terms/title";

/**
 * Coverage for Recycle Bin operations.
 *
 * Soft deletion moves a resource into the pod-wide `trash/` container.
 * Restoration must recreate the resource at its original URI and restore its
 * associated ACL. Permanent deletion removes the trashed resource completely,
 * either individually or through "Empty recycle bin".
 *
 * The initial move-to-bin flow is covered in `onedrive-selection.spec.ts`.
 * These tests focus on operations performed after an item has entered the
 * Recycle Bin: restore, permanent deletion, bulk deletion, and retention-based
 * cleanup.
 */

const SEEDED_FILE = {
  classUri: "http://schema.org/ImageObject",
  mediaType: "image/png",
  asset: "Holiday_Photo.png",
} as const;

/** `trash/catalog.ttl` at the pod storage root. */
function trashCatalogUri(pod: PodIdentity): string {
  return `${pod.storageRoot}trash/catalog.ttl`;
}

/**
 * Resolves a trashed item's container from the trash catalog.
 *
 * Trash container names are UUIDs, so the URI cannot be derived from the
 * original filename. The catalog is therefore the source of truth.
 */
async function findTrashItemContainerUri(
  authedFetch: typeof fetch,
  pod: PodIdentity,
  title: string,
): Promise<string> {
  const catalogUri = trashCatalogUri(pod);
  const deadline = Date.now() + UI_TIMEOUTS.medium;

  while (true) {
    const response = await authedFetch(catalogUri);
    if (response.ok) {
      const quads = new Parser({ baseIRI: catalogUri }).parse(await response.text());
      const datasetUris = quads.filter((quad) => quad.predicate.value === DCAT_DATASET).map((quad) => quad.object.value);
      for (const datasetUri of datasetUris) {
        const hasMatchingTitle = quads.some(
          (quad) => quad.subject.value === datasetUri && quad.predicate.value === DCTERMS_TITLE && quad.object.value === title,
        );
        if (hasMatchingTitle) return datasetUri.replace(/index\.ttl$/, "");
      }
    }
    if (Date.now() >= deadline) {
      throw new Error(`No trash catalog entry titled "${title}" found at ${catalogUri} (last fetch: ${response.status})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/**
 * Moves a file to the Recycle Bin through the UI and verifies that it
 * disappears from its original folder.
 *
 * @param alreadyInFolder Whether the page is already inside `my-solid-app`.
 * @param settleTimeout How long the move may take after the confirmation.
 *   A file takes a few requests; a container that is moved as a whole
 *   folder takes many more, so its callers pass a longer limit.
 */
async function moveToBinViaUi(
  page: import("@playwright/test").Page,
  title: string,
  alreadyInFolder = false,
  settleTimeout: number = UI_TIMEOUTS.medium,
): Promise<void> {
  if (!alreadyInFolder) {
    await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  }
  const fileRow = page.locator(".odl-files-row--file").filter({ hasText: title });
  await expect(fileRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await fileRow.click();
  await page.locator("selection-actions").getByRole("button", { name: "Move to bin", exact: true }).click();
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(fileRow).toHaveCount(0, { timeout: settleTimeout });
  // The row can disappear from a live container listing before the soft
  // delete's own catalog/tombstone writes have landed; the success toast
  // only fires once that full write has settled, so callers that close
  // the page or navigate away right after this must wait for it too.
  await expect(page.locator(".toast").last()).toContainText("moved to the Recycle bin", { timeout: settleTimeout });
  await shot(page, `${title} moved to recycle bin`);
}

/**
 * Creates a folder via the Create menu, in whatever container is currently
 * open, and returns its name. The name needs no URL encoding, so it is also
 * the folder's last path segment.
 */
async function createFolderViaUi(page: import("@playwright/test").Page): Promise<string> {
  const folderName = `e2e-folder-${Date.now()}`;
  await page
    .locator("create-slot")
    .getByRole("button", { name: "Create or upload", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "New folder" }).click();

  const dialog = page.locator(".odl-dialog--new-folder");
  await dialog.locator("#odl-new-folder-name").fill(folderName);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator(".odl-files-row--folder").filter({ hasText: folderName }),
  ).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  return folderName;
}

/**
 * Moves a folder to the Recycle Bin through the UI. A folder row navigates
 * on click, so selecting it needs its hover-revealed checkbox instead of
 * the row click `moveToBinViaUi` uses for files.
 */
async function moveFolderToBinViaUi(page: import("@playwright/test").Page, folderName: string): Promise<void> {
  const folderRow = page.locator(".odl-files-row--folder").filter({ hasText: folderName });
  await expect(folderRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await folderRow.hover();
  await folderRow.getByRole("checkbox", { name: "Select" }).click();
  await expect(folderRow).toHaveAttribute("aria-selected", "true");

  await page.locator("selection-actions").getByRole("button", { name: "Move to bin", exact: true }).click();
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(folderRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".toast").last()).toContainText("moved to the Recycle bin", { timeout: UI_TIMEOUTS.medium });
  await shot(page, `${folderName} moved to recycle bin`);
}

test("Restore returns a folder to My Files and removes it from the Recycle bin", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  const folderName = await createFolderViaUi(page);
  await moveFolderToBinViaUi(page, folderName);

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: folderName });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  await trashRow.getByRole("button", { name: /^Restore/ }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".toast").last()).toContainText(folderName);
  await shot(page, `${folderName} restored`);

  // Fresh context, same reasoning as the file restore test: LDO's subject
  // cache must not serve stale pre-restore state.
  await close();
  const after = await freshLogin(browser, peach);
  await openMyFiles(after.page);
  await expect(
    after.page.locator(".odl-files-row--folder").filter({ hasText: folderName }),
  ).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await shot(after.page, `${folderName} back at its original location`);

  await after.close();
});

test("Move to bin on a folder of another app that is shown as a file keeps everything in it, and Restore brings it all back", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  // An address book as another Solid app lays it out: an index.ttl next to
  // data files and a subfolder. It has no catalog row. Because it holds an
  // index.ttl, My Files shows the folder as a file.
  const name = `contacts-${Date.now()}`;
  const book = `${peach.pod.appContainer}${name}/`;
  // Path, Turtle body, and a word of the body to recognize it by (the server re-serializes Turtle).
  const resources: Array<[path: string, body: string, marker: string]> = [
    ["index.ttl", '<#this> a <http://www.w3.org/2006/vcard/ns#AddressBook> .', "AddressBook"],
    ["people.ttl", '<#index> <http://purl.org/dc/terms/title> "People" .', "People"],
    ["groups.ttl", '<#index> <http://purl.org/dc/terms/title> "Groups" .', "Groups"],
    ["Person/a1/index.ttl", '<#this> <http://www.w3.org/2006/vcard/ns#fn> "Ada" .', "Ada"],
  ];
  for (const [path, body] of resources) {
    const put = await peach.authedFetch(`${book}${path}`, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body });
    expect(put.ok).toBe(true);
  }

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  // The address book goes to the Recycle Bin as a whole folder (copy of
  // every resource, catalog snapshot, tombstone), which on a busy CI runner
  // takes longer than a single file.
  await moveToBinViaUi(page, name, false, UI_TIMEOUTS.long * 2);

  // Nothing is left in place, and every resource is in the trash entry: none exists nowhere.
  expect((await peach.authedFetch(book)).status).toBe(404);
  const trashItem = await findTrashItemContainerUri(peach.authedFetch, peach.pod, name);
  for (const [path, , marker] of resources) {
    const trashed = await peach.authedFetch(`${trashItem}payload/${path}`);
    expect(trashed.status).toBe(200);
    expect(await trashed.text()).toContain(marker);
  }

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: name });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await shot(page, "folder of another app in the recycle bin");

  await trashRow.getByRole("button", { name: /^Restore/ }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".toast").last()).toContainText(name);

  for (const [path, , marker] of resources) {
    const restored = await peach.authedFetch(`${book}${path}`);
    expect(restored.status).toBe(200);
    expect(await restored.text()).toContain(marker);
  }

  await close();
});

test("Delete permanently from the Recycle bin removes a trashed folder for good", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  const folderName = await createFolderViaUi(page);
  await moveFolderToBinViaUi(page, folderName);

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: folderName });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  const trashContainerUri = await findTrashItemContainerUri(peach.authedFetch, peach.pod, folderName);

  await trashRow.getByRole("button", { name: /^Delete permanently/ }).click();
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await shot(page, `${folderName} permanently deleted`);

  // The physical trash payload is gone too, not just the row.
  await expect
    .poll(async () => (await peach.authedFetch(trashContainerUri)).status, { timeout: UI_TIMEOUTS.medium })
    .toBe(404);

  await close();
});

test("Restore returns the file to My Files, removes it from the Recycle bin, and preserves its ACL", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });
  // Grant another user access before deletion so the test can verify that
  // restoration preserves the resource's ACL rather than rebuilding a new one.
  await shareFileWith(peach.authedFetch, peach.pod, parni.pod.webId, seeded.containerUri);
  const aclBeforeDelete = await peach.authedFetch(`${seeded.containerUri}.acl`);
  expect(aclBeforeDelete.ok).toBe(true);
  const originalAclBody = await aclBeforeDelete.text();

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToBinViaUi(page, "Holiday Snapshot");

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Holiday Snapshot" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  await trashRow.getByRole("button", { name: /^Restore/ }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".toast").last()).toContainText("Holiday Snapshot");
  await shot(page, "Holiday Snapshot restored");

  // Restored at its exact original location, in a fresh context so LDO's
  // subject cache does not serve stale pre-restore state.
  await close();
  const after = await freshLogin(browser, peach);
  await openMyFiles(after.page);
  await after.page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  await expect(
    after.page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" }),
  ).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await shot(after.page, "Holiday Snapshot back at its original location");

  const aclAfterRestore = await peach.authedFetch(`${seeded.containerUri}.acl`);
  expect(aclAfterRestore.ok).toBe(true);
  expect(await aclAfterRestore.text()).toBe(originalAclBody);

  await after.close();
});

/**
 * Names whose URL needs encoding. The upload's description document is
 * written by LDO, which only these end-to-end tests run for real, so each
 * escape (`%20`, `%23`, `%25`, `%2B`) goes through it once.
 */
const AWKWARD_NAMES = [
  { label: "# and a space", fileName: (stamp: number) => `Track #${stamp}.mp3` },
  { label: "a percent sign", fileName: (stamp: number) => `100% done ${stamp}.txt` },
  { label: "a plus sign", fileName: (stamp: number) => `a+b ${stamp}.txt` },
];

for (const { label, fileName: nameFor } of AWKWARD_NAMES) {
  test(`A file whose name holds ${label} is stored where its row says, and comes back to the same URL from the Recycle bin`, async ({ browser, peach }) => {
    test.setTimeout(TEST_TIMEOUTS.long);

    const fileName = nameFor(Date.now());
    const segment = encodeURIComponent(fileName);
    const binaryUri = `${peach.pod.appContainer}${segment}/${segment}`;
    const content = "not really audio";

    const { page, close } = await freshLogin(browser, peach);
    await openMyFiles(page);
    await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
    await page.locator("create-slot").getByRole("button", { name: "Create or upload", exact: true }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "Upload files" }).click();
    await (await chooser).setFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from(content) });
    // One file opens the upload form, which asks for a title.
    await page.getByPlaceholder("Add a title…").fill(fileName);
    await page.getByRole("button", { name: "Upload", exact: true }).click();

    // The row shows up without a reload, and the URL the catalog names holds the file.
    await expect(page.locator(".odl-files-row--file").filter({ hasText: fileName })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await shot(page, `file with ${label} in its name uploaded`);
    const stored = await peach.authedFetch(binaryUri);
    expect(stored.status).toBe(200);
    expect(await stored.text()).toBe(content);

    await moveToBinViaUi(page, fileName, true);
    expect((await peach.authedFetch(binaryUri)).status).toBe(404);

    await navigateToView(page, "Recycle bin");
    const trashRow = page.locator("trash-row").filter({ hasText: fileName });
    await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await trashRow.getByRole("button", { name: /^Restore/ }).click();
    await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
    await shot(page, `file with ${label} in its name restored`);

    const restored = await peach.authedFetch(binaryUri);
    expect(restored.status).toBe(200);
    expect(await restored.text()).toBe(content);

    await close();
  });
}

/**
 * Deletes "Holiday Snapshot", recreates a file under the exact same name,
 * and returns a fresh browser context sitting on the Recycle bin with the
 * trashed item's Restore button ready to click. The shared setup for every
 * restore-conflict test below.
 *
 * @param shareWithWebId When given, the file is shared with this contact
 * before it is deleted, so the trash entry carries an access-rule snapshot.
 */
async function setUpRestoreConflict(
  browser: import("@playwright/test").Browser,
  peach: import("../helpers/fixtures").UserFixture,
  shareWithWebId?: string,
): Promise<{
  page: import("@playwright/test").Page;
  close: () => Promise<void>;
  trashRow: import("@playwright/test").Locator;
  /** The file as it was before it was deleted. */
  trashed: import("../helpers/seed").SeededFile;
}> {
  const fileName = `holiday-${Date.now()}.png`;
  const trashed = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });
  if (shareWithWebId) {
    await shareFileWith(peach.authedFetch, peach.pod, shareWithWebId, trashed.containerUri);
  }

  const started = await freshLogin(browser, peach);
  await openMyFiles(started.page);
  await moveToBinViaUi(started.page, "Holiday Snapshot");
  await started.close();

  // Recreates the file under the exact same name: the same setup that
  // produces a real restore conflict, not a synthetic occupied resource.
  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });

  // Fresh browser context: the recreation above happened outside any open
  // session, and a session that had the folder open before it must not
  // serve a pre-write view of it.
  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Holiday Snapshot" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  await trashRow.getByRole("button", { name: /^Restore/ }).click();
  const dialog = page.locator(".odl-dialog--restore-conflict");
  await expect(dialog).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await expect(dialog).toContainText('"Holiday Snapshot" already exists');

  return { page, close, trashRow, trashed };
}

test("Restore conflict: cancelling leaves both the trashed and the current version untouched", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  const { page, close, trashRow } = await setUpRestoreConflict(browser, peach);
  await shot(page, "restore conflict dialog");

  await page.locator(".odl-dialog--restore-conflict").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".odl-dialog--restore-conflict")).toHaveCount(0);

  // Nothing moved: the trashed copy is still there, and My Files still
  // shows exactly the one file that was already occupying the location.
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await navigateToView(page, "My Files");
  await page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  await expect(page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" })).toHaveCount(1, { timeout: UI_TIMEOUTS.medium });
  await shot(page, "restore conflict cancelled");

  await close();
});

test("Restore conflict: keep both restores the trashed file alongside the current one", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const { page, close, trashRow } = await setUpRestoreConflict(browser, peach);
  await shot(page, "restore conflict dialog");

  await page.locator(".odl-dialog--restore-conflict").getByRole("button", { name: "Keep both" }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".toast").last()).toContainText("Holiday Snapshot");

  await close();
  const after = await freshLogin(browser, peach);
  await openMyFiles(after.page);
  await after.page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  await expect(
    after.page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" }),
  ).toHaveCount(2, { timeout: UI_TIMEOUTS.medium });
  await shot(after.page, "restore conflict kept both");

  await after.close();
});

test("Restore conflict: keep both of a shared file leaves the owner in control of the restored copy, and the contact can still read it", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const { page, close, trashRow, trashed } = await setUpRestoreConflict(browser, peach, parni.pod.webId);

  await page.locator(".odl-dialog--restore-conflict").getByRole("button", { name: "Keep both" }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  // The last toast is the success message: no warning that sharing was not restored follows it.
  await expect(page.locator(".toast").last()).toContainText("Holiday Snapshot");
  await shot(page, "shared file restored next to the current one");
  await close();

  // The restored copy has a new URL, and its saved access rule was written
  // for the old one. Restored unchanged, nothing in the rule would apply
  // to the copy, and the server would refuse everyone, the owner included.
  const restoredContainerUri = `${trashed.containerUri.replace(/\/$/, "")}%20(restored)/`;
  const restoredBinaryUri = `${restoredContainerUri}${trashed.binaryUri.slice(trashed.containerUri.length)}`;
  expect((await peach.authedFetch(restoredBinaryUri)).status).toBe(200);
  const restoredAcl = await peach.authedFetch(`${restoredContainerUri}.acl`);
  expect(restoredAcl.status).toBe(200);
  const restoredAclBody = await restoredAcl.text();
  expect(restoredAclBody).toContain(`<${restoredContainerUri}>`);
  expect(restoredAclBody).not.toContain(`<${trashed.containerUri}>`);
  expect((await parni.authedFetch(restoredBinaryUri)).status).toBe(200);
  // The owner can also remove it again.
  expect((await peach.authedFetch(restoredBinaryUri, { method: "DELETE" })).ok).toBe(true);
});

test("Restore conflict: replace moves the current file to the Recycle bin and restores the trashed one in its place", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const { page, close } = await setUpRestoreConflict(browser, peach);
  await shot(page, "restore conflict dialog");

  await page.locator(".odl-dialog--restore-conflict").getByRole("button", { name: "Replace current version" }).click();
  // Not asserting the trash row count here: the file being displaced also
  // lands in the bin under the same name, so a name-filtered locator on
  // "Holiday Snapshot" never actually reaches zero. The toast is the
  // reliable signal that this particular restore finished.
  await expect(page.locator(".toast").last()).toContainText("Holiday Snapshot", { timeout: UI_TIMEOUTS.medium });

  await close();
  const after = await freshLogin(browser, peach);
  await openMyFiles(after.page);
  await after.page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" }).click();
  await expect(
    after.page.locator(".odl-files-row--file").filter({ hasText: "Holiday Snapshot" }),
  ).toHaveCount(1, { timeout: UI_TIMEOUTS.medium });
  await shot(after.page, "restore conflict replaced");

  // The file that had been occupying the spot is the one now in the bin,
  // not lost: exactly one trashed item remains.
  await navigateToView(after.page, "Recycle bin");
  await expect(after.page.locator("trash-row").filter({ hasText: "Holiday Snapshot" })).toHaveCount(1, { timeout: UI_TIMEOUTS.medium });

  await after.close();
});

test("Restore succeeds for a resource with no ACL of its own, and does not create one", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });
  const aclBeforeDelete = await peach.authedFetch(`${seeded.containerUri}.acl`);
  expect(aclBeforeDelete.status).toBe(404);

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToBinViaUi(page, "Holiday Snapshot");

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Holiday Snapshot" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });

  await trashRow.getByRole("button", { name: /^Restore/ }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator(".toast").last()).toContainText("Holiday Snapshot");
  await shot(page, "Holiday Snapshot restored with no ACL");

  const aclAfterRestore = await peach.authedFetch(`${seeded.containerUri}.acl`);
  expect(aclAfterRestore.status).toBe(404);

  await close();
});

test("Delete permanently from the Recycle bin removes the trash copy for good", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToBinViaUi(page, "Holiday Snapshot");

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Holiday Snapshot" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  const trashContainerUri = await findTrashItemContainerUri(peach.authedFetch, peach.pod, "Holiday Snapshot");

  await trashRow.getByRole("button", { name: /^Delete permanently/ }).click();
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();

  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator("trash-empty")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await shot(page, "Holiday Snapshot permanently deleted");

  // Nothing left registered in the trash catalog. The catalog write can
  // still be settling when the success toast appears, so a single read
  // right after it can catch the entry before it's gone.
  await expect
    .poll(
      async () => {
        const catalogResponse = await peach.authedFetch(trashCatalogUri(peach.pod));
        return catalogResponse.ok ? await catalogResponse.text() : "";
      },
      { timeout: UI_TIMEOUTS.medium },
    )
    .not.toContain("Holiday Snapshot");

  // The physical trash container is gone too, not just the catalog row.
  await expect
    .poll(async () => (await peach.authedFetch(trashContainerUri)).status, { timeout: UI_TIMEOUTS.medium })
    .toBe(404);

  await close();
});

test("Empty recycle bin permanently deletes every trashed item at once", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });
  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `sunset-${Date.now()}.png`,
    title: "Sunset Snapshot",
    ...SEEDED_FILE,
  });

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToBinViaUi(page, "Holiday Snapshot");
  await moveToBinViaUi(page, "Sunset Snapshot", true);

  await navigateToView(page, "Recycle bin");
  await expect(page.locator("trash-row")).toHaveCount(2, { timeout: UI_TIMEOUTS.medium });
  const holidayContainerUri = await findTrashItemContainerUri(peach.authedFetch, peach.pod, "Holiday Snapshot");
  const sunsetContainerUri = await findTrashItemContainerUri(peach.authedFetch, peach.pod, "Sunset Snapshot");

  await page.getByRole("button", { name: "Empty recycle bin", exact: true }).click();
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();

  await expect(page.locator("trash-row")).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect(page.locator("trash-empty")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await shot(page, "recycle bin emptied");
  // The button itself disappears along with the last row.
  await expect(page.getByRole("button", { name: "Empty recycle bin", exact: true })).toHaveCount(0);

  const catalogResponse = await peach.authedFetch(trashCatalogUri(peach.pod));
  const catalogBody = catalogResponse.ok ? await catalogResponse.text() : "";
  expect(catalogBody).not.toContain("Holiday Snapshot");
  expect(catalogBody).not.toContain("Sunset Snapshot");

  // Both physical trash containers are gone too, not just the catalog rows.
  await expect
    .poll(async () => (await peach.authedFetch(holidayContainerUri)).status, { timeout: UI_TIMEOUTS.medium })
    .toBe(404);
  await expect
    .poll(async () => (await peach.authedFetch(sunsetContainerUri)).status, { timeout: UI_TIMEOUTS.medium })
    .toBe(404);

  await close();
});

test("An item past its retention window is purged the moment the Recycle bin is opened", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToBinViaUi(page, "Holiday Snapshot");

  // Back-date the tombstone's expiresAt to force it past retention,
  // mirroring what softDeleteFile itself writes but with a past timestamp.
  const trashItemContainerUri = await findTrashItemContainerUri(peach.authedFetch, peach.pod, "Holiday Snapshot");
  const tombstoneUri = `${trashItemContainerUri}tombstone.ttl`;
  const tombstoneResponse = await peach.authedFetch(tombstoneUri);
  expect(tombstoneResponse.ok).toBe(true);
  const currentTombstone = await tombstoneResponse.text();
  const pastExpiry = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const expiredTombstone = currentTombstone.replace(
    /(<http:\/\/purl\.org\/dc\/terms\/valid>\s+)"[^"]+"/,
    `$1"${pastExpiry}"`,
  );
  expect(expiredTombstone).not.toBe(currentTombstone);
  const putResponse = await peach.authedFetch(tombstoneUri, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body: expiredTombstone,
  });
  expect(putResponse.ok).toBe(true);

  await navigateToView(page, "Recycle bin");

  // The expired row never renders because the catalog is re-read and the expired item is purged immediately.
  await expect(page.locator("trash-empty")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await expect
    .poll(async () => (await peach.authedFetch(trashItemContainerUri)).status, { timeout: UI_TIMEOUTS.medium })
    .toBe(404);
  await shot(page, "expired item auto-purged");

  await close();
});

test("An item still within its retention window remains in the Recycle bin", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `holiday-${Date.now()}.png`,
    title: "Holiday Snapshot",
    ...SEEDED_FILE,
  });

  const { page, close } = await freshLogin(browser, peach);
  await openMyFiles(page);
  await moveToBinViaUi(page, "Holiday Snapshot");

  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Holiday Snapshot" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await shot(page, "non-expired item survives cleanup");

  const trashItemContainerUri = await findTrashItemContainerUri(peach.authedFetch, peach.pod, "Holiday Snapshot");
  const containerCheck = await peach.authedFetch(trashItemContainerUri);
  expect(containerCheck.status).toBe(200);

  await close();
});
