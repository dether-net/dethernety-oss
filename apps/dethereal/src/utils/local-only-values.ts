/**
 * What the local files hold that the platform does not, kept in the attributes a pull or a push writes back.
 */

import type { ConsolidatedAttributesFile, SplitModel } from '@dethernety/dt-core'
import { keepEmptyLists } from './empty-lists.js'
import { describeKeptClasslessValues, keepClasslessValues } from './classless-values.js'

/**
 * The attributes to write, with the empty lists an older platform editor dropped and the values of elements without a
 * class put back, in that order, and one warning for each element whose class-less values were kept. Neither input is
 * changed.
 */
export function keepLocalOnlyValues(
  platform: Pick<SplitModel, 'structure' | 'dataFlows' | 'dataItems' | 'attributes'>,
  local: ConsolidatedAttributesFile,
): { attributes: ConsolidatedAttributesFile; warnings: string[] } {
  const withEmptyLists = { ...platform, attributes: keepEmptyLists(platform, local).attributes }
  const classless = keepClasslessValues(withEmptyLists, local)
  return { attributes: classless.attributes, warnings: describeKeptClasslessValues(classless.kept) }
}
