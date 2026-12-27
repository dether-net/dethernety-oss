/** A class guide's entry for one field, as classes, modules' fields and the platform's facts carry it. */
export interface GuideEntry {
  option_name: string
  option_description?: string
  security_impact?: string
  how_to_obtain?: GuideStep[]
}
export interface GuideStep { type?: string, instruction?: string, command?: string, file_path?: string, navigation?: string, expected_output?: string }

/** One layer of a guide: the field's own text has no heading; a class's says whose it is. */
export interface GuideLayer {
  key: string
  heading: string | null
  intro?: string
  impact?: string
  /** The how-to steps, grouped by their kind, in the order the kinds first come. */
  steps: { type: string, items: GuideStep[] }[]
}

const stepTypeWords = (type: string): string => {
  const words = type.replaceAll('_', ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Steps'
}

/** An entry as a layer, its steps grouped by kind. */
export const guideLayer = (key: string, heading: string | null, entry: GuideEntry): GuideLayer => {
  const steps: GuideLayer['steps'] = []
  for (const step of entry.how_to_obtain ?? []) {
    const type = stepTypeWords(step.type ?? '')
    const group = steps.find(g => g.type === type)
    if (group) group.items.push(step)
    else steps.push({ type, items: [step] })
  }
  return { key, heading, intro: entry.option_description, impact: entry.security_impact, steps }
}

/** A class guide's entry for a field, when the guide is a list and has one with text; none otherwise. */
export const classGuideEntry = (guide: unknown, key: string): GuideEntry | undefined => {
  if (!Array.isArray(guide)) return undefined
  const entry = guide.find((e): e is GuideEntry => !!e && typeof e === 'object' && (e as GuideEntry).option_name === key)
  if (!entry) return undefined
  return entry.option_description || entry.security_impact || (entry.how_to_obtain?.length ?? 0) > 0 ? entry : undefined
}

/**
 * The name a class's guide gives a link field: for a module's (`dtx_<prefix>_<name>`) the path a rule reads it by,
 * `holding.<prefix>.<name>`, since the platform drops a class's entries under a module's keys; else its key.
 */
export const classGuideNameOf = (key: string): string => key.replace(/^dtx_([a-z0-9]+)_(.+)$/, 'holding.$1.$2')

/**
 * A field's guide in layers: the field's own text, then each class's entry for it, under "For <class name>"; a class
 * with no entry for it adds nothing. `className`: the entry's name in a class's guide, when it is not the key.
 */
export const factGuideLayers = (
  key: string,
  own: GuideEntry | undefined,
  classes: ({ name: string, guide?: unknown } | null | undefined)[],
  className: string = key,
): GuideLayer[] => {
  const layers: GuideLayer[] = own ? [guideLayer(`${key}:own`, null, own)] : []
  classes.forEach((klass, i) => {
    const entry = klass ? classGuideEntry(klass.guide, className) : undefined
    if (klass && entry) layers.push(guideLayer(`${key}:class-${i}`, `For ${klass.name}`, entry))
  })
  return layers
}

/** One end of a data flow, with the guide of the element's own class as far as it is read. */
export interface FlowEnd {
  end: 'target' | 'source'
  elementId: string
  name: string
  className?: string
  guide?: unknown
  /** The class could not be read. */
  failed: boolean
}

/**
 * What a component class says about a question on its flows: its entry `flow.in.<question>` for a flow that ends at the
 * element, `flow.out.<question>` for one that starts there.
 */
export const flowEndGuideEntry = (guide: unknown, end: FlowEnd['end'], question: string): GuideEntry | undefined =>
  classGuideEntry(guide, `flow.${end === 'target' ? 'in' : 'out'}.${question}`)
