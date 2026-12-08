# CLAUDE.md — Module Development

Guide for developing Dethernety modules. For full documentation see `docs/architecture/modules/`.

## Module Package Structure

A module is a deployment unit containing any combination of optional components:

```
{module-name}/
├── manifest.json              # Required: name, version, displayName, dependencies, restarts
├── src/                       # Backend module (TypeScript) — optional
│   └── {ModuleName}Module.ts  # Must export default, must end with Module.ts
├── langgraph/                 # Analysis graphs (Python) — optional
│   ├── graphs.json            # Graph registration fragment
│   └── {graph_name}/          # One directory per graph
├── data/                      # Database ingestion (Cypher/CSV) — optional
│   ├── *.cypher               # Executed alphabetically during installation
│   └── *.csv                  # Referenced via LOAD CSV in Cypher scripts
├── frontend/                  # Vue UI components — optional
│   ├── components/            # Source components
│   ├── bundle.js              # Built bundle (what ships)
│   └── frontend-manifest.json # Required next to bundle.js
├── package.json               # build:package runs the shared root scripts/package-module.js
└── tsconfig.json              # Only if backend module exists
```

## Base Classes

All base classes are in `@dethernety/dt-module` (`packages/dt-module/`). Constructor signature: `(driver: any, logger: Logger)`.

| Base Class | Storage | Policy Engine | Use Case |
|-----------|---------|---------------|----------|
| `DtFileOpaModule` | File system | Rego (in-process, Regorus WASM) | Policy-evaluating modules (default); Studio-generated `data/` tree |
| `DtLgModule` | LangGraph | — | AI analysis via LangGraph server |

## Development Workflow

```bash
# 1. Build the module
cd modules/{module-name}
pnpm build

# 2. Copy to custom_modules for local testing
cp -r dist/{module-name}/ ../apps/dt-ws/custom_modules/{module-name}/

# 3. Start the backend (loads modules from custom_modules/ at startup)
cd ../apps/dt-ws && pnpm dev

# 4. Verify module loaded via GraphQL (http://localhost:3003/graphql)
#    query { modules { name version } }
#    query { componentClasses { id name type category } }
```

## Packaging for Distribution

```bash
# Build and create tar.gz package
pnpm build          # tsc (+ frontend vite build, if any) + scripts/package-module.js
                    # Output: dist/{name}-{version}.tar.gz
```

The shared `scripts/package-module.js` packaging script auto-detects and includes all components (dethernety/, langgraph/, data/, frontend/). From frontend/ it ships only `bundle.js` and `frontend-manifest.json`, and refuses to package when either is missing. `mitre-frameworks` packages with its own `scripts/package.sh` instead.

## Key Patterns

- **Entry point**: main file must end with `Module.js` and have a default export
- **Data-ingestion modules**: ship `.cypher`/`.csv` files under a top-level `data/` directory, executed at install (see `mitre-frameworks`)
- **Class definitions**: the platform ingests each module's class metadata into the graph at load
- **Rego policies**: shipped as `policies.rego` in each class directory, evaluated in-process (one Regorus WASM engine per class); registered eagerly at module load and freed on module reload/dispose — no external policy server
- **Analysis config**: `DtLgModule` uses `LgAnalysisConfig` to define graph names, types, and input builders
- **Frontend bundles**: Vite-compiled single `bundle.js` with Vue runtime shimmed to avoid host conflicts; it needs its `frontend-manifest.json` (component keys, `hostApi` range), and a frontend without a valid manifest is not loaded. Templates use the host's Vuetify 4 (`hostApi` `{ "min": 2, "max": 2 }`): select slots' `item` is the raw item, MD3 text classes (`text-title-large`, `text-body-small`, …), elevation 0–5, and utility classes are not `!important` (any unlayered module CSS overrides them, so don't set a property a utility on the same element sets); see `docs/architecture/frontend/LLD/MODULE_SYSTEM.md#host-vuetify`

## Testing

- Verify module registration: `query { modules { name version } }`
- Verify class registration: `query { componentClasses { id name type } }`
- Test exposure evaluation: create a component instance, set attributes, check exposures
- Test analysis (DtLgModule): requires `LANGGRAPH_API_URL` pointing to a running graph server

## Reference Documentation

| Document | Path |
|----------|------|
| Module system overview | `docs/architecture/modules/README.md` |
| DTModule interface | `docs/architecture/modules/DT_MODULE_INTERFACE.md` |
| Base classes | `docs/architecture/modules/BASE_CLASSES.md` |
| Utility classes | `docs/architecture/modules/UTILITY_CLASSES.md` |
| Development guide | `docs/architecture/modules/DEVELOPMENT_GUIDE.md` |
| Package design | `docs/architecture/modules/MODULE_PACKAGE_DESIGN.md` |
