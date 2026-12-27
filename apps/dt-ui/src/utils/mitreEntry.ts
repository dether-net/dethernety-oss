import type {
  MitreAtlasMitigation, MitreAtlasTechnique, MitreAttackMitigation, MitreAttackTechnique, MitreDefendTechnique,
} from '@dethernety/dt-core'

/** The kinds of MITRE entry: an ATT&CK technique or mitigation, a D3FEND technique, an ATLAS technique or mitigation. */
export type MitreEntryKind = 'technique' | 'mitigation' | 'defend' | 'atlas-technique' | 'atlas-mitigation'

/** An entry by name. `id` is its MITRE id: T1190, M1041, D3-MENCR, AML.T0051, AML.M0015. */
export interface MitreRef {
  kind: MitreEntryKind
  id: string
  name: string
}

/** What the dialog shows of an entry. */
export interface MitreEntry {
  name: string
  description?: string | null
  /** What it is, and its tactics. */
  facts: string[]
  /** The entries it is related to, by how; only the groups that have any. */
  related: { title: string, entries: MitreRef[] }[]
  /** D3FEND only: its place in the ontology, which its page is named after. */
  uri?: string | null
}

const group = (title: string, entries: MitreRef[]) =>
  (entries.length > 0 ? [{ title, entries: entries.toSorted((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })) }] : [])

const attackRefs = (kind: 'technique' | 'mitigation', list?: { attack_id: string, name: string }[]): MitreRef[] =>
  (list ?? []).map(({ attack_id, name }) => ({ kind, id: attack_id, name }))
// Without the root of D3FEND's techniques: it has no id, and says nothing of the entry.
const defendRefs = (list?: MitreDefendTechnique[]): MitreRef[] =>
  (list ?? []).filter(t => t.d3fendId).map(({ d3fendId, name }) => ({ kind: 'defend', id: d3fendId, name }))

const atlasRefs = (kind: 'atlas-technique' | 'atlas-mitigation', list?: { atlas_id: string, name: string }[]): MitreRef[] =>
  (list ?? []).map(({ atlas_id, name }) => ({ kind, id: atlas_id, name }))

/** The techniques a mitigation works against, with their number: they can be over a hundred. */
const mitigated = (techniques: MitreRef[]) =>
  group(techniques.length === 1 ? 'Works against 1 technique' : `Works against ${techniques.length} techniques`, techniques)

const tacticFacts = (tactics?: { name?: string }[]): string[] => {
  const names = (tactics ?? []).flatMap(({ name }) => (name ? [name] : []))
  return names.length > 0 ? [`${names.length > 1 ? 'Tactics' : 'Tactic'}: ${names.join(', ')}`] : []
}

export const mitreEntryOf = {
  technique: (t: MitreAttackTechnique): MitreEntry => ({
    name: t.name,
    description: t.description,
    facts: [t.parentTechnique?.length ? 'MITRE ATT&CK sub-technique' : 'MITRE ATT&CK technique', ...tacticFacts(t.tactics)],
    related: [
      ...group('Part of', attackRefs('technique', t.parentTechnique)),
      ...group('Sub-techniques', attackRefs('technique', t.subTechniques)),
      ...group('Mitigations', attackRefs('mitigation', t.mitigations)),
    ],
  }),
  mitigation: (m: MitreAttackMitigation): MitreEntry => ({
    name: m.name,
    description: m.description,
    facts: ['MITRE ATT&CK mitigation'],
    related: mitigated(attackRefs('technique', m.attackTechniqueMitigated)),
  }),
  defend: (t: MitreDefendTechnique): MitreEntry => ({
    name: t.name,
    description: t.description,
    facts: ['MITRE D3FEND technique', ...tacticFacts(t.tactics)],
    related: [
      ...group('Part of', defendRefs(t.parentTechnique)),
      ...group('Sub-techniques', defendRefs(t.subTechniques)),
    ],
    uri: t.uri,
  }),
  atlasTechnique: (t: MitreAtlasTechnique): MitreEntry => ({
    name: t.name,
    description: t.description,
    facts: [t.parentTechnique?.length ? 'MITRE ATLAS sub-technique' : 'MITRE ATLAS technique', ...tacticFacts(t.tactics)],
    related: [
      ...group('Part of', atlasRefs('atlas-technique', t.parentTechnique)),
      ...group('Sub-techniques', atlasRefs('atlas-technique', t.subTechniques)),
      ...group('Mitigations', atlasRefs('atlas-mitigation', t.mitigations)),
      ...group('Related ATT&CK techniques', attackRefs('technique', t.attackTechniques)),
    ],
  }),
  atlasMitigation: (m: MitreAtlasMitigation): MitreEntry => ({
    name: m.name,
    description: m.description,
    facts: ['MITRE ATLAS mitigation'],
    related: mitigated(atlasRefs('atlas-technique', m.techniquesMitigated)),
  }),
}
