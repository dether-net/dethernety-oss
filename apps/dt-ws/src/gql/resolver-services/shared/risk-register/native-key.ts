import { RISK_CAPS } from '@dethernety/dt-module';

export type NativeKey =
  | { kind: 'element'; elementId: string }
  | { kind: 'exposure'; elementId: string; exposureId: string };

// An id inside a native key: non-empty, capped, no ':' (the separator), no '>' and no control character.
// eslint-disable-next-line no-control-regex
const BAD_ID_CHARS = /[:>\u0000-\u001F\u007F]/;
const goodId = (id: string): boolean => id.length > 0 && id.length <= RISK_CAPS.anchorId && !BAD_ID_CHARS.test(id);

/**
 * The parts of a key the platform judges: `element:<elementId>` or `exposure:<elementId>:<exposureId>`, where the
 * element is the one the exposure hangs off (the model's id for an exposure on the model). null otherwise.
 */
export function parseNativeKey(key: string): NativeKey | null {
  if (key.startsWith('element:')) {
    const elementId = key.slice('element:'.length);
    return goodId(elementId) ? { kind: 'element', elementId } : null;
  }
  if (key.startsWith('exposure:')) {
    const parts = key.slice('exposure:'.length).split(':');
    if (parts.length !== 2 || !parts.every(goodId)) return null;
    return { kind: 'exposure', elementId: parts[0], exposureId: parts[1] };
  }
  return null;
}
