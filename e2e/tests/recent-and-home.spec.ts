import type { Browser, Page } from "@playwright/test";
import { test, expect, freshLogin, type UserFixture } from "../helpers/fixtures";
import {
  addContact,
  grantDiscoveryAccess,
  removeContact,
  seedCatalogRows,
  seedFile,
  shareFileWith,
  type CatalogRowSeed,
} from "../helpers/seed";
import { enterOneDriveLayout, navigateToView, type ViewId } from "../helpers/onedrive";
import { shot } from "../helpers/screenshots";
import { APP_EVENTS, STORAGE_KEYS, TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * Recent and Home (issue #279). In the Google Drive style, Recent is a
 * destination of its own that lists every own item by last change under
 * period headings, 50 rows at a time while scrolling, and Home is an
 * overview of folders, items shared with the user, and starred items. The
 * OneDrive and Dropbox styles keep the recent list on Home.
 */

const IMAGE = {
  classUri: "http://schema.org/ImageObject",
  mediaType: "image/png",
  asset: "Holiday_Photo.png",
} as const;

/** A WebID on a port nothing listens on: its Pod cannot be reached. */
const UNREACHABLE_CONTACT = "http://127.0.0.1:9/profile/card#me";

type Style = "onedrive" | "dropbox" | "gdrive";

/** Signs in, picks the style in the light appearance, and opens the shell on `view`. */
async function openAs(browser: Browser, user: UserFixture, style: Style, view: ViewId) {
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

/** Switches between the light and the dark appearance of the style. */
async function setAppearance(page: Page, appearance: "light" | "dark"): Promise<void> {
  await page.evaluate(
    ({ keys, themeChanged, next }) => {
      localStorage.setItem(keys.appearance, next);
      window.dispatchEvent(new CustomEvent(themeChanged));
    },
    { keys: STORAGE_KEYS, themeChanged: APP_EVENTS.themeChanged, next: appearance },
  );
}

/** Switches the style without signing in again. */
async function setStyle(page: Page, style: Style): Promise<void> {
  await page.evaluate(
    ({ keys, themeChanged, next }) => {
      localStorage.setItem(keys.style, next);
      window.dispatchEvent(new CustomEvent(themeChanged));
    },
    { keys: STORAGE_KEYS, themeChanged: APP_EVENTS.themeChanged, next: style },
  );
}

/** The current view, as `?view=` names it. */
const viewOf = (page: Page): string | null => new URL(page.url()).searchParams.get("view");

/** The folder My Files shows, as `?folder=` names it. */
const folderOf = (page: Page): string => new URL(page.url()).searchParams.get("folder") ?? "";

/** Local midnight of the day `days` before today. */
function midnight(days: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
}

test("Google Drive: the sidebar offers Recent between Shared with me and Starred", async ({ browser, peach }) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await openAs(browser, peach, "gdrive", "recent");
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
  await navigateToView(page, "Recent");
  await expect.poll(() => viewOf(page)).toBe("recently-changed");
  await expect(page.locator(".odl-recent__heading")).toHaveText("Recent");
  await expect(page.locator("nav-rail").getByRole("button", { name: "Recent", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await close();
});

test("Google Drive: Recent lists every own item newest first under period headings, 50 at a time while scrolling", async ({
  browser,
  peach,
}) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  // Two items changed today, two yesterday, and 61 long ago: 65 rows, so
  // the last 15 are only reached by scrolling. Today's rows lie between
  // midnight and now, whatever the time of the run.
  const now = Date.now();
  const today = midnight(0).getTime();
  const rows: CatalogRowSeed[] = [
    { name: "today-report", title: "Today report", modified: new Date(now - (now - today) / 4) },
    { name: "Today folder", title: "Today folder", modified: new Date(now - (now - today) / 2), folder: true, parentUri: peach.pod.storageRoot },
    { name: "yesterday-a", title: "Yesterday A", modified: new Date(midnight(1).getTime() + 15 * 3_600_000) },
    { name: "yesterday-b", title: "Yesterday B", modified: new Date(midnight(1).getTime() + 9 * 3_600_000) },
    ...Array.from({ length: 61 }, (_unused, index) => ({
      name: `old-${String(index + 1).padStart(2, "0")}`,
      title: `Old ${String(index + 1).padStart(2, "0")}`,
      modified: new Date(Date.UTC(2020, 5, 1, 12) - index * 86_400_000),
    })),
  ];
  await seedCatalogRows(peach.authedFetch, peach.pod, rows);

  const { page, close } = await openAs(browser, peach, "gdrive", "recent");
  await navigateToView(page, "Recent");

  const view = page.locator('onedrive-view[data-view-id="recently-changed"]');
  const titles = view.locator(".odl-recent-row__title");
  await expect(titles.first()).toHaveText("Today report", { timeout: UI_TIMEOUTS.long });

  // The date column is named for what it shows; the periods are in order
  // and only those with rows have a heading.
  await expect(view.locator(".odl-recent-head__label")).toHaveText(["Name", "Date modified", "Owner"]);
  await expect(view.locator(".odl-recent-group__heading")).toHaveText(["Today", "Yesterday", "Older"]);
  await expect(view.locator('recent-files-group[data-period="today"] .odl-recent-row__title')).toHaveText([
    "Today report",
    "Today folder",
  ]);
  await expect(view.locator('recent-files-group[data-period="yesterday"] .odl-recent-row__title')).toHaveText([
    "Yesterday A",
    "Yesterday B",
  ]);
  await expect(titles).toHaveCount(50);
  await expect(titles.last()).toHaveText("Old 46");
  await docsShot(page, "gdrive recent light");
  await setAppearance(page, "dark");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  await expect(page.locator("recent-files-table")).toHaveCSS("background-color", "rgb(19, 19, 20)");
  await docsShot(page, "gdrive recent dark");
  await setAppearance(page, "light");

  // Scrolling to the end adds the remaining rows; the oldest is reached.
  await view.locator("recent-files-sentinel").scrollIntoViewIfNeeded();
  await expect(titles).toHaveCount(65, { timeout: UI_TIMEOUTS.medium });
  await expect(titles.last()).toHaveText("Old 61");
  await expect(view.locator("recent-files-sentinel")).toHaveCount(0);
  await shot(page, "gdrive recent scrolled to the end");

  // The filter applies to every item, also to those not shown before.
  await view.getByRole("searchbox").fill("Old 61");
  await expect(titles).toHaveText(["Old 61"]);
  await view.getByRole("searchbox").fill("");

  // A folder row opens the folder in My Drive.
  await view.locator("recent-files-row").filter({ hasText: "Today folder" }).click();
  await expect(page.locator("nav.odl-breadcrumb")).toContainText("Today folder", { timeout: UI_TIMEOUTS.long });
  await expect.poll(() => viewOf(page)).toBe("my-files");
  await expect.poll(() => folderOf(page)).toMatch(/Today(%20| )folder\/$/);

  // A bookmarked Recent address opens Recent again after a reload.
  await page.goto(page.url().replace(/view=[^&]*/, "view=recently-changed"));
  await expect(page.locator('onedrive-view[data-view-id="recently-changed"] .odl-recent-row__title').first()).toHaveText(
    "Today report",
    { timeout: UI_TIMEOUTS.long },
  );

  await close();
});

test("Google Drive: Home shows recently changed folders, items shared with the user and starred items, each with See all", async ({
  browser,
  peach,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.long);

  // Peach shares a file with Parni; Parni has two folders and a contact
  // whose Pod cannot be reached.
  const shared = await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `menu-${Date.now()}.png`,
    title: "Holiday Menu",
    ...IMAGE,
  });
  await grantDiscoveryAccess(peach.authedFetch, peach.pod, parni.pod.webId);
  await shareFileWith(peach.authedFetch, peach.pod, parni.pod.webId, shared.containerUri);
  await addContact(parni.authedFetch, parni.pod.webId, peach.pod.webId);
  await seedCatalogRows(parni.authedFetch, parni.pod, [
    { name: "Projects", title: "Projects", modified: new Date(Date.now() - 3_600_000), folder: true, parentUri: parni.pod.storageRoot },
    { name: "Archive", title: "Archive", modified: new Date(Date.UTC(2021, 0, 15, 12)), folder: true, parentUri: parni.pod.storageRoot },
  ]);
  await addContact(parni.authedFetch, parni.pod.webId, UNREACHABLE_CONTACT);
  let unreachableContactRemoved = false;

  try {
    const { page, close } = await openAs(browser, parni, "gdrive", "recent");
    const home = page.locator('onedrive-view[data-view-id="home"]');
    await expect(home).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await expect(page.locator(".odl-page-title")).toHaveText("Home");
    await expect(home.locator("recent-files-row")).toHaveCount(0);
    await expect(home.getByRole("heading", { level: 2 })).toHaveText(["Recently changed folders", "Recently shared with you", "Starred"]);

    // Folders: newest change first.
    const folders = home.getByRole("region", { name: "Recently changed folders" });
    await expect(folders.locator(".odl-home-card__name")).toHaveText(["Projects", "Archive"], { timeout: UI_TIMEOUTS.long });

    // Shared: Peach's file is listed although another contact's Pod cannot
    // be reached; the section says so.
    const sharedSection = home.getByRole("region", { name: "Recently shared with you" });
    const sharedRow = sharedSection.locator(".odl-home-row").filter({ hasText: "Holiday Menu" });
    await expect(sharedRow).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await expect(sharedRow).toContainText("Peach");
    await expect(sharedSection.getByRole("status")).toHaveText(
      "Items of some contacts could not be loaded: their Pod could not be reached.",
      { timeout: UI_TIMEOUTS.long },
    );

    // Starred: nothing yet.
    const starred = home.getByRole("region", { name: "Starred" });
    await expect(starred.getByText("Nothing is starred yet. Star files and folders to find them here quickly.")).toBeVisible({
      timeout: UI_TIMEOUTS.long,
    });

    // A shared row opens the file in the preview, as the Shared view does.
    await sharedRow.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // See all of the shared items opens Shared with me; star the file there.
    await sharedSection.getByRole("button", { name: "See all" }).click();
    await expect.poll(() => viewOf(page)).toBe("shared");
    const sharedViewRow = page.locator("shared-files-row").filter({ hasText: "Holiday Menu" });
    await expect(sharedViewRow).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await shot(page, "shared with me opened from home");
    await sharedViewRow.click();
    await clickSelectionAction(page, "Add to starred");
    await expect(sharedViewRow.getByRole("img", { name: "Starred" })).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await page.getByRole("button", { name: "Clear selection" }).click();

    // Back on Home, the starred file is listed.
    await navigateToView(page, "Home");
    await expect(starred.locator(".odl-home-row").filter({ hasText: "Holiday Menu" })).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await expect(folders.locator(".odl-home-card__name")).toHaveText(["Projects", "Archive"]);

    // Without the unreachable contact the status line goes away; the
    // documentation screenshots show Home in that normal state.
    await removeContact(parni.authedFetch, parni.pod.webId, UNREACHABLE_CONTACT);
    unreachableContactRemoved = true;
    await page.reload();
    await expect(home).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await expect(sharedRow).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await expect(starred.locator(".odl-home-row").filter({ hasText: "Holiday Menu" })).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await expect(sharedSection.getByText("Items of some contacts could not be loaded", { exact: false })).toHaveCount(0, {
      timeout: UI_TIMEOUTS.long,
    });
    // The cards are a tonal surface, light and dark.
    const card = folders.locator(".odl-home-card").first();
    await expect(card).toHaveCSS("background-color", "rgb(240, 244, 249)");
    await docsShot(page, "gdrive home light");
    await setAppearance(page, "dark");
    await expect(card).toHaveCSS("background-color", "rgb(40, 42, 44)");
    await docsShot(page, "gdrive home dark");
    await setAppearance(page, "light");
    await expect(card).toHaveCSS("background-color", "rgb(240, 244, 249)");

    // See all of the starred items opens Starred.
    await starred.getByRole("button", { name: "See all" }).click();
    await expect.poll(() => viewOf(page)).toBe("starred");
    await expect(page.locator(".odl-page-title")).toHaveText("Starred");

    // See all of the folders opens My Drive, and a card opens its folder there.
    await navigateToView(page, "Home");
    await folders.getByRole("button", { name: "See all" }).click();
    await expect.poll(() => viewOf(page)).toBe("my-files");
    await expect(page.locator(".odl-files-table")).toBeVisible({ timeout: UI_TIMEOUTS.long });
    await navigateToView(page, "Home");
    await folders.locator(".odl-home-card").filter({ hasText: "Archive" }).click();
    await expect.poll(() => viewOf(page)).toBe("my-files");
    await expect(page.locator("nav.odl-breadcrumb")).toContainText("Archive", { timeout: UI_TIMEOUTS.long });
    await expect.poll(() => folderOf(page)).toMatch(/Archive\/$/);

    await close();
  } finally {
    if (!unreachableContactRemoved) await removeContact(parni.authedFetch, parni.pod.webId, UNREACHABLE_CONTACT);
  }
});

test("OneDrive and Dropbox keep the recent list on Home, and open Home for a Recent address", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  // A Pod without files: Home says what will show up there.
  const empty = await openAs(browser, parni, "onedrive", "recent");
  await expect(empty.page.locator(".odl-recent-empty")).toHaveText(
    "No recent files yet. Files you add or change will show up here.",
    { timeout: UI_TIMEOUTS.long },
  );
  await expect(empty.page.locator("nav-rail").getByRole("button", { name: "Recent", exact: true })).toHaveCount(0);
  await empty.close();

  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `report-${Date.now()}.png`,
    title: "Quarterly Report",
    ...IMAGE,
  });
  const { page, close } = await openAs(browser, peach, "dropbox", "recently-changed");
  const home = page.locator('onedrive-view[data-view-id="recent"]');
  await expect(home.locator(".odl-recent-row__title")).toHaveText(["Quarterly Report"], { timeout: UI_TIMEOUTS.long });
  await expect(home.locator(".odl-recent-group__heading")).toHaveCount(0);
  await expect(page.locator('onedrive-view[data-view-id="recently-changed"]')).toHaveCount(0);
  await expect(page.locator("nav-rail").getByRole("button", { name: "Recent", exact: true })).toHaveCount(0);
  // The date column shows the last change and is named for it, as the
  // date column of My files is in the same style.
  await expect(home.locator(".odl-recent-head__label")).toHaveText(["Name", "Modified", "Owner"]);
  await shot(page, "dropbox home keeps the recent list");

  await setStyle(page, "onedrive");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "onedrive");
  await expect(home.locator(".odl-recent-row__title")).toHaveText(["Quarterly Report"], { timeout: UI_TIMEOUTS.long });
  await expect(home.locator(".odl-recent-head__label")).toHaveText(["Name", "Modified", "Owner"]);
  await shot(page, "onedrive home names the date column Modified");

  await close();
});
