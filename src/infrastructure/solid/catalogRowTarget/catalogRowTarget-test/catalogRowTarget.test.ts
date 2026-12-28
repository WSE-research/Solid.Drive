import { describe, it, expect } from "vitest";
import {
  checkItemRow,
  holdsOnlyTheFile,
  isRemovableRow,
  isTargetContainer,
  resolveCatalogRowTarget,
  rowBinaryUri,
  rowTargetProblemOfReason,
  ROW_TARGET_REASONS,
} from "../catalogRowTarget-file/catalogRowTarget";
import type { RowTargetContext, RowTargetProblem } from "../catalogRowTarget-file/catalogRowTarget";

const ROOT = "https://pod.example/alice/";
const CONTEXT: RowTargetContext = {
  storageRootUri: ROOT,
  webId: `${ROOT}profile/card#me`,
  catalogUri: `${ROOT}catalog.ttl`,
};

const problemOf = (rowUri: string, context: RowTargetContext = CONTEXT): RowTargetProblem | null => {
  const result = resolveCatalogRowTarget(rowUri, context);
  return result.ok ? null : result.problem;
};

describe("resolveCatalogRowTarget", () => {
  it("accepts a file row as the app writes it, standing for the file's own container", () => {
    const result = resolveCatalogRowTarget(`${ROOT}my-solid-app/photo.png/index.ttl`, CONTEXT);
    expect(result).toEqual({
      ok: true,
      target: {
        kind: "file",
        rowUri: `${ROOT}my-solid-app/photo.png/index.ttl`,
        containerUri: `${ROOT}my-solid-app/photo.png/`,
        metadataUri: `${ROOT}my-solid-app/photo.png/index.ttl`,
      },
    });
  });

  it("accepts a file row in a folder below the storage root and in the root itself", () => {
    expect(problemOf(`${ROOT}holiday/beach.jpg/index.ttl`)).toBeNull();
    expect(problemOf(`${ROOT}notes.txt/index.ttl`)).toBeNull();
  });

  it("accepts a folder row as the container it names", () => {
    expect(resolveCatalogRowTarget(`${ROOT}holiday/`, CONTEXT)).toEqual({
      ok: true,
      target: { kind: "folder", rowUri: `${ROOT}holiday/`, containerUri: `${ROOT}holiday/` },
    });
  });

  it("accepts percent-encoded names", () => {
    expect(problemOf(`${ROOT}my%20files/r%C3%A9sum%C3%A9.pdf/index.ttl`)).toBeNull();
  });

  it("refuses everything while the storage root is not known", () => {
    expect(problemOf(`${ROOT}notes.txt/index.ttl`, { ...CONTEXT, storageRootUri: undefined })).toBe("storageUnknown");
  });

  it("refuses a row of another origin, outside the root, or that is no http(s) URL", () => {
    expect(problemOf("https://evil.example/alice/notes.txt/index.ttl")).toBe("outsideStorage");
    expect(problemOf("https://pod.example/bob/notes.txt/index.ttl")).toBe("outsideStorage");
    expect(problemOf("ftp://pod.example/alice/notes.txt/index.ttl")).toBe("outsideStorage");
    expect(problemOf("not a url")).toBe("outsideStorage");
    expect(problemOf("https://user:pw@pod.example/alice/notes.txt/index.ttl")).toBe("outsideStorage");
  });

  it("refuses a row that leaves the storage through dot segments", () => {
    expect(problemOf(`${ROOT}../bob/notes.txt/index.ttl`)).toBe("outsideStorage");
    expect(problemOf(`${ROOT}%2e%2e/bob/notes.txt/index.ttl`)).toBe("outsideStorage");
  });

  it("refuses the storage root, and a file row whose container would be the root", () => {
    expect(problemOf(ROOT)).toBe("storageRoot");
    expect(problemOf("https://POD.example:443/alice/")).toBe("storageRoot");
    expect(problemOf(`${ROOT}index.ttl`)).toBe("storageRoot");
  });

  it("refuses a row that points at a plain file in a folder, not at a file container", () => {
    expect(problemOf(`${ROOT}private/diary.txt`)).toBe("notInLayout");
  });

  it("refuses a row with a query, a fragment, a dot segment, or an empty segment", () => {
    expect(problemOf(`${ROOT}notes.txt/index.ttl?x=1`)).toBe("notInLayout");
    expect(problemOf(`${ROOT}notes.txt/index.ttl#it`)).toBe("notInLayout");
    expect(problemOf(`${ROOT}a/./notes.txt/index.ttl`)).toBe("notInLayout");
    expect(problemOf(`${ROOT}a/b/../notes.txt/index.ttl`)).toBe("notInLayout");
    expect(problemOf(`${ROOT}a//notes.txt/index.ttl`)).toBe("notInLayout");
    expect(problemOf(`${ROOT}notes.txt/index%2Ettl`)).toBe("notInLayout");
  });

  it("refuses the profile document, its container, and anything that holds it, however it is spelled", () => {
    expect(problemOf(`${ROOT}profile/card`)).toBe("profile");
    expect(problemOf(`${ROOT}profile/card#me`)).toBe("profile");
    expect(problemOf(`${ROOT}profile/`)).toBe("profile");
    expect(problemOf(`${ROOT}profile/index.ttl`)).toBe("profile");
    expect(problemOf(`${ROOT}x/../profile/card`)).toBe("profile");
    expect(problemOf(`${ROOT}%70rofile/card`)).toBe("profile");
  });

  it("accepts a file that the owner keeps in a folder inside the profile's container", () => {
    expect(problemOf(`${ROOT}profile/avatar.png/index.ttl`)).toBeNull();
  });

  it("refuses the catalog, the default catalog location, and what holds them", () => {
    expect(problemOf(`${ROOT}catalog.ttl`)).toBe("catalog");
    const elsewhere = { ...CONTEXT, catalogUri: `${ROOT}data/catalog.ttl` };
    expect(problemOf(`${ROOT}data/`, elsewhere)).toBe("catalog");
    expect(problemOf(`${ROOT}catalog.ttl`, elsewhere)).toBe("catalog");
  });

  it("refuses the Recycle Bin, the inbox, the settings, and everything in them", () => {
    expect(problemOf(`${ROOT}trash/`)).toBe("trash");
    expect(problemOf(`${ROOT}trash/1234/index.ttl`)).toBe("trash");
    expect(problemOf(`${ROOT}inbox/`)).toBe("inbox");
    expect(problemOf(`${ROOT}inbox/msg.ttl/index.ttl`)).toBe("inbox");
    expect(problemOf(`${ROOT}settings/prefs.ttl`)).toBe("settings");
    expect(problemOf(`${ROOT}settings/x/`)).toBe("settings");
  });

  it("refuses the app's own container but accepts the files uploaded into it", () => {
    expect(problemOf(`${ROOT}my-solid-app/`)).toBe("appData");
    expect(problemOf(`${ROOT}my-solid-app/index.ttl`)).toBe("appData");
    expect(problemOf(`${ROOT}my-solid-app/report.pdf/index.ttl`)).toBeNull();
  });

  it("refuses a row that names an access rule or a description document", () => {
    expect(problemOf(`${ROOT}notes.txt/.acl`)).toBe("accessRule");
    expect(problemOf(`${ROOT}folder/x.meta`)).toBe("accessRule");
    expect(problemOf(`${ROOT}folder/x%2Eacl`)).toBe("accessRule");
  });

  it("accepts a folder whose name ends in .acl or .meta, which the server keeps as an ordinary container", () => {
    expect(problemOf(`${ROOT}notes.txt.acl/index.ttl`)).toBeNull();
    expect(problemOf(`${ROOT}folder.meta/`)).toBeNull();
    expect(problemOf(`${ROOT}folder.meta/report.pdf/index.ttl`)).toBeNull();
  });

  it("recognises the Recycle Bin, the inbox, the settings, and the app's folder in any case", () => {
    expect(problemOf(`${ROOT}Trash/`)).toBe("trash");
    expect(problemOf(`${ROOT}TRASH/1234/index.ttl`)).toBe("trash");
    expect(problemOf(`${ROOT}Inbox/msg.ttl/index.ttl`)).toBe("inbox");
    expect(problemOf(`${ROOT}SETTINGS/x/`)).toBe("settings");
    expect(problemOf(`${ROOT}My-Solid-App/`)).toBe("appData");
    expect(problemOf(`${ROOT}trashcan/report.pdf/index.ttl`)).toBeNull();
  });

  it("works without a WebID or catalog, protecting what it can", () => {
    expect(problemOf(`${ROOT}profile/card`, { storageRootUri: ROOT })).toBe("notInLayout");
    expect(problemOf(`${ROOT}catalog.ttl`, { storageRootUri: ROOT })).toBe("catalog");
    expect(problemOf(`${ROOT}notes.txt/index.ttl`, { storageRootUri: "https://pod.example/alice" })).toBeNull();
  });
});

describe("isTargetContainer", () => {
  it("is true only for an accepted row whose target is the given container", () => {
    const accepted = resolveCatalogRowTarget(`${ROOT}notes.txt/index.ttl`, CONTEXT);
    expect(isTargetContainer(accepted, `${ROOT}notes.txt/`)).toBe(true);
    expect(isTargetContainer(accepted, "https://POD.example/alice/notes.txt/")).toBe(true);
    expect(isTargetContainer(accepted, `${ROOT}other/`)).toBe(false);
    expect(isTargetContainer(accepted, "not a url")).toBe(false);
    expect(isTargetContainer(resolveCatalogRowTarget(`${ROOT}private/diary.txt`, CONTEXT), `${ROOT}private/`)).toBe(false);
  });
});

describe("rowBinaryUri", () => {
  const file = resolveCatalogRowTarget(`${ROOT}notes.txt/index.ttl`, CONTEXT);
  const folder = resolveCatalogRowTarget(`${ROOT}holiday/`, CONTEXT);
  if (!file.ok || !folder.ok) throw new Error("fixtures must be accepted");

  it("returns the access URL when it lies directly in the file's own container", () => {
    expect(rowBinaryUri(file.target, `${ROOT}notes.txt/notes.txt`)).toBe(`${ROOT}notes.txt/notes.txt`);
  });

  it("returns nothing for a binary elsewhere, deeper, or one of the file's own documents", () => {
    expect(rowBinaryUri(file.target, `${ROOT}private/diary.txt`)).toBeUndefined();
    expect(rowBinaryUri(file.target, `${ROOT}notes.txt/sub/x.txt`)).toBeUndefined();
    expect(rowBinaryUri(file.target, `${ROOT}notes.txt/index.ttl`)).toBeUndefined();
    expect(rowBinaryUri(file.target, `${ROOT}notes.txt/notes.txt.acl`)).toBeUndefined();
    expect(rowBinaryUri(file.target, `${ROOT}notes.txt/sub/`)).toBeUndefined();
    expect(rowBinaryUri(file.target, `${ROOT}notes.txt/../profile/card`)).toBeUndefined();
    expect(rowBinaryUri(file.target, "https://evil.example/x")).toBeUndefined();
    expect(rowBinaryUri(file.target, "")).toBeUndefined();
    expect(rowBinaryUri(file.target, undefined)).toBeUndefined();
  });

  it("returns nothing for a folder", () => {
    expect(rowBinaryUri(folder.target, `${ROOT}holiday/beach.jpg`)).toBeUndefined();
  });
});

describe("checkItemRow", () => {
  const FILE = `${ROOT}docs/report.pdf/`;

  it("checks nothing for an item without a row", () => {
    expect(checkItemRow(`${ROOT}docs/notes.txt`, undefined, CONTEXT)).toEqual({ refusal: null, target: null, binaryUri: undefined });
  });

  it("accepts a file row that stands for the item, with its own binary", () => {
    const check = checkItemRow(FILE, { uri: `${FILE}index.ttl`, accessURL: `${FILE}report.pdf` }, CONTEXT);
    expect(check.refusal).toBeNull();
    expect(check.target).toEqual({ kind: "file", rowUri: `${FILE}index.ttl`, containerUri: FILE, metadataUri: `${FILE}index.ttl` });
    expect(check.binaryUri).toBe(`${FILE}report.pdf`);
  });

  it("accepts a file row whose access URL is no binary of its own, without a binary", () => {
    expect(checkItemRow(FILE, { uri: `${FILE}index.ttl`, accessURL: `${ROOT}profile/card` }, CONTEXT)).toMatchObject({ refusal: null, binaryUri: undefined });
  });

  it("refuses a row the rule refuses, and a row that stands for another item", () => {
    expect(checkItemRow(`${ROOT}profile/card`, { uri: `${ROOT}profile/card` }, CONTEXT).refusal).toBe("profile");
    expect(checkItemRow(`${ROOT}private/diary.txt`, { uri: `${ROOT}private/diary.txt` }, CONTEXT).refusal).toBe("notInLayout");
    expect(checkItemRow(`${ROOT}private/`, { uri: `${FILE}index.ttl` }, CONTEXT)).toEqual({ refusal: "notInLayout", target: null, binaryUri: undefined });
  });
});

describe("holdsOnlyTheFile", () => {
  const FILE = `${ROOT}notes.txt/`;
  const target = { kind: "file" as const, rowUri: `${FILE}index.ttl`, containerUri: FILE, metadataUri: `${FILE}index.ttl` };
  const binary = `${FILE}notes.txt`;

  it("holds for a container that lists the file's index.ttl and its binary, as Solid.drive and Solid.Sync write it", () => {
    expect(holdsOnlyTheFile(target, [`${FILE}index.ttl`, binary])).toBe(true);
    expect(holdsOnlyTheFile(target, [`${FILE}index.ttl`])).toBe(true);
    expect(holdsOnlyTheFile(target, [`${FILE}index.ttl`, `${FILE}scan.pdf`])).toBe(true);
    expect(holdsOnlyTheFile(target, ["https://POD.example/alice/notes.txt/index.ttl", binary])).toBe(true);
  });

  it("holds when the one other document is stored under another name than the row's download link", () => {
    // LDO stores `a#b.txt` at `<container>/a`, while the row says `a%23b.txt`.
    const shortened = { kind: "file" as const, rowUri: `${ROOT}ab/index.ttl`, containerUri: `${ROOT}ab/`, metadataUri: `${ROOT}ab/index.ttl` };
    expect(holdsOnlyTheFile(shortened, [`${ROOT}ab/index.ttl`, `${ROOT}ab/a`])).toBe(true);
    expect(holdsOnlyTheFile(shortened, [`${ROOT}ab/index.ttl`, `${ROOT}ab/a`, `${ROOT}ab/b`])).toBe(false);
  });

  it("does not count an access rule or description document that a server lists", () => {
    expect(holdsOnlyTheFile(target, [`${FILE}index.ttl`, binary, `${FILE}.acl`, `${FILE}notes.txt.meta`])).toBe(true);
  });

  it("does not hold for a folder that a row private/index.ttl names", () => {
    const folder = { kind: "file" as const, rowUri: `${ROOT}private/index.ttl`, containerUri: `${ROOT}private/`, metadataUri: `${ROOT}private/index.ttl` };
    const children = [`${ROOT}private/index.ttl`, `${ROOT}private/diary.txt`, `${ROOT}private/letters/`];
    expect(holdsOnlyTheFile(folder, children)).toBe(false);
  });

  it.each([
    ["no index.ttl", [binary]],
    ["a second file", [`${FILE}index.ttl`, binary, `${FILE}other.txt`]],
    ["a container", [`${FILE}index.ttl`, `${FILE}sub/`]],
    ["something outside the container", [`${FILE}index.ttl`, `${ROOT}elsewhere.txt`]],
    ["something that is no http(s) URL", [`${FILE}index.ttl`, "urn:x"]],
  ])("does not hold for a container that lists %s", (_label, children) => {
    expect(holdsOnlyTheFile(target, children)).toBe(false);
  });

  it("does not hold for a folder target", () => {
    expect(holdsOnlyTheFile({ kind: "folder", rowUri: FILE, containerUri: FILE }, [`${FILE}index.ttl`])).toBe(false);
  });
});

describe("isRemovableRow", () => {
  it("allows removing a row that points elsewhere", () => {
    expect(isRemovableRow(`${ROOT}private/diary.txt`, CONTEXT)).toBe(true);
    expect(isRemovableRow(`${ROOT}profile/card`, CONTEXT)).toBe(true);
    expect(isRemovableRow(`${ROOT}trash/1234/index.ttl`, CONTEXT)).toBe(true);
    expect(isRemovableRow(`${ROOT}inbox/`, CONTEXT)).toBe(true);
  });

  it("never removes the row of a file of the owner that is refused only for where it lies", () => {
    expect(isRemovableRow(`${ROOT}inbox/msg.ttl/index.ttl`, CONTEXT)).toBe(false);
    expect(isRemovableRow(`${ROOT}settings/x/`, CONTEXT)).toBe(false);
    expect(isRemovableRow(`${ROOT}Settings/prefs/index.ttl`, CONTEXT)).toBe(false);
    expect(isRemovableRow("http://pod.example/alice/notes.txt/index.ttl", CONTEXT)).toBe(false);
    expect(isRemovableRow(`${ROOT}notes.txt/index.ttl`, { ...CONTEXT, storageRootUri: "http://pod.example/alice/" })).toBe(false);
  });

  it("never removes a row that can share its URI with something else the catalog describes", () => {
    expect(isRemovableRow(`${ROOT}notes.txt/index.ttl#dist`, CONTEXT)).toBe(false);
    expect(isRemovableRow(`${ROOT}x?y`, CONTEXT)).toBe(false);
    expect(isRemovableRow(ROOT, CONTEXT)).toBe(false);
    expect(isRemovableRow(`${ROOT}catalog.ttl`, CONTEXT)).toBe(false);
    expect(isRemovableRow("not a url", CONTEXT)).toBe(false);
  });

  it("still decides without a storage root or catalog", () => {
    expect(isRemovableRow(`${ROOT}private/diary.txt`, {})).toBe(true);
  });
});

describe("rowTargetProblemOfReason", () => {
  it("maps every refusal reason back to its problem, and nothing else", () => {
    for (const [problem, reason] of Object.entries(ROW_TARGET_REASONS)) {
      expect(rowTargetProblemOfReason(reason)).toBe(problem);
    }
    expect(rowTargetProblemOfReason("Some other failure")).toBeNull();
  });
});
