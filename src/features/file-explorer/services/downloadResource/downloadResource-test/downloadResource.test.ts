import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { downloadResource } from "../downloadResource-file/downloadResource";

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

describe("downloadResource", () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:mock");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("triggers an anchor click on a successful response", async () => {
    const blob = new Blob(["x"]);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(blob) });
    const result = await downloadResource("https://pod/file/binary", "file.txt", fetchMock);
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("https://pod/file/binary");
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });

  it.each(["text/html", "image/svg+xml", "application/xhtml+xml", "text/plain", ""])(
    "types the object URL as plain binary when the server sends %j, and keeps the bytes and the file name",
    async (servedType) => {
      const served = new Blob(["<script>parent.document.title='ran'</script>"], { type: servedType });
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(served) });
      const clicked: HTMLAnchorElement[] = [];
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push(this);
      });

      const result = await downloadResource("https://pod/notes.html/notes.html", "notes.html", fetchMock);
      click.mockRestore();

      expect(result).toEqual({ ok: true });
      const handedOver = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
      expect(handedOver.type).toBe("application/octet-stream");
      expect(await handedOver.text()).toBe(await served.text());
      expect(clicked).toHaveLength(1);
      expect(clicked[0].download).toBe("notes.html");
      expect(clicked[0].href).toBe("blob:mock");
    },
  );

  it("returns { ok: false } with the status text on a failed response", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: "Not Found" });
    const result = await downloadResource("https://pod/missing", "x", fetchMock);
    expect(result).toEqual({ ok: false, reason: "404 Not Found" });
  });

  it("returns { ok: false } with the error message when fetch throws", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    const result = await downloadResource("https://pod/x", "x", fetchMock);
    expect(result).toEqual({ ok: false, reason: "offline" });
  });

  it("falls back to a generic reason when the rejection is not an Error instance", async () => {
    const fetchMock = vi.fn().mockRejectedValue("network exploded");
    const result = await downloadResource("https://pod/x", "x", fetchMock);
    expect(result).toEqual({ ok: false, reason: "Unknown error" });
  });
});
