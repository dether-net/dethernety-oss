# Shared facts

A shared fact is one statement that holds for several parts at once: "staff sign in through Entra", "every call inside goes over TLS", "the database files are encrypted with the provider's keys". The server keeps it, works out which parts it covers, and fills their values from it once the person confirms them. You send it, show what it covers, and send the person's answer back; you never write a value it fills.

The say-back is for you: the person hears names only — never an id, a field key, a hop count or a code.

## When a fact is made

- **At Part 5's opening**, from what was already said: a method the person named for several parts — sign-in, how your own parts prove who they are to each other, encryption in transit or at rest, logging, who may reach a part — becomes a fact, in place of one line per part. A method stated for one part only stays a plain value (Interview, The part's writes).
- **Later**, whenever the person names such a method for several parts at once.
- **Never from a sweeping statement that names no method** ("everything is encrypted", "it's all secure"): ask each field it would cover, as Part 5 says.

## Sending one

A fact is a `create` in the turn's `facts`:

- **`kind`:** `sign_in`, `service_identity` (your own parts proving who they are to each other), `transit`, `at_rest`, `logging`, `reach`, or `mechanism` for another method one place enforces.
- **`words`:** the clause that states the method, word for word as the person said it, with its own words about who or which parts kept in it — never their whole message, never your paraphrase, and never a scope word of your own. Groups, hops and the place carry the scope beyond the clause. At most 300 characters. Words that would carry a secret are not sent: ask for the method without it.
- **`certainty`:**
  - `seen`: a setting the team configures, stated as the person says it, or another unit's setting the person has said they set or saw themselves;
  - `told`: another unit's setting, until the person says they saw it, with `owner`, a role or a unit ("group IT"), never a name;
  - `hedged`: anything hedged. A hedge is never a value.

  One clause with two certainties is two facts: "the app signs in through Entra, with MFA for everyone", with the MFA group IT's, is a `seen` fact for the sign-in through Entra and a `told` fact, owner group IT, for the MFA.
- **`enforcing_place`:** the element's id, only when the person names the single place that enforces it — one identity provider tenant, one ingress that ends TLS, one key service. A fact with a place is confirmed at once for the parts it carries to: the say-back says so, and the only question is whether any of them differs. Without a place, nothing is carried: the person confirms the parts.
- **`user_groups`** (sign-in only, and needed there): the names of the groups who sign in. A group is people who sign in the same way to the same parts, as the person names them ("staff", "customers"), and only people or their devices, never a service. Set each group with a `groups` entry, `{ op: 'set', name, elements }`, in the same turn as its fact.
- **`elements`** (sign-in only): when the person names the parts they sign in to ("they log in to Nexus with a local admin account"), those parts' ids, whatever their kind, a virtual desktop included — reached through other parts too, such as a remote desktop and a proxy. The fact then covers just those parts. Without it, it covers the parts the groups' own elements have a flow into. A `correct` sends them again.
- **`hop_buckets`** (transit only): which hops the statement covers — `internal` (inside one network area), `crossing` (between your own areas), `outside` (to or from an outside party).

The shapes, one per op (a key ending in `?` may be left out):
- `{ op: 'create', kind, words, certainty, owner?, enforcing_place?, user_groups?, elements?, hop_buckets? }`;
- `{ op: 'confirm', id, clearly_covered?, elements? }`;
- `{ op: 'except', id, element, words }`;
- `{ op: 'correct', id, kind, words, certainty, … }`: a `create`'s keys under the fact's id;
- `{ op: 'retract', id }`;
- `{ op: 'control.upsert', fact_id, key, name, class_id, fields }` (Controls);
- in `groups`: `{ op: 'set', name, elements }` and `{ op: 'remove', id }`.

The turn's result gives each new fact's id in `facts_created`, by its place in the list. Every read (`mcp__plugin_dethereal_dethereal__interview_read`), and every turn that changes facts or groups, lists the facts not taken back in its `facts`, each with its `id`, `kind`, `state`, `certainty` and the start of its words: after a compaction, find a fact's id there. A later answer names its fact by that id.

## Showing what it covers

The result's say-back lists each fact with every part it clearly covers and the parts its words leave in doubt, likely different. One fact per message: say its clearly covered parts in the person's language, every name kept, grouped by where they live ("the 12 PCs at the north clinic: …"), and ask one question: "Is any of these set up differently?" Never send a confirmation in the turn that makes the fact: the person has not seen the list yet. The likely different parts are never in that question: ask only those the say-back lists, afterwards, by name, as closed lists of their own; the rest are left to Part 5's checks. A fact covering more than 12 parts lists none: ask the person to name the parts it holds for, or narrow it (a plain yes to it confirms nothing). A fact carried by its place is shown like any other, before Part 5's plan. A say-back line "no longer carried by" a fact makes the parts it names likely different, asked before the part's read-back: never `confirm` a part without the person's answer for it.

A `told` or `hedged` fact is never shown for confirmation: it is open already (Told facts). Nor is a fact of a kind that fills no value — `logging`, `reach`, `service_identity`, `mechanism` — unless a control is stated on it: it is recorded as said. With a control stated on it, it is shown and confirmed first, and the control follows (Controls).

## The person's answer

- **A plain "no, none" to that question, or a plain yes that it holds for all:** `confirm` with `clearly_covered: true`. It confirms the clearly covered parts only, never a likely different one. Anything less plain — "looks fine", a hedge, silence on a part — confirms nothing: ask again.
- **Parts named as the same:** `confirm` with their ids in `elements`.
- **Any other answer about a listed part** — a difference, a hedge, "not sure", "no login there": `except`, with that part's id and the person's words for it. When those words name a method, or say there is none ("no login", "not encrypted"), they become the part's value; a hedge fills nothing; otherwise ask the plain question for that part. A difference is never a value written in the change set, and never a confirmation of the whole list.
- **A likely different part:** asked by name; then `confirm` by name on a plain yes, or `except` on anything else.
- **A second statement about how a store is encrypted,** for a store an earlier fact covers: an `except` on that earlier fact, never a new fact.
- **The fact itself was wrong:** `correct`, with the fact's id and the new statement; its exceptions carry over. A fact the person takes back: `retract`.

## Told facts

A `told` or `hedged` fact is never confirmed. Ask a told one once, for its whole scope, before the part's read-back: "have you seen that setting, or is it what <the unit> told you?". Only "I've seen it" — the policy or the console page, with who it covers — makes it a `correct` to `seen`, which is then shown and confirmed as any fact is; anything else leaves it open.

The server writes a told fact's open question into the sidecar's `open_questions`, with the owner as the role, for each part its scope clearly covers, and keeps it there until the fact is corrected to seen or retracted. Never write or change those entries: read them back as the turn returns them. When a told fact's turn returns no such entry (its say-back covers no part), write one open question yourself for the statement, with its owner as the role and no `fact`, so it stays under "Still open". These reach the counts and the forwarded list as any open question does.

## What the server fills

A confirmed `seen` fact fills the values its words answer, on the parts it covers. In the part's read-back, each fact is one bullet, in the person's language — what it fills, on how many parts, and the parts kept or declined by name ("Windows sign-in: all 31 clinic machines, except the X-ray PC") — acknowledged in one line. The person's own answer for a part comes first, then an edit in the editor, then a fact: a fact never writes over either.

## Controls

- **A control the person names** as the method of a seen fact — a WAF, a key service, a service mesh — is a `control.upsert` in `facts`, sent once that fact is confirmed — a save makes only a confirmed fact's controls: its `fact_id`, a short `key`, its `name` as they said it, its `class_id` (a control class, found as Classes finds a class), and in `fields` only what they stated.
- **Its line in the read-back:** "noted: <control> on <its fact's confirmed parts, grouped>". The person hears nothing more about a control until the sign-off (Interview, Part 6). A control stated with no setting is never made: it goes on the forwarded list for its owner, as "<control>: which of its settings are on?".
- **`unknown`** (the read's `facts[].controls[].pushed`): a save could not tell whether it was made. It goes on the forwarded list, for whoever runs the tool, by name: making it again (`recreate_controls`, its fact's id and its key, on a save) may leave a second copy on the platform.

## When the facts are refused

A refused fact or group refuses the whole turn, its changes included: fix it and send the turn again with a new `turn_id` (Interview, The part's writes). The person hears it in plain words, never its code. Each code says what to do:

- `fact_not_seen`: a told or hedged fact was sent for confirmation or a control: neither goes on it (Told facts);
- `fact_restate`: the fact can no longer be used as it stands: ask the person to say it again, and send it as a `correct`;
- `control_field_removed`: a made control keeps every field it was given: send them all again, changing only what the person changed;
- `element_excepted`: only a `correct` brings that part back;
- `overlaps_fact`: an earlier fact already covers that part: `except` on it instead;
- `sign_in_needs_group`, `unknown_group`: set the group in the same turn's `groups`, by the name the fact gives;
- `group_in_use`: a fact names that group, so it never changes: set a new group;
- `group_element_service`, `group_element_not_people`: a group holds people or their devices only;
- `group_element_unclassed`: its `detail` names the elements without a class: propose each a people class from `mcp__plugin_dethereal_dethereal__match_classes` (`EXTERNAL_ENTITY`), and on a yes send its `class.set` in the group's turn, before it — never a class the person has not agreed;
- `place_not_in_model`, `place_wrong_kind`: send the fact without a place;
- `element_unclassed`, `element_not_reached`, `element_store`, `element_outside`: a sign-in fact's named parts it can't cover, listed in the error's `elements`, with why in its `detail`. A part with no class needs one first: propose it as Classes finds a class, and on a yes send its `class.set` in the fact's turn, before it. A part the groups' drawn flows don't reach: ask the person how those people get there. A store or an outside part: send the fact without it. Never drop the fact silently: send it with the parts it can cover and say once which part it leaves out, or ask; a fact with none left is not sent (without `elements` it would cover other parts) and is said once as not recorded, and what the person said goes in `open-questions.md` under its owner;
- `words_invalid`, `words_look_like_a_secret`: the clause again, plainly and without the secret, or ask;
- any other code: drop that fact or group, and say once that it was not recorded.
