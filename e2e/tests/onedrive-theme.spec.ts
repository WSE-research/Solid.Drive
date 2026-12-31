import { test, expect, freshLogin } from "../helpers/fixtures";
import { enterOneDriveLayout, openMyFiles } from "../helpers/onedrive";
import { APP_EVENTS, STORAGE_KEYS, TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";
import { shot } from "../helpers/screenshots";

/**
 * The style and appearance settings. Both live in the TopBar's Settings menu
 * and are backed by `useThemePreference`, which persists the choices to
 * localStorage and mirrors them onto `document.documentElement` as
 * `data-theme="onedrive" | "dropbox" | "gdrive"` (the style) and
 * `data-appearance="light" | "dark"` (the effective appearance). The overrides
 * in `OneDriveLayout.light.css` and `DropboxTheme.css` are keyed off those
 * attributes, so the Dropbox test asserts on the attribute and then on the
 * computed styles that attribute is supposed to produce -- an attribute
 * alone would still pass if the stylesheet were never loaded.
 */

const openThemeSelect = async (page: Awaited<ReturnType<typeof freshLogin>>["page"]) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("combobox", { name: "Style" }).click();
};

const openAppearanceSelect = async (page: Awaited<ReturnType<typeof freshLogin>>["page"]) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("combobox", { name: "Appearance" }).click();
};

const readStored = (page: Awaited<ReturnType<typeof freshLogin>>["page"], key: string) =>
  page.evaluate((storageKey) => localStorage.getItem(storageKey), key);

test("defaults to the OneDrive style following the system appearance", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await page.emulateMedia({ colorScheme: "dark" });
  await enterOneDriveLayout(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "onedrive", {
    timeout: UI_TIMEOUTS.short,
  });
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark", {
    timeout: UI_TIMEOUTS.short,
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Appearance" })).toHaveText(/System/);

  await close();
});

test("System follows the operating system while the app is open", async ({ browser, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await page.emulateMedia({ colorScheme: "dark" });
  await enterOneDriveLayout(page);
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark", {
    timeout: UI_TIMEOUTS.short,
  });

  await page.emulateMedia({ colorScheme: "light" });

  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });

  await close();
});

test("the settings menu switches to the light appearance and persists across reload", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await page.emulateMedia({ colorScheme: "dark" });
  await enterOneDriveLayout(page);

  await openAppearanceSelect(page);
  await page.getByRole("option", { name: "Light" }).click();

  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });
  expect(await readStored(page, STORAGE_KEYS.appearance)).toBe("light");
  // Light is a choice, not the system value: the style is untouched.
  expect(await readStored(page, STORAGE_KEYS.style)).not.toBe("light");
  await shot(page, "onedrive light appearance");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });

  await close();
});

test("switching from light back to dark updates the document attribute", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await enterOneDriveLayout(page);

  await openAppearanceSelect(page);
  await page.getByRole("option", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });
  // Selecting an item inside the Settings dropdown leaves the parent
  // DropdownMenu open; dismiss it before opening Settings again.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Appearance" })).toHaveCount(0, {
    timeout: UI_TIMEOUTS.short,
  });

  await openAppearanceSelect(page);
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark", {
    timeout: UI_TIMEOUTS.short,
  });
  expect(await readStored(page, STORAGE_KEYS.appearance)).toBe("dark");
  await shot(page, "onedrive dark appearance");

  await close();
});

test("the OneDrive style renders the measured Fluent values in dark and light", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await page.emulateMedia({ colorScheme: "dark" });
  await enterOneDriveLayout(page, "my-files");
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark", {
    timeout: UI_TIMEOUTS.short,
  });

  const create = page.locator("create-slot").getByRole("button", { name: "Create or upload", exact: true });
  await expect(create).toBeVisible();

  // Dark: page and top bar #292929, sidebar #1f1f1f, create button #115ea3
  // (white text, 36px, 12px corners, no gradient bubble in the rail).
  await expect(page.locator("top-bar")).toHaveCSS("background-color", "rgb(41, 41, 41)");
  await expect(page.locator("nav-rail")).toHaveCSS("background-color", "rgb(31, 31, 31)");
  await expect(create).toHaveCSS("background-color", "rgb(17, 94, 163)");
  await expect(create).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(create).toHaveCSS("height", "36px");
  await expect(create).toHaveCSS("border-top-left-radius", "12px");
  await expect(page.locator(".rail-create")).toHaveCount(0);
  await expect(page.locator("body")).toHaveCSS("font-family", /^"Segoe UI"/);
  await expect(page.locator(".odl-page-title")).toHaveCSS("font-size", "24px");
  await expect(page.locator(".odl-page-title")).toHaveCSS("font-weight", "600");

  // The control sits at the right end of the title row, not at the left.
  const box = await create.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport && box.x > viewport.width / 2).toBe(true);

  // Fluent two-colour focus stroke: 2px #ffffff outline plus a 1px inset
  // stroke, independent of the accent scheme (also with the rose accent).
  await page.evaluate(() => document.documentElement.setAttribute("data-scheme", "rose"));
  await create.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(create).toBeFocused();
  await expect(create).toHaveCSS("outline-color", "rgb(255, 255, 255)");
  await expect(create).toHaveCSS("outline-width", "2px");
  await expect(create).toHaveCSS("box-shadow", /inset/);
  await page.evaluate(() => document.documentElement.removeAttribute("data-scheme"));

  // The active navigation item is marked by a short bar, not a filled pill.
  const active = page.locator("nav-rail .rail-item--active");
  await expect(active).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(active).toHaveCSS("font-weight", "600");
  await expect(active.locator("xpath=self::*")).toHaveCSS("position", "relative");
  const bar = await active.evaluate((element) => {
    const style = getComputedStyle(element, "::before");
    return { width: style.width, background: style.backgroundColor };
  });
  expect(bar.width).toBe("3px");
  expect(bar.background).toBe("rgb(71, 158, 245)");
  await expect(page.locator("nav-rail")).toHaveCSS("width", "280px");

  // Light: page, sidebar and top bar #fcfcfc, create button #0f6cbd.
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "light", {
    timeout: UI_TIMEOUTS.short,
  });
  await expect(page.locator("top-bar")).toHaveCSS("background-color", "rgb(252, 252, 252)");
  await expect(page.locator("nav-rail")).toHaveCSS("background-color", "rgb(252, 252, 252)");
  await expect(create).toHaveCSS("background-color", "rgb(15, 108, 189)");
  await expect(page.locator(".odl-main")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".odl-main")).toHaveCSS("border-top-left-radius", "12px");
  await create.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(create).toHaveCSS("outline-color", "rgb(36, 36, 36)");
  const lightBar = await active.evaluate((element) => getComputedStyle(element, "::before").backgroundColor);
  expect(lightBar).toBe("rgb(17, 94, 163)");

  await close();
});

test("every style has a dark variant, so no style shows the no-dark-variant note", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await enterOneDriveLayout(page);

  await openAppearanceSelect(page);
  await page.getByRole("option", { name: "Dark" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Appearance" })).toHaveCount(0, {
    timeout: UI_TIMEOUTS.short,
  });
  await openThemeSelect(page);
  await page.getByRole("option", { name: "Dropbox" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Style" })).toHaveCount(0, {
    timeout: UI_TIMEOUTS.short,
  });

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dropbox", {
    timeout: UI_TIMEOUTS.short,
  });
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  expect(await readStored(page, STORAGE_KEYS.appearance)).toBe("dark");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByText(/no dark variant yet/i)).toHaveCount(0);

  await close();
});

test("the settings menu switches to the Dropbox theme and actually restyles the shell", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await enterOneDriveLayout(page);

  await openThemeSelect(page);
  await page.getByRole("option", { name: "Dropbox" }).click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dropbox", {
    timeout: UI_TIMEOUTS.short,
  });
  const stored = await page.evaluate(
    (storageKey) => localStorage.getItem(storageKey),
    STORAGE_KEYS.style,
  );
  expect(stored).toBe("dropbox");

  // Dismiss the still-open Settings dropdown so the screenshot shows the shell.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Style" })).toHaveCount(0, {
    timeout: UI_TIMEOUTS.short,
  });

  // The attribute is only half the story: assert the tokens DropboxTheme.css
  // is supposed to install actually resolve. If the stylesheet were missing
  // from the bundle or lost the cascade, these would still hold the base
  // theme's dark values.
  const tokens = await page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    return {
      page: styles.getPropertyValue("--odl-bg-page").trim(),
      accent: styles.getPropertyValue("--odl-accent").trim(),
      text: styles.getPropertyValue("--odl-text").trim(),
      rowHeight: styles.getPropertyValue("--odl-row-height").trim(),
    };
  });
  // The Dropbox design is a white page with a light-grey top bar and rail and
  // hairline separation; blue survives as the selection/focus accent only
  // (primary buttons are near-black via --odl-brand).
  expect(tokens.page).toBe("#ffffff");
  expect(tokens.accent).toBe("#0061fe");
  expect(tokens.text).toBe("#050505");
  expect(tokens.rowHeight).toBe("48px");

  // And that the tokens reach the rendered chrome rather than only :root.
  await expect(page.locator("top-bar")).toHaveCSS("background-color", "rgb(243, 244, 245)");

  // The create control is the near-black "New" button in the top bar; the
  // rail has none.
  await expect(page.locator("nav-rail .rail-create")).toHaveCount(0);
  await expect(page.locator("top-bar .odl-create-button")).toHaveCSS(
    "background-color",
    "rgb(5, 5, 5)",
  );

  // --odl-detail-width has to be declared on `onedrive-layout`, because the
  // base stylesheet declares it there on a responsive ladder and `detail-panel`
  // inherits from the nearer ancestor -- a `:root` declaration is simply never
  // seen, however specific. Read it off the element that actually consumes it.
  const detailWidth = await page.evaluate(() => {
    const layout = document.querySelector("onedrive-layout");
    return layout ? getComputedStyle(layout).getPropertyValue("--odl-detail-width").trim() : null;
  });
  expect(detailWidth).toBe("320px");

  // The theme must not pin the rail open. Pinning --odl-rail-width on
  // `onedrive-layout` outranks both `[data-rail-expanded="false"]` and the
  // max-width:960px collapse, which leaves a dead gutter when the user
  // collapses the rail and costs a tablet the width permanently.
  //
  // This drives the attribute rather than the toggle button because what is
  // under test is the cascade, not the toggle's wiring (covered in
  // onedrive-nav-rail.spec.ts). The grid track is transitioned over 320ms, so
  // the assertion has to retry -- reading it synchronously catches an
  // intermediate value.
  const railColumn = () =>
    page.evaluate(() => {
      const layout = document.querySelector("onedrive-layout");
      return layout ? getComputedStyle(layout).gridTemplateColumns.split(" ")[0] : null;
    });

  await page.evaluate(() =>
    document.querySelector("onedrive-layout")?.setAttribute("data-rail-expanded", "false"),
  );
  await expect.poll(railColumn, { timeout: UI_TIMEOUTS.short }).toBe("68px");

  await page.evaluate(() =>
    document.querySelector("onedrive-layout")?.setAttribute("data-rail-expanded", "true"),
  );
  await expect.poll(railColumn, { timeout: UI_TIMEOUTS.short }).toBe("232px");

  await shot(page, "dropbox-theme-shell");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dropbox", {
    timeout: UI_TIMEOUTS.short,
  });

  await close();
});

test("the settings menu switches to the Google Drive theme and actually restyles the shell", async ({
  browser,
  parni,
}) => {
  test.setTimeout(TEST_TIMEOUTS.short);

  const { page, close } = await freshLogin(browser, parni);
  await enterOneDriveLayout(page);

  await openThemeSelect(page);
  await page.getByRole("option", { name: "Google Drive" }).click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "gdrive", {
    timeout: UI_TIMEOUTS.short,
  });
  const stored = await page.evaluate(
    (storageKey) => localStorage.getItem(storageKey),
    STORAGE_KEYS.style,
  );
  expect(stored).toBe("gdrive");

  // Dismiss the still-open Settings dropdown so the screenshot shows the shell.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Style" })).toHaveCount(0, {
    timeout: UI_TIMEOUTS.short,
  });

  // The tokens GoogleDriveTheme.css installs, all sampled from the live
  // drive.google.com (2026-08): near-white chrome, Google link blue, the
  // opaque tonal selection blue, and 48px rows. An attribute alone would
  // still pass if the stylesheet were never loaded.
  const tokens = await page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    return {
      page: styles.getPropertyValue("--odl-bg-page").trim(),
      accent: styles.getPropertyValue("--odl-accent").trim(),
      accentSoft: styles.getPropertyValue("--odl-accent-soft").trim(),
      text: styles.getPropertyValue("--odl-text").trim(),
      rowHeight: styles.getPropertyValue("--odl-row-height").trim(),
    };
  });
  expect(tokens.page).toBe("#f8fafd");
  expect(tokens.accent).toBe("#0b57d0");
  expect(tokens.accentSoft).toBe("#c2e7ff");
  expect(tokens.text).toBe("#1f1f1f");
  expect(tokens.rowHeight).toBe("48px");

  // And that the tokens reach the rendered chrome: the top bar sits on the
  // page tint (the base rule reads --odl-bg-page), and the Create button is
  // Drive's white elevated button with a dark glyph — rendered through the
  // one-stop brand gradient, so a palette regression fails here.
  await expect(page.locator("top-bar")).toHaveCSS("background-color", "rgb(248, 250, 253)");
  await expect(page.locator(".rail-create")).toHaveCSS(
    "background-image",
    "linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))",
  );
  await expect(page.locator(".rail-create")).toHaveCSS("color", "rgb(31, 31, 31)");

  // Drive's signature state: the active navigation item is a tonal-blue pill
  // (#c2e7ff) with dark text, fully rounded.
  await expect(page.locator(".rail-item--active").first()).toHaveCSS(
    "background-color",
    "rgb(194, 231, 255)",
  );
  await expect(page.locator(".rail-item--active").first()).toHaveCSS(
    "border-radius",
    "999px",
  );
  await expect(page.locator(".rail-item--active").first()).toHaveCSS("height", "32px");

  // Drive's words and sizes: a 56px "New" button at the top of the sidebar
  // (16px corners), and the destinations in Drive's order and words.
  const rail = page.locator("nav-rail");
  await expect(rail.getByRole("button", { name: "New", exact: true })).toBeVisible();
  await expect(rail.locator(".rail-create")).toHaveCSS("height", "56px");
  await expect(rail.locator(".rail-create")).toHaveCSS("border-radius", "16px");
  await expect(rail.locator(".rail-item")).toHaveText([
    "Home",
    "My Drive",
    "Shared with me",
    "Recent",
    "Starred",
    "Trash",
    "Requests",
    "People",
  ]);

  await shot(page, "gdrive-theme-shell");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "gdrive", {
    timeout: UI_TIMEOUTS.short,
  });

  await close();
});

const setStyleAndAppearance = (
  page: Awaited<ReturnType<typeof freshLogin>>["page"],
  style: string,
  appearance: string,
) =>
  page.evaluate(
    ({ keys, themeChanged, nextStyle, nextAppearance }) => {
      localStorage.setItem(keys.style, nextStyle);
      localStorage.setItem(keys.appearance, nextAppearance);
      window.dispatchEvent(new CustomEvent(themeChanged));
    },
    {
      keys: STORAGE_KEYS,
      themeChanged: APP_EVENTS.themeChanged,
      nextStyle: style,
      nextAppearance: appearance,
    },
  );

for (const appearance of ["light", "dark"] as const) {
  test(`the Google Drive style shows Drive's columns and ${appearance} colours in My Files`, async ({
    browser,
    peach,
  }) => {
    test.setTimeout(TEST_TIMEOUTS.short);

    const { page, close } = await freshLogin(browser, peach);
    await expect(page.locator("auth-logged-in")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await setStyleAndAppearance(page, "gdrive", appearance);
    await openMyFiles(page);
    await expect(page.locator("html")).toHaveAttribute("data-appearance", appearance);

    // Name, Owner, Date modified, File size; Sharing is not a column here.
    await expect(page.getByRole("columnheader")).toHaveText([
      "Name",
      "Owner",
      "Date modified",
      "File size",
    ]);
    await expect(page.getByRole("columnheader", { name: "Sharing" })).toHaveCount(0);

    const folderRow = page.locator(".odl-files-row--folder").filter({ hasText: "my-solid-app" });
    await expect(folderRow).toBeVisible();
    await expect(folderRow.getByText("me", { exact: true })).toBeVisible();
    await expect(folderRow).toHaveCSS("height", "48px");

    // The sorted column carries Drive's round sort button: 24px circle.
    const arrow = page.locator(".odl-files-table__sort-arrow");
    await expect(arrow).toHaveCSS("width", "24px");
    await expect(arrow).toHaveCSS("border-radius", "50%");
    await expect(arrow).toHaveCSS(
      "background-color",
      appearance === "light" ? "rgb(194, 231, 255)" : "rgb(0, 74, 119)",
    );

    // Surfaces and the selected row follow the measured pairing.
    await expect(page.locator("top-bar")).toHaveCSS(
      "background-color",
      appearance === "light" ? "rgb(248, 250, 253)" : "rgb(27, 27, 27)",
    );
    await expect(page.locator(".rail-create")).toHaveCSS(
      "color",
      appearance === "light" ? "rgb(31, 31, 31)" : "rgb(227, 227, 227)",
    );
    await folderRow.locator(".odl-row-checkbox").click({ force: true });
    await expect(folderRow).toHaveAttribute("aria-selected", "true");
    await expect(folderRow).toHaveCSS(
      "background-color",
      appearance === "light" ? "rgb(194, 231, 255)" : "rgb(0, 74, 119)",
    );
    await expect(folderRow).toHaveCSS(
      "color",
      appearance === "light" ? "rgb(0, 74, 119)" : "rgb(227, 227, 227)",
    );

    await shot(page, `gdrive my files ${appearance}`);
    await close();
  });
}

for (const appearance of ["light", "dark"] as const) {
  test(`the Dropbox style shows Dropbox's words, action bar and ${appearance} colours in My Files`, async ({
    browser,
    peach,
  }) => {
    test.setTimeout(TEST_TIMEOUTS.short);

    // use a folder that is not protected, so the test can create and delete it
    const ownFolder = await peach.authedFetch(`${peach.pod.storageRoot}Holidays/`, {
      method: "PUT",
      headers: { "Content-Type": "text/turtle", Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' },
    });
    expect(ownFolder.ok, `PUT Holidays/ returned ${ownFolder.status}`).toBe(true);

    const { page, close } = await freshLogin(browser, peach);
    await expect(page.locator("auth-logged-in")).toBeVisible({ timeout: UI_TIMEOUTS.medium });
    await setStyleAndAppearance(page, "dropbox", appearance);
    await openMyFiles(page);
    await expect(page.locator("html")).toHaveAttribute("data-appearance", appearance);
    const light = appearance === "light";

    // Dropbox's words and order; Requests keeps Solid.Drive's own name.
    const rail = page.locator("nav-rail");
    await expect(rail.locator(".rail-item")).toHaveText([
      "Home",
      "All files",
      "Shared",
      "Deleted files",
      "Requests",
      "People",
    ]);
    await expect(page.getByRole("heading", { level: 1, name: "All files" })).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveText([
      "Name",
      "Modified",
      "Size",
      "Access",
    ]);

    // The New button in the top bar, left of the search field.
    const create = page.locator("top-bar").getByRole("button", { name: "New", exact: true });
    await expect(create).toHaveCSS("background-color", light ? "rgb(5, 5, 5)" : "rgb(247, 245, 242)");
    await expect(create).toHaveCSS("color", light ? "rgb(247, 245, 242)" : "rgb(30, 25, 25)");
    await expect(create).toHaveCSS("height", "32px");
    await expect(create).toHaveCSS("border-radius", "12px");
    const createBox = await create.boundingBox();
    const searchBox = await page.locator(".topbar-search").boundingBox();
    expect(createBox!.x + createBox!.width).toBeLessThanOrEqual(searchBox!.x);

    // The action bar on the title row: Upload and New folder, tinted 8px buttons.
    const actionBar = page.locator("page-header action-bar");
    await expect(actionBar.getByRole("button")).toHaveText(["Upload", "New folder"]);
    await expect(actionBar.getByRole("button", { name: "Upload" })).toHaveCSS("height", "32px");
    await expect(actionBar.getByRole("button", { name: "Upload" })).toHaveCSS("border-radius", "8px");
    await expect(page.locator(".odl-page-title")).toHaveCSS("font-size", "22px");
    await expect(page.locator(".odl-page-title")).toHaveCSS("font-weight", "500");

    // The action bar's New folder opens the same dialog as the create menu.
    await actionBar.getByRole("button", { name: "New folder" }).click();
    const dialog = page.locator(".odl-dialog--new-folder");
    await expect(dialog).toBeVisible({ timeout: UI_TIMEOUTS.short });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // List: 48px rows, hairline divider, header 14px/500 in the secondary colour.
    const folderRow = page.locator(".odl-files-row--folder").filter({ hasText: "Holidays" });
    await expect(folderRow).toBeVisible();
    await expect(folderRow).toHaveCSS("height", "48px");
    await expect(folderRow).toHaveCSS(
      "border-bottom-color",
      light ? "rgba(0, 0, 0, 0.14)" : "rgba(255, 255, 255, 0.14)",
    );
    const head = page.locator(".odl-files-table__head");
    await expect(head).toHaveCSS("font-size", "14px");
    await expect(head).toHaveCSS("font-weight", "500");
    await expect(head).toHaveCSS("color", light ? "rgb(101, 105, 110)" : "rgb(176, 180, 186)");

    // The sorted column shows its arrow right after the label.
    const nameSort = page.getByRole("columnheader", { name: "Name" }).locator("button");
    await expect(nameSort.locator(".odl-files-table__sort-arrow")).toBeVisible();

    // Selection: tinted row, readable text and a filled checkbox.
    await folderRow.locator(".odl-row-checkbox").click({ force: true });
    await expect(folderRow).toHaveAttribute("aria-selected", "true");
    await expect(folderRow).toHaveCSS("background-color", light ? "rgb(222, 235, 255)" : "rgb(0, 50, 128)");
    await expect(folderRow).toHaveCSS("color", light ? "rgb(5, 5, 5)" : "rgb(255, 255, 255)");
    await expect(folderRow.locator(".odl-row-checkbox")).toHaveCSS(
      "background-color",
      light ? "rgb(0, 97, 254)" : "rgb(95, 157, 255)",
    );
    // The action bar gives way to the selection actions, which keep the whole
    // row: every action that works stays inline, and only the placeholders
    // of actions still to come (Move to, Rename) may go to the overflow menu.
    await expect(page.locator("action-bar")).toHaveCount(0);
    const strip = page.locator("selection-actions");
    await expect(strip).toBeVisible();
    for (const action of ["Share", "Copy link", "Move to bin", "Download", "Star"]) {
      await expect(strip.getByRole("button", { name: action, exact: true })).toBeVisible();
    }
    // Seven actions in all, so at most the last two are in the menu.
    const more = strip.getByRole("button", { name: "More actions" });
    if (await more.count()) await expect(more).toHaveAttribute("data-overflow-count", /^[12]$/);

    // Focus: 3px solid ring with a 1px offset.
    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement as Element);
      return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor };
    });
    expect(ring.style).toBe("solid");
    expect(ring.width).toBe("3px");

    // The screenshot for the docs shows the unselected list.
    await page.locator("page-header").getByRole("button", { name: /clear selection/i }).click();
    await shot(page, `dropbox my files ${appearance}`);
    await close();
  });
}
