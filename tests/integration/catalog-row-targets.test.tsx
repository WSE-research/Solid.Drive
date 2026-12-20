/**
 * Actions on catalog rows that another app wrote, end to end below the
 * UI: the real delete services, sharing hook, and access request hook
 * against an in-memory pod, called with the selection the OneDrive
 * layout's lists make and the payload its `buildSharedEntry` builds.
 *
 * A catalog row is data that other apps can write. These tests hold that
 * a row for a file outside Solid.Drive's layout, for the profile, or for
 * a whole folder (`private/index.ttl`), is not acted on: nothing it
 * points to is moved, deleted, or opened to anyone, and the owner is told
 * why. A file of the owner, and a folder picked from the listing without
 * a row, are still acted on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { FakePod } from "@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod";
import { isFolderEntry, parseCatalog } from "@/infrastructure/solid/catalog";
import { checkItemRow } from "@/infrastructure/solid/catalogRowTarget";
import { resolveTombstoneLogUri } from "@/infrastructure/solid/catalogTombstones";
import { buildSharedEntry } from "@/features/onedrive-layout/components/OneDriveLayout";
import { containerUriFromCatalogUri } from "@/features/onedrive-layout/formatting";
import type { SelectedResource } from "@/features/onedrive-layout/hooks/useSelectedResource";
import type { CatalogEntry } from "@/types";

let pod: FakePod;
const showError = vi.fn();
const showSuccess = vi.fn();
const confirm = vi.fn();

vi.mock("@ldo/solid-react", () => ({
  useSolidAuth: () => ({ fetch: pod.fetch }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => [
    (key: string, options?: unknown) =>
      typeof options === "object" && options !== null && "reason" in options ? `${key} [${String((options as { reason: unknown }).reason)}]` : key,
  ],
}));

vi.mock("@/shared/contexts/NotificationContext", () => ({
  useNotifications: () => ({ showError, showSuccess, confirm }),
}));

import { useOneDriveActions } from "@/features/onedrive-layout/hooks/useOneDriveActions";
import { useAclManager } from "@/features/sharing/hooks/useAclManager";
import { useAccessRequests } from "@/features/profile/hooks/useAccessRequests";

const ROOT = "https://pod.example/";
const OWNER = `${ROOT}profile/card#me`;
const PROFILE = `${ROOT}profile/card`;
const CATALOG = `${ROOT}catalog.ttl`;
const APP = `${ROOT}my-solid-app/`;
const INBOX = `${ROOT}inbox/`;
const STRANGER = "https://stranger.example/profile/card#me";
const CONTACT = "https://contact.example/profile/card#me";
const SD = "https://purl.org/solid-drive/catalog#";

const PROFILE_TTL = `<#me> <http://www.w3.org/ns/ldp#inbox> <${INBOX}> ; <http://xmlns.com/foaf/0.1/knows> <${CONTACT}> .`;

/** The profile's public rule as Community Solid Server writes it: one for the document itself. */
const CARD_ACL = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./card>; acl:mode acl:Read.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./card>; acl:mode acl:Read, acl:Write, acl:Control.
`;

/** The profile's public rule as Node Solid Server writes it: one for the whole profile container. */
const PROFILE_CONTAINER_ACL = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.
`;

const ROW_CONTEXT = { storageRootUri: ROOT, webId: OWNER, catalogUri: CATALOG };

/** One file row, as another app or Solid.Drive writes it. */
function fileRow(rowUri: string, accessUrl: string, title = "Written by another app", tag = "row-tag"): string {
  return `<${rowUri}> a dcat:Dataset ; dcterms:conformsTo <http://schema.org/DigitalDocument> ;
  dcterms:title "${title}" ; dcterms:publisher <${OWNER}> ; sd:tag "${tag}" ;
  dcat:distribution <${rowUri}#dist> .
<${rowUri}#dist> a dcat:Distribution ; dcat:accessURL <${accessUrl}> ; dcat:mediaType "text/plain" ; dcat:byteSize 5 .
`;
}

/** A catalog with the storage root's row and the given file rows (`[rowUri, accessUrl]`). */
function catalogWithRows(...rows: Array<[string, string]>): string {
  return `@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <${SD}> .
<${CATALOG}> a dcat:Catalog ; dcat:dataset <${ROOT}>${rows.map(([rowUri]) => `, <${rowUri}>`).join("")} .
<${ROOT}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${OWNER}> .
${rows.map(([rowUri, accessUrl], index) => fileRow(rowUri, accessUrl, index === 0 ? "Written by another app" : `Row ${index}`, `row-tag-${index}`)).join("")}`;
}

/** A catalog with the storage root's row and one file row that another app wrote. */
const catalogWithForeignRow = (rowUri: string, accessUrl: string): string => catalogWithRows([rowUri, accessUrl]);

const rowsOf = (): CatalogEntry[] => parseCatalog(pod.body(CATALOG) ?? "", CATALOG).filter((row) => row.uri !== ROOT);

/** The map the OneDrive layout keys the catalog rows by: a file's container, or the row itself. */
const catalogByContainer = (): Map<string, CatalogEntry> =>
  new Map(rowsOf().map((row) => [containerUriFromCatalogUri(row.uri), row]));

type Selection = NonNullable<SelectedResource>;

/**
 * What My Files selects when the owner clicks a container that it shows
 * as a file: one with an accepted file row, or one whose listing has an
 * `index.ttl` (`CatalogFileRow` in `MyFilesTable`).
 */
const fromFolderList = (containerUri: string, name: string): Selection => ({ kind: "file", uri: containerUri, name });

/** What the search results select for a row (`MyFilesSearchTable`). */
const fromSearch = (row: CatalogEntry): Selection => ({
  kind: isFolderEntry(row) || row.uri.endsWith("/") ? "folder" : "file",
  uri: containerUriFromCatalogUri(row.uri),
  name: row.title,
});

/**
 * What the OneDrive layout hands the actions and the share dialog for a
 * selection: the row it found for it, and the payload of the layout's own
 * `buildSharedEntry`.
 */
function layoutFor(selection: Selection) {
  const byContainer = catalogByContainer();
  const row = byContainer.get(selection.uri);
  const entry = buildSharedEntry(selection, row, checkItemRow(selection.uri, row, ROW_CONTEXT));
  return { byContainer, row, entry };
}

const isPublic = (url: string) => pod.accessModes(STRANGER, url).includes("Read");

/** Renders the OneDrive layout's actions for a selection. */
function renderActions(selection: Selection) {
  const { byContainer, entry } = layoutFor(selection);
  return renderHook(() =>
    useOneDriveActions({
      selected: selection,
      catalogByContainer: byContainer,
      catalogUri: CATALOG,
      solidFetch: pod.fetch as typeof fetch,
      onAfterDelete: vi.fn(),
      storageRootUri: ROOT,
      entry,
      ownerWebId: OWNER,
    }),
  );
}

/** Renders the share dialog's access manager for a selection, as `ShareDialog` gets it. */
function renderShare(selection: Selection) {
  const { row, entry } = layoutFor(selection);
  return renderHook(() => useAclManager(selection.uri, CATALOG, APP, OWNER, entry, ROOT, row));
}

/** Approves the one file request for `accessTo` in the owner's inbox, as the requests list does. */
async function approveFileRequest(requester: string, accessTo: string) {
  pod.write(`${INBOX}request-1`, `@prefix acl: <http://www.w3.org/ns/auth/acl#> . @prefix sa: <http://www.w3.org/ns/solid/access#> .
<> a sa:FileAccessRequest ; acl:agent <${requester}> ; acl:accessTo <${accessTo}> .`, "text/turtle");
  const { result } = renderHook(() => useAccessRequests(OWNER, ROOT, CATALOG));
  await waitFor(() => expect(result.current.requests).toHaveLength(1));
  await waitFor(() => expect(pod.requests.some((request) => request.method === "GET" && request.url === CATALOG)).toBe(true));
  await waitFor(() => expect(result.current.requests[0].invalidReason).toBeUndefined());
  await act(async () => { await result.current.approve(result.current.requests[0]); });
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  confirm.mockResolvedValue(true);
});

describe("Deleting a row moves only what the row stands for", () => {
  const PRIVATE = `${ROOT}private/`;
  const DIARY = `${PRIVATE}diary.txt`;
  const OTHERS = [`${PRIVATE}taxes.pdf`, `${PRIVATE}letters/2026.txt`];

  beforeEach(() => {
    pod = new FakePod(ROOT);
    pod.write(PROFILE, PROFILE_TTL, "text/turtle");
    pod.write(DIARY, "dear diary");
    pod.write(OTHERS[0], "taxes");
    pod.write(OTHERS[1], "letter");
    pod.write(CATALOG, catalogWithForeignRow(DIARY, DIARY), "text/turtle");
  });

  const expectNothingMoved = () => {
    for (const url of [DIARY, ...OTHERS]) expect(pod.has(url), url).toBe(true);
    expect(pod.descendants(`${ROOT}trash/`)).toEqual([]);
  };

  it("keeps the file and the folder's other files when the row is moved from the search results, and removes only the row", async () => {
    const row = rowsOf().find((candidate) => candidate.uri === DIARY)!;
    const { result } = renderActions(fromSearch(row));

    await act(async () => { await result.current.handleDelete(); });

    expectNothingMoved();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("catalogRowTarget.removeRowConfirm [catalogRowTarget.notInLayout]"));
    expect(rowsOf().map((candidate) => candidate.uri)).not.toContain(DIARY);
    expect(showError).not.toHaveBeenCalled();
    // Only the row went: no tombstone for its tag, and nothing written but the catalog.
    expect(pod.body(CATALOG)).not.toContain("row-tag-0");
    expect(pod.has(resolveTombstoneLogUri(CATALOG))).toBe(false);
    expect(pod.writes().every((write) => write.endsWith(` ${CATALOG}`))).toBe(true);
  });
});

describe("A row <folder>/index.ttl does not make a whole folder one file", () => {
  const PRIVATE = `${ROOT}private/`;
  const FOLDER_ROW = `${PRIVATE}index.ttl`;
  const CONTENT = [`${PRIVATE}diary.txt`, `${PRIVATE}taxes.pdf`, `${PRIVATE}letters/2026.txt`];
  const REPORT = `${ROOT}report/`;

  /** The folder `private/`, with or without an `index.ttl` of another app, and a file of the owner next to it. */
  const setUp = (withIndex: boolean) => {
    pod = new FakePod(ROOT);
    pod.write(PROFILE, PROFILE_TTL, "text/turtle");
    if (withIndex) pod.write(FOLDER_ROW, "<> a <http://example.org/FolderDescription> .", "text/turtle");
    pod.write(CONTENT[0], "dear diary");
    pod.write(CONTENT[1], "taxes");
    pod.write(CONTENT[2], "letter");
    pod.write(`${REPORT}index.ttl`, "<> a <http://schema.org/DigitalDocument> .", "text/turtle");
    pod.write(`${REPORT}report.pdf`, "report");
    pod.write(CATALOG, catalogWithRows([FOLDER_ROW, CONTENT[0]], [`${REPORT}index.ttl`, `${REPORT}report.pdf`]), "text/turtle");
    pod.mkdir(APP);
    pod.mkdir(INBOX);
  };

  const expectFolderUntouched = ({ rowKept = true } = {}) => {
    for (const url of CONTENT) expect(pod.has(url), url).toBe(true);
    expect(pod.descendants(`${ROOT}trash/`).filter((url) => !url.endsWith("/"))).toEqual(expect.not.arrayContaining([expect.stringContaining("diary")]));
    expect(rowsOf().map((row) => row.uri).includes(FOLDER_ROW)).toBe(rowKept);
  };
  const expectFolderClosed = () => {
    for (const url of CONTENT) expect(pod.accessModes(CONTACT, url), url).toEqual([]);
    expect(pod.writes().filter((write) => write.includes(` ${PRIVATE}`))).toEqual([]);
  };

  describe.each([
    ["holds an index.ttl of another app", true],
    ["holds no index.ttl", false],
  ])("when the folder %s", (_label, withIndex) => {
    beforeEach(() => setUp(withIndex));

    it("moves nothing to the Recycle Bin and offers to remove only the row, which leaves the folder as it is", async () => {
      const { result } = renderActions(fromFolderList(PRIVATE, "Written by another app"));

      await act(async () => { await result.current.handleDelete(); });

      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("catalogRowTarget.removeRowConfirm [catalogRowTarget.notOneFile]"));
      expectFolderUntouched({ rowKept: false });
      expect(pod.descendants(`${ROOT}trash/`)).toEqual([]);
      expect(showError).not.toHaveBeenCalled();
    });

    it("keeps the row when the owner declines to remove it", async () => {
      confirm.mockResolvedValueOnce(false);
      const { result } = renderActions(fromFolderList(PRIVATE, "Written by another app"));

      await act(async () => { await result.current.handleDelete(); });

      expectFolderUntouched();
      expect(pod.descendants(`${ROOT}trash/`)).toEqual([]);
    });

    it("shares nothing in the folder, and says why", async () => {
      const { result } = renderShare(fromFolderList(PRIVATE, "Written by another app"));

      await act(async () => { await result.current.loadAcl(); });
      await act(async () => { await result.current.grant(CONTACT); });

      expect(result.current.shareRefusal).toBe("notOneFile");
      expectFolderClosed();
    });

    it("grants nothing in the folder when the owner approves a file request for it, and says why", async () => {
      const result = await approveFileRequest(CONTACT, PRIVATE);

      expectFolderClosed();
      expect(result.current.error).toContain("This entry stands for a folder that holds more than one file");
      // The request stays, so that the owner can deny it.
      expect(pod.has(`${INBOX}request-1`)).toBe(true);
    });

    it("still moves, shares, and grants the owner's own file next to it", async () => {
      const { result: actions } = renderActions(fromFolderList(REPORT, "Row 1"));
      const { result: share } = renderShare(fromFolderList(REPORT, "Row 1"));

      await act(async () => { await share.current.loadAcl(); });
      await act(async () => { await share.current.grant(CONTACT); });
      expect(share.current.refusal).toBeNull();
      expect(pod.accessModes(CONTACT, `${REPORT}report.pdf`)).toContain("Read");

      await act(async () => { await actions.current.handleDelete(); });
      expect(pod.has(`${REPORT}report.pdf`)).toBe(false);
      expect(pod.descendants(`${ROOT}trash/`).some((url) => url.endsWith("payload"))).toBe(true);
      expectFolderUntouched();
    });
  });

  it("still lists and takes back a contact's access to a shared file after another app adds a file to its container", async () => {
    setUp(true);
    const { result: before } = renderShare(fromFolderList(REPORT, "Row 1"));
    await act(async () => { await before.current.loadAcl(); });
    await act(async () => { await before.current.grant(CONTACT); });
    pod.write(`${REPORT}notes.txt`, "written by another app");
    expect(pod.accessModes(CONTACT, `${REPORT}notes.txt`)).toContain("Read");

    // The owner opens the share dialog again.
    const { result: after } = renderShare(fromFolderList(REPORT, "Row 1"));
    await act(async () => { await after.current.loadAcl(); });
    expect(after.current.shareRefusal).toBe("notOneFile");
    expect(after.current.grantees).toEqual([CONTACT]);
    await act(async () => { await after.current.grant(STRANGER); });
    await act(async () => { await after.current.revoke(CONTACT); });

    for (const url of [`${REPORT}report.pdf`, `${REPORT}notes.txt`]) {
      expect(pod.accessModes(CONTACT, url), url).toEqual([]);
      expect(pod.accessModes(STRANGER, url), url).toEqual([]);
    }
    expect(pod.accessModes(OWNER, `${REPORT}notes.txt`)).toEqual(expect.arrayContaining(["Read", "Write", "Control"]));
  });

  it("grants the owner's own file when a file request names it", async () => {
    setUp(true);

    await approveFileRequest(CONTACT, REPORT);

    expect(pod.accessModes(CONTACT, `${REPORT}report.pdf`)).toContain("Read");
    expectFolderClosed();
  });
});

describe("A folder of another app that the listing shows as a file, picked without a row", () => {
  const CONTACTS = `${APP}contacts/`;
  const BOOK = [`${CONTACTS}index.ttl`, `${CONTACTS}people.ttl`, `${CONTACTS}groups.ttl`, `${CONTACTS}Person/a1/index.ttl`];

  beforeEach(() => {
    pod = new FakePod(ROOT);
    pod.write(PROFILE, PROFILE_TTL, "text/turtle");
    for (const url of BOOK) pod.write(url, `<> a <http://www.w3.org/2006/vcard/ns#AddressBook> .`, "text/turtle");
    pod.write(CATALOG, catalogWithRows(), "text/turtle");
  });

  it("moves to the Recycle Bin whole, with everything in it", async () => {
    // No row names it; the listing shows it as a file because it holds an index.ttl.
    const { result } = renderActions(fromFolderList(CONTACTS, "contacts"));

    await act(async () => { await result.current.handleDelete(); });

    expect(showError).not.toHaveBeenCalled();
    expect(showSuccess).toHaveBeenCalled();
    for (const url of BOOK) expect(pod.has(url), url).toBe(false);
    const trashed = pod.descendants(`${ROOT}trash/`);
    for (const name of ["people.ttl", "groups.ttl", "Person/a1/index.ttl"]) {
      expect(trashed.some((url) => url.endsWith(name)), name).toBe(true);
    }
  });
});

describe("A row that points at the profile does not change the profile's access", () => {
  describe("on a server that keeps the profile's public rule on the document (Community Solid Server)", () => {
    beforeEach(() => {
      pod = new FakePod(ROOT);
      pod.write(PROFILE, PROFILE_TTL, "text/turtle");
      pod.write(`${PROFILE}.acl`, CARD_ACL, "text/turtle");
      pod.write(CATALOG, catalogWithForeignRow(PROFILE, PROFILE), "text/turtle");
      pod.mkdir(APP);
    });

    it.each([
      // Search results select the row itself; the folder list shows the profile's container as the folder it is.
      ["from the search results", () => fromSearch(rowsOf()[0])],
      ["from the folder list", (): Selection => ({ kind: "folder", uri: `${ROOT}profile/`, name: "profile" })],
    ])("stays public when the owner shares the row %s, and the owner is told why", async (_label, select) => {
      expect(isPublic(PROFILE)).toBe(true);
      const { result } = renderShare(select());

      await act(async () => { await result.current.loadAcl(); });
      await act(async () => { await result.current.grant(CONTACT); });

      expect(isPublic(PROFILE)).toBe(true);
      expect(pod.writes().filter((write) => write.endsWith(".acl"))).toEqual([]);
      expect(result.current.refusal).not.toBeNull();
      expect(result.current.grantees).toEqual([]);
    });
  });

  describe("on a server that keeps the profile's public rule on its container (Node Solid Server)", () => {
    const MESSAGE = `${INBOX}request-1`;
    const REQUESTER = "https://requester.example/profile/card#me";
    const PREFIXES = "@prefix acl: <http://www.w3.org/ns/auth/acl#> . @prefix sa: <http://www.w3.org/ns/solid/access#> .";

    beforeEach(() => {
      pod = new FakePod(ROOT);
      pod.write(PROFILE, PROFILE_TTL, "text/turtle");
      pod.write(`${ROOT}profile/.acl`, PROFILE_CONTAINER_ACL, "text/turtle");
      pod.write(CATALOG, catalogWithForeignRow(PROFILE, PROFILE), "text/turtle");
      pod.mkdir(APP);
      pod.mkdir(INBOX);
    });

    it.each([
      ["a request for the row's file", `<> a sa:FileAccessRequest ; acl:agent <${REQUESTER}> ; acl:accessTo <${ROOT}profile/> .`, "target"],
      ["a request for the row's file type", `<> a sa:TypeAccessRequest ; acl:agent <${REQUESTER}> ; sa:forClass <http://schema.org/DigitalDocument> .`, undefined],
    ])("stays public when the owner approves %s", async (_label, body, invalidReason) => {
      pod.write(MESSAGE, `${PREFIXES} ${body}`, "text/turtle");
      expect(isPublic(PROFILE)).toBe(true);
      const { result } = renderHook(() => useAccessRequests(OWNER, ROOT, CATALOG));
      await waitFor(() => expect(result.current.requests).toHaveLength(1));
      await waitFor(() => expect(pod.requests.some((request) => request.method === "GET" && request.url === CATALOG)).toBe(true));
      await waitFor(() => expect(result.current.requests[0].invalidReason).toBe(invalidReason));

      await act(async () => { await result.current.approve(result.current.requests[0]); });

      expect(isPublic(PROFILE)).toBe(true);
      expect(pod.writes().filter((write) => write.includes(` ${ROOT}profile/`))).toEqual([]);
    });

    it("stays public when the owner shares the row's container from the folder list", async () => {
      const { result } = renderShare({ kind: "folder", uri: `${ROOT}profile/`, name: "profile" });

      await act(async () => { await result.current.loadAcl(); });
      await act(async () => { await result.current.grant(CONTACT); });

      expect(isPublic(PROFILE)).toBe(true);
      expect(result.current.refusal).toBe("profile");
    });
  });
});

describe("Sharing a file keeps the access rules the owner did not mean to change", () => {
  const FILE = `${ROOT}photos/holiday.png/`;
  const EDITOR = "https://editor.example/profile/card#me";
  // A file another app made public and gave a co-editor, then the owner shares it from Solid.Drive.
  const FILE_ACL = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#public> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.
<#editor> a acl:Authorization; acl:agent <${EDITOR}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.
`;

  beforeEach(() => {
    pod = new FakePod(ROOT);
    pod.write(PROFILE, PROFILE_TTL, "text/turtle");
    pod.write(`${FILE}holiday.png`, "png", "image/png");
    pod.write(`${FILE}index.ttl`, "<> a <http://schema.org/ImageObject> .", "text/turtle");
    pod.write(`${FILE}.acl`, FILE_ACL, "text/turtle");
    pod.write(CATALOG, catalogWithForeignRow(`${FILE}index.ttl`, `${FILE}holiday.png`), "text/turtle");
    pod.mkdir(APP);
  });

  it("keeps public read and the co-editor's write access when the owner shares the file with a contact and takes it back", async () => {
    const { result } = renderShare(fromFolderList(FILE, "holiday.png"));

    await act(async () => { await result.current.loadAcl(); });
    expect(result.current.refusal).toBeNull();
    await act(async () => { await result.current.grant(CONTACT); });
    expect(pod.accessModes(CONTACT, `${FILE}holiday.png`)).toContain("Read");
    await act(async () => { await result.current.revoke(CONTACT); });

    expect(pod.body(`${FILE}.acl`)).not.toContain(CONTACT);
    expect(isPublic(`${FILE}holiday.png`)).toBe(true);
    expect(pod.accessModes(EDITOR, `${FILE}holiday.png`)).toEqual(expect.arrayContaining(["Read", "Write"]));
    expect(pod.accessModes(OWNER, FILE)).toEqual(expect.arrayContaining(["Read", "Write", "Control"]));
  });
});
