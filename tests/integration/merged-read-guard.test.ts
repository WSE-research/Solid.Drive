/**
 * Keeps profile data and file metadata from being read through LDO's
 * merged view of all loaded documents again.
 *
 * LDO stores every loaded document in one dataset, and a subject read
 * through a shape (`useSubject(SolidProfileShapeType, webId)`,
 * `useSubject(CatalogEntryShShapeType, metadataUri)`) merges what all of
 * them say about a resource. A document from another Pod could then change
 * a person's catalog, storage, contacts or name, or relabel a file. The app
 * reads a resource from its own document only: profiles with
 * `useProfileFacts` / `readProfileFacts`, file metadata with
 * `useFileMetadata` / `readFileMetadata` / `readResourceModified`, all
 * built on `ownStatementsOf`. This test fails as soon as a source file
 * goes around them.
 *
 * `eslint.config.js` has the import rules with a pointer to the
 * replacement; the test workflow does not run lint, so this test is what
 * enforces them there.
 *
 * It also keeps profiles from being loaded in a way the reader cannot see.
 * LDO stores a document under the string it was loaded with, and the reader
 * looks under the document's own address, so a profile is loaded with
 * `useProfileDocument(webId)` and never with `useResource(webId)`.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

// vitest runs from the package root, so resolve everything against cwd.
const ROOT = process.cwd();
const SCANNED_FOLDERS = ["src", "tests"];
/** The generated LDO bindings themselves. */
const GENERATED_FOLDER = join("src", ".ldo");
/** This file: it quotes the statements it looks for. */
const THIS_FILE = join("tests", "integration", "merged-read-guard.test.ts");

/** The only module that matches statements in the dataset; every reader goes through it. */
const OWN_STATEMENTS = join("src", "infrastructure", "solid", "ownStatements", "ownStatements-file", "ownStatements.ts");

/** The two places that write file metadata through LDO and need the catalog-entry shape for it. */
const METADATA_WRITERS = [
  join("src", "features", "file-explorer", "hooks", "useFileUpload", "useFileUpload-file", "useFileUpload.ts"),
  join(
    "src",
    "features",
    "onedrive-layout",
    "components",
    "DetailPanel",
    "EditableDescription",
    "EditableDescription-file",
    "EditableDescription.tsx",
  ),
];

const importOf = (module: string): RegExp =>
  new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\brequire\\s*\\(\\s*|\\bimport\\s+)["'][^"']*${module}[^"']*["']`);

const PROFILE_SHAPE_IMPORT = importOf("solidProfile\\.shapeTypes");
const CATALOG_ENTRY_SHAPE_IMPORT = importOf("catalogEntry\\.shapeTypes");

/** LDO's ways to read a subject across all graphs. */
const MERGED_SUBJECT_READ =
  /\b(?:useSubject|useMatchSubject|useMatchObject|useLinkQuery|getSubject|usingType|fromSubject|matchSubject|matchObject)\b/;

/** A match on the dataset itself, which reads whatever graphs the caller names, or all of them. */
const DATASET_MATCH = /\bdataset\s*\.\s*match\s*\(/;

/** A WebID, or a profile address derived from one by hand, given to LDO directly. */
const PROFILE_LOADED_DIRECTLY = /\b(?:useResource|getResource)\s*\(\s*[^;\n]*?(?:[wW]ebId|[pP]rofileDoc)/;

/** Source text without comments, so prose about `useSubject` or `useResource(webId)` is not a finding. */
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const isTestFile = (file: string): boolean =>
  /\.test\.tsx?$/.test(file) || file.split(/[\\/]/).some((part) => part.endsWith("-test") || part === "tests");

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return relative(ROOT, path) === GENERATED_FOLDER ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("reading profiles and file metadata from the LDO dataset", () => {
  const files = SCANNED_FOLDERS.flatMap((folder) => sourceFiles(resolve(ROOT, folder)))
    .map((file) => relative(ROOT, file))
    .filter((file) => file !== THIS_FILE);
  const appFiles = files.filter((file) => !isTestFile(file));
  const read = (file: string): string => readFileSync(resolve(ROOT, file), "utf8");
  const code = (file: string): string => withoutComments(read(file));

  it("finds the source tree", () => {
    expect(files.length).toBeGreaterThan(100);
    for (const expected of [OWN_STATEMENTS, ...METADATA_WRITERS]) expect(appFiles).toContain(expected);
  });

  it("no file imports the LDO profile shape; profiles are read with useProfileFacts or readProfileFacts", () => {
    expect(files.filter((file) => PROFILE_SHAPE_IMPORT.test(read(file)))).toEqual([]);
  });

  it("only the two writers of file metadata import the LDO catalog-entry shape; it is read with useFileMetadata or readFileMetadata", () => {
    expect(files.filter((file) => CATALOG_ENTRY_SHAPE_IMPORT.test(read(file))).sort()).toEqual([...METADATA_WRITERS].sort());
  });

  it("the two writers use the catalog-entry shape only to create data, never to read a subject", () => {
    for (const writer of METADATA_WRITERS) {
      const text = code(writer).replace(/^import[^;]*;$/gm, "");
      const uses = text.match(/\bCatalogEntryShShapeType\b/g) ?? [];
      const creations = text.match(/\bcreateData\s*\(\s*CatalogEntryShShapeType\b/g) ?? [];
      expect(uses.length, writer).toBeGreaterThan(0);
      expect(creations.length, writer).toBe(uses.length);
    }
  });

  it("no source file reads a subject through LDO's merged view", () => {
    expect(appFiles.filter((file) => MERGED_SUBJECT_READ.test(code(file)))).toEqual([]);
  });

  it("only ownStatements matches statements in the dataset", () => {
    expect(appFiles.filter((file) => DATASET_MATCH.test(code(file)))).toEqual([OWN_STATEMENTS]);
  });

  it("no source file hands a WebID to LDO directly; profiles are loaded with useProfileDocument", () => {
    expect(appFiles.filter((file) => PROFILE_LOADED_DIRECTLY.test(code(file)))).toEqual([]);
  });

  it("recognises the ways a shape could be imported", () => {
    const imports = [
      `import { SolidProfileShapeType } from "@/.ldo/solidProfile.shapeTypes";`,
      `import { SolidProfileShapeType } from '../../.ldo/solidProfile.shapeTypes.ts';`,
      `import {\n  SolidProfileShapeType,\n} from "@/.ldo/solidProfile.shapeTypes";`,
      `export { SolidProfileShapeType } from "@/.ldo/solidProfile.shapeTypes";`,
      `const shape = await import("@/.ldo/solidProfile.shapeTypes");`,
      `const shape = require("@/.ldo/solidProfile.shapeTypes");`,
      `import "@/.ldo/solidProfile.shapeTypes";`,
    ];
    for (const statement of imports) {
      expect(statement).toMatch(PROFILE_SHAPE_IMPORT);
      expect(statement.replaceAll("solidProfile", "catalogEntry")).toMatch(CATALOG_ENTRY_SHAPE_IMPORT);
    }

    expect(`import type { SolidProfile } from "@/.ldo/solidProfile.typings";`).not.toMatch(PROFILE_SHAPE_IMPORT);
    expect(`// see solidProfile.shapeTypes in src/.ldo`).not.toMatch(PROFILE_SHAPE_IMPORT);
    expect(`import type { CatalogEntrySh } from "@/.ldo/catalogEntry.typings";`).not.toMatch(CATALOG_ENTRY_SHAPE_IMPORT);
  });

  it("recognises the ways a subject could be read across all graphs", () => {
    const merged = [
      `const fileMeta = useSubject(CatalogEntryShShapeType, metadataUri);`,
      `import { useResource, useSubject } from "@ldo/solid-react";`,
      `const entries = useMatchSubject(CatalogEntryShShapeType, RDF_TYPE, DATASET);`,
      `const names = useMatchObject(Shape, subject, predicate);`,
      `const result = useLinkQuery(Shape, resource, subject, query);`,
      `const profile = getSubject(SolidProfileShapeType, webId);`,
      `const { getSubject } = useLdo();`,
      `const meta = dataset.usingType(CatalogEntryShShapeType).fromSubject(uri);`,
      `builder.matchObject(subject, predicate, graph);`,
    ];
    for (const statement of merged) expect(statement).toMatch(MERGED_SUBJECT_READ);
    expect(`for (const quad of dataset.match(subject, predicate, null, null)) {`).toMatch(DATASET_MATCH);

    const fine = [
      `const metadata = createData(CatalogEntryShShapeType, indexResource.uri, indexResource);`,
      `const fileMeta = useFileMetadata(metadataUri);`,
      `const profile = useProfileFacts(session.webId);`,
      `const match = trimmed.match(/^<([^>]+)>/);`,
    ];
    for (const statement of fine) {
      expect(statement).not.toMatch(MERGED_SUBJECT_READ);
      expect(statement).not.toMatch(DATASET_MATCH);
    }
    expect(withoutComments("// instead of `useSubject(SolidProfileShapeType, webId)`")).not.toMatch(MERGED_SUBJECT_READ);
  });

  it("recognises the ways a profile could be loaded directly", () => {
    const direct = [
      `const webIdResource = useResource(session.webId);`,
      `void useResource(session.webId, { subscribe: true });`,
      `const webIdResource = useResource(ownerWebId, { subscribe: true });`,
      `const profileResource = useResource(webId.split("#")[0]);`,
      `const profileResource = useResource(profileDocUri);`,
      `const profileResource = useResource(getProfileDocUri(webId));`,
      `const resource = dataset.getResource(contactWebId);`,
    ];
    for (const statement of direct) expect(statement).toMatch(PROFILE_LOADED_DIRECTLY);

    const fine = [
      `const webIdResource = useProfileDocument(session.webId);`,
      `const currentContainer = useResource(currentUri, { subscribe: true });`,
      `const resource = useResource(isCatalogContainer ? undefined : entry.uri);`,
      `const appContainerRes = getResource(appUri);`,
    ];
    for (const statement of fine) expect(statement).not.toMatch(PROFILE_LOADED_DIRECTLY);
    expect(withoutComments("// a plain `useResource(webId)` does not")).not.toMatch(PROFILE_LOADED_DIRECTLY);
  });
});
