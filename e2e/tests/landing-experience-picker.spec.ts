import type { Page } from "@playwright/test";
import { test, expect } from "../helpers/fixtures";
import { loginAsViaUI } from "../helpers/login-ui";
import { STORAGE_KEYS, TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";
import { shot } from "../helpers/screenshots";

/**
 * The landing page's experience picker. One card for the classic layout
 * plus one card per available style of the OneDrive shell — the cards are
 * derived from the exported STYLES list, so every style (currently OneDrive,
 * Dropbox and Google Drive) is visible and pickable before login, and a future
 * style joins the picker by construction. Picking a theme card
 * writes BOTH preferences (layout `onedrive` + that theme). The point of
 * offering the themes before login is that the user lands in the restyled
 * shell without ever opening the Settings menu, which the signed-in test
 * at the bottom drives end to end.
 */

const CARD_NAMES = {
  classic: /classic|klassisch/i,
  onedrive: /onedrive/i,
  dropbox: /dropbox/i,
  gdrive: /google drive/i,
} as const;

const gotoLanding = async (page: Page): Promise<void> => {
  await page.goto("/");
  await page.locator("main.landing").waitFor({ timeout: UI_TIMEOUTS.medium });
};

const storedPreferences = (page: Page) =>
  page.evaluate(
    (keys) => ({
      layout: localStorage.getItem(keys.layout),
      style: localStorage.getItem(keys.style),
    }),
    { layout: STORAGE_KEYS.layout, style: STORAGE_KEYS.style },
  );

test("the landing page offers every available theme and applies a pick on click", async ({
  page,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);
  await gotoLanding(page);

  // The classic card plus one card per available style, all visible
  // before login.
  await expect(page.getByRole("radio", { name: CARD_NAMES.classic })).toBeVisible();
  await expect(page.getByRole("radio", { name: CARD_NAMES.onedrive })).toBeVisible();
  await expect(page.getByRole("radio", { name: CARD_NAMES.dropbox })).toBeVisible();
  await expect(page.getByRole("radio", { name: CARD_NAMES.gdrive })).toBeVisible();

  await page.getByRole("radio", { name: CARD_NAMES.dropbox }).click();

  // The pick applies immediately (the attribute the theme CSS keys off) and
  // persists both halves of the experience.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dropbox", {
    timeout: UI_TIMEOUTS.short,
  });
  await expect(page.getByRole("radio", { name: CARD_NAMES.dropbox })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(await storedPreferences(page)).toEqual({ layout: "onedrive", style: "dropbox" });
  await shot(page, "dropbox experience selected");

  // Every other theme is equally pickable — no theme is a hidden second
  // step behind a layout card.
  await page.getByRole("radio", { name: CARD_NAMES.onedrive }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "onedrive", {
    timeout: UI_TIMEOUTS.short,
  });
  expect(await storedPreferences(page)).toEqual({ layout: "onedrive", style: "onedrive" });

  await page.getByRole("radio", { name: CARD_NAMES.gdrive }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "gdrive", {
    timeout: UI_TIMEOUTS.short,
  });
  expect(await storedPreferences(page)).toEqual({ layout: "onedrive", style: "gdrive" });

  // The classic card only moves the layout axis; the last theme choice
  // survives for a later return to the OneDrive shell.
  await page.getByRole("radio", { name: CARD_NAMES.classic }).click();
  expect(await storedPreferences(page)).toEqual({ layout: "classic", style: "gdrive" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "gdrive");
});

test("picking Dropbox at login lands the user in the restyled shell without touching Settings", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  const context = await browser.newContext();
  const page = await context.newPage();
  await gotoLanding(page);

  await page.getByRole("radio", { name: CARD_NAMES.dropbox }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dropbox", {
    timeout: UI_TIMEOUTS.short,
  });

  // Same context, so the preferences written by the click survive the OIDC
  // round trip through the identity provider.
  await loginAsViaUI(page, parni.email, parni.password);

  await page.locator("onedrive-layout").waitFor({ timeout: UI_TIMEOUTS.medium });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dropbox", {
    timeout: UI_TIMEOUTS.short,
  });

  // Not merely the attribute: the tokens DropboxTheme.css installs actually
  // resolve in the signed-in shell.
  const pageToken = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--odl-bg-page").trim(),
  );
  expect(pageToken).toBe("#ffffff");

  await shot(page, "dropbox shell entered from the landing pick");

  await context.close();
});

test("the landing page offers System, Light and Dark as a separate appearance setting", async ({
  page,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);
  await page.emulateMedia({ colorScheme: "dark" });
  await gotoLanding(page);

  const appearance = page.getByRole("radiogroup", { name: /appearance|darstellung/i });
  await expect(appearance.getByRole("radio")).toHaveCount(3);
  await expect(appearance.getByRole("radio", { name: /system/i })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  // A new user follows the operating system: dark here, with no choice made.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "onedrive");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");

  // The system appearance changing while the app is open needs no reload.
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });

  await appearance.getByRole("radio", { name: /dark|dunkel/i }).click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark", {
    timeout: UI_TIMEOUTS.short,
  });
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.appearance)).toBe(
    "dark",
  );

  // Dropbox has no dark variant: its light variant is shown, the choice is kept,
  // and the user is told.
  await page.getByRole("radio", { name: CARD_NAMES.dropbox }).click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });
  await expect(page.getByText(/no dark variant yet|noch keine dunkle Variante/i)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.appearance)).toBe(
    "dark",
  );
  await shot(page, "dropbox with the dark appearance chosen");
});

test("an earlier stored theme is migrated once on load", async ({ page }) => {
  test.setTimeout(TEST_TIMEOUTS.short);
  await page.addInitScript((key) => {
    if (!localStorage.getItem("migration-seeded")) {
      localStorage.setItem("migration-seeded", "1");
      localStorage.setItem(key, "dark");
    }
  }, STORAGE_KEYS.legacyTheme);
  await gotoLanding(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "onedrive");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  const stored = await page.evaluate(
    (keys) => ({
      style: localStorage.getItem(keys.style),
      appearance: localStorage.getItem(keys.appearance),
      legacy: localStorage.getItem(keys.legacy),
    }),
    {
      style: STORAGE_KEYS.style,
      appearance: STORAGE_KEYS.appearance,
      legacy: STORAGE_KEYS.legacyTheme,
    },
  );
  expect(stored).toEqual({ style: "onedrive", appearance: "dark", legacy: null });
});
