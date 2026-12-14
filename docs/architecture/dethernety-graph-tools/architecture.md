# Graph Tools — Architecture

Dethernety Graph Tools is a thin module around two pieces of dt-core: the shared model read (`@dethernety/dt-core/graph-read`) and the graph-routes engine (`@dethernety/dt-core/graph-routes`). The module checks the arguments, guards each caller, runs the read in one read transaction, runs the engine under a deadline, and assembles an answer under a size cap. This document explains how one call runs and why each step is shaped the way it is.

**What this document covers:** the module's source files; one call end to end; the argument checks; the busy guard; the read and its deadline; the computation; answer assembly; error mapping; and what triggers each refusal. What the answer means, field by field, is in [query-contract.md](./query-contract.md), which is normative. This document describes the implementation and does not restate the contract's rules.

---

## 1. Module shape

The module is a plain `DTModule` with no base class: it ships no classes, policies or frontend. It implements `getMetadata()`, `getSchemaExtension()` (the four fields) and `getResolvers(context)`, which captures the session's database name and maps each field to one call of `answer()`.

| File | Job |
|------|-----|
| `src/DethernetyGraphToolsModule.ts` | The module shell: metadata, schema extension, resolvers, the caller key and busy guard, the read session and transaction, the declared-read check, error mapping and logging |
| `src/args.ts` | The `args` rules: size before parsing, exact own keys, integer ranges, id pattern, defaults filled in. Returns the arguments as applied, or the key that broke a rule |
| `src/run.ts` | One query from checked arguments to answer: the read, spec resolution, the computation under the budget, per-target `not_computed`, and recognising a transaction timeout |
| `src/answer.ts` | Answer assembly: the fixed part, size measurement without serialising (`jsonLength`), routes listed into the remaining budget, the `rg1` fingerprint hash |
| `src/load.ts` | The native dynamic import of the two dt-core subpaths, checked and cached once |
| `src/bounds.ts` | The deadline, `args` size, model id length and answer caps, and the `Deadline` clock |
| `src/contract.ts` | The contract number, module name and version, and the in-band refusal shape |

The engine, the read, the caps on the read and the client validation all live in dt-core. The module holds no copy of them; see [Loading](./README.md#loading).

---

## 2. One call, end to end

```mermaid
flowchart TD
    A["graphReach / graphRoutes / graphChokePoints<br/>(modelId, args)"] --> B{"modelId a string<br/>of 1 to 128 characters?"}
    B -- no --> R1["refusal: model_not_found"]
    B -- yes --> C{"args pass the rules?"}
    C -- no --> R2["refusal: bad_argument (detail = key)"]
    C -- yes --> D{"this caller already<br/>has a call in flight?"}
    D -- yes --> R3["refusal: busy"]
    D -- no --> E["readRouteGraph: one read transaction,<br/>declared Cypher only, every read capped"]
    E -- "cap passed" --> R4["refusal: model_too_large (detail = read)"]
    E -- "deadline passed" --> R5["refusal: deadline"]
    E -- "no model" --> R1
    E --> F["project + resolveSpec (origins, targets)"]
    F -- "unknown id" --> R6["refusal: unknown_element"]
    F -- "set over its cap" --> R2
    F --> G["engine under the budget:<br/>reach, or routes / chokePoints per target"]
    G -- "reach: budget ran out" --> R5
    G --> H["answer assembly: fixed part measured,<br/>routes listed into what is left"]
    H -- "fixed part over 1 MiB" --> R7["refusal: answer_too_large"]
    H --> I["JSON answer"]
```

Every refusal is a value returned in the JSON string. Only a fault throws (see [Error mapping](#8-error-mapping)).

---

## 3. Arguments before any read

`answer()` checks the model id, then parses `args` (`parseArgs` in `src/args.ts`), before it touches the busy guard or the database. A malformed call therefore costs no slot and no read.

The `args` checks run in a fixed order, so a request that breaks several rules always gets the same `detail`: the size (by UTF-16 length first, then UTF-8 bytes, before `JSON.parse`), JSON and object shape, `contract`, unknown keys, `origins`, then the query's own keys. Repeated ids in a `nodes` spec are kept once each, in the order first given. The `detail` names a key, never a value.

Two checks need the model and run after the read, in the engine's `resolveSpec`: an id that is not a component of the model (`unknown_element`), and a resolved set over its cap (`bad_argument`). The platform's resolver wrapper runs before all of this: when authentication is required, it refuses a call without a verified user before the module sees it.

---

## 4. The busy guard

The module holds a set of caller keys with a call in flight. The key is `user:<sub>` from the verified token, or `anonymous` when there is no `sub`. A second call under a held key is refused `busy` at once. The key is removed in a `finally`, after a refusal, an answer or a fault alike.

The guard is per process and is this module's own. `graphToolsInfo` is not guarded: it reads nothing. What the guard means to a client is in the contract's [`busy`](./query-contract.md#busy); its limits are in [Known limits](./README.md#known-limits).

---

## 5. The read

The module opens a session with `defaultAccessMode: 'READ'` on the session's database and runs the shared read (`readRouteGraph`) inside one `executeRead`. Its runner allows only the Cypher texts in `GRAPH_READS`, compared as exact strings; any other text throws before it reaches the database. The platform hands modules the full driver, so read-only is this module's own discipline.

**The deadline reaches the read two ways:**

- **The transaction timeout.** `executeRead` gets `timeout` set to what is left of the 25 s deadline. The server ends a read that runs past it.
- **Between reads.** `readRouteGraph` gets the deadline and checks it before each read, throwing `ReadDeadlineExceeded`.

**A transaction timeout becomes the deadline.** Neo4j reports the timeout with a `TransactionTimedOut` code. Memgraph reports it as a `Memgraph.TransientError…` code with "transaction timeout" in the message. `executeRead` retries a transient error, so a Memgraph timeout would be retried past the deadline. The runner therefore recognises the timeout inside the transaction (`isTransactionTimeout` in `src/run.ts`) and throws `ReadDeadlineExceeded`, which the driver does not retry. Any other Memgraph error stays a fault.

The read's caps, fold rules and value sanitising are dt-core's. They are specified in the contract's [The model read](./query-contract.md#the-model-read).

---

## 6. The computation

After the read, `runQuery` projects the graph (`project`), resolves the origins and, for `routes` and `chokePoints`, the targets. It then creates one engine budget from the call's deadline. The module's budget has no step cap: it ends only at the deadline, which it checks every 1024 steps and at each explicit check.

| Query | How it runs | When the budget runs out |
|---|---|---|
| `reach` | One linear walk (`reach`) | The call is refused `deadline` |
| `routes` | `prepareRoutes` once, then `routesForTarget` per target, in order | The current target and every later one get `not_computed` |
| `chokePoints` | `prepareChokePoints` once, then `chokePointsForTarget` per target, in order | The same as `routes` |

Between targets the module yields the event loop (`setImmediate`), because the engine's work per target is synchronous. Other requests then run between targets. Any error from the engine other than its `BudgetExceeded` is a fault, never `not_computed`.

The engine's routes, outcomes, choke points and counting ceilings are specified in the contract; see [`routes`](./query-contract.md#routes), [`chokePoints`](./query-contract.md#chokepoints) and [Outcomes](./query-contract.md#outcomes).

---

## 7. Answer assembly

`src/answer.ts` builds the answer in three steps, so it never builds a string over the cap:

1. **The fixed part.** Everything that is not a route: the common fields, gaps, outcomes, distances, counts, the capped lists, and the element, boundary and edge entries they bring. It is measured with `jsonLength`, which counts the serialised length without building the string and stops once it passes 1 MiB. A fixed part over the cap is refused `answer_too_large`.
2. **The routes.** Routes are listed in the query's rank-major order into the budget left: 1 MiB, minus the fixed part, minus a 4 KiB margin. A route costs its own serialised length plus the map entries and `restsOn` ids it adds. The first route that does not fit, and every route after it, is not listed; the answer marks the cut.
3. **Serialisation.** The answer is serialised once, under the measured bound. A result over the cap at this point is a fault, not a refusal: the measurement was wrong.

The fingerprint is a SHA-256 over dt-core's `routeFingerprintInput`, computed once per answer. The listing order, the cut fields and the fingerprint are specified in the contract's [Answer size](./query-contract.md#answer-size) and [The fingerprint](./query-contract.md#the-fingerprint).

---

## 8. Error mapping

| What happened | What the caller gets |
|---|---|
| A rule of the contract is not met (arguments, model, caps, busy, deadline, size) | An in-band refusal in the JSON string |
| Anything else thrown: a database error, a refused undeclared Cypher text, an engine error other than `BudgetExceeded`, a broken size measurement | A fault. The module logs `dethernety-graph-tools: a <query> call failed (<error name>)` and throws `Error('graph-tools: the query failed')`, which the platform reports as `MODULE_RESOLVER_ERROR` |
| The platform's 30 s resolver timeout passes first | `MODULE_RESOLVER_TIMEOUT` from the platform; the module's call goes on to its end |

The fault log carries the error's name only: no message, query text, parameters, ids or counts. The debug log line carries the query name and its duration. A session that fails to close is logged the same way, by error name.

---

## 9. What triggers each refusal

The meaning of each code, and its `detail` and `ids`, is in the contract's [Refusals](./query-contract.md#refusals). This table says where in the module each one is raised.

| Code | Raised by | Trigger |
|---|---|---|
| `model_not_found` | `answer()` | `modelId` is not a string of 1 to 128 characters |
| `model_not_found` | `runQuery` | The read finds no model with the id |
| `bad_argument` | `parseArgs` | `args` breaks a rule, `entry` outside a forward `reach` included; `detail` is the key |
| `bad_argument` | `resolveSpec` (engine) | A resolved origin or target set is over its cap |
| `unknown_element` | `resolveSpec` (engine) | A `nodes` id is not a component of the model |
| `busy` | `answer()` | The caller's key already has a call in flight |
| `model_too_large` | `runQuery` | The read threw `ReadCapExceeded`; `detail` is the read |
| `deadline` | `runQuery` | The read threw `ReadDeadlineExceeded`, or a transaction timeout reached `runQuery` |
| `deadline` | `runQuery` | `reach` ran out of budget |
| `answer_too_large` | `answerReach`, `answerRoutes`, `answerChokePoints` | The fixed part alone is over 1 MiB |

`bad_answer` is never raised by the module: it is the client's verdict on an answer that fails validation.

---

## Related documentation

| Topic | Document |
|-------|----------|
| The contract, field by field | [query-contract.md](./query-contract.md) |
| Module index, calling it, bounds, build and test, known limits | [README.md](./README.md) |
| dt-core's graph subpaths and `DtGraphTools` | [../dt-core/README.md](../dt-core/README.md#graph-subpaths), [../dt-core/GRAPHQL_OPERATIONS.md](../dt-core/GRAPHQL_OPERATIONS.md#dtgraphtools) |
| The module resolver wrapper (timeout, auth gate, error codes) | [../backend/LLD/MODULE_CUSTOM_RESOLVERS.md](../backend/LLD/MODULE_CUSTOM_RESOLVERS.md#resolver-wrapping-and-security) |
| `DTModule` interface | [../modules/DT_MODULE_INTERFACE.md](../modules/DT_MODULE_INTERFACE.md) |
