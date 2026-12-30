# Threat Report

The **Dethernety Threat Report** is a read-only reporting module over an existing threat model. It mounts through the platform's native analysis lifecycle, with no `dt-ui`, `dt-ws` or `dt-core` changes. When an analyst runs it, it computes a point-in-time **snapshot** of the model and stores it on the standing `Analysis` node. Opening the results renders one Vue application over that snapshot, in five tabs:

| Tab | What it answers |
|---|---|
| **Start here** | Where the model stands, and which places to look at first |
| **Exposures** | Every exposure, open or set aside, with its details and the decision on it |
| **Routes** | How a crown jewel can be reached, how two components are connected, what one component can reach |
| **Zone rules** | Which data flows break the zones the operator declared |
| **Techniques** | Which MITRE ATT&CK techniques the open exposures name, and what is recorded against them |

An **element window** over the tabs shows one component, data flow, boundary or data item. The report can be exported as a printed report (HTML) and as data (JSON). It is built to under-claim: at every step it prefers an honest gap to a flattering aggregate.

Start with [`architecture.md`](./architecture.md) for the system overview and the snapshot lifecycle, then go to the deeper documents below.

## Documentation map

| Document | What it covers |
|---|---|
| [`architecture.md`](./architecture.md) | System overview: what the module is, the snapshot lifecycle end to end, the backend/frontend split, and the pure-compute pattern. The orientation layer. |
| [`backend.md`](./backend.md) | The server-side module: how it mounts, how it reads the model (dt-core's shared model read, its caps, one read transaction), the atomic snapshot write, the live fingerprint query, and database portability. |
| [`frontend.md`](./frontend.md) | The Vue application: host integration, the layers, data flow, state and navigation, each tab, the element window and the map, the routes engine, decisions, and the exports. |
| [`data-model.md`](./data-model.md) | The field-level data contracts: the `SnapshotDoc`, the ledger, the model graph, the graded coverage payload, ATT&CK's notes, and the join keys that tie them together. |
| [`design-principles.md`](./design-principles.md) | Why the report is built to under-claim: the honesty and accuracy contracts, mapped to the code. |

## Module at a glance

**What it is**

- A pure `DTModule` implementing the analysis interface directly: one backend TypeScript class plus one Vite-bundled Vue application.
- A point-in-time snapshot generator and a viewer over that snapshot.
- Self-contained: it appears in a model's **Analysis** tab with no platform code edits.

**What it is not**

- Not a modeling module: it contributes no component, control, exposure or policy classes, and runs no AI or policy evaluation.
- Not a live dashboard: what it shows of the model comes from the stored snapshot, never from a live query of the model graph.
- Not a writer: it has no mutation of its own. A decision on an exposure goes through the host's own services.

**The basis rule**

The report shows **flow routes, never attack paths**, and every word on routes rests on that. A number of steps is proximity, never effort or likelihood. The order of routes is not likelihood. No route is never "segmented" or "safe". A route longer than the cap, or a computation that was not finished, is never "no route". What every route passes is about drawn routes only. See [Principle 6](./design-principles.md#principle-6--flow-routes-never-attack-paths).

**Shared dt-core code**

The report reads the model through `dt-core`'s **shared model read** (`@dethernety/dt-core/graph-read`) and computes routes in the browser with `dt-core`'s **graph-routes engine** (`@dethernety/dt-core/graph-routes`), the same read and engine the graph tools answer with. Their rules and caps are documented once, in the graph tools [query contract](../dethernety-graph-tools/query-contract.md). A model over a read cap fails the run and keeps the previous report. What the read leaves out is counted in the snapshot and said in the header, over every tab.

**What it reads live**

- **Graded coverage facts** from the sibling [`dethernety-coverage-tools`](../dethernety-coverage-tools/README.md) module, joined to the snapshot by exposure id. **Techniques** and the technique names in **Exposures** need them. That module is a manifest dependency, so installing the threat report installs it too. When it is absent, too old, or its read fails, **Techniques** says which, and the other tabs stay as they are.
- **ATT&CK's own notes** on those techniques (parent technique and mitigations), from the platform's MITRE data.
- **The structural fingerprint** of the model, to tell whether it changed since.

## Module source

The implementation lives at [`modules/dethernety-threat-report/`](../../../modules/dethernety-threat-report/): the backend class under `src/`, the Vue application and its libraries under `frontend/`.

## Related documentation

| Document | Description |
|---|---|
| [`../dethernety-coverage-tools/README.md`](../dethernety-coverage-tools/README.md) | The sibling module that produces the graded MITRE coverage facts |
| [Graph tools](../dethernety-graph-tools/README.md) | The module that answers the same engine over the same read as GraphQL queries |
| [Graph tools query contract](../dethernety-graph-tools/query-contract.md) | The shared model read and the graph-routes engine: caps, fold rules, routes, outcomes and choke points |
| [Hidden edges in the report](./frontend.md#hidden-edges-in-the-report) | How the report treats an accepted hidden edge: part of the routes and marked there, left out of the zone rules, and its `Inferred Path` findings set apart from every total (the platform-wide rule is in the [hidden-edges analysis contract](../dethernety-hidden-edges/analysis-contract.md)) |
| [Module System Overview](../modules/README.md) | How modules load, register, and route through the platform |
| [Platform Architecture](../README.md) | The graph-native platform overview |
| [Glossary](../../GLOSSARY.md) | Platform-wide terminology |
