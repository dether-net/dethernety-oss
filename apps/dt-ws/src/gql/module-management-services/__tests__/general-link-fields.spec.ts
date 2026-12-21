import { readFileSync } from 'fs';
import { join } from 'path';
import { validateContributions } from '../attribute-contributions';

/**
 * The link fields the general module ships (`data/dethernety-general/link-fields.json`) go through the registry's own
 * validation, as the module's file hook serves them: `{ prefix, contributions: [], linkContributions }`. A change to
 * the file that the registry would refuse fails here, before the module loads with no fields at all.
 */

const FILE = join(__dirname, '../../../../../../modules/dethernety-general/data/dethernety-general/link-fields.json');

function served(): unknown {
  const { prefix, linkContributions } = JSON.parse(readFileSync(FILE, 'utf8'));
  return { prefix, contributions: [], linkContributions };
}

describe("the general module's link fields", () => {
  it('are accepted by the registry whole', () => {
    const result = validateContributions(new Map([['dethernety-general', served()]]));
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(1);
  });

  it('judge exactly the four per-copy questions, under the general prefix', () => {
    const [answer] = validateContributions(new Map([['dethernety-general', served()]])).accepted;
    expect(answer.prefix).toBe('general');
    expect(answer.linkContributions?.[0]?.judged).toEqual([
      'dtx_general_encryption_at_rest',
      'dtx_general_key_protection',
      'dtx_general_key_location',
      'dtx_general_backup_encryption',
    ]);
  });
});
