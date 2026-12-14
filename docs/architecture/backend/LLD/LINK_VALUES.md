# LinkValuesService

## Overview

`LinkValuesService` reads and writes **link values**: the values of the **link fields** that modules declare on a **holding**.
- A **holder** is a component of type store, process or external entity, or a security boundary.
- A **holding** is one holder–data-item link, the `HANDLES` relationship from the holder to the `Data` node.
- A link value belongs to the holding, not to either element: it says something about how one holder holds one data item.
- The UI calls these values **holding details**.

The fields themselves come from modules. A module declares them as **link contributions** in its `getAttributeContributions()` answer, and the module registry validates them when the module loads. See [DTModule Interface → Link fields](../../modules/DT_MODULE_INTERFACE.md#link-fields) for the contract. This page covers what the platform does with the values once the fields exist. dt-ui shows and edits them in the settings window and the holding views: see [Element Settings Window](../../frontend/LLD/SETTINGS_WINDOW.md#the-holding-views).

**Source:** [`apps/dt-ws/src/gql/resolver-services/link-values.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/link-values.service.ts). The shared rules live in [`@dethernety/dt-module`'s `link-fields.ts`](../../../../packages/dt-module/src/link-fields.ts): the key shape, the text normalisation, how parallel edges read as one value, and gaps. dt-core holds the same code for clients.

**Where the values live.** Each value is a property of the `HANDLES` edge, under the contributed key `dtx_<prefix>_<name>`. Beside it, `dethernety_recorded__<key>` holds when it was recorded. The edge has no properties in the GraphQL schema. So no generated query, filter or `connect` reaches the values: they are read and written only through this service.

## Operations

| Operation | Kind | Served by | What it answers |
|-----------|------|-----------|-----------------|
| `linkFieldContributions` | Query | `ModuleManagementResolverService` | The accepted link contributions, in prefix order, as `{ prefix, contribution }`. Each guide entry ends with the platform's guide sentence, as a class guide's contributed entries do |
| `linkValues(modelId, holderId?)` | Query | `LinkValuesService` | Every holding of the model, or of one holder, read as one value per key (`LinkValue`) |
| `linkItemFieldValues(modelId)` | Query | `LinkValuesService` | The data item fields the holding views show, and each classified item's values of them (see [A data item's own fields](#a-data-items-own-fields)) |
| `setLinkValues(modelId, links)` | Mutation | `LinkValuesService` | Sets or clears link values on the model's holdings, all or nothing (`SetLinkValuesResult`) |

**Access.** All four carry `@authentication`. The three `LinkValuesService` operations also require a verified user when authentication is on, and then check the caller's access to the model (`checkAuthorization` with `resourceType: 'Model'`).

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

- Only keys of the contributed shape are values.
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

### Checks before any transaction

GraphQL validates the request's shape first. A missing id is a validation error, and a single object given for `links` is taken as a one-item list. Then `checkLinkValues` reads the whole request and lists the problems it finds:

1. **The request:** at most **500** links (`MAX_LINKS`). Otherwise the whole request is refused, at index `-1`.
2. **Each link:** `holderId` and `dataItemId` are 1 to 128 characters, and `values` is a plain object. A link given an empty or over-long id, or `values` that is not a plain object, is refused with `INVALID_INPUT`. The same holding given twice refuses both links.
3. **Its keys:** at most **32** (`MAX_KEYS_PER_LINK`). Each key's shape is checked against `CONTRIBUTED_KEY_PATTERN` before any lookup, so a key of another shape is never looked up. The declared fields are held in a `Map`, so no key is found on a prototype.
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
   - A key is written only when some edge holds something else, so a conflicted key is written to every edge. A clear is written only when some edge holds the key.
   - A written key's recorded time is set to the transaction's time, or cleared with it.
   - A holding with nothing to change is left out.
4. **Write** (`WRITE_LINK_VALUES`): `SET r += w.set` on every `HANDLES` edge of each changed holding, from a component or a boundary. Then the edges written per holding are counted. If the count differs from what the read saw, the transaction throws and rolls back, and the answer is `WRITE_MISMATCH`: *The links changed while they were written, so nothing was written. Try again.*

The write never creates or deletes an edge, and never touches a data flow's `HANDLES` edge. Because everything it returns is built from that attempt's reads, a retried transaction answers for what it actually wrote.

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

Several codes can apply to one link. The checks before the transaction report the problems they find; the plan reports the problems found in the read.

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
