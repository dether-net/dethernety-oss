# Issue Service

## Overview

An **issue** is a piece of work to track. It has a class, a severity a person chose, a status, an owner and a due date. It links to the things in a model that it is about, and it keeps a log. `IssueServiceResolverService` owns the issues: the fields, the storage, the links, the log and every write.

An issue is not a risk and not a finding:

- An **exposure** is a finding a module derives from an element's class and attributes. Its disposition is its own state. See [Disposition fields](./SCHEMA.md#disposition-fields-on-exposure-and-countermeasure).
- A **risk** is something that may happen, judged by people. See [Risk Register](./RISK_REGISTER.md).
- An **issue** is work. Closing one changes no exposure and no risk, and no exposure or risk changes an issue.

**Source:**

- The service: [`issue-service-resolver.service.ts`](../../../../apps/dt-ws/src/gql/resolver-services/issue-service-resolver.service.ts).
- The store and its parts: [`shared/issues/`](../../../../apps/dt-ws/src/gql/resolver-services/shared/issues/). `store.ts` runs the operations, `cypher.ts` holds the statements, `input.ts` checks the input, `rows.ts` builds the read rows, `delete.ts` holds the deletes that run with a model, `errors.ts` maps refusals to codes.
- The contract: [`contract.ts`](../../../../apps/dt-ws/src/gql/resolver-services/shared/issues/contract.ts) holds the vocabularies, caps and error codes. [`dt-core`'s `issues.ts`](../../../../packages/dt-core/src/dt-issues/issues.ts) is a byte-identical copy, and a dt-ws test holds the two equal.
- The access check shared with the risk register: [`resolver-gate.ts`](../../../../apps/dt-ws/src/gql/resolver-services/shared/resolver-gate.ts).

What users see is in the [Issue Management Guide](../../../user/ISSUE_MANAGEMENT_GUIDE.md).

## Operations

| Operation | Kind | Answer |
|-----------|------|--------|
| `issueList(modelId: ID)` | Query | `IssueList!`: the issues with their links, `truncated` and `limit`. Without `modelId`, the issues of every model |
| `issueDetail(id: ID!)` | Query | `IssueDetail`: one issue with its log and the issues closed as duplicates of it, or `null` |
| `issueLinkTargets(ids: [ID!]!)` | Query | What each id names, with its current name, models and score. An id that names nothing linkable is left out |
| `issueModelDeleteCount(modelId: ID!)` | Query | `{ total, unfinished }`: the issues a delete of this model would delete |
| `issueCreate(input)` | Mutation | The new issue's id |
| `issueUpdate(id, expectedRev, input)` | Mutation | `true` when the fields are as asked |
| `issueSetStatus(id, expectedRev, status, closeReason, note)` | Mutation | `true` when the status is as asked |
| `issueCloseAsDuplicates(survivorId, duplicates)` | Mutation | `true` when every listed issue was closed as a duplicate of the survivor |
| `issueLink(id, targetIds)` | Mutation | `true` when the issue links every target |
| `issueUnlink(id, linkId)` | Mutation | `true` when the link was removed |
| `issueAddNote(id, text)` | Mutation | The note's id, or `null` when there is no such issue |
| `issueUpdateNote(id, entryId, text)` | Mutation | `true` when the note was changed. Only its author can |
| `issueDeleteNote(id, entryId)` | Mutation | `true` when the note was deleted. Only its author can |
| `issueDelete(id, expectedRev)` | Mutation | `true` when the issue, its links and its log were deleted |

**Only through these fields.** The answer types carry no `@node`, so the schema generates no query, filter, `connect` or delete for an issue. Every read and write goes through this service.

**Access.** Every field carries `@authentication`. The resolver gate then requires a verified user when authentication is on, runs the authorization check, and takes the actor of a write from the token's `sub` claim. A write without one is refused as unauthenticated.

## Data model

```mermaid
graph LR
  I[":Issue"] -- IS_INSTANCE_OF --> C[":IssueClass"]
  I -- HAS_LINK --> L[":IssueLink"]
  L -- LINKS_TO --> T["the linked thing"]
  L -- IN_MODEL --> M[":Model"]
  I -- HAS_ENTRY --> E[":IssueEntry"]
  I -- DUPLICATE_OF --> S[":Issue"]
```

- **`IssueLink`** is a node, not only an edge, so it outlives what it points at. When the target is deleted, `LINKS_TO` goes with it and the link keeps the remembered name.
- **`IN_MODEL`** names the models the target belongs to: none, one or several. An issue belongs to the models of its links. It has no model of its own.
- **`IssueEntry`** is one line of the log.

`Issue.id`, `IssueLink.id` and `IssueEntry.id` are among the platform's required indexes ([`ensure-indexes.service.ts`](../../../../apps/dt-ws/src/bootstrap/ensure-indexes.service.ts)).

### The issue's fields

| Field | Set by | Rules |
|-------|--------|-------|
| `id` | Server | A client never sends it on create |
| `issueClass` | Client, at create only | Required. The class cannot change afterwards |
| `name` | Client | Required, at most 200 characters |
| `description` | Client | At most 2000 characters |
| `severity` | Client | `critical`, `high`, `medium`, `low`, or `null` (not rated). Nothing computes it |
| `status` | `issueSetStatus` | `open`, `in_progress`, `on_hold`, `closed`. A new issue is `open` |
| `closeReason` | `issueSetStatus`, `issueCloseAsDuplicates` | `fixed`, `wont_do`, `duplicate`. Set only while the issue is closed |
| `statusNote` | `issueSetStatus` | At most 1000 characters |
| `closedBy`, `closedAt` | Server | Set when the issue closes |
| `owner` | Client | Text, at most 200 characters |
| `dueDate` | Client | An ISO date |
| `externalUrl` | Client | An absolute `http` or `https` address without credentials, at most 2000 characters. Stored in normalized form |
| `attributes` | Client | The class's own fields as one flat object of strings, numbers, booleans and lists of those, at most 8000 characters. The server does not check them against the class's schema |
| `rev` | Server | The revision, see [Revisions](#revisions-and-stale-writes) |
| `createdBy`, `createdAt`, `updatedBy`, `updatedAt` | Server | The actor's `sub` and the server's clock |

The issue also remembers its class's name. When the class is no longer in the graph, the issue stays, shows the remembered name, and `issueClass.id` is `null`.

**Issues of an earlier format.** Every statement matches only issues that have a `rev`. An `Issue` node without one is neither listed nor written, and it is not converted. The [orphan sweep](#orphan-sweep) removes it.

## Revisions and stale writes

`issueUpdate`, `issueSetStatus`, `issueCloseAsDuplicates` and `issueDelete` take the revision the client read. The write runs only when the stored `rev` still equals it.

- They answer `false`, never an error, when the revision is stale, the write lost a race, or the id names no issue. The cases are not told apart.
- A write that would change nothing answers `true` and writes nothing.
- **Links and notes do not raise `rev`.** They set `updatedBy` and `updatedAt`. So a note added by one person does not stop another person's edit.

**Locking.** Each write is one transaction. It locks the models it needs in id order, then the issues in id order, and then reads again before it decides. The fixed order keeps two writes from waiting for each other.

## Status

`issueSetStatus` moves an issue between any two statuses. There is no fixed path.

- `closeReason` is required with `closed` and refused with any other status.
- `wont_do` needs a note. `fixed` and `on_hold` may have one.
- `duplicate` is refused here. Use [`issueCloseAsDuplicates`](#duplicates).
- Each call replaces the reason and the note, and removes the `DUPLICATE_OF` edge.
- Changing only the note of a closed issue keeps `closedBy` and `closedAt`.

## Links

An issue can link ten kinds of things: `exposure`, `risk`, `component`, `data_flow`, `boundary`, `data`, `control`, `countermeasure`, `analysis` and `model`. The client sends ids only. The server looks each one up in a closed list of labels, and `ISSUE_TARGET_NOT_FOUND` refuses the whole write when one names nothing linkable.

Each link stores:

| Property | Meaning |
|----------|---------|
| `kind`, `targetId` | What it links to |
| `name` | The target's name at the time of the link, on one line, at most 200 characters. A risk's name is its reference id and its event |
| `parentKind`, `parentId`, `parentName` | The element of an exposure, the control of a countermeasure, or the owner of an analysis |
| `linkedBy`, `linkedAt` | Who linked it and when |

**The models of a link** are read from the graph when the link is written:

| Target | Models |
|--------|--------|
| Model | Itself |
| Risk | The model that holds it |
| Component, boundary, data flow, data item, exposure | Every model it is in, by the same routes as [the risk register's anchors](./RISK_REGISTER.md#anchors-inside-the-model) |
| Analysis | The models of its owner |
| Control, countermeasure, or an analysis of one | None |

An exposure that no longer hangs off anything counts as gone and cannot be linked.

### Link state

A read works out the state of each link from the graph as it is now. The state is never stored and never changes the issue.

| State | When |
|-------|------|
| `present` | The target exists. An affirmed exposure is also present, with who affirmed it and when |
| `superseded` | The exposure was replaced by a user's copy |
| `dispositioned` | The exposure has another disposition. `needsReview` is set when that disposition is outdated |
| `open`, `closed` | A risk's own status, with its treatment |
| `gone` | The target no longer exists, or the exposure's element is gone |

A present target shows its current name, a gone one the remembered name.

**Settled links.** `isExposureLinkSettled` in the contract says whether an exposure link still needs attention. It is settled when the exposure is gone, or has a disposition of not applicable, false positive, compensating control or risk accepted that is not outdated. A waived exposure is not settled. Clients use this to warn, never to close an issue.

## The log

| Kind | Holds |
|------|-------|
| `note` | A person's text. `editedAt` is set once it is changed |
| `created` | Who raised the issue and when |
| `status` | The old and new status, the close reason, the note, and the survivor's name for a duplicate |
| `changed` | Severity, owner or due date, with the old and new value |
| `edited` | Which of name, description, external link or attributes changed, without the values |
| `linked`, `unlinked` | The names of the things linked or unlinked |
| `duplicates` | The names of the issues closed as duplicates of this one |

Only a note can be edited or deleted, and only by its author. The other entries are written by the service in the same transaction as the change they describe. Deleting a note or an issue leaves one line in the server log, without its text.

## Duplicates

`issueCloseAsDuplicates` closes up to 50 issues as duplicates of one **survivor**, in one transaction.

- The survivor gains a link for every target it did not link yet, with the original `linkedBy` and `linkedAt`. Links it already has gain the models that the duplicates' links have.
- The survivor's `rev` does not change.
- The duplicates keep their links, their log and their fields. Each gets the reason `duplicate` and a `DUPLICATE_OF` edge to the survivor.
- An issue that is already a duplicate of another moves to the new survivor.
- The survivor must exist, must not be in the list, and must not itself be closed as a duplicate (`ISSUE_DUPLICATE_INVALID`).
- When the survivor would have more than 256 links, the write is refused (`ISSUE_INPUT_INVALID`).

When the survivor is deleted later, its duplicates stay closed and keep its name. `duplicateOf.id` is then `null`.

## Reading the list

- **Order:** unfinished issues first, then the last changed, then by id.
- **Caps:** at most 2000 issues and 50,000 links. The list ends before the first issue whose links do not fit, so an issue never shows only a part of its links. `truncated` says that there are more.
- **The log is not in the list.** `issueDetail` reads it, newest first, at most 1000 entries, with `entriesTruncated`.

## What a delete removes

### Deleting a model

`deleteModel` also deletes the issues that belong only to that model. It runs `deleteIssuesOnlyInModel` in the delete's own transaction, after the model's lock and before the risks, the module hooks and the structural delete.

| The issue's links | What happens |
|-------------------|--------------|
| All in this model | Deleted, with its links and its log |
| In this model, and to something without a model, such as a control | Deleted |
| In this model and in another one | Stays. Its links to this model's things read `gone` |
| None in this model | Stays |

The counts are part of the returned `DeletionStats`. `issueModelDeleteCount` gives the same number before the delete, so a client can show it in the confirmation.

**Known limits.** An analysis that is bound to a second model while the delete runs may be missed. An issue that stays because its analysis moved to another model shows no model afterwards, and a delete of that second model does not remove it.

### Deleting an element, exposure, risk or control

The issue stays. Its link reads `gone` and keeps the remembered name.

### Deleting a retired class

`deleteOrphanedClass` with the cascade deletes the issues of the class with their links and logs, and counts those nodes against its limit. It runs in one transaction behind a lock on the class. When an issue of the class arrives in the meantime, the delete is refused and can be tried again. See [Schema → Mutations](./SCHEMA.md#mutations).

### Orphan sweep

The admin `sweepOrphans` counts (dry run) or deletes:

- an `IssueLink` or `IssueEntry` that no issue holds;
- every `Issue` without a `rev`, whatever its age.

See [Lifecycle Hooks → onOrphanSweep](../../modules/DT_MODULE_INTERFACE.md#onorphansweeptx-opts).

## Errors

A refusal is a GraphQL error whose `extensions.code` is one of these. Clients match the code, never the message.

| Code | When |
|------|------|
| `ISSUE_INPUT_INVALID` | A wrong type or value, a cap, a missing close reason or note, or too many links |
| `ISSUE_CLASS_NOT_FOUND` | The class of a new issue does not exist |
| `ISSUE_TARGET_NOT_FOUND` | A link target does not exist, or cannot be linked |
| `ISSUE_DUPLICATE_INVALID` | The survivor cannot be the survivor |

Authentication and authorization failures carry their usual codes (`UNAUTHENTICATED`, `FORBIDDEN`).

## Caps

| Cap | Value |
|-----|-------|
| `name`, `owner`, a link's name | 200 characters each |
| `description`, `externalUrl` | 2000 characters each |
| `statusNote` | 1000 characters |
| `attributes` | 8000 characters |
| A note | 4000 characters |
| Notes per issue | 500 |
| Links per issue, ids per request | 256 |
| Duplicates per call | 50 |
| Log entries per read | 1000 |
| Issues per list | 2000 |
| Links per list | 50,000 |

## Clients

- **dt-core:** `DtIssues` wraps these fields and turns every failure into an `IssueRequestError` with a code. See [GraphQL Operations → DtIssues](../../dt-core/GRAPHQL_OPERATIONS.md#dtissues).
- **dt-ui:** the Issues page, the issue dialog and the Add issue buttons, through `issuesStore` and `issueEditorStore`. See [Frontend Architecture → Issues page](../../frontend/FRONTEND_ARCHITECTURE.md#12-issues-page).
