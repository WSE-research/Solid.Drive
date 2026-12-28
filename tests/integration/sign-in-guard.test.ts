/**
 * Keeps every sign-in behind the check of the identity provider.
 *
 * The session's own `login` (from `useSolidAuth()`) hands the provider's
 * discovery document to the sign-in library unchecked. The app signs in
 * through `useLoginWithFeedback` or `useAuth().login`, which check the
 * provider first (`loginWithCheckedProvider`). This test fails as soon as
 * any other source file gets hold of the session's `login`.
 *
 * `eslint.config.js` has the same rule on the syntax tree, with a pointer to
 * the replacement; this test is what enforces it in the test workflow, which
 * does not run lint.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

// vitest runs from the package root, so resolve everything against cwd.
const ROOT = process.cwd();

/** The two hooks that may call the session's login, through loginWithCheckedProvider. */
const ALLOWED_FOLDERS = [
  join("src", "features", "auth", "hooks", "useLoginWithFeedback"),
  join("src", "features", "auth", "hooks", "useAuth"),
];

const UNCHECKED_SIGN_IN: { name: string; pattern: RegExp }[] = [
  {
    name: "login or signUp destructured from useSolidAuth()",
    pattern: /\{[^{}]*\b(?:login|signUp)\b[^{}]*\}\s*=\s*useSolidAuth\s*\(/,
  },
  {
    name: "useSolidAuth().login or .signUp",
    pattern: /useSolidAuth\s*\(\s*\)\s*\.\s*(?:login|signUp)\b/,
  },
  {
    name: "session.login or session.signUp",
    pattern: /\bsession\s*\??\.\s*(?:login|signUp)\b/,
  },
  {
    name: "the whole result of useSolidAuth() kept in one variable or a rest element",
    pattern: /(?:\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=|\{[^{}]*\.\.\.[^{}]*\}\s*=)\s*useSolidAuth\s*\(/,
  },
  {
    name: "the sign-in library imported directly",
    pattern: /["']@uvdsl\/solid-oidc-client-browser[^"']*["']/,
  },
];

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.endsWith("-test") ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Source text without comments, so prose about `useSolidAuth().login` is not a finding. */
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const findings = (text: string): string[] =>
  UNCHECKED_SIGN_IN.filter(({ pattern }) => pattern.test(withoutComments(text))).map(({ name }) => name);

describe("signing in", () => {
  const files = sourceFiles(resolve(ROOT, "src")).map((file) => relative(ROOT, file));
  const isAllowed = (file: string) => ALLOWED_FOLDERS.some((folder) => file.startsWith(`${folder}${sep}`));

  it("finds the source tree and the two hooks that sign in", () => {
    expect(files.length).toBeGreaterThan(100);
    const signingIn = files.filter((file) => isAllowed(file) && findings(readFileSync(file, "utf8")).length > 0);
    expect(signingIn.sort()).toEqual([
      join("src", "features", "auth", "hooks", "useAuth", "useAuth-file", "useAuth.ts"),
      join("src", "features", "auth", "hooks", "useLoginWithFeedback", "useLoginWithFeedback-file", "useLoginWithFeedback.ts"),
    ]);
  });

  it("both hooks sign in through loginWithCheckedProvider", () => {
    for (const folder of ALLOWED_FOLDERS) {
      const sources = sourceFiles(resolve(ROOT, folder)).map((file) => withoutComments(readFileSync(file, "utf8")));
      expect(sources.some((text) => /\bloginWithCheckedProvider\s*\(\s*login\b/.test(text))).toBe(true);
      // The session's login is only ever passed on, never called directly.
      expect(sources.some((text) => /(?<![\w.$])login\s*\(/.test(text))).toBe(false);
    }
  });

  it("no other source file gets hold of the session's login", () => {
    const offenders = files
      .filter((file) => !isAllowed(file))
      .map((file) => ({ file, found: findings(readFileSync(file, "utf8")) }))
      .filter(({ found }) => found.length > 0);
    expect(offenders).toEqual([]);
  });

  it("recognises the ways the session's login could be reached", () => {
    const reached = [
      `const { login } = useSolidAuth();`,
      `const { session, login, logout } = useSolidAuth();`,
      `const {\n  session,\n  login: startSignIn,\n} = useSolidAuth();`,
      `const { signUp } = useSolidAuth();`,
      `void useSolidAuth().login(issuer, window.location.href);`,
      `await session.login(issuer, redirect);`,
      `auth.session?.login(issuer, redirect);`,
      `const auth = useSolidAuth();`,
      `const { session, ...rest } = useSolidAuth();`,
      `import { Session } from "@uvdsl/solid-oidc-client-browser";`,
      `import { SessionCore } from '@uvdsl/solid-oidc-client-browser/core';`,
    ];
    for (const code of reached) expect(findings(code), code).not.toEqual([]);

    const fine = [
      `const { session } = useSolidAuth();`,
      `const { session, fetch: solidFetch } = useSolidAuth();`,
      `const { session, logout } = useSolidAuth();`,
      `const login = useLoginWithFeedback();`,
      `const { login } = useAuth();`,
      `// useSolidAuth().login redirects the browser on success`,
      `/** The sign-in function of the Solid session (\`useSolidAuth().login\`). */`,
      `if (session.isActive) session.logout();`,
    ];
    for (const code of fine) expect(findings(code), code).toEqual([]);
  });
});
