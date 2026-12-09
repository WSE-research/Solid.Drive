import { test, expect, freshLogin } from "../helpers/fixtures";
import { postFileAccessRequest, seedFile } from "../helpers/seed";
import { openRequestsPanel } from "../helpers/ui-actions";
import { TEST_TIMEOUTS, UI_TIMEOUTS } from "../config";

/**
 * A request is somebody else's message and can name any resource. One
 * that does not name a single file of the owner must be shown as such,
 * with its complete target, and must leave the owner nothing to approve.
 */
test("a file request that names the storage root cannot be approved, shows its full target, and can be denied", async ({ browser, peach, parni }) => {
  test.setTimeout(TEST_TIMEOUTS.medium);

  // Peach has a catalog with one file; the storage root is a row of it too.
  await seedFile({
    authedFetch: peach.authedFetch,
    pod: peach.pod,
    fileName: `photo-${Date.now()}.png`,
    classUri: "http://schema.org/ImageObject",
    mediaType: "image/png",
    title: "Holiday Photo",
    asset: "Holiday_Photo.png",
  });
  const rootAclUri = `${peach.pod.storageRoot}.acl`;
  const rootAclBefore = await (await peach.authedFetch(rootAclUri)).text();
  expect(rootAclBefore).not.toContain(parni.pod.webId);

  await postFileAccessRequest(parni.authedFetch, peach.pod.inboxUri, parni.pod.webId, peach.pod.storageRoot);

  const { page, close } = await freshLogin(browser, peach);
  await openRequestsPanel(page);

  const item = page.locator("requests-panel-item");
  await expect(item).toHaveCount(1, { timeout: UI_TIMEOUTS.medium });
  // The whole address is on screen, not only its last segment.
  await expect(item).toContainText(peach.pod.storageRoot);
  await expect(item).toHaveAttribute("data-invalid", "true", { timeout: UI_TIMEOUTS.medium });
  await expect(item.getByRole("note")).toBeVisible();
  await expect(item.getByRole("button", { name: /^(Approve|Genehmigen)$/ })).toHaveCount(0);

  // Deny removes the message; nothing was granted on the way.
  await item.getByRole("button", { name: /^(Deny|Ablehnen)$/ }).click();
  await expect(page.locator("requests-panel-item")).toHaveCount(0, { timeout: UI_TIMEOUTS.short });

  const rootAclAfter = await (await peach.authedFetch(rootAclUri)).text();
  expect(rootAclAfter).toBe(rootAclBefore);
  const catalogForParni = await parni.authedFetch(peach.pod.catalogUri, { method: "HEAD" });
  expect(catalogForParni.ok).toBe(false);

  await close();
});
