import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createDownloadUrl, createPreviewSource, planPreview } from "../previewSource-file/previewSource";

/**
 * Every media type a preview blob may carry. A browser shows each as a
 * picture, a player, a PDF or plain text, or saves it; none is a document
 * that can run script.
 */
const SAFE_BLOB_TYPES = new Set([
  "application/pdf",
  "text/plain;charset=utf-8",
  "application/octet-stream",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "audio/aac",
  "audio/flac",
]);

/** Types a browser renders as a document with script. */
const SCRIPTABLE_TYPES = [
  "text/html",
  "TEXT/HTML",
  "text/html; charset=utf-8",
  " text/html ",
  "application/xhtml+xml",
  "image/svg+xml",
  "IMAGE/SVG+XML",
  "image/svg+xml; charset=utf-8",
  "text/xml",
  "application/xml",
  "text/xsl",
  "application/rss+xml",
  "application/atom+xml",
  "application/mathml+xml",
  "text/javascript",
  "application/javascript",
  "multipart/x-mixed-replace",
  "message/rfc822",
];

describe("planPreview", () => {
  it("shows a PDF in the PDF frame, typed exactly application/pdf", () => {
    expect(planPreview("application/pdf")).toEqual({ kind: "pdf", blobType: "application/pdf" });
    expect(planPreview("Application/PDF; version=1.7")).toEqual({ kind: "pdf", blobType: "application/pdf" });
  });

  it.each(["text/plain", "text/markdown", "text/csv", "text/turtle", "text/css", "text/plain; charset=iso-8859-1"])(
    "shows %s as plain text",
    (declared) => {
      expect(planPreview(declared)).toEqual({ kind: "text", blobType: "text/plain;charset=utf-8" });
    },
  );

  it("names UTF-8 as the charset of text, since the sandboxed text frame has an origin of its own and inherits no encoding from the app", () => {
    // Without a charset the browser falls back to windows-1252 in that
    // frame and shows "Grüße" as "GrÃ¼ÃŸe".
    for (const declared of ["text/plain", "text/markdown", "text/csv", "text/html", "text/plain; charset=iso-8859-1"]) {
      expect(planPreview(declared).blobType).toBe("text/plain;charset=utf-8");
    }
  });

  it.each(["text/html", "text/xml", "text/xsl", "text/javascript", "Text/HTML; charset=utf-8"])(
    "shows %s as plain text too, never as a document",
    (declared) => {
      expect(planPreview(declared)).toEqual({ kind: "text", blobType: "text/plain;charset=utf-8" });
    },
  );

  it.each([
    ["image/png", "image"],
    ["image/jpeg", "image"],
    ["image/webp", "image"],
    ["video/mp4", "video"],
    ["video/webm", "video"],
    ["audio/mpeg", "audio"],
    ["audio/ogg", "audio"],
  ] as const)("shows %s in an %s element and keeps the type", (declared, kind) => {
    expect(planPreview(declared)).toEqual({ kind, blobType: declared });
  });

  it.each([
    ["image/tiff", "image"],
    ["image/jpg", "image"],
    ["video/x-msvideo", "video"],
    ["audio/x-custom", "audio"],
  ] as const)("shows %s in an %s element as plain binary", (declared, kind) => {
    expect(planPreview(declared)).toEqual({ kind, blobType: "application/octet-stream" });
  });

  it.each(["image/svg+xml", "IMAGE/SVG+XML", "image/svg+xml; charset=utf-8"])("gives %s no preview", (declared) => {
    expect(planPreview(declared)).toEqual({ kind: "none", blobType: "application/octet-stream" });
  });

  it.each([
    "application/xhtml+xml",
    "application/xml",
    "application/zip",
    "application/json",
    "application/octet-stream",
    "application/pdfx",
    "x-application/pdf",
    "pdf",
    "",
    null,
    undefined,
  ])("gives %j no preview and types the bytes as plain binary", (declared) => {
    expect(planPreview(declared)).toEqual({ kind: "none", blobType: "application/octet-stream" });
  });

  it.each(SCRIPTABLE_TYPES)("never hands %j on as the blob type", (declared) => {
    const { kind, blobType } = planPreview(declared);

    expect(SAFE_BLOB_TYPES.has(blobType)).toBe(true);
    expect(kind).not.toBe("pdf");
  });

  it("only ever answers with a type from the short list", () => {
    const declared = [
      ...SAFE_BLOB_TYPES,
      ...SCRIPTABLE_TYPES,
      "image/x-anything",
      "video/x-anything",
      "audio/x-anything",
      "text/x-anything",
      "application/x-anything",
      "anything",
    ];

    for (const type of declared) {
      expect(SAFE_BLOB_TYPES.has(planPreview(type).blobType)).toBe(true);
    }
  });

  it("uses the PDF frame for application/pdf only", () => {
    const pdfKinds = [...SAFE_BLOB_TYPES, ...SCRIPTABLE_TYPES].filter((type) => planPreview(type).kind === "pdf");

    expect(pdfKinds).toEqual(["application/pdf"]);
  });
});

describe("createPreviewSource", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  let handedOver: Blob[];

  beforeEach(() => {
    handedOver = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      handedOver.push(blob);
      return `blob:https://app.example/${handedOver.length}`;
    }) as typeof URL.createObjectURL;
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
  });

  const served = (type: string, body = "<script>parent.document.title='ran'</script>") => new Blob([body], { type });

  it("returns the object URL together with the element it was built for", () => {
    expect(createPreviewSource(served("image/png"), "image/png")).toEqual({
      url: "blob:https://app.example/1",
      kind: "image",
    });
  });

  it.each([
    ["text/plain", "text", "text/plain;charset=utf-8"],
    ["application/pdf", "pdf", "application/pdf"],
    ["image/png", "image", "image/png"],
    ["text/html", "text", "text/plain;charset=utf-8"],
    ["application/zip", "none", "application/octet-stream"],
    [undefined, "none", "application/octet-stream"],
  ] as const)(
    "types bytes that the server sent as text/html by the declared type %j, not by what the server said",
    (declared, kind, blobType) => {
      const source = createPreviewSource(served("text/html"), declared);

      expect(source.kind).toBe(kind);
      expect(handedOver).toHaveLength(1);
      expect(handedOver[0].type).toBe(blobType);
    },
  );

  it.each(["text/html", "application/xhtml+xml", "image/svg+xml", "application/xml"])(
    "drops the served type %s when nothing is declared",
    (servedType) => {
      createPreviewSource(served(servedType), undefined);

      expect(handedOver[0].type).toBe("application/octet-stream");
    },
  );

  it("hands UTF-8 text with non-ASCII characters over unchanged, typed as UTF-8", async () => {
    const text = "Grüße – 日本語 – naïve";
    const content = new Blob([text], { type: "text/html" });

    createPreviewSource(content, "text/plain");

    expect(handedOver[0].type).toBe("text/plain;charset=utf-8");
    expect([...new Uint8Array(await handedOver[0].arrayBuffer())]).toEqual([...new TextEncoder().encode(text)]);
  });

  it("keeps the bytes as they are", async () => {
    const content = served("text/html", "exactly these bytes");

    createPreviewSource(content, "text/plain");

    expect(handedOver[0].size).toBe(content.size);
    expect(await handedOver[0].text()).toBe("exactly these bytes");
  });
});

describe("createDownloadUrl", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  let handedOver: Blob[];

  beforeEach(() => {
    handedOver = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      handedOver.push(blob);
      return "blob:https://app.example/download";
    }) as typeof URL.createObjectURL;
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
  });

  it.each(["text/html", "image/svg+xml", "application/xhtml+xml", "application/pdf", "image/png", ""])(
    "types the bytes of a download as plain binary, whatever they arrived as (%j)",
    async (servedType) => {
      const content = new Blob(["<script>parent.document.title='ran'</script>"], { type: servedType });

      expect(createDownloadUrl(content)).toBe("blob:https://app.example/download");
      expect(handedOver).toHaveLength(1);
      expect(handedOver[0].type).toBe("application/octet-stream");
      expect(handedOver[0].size).toBe(content.size);
      expect(await handedOver[0].text()).toBe(await content.text());
    },
  );
});
