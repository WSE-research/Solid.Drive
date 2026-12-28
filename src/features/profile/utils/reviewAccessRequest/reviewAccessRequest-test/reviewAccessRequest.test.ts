import { describe, it, expect } from "vitest";
import type { AccessRequest } from "@/infrastructure/inbox/inboxAccess";
import type { CatalogEntry } from "@/types";
import { isCatalogInStorage, reviewAccessRequest } from "../reviewAccessRequest-file/reviewAccessRequest";

const ROOT = "https://owner.example/";
const OWNER = `${ROOT}profile/card#me`;
const OWNER_CONTEXT = { webId: OWNER, catalogUri: `${ROOT}catalog.ttl` };
const REQUESTER = "https://requester.example/profile/card#me";
const FOLDER_CLASS = "https://purl.org/solid-drive/catalog#Folder";
const LEGACY_FOLDER_CLASS = "http://www.w3.org/ns/ldp#Container";
const IMAGE_CLASS = "http://schema.org/ImageObject";
const DOCUMENT_CLASS = "http://schema.org/DigitalDocument";

const row = (uri: string, conformsTo: string, parentUri?: string): CatalogEntry => ({
  uri,
  conformsTo,
  title: uri,
  description: "",
  modified: "",
  publisher: OWNER,
  mediaType: "",
  byteSize: 0,
  accessURL: "",
  parentUri,
});

// A catalog as the app writes it: the storage root and folders as folder
// rows, each file as the index.ttl of a container of its own.
const rootRow = row(ROOT, FOLDER_CLASS);
const photosFolder = row(`${ROOT}photos/`, FOLDER_CLASS, ROOT);
const holiday = row(`${ROOT}photos/holiday.png/index.ttl`, IMAGE_CLASS, `${ROOT}photos/`);
const birthday = row(`${ROOT}photos/birthday.png/index.ttl`, IMAGE_CLASS, `${ROOT}photos/`);
const report = row(`${ROOT}my-solid-app/report.pdf/index.ttl`, DOCUMENT_CLASS, `${ROOT}my-solid-app/`);
const catalog = [rootRow, photosFolder, holiday, birthday, report];

const fileRequest = (accessTo: string): AccessRequest => ({
  messageUri: `${ROOT}inbox/msg`,
  requesterWebId: REQUESTER,
  accessTo,
  requestType: "file",
  timestamp: "",
});

const typeRequest = (forClass?: string): AccessRequest => ({
  messageUri: `${ROOT}inbox/msg`,
  requesterWebId: REQUESTER,
  accessTo: "",
  requestType: "type",
  forClass,
  timestamp: "",
});

describe("reviewAccessRequest", () => {
  describe("file request", () => {
    it("opens the file row whose own container the request names", () => {
      expect(reviewAccessRequest(fileRequest(`${ROOT}photos/holiday.png/`), catalog, ROOT, OWNER_CONTEXT)).toEqual({
        approvable: true,
        entries: [holiday],
      });
    });

    it.each([
      ["the storage root", ROOT],
      ["a folder row", `${ROOT}photos/`],
      ["a folder that only holds files and has no row of its own", `${ROOT}my-solid-app/`],
      ["a container the catalog does not know", `${ROOT}photos/unknown/`],
      ["a container on another server", "https://elsewhere.example/photos/holiday.png/"],
      ["the document of a file instead of its container", `${ROOT}photos/holiday.png/index.ttl`],
      ["an address with a fragment", `${ROOT}#${ROOT}photos/holiday.png/`],
      ["an address with a query", `${ROOT}photos/holiday.png/?x=/`],
      ["an address that is not http(s)", "urn:example:photos/holiday.png/"],
      ["an empty address", ""],
      ["an IRI that is no URL: a port out of range", "https://x:99999/"],
      ["an IRI that is no URL: a port that is not a number", "https://a:b/"],
      ["an IRI that is no URL: no host", "https://:80/"],
      ["an IRI that is no URL: a host that is not valid percent-encoding", "https://%zz/"],
    ])("refuses %s", (_label, accessTo) => {
      expect(reviewAccessRequest(fileRequest(accessTo), catalog, ROOT, OWNER_CONTEXT)).toEqual({
        approvable: false,
        reason: "target",
      });
    });

    it("refuses a file's container when a row of another layout names something in it", () => {
      // A row that points straight at a resource is no file of the app: it
      // opens nothing, and says that the container holds more than the file.
      const rowForBinary = row(`${ROOT}photos/holiday.png/holiday.png`, IMAGE_CLASS);

      expect(
        reviewAccessRequest(fileRequest(`${ROOT}photos/holiday.png/`), [...catalog, rowForBinary], ROOT, OWNER_CONTEXT),
      ).toEqual({ approvable: false, reason: "target" });
    });

    it.each([
      ["the profile document", `${ROOT}profile/card`, `${ROOT}profile/`],
      ["the profile's container as a file", `${ROOT}profile/index.ttl`, `${ROOT}profile/`],
      ["a file in the Recycle Bin", `${ROOT}trash/abc/index.ttl`, `${ROOT}trash/abc/`],
      ["a message in the inbox", `${ROOT}inbox/msg/index.ttl`, `${ROOT}inbox/msg/`],
      ["a plain file in a folder", `${ROOT}private/diary.txt`, `${ROOT}private/`],
    ])("does not open a row for %s, which is no file of the owner", (_label, rowUri, container) => {
      const foreign = row(rowUri, DOCUMENT_CLASS);

      expect(reviewAccessRequest(fileRequest(container), [rootRow, foreign], ROOT, OWNER_CONTEXT)).toEqual({
        approvable: false,
        reason: "target",
      });
      expect(reviewAccessRequest(typeRequest(DOCUMENT_CLASS), [rootRow, foreign], ROOT, OWNER_CONTEXT)).toEqual({
        approvable: true,
        entries: [],
      });
    });

    it("refuses every target when the storage root is not a container address", () => {
      expect(
        reviewAccessRequest(fileRequest(`${ROOT}photos/holiday.png/`), catalog, "https://owner.example/pod", OWNER_CONTEXT).approvable,
      ).toBe(false);
    });

    it("refuses a container that leaves the storage through dot segments, even when a row names it", () => {
      const escaped = `${ROOT}alice/../bob/secret/`;
      const entries = [row(`${escaped}index.ttl`, DOCUMENT_CLASS)];

      expect(reviewAccessRequest(fileRequest(escaped), entries, `${ROOT}alice/`, OWNER_CONTEXT).approvable).toBe(false);
    });

    it("refuses every target when the storage root is not a URL", () => {
      const brokenRoot = "https://owner.example:99999/";
      const entries = [row(`${brokenRoot}photos/holiday.png/index.ttl`, IMAGE_CLASS)];

      expect(reviewAccessRequest(fileRequest(`${brokenRoot}photos/holiday.png/`), entries, brokenRoot, OWNER_CONTEXT)).toEqual({
        approvable: false,
        reason: "target",
      });
    });

    it("refuses every target while the storage root is unknown", () => {
      expect(reviewAccessRequest(fileRequest(`${ROOT}photos/holiday.png/`), catalog, "", OWNER_CONTEXT).approvable).toBe(false);
    });

    it("refuses the container of a file that lies directly in a folder with other content", () => {
      const plainFile = row(`${ROOT}docs/notes.txt`, DOCUMENT_CLASS, `${ROOT}docs/`);

      expect(reviewAccessRequest(fileRequest(`${ROOT}docs/`), [rootRow, plainFile], ROOT, OWNER_CONTEXT).approvable).toBe(false);
    });

    it("refuses a container in which another row lives", () => {
      const nested = row(`${ROOT}photos/holiday.png/extra/index.ttl`, IMAGE_CLASS);

      expect(
        reviewAccessRequest(fileRequest(`${ROOT}photos/holiday.png/`), [...catalog, nested], ROOT, OWNER_CONTEXT).approvable,
      ).toBe(false);
    });

    it("refuses a folder marked with the earlier folder class", () => {
      const legacyFolder = row(`${ROOT}old/`, LEGACY_FOLDER_CLASS, ROOT);

      expect(reviewAccessRequest(fileRequest(`${ROOT}old/`), [rootRow, legacyFolder], ROOT, OWNER_CONTEXT).approvable).toBe(false);
    });

    it("refuses a container row that is not marked as a folder", () => {
      const unmarked = row(`${ROOT}loose/`, DOCUMENT_CLASS, ROOT);

      expect(reviewAccessRequest(fileRequest(`${ROOT}loose/`), [rootRow, unmarked], ROOT, OWNER_CONTEXT).approvable).toBe(false);
    });
  });

  describe("type request", () => {
    it("opens the file rows of a registered file class", () => {
      expect(reviewAccessRequest(typeRequest(IMAGE_CLASS), catalog, ROOT, OWNER_CONTEXT)).toEqual({
        approvable: true,
        entries: [holiday, birthday],
      });
    });

    it("is approvable with nothing to open when no file has the class", () => {
      expect(reviewAccessRequest(typeRequest("http://schema.org/VideoObject"), catalog, ROOT, OWNER_CONTEXT)).toEqual({
        approvable: true,
        entries: [],
      });
    });

    it.each([
      ["the folder class", FOLDER_CLASS],
      ["the earlier folder class", LEGACY_FOLDER_CLASS],
      ["a class outside the type registry", "https://elsewhere.example/vocab#Anything"],
      ["the local name of a registered class", "ImageObject"],
      ["no class", undefined],
    ])("refuses %s", (_label, forClass) => {
      expect(reviewAccessRequest(typeRequest(forClass), catalog, ROOT, OWNER_CONTEXT)).toEqual({
        approvable: false,
        reason: "type",
      });
    });

    it("leaves out rows that are not files in a container of their own", () => {
      const folderClaimingClass = row(`${ROOT}albums/`, IMAGE_CLASS, ROOT);
      const plainFile = row(`${ROOT}albums/cover.png`, IMAGE_CLASS, `${ROOT}albums/`);
      const outside = row("https://elsewhere.example/x/index.ttl", IMAGE_CLASS);

      const review = reviewAccessRequest(
        typeRequest(IMAGE_CLASS),
        [...catalog, folderClaimingClass, plainFile, outside],
        ROOT, OWNER_CONTEXT
      );

      expect(review).toEqual({ approvable: true, entries: [holiday, birthday] });
    });
  });

  describe("catalog request", () => {
    it("is approvable and opens no file", () => {
      const request: AccessRequest = { ...fileRequest(OWNER), requestType: "catalog" };

      expect(reviewAccessRequest(request, catalog, ROOT, OWNER_CONTEXT)).toEqual({ approvable: true, entries: [] });
    });
  });

  describe("requester", () => {
    it.each([
      ["a WebID that is not http(s)", "urn:example:someone"],
      ["a WebID with a space", "https://requester.example/profile card#me"],
      ["an empty WebID", ""],
    ])("refuses any request from %s", (_label, requesterWebId) => {
      const requests: AccessRequest[] = [
        { ...fileRequest(`${ROOT}photos/holiday.png/`), requesterWebId },
        { ...typeRequest(IMAGE_CLASS), requesterWebId },
        { ...fileRequest(OWNER), requestType: "catalog", requesterWebId },
      ];

      for (const request of requests) {
        expect(reviewAccessRequest(request, catalog, ROOT, OWNER_CONTEXT)).toEqual({ approvable: false, reason: "requester" });
      }
    });
  });
});

describe("isCatalogInStorage", () => {
  it.each([
    ["the catalog the app writes", `${ROOT}catalog.ttl`, ROOT],
    ["a document further down", `${ROOT}my-solid-app/catalog.ttl`, ROOT],
    ["a document below a storage root with a path", `${ROOT}alice/catalog.ttl`, `${ROOT}alice/`],
    ["a spelling with the default port", "https://owner.example:443/catalog.ttl", ROOT],
    ["dot segments that stay below the root", `${ROOT}alice/drive/../catalog.ttl`, `${ROOT}alice/`],
  ])("accepts %s", (_label, catalogUri, storageRoot) => {
    expect(isCatalogInStorage(catalogUri, storageRoot)).toBe(true);
  });

  it.each([
    ["a document on another server", "https://elsewhere.example/catalog.ttl", ROOT],
    ["a document on another port of the same host", "https://owner.example:8443/catalog.ttl", ROOT],
    ["a document under plain http", "http://owner.example/catalog.ttl", ROOT],
    ["a document with user information", "https://someone@owner.example/catalog.ttl", ROOT],
    ["a document beside the storage root", `${ROOT}bob/catalog.ttl`, `${ROOT}alice/`],
    ["a document that leaves the storage through dot segments", `${ROOT}alice/../bob/catalog.ttl`, `${ROOT}alice/`],
    ["the storage root itself", ROOT, ROOT],
    ["a container below the storage root", `${ROOT}my-solid-app/`, ROOT],
    ["a document with a query", `${ROOT}catalog.ttl?x=1`, ROOT],
    ["a document with a fragment", `${ROOT}catalog.ttl#it`, ROOT],
    ["an address that is not http(s)", "urn:example:catalog", ROOT],
    ["an IRI that is no URL", "https://owner.example:99999/catalog.ttl", "https://owner.example:99999/"],
    ["any document while the storage root is unknown", `${ROOT}catalog.ttl`, ""],
    ["any document when the storage root is not a container address", `${ROOT}pod/catalog.ttl`, `${ROOT}pod`],
  ])("refuses %s", (_label, catalogUri, storageRoot) => {
    expect(isCatalogInStorage(catalogUri, storageRoot)).toBe(false);
  });
});
