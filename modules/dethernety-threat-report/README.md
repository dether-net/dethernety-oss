# dethernety-threat-report

Query-based threat reporting over an existing threat model. A **pure `DTModule`** —
no threat-modelling classes, no policies, no AI/LangGraph analysis. It mounts
entirely through the platform's native analysis lifecycle, with **no changes to
`dt-ui` / `dt-ws` / `dt-core`**.

Running the report computes a **point-in-time snapshot** of the model and persists
it on the standing `Analysis` node; opening the results renders a single Vue
application over that snapshot. The application presents six analyst-facing
surfaces — a **Posture Summary** roll-up, a **Coverage & Gaps** MITRE ATT&CK
matrix, **Reachability** flow-route analysis, **Boundary Crossings** (structural
membranes + a declared-zone data-flow policy check), the
**Residual Risk** findings ledger, and a per-element **Component Profile**
drill-down. The report is engineered to under-claim: at every step it prefers an
honest gap to a flattering aggregate (no single risk score, no coverage
percentage, dispositioned findings never silently dropped).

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
  which the Reachability view computes with in the browser.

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
as warning flags on the scope banner and in both exports; the ledger still lists
every element's findings. See
[`backend.md`](../../docs/architecture/dethernety-threat-report/backend.md#reading-the-model)
and the graph tools
[query contract](../../docs/architecture/dethernety-graph-tools/query-contract.md#the-model-read).

## Reachability: flow routes, never attack paths

The Reachability view computes with dt-core's **graph-routes engine**
(`@dethernety/dt-core/graph-routes`) over the snapshot, under a step budget, and
keeps the report's own posture, labels and set-apart rules. Its wording rests on
the **basis rule**: these are flow routes, never attack paths — a hop count is
proximity, never effort or likelihood; route order is not likelihood; no route is
never "segmented" or "safe"; a route beyond the hop cap and a computation the
budget stopped ("not computed") are never "no route"; a choke point severs modeled
routes only. Pick two lists the 25 shortest routes within 6 hops; parallel flows
between two components are one hop. Crown-jewel reachability computes the threats
on the routes to each jewel under a budget of its own: when it runs out, which
jewels are reachable and how far still stand, and those threats read "not
computed", never "none". See
[Principle 6](../../docs/architecture/dethernety-threat-report/design-principles.md#principle-6--flow-routes-never-attack-paths)
and
[`frontend.md`](../../docs/architecture/dethernety-threat-report/frontend.md#the-reachability-engine).

## Snapshot model

The report renders over a persisted snapshot, not a live query of the model, so
its surfaces are internally consistent (every view reflects the same
as-of-generation state). A cheap structural `threatReportFingerprint` query lets
the frontend detect when the underlying model has changed since a snapshot was
generated and surface a staleness banner — re-running the report refreshes it.

Since 2.2.0 the snapshot also freezes **who runs each component and boundary**:
what is declared and how it was decided, the product, the hosting boundary with its
own declaration, and the number of components drawn directly in a boundary declared
as a vendor's. The version is not read. The Component Profile, the exposure detail
and the HTML export show these facts, and the JSON export carries them. A report from
before 2.2.0 asks to be recreated. See
[`data-model.md`](../../docs/architecture/dethernety-threat-report/data-model.md#the-operation-block).

A report generated before 2.6.0 has no stand-in facts and no read gaps: it marks
no stand-in until it is recreated, and its flows that do not join two different
components are flagged as unseen by reachability until it is regenerated. An unchanged model keeps its fingerprint across
the upgrade, except that a model with a flow that has several sources or targets
reads stale once; recreating the report clears it.

Since 2.7.0 a finding about data its element holds (one the platform marks
`heldData`) carries the data items it is about that the element handles. The
Residual Risk table, the Component Profile, the Posture Summary and the HTML export
name them under the finding's name, the exposure detail lists them all, and the JSON
export carries them. Such a finding offers no Customize. Any other finding is stored
as before. A model with no such finding keeps its fingerprint across the upgrade; a
model with one reads stale once, and recreating the report shows the items. See
[`data-model.md`](../../docs/architecture/dethernety-threat-report/data-model.md).

The richer **Coverage & Gaps** facts come from the sibling
[`dethernety-coverage-tools`](../dethernety-coverage-tools/) module (a manifest
dependency), fetched live and joined to the snapshot ledger by exposure id. When
that module is not deployed, the coverage surface degrades gracefully — the rest of
the report is unaffected and no coverage grid is fabricated.

Version 2.x of this module needs `dethernety-coverage-tools` 2.x, which emits each
technique's tactics as `{ id, name, order }` objects (1.x emitted bare tactic
names). The manifest dependency is name-only and the installer does not check its
version, so upgrade the two modules together. Against 1.x facts, the Coverage &
Gaps matrix shows an "incompatible: upgrade both modules together" message instead
of a grid.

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
