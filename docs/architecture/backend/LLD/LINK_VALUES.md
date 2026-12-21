# LinkValuesService

## Overview

`LinkValuesService` reads and writes **link values**: the values of the **link fields** that modules declare on a **holding**.
- A **holder** is a component of type store, process or external entity, or a security boundary.
- A **holding** is one holder–data-item link, the `HANDLES` relationship from the holder to the `Data` node.
- A link value belongs to the holding, not to either element: it says something about how one holder holds one data item.
- The UI calls these values **holding details**.

The fields themselves come from modules. A module declares them as **link contributions** in its `getAttributeContributions()` answer (a file module, in `data/<module name>/link-fields.json`), and the module registry validates them when the module loads. See [DTModule Interface → Link fields](../../modules/DT_MODULE_INTERFACE.md#link-fields) for the contract.

This page covers what the platform does with the values once the fields exist. dt-ui shows and edits them in the settings window and the holding views: see [Element Settings Window](../../frontend/LLD/SETTINGS_WINDOW.md#the-holding-views). It also covers the mutation that records how long a data item must stay secret: see [A data item's secrecy](#a-data-items-secrecy).

**Source:** [`apps/dt-ws/src/gql/resolver-services/link-values.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/link-values.service.ts). The shared rules live in [`@dethernety/dt-module`'s `link-fields.ts`](../../../../packages/dt-module/src/link-fields.ts): the key shape, the text normalisation, how parallel edges read as one value, gaps, and which keys do not count (`hiddenLinkKeys`). dt-core holds the same code for clients.

**Where the values live.** Each value is a property of the `HANDLES` edge, under the contributed key `dtx_<prefix>_<name>`. Beside it, `dethernety_recorded__<key>` holds when it was recorded. The edge has no properties in the GraphQL schema. So no generated query, filter or `connect` reaches the values: they are read and written only through this service.

## Operations

| Operation | Kind | Served by | What it answers |
|-----------|------|-----------|-----------------|
| `linkFieldContributions` | Query | `ModuleManagementResolverService` | The accepted link contributions, in prefix order, as `{ prefix, contribution }`. Each guide entry ends with the platform's guide sentence, as a class guide's contributed entries do |
| `linkValues(modelId, holderId?)` | Query | `LinkValuesService` | Every holding of the model, or of one holder, read as one value per key (`LinkValue`) |
| `linkItemFieldValues(modelId)` | Query | `LinkValuesService` | The data item fields the holding views show, and each classified item's values of them (see [A data item's own fields](#a-data-items-own-fields)) |
| `setLinkValues(modelId, links)` | Mutation | `LinkValuesService` | Sets or clears link values on the model's holdings, all or nothing (`SetLinkValuesResult`) |

**Access.** All four carry `@authentication`. The three `LinkValuesService` operations also require a verified user when authentication is on, and then check the caller's access to the model (`checkAuthorization` with `resourceType: 'Model'`).

**Authorization today.** `checkAuthorization` allows every authenticated user, so the check never denies. Once authorization becomes per model, an operation addressed by an element id (such as [`setDataProtectionFacts`](#a-data-items-secrecy)) must answer a denial the way it answers `NOT_FOUND`. Otherwise the difference between the two tells a caller without access that the element exists.

**Ids.** A model id, and a holder id where one is given, must be 1 to 128 characters. A query given an id outside that range is refused with a bad request. `setLinkValues` given a model id outside that range answers `success: false` with `errorCode: INVALID_INPUT` and no refusals.

## Reading: `linkValues`

```graphql
type LinkValue {
  holderId: ID!
  dataItemId: ID!
  values: JSON!       # contributed key → the value shown
  recordedAt: JSON!   # contributed key → when the shown value was recorded (ISO 8601), where known
  conflicts: JSON!    # contributed key → { recorded, missingOnSome }, for every key whose edges disagree
  edgeCount: Int!
}
```

The statement (`READ_LINK_VALUES`) starts at the model's `Data` nodes. It matches every `HANDLES` edge into them from a component or a boundary, and collects the edges' properties per holding. A data flow's `HANDLES` edge is never read. Every holding is listed, with or without values.

**Only holders in the model's tree.** A holder counts only when the walk up from it by `BELONGS_TO` reaches a boundary the model contains. The holder may be that boundary itself. Each holder is taken once before its edges are collected, so no edge is read twice. A holder of another model that is linked to this model's item is left out.

**One holding, one value per key.** A holding can have more than one `HANDLES` edge. `aggregateLinkEdges` reads them as one, key by key:

- Only keys of the contributed shape (`CONTRIBUTED_KEY_PATTERN`) are values.
- A key every edge agrees on, holding it or lacking it, is that value.
- When the edges disagree, the key is a **conflict** and the value shown is the **weakest** recorded one:
  - For an enumeration key of a loaded contribution, the weakest is decided by that contribution's `weakestFirst` order. A value the order does not list counts as weaker than every listed one, so an unknown value never reads safer than a known one.
  - For any other key, or between two unlisted values, the latest recorded value is shown.
- A missing value (absent, null, or blank once normalised) never wins while another edge holds one. The conflict then says `missingOnSome: true`.
- `conflicts.<key>.recorded` lists the distinct values, the shown one first.
- The result does not depend on the order of the edges.

Keys of a module that is no longer loaded are still read and shown. Their conflicts go by time, because no `weakestFirst` applies.

## Writing: `setLinkValues`

```graphql
input LinkValuesInput {
  holderId: ID!       # at most 128 characters
  dataItemId: ID!     # at most 128 characters
  values: JSON!       # contributed key → value: at most 32 keys
}
```

Each entry of `links` names one holding. A key given a value is set. `null`, or a text that is empty once normalised and trimmed, clears the key. A key left out stays as it is.

### The per-link key budget

One link of a request names at most **32** keys (`MAX_KEYS_PER_LINK`). The module registry holds the link keys of **all loaded modules together** to the same number. So a save or an import of every field of one holding always fits one entry, and is never refused for its key count. An answer whose link keys would take the total past 32 is rejected whole when the modules load: see [DTModule Interface → Link fields](../../modules/DT_MODULE_INTERFACE.md#link-fields).

### Checks before any transaction

GraphQL validates the request's shape first. A missing id is a validation error, and a single object given for `links` is taken as a one-item list. Then `checkLinkValues` reads the whole request and lists the problems it finds:

1. **The request:** at most **500** links (`MAX_LINKS`). Otherwise the whole request is refused, at index `-1`.
2. **Each link:** `holderId` and `dataItemId` are 1 to 128 characters, and `values` is a plain object. A link given an empty or over-long id, or `values` that is not a plain object, is refused with `INVALID_INPUT`. The same holding given twice refuses both links.
3. **Its keys:** at most **32** (`MAX_KEYS_PER_LINK`). Each key's shape is checked against `CONTRIBUTED_KEY_PATTERN` before any lookup, so a key of another shape is never looked up (`BAD_KEY`). The declared fields are held in a `Map`, so no key is found on a prototype.
4. **Each value:**
   - It may be set only on a key a loaded module declares.
   - A text is normalised with `normalizeLinkText`: each line break and tab becomes a space, and then the characters of `FORBIDDEN_CONTRIBUTED_TEXT_CHARS` are removed.
   - The value must then fit its field: an enumeration's `const`, a string within its `maxLength` counted in code points, a finite number or integer within its bounds, or a boolean.
   - A `null` for a key no loaded module declares is held for the transaction to decide.

A link refused for its ids, its `values` or its key count is not checked further. Every other problem of every link is listed. When the service is called directly rather than through GraphQL, a `links` that is not a list is refused as a whole with `INVALID_INPUT`, at index `-1`.

The request body is also capped at 1 MB by the server.

### The transaction

When the checks pass, one write transaction runs. The time is taken once, before it:

1. **Lock** (`LOCK_LINK_HOLDERS`): the holders the request names that hold a link to an item of this model, in id order, with `writeLockClause`. On Neo4j a second writer waits and then reads what the first committed. On Memgraph it conflicts, and the managed transaction retries it. The lock is not scoped to the model's tree: a holder it locks but the read finds outside the model is refused by the read.
2. **Read** (`READ_LINK_EDGES`): each holding's edges, anchored at the model's data item, and whether its holder is in the model's tree. The holder is found by its id under the component and boundary labels, and walked up by `BELONGS_TO` to a boundary the model contains. The walk runs once per link, before the edges are collected, so a holder reached by two paths never counts an edge twice.
3. **Plan** (`planLinkWrites`). A holding is refused for the first of these that applies, in this order:
   1. Its item is not in the model (`NOT_IN_MODEL`).
   2. It has no edge (`NO_LINK`).
   3. One of its edges comes from something other than a component or a boundary, such as a data flow (`NOT_A_HOLDER`).
   4. Its holder is not in the model's tree (`NOT_IN_MODEL`). A client drops the refused link and sends the rest.

   For a holding that passes all four:
   - A held `null` for an undeclared key is refused when no edge stores the key (`UNREGISTERED_KEY`). Where an edge stores it, the key is cleared, so a value left by a module that is no longer loaded can be removed but never set.
   - A key set while its cross-field rule is not met is refused (`INCONSISTENT_VALUE`), and a stored dependent key whose rule the write leaves unmet is added as a clear. See [Cross-field rules](#cross-field-rules).
   - A key is written only when some edge holds something else, so a conflicted key is written to every edge. A clear is written only when some edge holds the key.
   - A written key's recorded time is set to the transaction's time, or cleared with it.
   - A holding with nothing to change is left out.
4. **Write** (`WRITE_LINK_VALUES`): `SET r += w.set` on every `HANDLES` edge of each changed holding, from a component or a boundary. Then the edges written per holding are counted. If the count differs from what the read saw, the transaction throws and rolls back, and the answer is `WRITE_MISMATCH`: *The links changed while they were written, so nothing was written. Try again.*

The write never creates or deletes an edge, and never touches a data flow's `HANDLES` edge. Because everything it returns is built from that attempt's reads, a retried transaction answers for what it actually wrote.

### Cross-field rules

A contribution's `showWhen` rules make a **dependent** key hold a value only while another key holds one of the listed values (see [DTModule Interface → Keys that do not count](../../modules/DT_MODULE_INTERFACE.md#keys-that-do-not-count)). The plan (`crossFieldRules`) enforces the rules of every loaded contribution on every holding it writes, inside the transaction, from what the read found.

**Judged on the values the link will show after the write:** the request's values over the values the link shows now. A key the request names takes the request's value (a `null` is no value); any other key takes the value the link shows now, its edges read as one, weakest first by the contribution's order, as `linkValues` reads them.

**A key counts** only while the key its rule names holds one of the rule's values (`hiddenLinkKeys`). Rules are one level deep: the registry refuses a rule whose key has a rule of its own. When a dependent key does not count after the write:

| The request… | Result |
|--------------|--------|
| Sets the dependent key to a value | Refused: `INCONSISTENT_VALUE`, naming the dependent key. Nothing is written |
| Clears the dependent key (`null`) | Accepted, as any clear |
| Leaves the dependent key out, and names the key its rule reads | The dependent key is **cleared** on every edge of the holding that stores it, with its recorded time |
| Leaves out the dependent key and the key its rule reads | Nothing happens to the dependent key, even where an edge still stores it |

For example, the general module asks for `dtx_general_key_location` only while `dtx_general_encryption_at_rest` is `storage` or `application`. Setting `dtx_general_encryption_at_rest` to `none` on a holding that stores `dtx_general_key_location` clears `dtx_general_key_location` in the same write. Setting `dtx_general_key_location` alone on a holding whose shown `dtx_general_encryption_at_rest` is `not_stored` is `INCONSISTENT_VALUE`.

### The answer

```graphql
type SetLinkValuesResult {
  success: Boolean!
  written: Int!                       # holdings written
  refusals: [LinkValueRefusal!]!      # { index, code, keys }
  errorCode: String                   # INVALID_INPUT or WRITE_MISMATCH, when it failed without refusals
  errorMessage: String
}
```

Any refusal means nothing is written. A refusal names the link by its `index` in the request (or `-1` for the request as a whole), and the `keys` concerned. Keys are masked as in a log line (control and invisible characters replaced, at most 64 characters). A refusal never carries a value.

Authentication, authorization and database failures are GraphQL errors, not a `SetLinkValuesResult`.

| Code | When |
|------|------|
| `TOO_MANY` | More than 500 links (index `-1`), or more than 32 keys on one link |
| `INVALID_INPUT` | A link's ids are empty or longer than 128 characters, or its `values` is not a plain object. Called directly, also `links` that is not a list (index `-1`) |
| `DUPLICATE_PAIR` | The same holder and data item appear twice; both links are refused |
| `BAD_KEY` | A key does not have the contributed shape |
| `UNREGISTERED_KEY` | A value is given for a key no loaded module declares; or a `null` for such a key, where no edge stores it |
| `INVALID_VALUE` | A value does not fit its field after normalisation |
| `NOT_IN_MODEL` | The data item is not in the model, or the holder is not in the model's tree |
| `NO_LINK` | The holder has no `HANDLES` edge to the data item |
| `NOT_A_HOLDER` | An edge of the holding does not come from a component or a boundary |
| `INCONSISTENT_VALUE` | A dependent key is set to a value while it does not count on the values the link will show after the write (see [Cross-field rules](#cross-field-rules)) |

Several codes can apply to one link. The checks before the transaction report the problems they find; the plan reports the problems found in the read, `UNREGISTERED_KEY` and `INCONSISTENT_VALUE` among them.

### Re-evaluation after the commit

The **judged** keys of loaded link contributions are inputs of the platform's **held-data evaluation**, which writes findings about the data a holder holds (`Exposure.heldData`; see [Schema → Exposure](./SCHEMA.md#exposure) and [Held-Data Evaluation → Judged link fields](./HELD_EVALUATION.md#judged-link-fields)). A write that changes one asks for the holding's findings to be re-evaluated:

- **Which holdings.** Those whose planned write set holds a loaded judged key (`judgedEdgeKeys`), set or cleared, a cleared dependent key included. A write of other contributed keys alone asks for nothing: a key that is not judged is never an input of the held-data evaluation.
- **When.** After the transaction commits, once, with the holdings of the attempt that committed: never from an attempt that was retried.
- **How.** One call, `reevaluatePairs(modelId, pairs)`, on the held-evaluation port (`HELD_EVALUATION`). The port takes ids only and reads the state it needs when it runs, so concurrent writers converge on the last committed state. It re-evaluates every data class of each named holder, not only the named pairs, in the holder's own write transaction (see [Held-Data Evaluation → The write transaction](./HELD_EVALUATION.md#the-write-transaction)).
- **A failure** is logged as a warning, with the model id, the number of holdings and the error's name, never a value. The write stays committed and still answers `success: true`. The findings are repaired by a later reconcile: a client's `reconcileHeldFindings(modelId)`, or the next sweep.

The port is bound to `HeldEvaluationService`. `NO_HELD_EVALUATION`, an implementation that does nothing, is used by tests only.

**Source:** [`held-evaluation.port.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held-evaluation.port.ts).

## A data item's secrecy

A data item records its **secrecy**, how long it must stay secret, as a period or as the last year. This is the platform's own question, asked on the item itself, not on a holding. Its descriptors are `SECRECY_PERIOD_FACT` and `SECRET_UNTIL_FACT`: see [Protection Facts → A Data Item's Secrecy](../../dt-core/PROTECTION_FACTS.md#a-data-items-secrecy). `ProtectionFactsService` writes it through one mutation. The fields (`Data.secrecyPeriod`, `Data.secretUntil`) are `@settable(onCreate: false, onUpdate: false)`, so the generated mutations cannot write them and this mutation is their only writer.

**Source:** [`apps/dt-ws/src/gql/resolver-services/protection-facts.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/protection-facts.service.ts).

| Operation | Kind | What it does |
|-----------|------|--------------|
| `setDataProtectionFacts(dataItemId, secrecyPeriod?, secretUntil?)` | Mutation | Records a data item's secrecy, as a `SecrecyPeriod` or as a year (`Int`) |

```graphql
type ProtectionFactsResult {
  success: Boolean!
  errorCode: String     # INCONSISTENT_VALUE, OUT_OF_RANGE, NOT_FOUND or INVALID_INPUT
  errorMessage: String
}
```

Nothing is written when `success` is `false`. Authentication, authorization and database failures are GraphQL errors, not a `ProtectionFactsResult`.

### Arguments

Each optional argument has three states:

| The argument is… | Effect |
|------------------|--------|
| Left out | The field stays as it is |
| `null` | The field is cleared |
| A value | The field is set |

A call that leaves out both optional arguments writes nothing and answers `success: true`, once the data item is found and the caller authorized.

**The two fields are exclusive.** Setting one clears the other in the same write. Giving a value for both at once is `INCONSISTENT_VALUE`. Giving a value for one and `null` for the other is the same as giving the value alone.

**The year** is a whole number. A year outside **2000** to **2100** (`SECRET_UNTIL_FACT.minimum`, `maximum`) is `OUT_OF_RANGE`.

### Order of checks

The mutation checks in this order, and answers for the first that fails:

1. **The id** is 1 to 128 characters, otherwise `INVALID_INPUT`.
2. **A verified user,** when authentication is on.
3. **The item's models.** Its distinct models are read through `(Model)-[:CONTAINS]->(Data)`. No model is `NOT_FOUND`.
4. **Authorization** for every model found, as for `linkValues`: `checkAuthorization` with `resourceType: 'Model'` and the operation's name. A denial on any of them throws. See [Authorization today](#operations).
5. **Exactly one model.** More than one is `INVALID_INPUT`.
6. **The values.** A period that is not one of the platform's values is `INVALID_INPUT` (GraphQL's enum validation refuses it first when called through the API). Then the year's range (`OUT_OF_RANGE`), then both fields at once (`INCONSISTENT_VALUE`).

So an invalid value for an item that is in no model answers `NOT_FOUND`, not a value error. And an item in several models answers `INVALID_INPUT` only to a caller allowed every one of them: a caller denied any one gets the denial, so it cannot tell an item in two models from one it may not write.

### The write

One write transaction re-checks the model set before it writes. The item is written only while it still belongs to exactly the model the lookup found, and is locked with `writeLockClause`. If the model set changed in between, nothing is written and the answer is `NOT_FOUND` (*no longer in that one model*).

Once the item is locked, its committed `secrecyPeriod` and `secretUntil` are read in a statement of their own. If every field the write would touch already holds the requested value, nothing is written and the answer is `success: true`: null and absent read the same, and a year is compared as a number. Otherwise `SET d += $set` writes only the fields the arguments name, and the other field when one is set. A `null` removes the property.

### After a change

The held-data evaluation reads an item's secrecy, so after the commit of a real change the mutation calls `reconcileModel(modelId)` on the held-evaluation port. A write that changed nothing calls nothing. A failure is logged as a warning, with the model id and the error's name, and the write stays committed and answers `success: true`. As for [link values](#re-evaluation-after-the-commit), a later reconcile repairs what was missed.

`reconcileModel` runs at most one reconcile per model and queues one behind it: a call made while one runs gets the queued run, which covers the write that preceded the call (see [Held-Data Evaluation → Reconcile](./HELD_EVALUATION.md#reconcile)).

## Held-data operations

Two operations of the held-data evaluation, `reconcileHeldFindings(modelId)` and `findingEvaluationContext(exposureId)`, are resolved by `HeldFindingsResolverService`, not by `ProtectionFactsService` or `LinkValuesService`. See [Held-Data Evaluation → The two operations](./HELD_EVALUATION.md#the-two-operations).

## A data item's own fields

`linkItemFieldValues(modelId)` serves the fields a module marks with `holdingFields`, and each classified data item's values of them. The contract and the answer's shape are in [DTModule Interface → A data item's own fields in the holding views](../../modules/DT_MODULE_INTERFACE.md#a-data-items-own-fields-in-the-holding-views). The service itself adds two points:

- **With no field declared,** it answers `{ fields: [], items: [] }` without opening a database session.
- **Only declared keys leave the server,** read from the item's class binding (`READ_LINK_ITEM_FIELDS`), and only as a string, a finite number or a boolean.

## Lifecycle

A link value is a property of its `HANDLES` edge, so it lives exactly as long as the edge:

- **Changing either element's class** leaves it: no class-binding write touches `HANDLES`.
- **A module that is unloaded** leaves its values on the edges. They are still read, shown and exported, and can be cleared but not set.
- **Removing the holding,** deleting the holder or deleting the data item removes the edge, and the values with it.
- **The editor and dt-core's update** send an element's data item list as a delta against its current links (see [GraphQL Operations → Link deltas](../../dt-core/GRAPHQL_OPERATIONS.md#link-deltas--controls-and-dataitems)). So an unchanged holding keeps its edge and its values.

## Known limits

The generated mutations can still connect and disconnect `HANDLES` edges. A signed-in client can replace an element's data item list with a disconnect-all and a connect. That removes the values on the holdings it replaces, because the new edges carry none.

An older `@dethernety/dt-core` client does exactly that: where the current one sends an element's data item links as a delta, it sends the whole list, so every push recreates the element's `HANDLES` edges and loses their holding details. Update every dt-core consumer (the UI, an MCP server, scripts) before holding details are recorded.

## Client

`DtLinkValues` in `@dethernety/dt-core` wraps the four operations, and splits a large write into requests the platform takes. Its methods and sending rules are in [GraphQL Operations → DtLinkValues](../../dt-core/GRAPHQL_OPERATIONS.md#dtlinkvalues); model files use it as [Import/Export → Link Values](../../dt-core/IMPORT_EXPORT.md#link-values) describes.
