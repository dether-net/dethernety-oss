/**
 * Text that is later shown, printed or logged: the characters it may not hold, and its length as people count it. The
 * character sets and the count are dt-module's, so the server, modules and the UI use one rule. Text a person types
 * (report details, branding) uses `FORBIDDEN_DISPLAY_CHARS`; text a module supplies, and the values of contributed link
 * fields, use the stricter `FORBIDDEN_CONTRIBUTED_TEXT_CHARS`.
 */
import { codePoints, FORBIDDEN_CONTRIBUTED_TEXT_CHARS, FORBIDDEN_DISPLAY_CHARS } from '@dethernety/dt-module';

export { codePoints, FORBIDDEN_CONTRIBUTED_TEXT_CHARS, FORBIDDEN_DISPLAY_CHARS };

// Keys are masked with the stricter set: a key is input of any origin, and the stricter set holds every character
// the other one does.
const FORBIDDEN_KEY_CHARS_ALL = new RegExp(FORBIDDEN_CONTRIBUTED_TEXT_CHARS.source, 'gu');

/**
 * A key as it may appear in a log line, an error or an API answer: every control, text-direction or invisible
 * character replaced with `?`, and cut to 64 code points.
 */
export function maskedKey(key: string): string {
  return [...key.replace(FORBIDDEN_KEY_CHARS_ALL, '?')].slice(0, 64).join('');
}

/**
 * Keys as they may appear in a log line or an error: quoted and masked (see `maskedKey`), at most `max` of them, so a
 * key cannot forge a log line or drive the operator's terminal.
 */
export function printableKeys(keys: string[], max = 10): string {
  const shown = keys.slice(0, max).map((key) => JSON.stringify(maskedKey(key)));
  return keys.length > max ? `${shown.join(', ')} and ${keys.length - max} more` : shown.join(', ');
}
