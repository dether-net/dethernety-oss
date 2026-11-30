# Saving

The model is saved to the platform as it grows, so the person sees the picture and corrects it there. Interview's Set-up asked whether to save as you go. A person who chose to keep it here is saved for only when they ask. Nothing is saved every turn: saving each turn churns, and runs into the person's own edits.

## When

- **At each part's end,** after its read-back's reply, its writes and their validate, when the person chose to save as you go and Gate 2 passes. While Gate 2 fails, nothing is saved: say once, in plain words, what the picture still needs before it can be saved — a name and a sentence on what the system does, something outside it (like the customer's browser) besides the system itself, one of its parts, and one thing passing between them.
- **At a pause,** before the pause line, on the same terms.
- **When the person asks for a save,** whatever they chose at set-up. That save is for that once: it does not make later saves automatic.

Before each save:
1. `mcp__plugin_dethereal_dethereal__auth_status` with `verify: true`. Not signed in: ask `auth-missing` (core rule 11); on `skip`, nothing is saved now — say so, and check again at the next part's end.
2. `mcp__plugin_dethereal_dethereal__validate_model_json` with `directory_path` and `include: ['gates']`.
3. Ask the person not to edit the picture until you say the save is done.

## What is not saved yet

The sidecar's `unpushed` holds every change not yet on the platform. Add each element and field to it in the same message as the model-file write that changes it — never later — and clear it only after a save that succeeded:
- an element and the field written, by its key (Interview, The sidecar), with the field's class: `properties` for a name, a description, a type or a class; `structure` for the boundary it sits in, or a flow's ends; `layout` for its position; `attributes` for a value in its attribute file; `asset_context` for `crownJewel`, a zone and `domains`;
- an element removed, as `removed`;
- the model itself, as `model:`, for its description and the scope's synced keys (`compliance_drivers` and the others the scope shares with the platform).

A save succeeded only when the tool reports success with no warning that something was not saved or could not be read, and, after the first save, the model files carry the platform's ids (`source_files_updated` is not `false`). Otherwise it failed: keep `unpushed` as it is, say so in one line, and never save the first time again while the manifest's `model.id` is still null after a save the platform took — that would make a second model.

## The first save

1. **The description.** Before the first save, add "in progress: an interview not yet signed off" to the model's description in `manifest.json` (and `model:` to `unpushed`), so nobody analyses a half-built model without knowing. It stays until the sign-off.
2. **The save:** `mcp__plugin_dethereal_dethereal__import_model` with `directory_path`, keeping its backup.
3. **After it:** read the model files again — the save wrote the platform's ids into them — add every element's platform id, boundaries and flows included, to the sidecar's `platform_ids`, and clear its `unpushed`.
4. **The picture:** give the person the link — `<platformUrl>/dataflow?id=<model id>`, from `mcp__plugin_dethereal_dethereal__auth_status`'s `platformUrl` and the save's `model_id` — and ask, as `interview-turn`: "Open this link: does the picture match the journey you told me? Fix it there, or just tell me." Many people correct a picture faster than they can explain it.

## Later saves

`mcp__plugin_dethereal_dethereal__update_model` with `model_id` (the manifest's `model.id`), `directory_path`, `delete_orphaned: true` and `create_backup: false`. Never pass `overwrite_changed` or `overwrite_revision`. Then read the model files again, update the sidecar's `platform_ids`, clear its `unpushed`, and say what changed in one line, removals included ("added: Queue, Admin VPN; removed: Old FTP").

## Reading the person's edits

When the person chose to save as you go, at the start of each part after the first save — even right after a save of your own, and when going faster, part 6 included; and whenever the person says they changed the picture:
1. **Unsaved changes first.** When `unpushed` is not empty, save first (Later saves). When the person chose to keep it here, ask first, as `interview-turn`, whether to save the answers not yet on the platform; only a plain yes saves them. When nothing can be saved — Gate 2 fails, the sign-in was skipped, or the person said no — do not read: say that their edits will be read once the answers are saved. Never read the platform's model over answers not yet saved: it would overwrite them.
2. **The read:** `mcp__plugin_dethereal_dethereal__export_model` with the manifest's `model.id`, the model folder and `if_exists: 'backup'`, never `update`; then `mcp__plugin_dethereal_dethereal__model_state` `action: 'merge_pulled'`; then `mcp__plugin_dethereal_dethereal__validate_model_json` with `directory_path` and `include: ['gates']`. Read the model files again.
3. **The edits.** A change of position only needs nothing; say nothing about it, in this line or any other — the re-apply and the save lines included. Every other edit is said back in one line, with its effect, and "tell me if that was by accident" ("the queue is now inside the network, so only internal services reach it"). An edit that moves a part into another boundary, turns a part inside the system into an outside party or back, sets a zone, marks or unmarks the most valuable data, or sets a protection is not taken as stated: it goes in the sidecar's `notes` as soon as it is found, starting "editor edit:", until it is asked, and the question below takes the place of its say-back line, a zone checked first against Part 4's rules (Interview). It is asked as its own turn — before the part's read-back when found at the part's opening (as a waiting note is), otherwise as the next question, while the person can still say why they made it: before the next part writes into that boundary or zones it, and in part 6 before the final read-back. One found by a pause's own save is not asked then: the pause says it back, with its effect, and the resume asks it right after any `pending` question (Interview, Pause and resume).

`[prompt: interview-editor-edit]` In the picture, <element> is now <what the edit made it>, so <what that changes, in plain words: who can reach it, what it now counts as>. <when the edit contradicts something the person said: Earlier you told me "<their words>".> Did you mean to change it, or was it by accident? (I meant it / by accident / not sure) — the tag first, then the question with its choices numbered, after what it follows, in one message; end your turn.

Never "the picture changed" without the element and its effect, and never a lean of your own ("I'd have said it's inside"). When the edit contradicts what the person said, write it to the sidecar's `conflicts` before asking, status `open`, with both statements — theirs and the picture's — on the editor edit's timing above. "I meant it" keeps the edit and "by accident" undoes it, either settling the conflict; with two people, only the same plain answer from both sides does, and until then it is open. A hedge, "not sure", or an answer of their own that settles neither ("we're moving it next month": a planned change, on a plain plan) leaves it open: in `conflicts` when it contradicts what they said, otherwise as an open question, with the role that can answer it. While it is open, a zone the edit set goes back to `null`, its boundary in the sidecar's `zones` with that open question; a protection it set goes back to `null`, in `asked` and `declined` with its open question kept (Interview, The stop rule); a mark or unmark of the most valuable data goes back to what the person said; and a move, or a change between inside the system and outside party, stays drawn, its element's description saying "disputed: <both statements>" — or, with no earlier statement, "unconfirmed editor edit: <what it made it>". "I meant it" keeps an edit only as far as Part 4 and Classes allow, checked again after the answer: who runs a part never sets where it lives, so a store of the system's data moved among the outside parties because a provider runs it stays a component, and where it lives is asked.

## A refused save

`mcp__plugin_dethereal_dethereal__update_model` refuses with `PLATFORM_CHANGED_SINCE_SYNC` when the platform's model changed since the last save or read — the person edited the picture, or only moved its boxes. The person never sees the refusal's table or a question about overwriting: saving over the platform would delete what they added there. Instead:
1. **Read** the platform's model (Reading the person's edits, step 2). Its `backup_path` holds your local files as they were, with the changes not yet saved.
2. **Re-apply** the sidecar's `unpushed`, matching each entry to the refusal's `changed_ids` and `changes` by the element's id in the sidecar's `platform_ids` — else by its kind and name, `@model` for the model — and the field's class:
   - an element whose only change is `layout` takes every one of its entries again, keeping the platform's positions;
   - an entry on an element and field class the edit left alone is written again, its value taken from the backup — unless it names, as its boundary or a flow's end, an element the edit deleted: that one is the case below;
   - an element the person renamed in the editor keeps the answers given about it: write them again under the new name, and say so ("you renamed Orders DB to Order store; I kept what you told me about it");
   - an entry on a field the edit also changed, or on an element the edit deleted, is not written: ask `interview-two-statements`, in these words: "In the picture, <element> is now <what the edit made it>. Earlier you told me <the answer>. Which holds?";
   - a new element, never saved, is written again unless its boundary or an end of it was deleted in the editor: then it is not written, and is asked.

   The entries an element's deletion holds back are asked together, once per deleted element, its choices said as what they keep: "You removed Redis from the picture. I had from you: the webshop keeps sessions there, and a sign-in flow to it. Remove those too, or put Redis back?".

   When the refusal's `baseline` is not `verified`, every element counts as changed. Ask once, for all of them, as `interview-turn`: say that you cannot tell what changed in the picture since your last save, show the changes not yet saved, and ask whether to add them to the picture as it is now. Write them only on a plain yes; otherwise they stay in `unpushed`.
3. **Say** what the person's edit changed, one line per element, as Reading the person's edits says — never "the picture changed" alone — and ask each edit not taken as stated with `interview-editor-edit`, then or when that section says.
4. **Save again** (Later saves). Refused again, take this path once more; refused a third time, stop saving: say so, keep the changes in `unpushed`, and go on with the interview.

## Backups

The first save and every read leave a copy of the model folder next to it, `<folder>.backup-<time>`; later saves leave none. Count them on disk — the folders beside the model folder whose names start with its name and `.backup-` — never from memory. After the sign-off's footer, say how many there are: that they are full copies, which keep anything later removed from the model; that they should not be committed with it; and that the person may delete them once the interview is signed off. Never delete one yourself, and never write an ignore rule yourself: suggest one.
