import { describe, it, expect } from "vitest";
import * as Module from "..";

describe("features/profile/utils/reviewAccessRequest/index exports", () => {
  it("exports reviewAccessRequest", () => {
    expect(typeof Module.reviewAccessRequest).toBe("function");
  });

  it("exports isCatalogInStorage", () => {
    expect(typeof Module.isCatalogInStorage).toBe("function");
  });

  it("exports exactly 2 runtime values", () => {
    expect(Object.keys(Module)).toHaveLength(2);
  });
});
