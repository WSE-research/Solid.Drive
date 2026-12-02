/**
 * Keeps Solid profiles from being read through LDO's merged view again.
 *
 * LDO stores every loaded document in one dataset, and a subject read with
 * the profile shape (`useSubject(SolidProfileShapeType, webId)`) merges what
 * all of them say about a WebID. Profiles are read with `useProfileFacts` /
 * `readProfileFacts` instead, from the WebID's own document only. Such a
 * merged read cannot be written without importing the shape type, so this
 * test fails as soon as any source or test file imports it.
 *
 * `eslint.config.js` has the same rule with a pointer to the replacement;
 * this test is what enforces it in the test workflow.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

// vitest runs from the package root, so resolve everything against cwd.
const ROOT = process.cwd();
const SCANNED_FOLDERS = ["src", "tests"];
/** The generated LDO bindings themselves. */
const GENERATED_FOLDER = join("src", ".ldo");
/** This file: it quotes the import statements it looks for. */
const THIS_FILE = join("tests", "integration", "profile-read-guard.test.ts");

const PROFILE_SHAPE_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["'][^"']*solidProfile\.shapeTypes[^"']*["']/;

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return relative(ROOT, path) === GENERATED_FOLDER ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("reading Solid profiles", () => {
  const files = SCANNED_FOLDERS.flatMap((folder) => sourceFiles(resolve(ROOT, folder))).filter(
    (file) => relative(ROOT, file) !== THIS_FILE,
  );

  it("finds the source tree", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map((file) => relative(ROOT, file))).toContain(
      join("src", "shared", "hooks", "useProfileFacts", "useProfileFacts-file", "useProfileFacts.ts"),
    );
  });

  it("no file imports the LDO profile shape; profiles are read with useProfileFacts or readProfileFacts", () => {
    const offenders = files
      .filter((file) => PROFILE_SHAPE_IMPORT.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  it("recognises the ways the shape could be imported", () => {
    const imports = [
      `import { SolidProfileShapeType } from "@/.ldo/solidProfile.shapeTypes";`,
      `import { SolidProfileShapeType } from '../../.ldo/solidProfile.shapeTypes.ts';`,
      `import {\n  SolidProfileShapeType,\n} from "@/.ldo/solidProfile.shapeTypes";`,
      `export { SolidProfileShapeType } from "@/.ldo/solidProfile.shapeTypes";`,
      `const shape = await import("@/.ldo/solidProfile.shapeTypes");`,
      `const shape = require("@/.ldo/solidProfile.shapeTypes");`,
      `import "@/.ldo/solidProfile.shapeTypes";`,
    ];
    for (const statement of imports) expect(statement).toMatch(PROFILE_SHAPE_IMPORT);

    expect(`import type { SolidProfile } from "@/.ldo/solidProfile.typings";`).not.toMatch(PROFILE_SHAPE_IMPORT);
    expect(`// see solidProfile.shapeTypes in src/.ldo`).not.toMatch(PROFILE_SHAPE_IMPORT);
  });
});
