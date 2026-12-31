// frontend/lib/strings.js: the report's words, in one place. Plain words for a person who models systems, true to what
// is computed: nothing here says safe, covered or likely.

const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
const upTo = (names, max) => (names.length <= max ? list(names) : `${names.slice(0, max).join(', ')} and ${names.length - max} more`)

export const HEADER = Object.freeze({
  title: 'Threat Report',
  drawn: (when) => `From the model as drawn on ${when}. Nothing was scanned.`,
  fresh: 'Up to date',
  stale: 'The model changed since',
  generating: 'Reading the model…',
  recreate: 'Recreate',
  failed: (made) => `The report could not be made.${made ? ' The one before is unchanged.' : ''} Try again.`,
  noContext: 'The report cannot be made here: the platform did not say which analysis this is.',
  exportOff: (count) => `Recreate the report first, so that the export has your ${n(count, 'decision')} too`,
  exportFailed: 'The report could not be exported. Try again.',
  export: 'Export',
  exportHtml: 'Report to print or share (HTML)',
  exportJson: 'Data (JSON)',
  edited: (count) => `${n(count, 'decision was', 'decisions were')} made here since. Recreate the report to have ${count === 1 ? 'it' : 'them'} in the export too.`,
})

/** What the message bar says after a decision. */
export const DONE = Object.freeze({
  affirmed: (name) => `Affirmed "${name}": it applies and stays open.`,
  affirmFailed: (name) => `Couldn't affirm "${name}".`,
  undo: 'Undo',
  undoFailed: (name) => `Couldn't undo — "${name}" is still affirmed.`,
  copied: (name) => `Created your editable copy of "${name}". Recreate to see and edit it.`,
  copiedOnly: (name) => `Created your editable copy of "${name}", but marking the original superseded failed — dispose it manually from its actions.`,
  copyFailed: (reason) => `Supersede failed: ${reason ?? 'unknown error'}`,
  deleted: (name) => `Deleted "${name}".`,
  deleteFailed: (name) => `Couldn't delete "${name}".`,
})

/** Before the first report of a model. */
export const FIRST = Object.freeze({
  title: 'There is no report on this model yet',
  what: 'It reads the model as it is drawn now, and shows the places to look at first, all exposures, the routes to your crown jewels, the data flows that break your zone rules and the attack techniques behind the exposures. It scans nothing and changes nothing in the model.',
  make: 'Generate the report',
  better: 'What makes it tell more',
  needs: [
    ['Crown jewels:', 'mark what is most worth protecting, on the General tab of a component. Without one, the report cannot say what the routes lead to.'],
    ['External entities:', 'draw who or what is outside. Without one, the report cannot say where outside comes in.'],
    ['Zones:', 'set them on the boundaries, on their Zoning tab. A boundary without one takes over the zone around it, or is read as Internal.'],
    ['Controls:', 'record those that are in place, on the elements where they stand.'],
  ],
  later: 'You can do these later and recreate the report.',
})

/** What the report could not see, over every tab and before the first number of the printed report. */
export const FLAGS = Object.freeze({
  noBoundaries: 'The model has no boundaries, so the zone rules have nothing to compare.',
  noZones: 'The report holds no zones, so it cannot say which data flows break your zone rules. Recreate it. If this stays, the zones could not be worked out.',
  unexplored: (names) =>
    `${n(names.length, 'valuable element has', 'valuable elements have')} no exposure recorded: ${upTo(names, 3)}. ${names.length === 1 ? 'It is a crown jewel or data that is not public' : 'They are crown jewels or data that is not public'}, so this is a gap in the model and not an all-clear.`,
  betweenUnknown: 'The model is too large to work out which elements lie between the outside and a crown jewel, so nothing here says that an element does.',
  orphans: (count) => `${n(count, 'component stands', 'components stand')} in no boundary, so the zone rules cannot place ${count === 1 ? 'it' : 'them'}.`,
  unrecorded: 'This report was made before version 2.6.0 of the module, which did not record what it could not read. Recreate the report to see that.',
  droppedFlows: (count) =>
    `${n(count, 'data flow was', 'data flows were')} left out: each needs exactly one source and one target, two different components of this model. Routes and zone rules do not include ${count === 1 ? 'it; its exposures are' : 'them; their exposures are'} listed.`,
  unroutableFlows: (count) =>
    `${n(count, 'data flow does', 'data flows do')} not join two different components of the model, so the routes do not include ${count === 1 ? 'it' : 'them'}. Recreate the report to read the model again.`,
  droppedElements: (count) =>
    `${n(count, 'element was', 'elements were')} left out because of a missing or malformed id. Routes, zone rules and who runs it do not include ${count === 1 ? 'it' : 'them'}.`,
  tooDeep: (count) => `The model nests deeper than the 50 levels the report reads: ${n(count, 'boundary', 'boundaries')} one level below ${count === 1 ? 'is' : 'are'} left out, with everything inside.`,
  multiParent: (names) =>
    `${n(names.length, 'element stands', 'elements stand')} in several boundaries: ${upTo(names, 3)}. The report puts ${names.length === 1 ? 'it' : 'each'} in one of them by a fixed rule, and the routes and zone rules follow that.`,
  routeGap: (flows, elements, deep) => {
    const parts = [flows ? n(flows, 'data flow') : '', elements ? n(elements, 'element') : '', deep ? `${n(deep, 'boundary', 'boundaries')} with what is inside` : ''].filter(Boolean)
    return parts.length > 0 ? `${list(parts)} could not be read, so this may be incomplete` : ''
  },
})

/** Severity counts in words: "2 critical and 7 high". Empty without either. */
const bands = ({ critical, high }) => [critical ? `${critical} critical` : '', high ? `${high} high` : ''].filter(Boolean).join(' and ')

/** The worst severity in a sentence, and the open exposures of an element with it. */
const worstWord = (band) => (band === 'unknown' ? 'without a score' : band)
const openWords = (count, worst) => (count > 0 ? `${n(count, 'open exposure')}${worst ? `, worst ${worstWord(worst)}` : ''}` : 'no open exposure')

/** A zone in the word the editor's diagram shows on a boundary. */
export const zoneWord = (zone) =>
  ({ PUBLIC: 'Public', EXPOSED: 'DMZ', INTERNAL: 'Internal', RESTRICTED: 'Restricted', UNTRUSTED: 'Untrusted', VENDOR: 'Vendor' })[zone] ?? zone ?? ''

/** What the zone rules say on a flow, by the key reasonOf gives its verdict (lib/zoneRules.js). */
const REASONS = Object.freeze({
  toPartner: () => 'Data goes to a partner with no approved channel',
  toInternet: (v) => `Data goes from ${zoneWord(v.srcZone)} straight to the internet with no approved channel`,
  fromInternet: (v) => `The internet comes straight into ${zoneWord(v.tgtZone)}`,
  fromPartner: (v) => `A partner comes straight into ${zoneWord(v.tgtZone)}`,
  otherFunctionToRestricted: () => 'It enters Restricted from another business function',
  skipsZone: (v) => `It skips a zone, from ${zoneWord(v.srcZone)} to ${zoneWord(v.tgtZone)}`,
  approvedToInternet: (v) => `Data goes from ${zoneWord(v.srcZone)} to the internet through an approved channel`,
  internetNoChannel: (v) => `The internet comes into ${zoneWord(v.tgtZone)} with no approved channel`,
  partnerNoChannel: (v) => `A partner comes into ${zoneWord(v.tgtZone)} with no approved channel`,
  managementNoChannel: () => 'A management flow has no approved channel',
  functionNoChannel: () => 'It goes to another business function with no approved channel',
  managementIntoRestricted: (v) => `A management service in ${zoneWord(v.srcZone)} reaches into Restricted`,
  restrictedCallsOut: () => 'Something in Restricted opens a connection outwards',
  allowedByChannel: () => 'Allowed through an approved channel',
  allowed: () => 'Allowed',
  notJudged: () => 'The rules say nothing on it',
})
const APPROVE = 'Approve the channel, or change the flow'
const REROUTE = 'Change the route or the zones; an approved channel does not allow it'
const CONFIRM = 'Check that this is meant. If it is, leave it; the report keeps listing it'
/** What would mend it. An approved channel mends only what the rules ask one for. */
const MENDS = Object.freeze({
  toPartner: APPROVE,
  toInternet: APPROVE,
  internetNoChannel: APPROVE,
  partnerNoChannel: APPROVE,
  managementNoChannel: APPROVE,
  functionNoChannel: APPROVE,
  fromInternet: REROUTE,
  fromPartner: REROUTE,
  otherFunctionToRestricted: REROUTE,
  skipsZone: REROUTE,
  approvedToInternet: CONFIRM,
  restrictedCallsOut: CONFIRM,
  managementIntoRestricted: 'Protect it like what it reaches: set its boundary to Restricted, or take its way in away',
})
const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1)
const SENSITIVITIES = Object.freeze({ PUBLIC: 'Public', INTERNAL: 'Internal', CONFIDENTIAL: 'Confidential', RESTRICTED: 'Restricted' })

export const ZONES = Object.freeze({
  headline: (rows) => {
    const of = (group) => rows.filter((r) => r.group === group).length
    const [broken, check] = [of('break'), of('check')]
    const lead = broken > 0 ? `${n(broken, 'data flow breaks', 'data flows break')} your zone rules` : 'No data flow breaks your zone rules'
    return `${lead}${check > 0 ? `, and ${check} ${check === 1 ? 'is' : 'are'} worth a check` : ''}.`
  },
  note: 'The rules compare the zones you set in the editor. They judge the drawing; they do not prove what your network lets through.',
  zonesTitle: 'What the zones mean',
  zones: [
    ['UNTRUSTED', 'the open internet'],
    ['PUBLIC', 'can be reached straight from the internet'],
    ['EXPOSED', 'can be reached only through a public edge'],
    ['INTERNAL', 'can be reached only from trusted zones'],
    ['RESTRICTED', 'holds what is most sensitive'],
    ['VENDOR', 'a partner or vendor outside your own zones'],
  ],
  listLabel: 'What to show',
  lists: { flows: (c) => `Data flows · ${c}`, channels: (c) => `Approved channels · ${c}`, notes: (c) => `Zone settings · ${c}` },
  groups: { break: 'Breaks a rule', check: 'Worth a check', rest: 'Other flows that cross a boundary' },
  columns: { flow: 'Data flow', zones: 'Zones', carries: 'Carries', exposures: 'Exposures' },
  reason: (key, verdict) => (REASONS[key] ?? REASONS.notJudged)(verdict ?? {}),
  mend: (key) => MENDS[key] ?? '',
  zonePair: (v) => (v ? `${zoneWord(v.srcZone)} → ${zoneWord(v.tgtZone)}` : ''),
  ends: (r) => `${r.source.name} → ${r.target.name}`,
  sensitivity: (level) => SENSITIVITIES[level] ?? level,
  noData: 'Nothing named',
  unclassified: 'Not classified',
  exposuresShort: (r) => (r.openCount === 0 ? '0' : `${r.openCount}${r.worst === 'critical' || r.worst === 'high' ? `, worst ${r.worst}` : ''}`),
  showRest: (count) => `Show ${count}`,
  hideRest: 'Hide',

  pick: 'Select a data flow to see what the rules say on it.',
  sections: { rules: 'What the rules say', mend: 'What mends it', carries: 'What it carries', crosses: 'Boundaries it crosses', exposures: 'Its exposures' },
  illegalChannel: 'A channel is approved for it, but the rules do not allow this crossing',
  approve: (name) => `Open the zoning of ${name}`,
  carriesNothing: 'No data item is named on it.',
  leaves: 'Leaves',
  enters: 'Enters',
  moreBoundaries: (count) => `and ${count} more`,
  boundaryState: (b) => [b.openCount > 0 ? n(b.openCount, 'open exposure') : '', b.hasControl ? 'a control is recorded on it' : ''].filter(Boolean).join(', '),
  exposuresOn: (r) => (r.openCount === 0 ? 'No open exposure on the flow.' : `${n(r.openCount, 'open exposure')} on the flow, the worst ${worstWord(r.worst)}.`),
  showMore: (count) => `Show ${n(count, 'more data flow')}`,
  control: 'A control is recorded on the flow.',
  noControl: 'No control is recorded on the flow.',
  show: 'Show them',

  noBoundaries: 'The model has no boundaries, so there is nothing for zone rules to compare.',
  noFlows: 'The model has no data flows.',
  noCrossing: 'No data flow crosses a boundary. That is what is drawn, not proof of a separation.',
  unclassifiedFlows: (count) => `${n(count, 'data flow carries', 'data flows carry')} data without a sensitivity across a boundary. Set it on the data items to have them judged by it.`,
  brokenNesting: 'Some boundaries point to a parent that is missing or loops, so some crossings may be missing here.',
  innerExternals: (names) =>
    `${n(names.length, 'external entity stands', 'external entities stand')} in an inner zone, so the rules read ${names.length === 1 ? 'it' : 'them'} as part of your own system: ${upTo(names, 3)}. Put ${names.length === 1 ? 'it' : 'them'} in a boundary with the zone Untrusted or Vendor.`,
  inferred: (names) => `${n(names.length, 'accepted inferred path is', 'accepted inferred paths are')} not judged by the rules: ${upTo(names, 3)}.`,

  channelNotAllowed: 'The rules do not allow this crossing, so the channel does not help',
  channelUnused: 'No drawn data flow uses it',
  channelReason: (text) => `Reason given: ${text}`,
  channelNoReason: 'No reason is given',
  noteKinds: {
    unclassified: ['No zone is set', 'No zone is set here or on a boundary around it, so it is read as Internal.'],
    'under-protected': ['Something valuable in an outer zone', 'It holds a crown jewel or sensitive data, and by the data flows drawn, outside gets closer to it than that asks for.'],
    'mgmt-plane': ['Management in an outer zone', 'Management runs here, in a zone that can be reached from outside.'],
    'cross-tier-domain': ['One business function over several zones', 'It shares a business function with a boundary in another zone.'],
  },
  openZoning: 'Open zoning',
  hints: { issue: 'Add an issue for this data flow, so that someone works on it', risk: 'Record a risk for this data flow in the risk register' },
  /** What an issue raised on a flow is about; the platform adds "on" and the flow's name. */
  issueName: (r) => (r.group === 'break' ? 'Broken zone rule' : 'Zone rule to check'),
  issueText: (r) => `${r.say}. ${r.source.name} → ${r.target.name}, from ${zoneWord(r.verdict.srcZone)} to ${zoneWord(r.verdict.tgtZone)}. ${ZONES.mend(r.reason)}.`,
  /** Where the cause of a risk raised on a flow starts; the register's sentence goes on after it. */
  cause: (r) => `on ${r.name} (${r.source.name} → ${r.target.name}), ${lowerFirst(r.say)}`,
})

/** What an element is, as a word in a sentence. */
export const KIND_WORDS = Object.freeze({ Component: 'component', DataFlow: 'data flow', SecurityBoundary: 'boundary', Data: 'data item' })

/** How an attacker gets to it, from the exposure's own field; nothing for a value that says nothing. */
const VECTOR_WORDS = Object.freeze({
  NETWORK: 'over the network',
  ADJACENT: 'from the same network',
  LOCAL: 'with access to the system',
  PHYSICAL: 'with physical access',
})

export const EXPOSURES = Object.freeze({
  search: 'Search exposures, elements, techniques',
  filters: { severity: 'Severity', status: 'Status', kinds: 'On' },
  severity: { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', unknown: 'No score' },
  status: { pending: 'Not reviewed', confirmed: 'Confirmed', review: 'Review again', aside: 'Set aside' },
  kinds: { Component: 'Components', DataFlow: 'Data flows', SecurityBoundary: 'Boundaries', Data: 'Data items' },
  any: 'All',
  onRoute: 'Toward a crown jewel',
  onRouteTitle: 'Only exposures on elements between the outside and a crown jewel',
  onRouteOff: 'This report knows no route to a crown jewel',
  noControl: 'No control recorded',
  noControlTitle: 'Only exposures on elements without any control in the model',
  groupLabel: 'Group by',
  groups: { exposure: 'By exposure', element: 'By element' },
  count: (shown, all, names) => `${shown === all ? n(all, 'exposure') : `${shown} of ${n(all, 'exposure')}`}, ${n(names, 'different one', 'different ones')}`,
  clear: 'Clear filters',
  place: (name) => `Only: ${name}`,
  removePlace: 'Show the exposures of the whole model',
  technique: (t) => (t.id ? `Technique: ${t.id} ${t.name}` : 'Without a technique'),
  removeTechnique: 'Show the exposures of all techniques',
  columns: { severity: 'Severity', score: 'Score', exposure: 'Exposure', on: 'On', techniques: 'Techniques', state: 'Decision' },
  elements: (count) => n(count, 'element'),
  aside: 'Set aside',
  showMore: (count) => `Show ${n(count, 'more exposure')}`,
  groupCount: (rows) => {
    const by = (band) => rows.filter((r) => r.finding.band === band).length
    return [n(rows.length, 'exposure'), bands({ critical: by('critical'), high: by('high') })].filter(Boolean).join(': ')
  },
  none: 'The model has no exposures. That is what is recorded, not proof that it is secure.',
  noMatch: 'No exposure matches these filters.',
  inferred: (count) => `${n(count, 'more comes', 'more come')} with accepted inferred paths and ${count === 1 ? 'is' : 'are'} not counted here.`,

  pick: 'Select an exposure to see what it is and decide on it.',
  score: (score) => `score ${score}`,
  vector: (v) => VECTOR_WORDS[v] ?? '',
  raisedBy: { SYSTEM: 'raised by the platform', USER: 'added by a person' },
  onElement: (type) => `On the ${KIND_WORDS[type] ?? 'element'}`,
  about: (names) => `About data it holds: ${names.join(', ')}`,
  aboutShort: (names) => `about ${upTo(names, 3)}`,
  route: (names, inferredOnly = false) => `Lies between the outside and ${upTo(names, 2)}${inferredOnly ? ', though only by way of an accepted inferred path' : ''}`,
  noControls: 'No control is recorded on it',
  controls: (controls) => `Controls on it: ${controls.map((c) => c.name).join(', ')}`,
  unlinked: (controls) =>
    `${upTo(controls.map((c) => c.name), 2)} ${controls.length === 1 ? 'is' : 'are'} not linked to any technique of its exposures, so check whether ${controls.length === 1 ? 'it helps' : 'they help'} here`,
  claim: 'An exposure here was set aside because of a compensating control, but no control is recorded on it',
  sections: {
    what: 'What it is',
    techniques: 'Techniques it opens the way for',
    helps: 'What usually helps',
    notice: 'How to notice it',
    references: 'References',
    also: 'Also on',
    decision: 'Decision',
  },
  inTechniques: (id) => `${id} in Techniques`,
  noDescription: 'No description is recorded.',
  helpsNote: 'General advice for this kind of exposure. These are not controls in place.',
  // The platform keeps the account id of who decided. Where that is a readable name it is said; a long id with digits
  // tells a reader nothing and is left out.
  decided: (d) => [d.kindLabel, d.by && !/^(?=.*\d)[\w.:|-]{20,}$/.test(d.by) ? `by ${d.by}` : '', d.when ? `on ${d.when}` : ''].filter(Boolean).join(' '),
  decidedOf: (count, all) => `${count} of ${all} decided`,
  again: 'The model changed since this was decided. Look at it again.',

  actions: {
    affirm: 'Affirm',
    dispose: 'Dispose',
    review: 'Review',
    'add-note': 'Add note',
    edit: 'Edit decision',
    supersede: 'Customize',
    delete: 'Delete',
    issue: 'Add issue',
    risk: 'Add risk',
  },
  hints: {
    affirm: 'It applies here: keep it open',
    dispose: 'Set it aside, with a reason',
    review: 'The model changed since this was decided: decide again',
    'add-note': 'Add a note to your confirmation',
    edit: 'Change the reason, or open it again',
    supersede: 'Make a copy you can edit; the original is set aside',
    delete: 'Delete this exposure from the model',
    issue: 'Add an issue for this exposure, so that someone works on it',
    risk: 'Record a risk for this exposure in the risk register',
  },
  saved: 'Each decision is saved right away',
  openInEditor: 'Open in editor',
  deleteTitle: 'Delete exposure',
  deleteQuestion: (name) => `Delete ${name}? This cannot be undone.`,
  cancel: 'Cancel',
})

export const ROUTES = Object.freeze({
  note: 'Routes follow the drawn data flows. The number of steps says how near something is, not how easy it is to get there.',
  modeLabel: 'What to look at',
  modes: { jewels: 'To a crown jewel', between: 'Between two components', from: 'From one component' },
  from: 'From',
  to: 'To',
  outside: 'Outside: every external entity',
  loose: 'In no boundary',
  swap: 'Turn round',
  scopeLabel: 'How far',
  scopes: { full: 'All it reaches', direct: 'One step' },
  steps: (count) => n(count, 'step'),
  columns: {
    jewels: { main: 'From', side: 'Every route passes' },
    between: { main: 'By way of', side: 'Worst exposure on it' },
    from: { main: 'Reaches', side: 'Its worst exposure' },
    steps: 'Steps',
  },

  jewelsHeadline: (jewels, ways) => {
    if (jewels.length === 1 && jewels[0].isOrigin) return `${START.jewelOutside(jewels[0].name)}.`
    const reached = jewels.filter((j) => j.isOrigin || ways.some((w) => w.jewelId === j.id && w.reachable))
    if (reached.length === 0) return `No drawn route leads to ${jewels.length === 1 ? jewels[0].name : 'a crown jewel'}. That is what the drawing shows, not proof.`
    if (jewels.length > 1) return `${reached.length} of ${jewels.length} crown jewels can be reached.`
    const from = ways.filter((w) => w.reachable)
    const near = Math.min(...from.map((w) => w.hops))
    return `${jewels[0].name}, your crown jewel, can be reached from ${from.length} of ${n(ways.length, 'external entity', 'external entities')}, the nearest in ${n(near, 'step')}.`
  },
  jewelFrom: (name, origin, way) => (way?.reachable ? `${name} can be reached from ${origin} in ${n(way.hops, 'step')}.` : `No drawn route leads from ${origin} to ${name}. That is what the drawing shows, not proof.`),
  isJewel: (name) => `${name} is a crown jewel itself.`,
  noWay: (names) => `No drawn route from ${list(names)}`,
  acceptedUnknown: 'Whether risks were accepted on the ways to it could not be worked out',
  accepted: (j) => (j.riskAccepted === null && j.rows.length > 0 ? ROUTES.acceptedUnknown : j.riskAccepted > 0 ? `${n(j.riskAccepted, 'exposure')} on the ways to it ${j.riskAccepted === 1 ? 'was' : 'were'} accepted as a risk${j.staleRiskAccepted > 0 ? `, ${j.staleRiskAccepted} of them before the model changed` : ''}` : ''),
  /** What every route passes, for a cell of the table: the first ones and how many more. */
  passed: (names, steps) => (names.length > 0 ? upTo(names, 8) : steps === 1 ? 'Directly' : 'No single one'),
  via: (names) => (names.length === 0 ? 'Directly' : names.join(', ')),
  worst: (band) => (band ? EXPOSURES.severity[band] : 'None'),
  jewelMark: 'crown jewel',

  noJewels: 'No component is marked as a crown jewel. Mark what is most worth protecting on its General tab in the editor, or look at the routes between two components.',
  noExternal: 'No component is external, so there is no outside to start from. Choose a component to start from instead.',
  pickTwo: 'Choose two components, here or by a click on the map.',
  pickOne: 'Choose a component, here or by a click on the map, to see what can be reached from it.',
  same: 'These are the same component. Choose two different ones.',
  notWorkedOut: 'This could not be worked out: the model is too large to do it in the browser. It does not mean that there is no route.',
  noRoute: (a, b) => `No drawn route leads from ${a} to ${b}, in the direction of the data flows. That is what the drawing shows, not proof of a separation.`,
  tooLong: (r) =>
    `The shortest route has ${n(r.shortestHops, 'step')}${r.reachableOverFlows ? '' : ' and uses an accepted inferred path; no drawn data flow leads there'}. Only routes of up to ${r.maxHops} steps are listed.`,
  reachesNothing: (a) => `Nothing can be reached from ${a} over the drawn data flows. That is what the drawing shows, not proof that it is contained.`,
  gap: (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`,
  betweenHeadline: (r) => {
    const count = r.ceilingHit ? `More than ${r.displayed} routes` : n(r.total ?? r.displayed, 'route')
    const shown = r.capped ? ` The ${r.displayed} shortest are listed.` : ''
    return `${count} of up to ${r.maxHops} steps.${r.reachableOverFlows ? '' : ' All of them use an accepted inferred path; no drawn data flow leads there.'}${shown}`
  },
  fromHeadline: (b) =>
    `${b.originName} ${b.scope === 'direct' ? 'sends data straight to' : 'can reach'} ${b.reachableCount} of ${n(b.componentTotal - 1, 'other component')}${b.jewelCountInRadius > 0 ? `, ${b.jewelCountInRadius === 1 ? 'a crown jewel' : `${b.jewelCountInRadius} crown jewels`} among them` : ''}.`,
  crosses: (names) => (names.length > 0 ? `On the way it crosses ${n(names.length, 'boundary', 'boundaries')}: ${upTo(names, 4)}.` : 'No drawn data flow leaves its boundary.'),

  sections: { passes: 'What every route passes', way: 'The shortest route', route: 'This route' },
  passes: (names, drawn = true) => `Every ${drawn ? 'drawn route' : 'route'} passes ${list(names)}.${drawn ? '' : ' Each of them uses an accepted inferred path.'}`,
  passesHint: (count) => `A control on ${count === 1 ? 'it' : 'any of them'} is on every one of these routes. It does nothing about a way that is not drawn, or about stolen credentials.`,
  passesNone: 'No single component is on every route, so no one place is on all of them.',
  passesDirect: 'A data flow connects the two directly, with nothing in between.',
  bypassed: (name, by) => `${name} would be on every route, but the accepted inferred path ${by} goes around it.`,
  passesUnknown: 'What every route passes could not be worked out: the model is too large.',
  onEvery: 'on every route',
  standIn: 'stands in for another model; the routes inside it are not shown',
  inferred: 'accepted inferred path',
  /** The path itself, with what was recorded when it was accepted. */
  inferredEdge: (edge) => ['accepted inferred path', edge.tier ? `evidence ${edge.tier}` : '', edge.grantedPrivilege ? `grants ${edge.grantedPrivilege}` : ''].filter(Boolean).join(', '),
  carries: (level) => `carries ${SENSITIVITIES[level] ?? level}`,
  carriesUnclassified: 'carries data that is not classified',
  open: openWords,
  leaves: (names) => `leaves ${list(names)}`,
  enters: (names) => `enters ${list(names)}`,
  moreFlows: (count) => `and ${n(count, 'more flow')}`,
  showMore: (count) => `Show ${count} more`,
  showMoreJewels: (count) => `Show ${n(count, 'more crown jewel')}`,
  showExposures: 'Show the exposures on this route',
  allBetween: 'All routes between the two',
  startFrom: (name) => `What can be reached from ${name}`,
  chip: (a, b) => `${a} → ${b}`,
  legend: { place: 'Where it ends', into: 'The route' },
  legendStart: { place: 'Where it starts' },
  hints: {
    start: 'Click where the route starts.',
    end: (name) => `From ${name}. Now click where it ends.`,
    again: 'Click to start another route.',
    from: 'Click to start from another one.',
  },
})

/** The window of one element. */
export const ELEMENT = Object.freeze({
  kinds: { Component: 'Component', DataFlow: 'Data flow', SecurityBoundary: 'Boundary', Data: 'Data item' },
  back: (name) => `Back to ${name}`,
  edit: 'Open in editor',
  hints: { issue: 'Add an issue about this element, so that someone works on it', risk: 'Record a risk about this element in the risk register' },
  near: 'Zoom to it',
  gone: 'This element is not in the report. It may have been taken out of the model since. Recreate the report to see the model as it is now.',
  showClass: (name) => `What ${name ?? 'its class'} means`,
  hideClass: 'Hide',
  waysTo: 'The routes to it',
  waysThrough: 'The routes',
  reaches: 'What can be reached from it',
  toRule: 'What mends it',
  breaks: 'breaks a zone rule',
  sections: {
    ends: 'Between',
    flows: 'Data flows',
    carries: 'What it carries',
    holds: 'Data it holds',
    heldBy: 'Where it is',
    zone: 'Its zone',
    inside: 'What stands in it',
    around: 'Where it stands, from the inside out',
    controls: 'Controls on it',
    exposures: 'Open exposures',
  },
  direction: { inbound: 'From', outbound: 'To' },
  open: openWords,
  hasControl: 'a control is recorded on it',
  heldByNone: 'No element of the model holds or carries it.',
  zone: (z) => {
    const word = zoneWord(z.effectiveZone)
    if (z.zoneSource === 'inherited') return `${word}, taken over from ${z.inheritedFromName ?? 'a boundary around it'}`
    return z.zoneSource === 'default' ? `${word}, because no zone is set` : `${word}, set on it`
  },
  zoneUnknown: 'The report holds no zone for it. Recreate it to see the zone.',
  functions: (names) => `Business ${names.length === 1 ? 'function' : 'functions'}: ${names.join(', ')}`,
  planes: (names) => `Marked as: ${names.map((p) => p.toLowerCase()).join(', ')}`,
  channelTo: 'Approved channel to',
  channelFrom: 'Approved channel from',
  noControls: 'None is recorded in the model.',
  openControls: 'Open its controls',
  noExposure: 'None is recorded. That is what the model holds, not proof that it is secure.',
  setApart: (count) => `${n(count, 'exposure tells', 'exposures tell')} of the accepted inferred path itself and ${count === 1 ? 'is' : 'are'} not counted here.`,
  decideThere: 'Choose one to read it and decide on it in Exposures.',
})

export const TECHNIQUES = Object.freeze({
  headline: (rows) => {
    const judged = rows.filter((r) => r.state !== 'data')
    const none = judged.filter((r) => r.state === 'none').length
    const some = judged.filter((r) => r.state === 'some').length
    const lead = `${n(rows.length, 'attack technique')} could make use of the open exposures.`
    if (judged.length === 0) return lead
    if (none === judged.length) return `${lead} No control in the model is linked to ${judged.length === 1 ? 'it' : 'any of them'}.`
    const has = (count) => `${count} ${count === 1 ? 'has' : 'have'}`
    const gaps = [none > 0 ? `${has(none)} no linked control` : '', some > 0 ? `${has(some)} one only on some elements` : ''].filter(Boolean)
    return gaps.length > 0 ? `${lead} ${gaps.join(', ')}.` : lead
  },
  note: 'The exposures name them, from MITRE ATT&CK. A control linked to one is meant to help against it; that does not prove that it works.',
  helpNote: 'What ATT&CK suggests, by how many of these techniques it is meant to help against. General advice: not controls in place, and not an order of risk.',
  unlinked: (c) => `${c.name}, on ${upTo(c.elements.map((e) => e.name), 2)}, is linked to none of these techniques, so it does not count here.`,
  openControls: 'Open in editor',

  search: 'Search techniques, elements, controls',
  tactic: 'Tactic',
  tacticTitle: 'What the attacker is after',
  any: 'All',
  gaps: 'With a gap',
  gapsTitle: 'Only techniques with nothing recorded on at least one element',
  groupLabel: 'Group by',
  groups: { state: 'By technique', tactic: 'By tactic', help: 'By what helps' },
  count: (shown, all) => (shown === all ? n(all, 'technique') : `${shown} of ${n(all, 'technique')}`),
  clear: 'Clear filters',
  columns: { id: 'Id', technique: 'Technique', help: 'What helps', helps: 'Helps against', worst: 'Worst exposure', on: 'On', against: 'Against it' },
  states: {
    none: 'Nothing is recorded against it',
    some: 'Recorded on some elements only',
    loose: 'Only a loose link',
    notices: 'Can be noticed, not prevented',
    prevents: 'Meant to be prevented on each element',
    data: 'On data items only: not judged',
  },
  against: (r) => ({ none: 'Nothing', some: `On ${r.held} of ${r.judged}`, loose: 'Loose link', notices: 'Notices it', prevents: 'Prevents it', data: 'Not judged' })[r.state],
  elements: (count) => n(count, 'element'),
  techniques: (count) => n(count, 'technique'),
  noTactic: 'Without a tactic',
  withoutHelp: { 'no-help': 'ATT&CK lists no mitigation', 'help-unread': 'Not known: ATT&CK could not be read' },
  notHere: 'Not here:',
  unmapped: (count) => `${n(count, 'open exposure')} that ${count === 1 ? 'names' : 'name'} no technique`,
  aside: (count) => `${count} set aside`,
  inferred: (count) => `${count} of accepted inferred paths`,
  newer: (count) => `${count} added since the report was made`,

  pick: 'Select a technique to see where it can be used and what helps.',
  sections: { what: 'What it is', against: 'What is recorded against it', help: 'What ATT&CK suggests', where: 'Where it could be used' },
  noDescription: 'No description is recorded.',
  mitre: 'MITRE details',
  onAttack: 'On attack.mitre.org',
  nothing: 'No control in the model is linked to it where it could be used.',
  dataOnly: 'It is on data items only. What protects data usually stands on the elements that hold it, so this is not judged.',
  control: (c) => {
    const does = [c.prevents ? 'prevent' : '', c.notices ? 'notice' : ''].filter(Boolean).join(' and ')
    return { DIRECT: `Meant to ${does} it`, INDIRECT_MITIGATION: `Meant to ${does} it, through a mitigation of ATT&CK`, INDIRECT_D3FEND: `May help to ${does} it: a loose link, inferred through MITRE D3FEND` }[c.link]
  },
  controlOn: (c) => `on ${upTo(c.elements, 3)}`,
  helpNoteShort: 'General advice. These are not controls in place.',
  helpsToo: (count) => `and against ${count} more here`,
  helpUnknown: 'What ATT&CK suggests could not be read.',
  helpNone: 'ATT&CK lists no mitigation for it. It uses what systems do normally, so noticing it is what is left.',
  elementState: { none: 'nothing recorded', loose: 'a loose link', notices: 'can be noticed', prevents: 'meant to be prevented' },
  elementLine: (e) => [KIND_WORDS[e.type] ?? 'element', `worst ${{ critical: 'critical', high: 'high', medium: 'medium', low: 'low', unknown: 'without a score' }[e.exposures[0].band]}`].join(', '),
  showExposures: (count) => `Show ${count === 1 ? 'the exposure' : `the ${count} exposures`}`,

  loading: 'Reading the techniques…',
  absent: 'This tab needs the module dethernety-coverage-tools, which is not installed on this platform. The rest of the report does not.',
  incompatible: 'The installed module dethernety-coverage-tools is too old for this report: it needs version 2 or later. The rest of the report does not need it.',
  failed: 'The techniques could not be read.',
  retry: 'Try again',
  none: 'No open exposure names an attack technique. That is what is recorded, not proof that nothing can be attacked.',
  noMatch: 'No technique matches these filters.',
})

/** What only the printed report says. */
export const PRINT = Object.freeze({
  cover: 'This report reads the model as it was drawn when the report was made. Nothing was scanned. It gives no total score and no percentage.',
  contents: 'In this report:',
  model: 'The model',
  layout: (when) => `As drawn on ${when}`,
  noDiagram: 'Recreate the report to include the diagram of the model.',
  allAside: 'Every exposure was set aside. The decisions are listed below.',
  exposuresNote: 'Each exposure is told once, with all the elements it is on. Under each severity, those on the most elements come first.',
  asideNote: 'These do not count as open. Each was set aside by a decision.',
  routes: 'Routes to the crown jewels',
  fromTo: 'From and to',
  channels: 'Approved channels worth a look',
  channelState: 'What is wrong with it',
  techniquesUnread: 'The techniques could not be read when this report was exported. Export it again to include them.',
  element: 'Element',
})

export const START = Object.freeze({
  standing: 'Where you stand',
  exposures: (s) => `${n(s.open, 'open exposure')} on ${n(s.onElements, 'element')}: ${s.critical} critical, ${s.high} high.`,
  reviewed: (s) => {
    const again = s.again > 0 ? `${n(s.again, 'decision was', 'decisions were')} made before the model changed, so look at ${s.again === 1 ? 'it' : 'them'} again.` : ''
    if (s.open === 0) return again
    const aside = s.setAside > 0 ? `${s.setAside} more ${s.setAside === 1 ? 'was' : 'were'} set aside.` : ''
    const reviewed = s.notReviewed === s.open ? 'None of them has been reviewed yet.' : s.notReviewed === 0 ? 'All of them were reviewed.' : `${s.notReviewed} of them not reviewed yet.`
    return [reviewed, aside, again].filter(Boolean).join(' ')
  },
  jewelOutside: (name) => `${name}, your crown jewel, is itself an external entity, so it stands outside`,
  jewelOne: (j) => `${j.jewelName}, your crown jewel, can be reached from outside in ${n(j.minHops, 'step')}`,
  jewelMany: (r) => `${r.reachableCount} of ${r.jewelCount} crown jewels can be reached from outside.`,
  jewelNone: (r) => `No drawn route leads from outside to ${r.jewelCount === 1 ? 'your crown jewel' : 'a crown jewel'}. That is what the drawing shows, not proof.`,
  jewelInferred: 'The shortest way uses an accepted inferred path, not only drawn data flows.',
  jewelInferredOnly: (count, all) => `${all === 1 ? 'That is' : `For ${count} of them that is`} only over an accepted inferred path; no drawn route leads there.`,
  jewelUnknown: 'Whether a crown jewel can be reached from outside could not be worked out: the model is too large.',
  noJewel: 'No component is marked as a crown jewel, so the report cannot say what is most worth protecting.',
  noExternal: 'No component is marked as external, so the report cannot say where outside comes in.',
  /** For a sentence: of a long way only its two ends. */
  shortPath: (names, max = 8) => (names.length <= max ? names : [...names.slice(0, max - 5), `${names.length - max + 3} more`, ...names.slice(-2)]).join(' → '),
  breaks: (s) => `${n(s.breaks, 'data flow breaks', 'data flows break')} your own zone rules.`,
  toCheck: (s) => `${s.toCheck} more to check.`,
  noBreaks: 'No data flow breaks your zone rules, as the zones are set.',
  unjudged: (count) => `${n(count, 'data flow was', 'data flows were')} not judged, because an end of ${count === 1 ? 'it' : 'each'} stands in no boundary.`,
  zonesUnknown: 'Which data flows break your zone rules is not known: this report holds no zones.',
  controls: (s) => `${s.withControl} of ${n(s.elements, 'element')} ${s.withControl === 1 ? 'has' : 'have'} a control recorded.`,
  controlsWhy: 'Either controls are missing, or they are not in the model yet.',
  claims: (count) => `On ${n(count, 'element')} an exposure was set aside because of a compensating control, but no control is recorded there.`,

  heading: 'Places to look at first',
  order: 'In the order of the drawing: from outside inwards, then broken zone rules, then more different exposures. Not by how likely or harmful an attack is.',
  place: 'A place is a component with the flows into it, and those it sends outside.',
  groups: {
    outside: 'Outside comes straight in here',
    route: 'Between the outside and a crown jewel',
    elsewhere: 'Everywhere else',
  },
  showRest: (count) => `Show ${n(count, 'more place', 'more places')}`,
  hideRest: 'Show fewer',

  entered: (entries) => {
    const sources = [...new Set(entries.map((e) => e.sourceName))]
    return `${upTo(sources, 2)} ${sources.length === 1 ? 'connects' : 'connect'} straight to it`
  },
  passed: (passages, entries) => {
    const [first] = passages
    const origins = [...new Set(passages.filter((p) => p.jewelName === first.jewelName).map((p) => p.originName))]
    const sources = new Set(entries.map((e) => e.sourceName))
    const same = origins.length === sources.size && origins.every((o) => sources.has(o))
    const from = same ? 'there' : upTo(origins, 2)
    return first.drawn ? `Every drawn route from ${from} to ${first.jewelName} passes here` : `Every route from ${from} to ${first.jewelName} passes here, counting accepted inferred paths`
  },
  leads: (names) => `Leads to ${upTo(names, 2)}`,
  isJewel: 'Your crown jewel',
  on: (place) => {
    const own = bands(place.own)
    const flows = bands(place.onFlows)
    if (!own && !flows) return place.openCount ? `${n(place.openCount, 'open exposure')}, none critical or high` : 'No open exposure'
    return [own ? `${own} on it` : '', flows ? `${flows} on its ${place.flows.length === 1 ? 'flow' : `${place.flows.length} flows`}` : ''].filter(Boolean).join(' · ')
  },
  breakLine: (flow, reason) => `${flow.name}: ${lowerFirst(ZONES.reason(reason, flow.verdict))}`,
  moreBreaks: (count) => `and ${n(count, 'more flow breaks', 'more flows break')} a rule`,
  toRule: 'What the rules say, and what mends it',
  next: 'Next',
  nextDecide: (count) => `Decide whether ${count === 1 ? 'the critical or high exposure applies' : `the ${count} critical and high exposures apply`} here`,
  nextControl: 'Record the controls that are in place',
  nextNone: 'Nothing critical or high is waiting for a decision here',
  show: (count) => `Show ${n(count, 'exposure')}`,
  edit: 'Open in editor',
  apart: (a) => {
    const parts = [
      a.boundaries ? `${a.boundaries} on boundaries` : '',
      a.data ? `${a.data} on data items` : '',
      a.external ? `${a.external} on external entities and the flows between them` : '',
      a.leftOut ? `${a.leftOut} on elements the report could not place` : '',
    ].filter(Boolean)
    return parts.length ? `Not in this list: ${list(parts)}. They are all in Exposures.` : ''
  },
  limitsHeading: 'What this report cannot see',
  limits: [
    'It reads the model, not the running system. What is not drawn is not here.',
    'It gives no total score and no percentage. The score of an exposure sorts the list; it does not rate a risk.',
    'A route is a chain of drawn data flows, not an attack. Its number of steps says how near, not how easy.',
  ],
  map: (name) => `${name} in the model`,
  mapWhole: 'Whole model',
  mapPlace: 'This place',
  mapFlow: 'This flow',
  enlarge: 'Enlarge the map',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  close: 'Close',
  mapHow: 'Scroll to zoom, drag to move. More names appear as you zoom in.',
  legend: { place: 'The selected place', into: 'Its flows', breaks: 'Breaks a zone rule' },
})
