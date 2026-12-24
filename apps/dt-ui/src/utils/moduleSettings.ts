import type { JsonSchema, UISchemaElement } from '@jsonforms/core'
import type { Module } from '@dethernety/dt-core'

export interface ModuleSettingsTemplate {
  schema: JsonSchema
  uischema: UISchemaElement
}

/** The form a module declares for its settings, or null for a module that has none (most send an empty template). */
export const settingsTemplateOf = (module: Pick<Module, 'name' | 'template'>): ModuleSettingsTemplate | null => {
  if (!module.template) return null
  try {
    const parsed = JSON.parse(module.template) as Partial<ModuleSettingsTemplate> | null
    return parsed?.schema && parsed.uischema ? { schema: parsed.schema, uischema: parsed.uischema } : null
  } catch (error) {
    console.error(`The settings template of ${module.name} is not valid JSON`, error)
    return null
  }
}

/** A module's saved settings; empty when nothing is saved or what is saved cannot be read. */
export const savedSettingsOf = (module: Pick<Module, 'name' | 'attributes'>): Record<string, unknown> => {
  try {
    return (JSON.parse(module.attributes || '{}') as Record<string, unknown> | null) ?? {}
  } catch (error) {
    console.error(`The saved settings of ${module.name} are not valid JSON`, error)
    return {}
  }
}
