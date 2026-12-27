# Flow Store & Optimistic Updates

## Table of Contents
- [Overview](#overview)
- [Temporary Node Tracking](#temporary-node-tracking)
- [Three-Phase Node Creation](#three-phase-node-creation)
- [Deferred Update Mechanism](#deferred-update-mechanism)
- [Narrowing the Write](#narrowing-the-write)
- [Error Handling & Rollback](#error-handling--rollback)
- [Boundary Zoning Getters](#boundary-zoning-getters)
- [Canvas Integration](#canvas-integration)
- [State Synchronization](#state-synchronization)
- [Protection Facts and Findings About an Item](#protection-facts-and-findings-about-an-item)
- [DtUtils Concurrency Patterns](#dtutils-concurrency-patterns)
- [Error Classification](#error-classification)
- [Complete State Reset](#complete-state-reset)

## Overview

The flowStore manages the data flow diagram editor, implementing advanced optimistic update patterns for responsive user experience during threat modeling.

Two mechanisms sit at its centre and are easy to conflate. The **optimistic merge** decides what the
canvas renders straight away; the **[projection](#narrowing-the-write)** decides what is actually sent.
They are not the same object, and the difference is what keeps two people editing one model from undoing
each other.

**Primary Source File:** `apps/dt-ui/src/stores/flowStore.ts`

```
┌─────────────────────────────────────────────────────────────────────────┐
│                      Optimistic Update Flow                             │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  User Action: Drop component on canvas                                  │
│       │                                                                 │
│       ▼                                                                 │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │ PHASE 1: Optimistic Update                                      │    │
│  │ - Create temp node with temp-{timestamp} ID                     │    │
│  │ - Add to pendingNodes set                                       │    │
│  │ - Insert into nodes array immediately                           │    │
│  │ - User sees node appear instantly                               │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│       │                                                                 │
│       ▼                                                                 │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │ PHASE 2: API Call                                               │    │
│  │ - Send create request to backend                                │    │
│  │ - Queue any user updates to deferredUpdates                     │    │
│  │ - Server returns real node with real ID                         │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│       │                                                                 │
│       ▼                                                                 │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │ PHASE 3: Reconciliation                                         │    │
│  │ - Replace temp node with real node                              │    │
│  │ - Map temp ID to real ID in tempNodeMapping                     │    │
│  │ - Apply all deferred updates                                    │    │
│  │ - Clean up tracking state                                       │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Temporary Node Tracking

### Data Structures

**Source:** `flowStore.ts` → `pendingNodes`, `tempNodeMapping`, `deferredUpdates`

```typescript
// Track nodes that are being created (temp ID exists, real ID pending)
const pendingNodes = ref<Set<string>>(new Set())

// Map temporary IDs to real IDs after server response
const tempNodeMapping = ref<Map<string, string>>(new Map())

// Queue updates that arrive while node is still being created
const deferredUpdates = ref<Map<string, Array<{
  updates: object
  timestamp: number
}>>>(new Map())
```

### Helper Functions

**Source:** `flowStore.ts` → `isPendingNode`, `getRealNodeId`, `queueUpdateForTempNode`

```typescript
// Check if a node is in pending state (being created)
const isPendingNode = (nodeId: string): boolean => {
  return pendingNodes.value.has(nodeId)
}

// Resolve a temp ID to its real ID (if creation completed)
const getRealNodeId = (nodeId: string): string => {
  return tempNodeMapping.value.get(nodeId) || nodeId
}

// Queue an update for a temp node to apply after creation
const queueUpdateForTempNode = (tempId: string, updates: object): void => {
  if (!deferredUpdates.value.has(tempId)) {
    deferredUpdates.value.set(tempId, [])
  }
  deferredUpdates.value.get(tempId)!.push({
    updates,
    timestamp: Date.now()
  })
}
```

---

## Three-Phase Node Creation

### Phase 1: Optimistic Update

**Source:** `flowStore.ts` → `createComponentNode`

```typescript
const createComponentNode = async ({ newNode, classId }): Promise<Node | null> => {
  const operationKey = 'createComponent'

  // Generate temporary ID
  const tempId = `temp-${Date.now()}`

  // Create optimistic node for immediate UI feedback
  const optimisticNode = {
    id: tempId,
    type: newNode.type,
    position: newNode.position,
    data: {
      ...newNode.data,
      pending: true,              // Flag for UI indication
      label: newNode.data?.label || 'Creating...'
    }
  }

  // Track as pending
  pendingNodes.value.add(tempId)

  // Add to nodes IMMEDIATELY — as a new array, never a push (see Element Replacement)
  nodes.value = [...toRaw(nodes.value), optimisticNode]

  // Update selection to the new node
  selectedItem.value = optimisticNode

  // ... Phase 2 & 3 continue
}
```

**UI Indication:**
- `pending: true` flag can be used to show loading spinner
- Label shows "Creating..." as placeholder

### Phase 2: API Call

**Source:** `flowStore.ts` → `createComponentNode` (the `dtComponent.createComponentNode` await)

```typescript
try {
  // Execute actual API call
  const createdComponent = await dtComponent.createComponentNode({
    newNode,
    classId,
    defaultBoundaryId: defaultBoundaryId.value || ''
  })

  // Phase 3 follows on success...
```

**During this phase:**
- User can interact with the temp node
- Any updates are queued via `updateNode()` detecting pending status

### Phase 3: Reconciliation

**Source:** `flowStore.ts` → `createComponentNode` (the `if (createdComponent)` branch), `untilDropped`, `swapCreated`

```typescript
if (createdComponent) {
  // Replace the optimistic node once the user is no longer dragging it (the selection follows it).
  // swapCreated maps the temp ID to the real ID and moves the temp node's drag origin to it.
  await untilDropped(tempId)
  swapCreated(tempId, optimisticNode, createdComponent)

  // Apply any updates that were queued during creation. applyDeferredUpdates
  // retires pendingNodes[tempId] itself, atomically with its final drain — see
  // "Applying Deferred Updates" below — so no delete belongs here.
  await applyDeferredUpdates(tempId, createdComponent.id)

  // Keep mapping for a short time for late-arriving updates
  setTimeout(() => tempNodeMapping.value.delete(tempId), 1000)
}
```

- **The swap waits for the drop.** The canvas drags a node by its id, so a node replaced under another id
  mid-drag would drop out of the drag. `untilDropped` returns at once unless the temp node is being dragged;
  otherwise `applyNodeChanges` lets the swap go ahead once the node is no longer dragged.
- **A place the user gave it is kept.** If the temp node was moved while the create was in flight,
  `swapCreated` puts the created node at the temp node's place rather than the place that was sent; the
  queued save of that move is applied to the created node by `applyDeferredUpdates`.
- **The crown-jewel class** is set on the created node (`withCrownJewelClass`). If the temp node is already
  gone, the swap does nothing but drop its drag origin.
- **A reloaded copy is shown once.** If a reload returned the created node while its create was still in
  flight, the temp node and that copy are both shown until the swap. `swapCreated` then removes
  the temp node and keeps the reloaded copy, which may carry edits made since, put at the temp node's place
  if the user moved the temp node. The selection of either copy carries over.

### Loads and Reloads

**Source:** `flowStore.ts` → `fetchData`, `notYetLoaded`, `forgetDrags`

- **Only the newest load writes.** A load overtaken by a newer one (of the same model or another), or by a
  reset, writes nothing and returns `null`: its read is older than the newer load's.
- **A reload keeps the canvas.** A reload of the model last loaded keeps the canvas as it is — nodes,
  flows, drag state and the default boundary id — until the answer replaces it. Any other load starts from
  an empty canvas.
- **A reload keeps the palette and the lock.** `openedEmpty`, and the unlocking of an empty model's canvas,
  are set only when a model is opened (a fresh load), not by a reload of it.
- **A save in flight wins.** At a load's answer, a node or flow with a save in flight stays as the store
  holds it, and the save's answer settles it: the load's copy, read before that answer, would otherwise be
  taken for a change made since. The root (the default boundary) with a save in flight stays the same way.
- **An unsaved move wins.** A node moved and not saved yet — it has a drag origin, as arrow-key moves
  waiting for the keys to rest do — also stays as the store holds it, and keeps its drag origin: the save
  of the move is still to come.
- **The selection carries over.** Every other loaded node or flow keeps the selection and the dragging and
  resizing state of the element it replaces, so a reload keeps the canvas highlight. It does not keep the
  measured size: the canvas measures the loaded copy afresh, and a boundary drawn larger than its saved
  size grows back to its minimum then (`BoundaryNode`).

A load's read may have been taken before a create was saved, so the answer alone could take a fresh element
off the canvas. The store therefore records the nodes and flows this client created, or is creating, that no
load has returned yet (`notYetLoaded`), each with the last load begun before it was placed: a created node is
placed at the swap (`swapCreated`, which waits for a drop), a flow as its create answers. A node not yet
placed has none. At a load's answer, beside what the load returned, the store keeps each such element the
load lacks if:

- **the load began before the element was placed** — its read may predate the save, or
- **the node is not placed yet** — its create puts it in place (`swapCreated`).

An element placed before the load began and missing from it is taken as deleted elsewhere, and is not kept.
A reload keeps the drag state of the nodes it keeps: every drag origin belongs to a node moved and not saved
yet, and every drop wait to a node still being created, and the reload keeps both as the store holds them.
The drag origin of a node the reload no longer holds (deleted elsewhere) is dropped at the answer, as it has
no place to go back to. Only a reset and a load of another model clear the drag state (`forgetDrags`).

---

## Deferred Update Mechanism

### Why Deferred Updates?

```
Timeline:
─────────────────────────────────────────────────────────────────────────►
    │                                    │                           │
    │                                    │                           │
  User drops                         User changes              Server returns
  component                          node name                 real node
    │                                    │                           │
    ▼                                    ▼                           ▼
  tempId created                   Update queued              Apply deferred
  API call starts                  (node pending)             updates to real ID
```

Without deferred updates, the name change would be lost because the temp node doesn't exist on the server yet.

### Update Detection

**Source:** `flowStore.ts` → `updateNode`

```typescript
const updateNode = async ({
  nodeId,
  updates,
  skipDeferredQueue = false
}): Promise<boolean> => {

  // Check if this is a temporary node
  if (!skipDeferredQueue && isPendingNode(nodeId)) {
    // Queue the update for later
    queueUpdateForTempNode(nodeId, updates)

    // Also update the UI optimistically: a merged copy, its crown-jewel class recomputed, replaces the temp node
    const tempNode = getNodeById({ nodeId })
    if (tempNode) replaceNode(nodeId, withCrownJewelClass(mergeEdit(tempNode, updates)))

    return true  // Indicate update was handled (queued)
  }

  // Not (or no longer) pending: translate a stale temp id to its real id, so a
  // late edit lands on the real node instead of re-queueing into a map that will
  // never flush again. The rest is the merge-project-send path below.
  const targetId = getRealNodeId(nodeId)
  // ...
}
```

`isPendingNode` is true only while the node is genuinely mid-creation. `applyDeferredUpdates` clears the
flag as its last act, so once the create has resolved an edit takes the `getRealNodeId` path instead of
the queue. What happens after that translation is the subject of
[Narrowing the Write](#narrowing-the-write) — the merge is *not* what gets sent.

### Applying Deferred Updates

**Source:** `flowStore.ts` → `applyDeferredUpdates`

```typescript
const applyDeferredUpdates = async (tempId: string, realId: string) => {
  const initial = deferredUpdates.value.get(tempId)
  if (!initial || initial.length === 0) {
    // Nothing queued — still retire the pending flag.
    pendingNodes.value.delete(tempId)
    deferredUpdates.value.delete(tempId)
    return
  }

  // Small delay to ensure the real node is fully created and in the store.
  await new Promise(resolve => setTimeout(resolve, 100))

  // Verify real node exists before applying
  const realNodeExists = getNodeById({ nodeId: realId }) || realId === defaultBoundaryId.value
  if (!realNodeExists) { /* warn, clear tracking, return */ }

  // Drain loop: re-check the queue after every round-trip, so updates queued DURING
  // the awaits (the node is still pending) are applied rather than dropped. `processed`
  // advances monotonically over the stable array instance, so nothing is double-applied.
  const MAX_FLUSH_ITERATIONS = 50 // runaway backstop
  let processed = 0
  while (true) {
    const queue = deferredUpdates.value.get(tempId)
    if (!queue || queue.length === processed) break
    const batch = queue.slice(processed)
    processed = queue.length

    // Fold this batch: latest class update wins; node updates deep-merge.
    let classId: string | undefined
    let nodeUpdates: object = {}
    batch.forEach(({ updates: update }) => {
      if ('classId' in update) classId = (update as any).classId
      else nodeUpdates = mergeEdit(nodeUpdates, update)
    })

    if (classId) await updateNodeClass({ nodeId: realId, classId })
    if (Object.keys(nodeUpdates).length > 0) {
      // skipDeferredQueue prevents infinite loop. updateNode reverts and returns
      // false silently on failure, so a failed deferred write is surfaced here.
      const ok = await updateNode({ nodeId: realId, updates: nodeUpdates, skipDeferredQueue: true })
      if (!ok) dtUtils.handleError({ action: 'applyDeferredUpdates', error: new Error(...) })
    }
  }

  // Stop accepting new deferred writes, atomically with the terminal length-check
  // above (no await in between): a late write either landed before the check — so it
  // was flushed — or runs after it, sees pendingNodes cleared, and updateNode
  // translates temp -> real directly.
  pendingNodes.value.delete(tempId)
  deferredUpdates.value.delete(tempId)
}
```

`updateNodeClass` routes through `dtClass.changeElementBinding` — the single sanctioned write path for the
`IS_INSTANCE_OF` / `REPRESENTS_MODEL` edges. A non-null `classId` binds
(`{ kind: 'CLASS', classIds: [classId] }`); a null one unassigns (`{ kind: 'NONE' }`), which also sweeps
SYSTEM-derived exposures server-side and takes away a model link as well. `updateRepresentedModel` binds a
model through the same mutation. On success both write the new binding into the local node
(`writeLocalBinding`), which sets `classId` or `representedModelId` and clears the other, so the canvas mark
for an element without a class follows at once. The returned `ChangeElementBindingResult` — not a boolean — is what callers branch
on to drive snackbar feedback (see the Class-change feedback pattern in
`Data architecture/IMPLEMENTATION_PATTERNS.md`).

**Update Priority:**
1. Class updates applied first (changes node type/schema)
2. Regular updates merged and applied second
3. Latest class update in a batch wins (if multiple)
4. Regular updates are folded together with `mergeEdit` (deep-merge rules)
5. The flag clears only after the queue has drained, so nothing queued mid-flush is lost

---

## Narrowing the Write

An interactive save carries two things: the element as this client last loaded it, and an `updates`
object naming what the user just changed. The store builds a merged copy of the node and puts it in
place of the live one, so the canvas renders the edit immediately — but **what the merge produces is not
what is sent**. The payload is
narrowed back down to the paths `updates` names, and relationship edits are sent as a *delta* against a
pre-merge baseline rather than as a whole-list replace.

Both halves exist for the same reason: two people editing the same model must not undo each other.

```
Two clients, one component, overlapping saves:
─────────────────────────────────────────────────────────────────────────►
  A loads component         B loads component
  (name "API", 1 control)   (name "API", 1 control)
         │                         │
         ▼                         │
  A saves { label }                │
  → sends name only                │
  → connects nothing               ▼
                            B saves { dataItems: [+d2] }
                            → sends the dataItems delta only
                            → A's new name survives; B's attach survives
```

Send the whole element instead, and B's save rewrites `name` back to "API". Send the whole list instead
of a delta, and B's save disconnects the control A just attached — in both cases silently, with a
success response to both parties.

### What the caller supplies

`updates` is the only part of a save that states intent, so it is what decides which fields travel. A
call site must therefore name **what the user changed**, not hand over the form's whole contents:

```typescript
// SettingsWindow.vue — each field enters `updates` only when it differs from what was loaded.
// `selectedItem` is re-pinned from the server's answer after every save, so it already holds
// "what this client last loaded", moving forward as writes land.
const loaded = selectedItem.value.data
res = await flowStore.updateNode({
  nodeId: selectedItem.value.id,
  updates: {
    data: {
      ...(pendingFormData.value.name !== (loaded.label || '') && { label: pendingFormData.value.name }),
      ...(pendingFormData.value.description !== (loaded.description || '') && { description: pendingFormData.value.description }),
      ...(crownJewel.value !== (loaded?.crownJewel === true) && { crownJewel: crownJewel.value }),
      ...links,
    },
  },
})
```

`data` stays present even when it ends up empty — an object with no keys names no path, so the
projection narrows to the id and a no-op save stays a no-op rather than widening back to the whole
element. The call is still made: it is what clears a fresh draft.

### The store side: merge, then project

**Source:** `flowStore.ts` → `updateNode`, `linkBaseline`; `apps/dt-ui/src/utils/editProjection.ts`

```typescript
// What this client believed the element's links to be, read BEFORE the optimistic merge.
const linkBaseline = (element: Node | Edge) => ({
  controls: Array.isArray(element.data?.controls) ? [...element.data.controls] : undefined,
  dataItems: Array.isArray(element.data?.dataItems) ? [...element.data.dataItems] : undefined,
})

// ...inside updateNode, for a node that is not pending:
const baselineConduits = node.type === 'BOUNDARY' && Array.isArray(node.data?.conduits)
  ? [...node.data.conduits]
  : undefined
const baselineLinks = linkBaseline(node)   // pre-merge: the only correct delta baseline
const snapshot = safeClone(node)           // pre-merge: the base of the confirmed state (see Update Failure)
const merged = withCrownJewelClass(mergeEdit(node, updates))  // a new object; `node` is left as it was
replaceNode(targetId, merged)              // what the canvas renders

// What gets SENT is narrowed to the fields this edit names.
const edited = projectEdit(merged, updates)

const answer = node.type === 'BOUNDARY'
  ? await updateBoundaryNode({ updatedNode: edited, baselineConduits, baselineLinks })
  : await updateComponentNode({ updatedNode: edited, baselineLinks })
```

Order matters and is load-bearing: the baselines and the snapshot are all taken **before** the merge,
from the old element, which `mergeEdit` never writes into. An edit applied to the element first would
make the baseline equal the new value, the delta empty, and the attachment would never be written at
all. It is also why the settings panel *names* its edit rather than assigning into `selectedItem` — an out-of-band write to the element poisons the baseline.

The response carries the whole element back, so the local node still converges onto whatever the other
client changed: `updateComponentNode` / `updateBoundaryNode` return the mutation result as an answer that
`updateNode` lays over the node's confirmed state (see [Usage in Node Updates](#usage-in-node-updates) and
[Update Failure](#update-failure-non-pending-node)).

### What `projectEdit` keeps

**Source:** `apps/dt-ui/src/utils/editProjection.ts` → `editPaths`, `projectEdit`

`editPaths(updates)` walks the edit into leaf paths; `projectEdit(source, updates)` rebuilds a fresh
object from `source` carrying only those paths. Four rules, each of which is a real case rather than a
precaution:

| Rule | Why |
|------|-----|
| **Arrays are leaves.** The walk does not descend into them. | The merge that produced the element replaces arrays wholesale rather than merging element-wise, so the projection must too. Descending would turn a conduit list into `data.conduits.0.justification` and rebuild a partial array from it. |
| **Presence is the test, not truth.** A named path travels whatever its value. | `zone: null` clears a zone, `crownJewel: false` un-marks a crown jewel, `parentId: ''` relocates a node to the root boundary. All three are real edits; a truthiness test drops all three. |
| **An object with no keys names nothing.** | An empty edit narrows to nothing instead of quietly widening back to the whole element — which is what lets a no-op save stay a no-op. |
| **The `id` always travels**, and a named path missing from `source` is skipped. | The id is not part of the edit; it is how the write addresses the element at all. Absent and explicitly-`undefined` mean the same thing to the writers, so skipping keeps the projection honest about what it holds. |

`updateDataFlow` does the same for edges — replace the live edge with `mergeEdit(live, updates)` through
`replaceEdge` (so a ticked checkbox does not clear itself while the server answers), then send
`projectEdit(merged, updates)` with `updates: {}`. The
narrowing cannot move into dt-core: the model import/update path (`DtUpdate`) shares that writer and
passes a fully-built edge with an `updates` object that names little or nothing, so narrowing there would
send almost nothing. dt-core still merges what it is given — an empty object here — which leaves the
projected edge as the whole of the input, and `projectEdit` builds a fresh object, so the writer never
receives the store's edge.

### The writer side: a field the element does not define is not written

**Source:** `packages/dt-core/src/dt-component/dt-component.ts` → `updateComponent`

Every field of the update input is gated on being defined on the node. The contract is one sentence:
**a field the element does not define is not written.**

```typescript
const controlsInput = linkInput(updatedNode.data?.controls, baselineLinks, 'controls')
const dataItemsInput = linkInput(updatedNode.data?.dataItems, baselineLinks, 'dataItems')

const variables = {
  componentId: updatedNode.id,
  input: {
    ...(updatedNode.data?.label !== undefined && { name: { set: updatedNode.data.label } }),
    ...(updatedNode.data?.description !== undefined && { description: { set: updatedNode.data.description } }),
    // The two axes are ONE edit and are gated together: reading them inside the guard is
    // what keeps a node carrying no position from throwing on `.x`.
    ...(updatedNode.position !== undefined && {
      positionX: { set: updatedNode.position.x },
      positionY: { set: updatedNode.position.y },
    }),
    ...(controlsInput !== undefined && { controls: controlsInput }),
    ...(dataItemsInput !== undefined && { dataItems: dataItemsInput }),
  },
}
```

The parent guard is a different kind of guard and is **not** optional: `parentBoundary.connect` filters on
an `eq` built from `parentNode` (dt-core's name for the parent; see [Canvas Integration](#canvas-integration)), and an undefined one produces a filter with no condition — matching
every boundary, after an unconditional `disconnect` has already run. An *empty* parent is the other case
and is a real edit meaning "put me at the root", i.e. the default boundary. `DtBoundary.updateBoundaryNode`
builds its input the same way.

### Relationship edits: delta, not replace

**Source:** `packages/dt-core/src/dt-utils/link-delta.ts` → `linkInput`, `buildLinkOps`

`linkInput` decides the shape of one link key. There are two different absences and collapsing them is
the one mistake that turns a bulk write into a delta against nothing:

| `current` | `baselines` | Shape emitted |
|-----------|-------------|---------------|
| absent | — | **Key omitted.** The element does not define this list, so it was not edited and must not be written. The conduit and import "safe node" passes rely on this. |
| present | absent | **Replace:** `{ disconnect: {}, connect: [...ids] }`. The caller is asserting the whole list — correct for an import or a bulk write. |
| present | present | **Delta:** `buildLinkOps(current, baselines[key] ?? [])` — connect only what was added, disconnect only what was removed, and omit the key entirely when nothing changed. A baseline that holds nothing for the key is a delta against an empty list, not a missing baseline. |

The replace shape's `disconnect` stays unconditional on purpose: `connect` compiles to a bare
relationship `CREATE`, so a disconnect that spared the incoming ids would re-create every already-attached
pair — one extra parallel edge per element per save.

The delta's cost is the mirror of that: two clients adding the **same** id at the same moment produce a
duplicate edge. That trade is deliberate — a duplicate is additive and invisible on read, a destroyed
attachment is neither. Both sides of the delta are de-duplicated and id-validated first; an unusable id
in the baseline would otherwise build a `disconnect` with no condition, clearing every edge of that type
on the element.

Boundary **conduits** take the same delta treatment through their own builder, with `baselineConduits` as
the pre-merge snapshot — see [Server re-pin keeps the baseline correct](#server-re-pin-keeps-the-baseline-correct)
and the dt-core conduit reconcile in
[Data Access Layer](../../dt-core/DATA_ACCESS_LAYER.md).

---

## Error Handling & Rollback

### Node Creation Failure

**Source:** `flowStore.ts` → `createComponentNode` (the `catch` block), `dropTempNode`

```typescript
const dropTempNode = (tempId: string) => {
  nodes.value = nodes.value.filter(n => n.id !== tempId)   // remove the failed optimistic node
  selectedItem.value = null
  pendingNodes.value.delete(tempId)                        // clean up all tracking state
  deferredUpdates.value.delete(tempId)
  tempNodeMapping.value.delete(tempId)
  dragOrigins.delete(tempId)
}

catch (error) {
  dropTempNode(tempId)

  // Set user-friendly error
  const errorMessage = handleApiError(error as Error, 'create component')
  setError(operationKey, errorMessage)

  return null
}
```

**Rollback Guarantees:**
- Optimistic node removed from UI
- Selection cleared
- All tracking maps cleaned up, the drag origin included
- Error message set for UI display

### Update Failure (Non-Pending Node)

`updateNode` **never rejects.** It snapshots the node before the optimistic merge and returns `false` on a
failed save (thrown error **or** no answer), `true` once the server's answer is in. Callers
therefore just check the boolean — no per-call-site `try/catch` is needed.

```typescript
const updateNode = async ({ nodeId, updates }): Promise<boolean> => {
  // ...pending check first (see Update Detection): a queued edit leaves the drag origin in place.
  const targetId = getRealNodeId(nodeId)

  // A move takes the place the move began from, if the user moved the node (see Drag rollback).
  const isResize = 'width' in updates || 'height' in updates
  const namesPlace = 'position' in updates
  const origin = namesPlace && isResize ? undefined : dragOrigins.get(targetId)
  if (origin !== undefined && namesPlace) dragOrigins.delete(targetId)

  const node = targetId === defaultBoundaryId.value ? defaultBoundary.value : getNodeById({ nodeId: targetId })
  if (!node) return false

  // Baselines and snapshot are all taken from the untouched node, BEFORE the optimistic merge
  // (safeClone = structuredClone + JSON fallback). See "Narrowing the Write".
  const baselineConduits = node.type === 'BOUNDARY' && Array.isArray(node.data?.conduits)
    ? [...node.data.conduits]
    : undefined
  const baselineLinks = linkBaseline(node)
  const cloned = safeClone(node)
  const snapshot = cloned && origin ? atOrigin(cloned, origin) : cloned
  const merged = withCrownJewelClass(mergeEdit(node, updates))
  const save = nodeSaves.begin(targetId, snapshot, updates)
  replaceNode(targetId, merged)
  const edited = projectEdit(merged, updates)   // only the paths this edit names

  let answer: Answer<Node> | null = null       // the server's fields, to be laid over a node
  try {
    answer = node.type === 'BOUNDARY'
      ? await updateBoundaryNode({ updatedNode: edited, baselineConduits, baselineLinks })
      : await updateComponentNode({ updatedNode: edited, baselineLinks })
  } catch (error) {
    // never re-throws
  }
  return settleNodeSave(targetId, save, answer)   // one settle, one replaceNode
}
```

**Overlapping saves.** dt-core does not queue two saves of one element (see
[The effective deduplication key](#the-effective-deduplication-key)), so they can answer in either order.
The store tracks them per element with a typed `saveTracker` — `nodeSaves` for nodes, `edgeSaves` for data
flows:

- Each element with a save in flight has a **confirmed state**: the snapshot taken when the first of the
  overlapping saves began, with each successful save's edit and then its answer laid over it, in the order
  the answers arrive.
- **The element shows** the confirmed state with the edits of the saves still in flight re-applied on top,
  in the order they began. An older answer never replaces a newer edit, and an older save still in flight
  stays visible — its answer still counts when it arrives.
- **A failure** takes back only its own edit; the edits of the other saves stay.
- **What differs from what the store means the element to be** is kept (`keepStoreChanges`). That target is
  the tracker's view — the confirmed state with the in-flight edits — set when a save begins and at each
  settle, and the fields are compared by value: the position and parent together, size, and each changed
  `data` key (a class binding, a new data-item link). So a move made while a save is in flight, between two
  saves, or not yet saved when a save that names no place begins keeps its place: the save of that move is
  still to come. `selected`, `dragging`, `resizing` and `measured` always come from the current element.

`settleNodeSave` looks the node up *afresh* (a concurrent delete/create/sync can change the array),
recomputes a component's crown-jewel class from the data it puts in place, and puts the outcome in place
through `replaceNode` — which reassigns `defaultBoundary.value` for the default boundary and re-pins
`selectedItem` — and **skips entirely** if the node was concurrently removed: it never resurrects a deleted
node. `updateDataFlow` settles a flow the same way through `edgeSaves` and
`replaceEdge`.

### Drag rollback

A drag moves the node in the store as it goes, so by the time the drop is saved the node itself no longer
knows where the drag began. `applyNodeChanges` therefore records a node's `position` and `parentId` in
`dragOrigins` on its **first user move** — a drag or an arrow key (`isUserMove` in
`apps/dt-ui/src/utils/nodeMoves.ts`; a resize's moves are not user moves). A move begun while a save of the
node is in flight records the node's last confirmed place rather than its optimistic one, and once the
node's saves have all settled and at least one was answered, the entry follows the confirmed place. When
`updateNode` receives an edit that names `position`, it takes that origin (clearing the entry) and builds
the snapshot with the node's place set back to it (`atOrigin`) — so a failed drop snaps the node back to where the move began,
not to where the pointer last was. A resize also names `position`, but its new size is already in the store,
so it leaves the entry alone and keeps the snapshot as it is. A save that names no position builds its
snapshot at an outstanding origin without taking it, so an unsaved move is not mistaken for the saved
place. A node that is moved but never saved keeps its entry, which still holds its last saved place.

The entry is keyed by the id `updateNode` resolves (`getRealNodeId`). A move of a node still being created is
queued and leaves the entry in place; at the swap, `swapCreated` moves it to the created node's id, for the
save the queued move becomes. A failed create drops it (`dropTempNode`), and clearing the nodes — a reset or
a load of another model (`fetchData`) — clears every entry (`forgetDrags`), since the places belong to nodes
no longer held. A reload of the model last loaded keeps the entries of the nodes it holds — each belongs to a
node moved and not saved yet, which the reload keeps as the store holds it — and drops, at its answer, the
entry of a node it no longer holds (deleted elsewhere) (see [Loads and Reloads](#loads-and-reloads)).

---

## Boundary Zoning Getters

Three read-only getters expose a boundary's **zoning** — its declared trust `zone`, business
`domains`, operational `planes`, and declared "approved channels" (conduits) — to the zoning
surfaces (the Zoning tab, the approved-channel dialog, the model-wide overview, and the diagram pill).
They are pure reads over `nodes.value` / `defaultBoundary.value`; no GraphQL is issued. Writes
flow through the existing `updateNode` path — these getters never mutate.

**Source:** `flowStore.ts` → `boundaryById`, `allBoundaries`, `effectiveZone`

| Getter | Signature | Returns |
|--------|-----------|---------|
| `boundaryById` | `(id: string) => Node \| null \| undefined` | The boundary node for `id` — the default boundary when `id` is `defaultBoundaryId`, otherwise the matching `type === 'BOUNDARY'` node from `nodes.value` (or `undefined` if none). |
| `allBoundaries` | `() => Node[]` | Every `type === 'BOUNDARY'` node in `nodes.value`. **A function, not a computed** (see note). |
| `effectiveZone` | `(boundaryId: string) => EffectiveZone` | The boundary's zone after inheritance — delegates to `resolveEffectiveZone(boundaryId, boundaryById, defaultBoundaryId)`. |

```typescript
const boundaryById = (id: string): Node | null | undefined =>
  id === defaultBoundaryId.value
    ? defaultBoundary.value
    : nodes.value.find(n => n.id === id && n.type === 'BOUNDARY')

// A function (not a computed) to match the store's convention and sidestep the deeply-generic
// canvas Node type under computed(); stays reactive when read inside a consumer's computed/render.
const allBoundaries = (): Node[] => nodes.value.filter((n: any) => n.type === 'BOUNDARY')

const effectiveZone = (boundaryId: string) =>
  resolveEffectiveZone(boundaryId, boundaryById, defaultBoundaryId.value || '')
```

### `allBoundaries` is a function, not a computed — by design

`allBoundaries` is exposed as a plain function rather than a `computed`. This matches the store's
getter convention (`getNodeById`, `boundaryById`) and sidesteps a TypeScript instantiation depth
issue with the deeply-generic canvas `Node` type under `computed()`. Reactivity is **not** lost:
because the function reads `nodes.value` on each call, invoking it **inside a consumer's own
`computed` or render function** re-tracks the `nodes` ref, so the consumer recomputes whenever
boundaries change. Callers must therefore call it inside their reactive scope — e.g.
`computed(() => flowStore.allBoundaries().map(...))` — rather than capturing the array once outside
one. The overview's row list, the picker's browse list, and the zoning tree are all built this way.

### `effectiveZone` and the inheritance contract

`effectiveZone` returns the `EffectiveZone` shape from `utils/effectiveZone.ts`:

```typescript
type EffectiveZone = {
  zone: Zone
  source: 'declared' | 'inherited' | 'default'
  from?: string // ancestor boundary id when source === 'inherited'
}
```

`resolveEffectiveZone` walks `node.parentId` upward (a missing or empty parent resolves to the
default boundary) to the nearest boundary with a non-null `data.zone`, capped at `MAX_DEPTH` (50)
and cycle-guarded. A match on the queried boundary itself is `'declared'`; a match on an ancestor
is `'inherited'` (with `from` set to that ancestor's id); reaching the top with nothing declared
returns `DEFAULT_ZONE` (`INTERNAL`) and `'default'`. Because the getter passes `boundaryById` as the
lookup, the walk also crosses into the default boundary. See
[the zoning utilities](../FRONTEND_ARCHITECTURE.md#boundary-zoning) for the full read-side.

### Server re-pin keeps the baseline correct

`updateBoundaryNode` re-pins `data.zone`, `data.domains`, `data.planes`, and `data.conduits` from the
mutation response after a successful save. This keeps the next save's optimistic-merge baseline aligned
with server truth, and is the reason `updateNode` snapshots the **pre-merge** conduit list as the conduit
delta baseline (`baselineConduits`; see [Narrowing the Write](#narrowing-the-write)), which
`updateBoundaryNode` then mirrors onto peer boundaries through `syncPeerConduits` — a `CONDUIT` is one
directed edge, and the mutation re-pins only the saved boundary, so without the mirror a peer's settings
would show a stale conduit list until a full model reload.

---

## Canvas Integration

The editor draws with Vue Flow (`@xyflow/vue`). The store holds the canvas library's own node and edge
shapes; dt-core reads and writes its own model types (`ModelNode`, `ModelEdge` in
`packages/dt-core/src/interfaces/model-graph-interface.ts`) and does not depend on the canvas library.

### The model/canvas adapter

**Source:** `apps/dt-ui/src/utils/canvasModel.ts`

One module translates between the two, at every point where the store calls dt-core or takes its
answer: `toCanvasNode` / `toCanvasEdge` on the way in, `toModelNode` / `toModelEdge` for a create and
`toModelNodeEdit` / `toModelEdgeEdit` for an update. An element's own fields ride `data` unchanged.
Where the shapes differ:

| Field | dt-core (`ModelNode`) | Canvas (`Node`) |
|-------|-----------------------|-----------------|
| Parent | `parentNode`: the parent boundary's id, `''` for the model's default boundary | `parentId`: a parent canvas node; none at the default boundary, which is no canvas node. An edit naming `parentId: ''` moves the node to the root. |
| Size | `width` / `height`, possibly unset or zero | Set only when non-zero, so the stylesheet's size holds (`canvasSize`) |
| Edge label / marker | Text | May also be a component (label) or an object (marker); toward dt-core a non-text label is dropped and a marker object is written as its `type` |

`canvasParentOf(parentBoundaryId, defaultBoundaryId)` gives the canvas parent of a server answer's
parent boundary. Code inside dt-ui works on `parentId` only; `parentNode` appears only on the dt-core side
of the adapter.

### Controlled canvas

**Source:** `components/DataFlow/DataFlow.vue` → `onNodesChange`, `onEdgesChange`, `onBeforeDelete`;
`flowStore.ts` → `applyNodeChanges`, `applyEdgeChanges`

The canvas is controlled: `<VueFlow :nodes :edges @nodes-change @edges-change>` draws only what the store
holds and reports each user action (a drag, a resize, a measurement, a selection) as a changeset.
`applyNodeChanges` / `applyEdgeChanges` apply the changeset to the raw array and **reassign** `nodes` /
`edges`, so every canvas change is an immutable update. Both then re-pin the selection to the store's
current object (see [Selection Tracking](#selection-tracking)), and `applyNodeChanges` first records the
start of any user move (see [Drag rollback](#drag-rollback)).

- **Removes are never applied from a changeset.** The delete key goes through `onBeforeDelete`, which
  opens the node or flow delete dialog and returns `false`; the store deletes once the dialog confirms.
- **A boundary resize moves the boundary alone.** While a boundary is resized from its top or left edge,
  the library would move its children back to keep their place on the canvas; `onNodesChange` drops those
  child position changes, so children keep their place inside the boundary (their positions are relative
  to it).
- **A child's arrow-key move is dropped when an ancestor moves in the same changeset.** The arrow keys move
  every selected node, a boundary and its children alike; the child moves with its boundary anyway, as it
  does in a drag.

### Element Replacement

**Source:** `flowStore.ts` → `replaceNode`, `replaceEdge`; `apps/dt-ui/src/utils/editProjection.ts` → `mergeEdit`

The canvas library adopts the store's node and edge objects as **non-reactive** (raw), so a write into one
of them in place reaches neither the canvas nor any other reader. Every node or edge write in the store is
therefore an immutable update:

- **`mergeEdit(element, updates)`** returns a merged *copy*, following `DtUtils.deepMerge`'s rules (nested
  objects merge, arrays and primitives replace, `__proto__` / `constructor` / `prototype` are skipped).
  Only the objects along a merged path are copied; untouched branches are shared with the original, which
  is left as it was.
- **`replaceNode(id, next)`** / **`replaceEdge(id, next)`** put the new object into a new array — every
  other element keeps its identity — and re-pin `selectedItem` if it shows that element. `replaceNode` also
  covers the default boundary, which is no canvas node: it reassigns `defaultBoundary` instead.
- **Creates** append through a new array (`nodes.value = [...toRaw(nodes.value), node]`), never `push`.

Server answers, class changes, conduit mirroring onto peer boundaries, and new data-item links all go
through these two functions.

### Node/Edge State

**Source:** `flowStore.ts` → state variables

```typescript
// Canvas state (the canvas library's Node/Edge shapes, from utils/canvasModel.ts)
const nodes = ref<Node[]>([])
const edges = ref<Edge[]>([])

// Related data
const controls = ref<Control[]>([])
const dataItems = ref<DataItem[]>([])
const modules = ref<Module[]>([])
```

### Crown-Jewel Node Class

A component flagged as a **crown jewel** (`data.crownJewel === true`) carries a
`crown-jewel` CSS class on its Vue Flow wrapper, which `DataFlow/Style/main.css`
renders as a discrete gold treatment (a south-east gold cast plus a gradient
hairline that dissolves toward the top-left; gold is the `crownjewel` theme token in
`plugins/vuetify.ts`). The General tab's **Crown jewel** button
(`SettingsTabs/SettingsGeneralTab.vue`, gated to components only) persists the flag
through `saveItem → updateNode → DtComponent.updateComponent`. Like every other field,
it travels only when the edit names it: `saveItem` includes `crownJewel` in `updates`
only when it differs from the loaded value, and `updateComponent` writes
`crownJewel: { set: ... }` only when the node defines it (see
[Narrowing the Write](#narrowing-the-write)) — which is what keeps a follow-up
association-only write from clobbering a flag set at create time.

The class rides Vue Flow's **`node.class`** (not a manual DOM `classList`), so it
survives the framework's re-renders. It is derived purely from `data.crownJewel` by
the module-level `crownJewelClass(data)` helper at every point a component node is
(re)built:

- **Load** — `mapComponent` (dt-core) copies `crownJewel` into `node.data`; the store
  maps it to the class as components enter `nodes.value`.
- **Create and edit** — `withCrownJewelClass` recomputes it on the created node at the
  swap and on every optimistic merge in `updateNode`, pending temp node included.
- **Update reconciliation** — the answer `updateComponentNode` returns re-derives the
  class from the `crownJewel` of the node it is laid over, since `UPDATE_COMPONENT`
  does not return the field. The data spread preserves `crownJewel`; only the stale class is
  recomputed. `settleNodeSave` recomputes it again from whatever it puts in place, so a
  failed save of the flag takes the class back with it.

Boundaries never set it (`componentType` is `null`, so the toggle is hidden and the
mapper runs for components only). The treatment layers over selection state, which
only changes the node fill.

### Selection Tracking

**Source:** `flowStore.ts` → `selectedItem`, `setSelectedItem`, `currentElement`, `repinSelection`

```typescript
// Currently selected element (node or edge)
const selectedItem = ref<Node | Edge | null>(null)

// Resolve by id to the store's current object: a canvas event's node may be an older copy of it.
const setSelectedItem = ({ item }: { item: Node | Edge | null }) => {
  selectedItem.value = item ? currentElement(item) : null
}
```

Because elements change by replacement, the selection must follow the newest object. `setSelectedItem`
resolves the item by id (an object the store does not hold is taken as it is); `repinSelection` does the
same after every canvas changeset, and `replaceNode` / `replaceEdge` re-pin it whenever they replace the
selected element.

**Selection During Optimistic Updates** (all inside `createComponentNode` / `createBoundaryNode`):
- Phase 1: `selectedItem.value = optimisticNode` (immediate)
- Phase 3: selection re-pinned when the temp node is replaced with the real one
- `catch`: selection cleared on failure

A failed *update* does the same: `settleNodeSave` (and `updateDataFlow` for a flow) puts the element back
without the failed edit through `replaceNode` / `replaceEdge`, so a selection pointing at that element is
re-pinned and the settings panel does not keep rendering an edit that was never saved.

### Boundary Nesting

**Source:** `flowStore.ts` → `createBoundaryNode`

Boundaries support hierarchical nesting. The parent is carried on the node itself (`newNode.parentId`,
which `toModelNode` hands to dt-core as `parentNode`), not as a separate argument. dt-core creates the node
in that parent and falls back to the default boundary when the node names none:

```typescript
const createBoundaryNode = async ({ newNode, classId }) => {
  const operationKey = 'createBoundary'
  const tempId = `temp-${Date.now()}`

  const optimisticNode = {
    id: tempId,
    type: newNode.type,
    position: newNode.position,                              // relative to the parent
    ...(newNode.parentId ? { parentId: newNode.parentId } : {}),
    data: {
      ...newNode.data,
      pending: true,
      label: newNode.data?.label || 'Creating boundary...'
    }
  }

  // Same three-phase pattern as components, via dtBoundary.createBoundaryNode({
  //   newNode, classId, defaultBoundaryId })
}
```

Nesting is re-expressed on update as `parentId`, which `toModelNodeEdit` writes as dt-core's `parentNode`
— an empty string means "the default boundary", which
is why the writers gate the parent on presence rather than truthiness (see
[Narrowing the Write](#narrowing-the-write)). `deleteBoundaryNode` uses the same path: before deleting,
it re-parents each direct descendant to the grandparent boundary and offsets its position by the deleted
boundary's, through ordinary `updateNode` calls.

`DataFlow.vue` saves moves and boundary minimums (`saveMoves`, `saveNodeMove`, `saveMinimum`):

- **Moves.** A drag saves every node it moved, not only the grabbed one. Arrow-key moves are saved the same
  way once the keys have rested for a short idle (`KEY_MOVE_SAVE_DELAY`). When the editor is left or
  another model is opened, pending arrow-key moves are saved at once (`flushKeyMovesBeforeLeave`), before
  the model is cleared.
- **Minimums.** After all the moves have answered, the minimum size of every boundary a node entered or
  left is saved **once**. A move that failed counts for neither boundary: it puts the node back and leaves
  both as they were. On leaving, the minimums are saved at once from the moves as the store already shows
  them, without waiting for the answers. A minimum is saved only when it differs from the boundary's
  current `minWidth` / `minHeight`.
- **Deletes and nested resizes.** After a delete, the minimum of the boundary the node was in is saved
  whatever the delete's outcome: a boundary delete moves the children up to that boundary first, so even a
  failed one may have changed it (an unchanged minimum is not saved, as above). A nested boundary's resize, once
  saved, saves the minimum of the boundary it is in (`BoundaryNode` emits `resize:end`, handled by
  `onBoundaryResized`). As a resize starts, the resized boundary's own minimum is also brought up to date
  (`onBoundaryResize`), a backstop for whatever left it stale (a minimum save that failed, say).
- **Palette drops.** A new node is created directly in the boundary it falls in, with its position
  relative to it. Once the create answers and the canvas has measured the new node, the minimum is saved
  for the boundary the node is in as the store holds it, since the user may have moved it during the
  create. A node no longer in the store (deleted meanwhile) saves nothing.
- **Drop targets.** A boundary still being created (pending) is never a drop target: it has no id the
  server knows yet.

The minimum is computed from the boundary's children as the store holds them (`flowStore.nodes` filtered
by `parentId`): the canvas's own node list reflects a store write only once it redraws, so a node just
moved in would be missing from it. A node still being created (pending) is not counted: its create may
fail, and once it answers, the palette drop saves the minimum of the boundary it is in.

---

## State Synchronization

### Sync Helpers

**Source:** `flowStore.ts` → `syncDataItems`, `syncControls`

When a node update returns related data (data items, controls), sync helpers ensure consistency:

```typescript
const syncDataItems = (newDataItems: DataItem[]) => {
  newDataItems?.forEach((dataItem: DataItem) => {
    const index = getDataItemIndexById({ dataItemId: dataItem.id })
    if (index !== -1) {
      // Update existing; facts the answer does not carry are kept (see Protection Facts below)
      dataItems.value.splice(index, 1, withCachedFacts(dataItem, dataItems.value[index]))
    } else {
      // Add new
      dataItems.value.push(dataItem)
    }
  })
  // Force reactivity
  dataItems.value = [...dataItems.value]
}

const syncControls = (newControls: Control[]) => {
  newControls?.forEach((control: Control) => {
    const index = getControlIndexById({ controlId: control.id })
    if (index !== -1) {
      controls.value.splice(index, 1, control)
    } else {
      controls.value.push(control)
    }
  })
  controls.value = [...controls.value]
}
```

### Usage in Node Updates

**Source:** `flowStore.ts` → `updateComponentNode`, `updateBoundaryNode`, `updateDataFlow`

```typescript
// Returns the server's answer, to be laid over the node (settleNodeSave); null if it failed.
const updateComponentNode = async ({ updatedNode, baselineLinks }): Promise<Answer<Node> | null> => {
  const updatedComponent = await dtComponent.updateComponent({
    updatedNode,                                        // already projected by updateNode
    defaultBoundaryId: defaultBoundaryId.value || '',
    baselineLinks,                                      // pre-merge link baseline, may be undefined
  })
  if (!updatedComponent) return null
  syncDataItems(updatedComponent.dataItems || [])
  syncControls(updatedComponent.controls || [])
  // The server's fields laid over a base node; class re-derived from the base's crownJewel.
  return base => ({ ...base, data: { ...base.data, label: updatedComponent.name /* ... */ } /* ... */ })
}
```

The dt-core method is `DtComponent.updateComponent` (the store's wrapper is what is called
`updateComponentNode`). Neither wrapper replaces the node itself, and neither is exported: `updateNode`
settles the save once and replaces the node once (see
[Update Failure](#update-failure-non-pending-node)). `updateBoundaryNode` returns its answer the same way
and calls the same two sync helpers; it also raises the `updateBoundary-<id>` operation flag, which the UI
binds to disable **Save** while a save is in flight. The flag is a counted in-flight save
(`beginCountedSave`, counts kept in `savesInFlight`), as are the `updateDataItem-<id>` and
`updateRepresentedModel-<id>` flags and the `createComponent`, `createBoundary` and `createDataItem` flags:
overlapping saves under one flag keep it raised until the last of them answers, so a settings save and a
minimum save, say, keep **Save** disabled until both have answered.
`updateDataFlow` builds the same kind of answer for a
flow and settles it through `edgeSaves`.

### Findings Revision

**Source:** `flowStore.ts` → `findingsRevision`, `noteFindingsChanged`; `linkValuesStore.ts`

A write can change findings on elements other than the one edited. `findingsRevision` is a counter that
`noteFindingsChanged()` raises after such a write. The store caches no findings: a view that shows some
watches the counter and reads its own again. The list of flows under a holding is the exception: it reads
its findings each time it opens, through `flowAnswersStore` (see
[The answers in the store](./SETTINGS_WINDOW.md#the-answers-in-the-store)).

| Raised after | Where |
|--------------|-------|
| A holding's values are saved | `linkValuesStore.save` |
| A reconcile of the open model's held-data findings ends, also a failed one: the write before it may have changed findings itself | `linkValuesStore.reconcile` |
| A data item's secrecy is saved | `flowStore.setDataProtectionFacts` |
| A data item's attributes are saved | `linkValuesStore`, following `setInstantiationAttributes` and `setInstantiationAttributesWithStaleCount` |
| Data items' own fields are saved from the holding views: once, after the last write, when at least one succeeded | `linkValuesStore.saveItemFields` |
| A data item's name is saved: the findings about it show the name. When the same save asks for a reconcile, only the reconcile raises it | `linkValuesStore`, following `updateDataItem` |
| An action on a holder's finding in a data item's About view (affirm, dispose, edit, delete, undo) | `DataDialog.vue` |

What triggers a reconcile is in
[Element Settings Window → Held-data findings](./SETTINGS_WINDOW.md#held-data-findings); the views that
watch the counter are in
[Keeping the findings current](./SETTINGS_WINDOW.md#keeping-the-findings-current).

---

## Protection Facts and Findings About an Item

**Source:** `flowStore.ts` → `setDataProtectionFacts`, `getExposuresAboutItem`

A data item's secrecy is written through a mutation of its own, apart from the item's other fields (see
[Protection Facts → A Data Item's Secrecy](../../dt-core/PROTECTION_FACTS.md#a-data-items-secrecy) and
[Link Values → A data item's secrecy](../../backend/LLD/LINK_VALUES.md#a-data-items-secrecy)).
The UI that calls it is in
[Element Settings Window → A data item's secrecy](./SETTINGS_WINDOW.md#a-data-items-secrecy).

| Action | Arguments | Returns | What it does |
|--------|-----------|---------|--------------|
| `setDataProtectionFacts` | `{ dataItemId, secrecyPeriod, secretUntil }` | `ProtectionFactsResult` | Writes the item's secrecy. Both fields are sent, the one not set as `null`; a year wins over a period when both are given. On success, the cached item takes both, and [`findingsRevision`](#findings-revision) goes up |
| `getExposuresAboutItem` | `{ dataItemId }` | `HeldExposureAbout[]` | Reads the findings about held data that name the item, each with the `holder` it is on, `null` when the platform cannot name one. Throws as `getExposures` does |

- **A refusal changes nothing.** `ProtectionFactsResult` is `{ success, errorCode, errorMessage }`, the last two `null` on success; with
  `success: false` the cache is left as it was and the caller shows `errorMessage`. A thrown call goes
  through `dtUtils.handleError` and answers `{ success: false, errorCode: 'FAILED' }` with a message of its own.
- **An answer after a reset is dropped.** The write captures `storeEpoch`; when the store was reset while
  it ran, the cache is not touched.
- **A save whose answer does not carry the facts keeps them.** Not every answer selects the facts. When an
  element save syncs a data item (`syncDataItems`) or `updateDataItem` replaces one, `withCachedFacts` keeps
  the cached `secrecyPeriod` and `secretUntil` where the fresh item has no such key.
- **The client calls.** Each action calls dt-core directly: `DtDataItem.setDataProtectionFacts` and
  `DtExposure.getHeldExposuresAbout` (see
  [GraphQL Operations → DtDataItem](../../dt-core/GRAPHQL_OPERATIONS.md#dtdataitem) and
  [DtExposure](../../dt-core/GRAPHQL_OPERATIONS.md#dtexposure)). `ProtectionFactsResult` and
  `HeldExposureAbout` come from `@dethernety/dt-core`.

---

## DtUtils Concurrency Patterns

### Promise-Based Mutex

**Source:** `packages/dt-core/src/dt-utils/dt-utils.ts` → `withMutex`

Serialises execution of the same operation — a real FIFO queue, not a "wait for whoever is in the map":

```typescript
private mutex: Map<string, Promise<any>> = new Map()

async withMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  // Chain each caller after the previous holder's *tail*, so at most one `fn` per key is
  // ever in flight. `prev.then(fn, fn)` runs ours once the predecessor settles regardless
  // of its outcome, so we never inherit the predecessor's rejection.
  const prev = this.mutex.get(key) ?? Promise.resolve()
  const run = prev.then(() => fn(), () => fn())
  const tail = run.then(() => {}, () => {})   // settle-only; what the next waiter chains on
  this.mutex.set(key, tail)

  try {
    return await run
  } finally {
    // Identity-checked: only ever remove our own entry, never a later waiter's.
    if (this.mutex.get(key) === tail) this.mutex.delete(key)
  }
}
```

**Mutex Key Pattern:**
```typescript
const mutexKey = `${action}-${JSON.stringify(variables)}`
// Example: "updateComponentNode-{\"componentId\":\"123\",\"input\":{...}}"
```

The serialised variables are part of the key, so the mutex serialises *identical* submissions only. Two
different edits of one element carry different variables, so they do not queue behind each other.

### Request Deduplication

**Source:** `dt-utils.ts` → `withDeduplication`, `performMutation`

Lets identical in-flight submits share one promise:

```typescript
private requestDeduplicator = new Map<string, Promise<any>>()
private requestMetadata = new Map<string, { timestamp: number; count: number }>()

private async withDeduplication<T>(
  key: string,
  operation: () => Promise<T>,
  ttl: number = 15000
): Promise<T> {
  // Join an in-flight request under this key, if any.
  const existing = this.requestDeduplicator.get(key) as Promise<T> | undefined
  if (existing) {
    const metadata = this.requestMetadata.get(key)
    if (metadata) metadata.count++
    return existing
  }

  // Start a new request. Clear the TTL timer on settle, and evict only if the stored
  // entry is still *this* promise, so a stale timer can never drop a newer entry
  // mid-flight. The TTL is a leak backstop only — mutations no longer retry, so it
  // comfortably exceeds any single operation's lifetime.
  let timer
  const promise = operation().finally(() => { /* clearTimeout + identity-checked evict */ })

  this.requestDeduplicator.set(key, promise)
  this.requestMetadata.set(key, { timestamp: Date.now(), count: 1 })
  timer = setTimeout(() => { /* identity-checked evict */ }, ttl)

  return promise
}
```

### The effective deduplication key

**Source:** `dt-utils.ts` → `performMutation`

Callers pass a readable `deduplicationKey` — `update-component-<id>`, `update-boundary-<id>`,
`update-dataflow-<id>` — but that string is **not** the key requests are joined on. `performMutation`
folds the serialised variables in:

```typescript
const mutexKey = `${action}-${JSON.stringify(variables)}`
const exec = () => this.withMutex(mutexKey, () => this.executeActualMutation(...))

if (deduplicationKey !== false && deduplicationKey) {
  const dedupKey = `${deduplicationKey}::${mutexKey}`
  return await this.withDeduplication(dedupKey, exec)
}
return await exec()
```

The consequence is worth stating plainly, because the caller-supplied key reads as if it were per-element:

- **Identical** submits (same action, same variables — a double-clicked Save) collapse onto one in-flight
  promise and one network call.
- **Different** writes that happen to share an id-only caller key do *not* collapse — and equally, they do
  not serialise, because `mutexKey` differs too. Two saves of one element issued back to back run
  concurrently. Do not assume they queue.

Dedup sits *outside* the mutex, so identical rapid submits share one flight rather than serialising and
then re-executing. `deduplicationKey: false` disables joining entirely — every delete passes it.

Element-level ordering, where it is needed, is enforced above dt-core: the flow store's save tracker
folds an element's answers in the order they arrive and re-applies its in-flight edits in the order they
began (see [Update Failure](#update-failure-non-pending-node)),
and `updateBoundaryNode` raises a counted `updateBoundary-<id>` operation flag that keeps **Save** disabled
until the last overlapping save answers (see [Usage in Node Updates](#usage-in-node-updates)).

### Deep Merge Utility

**Source:** `dt-utils.ts` → `deepMerge`

The flow store no longer calls it: it writes into its target, and the store's elements must be replaced,
not written into (see [Element Replacement](#element-replacement)). `mergeEdit` applies the same rules
without writing:

```typescript
deepMerge (target: any, updates: any) {
  // Own enumerable keys only, and reuse an existing nested value only when it is an own
  // object — never resolve or write through inherited members onto shared built-ins.
  for (const key of Object.keys(updates)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (updates[key] && typeof updates[key] === 'object' && !Array.isArray(updates[key])) {
      // Recursive merge for nested objects
      const existing = Object.hasOwn(target, key) ? target[key] : undefined
      target[key] = (existing && typeof existing === 'object') ? existing : {}
      this.deepMerge(target[key], updates[key])
    } else {
      // Direct assignment for primitives and arrays
      target[key] = updates[key]
    }
  }
  return target
}
```

**Arrays are replaced, not merged** — which is exactly why `projectEdit` treats them as leaves
(see [Narrowing the Write](#narrowing-the-write)).

### Retry with Exponential Backoff

**Source:** `dt-utils.ts` → `retryNetworkOperation`

**Queries only.** Mutations are deliberately *not* retried: a network-classified failure (timeout, 502,
504) may mean the write already committed server-side, so a blind retry risks a duplicate node. Only
`performQuery` wraps its work in this helper.

```typescript
private async retryNetworkOperation<T>(
  operation: () => Promise<T>,
  config: RetryConfig = DEFAULT_NETWORK_RETRY
): Promise<T> {
  let lastError: any

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    try {
      return await operation()
    } catch (error) {
      lastError = error

      // Only retry network/transport failures
      if (attempt === config.maxRetries || !this.isNetworkError(error)) {
        throw error
      }

      // Exponential backoff: 1s, 2s, 4s (capped at maxDelay)
      const delay = Math.min(
        config.baseDelay * Math.pow(2, attempt),
        config.maxDelay
      )

      console.warn(`Retrying (attempt ${attempt + 1}/${config.maxRetries + 1}) after ${delay}ms`)
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }

  throw lastError
}
```

**Default Configuration:**
```typescript
const DEFAULT_NETWORK_RETRY = {
  maxRetries: 3,
  baseDelay: 1000,  // 1 second
  maxDelay: 5000    // 5 seconds cap
}
```

---

## Error Classification

### Error State Management

**Source:** `flowStore.ts` → `setError`, `clearError`, `setOperationLoading`

```typescript
const errors = ref<Record<string, string>>({})
const operationStates = ref<Record<string, boolean>>({})

const setError = (key: string, message: string) => {
  errors.value = { ...errors.value, [key]: message }
}

const clearError = (key: string) => {
  const newErrors = { ...errors.value }
  delete newErrors[key]
  errors.value = newErrors
}

const setOperationLoading = (operation: string, loading: boolean) => {
  operationStates.value = { ...operationStates.value, [operation]: loading }
}
```

**Key Pattern:**
- Operation-specific error keys isolate failures
- Examples: `createComponent`, `createBoundary`, `updateBoundary-<nodeId>`,
  `updateRepresentedModel-<nodeId>`
- UI can display errors per-operation without interference; the same keys drive
  `isOperationLoading`, which is how **Save** is disabled mid-save

### handleApiError

**Source:** `flowStore.ts` → `handleApiError`

Classifies a transport error into a user-facing message. It does not throw and does not log the raw
error to the user:

```typescript
const handleApiError = (error: Error, action: string): string => {
  const errorMessage = error.message || error.toString()

  if (errorMessage.includes('401') || errorMessage.includes('unauthorized')) return 'Please log in again to continue'
  if (errorMessage.includes('403') || errorMessage.includes('forbidden')) return 'Access denied to this resource'
  if (errorMessage.includes('404') || errorMessage.includes('not found')) return 'Resource not found'
  if (errorMessage.includes('network') || errorMessage.includes('fetch')) return 'Connection failed. Please check your internet connection.'
  if (errorMessage.includes('timeout')) return 'Request timed out. Please try again.'

  return `Failed to ${action}. Please try again.`
}
```

Transport-level diagnostics are logged separately by `DtUtils.handleError`, which the store calls on the
paths that have no user-facing message of their own.

---

## Complete State Reset

**Source:** `flowStore.ts` → `resetStore`

```typescript
const resetStore = () => {
  // Clear Vue Flow state and related data
  nodes.value = []
  edges.value = []
  controls.value = []
  dataItems.value = []
  modules.value = []

  // Clear model context
  modelId.value = undefined
  currentModel.value = null
  defaultBoundaryId.value = undefined
  selectedItem.value = null
  mitreAttackTactics.value = []
  activeModelLoad = null        // in-flight model-load guard; plain let, not a ref

  // Clear error and loading states
  clearAllErrors()
  isLoading.value = false
  operationStates.value = {}
  savesInFlight.clear()         // counted in-flight saves; a plain Map, not a ref

  // Clear temporary node tracking
  pendingNodes.value.clear()
  tempNodeMapping.value.clear()
  deferredUpdates.value.clear()
  notYetLoaded.clear()          // created elements no load has returned yet; a plain Map
  loadedModelId = null          // so the next load starts from an empty canvas
  forgetDrags()                 // drag-rollback origins, and any swap waiting for a drop
  nodeSaves.clear()             // overlapping-save tracking (saveTracker), not refs
  edgeSaves.clear()

  // Reset UI preferences (components change edit mode through setEditMode)
  editMode.value = false
  openedEmpty.value = false
}
```
