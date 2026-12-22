// Builds the ES module and the classic script (global `Mioti`), copies the multiplayer module next
// to them, checks their size, and writes dist/SHA256SUMS. Engine SDKs (mioti-godot, mioti-unity)
// embed dist/mioti-sdk.iife.js from a release and pin it by the checksum written here.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';

const LIMIT = 15 * 1024;
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const source = readFileSync('src/index.ts', 'utf8');
const declared = /export const SDK_VERSION = '([^']+)'/.exec(source)?.[1];
if (declared !== pkg.version) {
  console.error(`SDK_VERSION in src/index.ts (${declared}) doesn't match package.json (${pkg.version})`);
  process.exit(1);
}

const common = { entryPoints: ['src/index.ts'], bundle: true, minify: true, target: 'es2020', legalComments: 'none' };
await build({ ...common, format: 'esm', outfile: 'dist/mioti-sdk.js' });
await build({ ...common, format: 'iife', globalName: 'Mioti', outfile: 'dist/mioti-sdk.iife.js' });
copyFileSync('multiplayer.js', 'dist/multiplayer.js');

const files = ['mioti-sdk.js', 'mioti-sdk.iife.js', 'multiplayer.js'];
for (const file of files.slice(0, 2)) {
  const bytes = readFileSync(`dist/${file}`);
  console.log(`dist/${file}: ${bytes.length} bytes minified, ${gzipSync(bytes).length} gzipped`);
  if (bytes.length > LIMIT) {
    console.error(`dist/${file} is over the ${LIMIT}-byte limit`);
    process.exit(1);
  }
}

const sums = files.map((file) => `${createHash('sha256').update(readFileSync(`dist/${file}`)).digest('hex')}  ${file}\n`);
writeFileSync('dist/SHA256SUMS', sums.join(''));
process.stdout.write(sums.join(''));
