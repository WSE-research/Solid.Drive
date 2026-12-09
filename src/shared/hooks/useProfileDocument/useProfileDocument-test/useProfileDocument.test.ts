import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const loadedResource = { isLoading: () => false };
const mockUseResource = vi.fn((uri: string | undefined, options?: { subscribe?: boolean }) => {
  void options;
  return uri ? loadedResource : undefined;
});

vi.mock("@ldo/solid-react", () => ({
  useResource: (uri: string | undefined, options?: { subscribe?: boolean }) => mockUseResource(uri, options),
}));

import { useProfileDocument } from "../useProfileDocument-file/useProfileDocument";

describe("useProfileDocument", () => {
  beforeEach(() => {
    mockUseResource.mockClear();
  });

  it("loads the profile under the document's address, without the WebID's fragment", () => {
    const { result } = renderHook(() => useProfileDocument("https://alice.example/profile/card#me"));
    expect(mockUseResource).toHaveBeenCalledWith("https://alice.example/profile/card", undefined);
    expect(result.current).toBe(loadedResource);
  });

  it.each([
    ["https://id.example/alice", "https://id.example/alice"],
    ["https://alice.example/#me", "https://alice.example/"],
    ["https://ruben.example/profile/#me", "https://ruben.example/profile/"],
    ["https://id.example/profile?user=alice#me", "https://id.example/profile?user=alice"],
    ["https://Alice.Example:443/profile/card#me", "https://alice.example/profile/card"],
    ["https://Alice.Example/#me", "https://alice.example/"],
  ])("loads %s under %s", (webId, documentUri) => {
    renderHook(() => useProfileDocument(webId));
    expect(mockUseResource).toHaveBeenCalledWith(documentUri, undefined);
  });

  it("passes the subscribe option on", () => {
    renderHook(() => useProfileDocument("https://alice.example/profile/card#me", { subscribe: true }));
    expect(mockUseResource).toHaveBeenCalledWith("https://alice.example/profile/card", { subscribe: true });
  });

  it("loads nothing without a WebID", () => {
    expect(renderHook(() => useProfileDocument(undefined)).result.current).toBeUndefined();
    expect(renderHook(() => useProfileDocument(null)).result.current).toBeUndefined();
    expect(renderHook(() => useProfileDocument("")).result.current).toBeUndefined();
    expect(mockUseResource.mock.calls.every(([uri]) => uri === undefined)).toBe(true);
  });

  it("loads nothing for a WebID that is not an http(s) URL", () => {
    expect(renderHook(() => useProfileDocument("did:example:alice")).result.current).toBeUndefined();
    expect(mockUseResource).toHaveBeenCalledWith(undefined, undefined);
  });
});
