import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Parts of the "read from the resource's own document" guard near the end of
// this file, which two blocks share.
// LDO's hooks that hand out a subject read across every loaded document: the
// read-only ones and the useChange* ones, whose first value is the same merged
// subject. @ldo/solid-react re-exports them from @ldo/react.
const mergedSubjectReads = ['@ldo/solid-react', '@ldo/react'].map((name) => ({
  name,
  importNames: [
    'useSubject', 'useMatchSubject', 'useMatchObject', 'useLinkQuery',
    'useChangeSubject', 'useChangeMatchSubject', 'useChangeMatchObject',
  ],
  message: 'These LDO hooks read a subject across every loaded document. Read a profile with useProfileFacts (@/shared/hooks/useProfileFacts) and file metadata with useFileMetadata (@/features/file-explorer/hooks/useFileMetadata); build any other reader on ownStatementsOf (@/infrastructure/solid/ownStatements).',
}))
const profileShape = {
  regex: 'solidProfile\\.shapeTypes',
  message: 'Do not read Solid profiles through the LDO profile shape: it merges every loaded document. Use useProfileFacts (@/shared/hooks/useProfileFacts) or readProfileFacts (@/infrastructure/solid/profileFacts), which read only the WebID\'s own profile document.',
}
const catalogEntryShape = {
  regex: 'catalogEntry\\.shapeTypes',
  message: 'Do not read file metadata through the LDO catalog-entry shape: it merges every loaded document. Use useFileMetadata (@/features/file-explorer/hooks/useFileMetadata) or readFileMetadata (@/infrastructure/solid/fileMetadata), which read only the file\'s own index.ttl. Only useFileUpload and EditableDescription import the shape, to create data.',
}

export default defineConfig([
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },

  // ── Layer: config/ and types/ ─────────────────────────────────────────────
  // No imports from any project layer — these are pure leaf modules.
  {
    files: ['src/config/**/*.{ts,tsx}', 'src/types/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/app/*', '@/features/*', '@/infrastructure/*', '@/shared/*'], message: 'config/ and types/ must not import from other project layers.' },
        ],
      }],
    },
  },

  // ── Layer: shared/ ────────────────────────────────────────────────────────
  // May only import from types/ and config/.
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/app/*', '@/features/*', '@/infrastructure/*'], message: 'shared/ must not import from app/, features/, or infrastructure/.' },
        ],
      }],
    },
  },

  // ── Exception: useContactRejections ───────────────────────────────────────
  // This hook lives in shared/ because both file-explorer and profile consume
  // it, but it wraps the inbox infrastructure to read rejection notifications.
  // It can't move into infrastructure/ (that layer is React-free), so it is
  // allowed to reach into infrastructure/inbox while staying barred from app/
  // and features/.
  {
    files: ['src/shared/hooks/useContactRejections/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/app/*', '@/features/*'], message: 'shared/ must not import from app/ or features/.' },
        ],
      }],
    },
  },

  // ── Exception: useDocumentFacts, useProfileFacts, useProfileDocument ──────
  // These hooks live in shared/ because app/, every feature, and other shared
  // hooks read and load Solid profiles (and file metadata) through them. The
  // reading itself (one resource, the graph of its own document) is Solid
  // infrastructure and stays React-free in infrastructure/solid/, so the hooks
  // are allowed to reach into infrastructure/ while staying barred from app/
  // and features/.
  {
    files: [
      'src/shared/hooks/useDocumentFacts/**/*.{ts,tsx}',
      'src/shared/hooks/useProfileFacts/**/*.{ts,tsx}',
      'src/shared/hooks/useProfileDocument/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/app/*', '@/features/*'], message: 'shared/ must not import from app/ or features/.' },
        ],
      }],
    },
  },

  // ── Layer: infrastructure/ ────────────────────────────────────────────────
  // May import from shared/, types/, config/. Not from app/ or features/.
  {
    files: ['src/infrastructure/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/app/*', '@/features/*'], message: 'infrastructure/ must not import from app/ or features/.' },
        ],
      }],
    },
  },

  // ── Layer: features/ — no cross-feature imports ───────────────────────────
  // Each feature may import from infrastructure/, shared/, types/, config/.
  // No feature may import from another feature.
  {
    files: ['src/features/auth/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          // @/features/onedrive-layout/* is intentionally allowed — auth/Header
          // mounts the ExperienceSwitcher shipped by the onedrive-layout feature.
          { group: ['@/features/file-explorer/*', '@/features/profile/*', '@/features/sharing/*'], message: 'Cross-feature imports are not allowed.' },
          { group: ['@fluentui/react-icons'], message: 'Import icons from @/features/onedrive-layout/icons instead.' },
        ],
      }],
    },
  },
  {
    files: ['src/features/file-explorer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/features/auth/*', '@/features/profile/*', '@/features/onedrive-layout/*'], message: 'Cross-feature imports are not allowed.' },
          { group: ['@fluentui/react-icons'], message: 'Import icons from @/features/onedrive-layout/icons instead.' },
        ],
      }],
    },
  },
  {
    files: ['src/features/profile/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/features/auth/*', '@/features/file-explorer/*', '@/features/onedrive-layout/*'], message: 'Cross-feature imports are not allowed.' },
          { group: ['@fluentui/react-icons'], message: 'Import icons from @/features/onedrive-layout/icons instead.' },
        ],
      }],
    },
  },
  {
    files: ['src/features/sharing/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@/features/auth/*', '@/features/file-explorer/*', '@/features/profile/*', '@/features/onedrive-layout/*'], message: 'Cross-feature imports are not allowed.' },
          { group: ['@fluentui/react-icons'], message: 'Import icons from @/features/onedrive-layout/icons instead.' },
        ],
      }],
    },
  },
  {
    files: ['src/features/onedrive-layout/**/*.{ts,tsx}'],
    // The icons/ subdirectory is the SINGLE place permitted to import from
    // @fluentui/react-icons. Excluding it from this block exempts it from
    // BOTH the cross-feature rule AND the @fluentui/react-icons restriction
    // declared below — which is what we want, since the icons module is the
    // canonical re-export entry point everything else imports from.
    ignores: ['src/features/onedrive-layout/icons/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          // @/features/file-explorer/* and @/features/profile/* are
          // intentionally allowed — the OneDrive layout is a re-skin of the
          // classic explorer that reuses its Pod browsing infrastructure
          // (useDriveInitialization, useCatalog, FolderEntry, FileCard,
          // NewFolderInput, FileUpload, UploadTray, DropZone, useFileSearch,
          // useUploadQueue) AND the classic profile UI (ContactsList,
          // RequestsPanel) for the Shared / Requests / People views. The
          // three features intentionally share this layer; promoting them
          // into infrastructure/ is tracked separately.
          { group: ['@/features/auth/*', '@/features/sharing/*'], message: 'Cross-feature imports are not allowed.' },
          { group: ['@fluentui/react-icons'], message: 'Import icons from @/features/onedrive-layout/icons instead.' },
        ],
      }],
    },
  },

  // ── Layer: app/ ───────────────────────────────────────────────────────────
  // app/ is the composition root and is intentionally permitted to import
  // from any feature — that is how AppShell wires the OneDriveLayout vs
  // ClassicLayout choice. Documented here so a future maintainer doesn't
  // mistake the absence of a layer rule for an oversight.
  {
    files: ['src/app/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@fluentui/react-icons'], message: 'Import icons from @/features/onedrive-layout/icons instead.' },
        ],
      }],
    },
  },

  // ── Guard: profiles and file metadata are read from their own document ───
  // LDO keeps every loaded document in one dataset, and a subject read through
  // a shape (`useSubject(SolidProfileShapeType, webId)`,
  // `useSubject(CatalogEntryShShapeType, metadataUri)`,
  // `usingType(...).fromSubject(...)`) merges what all of them say about a
  // resource. A document from another Pod could then set the signed-in user's
  // catalog, storage root, contacts, or name, or relabel one of the user's
  // files. Both are therefore read only from the resource's own document:
  // profiles by `useProfileFacts` / `readProfileFacts`, file metadata by
  // `useFileMetadata` / `readFileMetadata`. Importing LDO's subject-reading
  // hooks, the profile shape, or (outside the two modules that write file
  // metadata) the catalog-entry shape is an error.
  // The test workflow does not run lint; there the same rules are enforced by
  // tests/integration/merged-read-guard.test.ts.
  // This uses the typescript-eslint rule, not the core `no-restricted-imports`
  // of the layer blocks above: a later block replaces a rule's options for the
  // files both match, so a guard that shared a rule name with another block
  // would silently drop out for those files.
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: mergedSubjectReads,
        patterns: [profileShape, catalogEntryShape],
      }],
    },
  },
  // The two modules that write file metadata through LDO create data with the
  // catalog-entry shape. They may import it; they must not read with it.
  {
    files: [
      'src/features/file-explorer/hooks/useFileUpload/useFileUpload-file/**/*.{ts,tsx}',
      'src/features/onedrive-layout/components/DetailPanel/EditableDescription/EditableDescription-file/**/*.{ts,tsx}',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: mergedSubjectReads,
        patterns: [profileShape],
      }],
    },
  },

  // ── Sign-in goes through the provider check ───────────────────────────────
  // useSolidAuth().login hands the provider's discovery document straight to
  // the sign-in library, which navigates to whatever address it names. The two
  // hooks below call it through loginWithCheckedProvider, which refuses a
  // provider whose document fails the check. Everything else signs in through
  // them, so a new login button cannot skip the check by accident.
  // The test workflow does not run lint; there the same is checked on the
  // source text by tests/integration/sign-in-guard.test.ts.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/**/*-test/**',
      'src/features/auth/hooks/useLoginWithFeedback/**',
      'src/features/auth/hooks/useAuth/**',
    ],
    rules: {
      'no-restricted-syntax': ['error',
        {
          selector: 'VariableDeclarator[init.callee.name="useSolidAuth"] > ObjectPattern > Property[key.name=/^(login|signUp)$/]',
          message: 'Sign in through useLoginWithFeedback (or useAuth().login): they check the identity provider first. useSolidAuth().login skips that check.',
        },
        {
          selector: 'MemberExpression[object.callee.name="useSolidAuth"][property.name=/^(login|signUp)$/]',
          message: 'Sign in through useLoginWithFeedback (or useAuth().login): they check the identity provider first. useSolidAuth().login skips that check.',
        },
        {
          selector: 'MemberExpression[property.name=/^(login|signUp)$/]:matches([object.name="session"], [object.property.name="session"])',
          message: 'Sign in through useLoginWithFeedback (or useAuth().login): they check the identity provider first. session.login skips that check.',
        },
        {
          selector: ':matches(VariableDeclarator[init.callee.name="useSolidAuth"][id.type="Identifier"], VariableDeclarator[init.callee.name="useSolidAuth"] > ObjectPattern > RestElement)',
          message: 'Destructure the fields you need from useSolidAuth(). Keeping the whole object makes its login reachable without the identity provider check.',
        },
      ],
    },
  },

  // ── Layer: e2e/ ───────────────────────────────────────────────────────────
  // Playwright fixture functions destructure the dependency-injection object
  // as their first argument. When a fixture needs none of the available
  // fixtures, the conventional and required signature is `async ({}, provide)`,
  // which trips `no-empty-pattern`. Disable that rule for e2e/.
  {
    files: ['e2e/**/*.{ts,tsx}'],
    rules: {
      'no-empty-pattern': 'off',
    },
  },
])
