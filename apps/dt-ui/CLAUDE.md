# CLAUDE.md — dt-ui (Frontend)

Vue 3 + Vuetify + Vite interactive threat modeling UI. Architecture docs: `docs/architecture/frontend/`.

## Development

```bash
pnpm dev          # Dev server on http://localhost:3005 (HMR)
pnpm build        # Development build
pnpm build --mode production  # Production build (minified, no sourcemaps)
pnpm test         # Vitest (tests in the __tests__/ folder beside the code they test)
pnpm lint         # ESLint
```

The Vite dev server proxies `/graphql`, `/module-bundles`, `/config` and `/branding/` to the backend at `localhost:3003` (the report kit reads the brand from `/config` and the logo from `/branding/` in a dev build too).

## Key Directories

- `src/stores/` — 20 Pinia stores (`index.ts` creates the Pinia instance):
  - data: analysisStore, authStore, classIdentityStore, classSuggestionsStore, controlsStore, flowAnswersStore, flowStore, folderStore, issuesStore, linkValuesStore, modelsStore, modulesStore, reportDetailsStore, riskRegisterStore (the platform risk register), techniqueSuggestionsStore
  - app-level dialogs any page or module view can open: classifyDataItemStore, dispositionDialogStore, issueEditorStore (the issue dialog), mitreDialogStore (the MITRE dialog), riskDialogStore (the risk dialog); the issue, MITRE and risk dialogs are mounted once in `layouts/default.vue`
- `src/pages/` + `src/router/index.ts` — pages and their routes: `/` (home), `/browser`, `/dataflow`, `/analysisresults`, `/issues`, `/risks` (the risk register), `/modules`; `/login` and `/auth/*` outside the default layout
- `src/components/DataFlow/` — Vue Flow diagram editor (drag-and-drop threat modeling); `/dataflow?id=<model>&element=<id>&tab=<name>` deep links resolve in `src/utils/editorLink.ts`
- `src/components/ListPage/` — the parts a list page is built from: the shell, the notes row, the empty/failed block, and a filter bar's search, multi-select and toggle chip
- `src/components/Risks/` + `src/components/Dialogs/Risks/` — the Risks page's parts, the Add risk button, and the risk dialog; their pure logic and copy live in `src/utils/riskRegister/`
- `src/components/Issues/` + `src/components/Dialogs/Issues/` — the Issues page's parts, the Add issue button, and the issue dialog; their pure logic and copy live in `src/utils/issues/`
- `src/composables/` — useHostContext, useModuleManager (module system integration)
- `src/services/` — ModuleLoader (runtime module loading with host deps), ComponentRegistry
- `src/plugins/apolloClient.ts` — Apollo Client setup with auth headers
- `src/config/environment.ts` — Runtime configuration (not build-time env vars)

## Configuration

- `vite.config.mts` — Plugins: AutoImport, Components, Vuetify, and a preload of the icon font. Manual chunk splitting for vendor libs (Vue, Apollo, Vuetify, Vue Flow, JSONForms).
- `vitest.config.mts` — Node environment, src root
- Path alias: `@/` maps to `src/`
