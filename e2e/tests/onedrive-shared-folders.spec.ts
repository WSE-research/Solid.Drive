import type { Browser, Page } from "@playwright/test";
import { test, expect, freshLogin, type UserFixture } from "../helpers/fixtures";
import {
  addContact,
  grantDiscoveryAccess,
  seedCatalogRows,
  seedFile,
  shareFileWith,
  type PodIdentity,
} from "../helpers/seed";
import { enterOneDriveLayout, type ViewId } from "../helpers/onedrive";
import { shot } from "../helpers/screenshots";
import { APP_EVENTS, STORAGE_KEYS, TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * A folder a contact shares, seen from the receiver's Shared view: the row
 * is a folder, listed without what is inside it, it opens in the view with
 * the path to it above the table, and it offers no Download. Home of the
 * Google Drive style lists only the folder too, and opens it there.
 */

type Style = "onedrive" | "dropbox" | "gdrive";

const IMAGE = { classUri: "http://schema.org/ImageObject", mediaType: "image/png", asset: "Holiday_Photo.png" } as const;

/** The pod as seen from a folder: files seeded with it land in that folder. */
const inFolder = (pod: PodIdentity, folderUri: string): PodIdentity => ({ ...pod, appContainer: folderUri });

/**
 * Peach's folder Trips, holding the folder Rome and the file Menu; Rome
 * holds the file Colosseum. Trips is shared with Parni, who has Peach as a
 * contact.
 */
async function shareTripsWithParni(peach: UserFixture, parni: UserFixture): Promise<string> {
  const now = Date.now();
  const [trips] = await seedCatalogRows(peach.authedFetch, peach.pod, [
    { name: "Trips", title: "Trips", modified: new Date(now - 3_600_000), folder: true, parentUri: peach.pod.storageRoot },
  ]);
  const [rome] = await seedCatalogRows(peach.authedFetch, peach.pod, [
    { name: "Rome", title: "Rome", modified: new Date(now - 7_200_000), folder: true, parentUri: trips },
  ]);
  await seedFile({ authedFetch: peach.authedFetch, pod: inFolder(peach.pod, trips), fileName: "Menu.png", title: "Menu", ...IMAGE });
  await seedFile({ authedFetch: peach.authedFetch, pod: inFolder(peach.pod, rome), fileName: "Colosseum.png", title: "Colosseum", ...IMAGE });
  // The discovery grant opens the app's folder too, so it has to exist.
  const appFolderHead = await peach.authedFetch(peach.pod.appContainer, { method: "HEAD" });
  if (appFolderHead.status === 404) {
    const appFolder = await peach.authedFetch(peach.pod.appContainer, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body: "" });
    if (!appFolder.ok) throw new Error(`PUT ${peach.pod.appContainer} returned ${appFolder.status}`);
  }
  await grantDiscoveryAccess(peach.authedFetch, peach.pod, parni.pod.webId);
  await shareFileWith(peach.authedFetch, peach.pod, parni.pod.webId, trips);
  await addContact(parni.authedFetch, parni.pod.webId, peach.pod.webId);
  return trips;
}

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

/** The folder the Shared view shows, as `?shared-folder=` names it. */
const sharedFolderOf = (page: Page): string | null => new URL(page.url()).searchParams.get("shared-folder");

const rowTitles = (page: Page) => page.locator("shared-files-row .odl-shared-row__title");
const breadcrumb = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" });

test("a folder a contact shares opens in the Shared view, with the path to it and no Download", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const trips = await shareTripsWithParni(peach, parni);

  const { page, close } = await openAs(browser, parni, "onedrive", "shared");

  // At the top, the folder is a folder row, without what is inside it;
  // selecting it offers Open but no Download.
  const tripsRow = page.locator("shared-files-row").filter({ hasText: "Trips" }).first();
  await expect(tripsRow).toHaveAttribute("data-kind", "folder", { timeout: UI_TIMEOUTS.long });
  await expect(rowTitles(page)).toHaveText(["Trips"]);
  await expect(breadcrumb(page)).toHaveCount(0);
  await shot(page, "the shared view lists the shared folder, not what is inside it");
  await tripsRow.click();
  const strip = page.locator("selection-actions");
  await expect(strip.getByRole("button", { name: "Open", exact: true })).toBeVisible();
  await expect(strip.getByRole("button", { name: "Download", exact: true })).toHaveCount(0);

  // Open lists what is directly in the folder, under the path to it.
  await strip.getByRole("button", { name: "Open", exact: true }).click();
  await expect.poll(() => sharedFolderOf(page)).toBe(trips);
  await expect(breadcrumb(page).getByRole("button")).toHaveText(["With you", "Trips"], { timeout: UI_TIMEOUTS.long });
  await expect(rowTitles(page)).toHaveText(["Rome", "Menu"]);
  await expect(page.locator("dialog, [role=dialog]")).toHaveCount(0);
  await shot(page, "a shared folder open in the shared view");

  // A double click opens a folder inside it; the path grows.
  await page.locator("shared-files-row").filter({ hasText: "Rome" }).dblclick();
  await expect(breadcrumb(page).getByRole("button")).toHaveText(["With you", "Trips", "Rome"], { timeout: UI_TIMEOUTS.long });
  await expect(rowTitles(page)).toHaveText(["Colosseum"]);

  // The path leads back up, to the folder and to the top.
  await breadcrumb(page).getByRole("button", { name: "Trips" }).click();
  await expect(rowTitles(page)).toHaveText(["Rome", "Menu"]);
  await breadcrumb(page).getByRole("button", { name: "With you" }).click();
  await expect.poll(() => sharedFolderOf(page)).toBeNull();
  await expect(breadcrumb(page)).toHaveCount(0);
  await expect(rowTitles(page)).toHaveText(["Trips"]);

  await close();
});

test("Google Drive: Home lists only the shared folder and opens it in Shared with me, inside that folder", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);
  const trips = await shareTripsWithParni(peach, parni);

  const { page, close } = await openAs(browser, parni, "gdrive", "recent");
  const sharedSection = page.getByRole("region", { name: "Recently shared with you" });
  const folderRow = sharedSection.locator(".odl-home-row").filter({ hasText: "Trips" });
  await expect(folderRow).toBeVisible({ timeout: UI_TIMEOUTS.long });
  await expect(sharedSection.locator(".odl-home-row")).toHaveCount(1);
  await folderRow.click();

  await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBe("shared");
  await expect.poll(() => sharedFolderOf(page)).toBe(trips);
  await expect(breadcrumb(page).getByRole("button")).toHaveText(["With you", "Trips"], { timeout: UI_TIMEOUTS.long });
  await expect(rowTitles(page)).toHaveText(["Rome", "Menu"]);

  await close();
});
