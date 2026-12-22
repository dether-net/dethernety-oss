# Risk Register

## Overview

The **risk register** records **risks** on a model: things that may happen, stated and judged by people. Each risk carries **evidence**: links to what in the model grounds it, such as an element, an exposure, or something a module found. The platform owns the register: the risk fields, the storage, the anchors, the reference ids and every write. A module can add evidence of its own kinds through a hook, and the platform asks the module to judge that evidence before it writes it.

A risk is not an issue and not a finding:
- An **exposure** is a finding a module derives from an element's class and attributes. Its disposition (including **Affirmed**, shown as *Confirmed risk*) is the exposure's own state. See [Disposition fields](./SCHEMA.md#disposition-fields-on-exposure-and-countermeasure).
- An **issue** is tracked work. See [Issue Resolver](./ISSUE_RESOLVER.md).
- A **risk** is a statement in three parts (cause, event, impact) with a likelihood and an impact that a person assessed, a treatment decision, an owner and dates. Nothing in the register computes a risk score.

**Source:**
- The service: [`risk-register-resolver.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/risk-register-resolver.service.ts).
- The store and its parts: [`shared/risk-register/`](../../../../apps/dt-ws/src/gql/resolver-services/shared/risk-register/). `store.ts` runs the operations, `cypher.ts` holds every statement, `input.ts` checks the platform's own keys, `judge.ts` finds and calls a module's hook, `native-evidence.ts` and `native-key.ts` handle the evidence the platform judges itself, `rows.ts` builds the read rows, `ref-id.ts` mints reference ids and `errors.ts` maps refusals to codes.
- The contract shared by the platform, modules and clients: [`@dethernety/dt-module`'s `risk-register.ts`](../../../../packages/dt-module/src/risk-register.ts). The vocabularies, caps, error codes, the hook's types and the checks on a declaration and on a hook's answer live there. It imports nothing. It is published as the subpath `@dethernety/dt-module/risk-register` and, as a byte-identical copy, `@dethernety/dt-core/risk-register`.
- How modules' declarations are validated together: [`risk-evidence-declarations.ts`](../../../../apps/dt-ws/src/gql/module-management-services/risk-evidence-declarations.ts).

The module-facing contract is in [DTModule Interface → Risk evidence](../../modules/DT_MODULE_INTERFACE.md#risk-evidence). The Risks page and the Add risk dialog are described for users in [Managing Risks](../../../user/MANAGING_RISKS.md).

## Operations

| Operation | Kind | Answer |
|-----------|------|--------|
| `riskRegister(modelId: ID!)` | Query | One model's risks, each with its evidence, as a JSON array in a `String`. A model that does not exist reads as `[]` |
| `riskRegisterAll(modelIds: [ID!])` | Query | Risks across models with an evidence summary, as a JSON object `{ risks, truncated, limit }` in a `String`. See [Risks across models](#risks-across-models-riskregisterall) |
| `riskRegisterCreate(modelId: ID!, input: JSON!)` | Mutation | The new risk's id, or `null` when there is no such model |
| `riskRegisterUpdate(riskId: ID!, expectedRev: Int!, input: JSON!)` | Mutation | `true` when the risk was updated |
| `riskRegisterSetStatus(riskId: ID!, status: String!, expectedRev: Int!)` | Mutation | `true` when the risk was opened or closed |
| `riskRegisterDelete(riskId: ID!, expectedRev: Int!)` | Mutation | `true` when the risk and its evidence links were deleted. The anchors stay |
| `riskRegisterLink(riskId: ID!, evidence: JSON!)` | Mutation | `true` when the risk carries the evidence afterwards |
| `riskRegisterUnlink(riskId: ID!, evidenceKey: String!)` | Mutation | `true` when edges of the key were removed |
| `riskRegisterRelink(riskId: ID!, evidence: JSON!)` | Mutation | `true` when the carried evidence of the key was replaced |

**Only through these fields.** The GraphQL schema declares no `AnalyzedRisk` type. No generated query, filter, `connect` or delete reaches a risk, so every read and write goes through this service. The answers are JSON strings rather than GraphQL types, so evidence a module judges can carry the module's own values.

**Access.** Every field carries `@authentication`. When authentication is on, the service also requires a verified user. It then calls `checkAuthorization`:
- `riskRegister` and `riskRegisterCreate` with `resourceType: 'Model'` and the model's id;
- `riskRegisterAll` with `resourceType: 'Model'` and no id (every authenticated user reads every model today; a per-model policy would have to narrow `modelIds` before the store is called);
- the other mutations with `resourceType: 'AnalyzedRisk'` and the risk's id.

A write also needs the user's `sub` claim: it is the actor stamped on the risk and on its evidence. A write without one is refused as unauthenticated.

**Out of scope answers alike.** A write matches its risk only through the `HAS_RISK` edge of a model that holds it. An id no model holds answers `false` or `null`, the same as a stale revision or a lost race, so the answer confirms nothing about ids it cannot reach.

## Data model

```mermaid
graph LR
  M[":Model"] -- HAS_RISK --> R[":AnalyzedRisk"]
  R -- "EVIDENCED_BY {evidenceKey, source, …}" --> E[":Component / :DataFlow / :SecurityBoundary / :Data"]
  R -- "EVIDENCED_BY {evidenceKey, source, …}" --> X[":Exposure"]
  R -- "EVIDENCED_BY {evidenceKey, source, …}" --> M
```

`(:Model)-[:HAS_RISK]->(:AnalyzedRisk)-[:EVIDENCED_BY]->(anchor)`:

- **A risk belongs to one model** through `HAS_RISK`. Every mutation starts from the risk's id (`riskId`, indexed: `AnalyzedRisk.riskId` is in the platform's required indexes, [`ensure-indexes.service.ts`](../../../../apps/dt-ws/src/bootstrap/ensure-indexes.service.ts)) and walks to its model through that edge.
- **One piece of evidence is one evidence key.** It is stored as one `EVIDENCED_BY` edge per **anchor**, the node it points at. All the edges of one key carry the same properties.
- **An anchor** is a `Model`, `Exposure`, `Component`, `DataFlow`, `SecurityBoundary` or `Data` node (`RISK_ANCHOR_LABELS`), and must be inside the risk's model (see [Anchors inside the model](#anchors-inside-the-model)).

### The risk's fields

| Field | Set by | Rules |
|-------|--------|-------|
| `riskId` | Server, at create (a random UUID) | Never accepted from a client |
| `refId` | Server at create; editable | See [Reference ids](#reference-ids) |
| `causeText`, `eventText`, `impactText` | Client | The statement: *Because {cause}, {event} may occur, resulting in {impact}.* Required on create, non-blank, at most 500 characters each |
| `origin` | Client, at create only | Where the risk was born: `manual`, `element`, `exposure`, or an origin a loaded module declares. Required on create; an update that names it is refused |
| `assessedLikelihood` | Client | `RARE`, `POSSIBLE`, `LIKELY`, `ALMOST_CERTAIN`, or `null` (not assessed) |
| `assessedImpact` | Client | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`, or `null` (not assessed) |
| `owner` | Client | Text, at most 200 characters, or `null` |
| `reviewBy`, `treatmentDue` | Client | An ISO date `YYYY-MM-DD` (shape only), or `null` |
| `notes`, `treatmentPlan` | Client | Text, at most 2000 characters each, or `null` |
| `treatment` | Client | `undecided`, `accept`, `mitigate`, `transfer`, `avoid`. `undecided` is the default and a state of its own, so it cannot be cleared |
| `treatmentSetBy`, `treatmentSetAt` | Server | Stamped at create when the input names a treatment other than `undecided`, and on every update whose input names `treatment`, changed or not |
| `status` | Server at create (`open`); `riskRegisterSetStatus` | `open` or `closed`. The whole lifecycle |
| `rev` | Server | `0` at create, `+1` on every update and status change |
| `createdBy`, `createdAt`, `updatedBy`, `updatedAt` | Server | The actor's `sub` and the server's clock, in UTC ISO form |

**Two validation tiers.** The platform checks its own keys first, in `validateRiskInput`, before any module or database is consulted:
- an unknown key is refused, never ignored, so a client that sends `riskId`, `rev` or a stamp is refused;
- text holding a control character (C0 or DEL; tab, line feed and carriage return are allowed: `RISK_CONTROL_CHARS`) is refused, not stripped;
- an update must change something: an empty input is refused;
- `null` clears an optional field on update.

A module's hook owns only the extra keys of the evidence it judges (see [Module evidence](#module-evidence-the-hook)).

**Read defaults.** A read passes stored values through. A risk with no stored `treatment` reads `undecided`, one with no `status` reads `open`, and any other missing field reads `null`.

### Evidence edges

Each `EVIDENCED_BY` edge of a key stores:

| Property | Meaning |
|----------|---------|
| `evidenceKey` | `<kind>:<rest>`. The **kind** is the text before the first `:`, a letter then up to 31 letters, digits or `-` (`RISK_WORD`), with something after the colon |
| `source` | Who judged it: `platform` for the platform's own kinds, otherwise the name of the module that declared the kind |
| `label`, `evidenceSentence` | Display text. For native evidence the platform writes them from the model; for module evidence the client sends them (`''` when not sent) |
| `linkedBy`, `linkedAt` | The actor and the server's time of the link |
| `scoreAtLink` | Native exposure evidence only: the exposure's score when it was linked |
| any other key | Module evidence only: a value the module's hook returned |

## Reference ids

A reference id (`refId`) is a short handle people quote, such as `DT-CS-250314-3`. It is unique within a model, not across models, so a client shows the model beside it.

**Minting.** At create, behind the model's lock, the platform reads the model's name, its risks' refIds and its high-water marks, and mints `<prefix>-<YYMMDD>-<n>` (`mintRefIdFrom`):

- **The day** is the UTC day of the create, the same instant stamped into `createdAt`.
- **The prefix**, in order of preference:
  1. The create input's `refIdPrefix` hint: 1 to 12 characters of `A–Z`, `a–z`, `0–9` or `-`, not starting or ending with `-`. A malformed hint is refused. The hint is used for this mint only and never stored.
  2. The prefix of the model's newest canonical refId, if it is still a valid prefix. A canonical refId is one that matches `^(.+)-(\d{6})-(\d+)$`; a hand-edited handle of another shape is skipped.
  3. `DT-` followed by the initials of the model name's words, up to eight, upper-cased (a one-word name gives the word itself). A name with no letters or digits gives `DT`.
- **The sequence** is one more than the highest `n` among the model's refIds and its high-water mark with the same prefix and day. In a refId, a remainder that is not a whole number, or is wider than six digits, is not counted, and the mint steps past any refId that already exists. So an edited refId can neither poison nor duplicate a later mint. The mark is counted whatever its width: only the mint writes it.

**High-water marks.** The model node stores `riskRefIdMarks`: the last refId minted for each prefix and day. The mint starts above the current day's mark for its prefix, and the create writes the updated list back in the same transaction. So a refId once minted for a model is never minted again, even after its risk is deleted or its refId is edited away. A mint only uses its server's current day, so the next mint drops the marks older than the day before. The day before is kept so that a server whose clock is still before midnight, or steps back across it, cannot re-issue that day's refIds; a later day's mark is kept for the same reason. The list holds at most one mark per prefix and day. A stored value that is not a list, or an entry that is not a canonical refId, is ignored. There is no counter node.

The marks track minted refIds only. A hand-edited handle that was never minted is not reserved: it is unique only while a risk holds it. Once that risk is deleted or its refId is edited again, a later mint may issue it.

**Editing.** `riskRegisterUpdate` accepts `refId`: any non-blank text of at most 40 characters, with no control character. It cannot be cleared, and a create that sends one is refused. Before the write, the platform checks that no other risk of the model holds it; if one does, the update is refused with `RISK_REFID_COLLISION`. The guarded write checks again behind the model's lock, and a collision found only there answers `false`.

## Revisions and stale writes

`riskRegisterUpdate`, `riskRegisterSetStatus` and `riskRegisterDelete` take `expectedRev`, the revision the client read. The write runs only when the stored `rev` still equals it (`guardedWriteStatement`, `DELETE_RISK`), and an update or status change raises `rev` by one.

They answer `false`, never an error, when:
- the revision is stale (someone else wrote the risk since it was read);
- the write lost a race (see [Locking](#locking));
- the risk does not exist, or no model holds it.

The three cases are not told apart, by design. A client reloads the risk and shows what won. dt-ui calls this *changed elsewhere* and offers **Reload**.

**Evidence does not change the revision.** Linking, unlinking and relinking evidence neither raise `rev` nor change `updatedBy`/`updatedAt`. They are guarded by the risk's lock and by their own checks instead.

## Locking

Every check-then-write takes a node lock first, with dt-module's [`writeLockClause`](../../modules/UTILITY_CLASSES.md) (it sets and removes a property, so nothing is left on the node).

| Write | Locks | Why |
|-------|-------|-----|
| Create | The model (`MINT_REFID_READ`) | Two creates cannot mint the same refId, and neither loses the high-water marks the other writes. The mint, the marks, the risk and its seed evidence commit in one transaction |
| Update, set status | The risk; a refId edit also locks the model, after the risk | The revision compare reads the latest committed `rev`. Only refId edits take the model lock, so edits of different risks do not conflict |
| Link, relink | The risk (`LOCK_RISK`), then the key's edges are read again | A concurrent link of the same key, or a change to the edges a relink replaces, is seen behind the lock |
| Unlink | The risk | |
| Delete | The risk, then the revision compare | |
| Model delete | The model, as the first statement | A create and a delete of one model run one after the other, so a new risk is never left without its model |

**On Neo4j** (read committed), a second writer waits for the lock, then reads what the first committed. **On Memgraph** (snapshot isolation), it fails with a conflict, and the managed transaction retries it. A lost race that outlasts the retries answers `false` for update, status, delete, unlink and relink (`isConflictError`: Memgraph's conflict errors, and Neo4j's deadlock, lock-timeout and entity-not-found codes). A risk or model deleted under a waiting write (`Neo.ClientError.Statement.EntityNotFound`, `isNodeGone`) answers as out of scope: `false` or `null`.

**A module's hook runs once.** Module evidence is judged after the platform's checks and a read-only pre-read, and before the write transaction starts, never inside it: a driver retry re-runs the transaction's function, and the hook must run once per request. Native evidence, which the platform reads from the model, is read inside the transaction, so a retry reads it again.

## Native evidence

The platform judges two key kinds itself (`RISK_NATIVE_KINDS`), with source `platform`:

| Key | Names | Anchors written |
|-----|-------|-----------------|
| `element:<elementId>` | A security boundary, component, data flow or data item | The element and the model |
| `exposure:<elementId>:<exposureId>` | An exposure, and the element it hangs off; the model's own id for an exposure on the model | The exposure, its element (unless that is the model) and the model |

Each id is 1 to 100 characters, with no `:`, no `>` and no control character.

**The client sends the key alone.** Native evidence may carry `evidenceKey` and, optionally, `source: 'platform'`; any other key is refused. Inside the write transaction, behind the risk's lock, the platform reads (`readNativeLink`):

- **For an element:** the node with that id under `SecurityBoundary`, `Component`, `DataFlow` or `Data`, picked in that order. `label` is its name and `evidenceSentence` is `''`.
- **For an exposure:** the exposure with that id that hangs off a node with the element's id by `HAS_EXPOSURE`, and that node's label, picked in the order `Model`, `SecurityBoundary`, `Component`, `DataFlow`, `Data`. `label` is the exposure's name, `evidenceSentence` is `<exposure name> on <element name>` (or the exposure's name alone), and `scoreAtLink` is the exposure's score as stored, or `null` when it is not a number.

Names are stored on one line (control characters and line breaks become spaces) and clipped to the `label` cap (200) or the `evidenceSentence` cap (1000), never splitting a surrogate pair. The anchors then go through the same link statements as module evidence, so an element or exposure of another model is refused exactly as one that does not exist is: `RISK_ANCHOR_NOT_FOUND`, with one message for both.

### Live state

A risk outlives its evidence. Deleting an element or an exposure deletes its edges, but the edge to the model keeps the evidence row. The read works out a **live state** for each native row from the edges of its key as they are now (`liveOf`):

| State | Element evidence | Exposure evidence |
|-------|------------------|-------------------|
| `gone` | No edge to the element | No edge to the exposure; or, for an exposure on an element, no edge to that element (an element can be deleted while its exposure survives) |
| `dispositioned` | — | The exposure carries a disposition other than `AFFIRMED` |
| `present` | An edge to the element | Otherwise, `AFFIRMED` included |

`live.disposition` is `{ kind, by, at }` whenever the exposure carries a disposition, `AFFIRMED` included, and `null` otherwise. The live state is only read: it never closes, reopens or changes a risk. A relink of native evidence takes the model's current name, score and anchors; when the element or exposure is gone, the relink is refused and the stored evidence stays.

### `anchorIds`

Every evidence row, native or module, carries `anchorIds`: the ids of the anchors its key's edges point at, the model left out, deduplicated and in code-unit order. A client uses them to find the risks on an element: dt-ui counts the open risks whose evidence names an element on its **Add risk** button.

## Anchors inside the model

Every anchor must be inside the risk's model, whoever judged the evidence. The link statement (`anchorLinkStatement`) finds each anchor by label and id, then proves it belongs to the risk's model `m` by a route up to `m`:

- a **security boundary** at any depth: `BELONGS_TO*0..50` up to a root boundary the model `CONTAINS`;
- a **component**: `BELONGS_TO` a boundary of the model;
- a **data flow**: `FLOWS` to or from a component of the model;
- a **data item**: contained by the model, or `HANDLES`-linked from a boundary, a component or a data flow of the model;
- an **exposure**: hanging off the model, or off any element above;
- the **model**: only the risk's own model, through its `HAS_RISK` edge.

These are the sets the model delete treats as the model's, walked upwards. The statement returns how many anchors it linked; when that is fewer than asked, the platform throws `RISK_ANCHOR_NOT_FOUND`, which aborts the transaction, so no part of the evidence is written. The anchor label is interpolated into Cypher (a label cannot be a parameter), so it comes only from the closed set `RISK_ANCHOR_LABELS`; the id is always a parameter.

## Linking, unlinking and relinking

| Operation | What it does |
|-----------|--------------|
| `riskRegisterCreate` with `evidence` | Links the **seed evidence** in the same transaction as the risk, so a missing anchor leaves no evidence-less risk behind |
| `riskRegisterLink` | Links evidence of a key the risk does not carry yet. A key it already carries changes nothing and answers `true`: for native evidence always, for module evidence when the anchors are the same set. Module evidence of a carried key on any other anchors is refused (`RISK_INPUT_INVALID`): adding an anchor would store values the hook judged without seeing the stored ones. Use a relink |
| `riskRegisterRelink` | Replaces the carried evidence of a key with new values, in one transaction. It never adds evidence: `false` when the risk does not carry the key. The stored edges must all carry the source that judges the key now, or the relink is refused (`RISK_EVIDENCE_UNJUDGED`: unlink it instead). The hook sees the stored edges; if they changed between the pre-read and the read behind the lock, the answer is `false` (reload) |
| `riskRegisterUnlink` | Removes every edge of the key, whatever its source and whether or not its module is loaded. `false` when the risk carries no such key |

Every link and relink is decided twice: from the pre-read before the hook, and again behind the risk's lock.

**When a module is not loaded,** links and relinks of its kinds are refused (`RISK_EVIDENCE_UNJUDGED`). Reading, unlinking, editing and deleting still work, and its stored rows still read as stored.

## Module evidence (the hook)

A module judges evidence of the key kinds it declares. The module side of the contract, with an example, is in [DTModule Interface → Risk evidence](../../modules/DT_MODULE_INTERFACE.md#risk-evidence). This section covers what the platform does around the hook.

### Declarations

After loading, and after a reload, the registry reads each module's `getRiskEvidenceDeclaration()` once, synchronously, and keeps a JSON copy (`collectRiskEvidenceAnswer`). It then validates every module's answer together (`validateRiskEvidenceDeclarations`). A module is **refused**, and judges nothing and adds no origin, when:

- it implements only one of `getRiskEvidenceDeclaration` and `validateRiskEvidence`;
- its name is `platform` (any case), the platform's own source;
- reading the declaration threw, or answered with a promise;
- the declaration fails `checkRiskEvidenceDeclaration`: not a plain object of exactly `keyKinds` and `origins`; `keyKinds` not 1 to 32 words, `origins` not 0 to 16 words; an entry that is not a `RISK_WORD`, that appears twice (case-insensitively), or that is one of `element`, `exposure`, `manual` (case-insensitively);
- **a kind or an origin of it is also declared by another module**, compared case-insensitively. The overlap refuses every module in it, so the outcome does not depend on load order.

A refused module stays loaded and healthy; the registry logs `Risk evidence declaration rejected` with the module and the reason. The accepted kinds and origins are kept with their module's name, exact case, and looked up at call time (`getRiskEvidenceJudge`, `getRiskOrigins`), so only a loaded, healthy module judges, and a reload takes effect at once.

### Calling the hook

1. **Who judges.** The evidence key's kind names the judge. `element` and `exposure` are the platform's. Any other kind is judged by the module whose accepted declaration names it; when there is none, the request is refused with `RISK_EVIDENCE_UNJUDGED`. A `source` the client sends must equal the judge's name, or the request is refused (`RISK_INPUT_INVALID`).
2. **The platform's keys first.** `evidenceKey`, `source`, `label`, `evidenceSentence` and `anchors` (`RISK_EVIDENCE_SHARED_KEYS`) are the platform's. It checks them: `label` at most 200 characters, `evidenceSentence` at most 1000, `evidenceKey` at most 400; `anchors` 1 to 8 objects of exactly `{ label, id }`, each label in `RISK_ANCHOR_LABELS`, each id 1 to 100 characters, duplicates removed. Every other key the client sent is a **module value**, passed to the hook unvalidated.
3. **The origin rule.** A risk created with an origin a module declared must carry seed evidence that module judges, or the create is refused (`RISK_INPUT_INVALID`). The platform's origins carry no such rule. Native evidence never satisfies a module's origin.
4. **The call.** `validateRiskEvidence(evidence, ctx)` gets **frozen clones** of its inputs (`riskFrozenClone`: a deep copy with every object and array frozen), so the hook cannot change what the platform writes. `ctx` is `{ op, origin, treatment, stored }`: the operation (`create`, `link`, `relink`); the requested or stored origin; the requested or stored treatment (`undecided` when a create names none); and, on a relink only, the stored edges' scalar properties.
5. **The answer.** The hook returns the values to store, or throws to refuse. The platform checks the answer with `checkRiskEvidenceAnswer`:
   - it must be a plain object, answered synchronously;
   - at most 16 keys, each matching `^[a-z][A-Za-z0-9]{0,47}$` and none a platform field (`RISK_EVIDENCE_PLATFORM_FIELDS`: the shared keys, `kind`, `linkedBy`, `linkedAt`, `scoreAtLink`, `live`, `anchorIds`);
   - each value a string of at most 1000 characters with no control character, a finite number, a boolean, or `null`;
   - at most 4096 bytes as UTF-8 JSON;
   - **every value key the client sent must be in the answer.** The platform ignores nothing the client sent: a key the hook leaves out is refused as unknown input.
6. **The write.** Each edge of the evidence stores the answer's values, plus the platform's own fields: `evidenceKey`, `source` (the judge's name), `label`, `evidenceSentence`, `linkedBy`, `linkedAt`. A whole number is stored as an integer; a `null` value is not stored and reads absent. The platform validated the anchors itself and writes its own copy of them.

| What went wrong | Code |
|-----------------|------|
| The hook threw | `RISK_EVIDENCE_REFUSED`, with the thrown message on one line, clipped to 300 characters (or *the module refused the evidence*) |
| The judge has no hook, answered with a promise, or gave an answer that cannot be read or fails the checks | `RISK_EVIDENCE_REFUSED`; the platform logs a warning naming the module, since this is the module's defect |
| The answer leaves out a value key the client sent | `RISK_INPUT_INVALID` (*unknown evidence key(s)*) |

**Reading module evidence.** A read passes the stored values through, flat on the evidence row, as stored. A stored property named like a platform field is never passed as a value. A row whose module is not loaded, or which has no `source`, still reads.

## Errors

A refusal is a GraphQL error whose `extensions.code` is one of `RISK_ERROR_CODES`. In production only the code reaches the client; the message also does in development. Clients match the code, never the message.

| Code | When |
|------|------|
| `RISK_INPUT_INVALID` | The platform's own checks: an unknown key, a wrong type or value, a cap, a control character, an `origin` on update, a `refId` on create or a cleared one, an empty update, a malformed `refIdPrefix`, malformed evidence or anchors, a malformed native key, a `source` that does not match the judge, the origin rule, a module value key the hook did not return, module evidence of a carried key on other anchors, a link past the evidence-key cap, or `riskRegisterAll` given more than 500 model ids |
| `RISK_EVIDENCE_UNJUDGED` | No loaded module judges the key's kind; or a relink of evidence whose stored source is another or none |
| `RISK_EVIDENCE_REFUSED` | The judging module refused the evidence, or its hook misbehaved (see above) |
| `RISK_ANCHOR_NOT_FOUND` | An anchor does not exist or is outside the risk's model; for native evidence, the element or exposure is not in the risk's model |
| `RISK_REFID_COLLISION` | A refId edit to a refId that another risk of the same model holds (message: *refId already used in this register*) |

Authentication and authorization failures carry their usual codes (`UNAUTHENTICATED`, `FORBIDDEN`).

## Caps

All from `RISK_CAPS`, in characters (UTF-16 code units) unless noted:

| Cap | Value |
|-----|-------|
| `causeText`, `eventText`, `impactText` | 500 each |
| `notes`, `treatmentPlan` | 2000 each |
| `owner` | 200 |
| `refId` | 40 |
| Evidence `label` | 200 |
| `evidenceSentence` | 1000 |
| `evidenceKey` | 400 |
| An anchor id | 100 |
| Anchors per piece of evidence | 8 |
| **Distinct evidence keys per risk** (`evidenceKeys`) | 256. A link of a new key past it is refused; checked behind the risk's lock, so two links cannot both pass it |
| Module values per answer | 16 keys |
| A module's string value | 1000 |
| A module's answer | 4096 bytes (UTF-8 JSON) |
| `riskRegisterAll` | At most 500 model ids; at most 2000 risks returned |

## Reading a model's register

`riskRegister(modelId)` returns every risk of the model (`READ_REGISTER`), ordered by `createdAt`, then `riskId`. Each row has every [risk field](#the-risks-fields), `modelId`, `modelName`, and `evidence`: one row per evidence key, ordered by key, each with:

- `evidenceKey`, `kind`, `source`, `label`, `evidenceSentence`, `linkedBy`, `linkedAt`, `anchorIds`;
- native rows: `live`, and for an exposure `scoreAtLink`;
- module rows: the module's values, flat.

When the edges of one key differ (they were written apart), the row reads the most recently linked edge's properties, and between two linked at the same instant the one whose canonical JSON sorts first, so the answer never depends on the order the database returned them in. `anchorIds` and the live state come from every edge of the key.

## Risks across models: `riskRegisterAll`

`riskRegisterAll(modelIds)` serves a list of risks across models, such as dt-ui's Risks page:

- **Without `modelIds`** (absent or `null`), it reads every model. The statement starts from the risks through the `riskId` index, not from a label scan.
- **With `modelIds`**, it reads those models, each found by the `Model` id index. At most 500 ids; an id that names no model drops out, and an empty list reads nothing.
- **Capped before evidence.** The risks are ordered by `createdAt`, then `riskId`, and cut to 2001 (`RISK_REGISTER_ALL_LIMIT` + 1) before their evidence is expanded. The answer holds at most 2000, with `truncated: true` when there were more, and `limit: 2000`.
- **A summary in place of evidence.** Each risk carries every risk field, its model's id and name, and `evidenceSummary`: `total` (distinct keys), `bySource` (rows per stored source, `platform` included), `unknownSource` (rows stored without one), and `live` (`present`, `gone` and `dispositioned` counts of the native rows). Read one model's register for the evidence itself.

The read runs on a read transaction, with two separate statements (with ids, or without), so no optional parameter is ever sent.

## Model delete and the orphan sweep

**Model delete.** `deleteModel` locks the model as its first statement (`LOCK_MODEL_FOR_DELETE`), then deletes the model's risks and all their edges (`DELETE_MODEL_RISKS`) before the module hooks and the structural delete, on the same transaction. The counts fold into the returned `DeletionStats`, and each evidence edge is counted once. A module that keeps nodes of its own about risks removes them in its own [`onModelDeleted`](../../modules/DT_MODULE_INTERFACE.md#onmodeldeletedtx-modelid-analysisids) hook; it must not delete `AnalyzedRisk` nodes, which are the platform's.

**Deleting an element** deletes its evidence edges with it. The risk stays, and its native rows read `gone` (see [Live state](#live-state)). Native evidence always has an edge to the model, so its row stays. Module evidence has a row only while some edge of its key remains: when every anchor it was linked on is deleted, the row is gone with them.

**Orphan sweep.** The admin `sweepOrphans` counts (dry run) or deletes `AnalyzedRisk` nodes no model holds, with their edges, as its first step (`sweepOrphanRisksStatement`). The dry run and the apply use the same match, so the dry run counts exactly what the apply removes. It reports them under the label `AnalyzedRisk`. See [Lifecycle Hooks → onOrphanSweep](../../modules/DT_MODULE_INTERFACE.md#onorphansweeptx-opts).

## Composition: a module must not define a platform field

The register's fields are the platform's. A module's schema fragment must not declare any of them again in `extend type Query` or `extend type Mutation`, and the same holds for every other platform root field. The platform's duplicate-definition filter catches a redefined *type*, but not a field in a type extension, which is passed to composition:

- **With a different return type,** composition fails. The platform logs the failure and falls back to the base schema with the platform's resolvers only, which drops **every** module's GraphQL types and resolvers, not just the offending module's.
- **With the same return type,** the field is merged without an error: the module's arguments are added to the platform field's, and an argument of the same name takes the module's type. The platform's resolver still serves the field and the module's resolver for it is skipped. The platform field's signature can change silently.

So a module that used to serve register fields of its own must drop them from its SDL before it loads on a platform that has the register. See [Module Custom Resolvers](./MODULE_CUSTOM_RESOLVERS.md) and [DTModule Interface → getSchemaExtension()](../../modules/DT_MODULE_INTERFACE.md#getschemaextension).

## Clients

- **dt-core:** `DtRiskRegister` wraps the nine fields, parses and checks the JSON answers, and turns every failure into a `RiskRegisterRequestError` with a code. See [GraphQL Operations → DtRiskRegister](../../dt-core/GRAPHQL_OPERATIONS.md#dtriskregister).
- **dt-ui:** the Risks page, the risk dialog and the Add risk buttons, through `riskRegisterStore`. See [Frontend Architecture → Risks page](../../frontend/FRONTEND_ARCHITECTURE.md#11-risks-page) and, for users, [Managing Risks](../../../user/MANAGING_RISKS.md).
