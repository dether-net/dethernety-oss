# Threat Report

The **Dethernety Threat Report** is a pure, read-only reporting module layered over an existing threat model. It mounts through the platform's native analysis lifecycle — no `dt-ui`, `dt-ws`, or `dt-core` changes — and computes a point-in-time **snapshot** of the model when an analyst runs it, persisting that snapshot on the standing `Analysis` node. Opening the results renders a single Vue application over that snapshot, presenting six analyst-facing surfaces: a posture roll-up, a MITRE ATT&CK coverage matrix, flow-route reachability, boundary crossings layered with a declared-zone data-flow policy, the residual-risk findings ledger, and a per-element drill-down. The report is engineered to under-claim: at every step it prefers an honest gap to a flattering aggregate.

Start with [`architecture.md`](./architecture.md) for the system overview and the snapshot lifecycle, then descend into the deeper documents below.

## Documentation map

| Document | What it covers |
|---|---|
| [`architecture.md`](./architecture.md) | System overview — what the module is, the snapshot lifecycle end to end, the backend/frontend split, and the pure-compute pattern. The orientation layer. |
| [`backend.md`](./backend.md) | The server-side module: how it mounts, how it reads the model (dt-core's shared model read, its caps, one read transaction), the atomic snapshot write, the live fingerprint query, and database portability. |
| [`frontend.md`](./frontend.md) | The Vue application: host integration, the pure-library / thin-component layering, each surface, the in-component navigation model, and export. |
| [`data-model.md`](./data-model.md) | The field-level data contracts — the `SnapshotDoc`, the ledger, the model graph, the graded coverage payload, and the join keys that tie them together. |
| [`design-principles.md`](./design-principles.md) | Why the report is built to under-claim — the honesty and accuracy contracts each surface enforces, mapped to the code. |

## Module at a glance

**What it is**

- A pure `DTModule` implementing the analysis interface directly — one backend TypeScript class plus one Vite-bundled Vue application.
- A point-in-time snapshot generator and a thin viewer over that snapshot.
- Self-contained: it appears in a model's **Analysis** tab with no platform code edits.

**What it is not**

- Not a modeling module — it contributes no component, control, exposure, or policy classes, and runs no AI or policy evaluation.
- Not a live dashboard — it never live-queries the model graph to draw its surfaces; everything renders from the persisted snapshot.
- Not a writer — it owns no disposition or mutation path; triage is routed back to the host's own dialog.

**The basis rule**

The **Reachability** view reports **flow routes, never attack paths**, and every word it shows rests on that: a hop count is proximity, never effort or likelihood; route order is not likelihood; no route is never "segmented" or "safe"; a route beyond the hop cap, or a computation that was not finished, is never "no route"; a choke point severs modeled routes only. See [Principle 6](./design-principles.md#principle-6--flow-routes-never-attack-paths).

**Shared dt-core code**

The report reads the model through `dt-core`'s **shared model read** (`@dethernety/dt-core/graph-read`) and computes reachability in the browser with `dt-core`'s **graph-routes engine** (`@dethernety/dt-core/graph-routes`) — the same read and engine the graph tools answer with. Their rules and caps are documented once, in the graph tools [query contract](../dethernety-graph-tools/query-contract.md). A model over a read cap fails the run and keeps the previous report; what the read leaves out is counted in the snapshot and flagged on the scope banner.

**Key dependency**

The **Coverage & Gaps** surface is enriched by graded MITRE coverage facts from the sibling [`dethernety-coverage-tools`](../dethernety-coverage-tools/README.md) module, fetched live and joined to the snapshot ledger by exposure id. That module is a manifest dependency, so installing the threat report installs it too. When it is absent, the coverage surface degrades gracefully — the report renders without it and never fabricates a coverage grid.

## Module source

The implementation lives at [`modules/dethernety-threat-report/`](../../../modules/dethernety-threat-report/) — the backend class under `src/`, the Vue application and its pure compute libraries under `frontend/`.

## Related documentation

| Document | Description |
|---|---|
| [`../dethernety-coverage-tools/README.md`](../dethernety-coverage-tools/README.md) | The sibling module that produces the graded MITRE coverage facts |
| [Graph tools](../dethernety-graph-tools/README.md) | The module that answers the same engine over the same read as GraphQL queries |
| [Graph tools query contract](../dethernety-graph-tools/query-contract.md) | The shared model read and the graph-routes engine: caps, fold rules, routes, outcomes and choke points |
| [Hidden edges in the report](./frontend.md#hidden-edges-in-the-report) | How the report treats an accepted hidden edge: included and labelled in reachability, left out of boundary crossings and zoning, and its `Inferred Path` findings set apart from every total (the platform-wide rule is in the [hidden-edges analysis contract](../dethernety-hidden-edges/analysis-contract.md)) |
| [Module System Overview](../modules/README.md) | How modules load, register, and route through the platform |
| [Platform Architecture](../README.md) | The graph-native platform overview |
| [Glossary](../../GLOSSARY.md) | Platform-wide terminology |
