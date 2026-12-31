import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { podSystemResourceAt, podSystemResourceContaining } from "../podSystemResources-file/podSystemResources";
import type { PodSystemContext, PodSystemResourceKind } from "../podSystemResources-file/podSystemResources";

const ROOT = "https://pod.example/alice/";
const CONTEXT: PodSystemContext = {
  storageRootUri: ROOT,
  webId: `${ROOT}profile/card#me`,
  catalogUri: `${ROOT}catalog.ttl`,
};

const atRoot = (name: string) => `${ROOT}${encodeURIComponent(name)}`;

const SYSTEM_NAMES: ReadonlyArray<readonly [string, PodSystemResourceKind]> = [
  ["profile", "profile"],
  ["catalog.ttl", "catalog"],
  ["catalog-tombstones.ttl", "catalog"],
  ["trash", "trash"],
  ["inbox", "inbox"],
  ["settings", "settings"],
  ["public", "public"],
  ["my-solid-app", "appData"],
  ["README", "systemFile"],
  ["robots.txt", "systemFile"],
  [".acl", "systemFile"],
  [".meta", "systemFile"],
];

const isPrintableAscii = (name: string) => /^[\x20-\x7e]*$/.test(name);
const isAsciiCaseVariantOfASystemName = (name: string) =>
  isPrintableAscii(name) && SYSTEM_NAMES.some(([systemName]) => name.toUpperCase() === systemName.toUpperCase());
const looksLikeAWindowsShortName = (name: string) => /^[^.~]{1,6}~[0-9]+(\.[^.]{1,3})?$/.test(name);
const isDotSegment = (name: string) => name === "." || name === "..";

const systemNameInAnyCase = fc
  .constantFrom(...SYSTEM_NAMES)
  .chain(([name, kind]) => fc.mixedCase(fc.constant(name)).map((variant) => ({ variant, kind })));

const systemNameWithTextAround = fc
  .tuple(fc.string({ unit: "binary" }), fc.constantFrom(...SYSTEM_NAMES), fc.string({ unit: "binary" }))
  .map(([before, [name], after]) => `${before}${name}${after}`);

describe("podSystemResourceAt", () => {
  it.each(SYSTEM_NAMES)("identifies %s as a system resource at the storage root, with or without a trailing slash", (name, kind) => {
    expect(podSystemResourceAt(`${atRoot(name)}/`, CONTEXT)).toBe(kind);
    expect(podSystemResourceAt(atRoot(name), CONTEXT)).toBe(kind);
  });

  it("recognises system resource names regardless of letter case", () => {
    fc.assert(
      fc.property(systemNameInAnyCase, ({ variant, kind }) =>
        podSystemResourceAt(`${atRoot(variant)}/`, CONTEXT) === kind && podSystemResourceAt(atRoot(variant), CONTEXT) === kind,
      ),
    );
  });

  it("recognises system resources when the storage root differs in letter case", () => {
    expect(podSystemResourceAt("https://pod.example/ALICE/trash/", CONTEXT)).toBe("trash");
    expect(podSystemResourceAt(`${ROOT}trash/`, { storageRootUri: "https://pod.example/Alice/" })).toBe("trash");
  });

  it("normalises repeated slashes when resolving system resource paths", () => {
    expect(podSystemResourceAt(`${ROOT}/inbox/`, CONTEXT)).toBe("inbox");
    expect(podSystemResourceAt(`${ROOT}settings//`, CONTEXT)).toBe("settings");
    expect(podSystemResourceAt(`${ROOT}/`, CONTEXT)).toBeNull();
  });

  it.each(["MY-SOL~1", "my-sol~2", "MY-SO~10", "MYA1B2~5", "CATALO~1.TTL", "ACL~1", "META~1"])(
    "recognises %s as a Windows short name of a system resource",
    (name) => {
      expect(podSystemResourceAt(`${atRoot(name)}/`, CONTEXT)).toBe("windowsShortName");
    },
  );

  it("recognises the Windows short name of a long WebID folder", () => {
    const context = { ...CONTEXT, webId: `${ROOT}identities/card#me` };
    expect(podSystemResourceAt(`${ROOT}IDENTI~1/`, context)).toBe("windowsShortName");
  });

  it.each(["Q1~2024", "notes~1.txt", "trash~3", "inbox~1", "CATALO~1.TXT", "MY-SOX~1", "MYZZZZ~5", "notes~draft", "a~1b", "~", "toolongname~1"])(
    "accepts %s, which no system resource can have as its Windows short name",
    (name) => {
      expect(podSystemResourceAt(`${atRoot(name)}/`, CONTEXT)).toBeNull();
    },
  );

  it("identifies the folder containing the WebID document as the profile", () => {
    const context = { ...CONTEXT, webId: `${ROOT}id/card#me` };
    expect(podSystemResourceAt(`${ROOT}id/`, context)).toBe("profile");
    expect(podSystemResourceAt(`${ROOT}ID/`, context)).toBe("profile");
  });

  it("identifies the WebID document and its same-named folder at the storage root as the profile", () => {
    const context = { ...CONTEXT, webId: `${ROOT}card#me` };
    expect(podSystemResourceAt(`${ROOT}card`, context)).toBe("profile");
    expect(podSystemResourceAt(`${ROOT}card/`, context)).toBe("profile");
  });

  it("matches the WebID folder case-insensitively without Unicode case-folding lookalikes", () => {
    const context = { ...CONTEXT, webId: `${ROOT}kb/card#me` };
    const kelvinSignB = "%E2%84%AAb";
    expect(podSystemResourceAt(`${ROOT}KB/`, context)).toBe("profile");
    expect(podSystemResourceAt(`${ROOT}${kelvinSignB}/`, context)).toBeNull();
  });

  it("identifies the folder containing the catalog as a system resource", () => {
    expect(podSystemResourceAt(`${ROOT}data/`, { ...CONTEXT, catalogUri: `${ROOT}data/files.ttl` })).toBe("catalog");
  });

  it("preserves the app data classification when the catalog is stored inside the app folder", () => {
    expect(podSystemResourceAt(`${ROOT}my-solid-app/`, { ...CONTEXT, catalogUri: `${ROOT}my-solid-app/catalog.ttl` })).toBe("appData");
  });

  it("ignores WebID and catalog locations outside the storage root", () => {
    expect(podSystemResourceAt(`${ROOT}id/`, { ...CONTEXT, webId: "https://id.example/id/card#me" })).toBeNull();
    expect(podSystemResourceAt(`${ROOT}data/`, { ...CONTEXT, catalogUri: "https://other.example/data/files.ttl" })).toBeNull();
  });

  it("recognises fixed system resources when WebID and catalog information is unavailable", () => {
    expect(podSystemResourceAt(`${ROOT}inbox/`, { storageRootUri: ROOT })).toBe("inbox");
    expect(podSystemResourceAt(`${ROOT}inbox/`, { storageRootUri: ROOT, webId: null, catalogUri: null })).toBe("inbox");
  });

  it("throws on an empty or invalid storage root URI instead of returning null", () => {
    expect(() => podSystemResourceAt(`${ROOT}inbox/`, { storageRootUri: "" })).toThrow(/storage root/);
    expect(() => podSystemResourceAt(`${ROOT}inbox/`, { storageRootUri: "not a url" })).toThrow(/storage root/);
  });

  it("does not classify system resource names in nested folders", () => {
    expect(podSystemResourceAt(`${ROOT}docs/inbox/`, CONTEXT)).toBeNull();
    expect(podSystemResourceAt(`${ROOT}docs/trash`, CONTEXT)).toBeNull();
  });

  it("classifies only the system resource itself, not its contents", () => {
    expect(podSystemResourceAt(`${ROOT}inbox/message.ttl`, CONTEXT)).toBeNull();
    expect(podSystemResourceAt(`${ROOT}public/photos/`, CONTEXT)).toBeNull();
  });

  it("returns null for the storage root and resources outside it", () => {
    expect(podSystemResourceAt(ROOT, CONTEXT)).toBeNull();
    expect(podSystemResourceAt("https://pod.example/bob/inbox/", CONTEXT)).toBeNull();
    expect(podSystemResourceAt("https://other.example/alice/inbox/", CONTEXT)).toBeNull();
    expect(podSystemResourceAt("http://pod.example/alice/inbox/", CONTEXT)).toBeNull();
    expect(podSystemResourceAt("not a url", CONTEXT)).toBeNull();
  });

  it("does not match names with trailing dots, spaces, or Unicode lookalikes", () => {
    for (const name of ["trash.", "trash ", " trash", "inboxes", "trash.txt", "trash/", "ınbox", "İnbox", "ſettings", "ｔｒａｓｈ"]) {
      expect(podSystemResourceAt(`${atRoot(name)}/`, CONTEXT)).toBeNull();
    }
  });

  it("treats percent signs in resource names as literal characters", () => {
    expect(podSystemResourceAt(`${atRoot("%69nbox")}/`, CONTEXT)).toBeNull();
  });

  it("recognises system resources across equivalent URL representations", () => {
    expect(podSystemResourceAt(`${ROOT}%74rash/`, CONTEXT)).toBe("trash");
    expect(podSystemResourceAt("https://POD.example:443/alice/inbox/", CONTEXT)).toBe("inbox");
    expect(podSystemResourceAt(`${ROOT}%2E%2E/alice/inbox/`, CONTEXT)).toBe("inbox");
    expect(podSystemResourceAt(`${ROOT}docs/../settings/`, CONTEXT)).toBe("settings");
    expect(podSystemResourceAt(`${ROOT}trash?x=1`, CONTEXT)).toBe("trash");
    expect(podSystemResourceAt(`${ROOT}trash#x`, CONTEXT)).toBe("trash");
    expect(podSystemResourceAt(`${ROOT}inbox/`, { ...CONTEXT, storageRootUri: "https://pod.example/alice" })).toBe("inbox");
  });

  it("recognises a name whose capital letters are percent-encoded", () => {
    expect(podSystemResourceAt(`${ROOT}%54rash/`, CONTEXT)).toBe("trash");
    expect(podSystemResourceAt(`${ROOT}%49nbox/`, CONTEXT)).toBe("inbox");
    expect(podSystemResourceAt(`${ROOT}%4D%59-SOL~1/`, CONTEXT)).toBe("windowsShortName");
  });

  it("recognises a storage root whose capital letters are percent-encoded", () => {
    expect(podSystemResourceAt("https://pod.example/%41lice/trash/", CONTEXT)).toBe("trash");
    expect(podSystemResourceAt(`${ROOT}trash/`, { storageRootUri: "https://pod.example/%41LICE/" })).toBe("trash");
  });

  it("recognises every system name with any of its letters percent-encoded in any case", () => {
    const encodedVariant = fc
      .constantFrom(...SYSTEM_NAMES)
      .chain(([name, kind]) =>
        fc
          .array(fc.boolean(), { minLength: name.length, maxLength: name.length })
          .chain((encodeLetter) => fc.mixedCase(fc.constant(name)).map((variant) => ({ variant, encodeLetter, kind }))),
      )
      .map(({ variant, encodeLetter, kind }) => ({
        uri: `${ROOT}${[...variant].map((letter, index) => (encodeLetter[index] ? `%${letter.charCodeAt(0).toString(16).toUpperCase()}` : encodeURIComponent(letter))).join("")}`,
        kind,
      }));
    fc.assert(fc.property(encodedVariant, ({ uri, kind }) => podSystemResourceAt(uri, CONTEXT) === kind));
  });

  it("does not classify ordinary storage-root names as system resources", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary", minLength: 1 }), systemNameWithTextAround), (name) => {
        fc.pre(!isAsciiCaseVariantOfASystemName(name) && !looksLikeAWindowsShortName(name) && !isDotSegment(name));
        return podSystemResourceAt(`${atRoot(name)}/`, CONTEXT) === null;
      }),
    );
  });
});

describe("podSystemResourceContaining", () => {
  it("identifies a system resource itself", () => {
    expect(podSystemResourceContaining(`${ROOT}trash/`, CONTEXT)).toBe("trash");
    expect(podSystemResourceContaining(`${ROOT}catalog.ttl`, CONTEXT)).toBe("catalog");
  });

  it("identifies the system resource that a nested resource lies in", () => {
    expect(podSystemResourceContaining(`${ROOT}trash/3f2a/payload`, CONTEXT)).toBe("trash");
    expect(podSystemResourceContaining(`${ROOT}inbox/message.ttl`, CONTEXT)).toBe("inbox");
  });

  it("applies the same letter case, repeated slash and encoding rules to the top-level folder", () => {
    expect(podSystemResourceContaining(`${ROOT}Trash/3f2a/`, CONTEXT)).toBe("trash");
    expect(podSystemResourceContaining(`${ROOT}/trash//3f2a/`, CONTEXT)).toBe("trash");
    expect(podSystemResourceContaining(`${ROOT}tr%61sh/3f2a/`, CONTEXT)).toBe("trash");
    expect(podSystemResourceContaining("https://pod.example/ALICE/trash/3f2a/", CONTEXT)).toBe("trash");
  });

  it("returns null for resources in ordinary folders, even when a nested folder has a reserved name", () => {
    expect(podSystemResourceContaining(`${ROOT}docs/trash/`, CONTEXT)).toBeNull();
    expect(podSystemResourceContaining(`${ROOT}docs/report.txt/`, CONTEXT)).toBeNull();
  });

  it("returns null for the storage root and resources outside it", () => {
    expect(podSystemResourceContaining(ROOT, CONTEXT)).toBeNull();
    expect(podSystemResourceContaining("https://pod.example/bob/trash/3f2a/", CONTEXT)).toBeNull();
  });

  it("throws on an empty or invalid storage root URI instead of returning null", () => {
    expect(() => podSystemResourceContaining(`${ROOT}trash/3f2a/`, { storageRootUri: "" })).toThrow(/storage root/);
    expect(() => podSystemResourceContaining(`${ROOT}trash/3f2a/`, { storageRootUri: "not a url" })).toThrow(/storage root/);
  });
});

