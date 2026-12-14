# Dethernety Graph Tools

Dethernety Graph Tools is a backend [`DTModule`](../modules/DT_MODULE_INTERFACE.md) that answers three graph questions about one threat model: **`reach`** (which components can be reached from a set of origins, forward or backward), **`routes`** (the k shortest routes from origins to targets) and **`chokePoints`** (the components every route to a target passes). It reads the model's structure through dt-core's shared model read, runs dt-core's graph-routes engine over it, and answers in JSON. It never writes the model.

The threat report's Reachability view computes with the same engine over the same read, so a route the module returns and a route the report shows rest on the same rules.

**What this document covers:** what the module is and is not, its four fields, the three ways to call it, the bounds of a call, how it loads, how to build and test it, its known limits, and a map to the rest of this documentation set.

---

## Module at a glance

| | |
|---|---|
| **Kind** | A plain `DTModule`: no classes, no policies, no frontend |
| **Surface** | Four read-only GraphQL query fields: `graphReach`, `graphRoutes`, `graphChokePoints`, `graphToolsInfo` |
| **Output** | A JSON-encoded answer of **query contract 1**, or an in-band refusal |
| **Engine** | dt-core's `@dethernety/dt-core/graph-routes`, and the model read `@dethernety/dt-core/graph-read`, both taken from the platform's dt-core at run time |
| **Data access** | One read transaction per call, running only the shared read's declared Cypher |
| **Authorization** | None of its own: the platform's authentication and per-session database scoping own access |
| **Database** | Bolt/Cypher, portable across Neo4j and Memgraph |

### What it is

- **A read-only query surface.** It reads in a read session and a read transaction, and its runner refuses any Cypher the shared read does not declare.
- **The engine behind a contract.** Every rule of the answer (arguments, outcomes, caps, fingerprint, refusals) is in the [query contract](./query-contract.md). This module implements it; the contract is the source of truth.
- **Bounded.** Every read has a cap, the computation runs under a 25 s deadline, the answer stays under 1 MiB, and each caller has at most one call in flight.

### What it is not

- **Not an attack-path tool.** A route is a chain of modeled flows. The contract's [rules for every consumer](./query-contract.md#rules-for-every-consumer) say what a route, a hop count or a choke point does not mean.
- **Not a cache.** Every call reads the model again.
- **Not a writer.** It has no mutation and adds no class.

---

## The four fields

```graphql
extend type Query {
  graphReach(modelId: ID!, args: String!): String
  graphRoutes(modelId: ID!, args: String!): String
  graphChokePoints(modelId: ID!, args: String!): String
  graphToolsInfo: String
}
```

`args` is a JSON string; the answer is a JSON string. `graphToolsInfo` answers `{ "contract": 1, "moduleVersion": "…" }` and reads nothing. Refusals (`model_not_found`, `bad_argument`, `unknown_element`, `model_too_large`, `busy`, `deadline`, `answer_too_large`) come back in the same string, because the platform replaces an error a module throws with one generic code in production. The fields, arguments, answers and refusals are documented in [query-contract.md](./query-contract.md).

---

## How to call it

### GraphQL

Send each field in its own operation, with the model id and `args` as variables:

```graphql
query GraphRoutes($modelId: ID!, $args: String!) {
  graphRoutes(modelId: $modelId, args: $args)
}
```

```json
{ "modelId": "…", "args": "{\"contract\":1,\"origins\":{\"kind\":\"external\"},\"targets\":{\"kind\":\"jewels\"},\"k\":3}" }
```

A raw GraphQL client parses the answer and applies the contract's [client validation](./query-contract.md#client-validation) itself.

### dt-core: `DtGraphTools`

`DtGraphTools` is the TypeScript client. It sends one field per operation without the cache, validates every answer, and resolves to a status union instead of throwing:

```typescript
import { DtGraphTools } from '@dethernety/dt-core'

const tools = new DtGraphTools(apolloClient)
const out = await tools.routes(modelId, { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, k: 3 })

if (out.status === 'ok') {
  // out.result is a validated RoutesResult
} else if (out.status === 'refused') {
  // out.code, out.detail?, out.ids?; 'bad_answer' when the answer failed validation
} else {
  // 'module_not_loaded': the platform has no graph-tools fields
  // 'incompatible': the module answers in another contract
}
```

When the module is absent, a call resolves to `{ status: 'module_not_loaded' }`; it does not throw. Transport errors and `UNAUTHENTICATED` still throw, as with other dt-core classes. `available()` asks only `graphToolsInfo`. The class is documented in [GRAPHQL_OPERATIONS.md](../dt-core/GRAPHQL_OPERATIONS.md#dtgraphtools) and specified in the contract, [The client: `DtGraphTools`](./query-contract.md#the-client-dtgraphtools).

### A module bundle: `utils.dtGraphTools`

dt-ui hands module bundles a `DtGraphTools` on the host context, built on the host's authenticated Apollo client like the other dt-core accessors ([MODULE_SYSTEM.md](../frontend/LLD/MODULE_SYSTEM.md)). A bundle running on a host older than the accessor finds `utils.dtGraphTools` undefined, so a bundle checks for it before use:

```javascript
const tools = useHostContext().utils.dtGraphTools
if (!tools) return showUnavailable()
const out = await tools.reach(modelId, { contract: 1, origins: { kind: 'external' } })
if (out.status !== 'ok') return showUnavailable(out)
```

---

## Bounds

| Bound | Value | Where | When it applies |
|---|---|---|---|
| Model id length | 1 to 128 characters | `MODEL_ID_MAX` in `src/bounds.ts` | Checked first; anything else is `model_not_found` |
| `args` size | 128 KiB, in UTF-8 bytes | `ARGS_MAX_BYTES` | Checked before `args` is parsed; over it is `bad_argument` (`args`) |
| One call in flight per caller | — | `inFlight` in the module | A second graph query by the same caller is `busy`. The caller is the token's `sub`; `graphToolsInfo` is not guarded |
| Read caps | components 5000, boundaries 2000, flows 10000, Hidden Edge flows 2000, crown-jewel exposure counts 5000 | dt-core's `READ_CAPS` | One row over a cap is `model_too_large`, naming the read |
| Deadline | 25 s | `DEADLINE_MS` | Bounds the read (as the transaction timeout and between reads) and the computation. The platform's own resolver timeout is 30 s |
| Answer size | 1 MiB, in UTF-16 code units, with 4 KiB left free when routes are listed | `ANSWER_MAX`, `ANSWER_MARGIN` | Routes past the budget are not listed; a fixed part over the cap is `answer_too_large` |

What each bound means to a client, and the full list of caps and defaults, are in the contract's [Caps and defaults](./query-contract.md#caps-and-defaults) and [`busy`](./query-contract.md#busy).

---

## Loading

The module compiles to CommonJS; the engine and the read are ES modules. It imports them with a native dynamic `import()` from the platform's own dt-core (`src/load.ts`), so the module carries no copy of the engine. The import runs once and is cached; a failed import is not cached, so a later probe tries again.

The import is probed when the platform loads the module (`getMetadata`) and when it asks for the schema (`getSchemaExtension`). Each checks that both subpaths export what the module uses. If they do not, both calls throw and the module adds no fields to the schema. Clients then see `module_not_loaded`.

The manifest declares `compatibility.dtModule` and no module dependencies.

---

## Build and test

```bash
cd modules/dethernety-graph-tools

pnpm build          # tsc compile + package into dist/{name}-{version}.tar.gz
pnpm test           # unit suites and golden answers; no database
pnpm test:package   # after pnpm build: load the packaged tarball as the platform does and answer one query
pnpm test:e2e       # database suites: Memgraph by default, Neo4j with DT_TEST_ENGINE=neo4j
```

**Unit suites** (`__tests__/*.test.ts`) run the module over a fake driver: arguments, answers, refusals, the busy guard, the deadline at each stage (including Neo4j's and Memgraph's transaction-timeout errors), faults and what is logged, and the load probe.

**Golden answers** live under `__tests__/__snapshots__/contract1/`: one file per query (`reach`, `reach-backward`, `routes`, `chokePoints`) and one per refusal. Each answer is validated with dt-core's `validateAnswer` before it is compared. A client can check its parser against these files; a change to any of them is a change to what the module answers.

**The package check** (`test/load-package.cjs`) extracts the built tarball outside the package, resolves dt-core from a `node_modules` beside it, and runs the load probe and one `reach` through the native import.

**Database suites** (`test/*.e2e.spec.ts`) start one container per file, one file at a time: `memgraph/memgraph-mage`, or `neo4j:5.26-community` with `DT_TEST_ENGINE=neo4j` (any other value is refused). They cover the shared read against hand-written expected graphs, the threat report's snapshot through its adapter, each read cap at and one over the cap, read-only access, the real transaction-timeout error, the golden answers through the real read, and, on Memgraph, the query plans.

Where containers cannot run, the suites use an external test database instead (`test/memgraph-container.ts`):

- `MEMGRAPH_TEST_URI` names a test Memgraph; with `DT_TEST_ENGINE=neo4j`, `NEO4J_TEST_URI` names a test Neo4j. Setting only the other engine's variable is refused.
- The URI must be a plain `bolt://host:port`, not on port 7687, and listed exactly in `DT_TEST_EXTERNAL_WIPE` (comma-separated), because every suite wipes it.
- The server must identify itself as a test database, and only one test worker may use it.
- `@dethernety/dt-module` must be built first: the guard is `@dethernety/dt-module/test-database`.

The guard's full rules are in [Running the suites against an external test database](../backend/LLD/ARCHITECTURE.md#4-running-the-suites-against-an-external-test-database).

---

## Known limits

- **The threat report and the module can run different engine copies.** The module imports the engine from the platform's dt-core at run time. The threat report's frontend carries the engine copy it was built with, bundled into its `bundle.js`. After a platform upgrade that changes the engine, without a rebuilt report, the two can give different results for the same model, and the module's `rg1` fingerprint then vouches for the module's engine only, not for what the report shows. The report computes no `rg1` fingerprint of its own.
- **The platform's resolver timeout does not stop the read.** dt-ws answers a module resolver call with `MODULE_RESOLVER_TIMEOUT` after 30 s (`MODULE_RESOLVER_TIMEOUT_MS` in `SchemaService`, see [Timeout behavior](../backend/LLD/MODULE_CUSTOM_RESOLVERS.md#timeout-behavior----known-limitation)), but the module's call goes on until its read and computation end. The caller's busy slot stays held until then, so a caller's calls do not pile up.
- **Callers without a `sub` share one slot.** The busy guard keys on the token's `sub`. Every caller whose token has none, including every caller when authentication is off, shares the one `anonymous` slot.
- **The deadline does not bound the wait for a connection.** The deadline becomes the read transaction's timeout, which starts on the server. The driver's wait for a connection from a saturated pool comes before it, bounded only by the driver's acquisition timeout, so one caller's slot can be held past 25 s.

---

## Documentation map

| Document | What it covers |
|----------|----------------|
| **README.md** (this file) | Orientation, the fields, how to call them, bounds, loading, build and test, known limits |
| [architecture.md](./architecture.md) | The module's internals: the source files, the path of one call, the read, the engine, answer assembly, error mapping, and what triggers each refusal |
| [query-contract.md](./query-contract.md) | The normative contract: fields, arguments, answers, outcomes, caps, fingerprint, refusals, the `DtGraphTools` client and its validation, and the rules for every consumer |

---

## Source

The module source lives at [`modules/dethernety-graph-tools/`](../../../modules/dethernety-graph-tools/). The source files are listed in [architecture.md](./architecture.md#1-module-shape). The engine is [`packages/dt-core/src/dt-graph-routes/`](../../../packages/dt-core/src/dt-graph-routes/), the model read [`packages/dt-core/src/dt-graph-read/`](../../../packages/dt-core/src/dt-graph-read/), and the client [`packages/dt-core/src/dt-graph-tools/`](../../../packages/dt-core/src/dt-graph-tools/); see [dt-core's graph subpaths](../dt-core/README.md#graph-subpaths).

## Related documentation

| Topic | Document |
|-------|----------|
| The threat report, whose Reachability view runs on the same engine and read | [../dethernety-threat-report/README.md](../dethernety-threat-report/README.md) |
| What a flow of a Hidden Edge class is | [../dethernety-hidden-edges/analysis-contract.md](../dethernety-hidden-edges/analysis-contract.md) |
| The module interface | [../modules/DT_MODULE_INTERFACE.md](../modules/DT_MODULE_INTERFACE.md) |
