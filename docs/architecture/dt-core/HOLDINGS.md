# Holdings Reader

## Table of Contents
- [Overview](#overview)
- [Exports](#exports)
- [The Input](#the-input)
- [Placement](#placement)
- [Links](#links)
- [Flow Ends and Hints](#flow-ends-and-hints)
- [The Reading](#the-reading)
- [Ordering and Ids](#ordering-and-ids)
- [Ordering Items by Classification](#ordering-items-by-classification)
- [Worked Example](#worked-example)
- [Related Documentation](#related-documentation)

## Overview

The holdings reader answers two questions about a model:

- Which **holders** hold each data item, through their `HANDLES` links. A holder is a component (store, process or external entity) or a security boundary, as in [Link Values](../backend/LLD/LINK_VALUES.md).
- Which flow ends send or receive an item they hold no link to. Each such end is a **hint**.

The reader is **pure**. It issues no query and uses no Apollo client: it reads only the input the caller gives it. Callers run it on their own data: the UI's store on the loaded model, or a module's backend on its own gather. Both run the same rules.

**Source:** `packages/dt-core/src/dt-holdings/holdings.ts`

It is served alone as the subpath `@dethernety/dt-core/holdings`, and also re-exported from the package root:

```typescript
import { readHoldings, compareByClassification } from '@dethernety/dt-core/holdings'
```

The subpath lets a caller load the reader without the rest of dt-core.

---

## Exports

| Export | Kind | Role |
|--------|------|------|
| `readHoldings` | function | Reads a `HoldingsInput` into a `HoldingsReading`. |
| `compareByClassification` | function | Orders two items by how much their holdings matter. |
| `HoldingsInput`, `HoldingsHolder`, `HoldingsFlow`, `HoldingsLink`, `HoldingsItem` | types | The input. |
| `HoldingsReading`, `LinkedHolder`, `HoldingHint`, `HintRole` | types | The result. |

---

## The Input

```typescript
interface HoldingsInput {
  rootBoundaryId: string
  complete: boolean
  holders: readonly HoldingsHolder[]   // { id, type, parentId }
  flows: readonly HoldingsFlow[]       // { id, sourceIds, targetIds, itemIds }
  links: readonly HoldingsLink[]       // { holderId, itemId }
  items: readonly HoldingsItem[]       // { id, sensitivity, isCredential, regulatoryFlags }
  hintItemFilter?: (itemId: string) => boolean
}
```

| Field | Meaning |
|-------|---------|
| `rootBoundaryId` | The model's root boundary. |
| `complete` | `false` while the caller's topology or links are partly loaded. The reading is then `{ ready: false }`. |
| `holders` | Components and boundaries. `type` is one of `STORE`, `BOUNDARY`, `PROCESS`, `EXTERNAL_ENTITY`. `parentId` is the holder's parent: `''` or the root boundary's id means the root. The root boundary may be listed or not. Its own links are read only when it is listed. When an id is listed twice, the first entry is used. |
| `flows` | Each flow and the items it carries. The ends are lists: a canvas flow has one of each, a server-side gather may have more. When an id is listed twice, the first entry is used. |
| `links` | Each holder's link to a data item. |
| `items` | The model's items. A link or a flow naming any other item leaves that item out. |
| `hintItemFilter` | Applied to each item before a flow's ends become hints. Absent: every item. See [Flow Ends and Hints](#flow-ends-and-hints). |

**Null mapping.** The schema allows a null credential flag and null regulatory flags on a data item. `HoldingsItem` does not: the caller gives a null `isCredential` as `false` and null `regulatoryFlags` as `[]`. `sensitivity` stays `string | null`.

---

## Placement

A holder counts only when it is **placed**: the walk up its parents reaches the model's root.

- The walk starts at the holder and follows `parentId`.
- It ends placed when it reaches `rootBoundaryId`, or a holder whose `parentId` is `''`.
- Every parent on the way must be a **boundary** of the input.

The walk leaves the holder unplaced when:

- it comes back to an id it has already seen (a cycle);
- a parent is not in the input (a missing parent);
- a parent is not a boundary, for example a store under a process.

Every holder on an unplaced walk is unplaced too. An unplaced holder has no holdings and is never a flow end. A link from a holder the caller did not place in the model is therefore left out.

---

## Links

A link counts when its holder is placed and its item is in `items`. Every other link is dropped. The same holder–item pair given twice counts once.

**A flow is never a holder.** A flow carries items; it holds none. `holders` takes only the four holder types, so a link naming a flow's id finds no holder and is dropped. A flow takes part only through its ends and its items.

---

## Flow Ends and Hints

**Which ends count.** A flow end counts when it is a placed holder of a component type: store, process or external entity. A boundary end, or an end not placed or not in the input, is skipped. A target is the end that **receives**; a source is the end that **sends**. An id listed twice among a flow's ends counts once, as does an item listed twice.

For each item the flow carries and each end that counts:

- **The end has its own link to the item.** The flow is recorded on that holding: in `inFlowIds` for a receiver, in `outFlowIds` for a sender.
- **The end has no link to the item.** It gets a **hint** for that item, naming the flow and the end's role.

**Only the end's own link satisfies a hint.** A boundary around the end that holds the item does not stop the hint.

A flow whose source and target are the same holder gives that holder both roles.

**`hintItemFilter` applies to hints only.** An item the filter rejects gives no hint. It still counts in holdings, and its flows are still recorded on linked holders.

**`flowsWithoutItems`** counts the flows that have at least one end that counts and carry no item of the input. A flow with no counted end is never counted.

---

## The Reading

```typescript
type HoldingsReading =
  | { ready: false }
  | {
      ready: true
      holdersByItem: ReadonlyMap<string, readonly LinkedHolder[]>
      hints: HoldingHint[]
      flowsWithoutItems: number
    }

interface LinkedHolder { holderId: string; holderType: LinkHolderType; inFlowIds: string[]; outFlowIds: string[] }
interface HoldingHint  { holderId: string; holderType: LinkHolderType; itemId: string; via: { flowId: string; role: HintRole }[] }
type HintRole = 'receives' | 'sends'
```

**Readiness.** With `complete: false`, `readHoldings` returns `{ ready: false }` and reads nothing else.

**`holdersByItem`** maps each item with at least one counted link to its holders. An item with no link has no entry. Each holder carries the flows that carry the item into it (`inFlowIds`) and out of it (`outFlowIds`). A boundary is never a flow end, so its lists are empty.

**`hints`** lists one entry per holder and item. Two flows to the same unlinked holder give one hint, with both flows in `via`.

---

## Ordering and Ids

Every order is fixed, so the same input gives the same reading on every machine.

| What | Order |
|------|-------|
| `holdersByItem` keys | Item id |
| Holders of an item | `LINK_HOLDER_TYPES` order (store, boundary, process, external entity), then holder id |
| `inFlowIds`, `outFlowIds` | Flow id |
| `hints` | Holder id, then item id |
| A hint's `via` | Flow id, then `receives` before `sends` |

Ids are compared by **code unit**, never by the locale. `'Z'` sorts before `'d'`.

**Ids are plain ids.** The reader keys its tables with `Map` and `Set`, and joins a holder id and an item id into one key by JSON encoding. So an id such as `__proto__` or `constructor` is read as any other id, and an id may hold any character.

---

## Ordering Items by Classification

```typescript
compareByClassification(a: HoldingsItem, b: HoldingsItem): number
```

Orders items by how much their holdings matter, highest first:

| Rank | Item |
|------|------|
| 1 | A credential (`isCredential`) or any regulatory flag, whatever the sensitivity |
| 2 | `RESTRICTED` |
| 3 | `CONFIDENTIAL` |
| 4 | `INTERNAL` |
| 5 | Unclassified: a null sensitivity, or a value not listed here |
| 6 | `PUBLIC` |

Sensitivity values are matched as written. Equal ranks give `0`, so a stable sort keeps the caller's order. An item whose credential flag or regulatory flags were null, given as `false` and `[]`, is ranked by its sensitivity alone.

---

## Worked Example

Two components under the root, and one flow between them:

```typescript
readHoldings({
  rootBoundaryId: 'root',
  complete: true,
  holders: [
    { id: 'api', type: 'PROCESS', parentId: 'root' },
    { id: 'db', type: 'STORE', parentId: 'root' },
  ],
  flows: [{ id: 'f1', sourceIds: ['api'], targetIds: ['db'], itemIds: ['card', 'token'] }],
  links: [{ holderId: 'db', itemId: 'card' }],
  items: [
    { id: 'card', sensitivity: 'CONFIDENTIAL', isCredential: false, regulatoryFlags: [] },
    { id: 'token', sensitivity: null, isCredential: true, regulatoryFlags: [] },
  ],
})
```

The reading:

| Part | Value |
|------|-------|
| `holdersByItem` | `card` → `[{ holderId: 'db', holderType: 'STORE', inFlowIds: ['f1'], outFlowIds: [] }]`. `token` has no entry: nothing links it. |
| `hints` | `api` / `card`, sends via `f1`; `api` / `token`, sends via `f1`; `db` / `token`, receives via `f1` |
| `flowsWithoutItems` | `0` |

`db` gets no hint for `card`: its own link records `f1` as an in-flow instead. Sorting the items with `compareByClassification` puts `token` (a credential) before `card`.

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [Link Values](../backend/LLD/LINK_VALUES.md) | Holders, holdings, and the values stored on a holding |
| [GRAPHQL_OPERATIONS.md — DtLinkValues](./GRAPHQL_OPERATIONS.md#dtlinkvalues) | The client for link values |
| [ZONE_DETERMINATION.md](./ZONE_DETERMINATION.md) | Another pure dt-core engine over a model's boundaries and flows |
| [dt-core Overview](./README.md) | Package overview |
