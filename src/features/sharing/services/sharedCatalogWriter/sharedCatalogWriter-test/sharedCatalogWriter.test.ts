import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogEntry, SharedEntry } from "@/types";

const mockAppendToCatalog = vi.fn();
const mockChangeCatalog = vi.fn();
const mockDiscoverAclUri = vi.fn();
const mockWriteResourceAcl = vi.fn();
const mockFindRowsToCarryOver = vi.fn();

vi.mock("@/infrastructure/solid/catalog", () => ({
  appendToCatalog: (...args: unknown[]) => mockAppendToCatalog(...args),
  changeCatalog: (...args: unknown[]) => mockChangeCatalog(...args),
}));
vi.mock("@/infrastructure/wac/aclManager", () => ({
  discoverAclUri: (...args: unknown[]) => mockDiscoverAclUri(...args),
  writeResourceAcl: (...args: unknown[]) => mockWriteResourceAcl(...args),
}));
vi.mock("@/features/sharing/services/sharedCatalogCarryOver", () => ({
  findRowsToCarryOver: (...args: unknown[]) => mockFindRowsToCarryOver(...args),
}));

import { carryOverOldSharedCatalogs, syncSharedCatalog } from "../sharedCatalogWriter-file/sharedCatalogWriter";

const APP = "https://owner.example/my-solid-app/";
const OWNER = "https://owner.example/profile/card#me";
const ME = "https://pod.example/profile/card#me";
const SHARED_ME = `${APP}.shared-https_3a_2f_2fpod.example_2fprofile_2fcard_23me.ttl`;
const fetch = vi.fn();

const entry = (container: string): SharedEntry => ({
  metadataUri: `${container}index.ttl`,
  binaryUri: `${container}file.pdf`,
  classUri: "http://schema.org/DigitalDocument",
  mediaType: "application/pdf",
  byteSize: 1,
  title: container,
  description: "",
  modified: "2026-12-01T00:00:00Z",
});

const oldRow = (container: string): CatalogEntry => ({
  uri: `${container}index.ttl`,
  conformsTo: "http://schema.org/DigitalDocument",
  title: "Old",
  description: "",
  modified: "2026-01-01T00:00:00Z",
  publisher: OWNER,
  mediaType: "application/pdf",
  byteSize: 1,
  accessURL: `${container}file.pdf`,
});

const params = { appContainerUri: APP, contactWebId: ME, ownerWebId: OWNER, fetch };

describe("sharedCatalogWriter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindRowsToCarryOver.mockResolvedValue(null);
    mockDiscoverAclUri.mockResolvedValue(`${SHARED_ME}.acl`);
  });

  describe("syncSharedCatalog", () => {
    it("writes nothing for no entries, and carries nothing over", async () => {
      await syncSharedCatalog({ ...params, entries: [] });

      expect(mockFindRowsToCarryOver).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
    });

    it("writes to the catalog named after the full WebID and lets only that agent read it", async () => {
      await syncSharedCatalog({ ...params, entries: [entry(`${APP}a/`)] });

      expect(mockAppendToCatalog).toHaveBeenCalledWith(expect.objectContaining({ catalogUri: SHARED_ME, instanceUri: `${APP}a/index.ttl` }));
      expect(mockWriteResourceAcl).toHaveBeenLastCalledWith(`${SHARED_ME}.acl`, SHARED_ME, OWNER, [ME], fetch);
    });

    it("carries the old rows over before it writes the new ones", async () => {
      mockFindRowsToCarryOver.mockResolvedValue([
        { entry: oldRow(`${APP}old/`), target: { kind: "file", rowUri: `${APP}old/index.ttl`, containerUri: `${APP}old/`, metadataUri: `${APP}old/index.ttl` } },
      ]);

      await syncSharedCatalog({ ...params, entries: [entry(`${APP}new/`)] });

      expect(mockAppendToCatalog.mock.calls.map(([call]) => call.instanceUri)).toEqual([`${APP}old/index.ttl`, `${APP}new/index.ttl`]);
      expect(mockAppendToCatalog.mock.calls[0][0]).toMatchObject({ binaryUri: `${APP}old/file.pdf`, title: "Old" });
    });
  });

  describe("carryOverOldSharedCatalogs", () => {
    it("writes nothing when there is nothing to carry over", async () => {
      await carryOverOldSharedCatalogs(params);

      expect(mockChangeCatalog).not.toHaveBeenCalled();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockWriteResourceAcl).not.toHaveBeenCalled();
    });

    it("creates the catalog empty when old rows exist but none is the agent's, so readers stop reading the old ones", async () => {
      mockFindRowsToCarryOver.mockResolvedValue([]);

      await carryOverOldSharedCatalogs(params);

      expect(mockChangeCatalog).toHaveBeenCalledWith(SHARED_ME, fetch, expect.any(Function));
      expect(mockChangeCatalog.mock.calls[0][2]()).toBeUndefined();
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
      expect(mockWriteResourceAcl).toHaveBeenCalledWith(`${SHARED_ME}.acl`, SHARED_ME, OWNER, [ME], fetch);
    });

    it("runs once for two writes for the same agent at the same time", async () => {
      let finish: (rows: null) => void = () => {};
      mockFindRowsToCarryOver.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

      const first = carryOverOldSharedCatalogs(params);
      const second = carryOverOldSharedCatalogs(params);
      finish(null);
      await Promise.all([first, second]);

      expect(mockFindRowsToCarryOver).toHaveBeenCalledTimes(1);
      await carryOverOldSharedCatalogs(params);
      expect(mockFindRowsToCarryOver).toHaveBeenCalledTimes(2);
    });

    it("writes nothing and passes the error on when the old rows cannot be read", async () => {
      mockFindRowsToCarryOver.mockRejectedValue(new Error("GET failed"));

      await expect(syncSharedCatalog({ ...params, entries: [entry(`${APP}a/`)] })).rejects.toThrow("GET failed");
      expect(mockAppendToCatalog).not.toHaveBeenCalled();
    });
  });
});
