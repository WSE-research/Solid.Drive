import { describe, it, expect, vi } from "vitest";
import type { TFunction } from "i18next";
import type { AccessRequest } from "@/infrastructure/inbox/inboxAccess";
import en from "@/app/locales/en.json";
import de from "@/app/locales/de.json";
import {
  buildInvalidRequestNotice,
  buildRequestDescription,
  buildRequestTargetLine,
  getRequestTarget,
  getResourceLabel,
  getTypeLabel,
} from "../buildRequestDescription-file/buildRequestDescription";

vi.mock("@/infrastructure/validation/fileTypeRegistry", () => ({
  getFileTypeInfo: (uri: string) => ({ label: `Label(${uri})`, description: "" }),
}));

const translate = ((key: string, vars?: Record<string, unknown>) =>
  vars ? `${key}|${JSON.stringify(vars)}` : key) as unknown as TFunction;

const baseRequest = {
  messageUri: "https://pod.example/inbox/msg1",
  requesterWebId: "https://alice.example/profile#me",
  accessTo: "https://pod.example/files/foo/",
  timestamp: "2026-05-20T10:00:00Z",
} as const;

describe("getResourceLabel", () => {
  it("returns the final path segment, decoded", () => {
    expect(getResourceLabel("https://pod.example/files/My%20File")).toBe("My File");
  });

  it("strips the trailing slash from container URIs", () => {
    expect(getResourceLabel("https://pod.example/files/foo/")).toBe("foo");
  });

  it("returns the host when only an origin is provided", () => {
    expect(getResourceLabel("https://pod.example")).toBe("pod.example");
  });

  it.each([
    ["a stray percent sign", "https://pod.example/my-solid-app/100%/", "100%"],
    ["an incomplete escape", "https://pod.example/files/a%2", "a%2"],
    ["an escape that is not UTF-8", "https://pod.example/files/%E0%A4%A", "%E0%A4%A"],
  ])("returns the segment as it is when it has %s", (_label, accessTo, expected) => {
    expect(getResourceLabel(accessTo)).toBe(expected);
  });
});

describe("getTypeLabel", () => {
  it("delegates to the file type registry", () => {
    expect(getTypeLabel("http://schema.org/ImageObject")).toBe("Label(http://schema.org/ImageObject)");
  });
});

describe("buildRequestDescription", () => {
  it("uses the file-access key for file requests", () => {
    const request: AccessRequest = { ...baseRequest, requestType: "file" };
    expect(buildRequestDescription(request, translate)).toBe(
      'requestsPanel.requestsFileAccess|{"resource":"foo"}',
    );
  });

  it("uses the type-access key when a forClass is present", () => {
    const request: AccessRequest = {
      ...baseRequest,
      requestType: "type",
      forClass: "http://schema.org/ImageObject",
    };
    expect(buildRequestDescription(request, translate)).toBe(
      'requestsPanel.requestsTypeAccess|{"type":"Label(http://schema.org/ImageObject)"}',
    );
  });

  it("falls back to the default key when type request lacks a forClass", () => {
    const request: AccessRequest = { ...baseRequest, requestType: "type" };
    expect(buildRequestDescription(request, translate)).toBe(
      "requestsPanel.requestsAccess",
    );
  });

  it("uses the default key for catalog requests", () => {
    const request: AccessRequest = { ...baseRequest, requestType: "catalog" };
    expect(buildRequestDescription(request, translate)).toBe(
      "requestsPanel.requestsAccess",
    );
  });
});

describe("getRequestTarget / buildRequestTargetLine", () => {
  it("is the complete address of the container for a file request", () => {
    const request: AccessRequest = { ...baseRequest, requestType: "file" };
    expect(getRequestTarget(request)).toBe("https://pod.example/files/foo/");
    expect(buildRequestTargetLine(request, translate)).toBe(
      'requestsPanel.requestTarget|{"target":"https://pod.example/files/foo/"}',
    );
  });

  it("is the complete class IRI for a type request", () => {
    const request: AccessRequest = {
      ...baseRequest,
      accessTo: "",
      requestType: "type",
      forClass: "http://schema.org/ImageObject",
    };
    expect(getRequestTarget(request)).toBe("http://schema.org/ImageObject");
    expect(buildRequestTargetLine(request, translate)).toBe(
      'requestsPanel.requestTarget|{"target":"http://schema.org/ImageObject"}',
    );
  });

  it("is absent for a type request without a class and for a catalog request", () => {
    const withoutClass: AccessRequest = { ...baseRequest, requestType: "type" };
    const catalog: AccessRequest = { ...baseRequest, requestType: "catalog" };
    expect(getRequestTarget(withoutClass)).toBeNull();
    expect(buildRequestTargetLine(withoutClass, translate)).toBeNull();
    expect(getRequestTarget(catalog)).toBeNull();
    expect(buildRequestTargetLine(catalog, translate)).toBeNull();
  });
});

describe("buildInvalidRequestNotice", () => {
  it("is absent for a request that was not found invalid", () => {
    const request: AccessRequest = { ...baseRequest, requestType: "file" };
    expect(buildInvalidRequestNotice(request, translate)).toBeNull();
  });

  it.each([
    ["requester", "requestsPanel.invalidRequester"],
    ["target", "requestsPanel.invalidTarget"],
    ["type", "requestsPanel.invalidType"],
    ["catalog", "requestsPanel.invalidCatalog"],
  ] as const)("says that the request cannot be approved and why (%s)", (invalidReason, reasonKey) => {
    const request: AccessRequest = { ...baseRequest, requestType: "file", invalidReason };
    expect(buildInvalidRequestNotice(request, translate)).toBe(`requestsPanel.invalidRequest ${reasonKey}`);
  });
});

describe("request texts in the language files", () => {
  it.each([
    ["en", en],
    ["de", de],
  ])("has every request text in %s.json", (_language, locale) => {
    const texts: Record<string, string> = locale.requestsPanel;
    for (const key of [
      "requestTarget",
      "invalidRequest",
      "invalidRequester",
      "invalidTarget",
      "invalidType",
      "invalidCatalog",
      "unreadableRequest",
    ]) {
      expect(texts[key]).toEqual(expect.any(String));
      expect(texts[key].length).toBeGreaterThan(0);
    }
    expect(texts.requestTarget).toContain("{{target}}");
  });
});
