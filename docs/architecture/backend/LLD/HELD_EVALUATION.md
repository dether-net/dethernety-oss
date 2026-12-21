# Held-Data Evaluation

## Overview

**Held-data evaluation** writes findings about the data a holder holds. A data class can carry **held rules** (`held_exposures` in its policy). For each data item a component or boundary holds, the platform evaluates the item's data-class rules on what it knows about that one copy: the [judged link values](#judged-link-fields) modules record on the holding, the item's own facts, and the holder's type. The results become **held findings** on the holder.

- A **holder** is a component of type store, process or external entity, or a security boundary (see [Glossary → Holder](../../../GLOSSARY.md)).
- A **pair** is one holder and one data item it holds, through one or more `HANDLES` edges.
- A **unit** is one holder and one data class: every pair of the holder whose item is bound to that class.
- A **held finding** is an `Exposure` attached to the holder (`HAS_EXPOSURE`), bound to the data class (`IS_EXPOSURE_OF`), with `heldData = true`, related to the items it is about (`(e:Exposure)-[:AFFECTS_DATA]->(d:Data)`). There is one per unit and finding name (see [Schema → Exposure](./SCHEMA.md#exposure)).

The module side, the rule and its input, is in [DTModule Interface → Held-data rules](../../modules/DT_MODULE_INTERFACE.md#held-data-rules). This page covers what the platform does: which pairs it evaluates, how it writes the findings, how it knows they are out of date, and what starts an evaluation.

**Sources:**

| File | What it holds |
|------|---------------|
| [`held-evaluation.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held-evaluation.service.ts) | `HeldEvaluationService`: evaluation, the write, reconcile, sweeps |
| [`held/held-cypher.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held/held-cypher.ts) | Every statement, and `readHolderState` |
| [`held/held-plan.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held/held-plan.ts) | Planning a holder, the fingerprint, staleness and the review flags |
| [`held/held-stamp.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held/held-stamp.ts) | The stamp format and the evaluator part |
| [`held/held-input.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held/held-input.ts) | Building a pair's `HeldInput` from the graph |
| [`held/held-judged.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held/held-judged.ts) | The judged link fields: their input values, the no-finding check and the declarations hash |
| [`held/held-merge.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held/held-merge.ts) | Merging a unit's results into one finding per name |
| [`held-findings-resolver.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held-findings-resolver.service.ts) | `reconcileHeldFindings` and `findingEvaluationContext` |
| [`held-evaluation.port.ts`](../../../../apps/dt-ws/src/gql/resolver-services/held-evaluation.port.ts) | The port the writers of link values and of a data item's secrecy call; bound to `HeldEvaluationService` |

---

## Model scope

Every read keeps to one model. Nothing is evaluated or written for a holder of another model.

| Element | In model `M` when |
|---------|-------------------|
| Data item | `M` contains it (`(M)-[:CONTAINS]->(Data)`) |
| Holder | Its tree reaches a root boundary `M` contains: `(holder)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(M)` |
| Data flow | The tree of a component at **either** end reaches a root boundary `M` contains: `(flow)-[:FLOWS]-(:Component)-[:BELONGS_TO*0..50]->…` |

- **A data flow is never a holder.** Its models are read only to authorize [`findingEvaluationContext`](#findingevaluationcontext) on one of its findings.
- **At most 50 levels.** Every tree walk is bounded at 50 `BELONGS_TO` hops. An element deeper than that below its root boundary is in no model for held evaluation.
- **A holder in several models is never evaluated.** A holder whose tree reaches more than one model is refused: no model's evaluation writes on it, as each would undo the other's findings, stamps and dispositions. It is logged as a warning naming the holder's id only. Its existing held findings stay as they are; the [orphan removal](#removing-orphaned-held-findings) leaves it out too.
- **A holder's holdings** count only items of the same model.

---

## Units and pairs

`readHolderState` reads one holder for a model: the holder, its in-model holdings with each item's data-class bindings, and its held findings. `planHolder` turns that into units.

**Pairs left out of every unit:**

- **A holder type the rules do not cover.** The holder's type maps to `STORE`, `PROCESS`, `EXTERNAL_ENTITY` or `BOUNDARY` (`linkHolderTypeOf`). A component of any other type has no pairs.
- **An item with no live data-class binding.** A binding to a class no module holds, and that no module dropped, is ignored.
- **The boundary skip.** A boundary does not evaluate an item that another holder inside it also holds: that holder's pair covers the copy. The check walks upward from each other holder of the item, never down the boundary's subtree.

**Units:**

- **One per data class** the holder's pairs are bound to. An item bound to two data classes is in two units. An item bound to one class twice has its answers merged, as the save merges them.
- **An orphaned class** (one a module dropped, `HAS_ORPHANED_CLASS`) still forms a unit with its pairs. It is never evaluated, and its findings and stamps are kept. Element findings of an orphaned class are kept the same way.
- **A class with held findings and no pair** is still a unit, so its findings are removed.

**Shared findings.** A held finding connected to a second element (more than one `HAS_EXPOSURE` parent) is **shared**. It is left out of the unit's findings, and the held path never writes, deletes or flags it, and never writes a finding of the same name for the unit.

---

## Routing: who evaluates a unit

`moduleFor` picks the module from the data class's `HAS_CLASS` modules:

| The class is held by… | Outcome |
|-----------------------|---------|
| No module, or more than one | **Skipped** |
| A module that is not loaded (or not healthy) | **Skipped** |
| A loaded module whose version differs from the version the graph records for it (an instance on another version during a rolling deployment) | **Skipped**: the unit is left to an instance that runs the recorded version |
| Any module, when an existing entry for the class on any edge of the unit's pairs names a [held-evaluation revision](#stamps) higher than this instance's `HELD_EVALUATION_REVISION` (an instance on an older platform during a rollout) | **Skipped**: an older platform never overwrites what a newer one derived |
| A loaded module without `getHeldExposures` (such as a remote module) | **Evaluated to no findings**, and stamped, as a class without held rules is |
| A loaded module whose `evaluatesWithCallerTokenOnly()` is `true` | **Skipped** |
| A loaded module with `getHeldExposures` | **Evaluated** |

- **Evaluation.** `getHeldExposures(pair.input, classId)` once per pair, without a caller token. A unit's pairs, and a holder's units, are evaluated concurrently, outside any transaction.
- **Pairs the platform decides itself.** A pair whose `item.secrecy_period` is `not_secret`, or whose [judged value](#judged-link-fields) is one of its field's `noFinding` answers has no held finding (`heldPairHasNoFinding`). The judged case acts for every data class at that holding, whichever module declared the field. `getHeldExposures` is not called for it. The pair is written and stamped like any evaluated pair whose rules returned nothing, so an existing held finding about that item is deleted, or narrowed to its other items. The input still carries these values. This applies only to units that reach evaluation; a unit skipped before any call (above) is unchanged.
- **Skipped, or a module error.** Nothing is evaluated, deleted or stamped for the unit: its findings and stamps stay. Only a disposition whose input changed is flagged for review (see [Review flags](#review-flags)).
- **A version that is missing** (in the graph, or in what the loaded module reports) does not skip the unit: it is evaluated and stamped with an empty evaluator part, which is never current (see [Stamps](#stamps)).
- **A unit with no pair** is written with no findings, whatever its module, so its findings go.

---

## Judged link fields

A module can mark some of its link fields `judged` (see [DTModule Interface → Judged link fields](../../modules/DT_MODULE_INTERFACE.md#judged-link-fields)). Their values are the `holding` part of the held input; every other contributed key stays out of it.

**In the input** (`judgedHoldingValues`, `held/held-judged.ts`). For every loaded module whose accepted link contributions have judged fields, the holding gets `holding.<prefix>.<name>`, the name being the key without `dtx_<prefix>_`:

- one of the field's declared answers;
- `"unrecorded"` when nothing is recorded, or the stored value is not one of its answers;
- `null` when the field does not count (its `showWhen` is not met; `hiddenLinkKeys`).

Parallel edges are read weakest first by the contribution's order. A pair whose judged value is a `noFinding` answer of its field has no held finding (see [Routing](#routing-who-evaluates-a-unit)).

**In the stamp.** The evaluator part names a hash of the judged declarations (see [Stamps](#stamps)), so a change of any module's judged fields makes every unit stale.

**The mark.** An install records on each `Module` node whether the module declares judged fields (`declaresJudgedFields`): `true` when its last answer declares judged keys, accepted or not; `false` for no hook, a `null` answer or nothing judged. An answer that could not be read (the hook threw, did not answer in time, or answered what is not plain data) leaves the mark as it was. See [Module Management Service → The judged link fields mark](./MODULE_MANAGEMENT_SERVICE.md#the-judged-link-fields-mark).

**The gate** (`decide`). `readHolderState` also reads the marked modules (`JUDGED_MODULES_CYPHER`) in the same transaction, and the plan's fingerprint includes them, so the write's re-read sees an install made between the plan and the write. Right after each read, the gate and the judged declarations to plan with are decided in one step. A marked module **blocks** when its loaded version is missing (it is not loaded, or not healthy), its recorded version is missing, the two differ, or its contributions were not accepted (a rejected answer, a prefix two modules claim included). While any marked module blocks, held evaluation **evaluates and writes nothing**: every held finding and stamp stays as it is, and no disposition is flagged. A module whose node is gone (uninstalled) holds nothing back; its fields then read as missing.

**A failed hook.** The mark is left as it was, and a module whose answer cannot be read has no accepted contributions. So a module marked `true` holds evaluation back until it loads cleanly.

**Catch-up** (`noteHeldBack`). The service keeps the modules that hold evaluation back, each with its reason (`heldBackReason`: `not loaded`, `no recorded version`, `another version` or `contributions not accepted`). It logs a warning, `Held findings left as they are: a module that declares judged link fields is not loaded as the graph records it` with `modules: [{ name, reason }]`, only when the set of modules or any reason changes. When a decision finds the gate open after it was closed, it logs `Held findings evaluated again: every module that declares judged link fields is loaded as recorded` and requests a [sweep](#sweeps) of every model. The gate can be decided inside a holder's exclusion, so the sweep is started outside every element's exclusion (`SetInstantiationAttributesService.outsideExclusive`, an `AsyncLocalStorage` exit); otherwise the [re-entrancy guard](#the-re-entrancy-guard) would refuse it at that holder. The opening is noticed by the next pass that reads a holder, so on a quiet system the catch-up waits for the next write, install or start.

---

## Merge

`mergeHeldResults` turns a unit's per-pair results into one finding per name. The result does not depend on the order of the pairs.

- **The definition** is the output with the highest `score`. A missing score ranks below any number. A tie goes to the smallest item id.
- **The techniques** (`exploitedBy`) are the union, one per (label, property, value). A justified reference wins over a bare one.
- **The items** are the items whose results named it, sorted; the write relates the finding to them.
- **Dropped:** a result without a usable name.
- **The definition's other fields**, `questionKey` included, come with the highest-scored output.
- **Order:** sorted by name.

---

## The write transaction

Each holder is evaluated and written under its exclusion on this instance (`runExclusive(holderId, 'held')`), in one short write transaction.

```mermaid
sequenceDiagram
    participant HE as HeldEvaluationService
    participant M as Module
    participant DB as Graph database
    HE->>DB: read transaction: readHolderState, then plan (fingerprint)
    HE->>M: getHeldExposures per pair (outside any transaction)
    HE->>DB: write transaction begins
    HE->>DB: lock the items held and related, ascending id
    HE->>DB: lock the holder
    HE->>DB: readHolderState again, plan again
    alt fingerprint differs
        HE->>DB: throw HeldWriteMismatch, roll back, try again (3 attempts)
    else fingerprint equal
        HE->>DB: per unit: upsert, mark, delete obsolete, flag, stamp, clear
        HE->>DB: commit
    end
```

1. **Plan** from a read transaction: the holder's state and its units (see [Units and pairs](#units-and-pairs)).
2. **Evaluate** every unit, outside any transaction. The evaluator part of the stamp is read **before** the rules run, so a stamp never names a newer policy than the one evaluated.
3. **Lock** every in-model item the holder holds, together with every item its held findings are related to (`plan.lockItemIds`: unlinking one writes on it), in ascending id order, then the holder, by its label (`writeLockClause`). The order is fixed, so two holders sharing items lock them in the same order.
4. **Re-read** the holder's state inside the transaction and plan again. The plan's **fingerprint** covers everything the write depends on: the holder type, the items, and per unit the class, its stored policy hash, its modules and their graph version, whether it is orphaned, each pair's input hash, its held findings (id, name, related items, item count, whether flaggable) and its shared names. A different fingerprint throws `HeldWriteMismatch`; the transaction rolls back, and the holder is planned and evaluated again.
5. **Write** each unit (below), and commit.

**Retries.** At most 3 attempts (`HELD_WRITE_ATTEMPTS`). After that the holder's pairs keep their old stamps, a warning is logged, and the next reconcile repairs them. On Memgraph, a conflict retried by `executeWrite` runs the re-read again. A holder deleted or moved out of the model by the time of the re-read writes nothing. A holder found in several models writes nothing and is not retried.

**Per unit**, inside the transaction:

1. **Upsert** the merged findings, except names a shared finding holds, through `upsertExposuresInTx` on the holder with the data class (the save's own writer, with its link reconcile and link-change flag; see [Set Instantiation Attributes → Tx-bound helpers](./SET_INSTANTIATION_ATTRIBUTES.md#tx-bound-helpers-shared-with-changeelementbinding)). A name the writer cannot store is not marked and not named in the stamps.
2. **Mark** each stored finding `heldData = true`, relate it to its items (`AFFECTS_DATA`), and unlink the items it is no longer about. It also stores `aboutDataCount`, the number of items it was written for (internal, not served), and removes the `aboutDataIds` property a finding written before the relation still holds (`markHeldCypher`).
3. **Delete** the class's held findings the rules no longer return.
4. **Flag** for review the findings whose input changed (see [Review flags](#review-flags)).
5. **Stamp** every `HANDLES` edge of each evaluated pair (see [Stamps](#stamps)).
6. **Clear** the class's stamp from the holder's other `HANDLES` edges: items that left the unit, and skipped boundary pairs. A pair that comes back later holds no stamp, and is evaluated again.

**The single-parent rule.** Mark, delete and flag act only on a SYSTEM held finding (`createdBy` is `'SYSTEM'` or null) with **exactly one** `HAS_EXPOSURE` parent. Each statement locks the finding before it counts the parents, so an edge another element commits meanwhile is never deleted with the finding. User findings are never touched.

**Statements.** Every write is anchored at a labelled element by id and expands outward. The holder label is interpolated only from the closed set `Component`, `SecurityBoundary`.

---

## Stamps

Each `HANDLES` edge of an evaluated pair records, per data class, what the held findings about that item were last derived from. The property is `dethernety_held_stamp`, a list with one entry per data class of the item:

```
<classId><U+001F><evaluator part><U+001F><input hash><U+001F><names hash>
```

| Part | What it is |
|------|------------|
| `classId` | The data class. Writing a class's entry replaces only that class's entry |
| Evaluator part | `<policyHash>@<loadedModuleVersion>@<judgedHash>@<HELD_EVALUATION_REVISION>`, or empty |
| Input hash | `canonicalInputHash` of the pair's `HeldInput` |
| Names hash | The hash of the sorted names of the held findings stored about the item for this class |

**The evaluator part.** It names the policy, the module version that evaluated it, the judged link field declarations, and the platform's held-evaluation revision:

- **`policyHash`** is the class's stored `policyHash` when the module vouches for it (`policyHashToStamp`, as for element stamps; see [Set Instantiation Attributes → The policy stamp](./SET_INSTANTIATION_ATTRIBUTES.md#the-policy-stamp)).
- **`loadedModuleVersion`** is the version of the module **this instance has loaded**, as its metadata reported it (`getLoadedModuleVersion`). It must equal the graph's `:Module.version`, which the last install wrote.
- **`judgedHash`** is the first 16 hex characters of a sha256 over every loaded [judged field](#judged-link-fields): its module's prefix, its key, its `weakestFirst` order (which lists exactly its answers, so reordering the `oneOf` for display changes nothing), its sorted `noFinding` answers and its own `showWhen` rule (`judgedDeclarationsHash`). It is `-` when nothing is judged. A change of the declarations makes every unit stale.
- **`HELD_EVALUATION_REVISION`** is a platform constant in `@dethernety/dt-module` (now `3`). It is raised with any platform change to how the held input is built, the rules are called or the findings are written that no module version shows. Raising it re-evaluates every held finding once. Revision `2` made the platform decide that a `not_secret` item has no held finding, without calling the rules (see [Routing](#routing-who-evaluates-a-unit)), so every held unit is evaluated once more after the upgrade. Revision `3` brought [judged link fields](#judged-link-fields) into the held input and the no-finding decision. The revision stays the last part, so an instance on an older revision still reads a newer one: an entry's revision is read back as the integer after the evaluator part's last `@`; an entry in the earlier format (the policy hash alone) names none. An instance meeting an entry with a higher revision than its own [skips the unit](#routing-who-evaluates-a-unit), so during a rollout of the platform an older instance never overwrites what a newer one derived.

The part is **empty**, and the entry is never current, when the policy cannot be named, a version is missing (on either side, or reported as `unknown`), the two versions differ, the version holds the separator, or the judged hash is empty or holds an `@`. An empty entry still keeps the input hash, which the review flags compare against. (An instance whose loaded version differs from the graph's does not reach the stamp: it [skips the unit](#routing-who-evaluates-a-unit).)

**The names hash** catches a finding renamed, deleted or never stored: the entry names other findings than the holder has, so the unit is stale once and the next evaluation repairs it.

**A pair's entry.** A pair can have several parallel `HANDLES` edges. Its entry for a class is the one every edge holds; none when an edge holds none or the edges disagree.

**Platform-owned.** The property is outside the link-value key pattern, so it is never read, written or exported as a link value, and it is not in the GraphQL schema.

**Migration from the earlier format.** Entries written before the evaluator part held the policy hash alone. Such an entry never equals the current evaluator part, so the first reconcile after the upgrade (the [start sweep](#sweeps)) re-evaluates and re-stamps every held pair once. A second reconcile evaluates nothing.

---

## Staleness

`unitIsStale` decides, without evaluating, whether a unit's findings may no longer follow what they were derived from. A unit is stale when:

- it has no pair left but still has findings;
- one of its findings is related to an item no longer in the unit;
- one of its findings is related to fewer items than its `aboutDataCount` (an item was deleted, and its relation with it), or has no count (written before the relation);
- one of its pairs has no entry for the class on every edge, an entry with an empty or different evaluator part, or a different input hash;
- one of its pairs' names hash differs from the names of the unit's single-parent held findings about the item.

A unit that would be **skipped** (see [Routing](#routing-who-evaluates-a-unit)) is stale only when it has a flaggable finding whose input changed, so that the flag is written.

A holder is stale when any of its units is. A holder whose state cannot be read now counts as not stale and is logged; a later reconcile tries again.

### Review flags

A held finding with a disposition that is not yet stale is **flaggable**. The held path sets `dispositionStale = true` on it when:

| The unit was… | A flaggable finding is flagged when |
|---------------|-------------------------------------|
| Evaluated | The rules still return it, and its item list changed, it lost an item to a deletion, or one of its items' inputs differs from the input hash its pair's previous entry recorded (no previous entry counts as a change) |
| Skipped, or its module failed | It lost an item to a deletion, one of its items' inputs differs from its pair's entry, or it is related to an item no longer in the unit. Nothing else is written |

A finding **lost an item to a deletion** when its `aboutDataCount` is set and differs from the number of items it is still related to (`lostAnItem`): deleting an item takes its relation with it. A finding with no count, written before the relation, is not counted as one.

A finding the rules no longer return is deleted with its disposition, not flagged. The element's own stale flip on an answer change never flags a held finding: a held finding follows the held data's input, not the holder's own answers (see [Set Instantiation Attributes → Held-data findings and the save](./SET_INSTANTIATION_ATTRIBUTES.md#held-data-findings-and-the-save)).

---

## Reconcile

`reconcileModel(modelId)` brings a model's held findings up to date:

1. Remove the [orphaned held findings](#removing-orphaned-held-findings).
2. Read every holder in the model's tree, sorted by id.
3. For each, check whether it is stale, and evaluate and write the stale ones as [above](#the-write-transaction).

- **One pass, one policy check per class.** Within a pass, the evaluator part is asked once per (module, class, stored hash, module version), not once per holder.
- **One run in flight and one queued, per model.** A call while no run is in flight starts one. A call while one runs gets the **queued** run, which starts after the running one ends (whether it succeeded or failed), so it covers whatever the caller changed before calling. Later calls join the queued run and get its counts. This covers the GraphQL operation, the call after a change of a data item's secrecy, and the sweeps.
- **Stoppable.** On shutdown it stops between holders.
- **The answer** counts the pairs of the units it evaluated (every pair of each unit written, not only the out-of-date ones), the findings written, and the findings deleted, orphaned ones removed in step 1 included.

### Removing orphaned held findings

Some held findings no evaluation would keep, whatever rules are loaded. Every reconcile removes them first (`removeOrphanedHeld`). A held SYSTEM finding is **orphaned** (`ORPHANED_CONDITION`, one condition both statements use) when:

- its data class is gone (no `IS_EXPOSURE_OF`); or
- every item it was written for is gone (an `aboutDataCount` above 0 and no `AFFECTS_DATA` left), **and** its holder holds no other item bound to its class (`(h)-[:HANDLES]->(:Data)-[:IS_INSTANCE_OF]->(k)`).

A finding whose items are gone while its holder still holds an item of its class is not orphaned: it stays, out of date by its count (see [Staleness](#staleness)), and the evaluation decides; its disposition is kept and [flagged](#review-flags). The condition counts with `OPTIONAL MATCH`; no pattern is used as a predicate.

1. **Find them** (`ORPHANED_HELD_CYPHER`): the orphaned held findings of the model's tree holders, one row per holder. A holder whose tree reaches more than one model is left out, as it is [everywhere else](#model-scope).
2. **Remove them**, holder by holder in id order, each under the holder's exclusion (`runExclusive(holderId, 'held')`) and, in one write transaction, the holder's lock (`removeOrphanedHeldCypher`). The statement locks each finding and checks the condition again; it never touches a shared finding, and `DETACH DELETE`s the rest.

- **It reads no rule,** so it runs whatever modules are loaded, and while the [judged gate](#judged-link-fields) is closed.
- **An orphaned class's findings stay.** A class a module dropped (`HAS_ORPHANED_CLASS`) keeps its `IS_EXPOSURE_OF`, so its held findings are kept, as [above](#units-and-pairs).
- **Logging.** `Removed orphaned held findings`, with `{ modelId, removed }`, when it removed any. A failed read logs `Orphaned held findings could not be read; the next reconcile retries` with `{ modelId }`, and the evaluation goes on. A holder whose removal fails is logged as a warning and retried by the next reconcile.
- **A deleted item.** Deleting a data item removes its relations, so it no longer finds the holders whose findings were about it. A finding left with some of its items, or with none while its holder still holds an item of its class, is out of date by its count (see [Staleness](#staleness)) and flagged when evaluated; one left with none, at a holder that holds no item of its class, is removed by this step.

---

## Sweeps

`HeldEvaluationService` reconciles models in the background:

- **At start.** Once, after the start-up install: every model (a `Model` node without an `id` is skipped).
- **After each later install** (`ModuleManagementService.onModulesInstalled`, after every installed module's `afterInstall` hook has finished; see [Module Management Service → Installed-modules notification](./MODULE_MANAGEMENT_SERVICE.md#installed-modules-notification)):
  - **Scoped** to the models the installed modules' data classes reach: the models with a data item bound to one of them.
  - **Every model** when one of the installed modules has an `afterInstall` hook, because a hook can write anywhere; when the judged declarations hash changed since the last install; or while the [judged gate](#judged-link-fields) is closed.
- **When the judged gate opens** after it was closed: every model (see [Judged link fields](#judged-link-fields)).
- **Coalesced.** At most one sweep runs and one is queued. A request while a sweep runs adds to the queued one: the union of the module names, or every model. A queued full sweep absorbs scoped ones.
- **Per model:** `reconcileModel`, in model-id order, so a sweep queues behind a reconcile already running for the model, or joins one already queued. A model that fails is logged as a warning and counted; the sweep goes on, and the next sweep tries it again.
- **Shutdown.** It stops between models and, inside a model, between holders; shutdown waits for the holder in progress. A request after shutdown starts nothing.
- **Never fails an install.** A sweep that throws is logged as an error.
- **Logging.** One line per sweep, `Held findings reconciled`, with the scope, the models done and failed, the counts and `durationMs`. A sweep that changed nothing logs nothing.

The held sweep is not sequenced after the class-policy re-evaluation sweep (see [Set Instantiation Attributes → Re-evaluation after a class policy change](./SET_INSTANTIATION_ATTRIBUTES.md#re-evaluation-after-a-class-policy-change)). Both lock elements, so at start they can contend: on Neo4j one waits, on Memgraph one conflicts and is retried.

---

## Triggers

A write that changes an input of the held rules asks for the re-evaluation it calls for, **after** its own transaction commits:

| Write | When | Calls |
|-------|------|-------|
| `setInstantiationAttributes` on a data item | A committed answer changed, and not only platform-owned keys | `reevaluateElement(item)` |
| `changeElementBinding` | It succeeded, on any element | `reevaluateElement(element)` |
| `setLinkValues` | A holding's write sets or clears a loaded judged key | `reevaluatePairs(modelId, pairs)` ([Link Values → Re-evaluation after the commit](./LINK_VALUES.md#re-evaluation-after-the-commit)) |
| `setDataProtectionFacts` | A real change | `reconcileModel(modelId)` ([Link Values → After a change](./LINK_VALUES.md#after-a-change)) |

**What `reevaluateElement` covers.** For a data item, in each of its models: its in-model holders, and the holders whose held findings still name it. The flows that carry it are not touched. For an element of any other kind it does nothing: a holder's own class and answers are not part of the held input.

`reevaluatePairs` evaluates every unit of each named holder, not only the named pairs.

**Platform-owned keys** (the contributed `dtx_` prefix and the reserved `dethernety_` prefix) are stripped from every held input. A save that changed only such keys starts nothing.

**Failures never change the write's answer.** A failed re-evaluation is logged as a warning; the write stays committed and answers as it would have. The next reconcile repairs what was missed.

### The re-entrancy guard

The element exclusion (`runExclusive`) waits for an element's current operation by polling until its record clears. A call made from inside the operation that holds the element would wait for itself forever.

- **The rule.** Every trigger runs after the triggering operation's `runExclusive` has resolved, never inside it.
- **The guard.** `runExclusive` records the elements the current async call chain holds, in an `AsyncLocalStorage`. A nested call for one of them throws (`runExclusive was called again for element … by the operation that holds it`) instead of hanging.
- **Who holds what.** A holder's evaluation holds the holder (`'held'`).

---

## The two operations

`HeldFindingsResolverService` resolves two operations. Both carry `@authentication`, require a verified user when authentication is on, and check the caller's access to the model (`checkAuthorization` with `resourceType: 'Model'`) before answering anything beyond whether an id exists. An id outside 1 to 128 characters is a bad request.

| Operation | Kind | Returns |
|-----------|------|---------|
| `reconcileHeldFindings(modelId)` | Mutation | `ReconcileResult!` |
| `findingEvaluationContext(exposureId)` | Query | `FindingEvaluationContext` |

### `reconcileHeldFindings`

```graphql
type ReconcileResult {
  pairsEvaluated: Int!
  findingsWritten: Int!
  findingsDeleted: Int!
}
```

1. Check the id, then the user.
2. Authorize the caller on the model (`operationType: 'mutation'`).
3. Run [`reconcileModel(modelId)`](#reconcile) and answer its counts. While a reconcile of the model is in flight, the call gets the run queued behind it, so the answer covers what changed before the call.

A model with no holders answers zeros. A failure to evaluate one holder is logged and does not fail the call.

### `findingEvaluationContext`

How a system-written finding is evaluated now, for evidence: its class, the class's current policy hash, and the inputs its policy evaluates.

```graphql
enum FindingEvaluationKind { element held }

type FindingEvaluationInput {
  dataItemId: ID          # the data item; null for an element finding
  input: JSON!            # the policy input
  stampedHash: String     # the input hash the pair's stamp records; null where none
}

type FindingEvaluationContext {
  kind: FindingEvaluationKind!
  classId: ID!
  classPolicyHash: String # the class node's stored policyHash (not a stamp); null when it has none
  inputs: [FindingEvaluationInput!]!
}
```

**Order of checks:**

1. Check the id, then the user.
2. Read the finding, its classes and the elements above it. No such finding answers `null`, with nothing authorized: the id alone reveals no model.
3. Find the models of every element above it of a supported kind (component, boundary, flow, data item), all in one statement (`ELEMENTS_MODELS_CYPHER`), each by the [model rules](#model-scope).
4. **Authorize every model found** (`operationType: 'query'`). A denial on any of them is an error.
5. Answer `null` for:
   - a finding written by hand (`createdBy: 'USER'`);
   - no class, or more than one;
   - no element, or more than one (a shared finding);
   - an element of another kind;
   - an element in no model, or in more than one;
   - a held finding whose element is not a component or boundary;
   - a held finding whose holder is no longer in that one model.

**A held finding** (`kind: held`). `inputs` holds one entry per item the finding is related to (`AFFECTS_DATA`, read in `CONTEXT_FINDING_CYPHER`) that is still in the holder's unit for the class, sorted by item id: `{ dataItemId, input, stampedHash }`. `input` is the pair's `HeldInput` as it would be built now. `stampedHash` is the input hash of the pair's current stamp, or `null` without one. When `canonicalInputHash(input)` equals `stampedHash`, the input has not changed since the finding was last derived. An item no longer held is left out. A closed [judged gate](#judged-link-fields) (`HeldBackError`) answers an error, *The evaluation context is not available now*.

**An element finding** (`kind: element`). `inputs` holds one entry, `{ dataItemId: null, input, stampedHash: null }`:

- **The input** is the element's stored answers for the class, without platform-owned keys (`withoutPlatformAttributes`). An element bound to the class more than once has its answers merged, as the save merges them.
- **A class evaluated remotely** (a remote module): the input is a **superset** of what the remote evaluator saw, which was sent only the keys the class schema declares.
- **No current input:** `inputs` is empty when the element no longer binds the class, or no module holds the class. An empty input must not pass for evidence.

---

## Superseding a held finding

A held finding is the held evaluation's: it is kept per (holder, data class, name) and checked against its pairs' stamps. A user copy standing in for it is not supported in this version, so `disposeExposure` refuses `SUPERSEDED` on a held finding:

1. Take the finding's lock with a real write (`dispositionLockRev`). This is the same lock the AFFIRMED guard takes: both guards share one lock and one read.
2. Read the finding's `dispositionKind` and `heldData` in one fresh statement of the same transaction.
3. If `heldData` is `true`, roll back and answer `success: false` with `VALIDATION_ERROR`, *A finding about held data cannot be superseded*.

Every other disposition kind is allowed on a held finding. Superseding a finding that is not held is unchanged.

**A finding deleted under the caller.** A held write can delete a finding while a disposition waits for its lock. On Memgraph the dispose then conflicts and is retried, and finds no finding. On Neo4j the waiting statement fails with `Neo.ClientError.Statement.EntityNotFound`; `disposeExposure` answers that, for any kind, as `EXPOSURE_NOT_FOUND`, not as a database error. Either way the answer is never a superseded held finding.

**The generated update path stays open.** The generated `updateExposures` mutation can still write `dispositionKind: SUPERSEDED` on a held finding, as it can write around the AFFIRMED guard. This is a known limit of this version.

**Client supersede flows.** dt-core's `executeSupersedeFlow` refuses a held finding (`heldData === true`) before it reads or creates anything, with an error telling the user to record the holding's protection instead, so no copy is left behind. A client flow that creates the user copy before it asks for the disposition, without checking `heldData` first, is left with that copy when the server refuses.

---

## Known limits and windows

**What starts no re-evaluation.** A change of a holder's type, a move in the tree, a delete of a holder or a data item, and a `HANDLES` edge connected or disconnected through the generated mutations start nothing. Call `reconcileHeldFindings` for the model after one, or wait for the next sweep. Deleting a holder inside a boundary can release the boundary's skipped pair, which only a reconcile evaluates. A deleted data item or data class leaves held findings that only a reconcile narrows or [removes](#removing-orphaned-held-findings).

**Per instance.** The sweeps, the per-model reconcile queue and the element exclusion are per platform instance. Several instances each sweep, which repeats the work. Their writes to one holder still run one after another, under the database locks.

**Rolling deployments and versions.** An instance whose loaded module version differs from the graph's skips that module's units: their findings and stamps stay until an instance on the recorded version reconciles them. Likewise, an instance on an older platform skips every unit a newer platform has stamped (an entry naming a higher `HELD_EVALUATION_REVISION`), until it is upgraded. A skipped unit only has its changed-input dispositions flagged. A module whose version is missing, in the graph or in what the loaded module reports, writes an empty evaluator part, so its units are evaluated again at every reconcile. While instances run different versions of a module that declares judged link fields, a write made through an old instance, one whose loaded version is not the one the graph records, is not evaluated (the judged gate is closed there); a reconcile after the rollout picks it up.

**One module can hold back every held finding.** While a module recorded as declaring judged link fields is not loaded as its node records it, or its contributions were not accepted (a failed hook included), the [judged gate](#judged-link-fields) stops all held evaluation on that instance, for every module and model, and flags no disposition. It reopens once the module is loaded as recorded with its contributions accepted, or once its node is gone.

**The write's window.** The write locks the holder and its items, not the boundaries above the holder. A move of a boundary above it that commits after the re-read is not held off: the write answers for the tree it read, and the next reconcile repairs it.

**The evaluation context's window.** `findingEvaluationContext` reads the input after authorization, in a transaction of its own. An element moved to another model in between is answered under the model that was authorized. The held path re-checks the model when it reads the holder, and answers `null` when the holder is no longer in it.

**The input is the current one.** `findingEvaluationContext` answers the input the policy would evaluate now, not a stored copy of what it evaluated. For a held finding, compare the input's hash with `stampedHash`.

**Lock contention.** The held writer locks items, then the holder; the generated mutations lock both ends of an edge in the engine's own order. On Neo4j this can deadlock: the engine raises a transient error, and `executeWrite` retries. On Memgraph, held writes under one data class conflict on the class node and are retried.

**Routed Neo4j clusters.** Sessions carry no bookmarks. A plan read from a replica behind the triggering write mismatches the re-read on the leader, and after three attempts the holder is left for the next reconcile.

**Costs.**

- A data item's save waits for the evaluation of every holder of the item, each of all its units, one module call per pair. Importing many items into one holder therefore costs a number of module calls that grows with the square of the item count.
- Finding the holders whose findings name an item reads every finding in the model's tree.

**Kept, not evaluated.**

- A holder in several models (see [Model scope](#model-scope)).
- A shared held finding.
- The held findings of an orphaned data class. Uninstalling a module therefore leaves its held findings in place: see the cleanup order under [Testing](#testing).
- Every held finding and stamp, while the [judged gate](#judged-link-fields) is closed.

**Remote modules have no held rules in this version.** Their data classes evaluate to no findings (see [Routing](#routing-who-evaluates-a-unit)).

---

## Testing

- **Unit specs** (`apps/dt-ws/src/gql/resolver-services/held/__tests__/`, and `held-evaluation.service.spec.ts`, `held-findings-resolver.spec.ts` and `disposition-held.spec.ts` under `resolver-services/__tests__/`): the input builder, the plan and staleness, the stamps and evaluator part, the merge, the statements' scoping, the sweeps, the two operations and the supersede refusal.
- **Integration** ([`test/integration/held-evaluation.e2e-spec.ts`](../../../../apps/dt-ws/test/integration/held-evaluation.e2e-spec.ts)): runs in CI on both engines, against a real database.
- **A lab-only test module** ([`test/fixtures/held-test-module/`](../../../../apps/dt-ws/test/fixtures/held-test-module/), `held-rules-test`). It has one judged link field, one data class with two held rules, and one data flow class with a rule on the flow's own answer, for exercising held evaluation end to end on a lab deployment. It is in no workspace, not in the production build, and never for production use. Build it with `tsc -p` over its folder, then package it with `scripts/package-module.js`.

  Use it only in a dedicated test model. Clean up while the module is still installed, in this order:

  1. Delete the test model, or unbind the test classes from its elements.
  2. Run `reconcileHeldFindings` for the model, so the units left without pairs delete their held findings.
  3. Only then uninstall the module.

  Uninstalling first orphans the data class, and an orphaned class keeps its held findings (see [Units and pairs](#units-and-pairs)).

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [DTModule Interface → Held-data rules](../../modules/DT_MODULE_INTERFACE.md#held-data-rules) | The rule, its input and the module method |
| [Protection Facts](../../dt-core/PROTECTION_FACTS.md) | The data item's secrecy, which the held input reads |
| [Link Values](./LINK_VALUES.md) | The writers of link values and of a data item's secrecy, and their re-evaluation calls |
| [Set Instantiation Attributes](./SET_INSTANTIATION_ATTRIBUTES.md#held-data-findings-and-the-save) | The save's side: stale-flip scope, triggers |
| [Schema → Exposure](./SCHEMA.md#exposure) | `heldData`, `aboutData` (`AFFECTS_DATA`), `questionKey` |
