// dt-core's own source, for integration specs that run dt-core's operations against a real engine.
//
// dt-core is ESM-only and this Jest config cannot import it, so a spec reads what it needs from dt-core's source
// rather than copying it: an operation document, or a fixture dt-core's own suite asserts against.
import * as fs from 'fs';
import * as path from 'path';

/** dt-core's `src` folder. */
export const DT_CORE_SRC = path.join(__dirname, '../../../../packages/dt-core/src');

/** The text of `export const <name> = gql`…`` in a dt-core source file. */
export function dtCoreOperation(file: string, name: string): string {
  const source = fs.readFileSync(path.join(DT_CORE_SRC, file), 'utf8');
  const match = new RegExp(`export const ${name} = gql\`([\\s\\S]*?)\``).exec(source);
  if (!match) throw new Error(`${name} not found in dt-core ${file}`);
  if (match[1].includes('${')) throw new Error(`${name} in dt-core ${file} interpolates; read it some other way`);
  return match[1];
}
