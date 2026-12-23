/** Issue classes as the platform's client answers them, and the ones the platform ships. */
import type { IssueClassRecord } from '@dethernety/dt-core'

const cls = (id: string, name: string, over: Partial<IssueClassRecord>): IssueClassRecord => ({
  id,
  name,
  description: null,
  category: 'Security',
  module: { id: 'mod-1', name: 'example' },
  template: null,
  ...over,
})
export const template = (schema: object, uischema?: object): string => JSON.stringify({ schema, uischema })
export const control = (key: string) => ({ type: 'Control', scope: `#/properties/${key}` })

export const GENERAL = cls('cl-general', 'General', {
  category: 'General',
  description: 'Work that fits no other class.',
  template: template({ type: 'object', properties: {} }, { type: 'VerticalLayout', elements: [] }),
})

export const FLAW = cls('cl-flaw', 'Design Flaw', {
  template: template(
    {
      type: 'object',
      required: ['flawType'],
      properties: {
        flawType: {
          type: 'string',
          title: 'Flaw type',
          description: 'What is wrong with the design.',
          oneOf: [{ const: 'trust', title: 'Misplaced trust' }, { const: 'missing', title: 'Missing layer' }],
        },
        effort: { type: 'integer', title: 'Effort', minimum: 1 },
        plan: { type: 'string', title: 'Plan', maxLength: 20 },
      },
    },
    {
      type: 'Categorization',
      elements: [
        { type: 'Category', label: 'Assessment', elements: [control('flawType'), { type: 'HorizontalLayout', elements: [control('effort')] }] },
        { type: 'Category', label: 'Resolution', elements: [control('plan')] },
      ],
    },
  ),
})

export const CONFIG = cls('cl-config', 'Configuration Error', {
  template: template(
    {
      type: 'object',
      required: ['environment'],
      properties: { environment: { type: 'string', title: 'Environment' }, plan: { type: 'string', title: 'Plan' } },
    },
    { type: 'VerticalLayout', elements: [control('environment'), control('plan')] },
  ),
})

/** A class with a field that is asked for only on a condition, and one an issue cannot store. */
export const CONDITIONAL = cls('cl-cond', 'Conditional', {
  template: template(
    {
      type: 'object',
      properties: {
        exposed: { type: 'boolean', title: 'Exposed' },
        hosts: { type: 'array', title: 'Hosts', items: { type: 'object', properties: { name: { type: 'string' } } } },
      },
      if: { properties: { exposed: { const: true } }, required: ['exposed'] },
      then: { properties: { address: { type: 'string', title: 'Public address' } }, required: ['address'] },
      else: { properties: { reason: { type: 'string', title: 'Reason' } } },
    },
    { type: 'VerticalLayout', elements: [control('exposed'), control('address'), control('reason'), control('hosts')] },
  ),
})

const SHIPPED = import.meta.glob<Record<string, string>>(
  '../../../../../../modules/dethernety-general/data/dethernety-general/issue/*/{class,schema}.json',
  { eager: true, import: 'default' },
)
/** A class the platform ships, its template as the platform serves it. */
export const shippedClass = (directory: string): IssueClassRecord => {
  const read = (file: string) => SHIPPED[Object.keys(SHIPPED).find((path) => path.endsWith(`/${directory}/${file}`))!]!
  const { id, name, description, category } = read('class.json')
  return cls(id!, name!, { description, category, template: JSON.stringify(read('schema.json')) })
}
