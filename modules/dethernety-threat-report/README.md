# dethernety-threat-report

Query-based threat reporting over an existing threat model. A **pure `DTModule`** —
no threat-modelling classes, no policies, no AI/LangGraph analysis. It mounts
entirely through the platform's native analysis lifecycle, with **no changes to
`dt-ui` / `dt-ws` / `dt-core`**.

Running the report computes a **point-in-time snapshot** of the model and persists
it on the standing `Analysis` node; opening the results renders a single Vue
application over that snapshot, in five tabs:

- **Start here** — where the model stands, and the places to look at first;
- **Exposures** — every exposure, open or set aside, and the decision on it;
- **Routes** — how crown jewels can be reached, how two components are connected,
  what one component can reach;
- **Zone rules** — the data flows that break the zones the operator declared;
- **Techniques** — the MITRE ATT&CK techniques the open exposures name, and what is
  recorded against them.

A window over the tabs shows one element. The report can be exported as a printed
report (HTML) and as data (JSON). It is built to under-claim: at every step it
prefers an honest gap to a flattering aggregate (no total risk score, no coverage
percentage, and an exposure that was set aside is never silently dropped).

For the full architecture, see
[`docs/architecture/dethernety-threat-report/`](../../docs/architecture/dethernety-threat-report/README.md).

## How it mounts

The report is modelled as a **non-AI analysis class** (`type: 'model_analysis'`,
so it appears in a model's **Analysis** tab → **New Analysis** menu). The user
creates an instance and runs it; "run" computes a snapshot and persists it on the
standing `Analysis` node, and opening the results renders this module's Vue
component.

- **Backend** (`src/DethernetyThreatReportModule.ts`):
  - `getMetadata().analysisClasses` — declares the "Threat Report" analysis class.
  - `runAnalysis(...)` — reads the model in one read transaction, computes the
    report, and atomically `SET`s the snapshot (`+ generatedAt + fingerprint`) on
    the `Analysis` node. A read failure, or a model over a read cap, fails the run
    before anything is written, so the previous report is kept.
  - `getAnalysisStatus(...)` — returns a static `idle` (the report is not a
    long-running run; this keeps the "Results" action enabled), whether a
    snapshot exists, and its generation time as `updatedAt`.
  - `onModelDeleted(...)` — deletes this module's analyses (and their snapshots)
    among the deleted model's, on the platform's delete transaction.
  - `getDocument(...)` — reads the snapshot back, keyed under the frontend
    component key so the analysis-results page resolves and renders it.
  - `getSchemaExtension()` / `getResolvers()` — a cheap `threatReportFingerprint`
    query (a live structural digest) for snapshot-staleness detection. Resolvers do
    **not** implement their own authz — the JWT guard + session scoping own that.
- **Frontend** (`frontend/`): Vite-bundled Vue; `frontend/index.js` registers the
  report component into the host `componentRegistry`. The compiled bundle must land
  at `frontend/bundle.js` (the path the platform serves it from) — the build copies
  it there in `build:frontend`. The bundle carries dt-core's graph-routes engine,
  which computes the routes in the browser. The rules are in `frontend/lib/`, the
  words in `frontend/lib/strings.js`.

## Reading the model

Since 2.6.0 the report reads a model's structure through dt-core's **shared model
read** (`@dethernety/dt-core/graph-read`), the same read the graph tools use, and
keys every other read by the ids it returns. All reads of a run share one read
transaction, through a runner that refuses any statement the report and the shared
read do not declare. Each read is capped:

| Read | Cap |
|------|-----|
| Components | 5000 |
| Security boundaries | 2000 (nesting followed to 50 levels) |
| Data flows | 10000 |
| Hidden Edge flows | 2000 |
| Data items | 10000 |

A model over a cap fails the run with "The model is too large for the threat
report: … The previous report is kept." and its stored report reads stale.

The snapshot's model graph is the read's fold: one value by a fixed rule (the
lowest id; a boundary's parent among those one level up) where the model holds
several, each flow kept only with exactly one
source and one target, and the stand-in facts (`representedModelId`,
`underStandIn`). What it leaves out is counted in `modelGraph.readGaps` and shown
in the header, over every tab, and in both exports; **Exposures** still lists every
element's exposures. See
[`backend.md`](../../docs/architecture/dethernety-threat-report/backend.md#reading-the-model)
and the graph tools
[query contract](../../docs/architecture/dethernety-graph-tools/query-contract.md#the-model-read).

## Routes: flow routes, never attack paths

**Routes** computes with dt-core's **graph-routes engine**
(`@dethernety/dt-core/graph-routes`) over the snapshot, under a step budget. Its
wording rests on the **basis rule**: these are flow routes, never attack paths. A
number of steps is proximity, never effort or likelihood. The order of routes is
not likelihood. No route is never "segmented" or "safe". A route longer than the
cap, and a computation the budget stopped, are never "no route". What every route
passes is about drawn routes only. Between two components it lists the 25 shortest
routes of up to 6 steps; parallel flows between two components are one step. See
[Principle 6](../../docs/architecture/dethernety-threat-report/design-principles.md#principle-6--flow-routes-never-attack-paths)
and
[`frontend.md`](../../docs/architecture/dethernety-threat-report/frontend.md#the-routes-engine).

## Snapshot model

The report renders over a persisted snapshot, not a live query of the model, so
its tabs agree with each other: all of them show the model as it was when the
report was made. A cheap structural `threatReportFingerprint` query lets the
frontend detect that the model changed since, and the header says so; **Recreate**
refreshes the report. A decision made in the report shows at once and is counted
under the header. Exporting waits until the report is made again.

Since 2.2.0 the snapshot also freezes **who runs each component and boundary**:
what is declared and how it was decided, the product, the hosting boundary with its
own declaration, and the number of components drawn directly in a boundary declared
as a vendor's. The version is not read. The element window, the exposure details
and the printed report show these facts, and the data export carries them. A report from
before 2.2.0 asks to be recreated. See
[`data-model.md`](../../docs/architecture/dethernety-threat-report/data-model.md#the-operation-block).

A report generated before 2.6.0 has no stand-in facts and no read gaps: it marks
no stand-in until it is recreated, and its flows that do not join two different
components are flagged as missing from the routes until it is regenerated. An unchanged model keeps its fingerprint across
the upgrade, except that a model with a flow that has several sources or targets
reads stale once; recreating the report clears it.

Since 2.7.0 a finding about data its element holds (one the platform marks
`heldData`) carries the data items it is about that the element handles. The
exposure details list them all, the printed report names them beside the element, and
the data export carries them. Such a finding offers no Customize. Any other finding is stored
as before. A model with no such finding keeps its fingerprint across the upgrade; a
model with one reads stale once, and recreating the report shows the items. See
[`data-model.md`](../../docs/architecture/dethernety-threat-report/data-model.md).

The facts behind **Techniques** come from the sibling
[`dethernety-coverage-tools`](../dethernety-coverage-tools/) module (a manifest
dependency), fetched live and joined to the snapshot ledger by exposure id. The
parent and the mitigations of each technique come from the platform's own MITRE
data. When the module is not deployed, or a read fails, the tab says so, the rest of
the report is unaffected, and no table is made up.

Version 2.x of this module needs `dethernety-coverage-tools` 2.x, which emits each
technique's tactics as `{ id, name, order }` objects (1.x emitted bare tactic
names). The manifest dependency is name-only and the installer does not check its
version, so upgrade the two modules together. Against 1.x facts, the
**Techniques** tab says that the installed module is too old and that version 2 or
later is needed.

The printed report needs the platform's report kit (version 1 or later). Without
it, that export fails and the report says so.

## Documentation

| Area | Document |
|------|----------|
| Overview + doc index | [`docs/architecture/dethernety-threat-report/README.md`](../../docs/architecture/dethernety-threat-report/README.md) |
| System overview & snapshot lifecycle | [`architecture.md`](../../docs/architecture/dethernety-threat-report/architecture.md) |
| Backend module | [`backend.md`](../../docs/architecture/dethernety-threat-report/backend.md) |
| Frontend application | [`frontend.md`](../../docs/architecture/dethernety-threat-report/frontend.md) |
| Data contracts | [`data-model.md`](../../docs/architecture/dethernety-threat-report/data-model.md) |
| Design & honesty principles | [`design-principles.md`](../../docs/architecture/dethernety-threat-report/design-principles.md) |

## Build

```bash
pnpm --filter dethernety-threat-report build
```

Runs `build:ts` → `build:frontend` (vite, whose `no-apollo-client` plugin fails the
build on any `@apollo/` import; then `check-bundle.mjs`, which fails the build when
the bundle lacks the graph-routes engine; then copy `dist/bundle.js` → `bundle.js`) →
`build:package` (the shared `scripts/package-module.js`, which co-locates
`frontend/` with the compiled backend under `dist/dethernety/dethernety-threat-report/`).
