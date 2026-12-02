/**
 * Checks the response headers that `nginx.conf` sets for the deployed app.
 *
 * nginx does not pass `add_header` on to a block that has an `add_header`
 * of its own. A header added at server level is therefore silently missing
 * from such a block unless it is repeated there. This test reads the file
 * and holds that every block that sets headers sets all of them.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const conf = readFileSync(resolve(process.cwd(), "nginx.conf"), "utf8")
  // Comments can hold braces and directive names; they are not configuration.
  .replace(/#.*$/gm, "");

const REQUIRED_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

type Block = { name: string; ownDirectives: string };

/** Every `{ … }` block of the file with the directives written directly in it, not in a nested block. */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const open: Array<{ name: string; own: string }> = [];
  let pending = "";

  for (const character of text) {
    if (character === "{") {
      open.push({ name: pending.trim().split(/[;}]/).pop()!.trim(), own: "" });
      pending = "";
    } else if (character === "}") {
      const closed = open.pop()!;
      blocks.push({ name: closed.name, ownDirectives: closed.own + pending });
      pending = "";
    } else {
      pending += character;
      if (character === ";" && open.length > 0) {
        open[open.length - 1].own += pending;
        pending = "";
      }
    }
  }
  return blocks;
}

/** The `add_header` directives of a block as name to `value|always`. */
function headersOf(block: Block): Map<string, { value: string; always: boolean }> {
  const headers = new Map<string, { value: string; always: boolean }>();
  for (const match of block.ownDirectives.matchAll(/add_header\s+(\S+)\s+"([^"]*)"(\s+always)?\s*;/g)) {
    headers.set(match[1], { value: match[2], always: match[3] !== undefined });
  }
  return headers;
}

const blocks = parseBlocks(conf);
const blocksWithHeaders = blocks.filter((block) => headersOf(block).size > 0);

describe("nginx.conf security headers", () => {
  it("has a server block and the blocks this test expects to find", () => {
    expect(blocks.map((block) => block.name)).toContain("server");
    expect(blocksWithHeaders.map((block) => block.name)).toContain("server");
    // The asset location sets Cache-Control, so it is one of the blocks that must repeat the headers.
    expect(blocksWithHeaders.length).toBeGreaterThan(1);
  });

  it.each(Object.entries(REQUIRED_HEADERS))("sets %s to %j for every response", (name, value) => {
    const server = blocks.find((block) => block.name === "server")!;

    expect(headersOf(server).get(name)).toEqual({ value, always: true });
  });

  it.each(blocksWithHeaders.map((block) => [block.name, block] as const))(
    "repeats every security header in the block %j, which sets headers of its own",
    (_name, block) => {
      const headers = headersOf(block);

      for (const [name, value] of Object.entries(REQUIRED_HEADERS)) {
        expect(headers.get(name), `${name} in ${block.name}`).toEqual({ value, always: true });
      }
    },
  );
});
