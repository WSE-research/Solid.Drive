/**
 * Actions on catalog rows that another app wrote, end to end below the
 * UI: the real delete services, sharing hook, and access request hook
 * against an in-memory pod, called with what the OneDrive layout hands
 * them for such a row.
 *
 * A catalog row is data that other apps can write. These tests hold that
 * a row for a file outside Solid.Drive's layout, or for the profile, is
 * not acted on: nothing it points to is moved, deleted, or opened to
 * anyone, and the owner is told why.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { FakePod } from "@/features/file-explorer/services/softDeleteFolder/softDeleteFolder-test/fakePod";
import { parseCatalog } from "@/infrastructure/solid/catalog";
import type { CatalogEntry, SharedEntry } from "@/types";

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

/** A catalog with the storage root's row and one file row that another app wrote. */
function catalogWithForeignRow(rowUri: string, accessUrl: string): string {
  return `@prefix dcat: <http://www.w3.org/ns/dcat#> .
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix sd: <${SD}> .
<${CATALOG}> a dcat:Catalog ; dcat:dataset <${ROOT}>, <${rowUri}> .
<${ROOT}> a dcat:Dataset, sd:Folder ; dcterms:conformsTo sd:Folder ; dcterms:publisher <${OWNER}> .
<${rowUri}> a dcat:Dataset ; dcterms:conformsTo <http://schema.org/DigitalDocument> ;
  dcterms:title "Written by another app" ; dcterms:publisher <${OWNER}> ;
  dcat:distribution <${rowUri}#dist> .
<${rowUri}#dist> a dcat:Distribution ; dcat:accessURL <${accessUrl}> ; dcat:mediaType "text/plain" ; dcat:byteSize 5 .
`;
}

const rowsOf = (): CatalogEntry[] => parseCatalog(pod.body(CATALOG) ?? "", CATALOG).filter((row) => row.uri !== ROOT);

/** The map the OneDrive layout keys the catalog rows by: a file's container, or the row itself. */
const catalogByContainer = (): Map<string, CatalogEntry> =>
  new Map(rowsOf().map((row) => [row.uri.endsWith("index.ttl") ? row.uri.slice(0, -"index.ttl".length) : row.uri, row]));

/** The payload the OneDrive layout builds for a selection and the row it found for it, if any. */
function layoutEntryFor(selectionUri: string, name: string, row: CatalogEntry | undefined): SharedEntry {
  return {
    metadataUri: `${selectionUri}index.ttl`,
    binaryUri: row?.accessURL ?? selectionUri,
    classUri: row?.conformsTo ?? "",
    mediaType: row?.mediaType ?? "",
    byteSize: row?.byteSize ?? 0,
    title: row?.title ?? name,
    description: row?.description ?? "",
    modified: row?.modified ?? "",
    parentUri: row?.parentUri ?? "",
  };
}

const isPublic = (url: string) => pod.accessModes(STRANGER, url).includes("Read");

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

  const renderDelete = (selected: { kind: "file"; uri: string; name: string }) => {
    const byContainer = catalogByContainer();
    return renderHook(() =>
      useOneDriveActions({
        selected,
        catalogByContainer: byContainer,
        catalogUri: CATALOG,
        solidFetch: pod.fetch as typeof fetch,
        onAfterDelete: vi.fn(),
        storageRootUri: ROOT,
        entry: layoutEntryFor(selected.uri, selected.name, byContainer.get(selected.uri)),
        ownerWebId: OWNER,
      }),
    );
  };

  const expectNothingMoved = () => {
    for (const url of [DIARY, ...OTHERS]) expect(pod.has(url), url).toBe(true);
    expect(pod.descendants(`${ROOT}trash/`)).toEqual([]);
  };

  it("keeps the folder's files when the row is moved from the folder list, where the row makes the folder look like a file", async () => {
    // Browsing the storage root: the row's container is listed as a file.
    const { result } = renderDelete({ kind: "file", uri: PRIVATE, name: "private" });

    await act(async () => { await result.current.handleDelete(); });

    expectNothingMoved();
    expect(showError).toHaveBeenCalledWith(expect.stringContaining("catalogRowTarget.notInLayout"));
  });

  it("keeps the file and the folder's other files when the row is moved from the search results, and removes only the row", async () => {
    const { result } = renderDelete({ kind: "file", uri: DIARY, name: "Written by another app" });

    await act(async () => { await result.current.handleDelete(); });

    expectNothingMoved();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("catalogRowTarget.removeRowConfirm [catalogRowTarget.notInLayout]"));
    expect(rowsOf().map((row) => row.uri)).not.toContain(DIARY);
    expect(showError).not.toHaveBeenCalled();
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
      // Search results select the row itself; the folder list selects its container.
      ["from the search results", PROFILE],
      ["from the folder list", `${ROOT}profile/`],
    ])("stays public when the owner shares the row %s, and the owner is told why", async (_label, selectionUri) => {
      expect(isPublic(PROFILE)).toBe(true);
      const row = catalogByContainer().get(selectionUri);
      const { result } = renderHook(() =>
        useAclManager(selectionUri, CATALOG, APP, OWNER, layoutEntryFor(selectionUri, "card", row), ROOT),
      );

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
      const selectionUri = `${ROOT}profile/`;
      const { result } = renderHook(() =>
        useAclManager(selectionUri, CATALOG, APP, OWNER, layoutEntryFor(selectionUri, "profile", undefined), ROOT),
      );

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
    const row = catalogByContainer().get(FILE);
    const { result } = renderHook(() => useAclManager(FILE, CATALOG, APP, OWNER, layoutEntryFor(FILE, "holiday.png", row), ROOT));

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
