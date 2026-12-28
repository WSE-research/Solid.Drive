import { describe, it, expect, vi, beforeEach } from "vitest";

const forgetStarsOfDeletedItem = vi.fn();
const notifyStarsChanged = vi.fn();

vi.mock("@/infrastructure/solid/starredItems", () => ({
  forgetStarsOfDeletedItem: (...args: unknown[]) => forgetStarsOfDeletedItem(...args),
  getStarredDocumentUri: (root: string) => `${root}my-solid-app/starred.ttl`,
}));
vi.mock("@/shared/hooks/useStarredVersion", () => ({ notifyStarsChanged: () => notifyStarsChanged() }));

import { forgetDeletedStars } from "../forgetDeletedStars-file/forgetDeletedStars";

const fetch = vi.fn();

beforeEach(() => {
  forgetStarsOfDeletedItem.mockReset();
  notifyStarsChanged.mockReset();
});

describe("forgetDeletedStars", () => {
  it("forgets the stars of the item in the owner's starred document and wakes the starred lists", async () => {
    forgetStarsOfDeletedItem.mockResolvedValue(["https://pod/a/"]);
    await forgetDeletedStars("https://pod/", "https://pod/a/", fetch);
    expect(forgetStarsOfDeletedItem).toHaveBeenCalledWith({
      documentUri: "https://pod/my-solid-app/starred.ttl",
      itemUri: "https://pod/a/",
      fetch,
    });
    expect(notifyStarsChanged).toHaveBeenCalledTimes(1);
  });

  it("does not wake the lists when no star was removed", async () => {
    forgetStarsOfDeletedItem.mockResolvedValue([]);
    await forgetDeletedStars("https://pod/", "https://pod/a/", fetch);
    expect(notifyStarsChanged).not.toHaveBeenCalled();
  });

  it("does nothing without a storage root or an item", async () => {
    await forgetDeletedStars(undefined, "https://pod/a/", fetch);
    await forgetDeletedStars("https://pod/", undefined, fetch);
    expect(forgetStarsOfDeletedItem).not.toHaveBeenCalled();
  });

  it("never throws when the stars cannot be forgotten", async () => {
    forgetStarsOfDeletedItem.mockRejectedValue(new Error("offline"));
    await expect(forgetDeletedStars("https://pod/", "https://pod/a/", fetch)).resolves.toBeUndefined();
    expect(notifyStarsChanged).not.toHaveBeenCalled();
  });
});
