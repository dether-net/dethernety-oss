## Findings and outputs

Every file here is written by a tool: never write, edit or delete anything under `threat-analysis/` yourself.

### Keeping a finding

When an answer has a finding's shape (the moves file), offer it once, with your proposal in one line each:

`[prompt: analyze-keep]` Keep this as a finding? As: <category> | <title> | <claim>. Reply keep, your own words for the title or the claim, or not now. — the tag first, then a plain message; end your turn.

`keep`, or the person's own words: `mcp__plugin_dethereal_dethereal__findings` `add` with the model, the `category`, `title` and `claim` (the person's words where they gave them, each one line), the evidence — `evidence` [{`result_ref`, `index`}], or [{`result_ref`, `target`}] for a routes answer's target, as the moves file says, and/or `element_ids` for elements the person named — and `recommendation`, `note` or `owner` only when the person gave them. `not now`: nothing is written; don't offer that answer again. The server fills everything else; you never set a severity.

The answer: show `finding_id` and the file; a `git_notice` is shown once, as returned, every time an answer carries one, and so is each warning ("Can't tell whether the model changed since this answer." included). A refusal is shown and handled:
- `kg_term`: the text names a knowledge-graph term: say which, and ask the person for their own words; never rephrase it yourself.
- `text_invalid`: the person's text is not one line, or too long: ask them to shorten it; your own proposal you may shorten.
- `result_stale`: the model changed since that answer: ask the question again, show the new answer, and offer again only if it still has the finding's shape.
- `result_ref_unknown`, `result_ref_wrong_kind`, `evidence_mixed`, `evidence_invalid`: the results are gone, unreadable or from different states of the model: run the query again, then offer again.
- `index_out_of_range`, `evidence_too_wide`: cite the one printed route, row or target the finding is about.
- `model_read_failed`, `read_timed_out`, `model_too_large`, `bad_answer`: the platform read failed: nothing was written; offer again later.
- `unknown_element`, `unparsable`, `claimants`, any other: as returned; stop keeping findings until the person has dealt with it.

### The findings list

- **List**: `mcp__plugin_dethereal_dethereal__findings` `list`; show `lines` as returned. The line before the Git line says what to recheck: open and agreed findings whose freshness is not "unchanged". "not checked (<reason>)": the platform read failed, so nothing was compared: say so; list again later.
- **Recheck**: when the person asks, `mcp__plugin_dethereal_dethereal__findings` `recheck` with `finding_id`, or `which: 'stale'` (the open and agreed findings not "unchanged") or `'all'` (every open and agreed one). It asks each finding's questions again, one at a time, and reads its facts again; show `lines` as returned. Each finding reads "still holds" (re-baselined when the model moved on: `list` then reads it unchanged), "result differs" (how), "not found now" (what is gone), or "not checked (<reason>)" — "module not loaded" while the graph queries are not available, "no recorded question" for a finding kept before its question was recorded. A findings file from another machine (a teammate's clone): its findings read "can't tell (recorded on another machine)" in `list`, since their facts were recorded with that machine's key. A recheck that holds re-baselines a whole-graph one under this machine's key. A finding about named elements' facts has nothing to compare here: a batch recheck leaves it as it is and names it; only `recheck` with its `finding_id` adopts this machine's key, reading "not checked (recorded on another machine); re-baselined under this machine's key: nothing was compared" — show that whole, and suggest the person reads the claim again before relying on it. A recheck never closes a finding: for "result differs" or "not found now", say what changed and offer the person an edit of its status in their words (`mcp__plugin_dethereal_dethereal__manage_findings`, below); only they change it.
- **Edit, withdraw**: only when the person asks, in their words: `mcp__plugin_dethereal_dethereal__manage_findings` `edit` with `finding_id` and the fields they change (`title`, `claim`, `recommendation`, `note`, `owner`, their `severity`, `status`), or `drop`, which withdraws it and deletes nothing. The harness asks the person to allow each call. `finding_unknown`: no such finding in the file: list again and use an id it shows.

### Prepared outputs

Asked in words, answered in the conversation first, from `mcp__plugin_dethereal_dethereal__findings` `list` and what this conversation established:

- **Prioritised list**: your proposal, labelled as such, one reason per item. Its basis: the person's severity; whether the finding reaches a crown jewel; whether it sits on a choke point; confirmed exposures (pending ones shown, not ranked on); whether it rests only on hidden edges. No score.
- **Action plan**: each action a Dethereal step (`/dethereal:enrich`, `/dethereal:add`, `/dethereal:hidden-edges`, `/dethereal:triage`) or a person's step, with its owner; a finding with no owner says "owner: not set".
- **Summary**: for engineers, the findings with their routes; for management, the counts as the tools gave them, the top findings in plain words, and what was not checked. Its last line: the model, the date and the fingerprint.

On request only, write it: `mcp__plugin_dethereal_dethereal__manage_findings` `write_output` with `output` (`priorities`, `action_plan` or `summary`) and `content`, exactly as shown and approved. It never overwrites: say which file the answer names. `kg_term` names the block: ask the person how to say it in their words. `no_findings`: there are no findings to write from. `names_taken`: today's names for that output are all used: say so; nothing was written.

### Git

The first finding for a model writes a rule keeping `threat-analysis/` out of git when `threat-analysis/.gitignore` has none; a rule already there — not committed, committed, or written by hand — is left as it is. Its `git_notice` says which: show it. Change the rule only when the person asks to:

`[prompt: analyze-git]` Keep the findings in threat-analysis/ out of git, or commit them? In a public repository, committed findings list the model's weak points. (keep out / commit) — table first, then AskUserQuestion, the tag first in its question text.

`keep out`: `mcp__plugin_dethereal_dethereal__manage_findings` `git` with `git: 'not_committed'`; `commit`: `git: 'committed'`. Show its `notice`. `hand_written`: the ignore file was written by hand: the person changes it themselves. You run no git command.
