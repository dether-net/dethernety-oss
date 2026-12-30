// listParts.js: a page takes seconds to draw thousands of rows, so a very long list comes in parts.

import { reactive } from 'vue'

/**
 * @returns {{ first: Function, more: Function, reset: Function }}
 *   first(key, list, size, isSelected): the part of a list to draw, `size` long at first and always with the selected one;
 *   more(key, drawn, size): the next part of it, after the `drawn` ones;
 *   reset(): every list from its start again
 */
export function useListParts() {
  const lengths = reactive(new Map())
  return {
    first(key, list, size, isSelected) {
      const length = lengths.get(key) ?? size
      return list.length <= length ? list : list.slice(0, Math.max(length, list.findIndex(isSelected) + 1))
    },
    more: (key, drawn, size) => lengths.set(key, drawn + size),
    reset: () => lengths.clear(),
  }
}
