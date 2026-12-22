// Records every message the current schema revision accepts, as the baseline later revisions of the
// same protocol must keep accepting. Run when a revision is released:
//   node schema/scripts/snapshot.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const v1 = join(dirname(fileURLToPath(import.meta.url)), '..', 'v1');
const { revision } = JSON.parse(readFileSync(join(v1, 'version.json'), 'utf8'));
const accepted = readdirSync(join(v1, 'corpus'))
  .flatMap((file) => JSON.parse(readFileSync(join(v1, 'corpus', file), 'utf8')))
  .filter((entry) => entry.expect === 'valid' && entry.raw === undefined)
  .map(({ name, ref, value }) => ({ name, ref, value }));
const out = join(v1, 'released', `${revision}.json`);
writeFileSync(out, JSON.stringify(accepted, null, 1) + '\n');
console.log(`${out}: ${accepted.length} messages`);
