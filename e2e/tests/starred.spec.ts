import type { Browser, Page } from "@playwright/test";
import { Parser } from "n3";
import { test, expect, freshLogin, type UserFixture } from "../helpers/fixtures";
import { addContact, grantDiscoveryAccess, seedFile, shareFileWith, unshareFileWith } from "../helpers/seed";
import { enterOneDriveLayout, navigateToView, toggleNavRail } from "../helpers/onedrive";
import { shot } from "../helpers/screenshots";
import { APP_EVENTS, STORAGE_KEYS, TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * Starred items (issue #278): the private `my-solid-app/starred.ttl`, the
 * star actions in the selection strips, the star mark in the lists, the
 * Starred destination of the Google Drive style, the Favorites destination
 * of the OneDrive style, and the Dropbox style's Quick access group. Each
 * check that a star persists uses a fresh login, so it reads the Pod, not
 * what the page kept in memory.
 */

const IMAGE = {
  classUri: "http://schema.org/ImageObject",
  mediaType: "image/png",
  asset: "Holiday_Photo.png",
} as const;

const BOOKMARK = "http://www.w3.org/2002/01/bookmark#";

type Style = "onedrive" | "dropbox" | "gdrive";

/** Signs in, picks the style in the light appearance, and opens the shell on `view`. */
async function openAs(browser: Browser, user: UserFixture, style: Style, view: "my-files" | "shared" | "starred" | "recent") {
  const session = await freshLogin(browser, user);
  const { page } = session;
  await expect(page.locator("auth-logged-in")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await page.evaluate(
    ({ keys, themeChanged, nextStyle }) => {
      localStorage.setItem(keys.style, nextStyle);
      localStorage.setItem(keys.appearance, "light");
      window.dispatchEvent(new CustomEvent(themeChanged));
    },
    { keys: STORAGE_KEYS, themeChanged: APP_EVENTS.themeChanged, nextStyle: style },
  );
  await enterOneDriveLayout(page, view);
  await expect(page.locator("html")).toHaveAttribute("data-theme", style);
  return session;
}

/**
 * Takes a screenshot for the documentation once the page is at rest: no
 * focus or hover left on a row, and the rail's colour changes finished.
 */
async function docsShot(page: Page, label: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(1270, 710);
  await expect
    .poll(() =>
      page
        .locator("nav-rail .rail-item:not(.rail-item--active)")
        .evaluateAll((items) => new Set(items.map((item) => getComputedStyle(item).backgroundColor)).size),
    )
    .toBe(1);
  await shot(page, label);
}

/** Clicks an action of the selection strip, inline or in its overflow menu. */
async function clickSelectionAction(page: Page, name: string): Promise<void> {
  const strip = page.locator("selection-actions");
  await expect(strip).toBeVisible();
  const inline = strip.getByRole("button", { name, exact: true });
  if (await inline.count()) {
    await inline.click();
    return;
  }
  await strip.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

/**
 * Shows the app's folder in My Files: My Files keeps the folder it showed
 * last, so the folder may be open already.
 */
async function showAppFolder(page: Page): Promise<void> {
  const crumb = page.locator("nav.odl-breadcrumb").getByText("my-solid-app", { exact: true });
  const folderRow = page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" });
  await expect(crumb.or(folderRow).first()).toBeVisible({ timeout: UI_TIMEOUTS.long });
  if (!(await crumb.count())) await folderRow.click();
  await expect(crumb).toBeVisible({ timeout: UI_TIMEOUTS.medium });
}

/** Selects a row of the My Files table: a folder through its checkbox, a file by a click. */
async function selectRow(page: Page, name: string, kind: "file" | "folder"): Promise<void> {
  const row = page.locator(`.odl-files-row--${kind}`).filter({ hasText: name });
  await expect(row).toBeVisible({ timeout: UI_TIMEOUTS.long });
  if (kind === "folder") {
    await row.hover();
    await row.getByRole("checkbox", { name: "Select" }).click();
  } else {
    await row.click();
  }
  await expect(row).toHaveAttribute("aria-selected", "true");
}

/** The items the starred document recalls, read as the owner. */
async function starredItemsInPod(user: UserFixture): Promise<string[]> {
  const documentUri = `${user.pod.appContainer}starred.ttl`;
  const response = await user.authedFetch(documentUri, { headers: { Accept: "text/turtle" }, cache: "no-store" });
  if (response.status === 404) return [];
  expect(response.ok).toBe(true);
  const quads = new Parser({ baseIRI: documentUri }).parse(await response.text());
  const bookmarks = new Set(
    quads.filter((quad) => quad.object.value === `${BOOKMARK}Bookmark`).map((quad) => quad.subject.value),
  );
  return quads
    .filter((quad) => quad.predicate.value === `${BOOKMARK}recalls` && bookmarks.has(quad.subject.value))
    .map((quad) => quad.object.value);
}

test("Google Drive: stars a file and a folder, lists them under Starred after a new sign-in, and unstars", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `report-${Date.now()}.png`,
    title: "Quarterly Report",
    ...IMAGE,
  });

  const first = await openAs(browser, peach, "gdrive", "my-files");
  const page = first.page;
  await expect(page.locator(".odl-files-table")).toBeVisible({ timeout: UI_TIMEOUTS.long });

  // The rail has Starred after Shared with me and Recent.
  await expect(page.locator("nav-rail .rail-item")).toHaveText([
    "Home",
    "My Drive",
    "Shared with me",
    "Recent",
    "Starred",
    "Trash",
    "Requests",
    "People",
  ]);

  // Star the app's folder from the selection strip; its row gets the mark.
  await selectRow(page, "my-solid-app", "folder");
  await clickSelectionAction(page, "Add to starred");
  const folderRow = page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" });
  await expect(folderRow.getByRole("img", { name: "Starred" })).toBeVisible();
  await page.getByRole("button", { name: "Clear selection" }).click();

  // Star the file inside it. The starred document itself is never listed.
  await showAppFolder(page);
  await selectRow(page, "Quarterly Report", "file");
  await clickSelectionAction(page, "Add to starred");
  const fileRow = page.locator(".odl-files-row--file").filter({ hasText: "Quarterly Report" });
  await expect(fileRow.getByRole("img", { name: "Starred" })).toBeVisible();
  await expect(page.locator(".odl-files-row").filter({ hasText: "starred.ttl" })).toHaveCount(0);
  await docsShot(page, "gdrive file starred in my drive");

  // The Pod holds both stars, in the private document, and nothing else changed.
  await expect.poll(async () => (await starredItemsInPod(peach)).sort(), { timeout: UI_TIMEOUTS.medium }).toEqual(
    [peach.pod.appContainer, seeded.containerUri].sort(),
  );
  const catalog = await (await peach.authedFetch(peach.pod.catalogUri, { cache: "no-store" })).text();
  expect(catalog).not.toContain(BOOKMARK);

  // Privacy: the document has its own rule naming only the owner. A
  // contact the owner shares with can read the app container and its
  // catalog (sharing grants that, with acl:default), but not the stars.
  const acl = await (await peach.authedFetch(`${peach.pod.appContainer}starred.ttl.acl`, { cache: "no-store" })).text();
  expect(acl).toContain(peach.pod.webId);
  expect(acl).not.toContain(parni.pod.webId);
  expect(acl).not.toMatch(/agentClass|acl:default|acl#default/);
  await grantDiscoveryAccess(peach.authedFetch, peach.pod, parni.pod.webId);
  const catalogAsParni = await parni.authedFetch(peach.pod.catalogUri, { cache: "no-store" });
  expect(catalogAsParni.status).toBe(200);
  const asParni = await parni.authedFetch(`${peach.pod.appContainer}starred.ttl`, { cache: "no-store" });
  expect([401, 403]).toContain(asParni.status);
  await first.close();

  // A new sign-in: Starred lists both, the newest star first.
  const second = await openAs(browser, peach, "gdrive", "recent");
  const again = second.page;
  await navigateToView(again, "Starred");
  await expect(again.getByRole("heading", { level: 1, name: "Starred" })).toBeVisible();
  const rows = again.locator(".odl-starred-row");
  await expect(rows).toHaveCount(2, { timeout: UI_TIMEOUTS.long });
  await expect(rows.locator(".odl-files-row__title")).toHaveText(["Quarterly Report", "my-solid-app"]);
  for (const column of ["Name", "Owner", "Date modified"]) {
    await expect(again.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
  }
  await docsShot(again, "gdrive starred light");

  // A file opens in the preview, a folder in My Drive.
  await rows.filter({ hasText: "Quarterly Report" }).click();
  const dialog = again.locator(".odl-preview-dialog");
  await expect(dialog.locator(".odl-dialog-title")).toHaveText("Quarterly Report", { timeout: UI_TIMEOUTS.medium });
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await rows.filter({ hasText: "my-solid-app" }).click();
  await expect(again.getByRole("heading", { level: 1, name: "My Drive" })).toBeVisible();
  await expect(again.locator(".odl-files-row--file").filter({ hasText: "Quarterly Report" })).toBeVisible({
    timeout: UI_TIMEOUTS.long,
  });

  // Unstar the file from the list; the folder stays.
  await navigateToView(again, "Starred");
  await again
    .locator(".odl-starred-row")
    .filter({ hasText: "Quarterly Report" })
    .getByRole("button", { name: /^Remove from starred/ })
    .click();
  await expect(again.locator(".odl-starred-row")).toHaveCount(1);
  await expect.poll(async () => starredItemsInPod(peach), { timeout: UI_TIMEOUTS.medium }).toEqual([peach.pod.appContainer]);
  await second.close();
});

test("OneDrive: Favorites comes after Shared, and a favorite in the Recycle bin is hidden until it is restored", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `plan-${Date.now()}.png`,
    title: "Project Plan",
    ...IMAGE,
  });

  const first = await openAs(browser, peach, "onedrive", "my-files");
  const page = first.page;
  const labels = await page.locator("nav-rail .rail-item").allTextContents();
  expect(labels.slice(labels.indexOf("Shared"), labels.indexOf("Shared") + 2)).toEqual(["Shared", "Favorites"]);

  await showAppFolder(page);
  await selectRow(page, "Project Plan", "file");
  await clickSelectionAction(page, "Favorite");
  const fileRow = page.locator(".odl-files-row--file").filter({ hasText: "Project Plan" });
  await expect(fileRow.getByRole("img", { name: "Favorite" })).toBeVisible();
  await page.getByRole("button", { name: "Clear selection" }).click();

  await navigateToView(page, "Favorites");
  await expect(page.getByRole("heading", { level: 1, name: "Favorites" })).toBeVisible();
  await expect(page.locator(".odl-starred-row").filter({ hasText: "Project Plan" })).toBeVisible({
    timeout: UI_TIMEOUTS.long,
  });
  await docsShot(page, "onedrive favorites light");

  // Move it to the Recycle bin: the favorite is hidden, its star is kept.
  await navigateToView(page, "My files");
  await showAppFolder(page);
  await selectRow(page, "Project Plan", "file");
  await clickSelectionAction(page, "Move to bin");
  await page.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(page.locator(".toast").last()).toContainText("moved to the Recycle bin", { timeout: UI_TIMEOUTS.medium });
  await navigateToView(page, "Favorites");
  await expect(page.locator(".odl-starred-empty")).toBeVisible({ timeout: UI_TIMEOUTS.long });
  await expect(page.locator(".odl-starred-row")).toHaveCount(0);
  expect(await starredItemsInPod(peach)).toEqual([seeded.containerUri]);

  // Restore it: the favorite is back.
  await navigateToView(page, "Recycle bin");
  const trashRow = page.locator("trash-row").filter({ hasText: "Project Plan" });
  await expect(trashRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await trashRow.getByRole("button", { name: /^Restore/ }).click();
  await expect(trashRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await navigateToView(page, "Favorites");
  await expect(page.locator(".odl-starred-row").filter({ hasText: "Project Plan" })).toBeVisible({
    timeout: UI_TIMEOUTS.long,
  });
  await first.close();

  // Delete it for good, in a new session that reads the restored folder
  // afresh: the star goes too.
  const second = await openAs(browser, peach, "onedrive", "my-files");
  const again = second.page;
  await showAppFolder(again);
  await selectRow(again, "Project Plan", "file");
  await clickSelectionAction(again, "Move to bin");
  await again.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(again.locator(".toast").last()).toContainText("moved to the Recycle bin", { timeout: UI_TIMEOUTS.medium });
  await navigateToView(again, "Recycle bin");
  const binRow = again.locator("trash-row").filter({ hasText: "Project Plan" });
  await expect(binRow).toBeVisible({ timeout: UI_TIMEOUTS.medium });
  await binRow.getByRole("button", { name: /^Delete permanently/ }).click();
  await again.locator("confirm-dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(binRow).toHaveCount(0, { timeout: UI_TIMEOUTS.medium });
  await expect.poll(async () => starredItemsInPod(peach), { timeout: UI_TIMEOUTS.medium }).toEqual([]);
  await navigateToView(again, "Favorites");
  await expect(again.locator(".odl-starred-empty")).toBeVisible({ timeout: UI_TIMEOUTS.long });

  await second.close();
});

test("Dropbox: Quick access lists starred items in the sidebar, also a contact's, and hides one whose sharing ended", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  const seeded = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `menu-${Date.now()}.png`,
    title: "Holiday Menu",
    ...IMAGE,
  });
  await grantDiscoveryAccess(peach.authedFetch, peach.pod, parni.pod.webId);
  await shareFileWith(peach.authedFetch, peach.pod, parni.pod.webId, seeded.containerUri);
  await addContact(parni.authedFetch, parni.pod.webId, peach.pod.webId);

  const first = await openAs(browser, parni, "dropbox", "shared");
  const page = first.page;
  const rail = page.locator("nav-rail");

  // No Starred destination: the destinations keep Dropbox's order, and
  // Quick access with its Starred group follows them.
  await expect(rail.locator(".rail-item")).toHaveText(["Home", "All files", "Shared", "Deleted files", "Requests", "People"]);
  const quickAccess = rail.getByRole("button", { name: "Quick access" });
  await expect(quickAccess).toHaveAttribute("aria-expanded", "true");
  const starredHeader = rail.getByRole("button", { name: "Starred", exact: true });
  await expect(starredHeader).toHaveAttribute("aria-expanded", "true");
  await expect(rail.locator(".rail-starred-empty")).toBeVisible();

  // Star the file a contact shares, from the Shared view.
  const sharedRow = page.locator("shared-files-row").filter({ hasText: "Holiday Menu" });
  await expect(sharedRow).toBeVisible({ timeout: UI_TIMEOUTS.long });
  await sharedRow.click();
  await page.locator("selection-actions").getByRole("button", { name: "Star", exact: true }).click();
  await expect(sharedRow.getByRole("img", { name: "Starred" })).toBeVisible();
  const railItem = rail.locator(".rail-starred-item").filter({ hasText: "Holiday Menu" });
  await expect(railItem).toBeVisible({ timeout: UI_TIMEOUTS.long });
  await page.getByRole("button", { name: "Clear selection" }).click();
  await docsShot(page, "dropbox starred light");

  // A starred item opens from the sidebar.
  await railItem.click();
  const dialog = page.locator(".odl-preview-dialog");
  await expect(dialog.locator(".odl-dialog-title")).toHaveText("Holiday Menu", { timeout: UI_TIMEOUTS.medium });
  await dialog.getByRole("button", { name: "Close" }).click();

  // The groups fold away, and the rail remembers it.
  await starredHeader.click();
  await expect(rail.locator(".rail-starred-item")).toHaveCount(0);
  await quickAccess.click();
  await expect(starredHeader).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("solid-drive.railGroupOpen.quickAccess"))).toBe("false");
  await quickAccess.click();
  await starredHeader.click();
  await expect(railItem).toBeVisible({ timeout: UI_TIMEOUTS.long });

  // In the icon-only rail a star button shows the same list.
  await toggleNavRail(page);
  await rail.getByRole("button", { name: "Starred", exact: true }).click();
  const popover = page.locator(".rail-starred-popover");
  await expect(popover.locator(".rail-starred-item").filter({ hasText: "Holiday Menu" })).toBeVisible({
    timeout: UI_TIMEOUTS.long,
  });
  await shot(page, "dropbox starred in the icon-only rail");
  await page.keyboard.press("Escape");
  await toggleNavRail(page);
  await first.close();

  // The owner stops sharing: the item is no longer listed, and its star stays.
  await unshareFileWith(peach.authedFetch, peach.pod, seeded.containerUri);
  const second = await openAs(browser, parni, "dropbox", "recent");
  await expect(second.page.locator("nav-rail .rail-starred-empty")).toBeVisible({ timeout: UI_TIMEOUTS.long });
  expect(await starredItemsInPod(parni)).toEqual([seeded.containerUri]);
  await second.close();
});
