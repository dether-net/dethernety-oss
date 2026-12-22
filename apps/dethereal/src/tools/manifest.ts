/**
 * The frozen contract of every MCP tool: name, approval class, actions and
 * top-level inputs. Prompt linting and the per-harness writers read tool names
 * and approval classes from here, and a test holds the registered tools to it.
 *
 * `status: 'conformant'` — the implementation matches this entry exactly.
 * `status: 'planned'` — this entry is the target; the implementation does not
 * exist yet or still differs (`retiring` lists inputs it may still accept).
 *
 * Input kinds for planned inputs:
 * - `model_dir`: a model directory, confined to the project before use;
 * - `enum:a|b|c`: one of the listed values;
 * - `commit`: a git commit id, `^[0-9a-f]{7,64}$`;
 * - `element_ids`: validated element ids, at most 500;
 * - `element_id_set`: validated element ids compared as an exact set, at most 5000;
 * - `text`: bounded free text (≤ 500 characters, no control characters) — it is
 *   stored in committed files and read back in later sessions;
 * - `long_text`: the same, up to 1000 characters (a finding's claim, recommendation and note);
 * - `platform_fields`: a strict object of platform-sourced fields;
 * - `integer`, `boolean`;
 * - `array`: a bounded list of structured entries (≤ 50)
 * - `change_set`: a bounded list of model-file changes (≤ 2000 accepted, ≤ 500 applied in one turn), each an object whose
 *   `op` is one of `CHANGE_SET_OPS`;
 * - `prose`: bounded text with line breaks (≤ 4000 characters; `\n` is the only control
 *   character allowed);
 * - `platform_id`: a platform id, `^[A-Za-z0-9_-]{1,128}$`;
 * - `any`: an existing input, recorded by name only.
 *
 * `approval`: `auto` tools run without a prompt in harnesses that ask per tool;
 * `prompt` tools always ask. A writer that finds no entry treats the tool as `prompt`.
 *
 * `requiresUser`: the tool is listed as needing the operator's interaction, so a
 * harness that honours that hint never runs it unattended.
 *
 * `settlementOnly`: inputs the server lists only with the settlement on (`DETHEREAL_SETTLEMENT`).
 *
 * `unserved`: listed for the generator and the harness wiring, but the server does
 * not register the tool yet; what counts or probes served tools leaves it out
 * (`servedToolNames`). The slice that first registers a tool removes its marker.
 */

export type InputKind =
  | 'any'
  | 'model_dir'
  | 'commit'
  | 'element_ids'
  | 'element_id_set'
  | 'text'
  | 'long_text'
  | 'platform_fields'
  | 'integer'
  | 'boolean'
  | 'array'
  | 'change_set'
  | 'prose'
  | 'platform_id'
  | `enum:${string}`

export interface ManifestTool {
  readonly name: string
  readonly approval: 'auto' | 'prompt'
  readonly status: 'conformant' | 'planned'
  readonly actions?: readonly string[]
  readonly inputs: Readonly<Record<string, InputKind>>
  readonly retiring?: readonly string[]
  readonly requiresUser?: true
  readonly settlementOnly?: readonly string[]
  readonly unserved?: true
}

/** The most characters a `text` and a `long_text` input take. */
export const TEXT_MAX = 500
export const LONG_TEXT_MAX = 1000

/** The model-file changes a `change_set` input carries, by its `op`. */
export const CHANGE_SET_OPS = [
  'element.upsert', 'element.remove', 'flow.upsert', 'flow.remove', 'data_item.upsert', 'data_item.remove',
  'class.set', 'attributes.set', 'scope.set', 'manifest.set',
] as const

const names = (...keys: string[]): Record<string, InputKind> => Object.fromEntries(keys.map((k) => [k, 'any' as const]))

const MODEL_STATES = 'enum:INITIALIZED|SCOPE_DEFINED|DISCOVERED|STRUCTURE_COMPLETE|ENRICHING|REVIEWED' as const
const GATE3_CRITERIA = 'enum:C1|C2|C3|C4|C5|C6|C7|C8|C9' as const

export const TOOL_MANIFEST: readonly ManifestTool[] = Object.freeze<ManifestTool[]>([
  // Session
  { name: 'login', approval: 'prompt', status: 'conformant', inputs: { wait: 'integer', force_new: 'boolean' } },
  { name: 'auth_status', approval: 'auto', status: 'conformant', inputs: names('verify') },
  { name: 'logout', approval: 'prompt', status: 'conformant', inputs: names('clear_all') },

  // Workspace and state
  { name: 'workspace_status', approval: 'auto', status: 'conformant', inputs: names('directory_path') },
  { name: 'detect_drift', approval: 'auto', status: 'conformant', inputs: { directory_path: 'model_dir' } },
  {
    name: 'model_state',
    approval: 'auto',
    status: 'conformant',
    actions: ['get', 'transition', 'set_baseline', 'stale', 'merge_pulled', 'loop_back', 'mode'],
    inputs: {
      action: 'enum:get|transition|set_baseline|stale|merge_pulled|loop_back|mode',
      directory_path: 'model_dir',
      to: MODEL_STATES,
      commit: 'commit', // or 'HEAD', which the server reads (set_baseline and transition)
      add: 'element_ids',
      remove: 'element_ids',
      drop: 'array', // [{element_id, reason}], 1–50: loop-back elements left unfixed, each with why (1–500 characters)
      drop_remaining: 'any', // {reason}: every element still untouched, with one reason
      mode: 'enum:quick|full', // 'quick' marks a quick model (never REVIEWED); 'full' clears the mark and keeps quick_through
      quick_through: 'any', // 7 | 8 | null: the last quick step finished (it only rises); null clears it
      include: 'array', // get: 'pending_rows' | 'pending_sources' | 'unregistered_rows', the row lists given only on request
      pending_from: 'any', // get with pending_rows: the first row number of the page (1–5000)
      pending_limit: 'integer', // get with pending_rows: the most rows in the page (rows: up to 100, the default; table: up to 250)
      pending_render: 'enum:rows|table', // get with pending_rows: 'table' gives pending_table, printed to the operator as it is
    },
    settlementOnly: ['include', 'pending_from', 'pending_limit', 'pending_render'],
  },
  {
    name: 'model_state_waive',
    approval: 'prompt',
    status: 'conformant',
    requiresUser: true,
    inputs: {
      directory_path: 'model_dir',
      criterion: GATE3_CRITERIA,
      element_ids: 'element_ids',
      reason: 'text',
      basis: 'enum:not_applicable|not_observable|accepted_risk|platform_limitation',
      revoke: 'boolean',
    },
  },
  {
    name: 'model_state_settle', approval: 'prompt', status: 'conformant', requiresUser: true,
    actions: ['settle', 'prepare', 'commit'],
    inputs: {
      action: 'enum:settle|prepare|commit',
      directory_path: 'model_dir',
      items: 'array', // [{row?, group, element_id, element_name?, field, decision: accept|reject|modify|confirm|set, value?, record?, removed?, absent?}], up to 50, each naming its value; set names its element; settle and prepare
      confirm: 'any', // {"<group>/<element_id>/<field>": value}: registration-only confirms, each exactly a confirm item (values ≤256 bytes; a record field unless the attribute bag holds one of that name)
      accept: 'any',  // the same keys, for accepted pending rows; items, map entries and accepted rows ≤250 per call
      accept_rows: 'any', // settle and prepare: {from, to, digest, except}, one range of pending rows accepted as shown
      reply: 'text',  // settle and commit: the operator's quoted reply
      orphaned_acknowledged: 'integer', // get's orphaned_registrations.total, shown to the operator; required when non-zero
      plan_id: 'text', // commit: the plan prepare returned
      lines: 'array', // commit: the plan's lines exactly as prepare returned them (lines_differ otherwise)
    },
  },
  {
    name: 'model_state_prune', approval: 'prompt', status: 'conformant', requiresUser: true,
    inputs: {
      directory_path: 'model_dir',
      files: 'array', // the orphaned attribute files, exactly as the server finds them, 1–50
    },
  },

  // Validation and reference
  {
    name: 'validate_model_json',
    approval: 'auto',
    status: 'conformant',
    actions: ['validate', 'quality', 'coverage', 'zoning', 'gates'],
    inputs: {
      ...names('action', 'assets', 'directory_path', 'model_id', 'data', 'file_type'),
      detail: 'enum:summary|full',
      include: 'array', // validate with directory_path: 'gates' | 'zoning', each part as its own action returns it; 'interview', the interview's counts
    },
  },
  { name: 'get_model_schema', approval: 'auto', status: 'conformant', inputs: names('include_examples') },
  { name: 'get_example_models', approval: 'auto', status: 'conformant', inputs: names('type', 'file_type') },

  // Model files and platform sync
  {
    name: 'import_model', approval: 'prompt', status: 'conformant', requiresUser: true,
    // folder_name with folder_id: the approval shows the folder's name, and the server holds the name to the id;
    // new_folder_name and parent_folder_id: a folder made for the first import
    inputs: { ...names('directory_path', 'folder_id', 'create_backup', 'disable_source_file_update'), folder_name: 'text', new_folder_name: 'text', parent_folder_id: 'platform_id' },
  },
  { name: 'export_model', approval: 'prompt', status: 'conformant', inputs: names('model_id', 'directory_path', 'if_exists') },
  {
    name: 'update_model',
    approval: 'prompt',
    status: 'conformant',
    requiresUser: true,
    inputs: {
      ...names('model_id', 'directory_path', 'delete_orphaned', 'create_backup', 'disable_source_file_update'),
      overwrite_changed: 'element_id_set',
      overwrite_revision: 'text',
    },
  },
  {
    name: 'create_threat_model', approval: 'prompt', status: 'conformant', requiresUser: true,
    // folder_name with folder_id: the approval shows the folder's name, and the server holds the name to the id;
    // new_folder_name and parent_folder_id: a folder made for the new model
    inputs: { ...names('model', 'folder_id', 'directory_path', 'include_schema', 'include_example', 'example_type'), folder_name: 'text', new_folder_name: 'text', parent_folder_id: 'platform_id' },
  },
  { name: 'list_models', approval: 'auto', status: 'conformant', inputs: names('folder_id', 'name') },

  // Classes and attributes
  {
    name: 'get_classes', approval: 'auto', status: 'conformant',
    inputs: {
      ...names('class_id', 'name', 'class_type', 'category', 'module_id', 'module_name', 'fields', 'limit', 'offset', 'view'),
      enrich_offset: 'integer', // with class_id and fields enrich: the first template field of the enrich page (a class's enrich view pages under the size budget)
    },
  },
  { name: 'match_classes', approval: 'auto', status: 'conformant', inputs: names('elements', 'classLabel', 'componentType', 'moduleIds', 'topN', 'fields') },
  { name: 'update_attributes', approval: 'prompt', status: 'conformant', requiresUser: true, inputs: { ...names('model_id', 'directory_path'), overwrite_changed: 'element_id_set', overwrite_revision: 'text' } },
  { name: 'generate_attribute_stubs', approval: 'prompt', status: 'conformant', inputs: names('directory_path', 'element_ids') },

  // MITRE
  {
    name: 'search_mitre_attack',
    approval: 'auto',
    status: 'conformant',
    actions: ['search', 'tactics', 'techniques_by_tactic', 'technique', 'mitigations', 'mitigation', 'lookup', 'match'],
    inputs: names('action', 'query', 'tactic_id', 'attack_id', 'framework', 'top_n'),
  },
  {
    name: 'get_mitre_defend',
    approval: 'auto',
    status: 'conformant',
    actions: ['tactics', 'techniques_by_tactic', 'technique'],
    inputs: names('action', 'tactic_id', 'd3fend_id'),
  },

  // Controls, countermeasures, analyses (reading controls, countermeasures and exposures is the query_* tools')
  {
    name: 'manage_controls',
    approval: 'prompt',
    status: 'conformant',
    actions: [
      'create', 'update', 'delete', 'assign', 'pull-controls', 'push-greenfield',
      'push-brownfield', 'tombstone', 'set-local-edited', 'promote-external-edit', 'inspect-wal', 'clear-wal',
    ],
    inputs: names(
      'action', 'folder_id', 'control_id', 'class_ids', 'name', 'description', 'class_type', 'element_ids',
      'module_id', 'module_name', 'directory_path', 'control_ids',
      'supporting_element_ids', 'live_assigned_model_ids', 'this_model_id', 'decision', 'fresh_platform_attrs',
      'class_idx', 'new_attributes', 'edited_by',
    ),
  },
  {
    name: 'manage_countermeasures',
    approval: 'prompt',
    status: 'conformant',
    actions: ['create', 'update', 'delete'],
    inputs: names(
      'action', 'control_id', 'countermeasure_id', 'name', 'type', 'category', 'description', 'score',
      'exposure_ids', 'defend_technique_ids', 'mitigations', 'references',
    ),
  },
  {
    name: 'manage_analyses',
    approval: 'prompt',
    status: 'conformant',
    actions: ['list_classes', 'list', 'create', 'run', 'status', 'results', 'delete'],
    inputs: names('action', 'element_id', 'analysis_id', 'analysis_class_id', 'name', 'description'),
  },
  { name: 'get_control_gaps', approval: 'auto', status: 'conformant', inputs: names('model_id', 'top_n', 'limit') },

  // Read-only security queries (no prompt; every write stays in manage_*)
  {
    name: 'query_controls',
    approval: 'auto',
    status: 'conformant',
    actions: ['list', 'get', 'rank'],
    inputs: names('action', 'folder_id', 'control_id', 'class_ids', 'name', 'class_type', 'element_ids', 'module_id', 'module_name', 'element_types', 'top_n', 'limit'),
  },
  { name: 'query_exposures', approval: 'auto', status: 'conformant', actions: ['list', 'get', 'list_model', 'evidence'], inputs: names('action', 'element_id', 'exposure_id', 'limit', 'directory_path', 'view', 'select', 'offset', 'listing') },
  { name: 'query_countermeasures', approval: 'auto', status: 'conformant', actions: ['list', 'get'], inputs: names('action', 'control_id', 'countermeasure_id', 'limit') },

  // Triage of the platform's exposures
  { name: 'triage_review', approval: 'auto', status: 'conformant', actions: ['open', 'reply', 'get', 'tasks', 'published'], inputs: names('action', 'directory_path', 'mode', 'groups', 'review_id', 'reply', 'run', 'text', 'guides') },
  {
    name: 'manage_dispositions', approval: 'prompt', status: 'conformant', requiresUser: true,
    actions: ['prepare', 'commit', 'prepare_publish', 'publish'],
    inputs: names('action', 'directory_path', 'review_id', 'plan_id', 'lines', 'reply'),
  },
  { name: 'get_kg_chain', approval: 'auto', status: 'conformant', actions: ['probe', 'chain', 'evaluate'], inputs: names('action', 'class_id', 'rule_name', 'attributes') },
  { name: 'get_class_guide', approval: 'auto', status: 'conformant', inputs: names('class_id', 'element_kind', 'attribute_keys') },

  // Hidden edges: inferred attack paths the platform's hidden-edges module proposes
  { name: 'hidden_edges', approval: 'auto', status: 'conformant', actions: ['open', 'evidence', 'reply', 'get', 'published'], inputs: names('action', 'directory_path', 'review_id', 'reply', 'offset', 'evidence') },
  {
    name: 'manage_hidden_edges', approval: 'prompt', status: 'conformant', requiresUser: true,
    actions: ['prepare', 'record', 'commit', 'prepare_publish', 'publish'],
    inputs: names('action', 'directory_path', 'review_id', 'flow_id', 'plan_id', 'lines', 'reply'),
  },

  // The interview: turns, reads, saves and the class-check plan
  { name: 'list_folders', approval: 'auto', status: 'conformant', inputs: { name: 'text', limit: 'integer' } },
  {
    name: 'interview_turn', approval: 'auto', status: 'planned',
    inputs: {
      directory_path: 'model_dir',
      turn_id: 'text',
      sidecar: 'array', // patches to interview.json: { key, op: set | add | remove | settle, value }; server-owned keys are refused
      changes: 'change_set', // the part's model-file changes, written locally; a larger part in several turns
      part: 'integer',
      parts: 'integer',
      facts: 'array', // create | correct | retract | confirm a shared fact
      groups: 'array', // the user groups, as the person named them
      placements: 'array', // data items whose placement the person confirmed complete, with the places they were shown
      answers: 'array', // { qid, elementIds, verdict, provider? }
      // The next question: in phase 1 the committed interview.json keeps { id, text }, the agent's own question; from
      // phase 3 a class-check question is an opaque message index there, its text kept on this machine only.
      pending_id: 'text',
      pending_text: 'prose',
      pending_fields: 'array',
      ends_part: 'integer', // the interview part (1–5) this turn ends: the server moves the state and checks the model
      signs_off: 'boolean', // the sign-off: the state moves as far as the parts reached allow
      read_back: 'boolean', // the turn that shows a part's read-back: the model is checked
    },
  },
  { name: 'interview_read', approval: 'auto', status: 'planned', inputs: { directory_path: 'model_dir', after_refused_save: 'boolean', read_id: 'text' } },
  {
    name: 'interview_save', approval: 'prompt', status: 'planned', requiresUser: true,
    inputs: {
      directory_path: 'model_dir',
      save_id: 'text',
      folder_id: 'platform_id', // folder_id with folder_name, or new_folder_name with parent_folder_id: the first import's folder
      folder_name: 'text', // shown in the approval; the server refuses a name that isn't the id's (folder_name_mismatch)
      new_folder_name: 'text',
      parent_folder_id: 'platform_id',
      wait: 'boolean', // wait for the push's outcome (the sign-off, a pause); otherwise the call returns as it starts
      deletions: 'integer', // the platform elements the save deletes, as approved: a different count is refused
      deletions_digest: 'text', // the deleted set's digest (16 hex), as the turn gave it: another set is refused
      reimport: 'boolean', // after import_unknown: make the model again (shown in the approval)
      recreate_controls: 'array', // controls reported as not known, by fact and key: made again (shown in the approval)
    },
  },
  { name: 'interview_plan', approval: 'auto', status: 'conformant', inputs: { directory_path: 'model_dir', final: 'boolean' } },
  // Waits for the save of this save_id running in the server: it starts no save and sends nothing about the model, so it never asks.
  { name: 'interview_save_wait', approval: 'auto', status: 'conformant', inputs: { directory_path: 'model_dir', save_id: 'text' } },

  // Analysis: questions about a model's architecture, answered from the platform, and the person's findings.
  // `model_id` names the platform model; without it, a linked local copy (`directory_path`) does.
  {
    name: 'analysis_overview', approval: 'auto', status: 'conformant',
    inputs: { model_id: 'platform_id', directory_path: 'model_dir' },
  },
  {
    name: 'analysis_graph', approval: 'auto', status: 'conformant',
    actions: ['reach', 'routes', 'chokepoints'],
    inputs: {
      action: 'enum:reach|routes|chokepoints',
      model_id: 'platform_id',
      directory_path: 'model_dir',
      origins: 'enum:external|entry|jewels|nodes', // entry: forward reach only
      origin_ids: 'element_ids', // with origins nodes: components, at most 50
      targets: 'enum:jewels|external|nodes', // routes and chokepoints
      target_ids: 'element_ids', // with targets nodes
      direction: 'enum:forward|backward', // reach
      max_hops: 'integer', // reach and routes, 1–10
      k: 'integer', // routes, 1–25
      limit: 'integer', // reach, 1–200
    },
  },
  {
    name: 'analysis_dossier', approval: 'auto', status: 'conformant',
    actions: ['route', 'elements', 'hop', 'exposure', 'technique'],
    inputs: {
      action: 'enum:route|elements|hop|exposure|technique',
      model_id: 'platform_id',
      directory_path: 'model_dir',
      result_ref: 'text', // route: a ref analysis_graph returned
      index: 'integer', // route: which route of that result
      element_ids: 'element_ids', // elements: at most 12
      element_id: 'platform_id', // hop: one element, flow or boundary
      exposure_id: 'platform_id', // exposure
      technique: 'text', // technique: an ATT&CK id
      offset: 'integer', // hop and technique: the page
    },
  },
  {
    name: 'findings', approval: 'auto', status: 'conformant',
    actions: ['list', 'add', 'recheck'],
    inputs: {
      action: 'enum:list|add|recheck',
      model_id: 'platform_id',
      directory_path: 'model_dir',
      evidence: 'array', // add: [{result_ref, index?, target?}], refs this server returned
      element_ids: 'element_ids', // add: elements the person named, for an observation no query produced
      category: 'enum:route|choke-point|control-gap|monitoring-gap|weak-crossing|exposure|anti-pattern|other',
      title: 'text',
      claim: 'long_text',
      recommendation: 'long_text',
      note: 'long_text',
      owner: 'text',
      finding_id: 'text', // recheck: one finding
      which: 'enum:stale|all', // recheck: every stale finding, or all of them
    },
  },
  {
    name: 'manage_findings', approval: 'prompt', status: 'conformant', requiresUser: true,
    actions: ['edit', 'drop', 'write_output', 'git'],
    inputs: {
      action: 'enum:edit|drop|write_output|git',
      model_id: 'platform_id',
      directory_path: 'model_dir',
      finding_id: 'text', // edit and drop
      title: 'text',
      claim: 'long_text',
      recommendation: 'long_text',
      note: 'long_text',
      owner: 'text',
      severity: 'text', // edit: the person's own
      status: 'enum:open|agreed|addressed|withdrawn', // edit
      output: 'enum:priorities|action_plan|summary', // write_output: which prepared output
      content: 'prose', // write_output: the text, as the person approved it
      git: 'enum:not_committed|committed', // git: whether findings are kept in git
    },
  },
  {
    name: 'manage_risks', approval: 'prompt', status: 'conformant', requiresUser: true,
    actions: ['prepare', 'commit'],
    inputs: {
      action: 'enum:prepare|commit',
      directory_path: 'model_dir', // the change is made in the register of the model it is linked to; no model_id
      risk_id: 'platform_id', // prepare
      expected_rev: 'integer', // prepare: the revision the person saw
      op: 'enum:close|reopen|treatment', // prepare
      treatment: 'enum:undecided|accept|mitigate|transfer|avoid', // op treatment, case aside
      treatment_plan: 'prose', // op treatment: one line here, at most 1800 characters
      treatment_due: 'text', // op treatment: YYYY-MM-DD
      plan_id: 'text', // commit: the plan prepare returned
      lines: 'array', // commit: the plan's lines exactly as prepare returned them (lines_differ otherwise)
      reply: 'text', // commit: the person's answer exactly as typed
    },
  },
  {
    name: 'raise_risk', approval: 'prompt', status: 'conformant', requiresUser: true,
    actions: ['prepare', 'commit'],
    inputs: {
      action: 'enum:prepare|commit',
      directory_path: 'model_dir', // the risk is in the register of the model it is linked to; no model_id
      finding_id: 'text', // prepare
      cause: 'prose', // prepare of a new risk: one line, at most 500 characters
      event: 'prose', // prepare of a new risk: one line, at most 500 characters
      impact: 'prose', // prepare of a new risk: one line, at most 500 characters
      likelihood: 'text', // prepare: only as the person gave it
      impact_rating: 'text', // prepare: only as the person gave it
      owner: 'prose', // prepare: only as the person gave it
      review_by: 'text', // prepare: YYYY-MM-DD, only as the person gave it
      treatment: 'text', // prepare: only as the person gave it
      treatment_plan: 'prose', // prepare: one line, at most 1800 characters
      treatment_due: 'text', // prepare: YYYY-MM-DD, only as the person gave it
      intent: 'enum:new|link|adopt', // prepare: only after the person chose it
      risk_id: 'platform_id', // prepare with intent adopt: the risk risk_exists named
      plan_id: 'text', // commit: the plan prepare returned
      lines: 'array', // commit: the plan's lines exactly as prepare returned them (lines_differ otherwise)
      reply: 'text', // commit: the person's answer exactly as typed
    },
  },
])

export function manifestTool(name: string): ManifestTool | undefined {
  return TOOL_MANIFEST.find((t) => t.name === name)
}

export function manifestToolNames(): string[] {
  return TOOL_MANIFEST.map((t) => t.name)
}

/** The tools the server registers: the manifest less those marked `unserved`. */
export function servedToolNames(): string[] {
  return TOOL_MANIFEST.filter((t) => !t.unserved).map((t) => t.name)
}
