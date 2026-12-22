// Loads the protocol schema and its corpus for contract tests. Plain ESM with no dependencies of its
// own: each package passes in its own ajv, so it works wherever it is imported from.
//
//   import Ajv2020 from 'ajv/dist/2020.js';
//   import addFormats from 'ajv-formats';
//   const protocol = createProtocol({ Ajv2020, addFormats });
//   protocol.validate('urn:mioti:protocol:v1:bridge#/$defs/request', message);

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Paths, not URL objects: test environments such as jsdom replace the global URL class.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'v1');
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

export const VERSION = read('version.json');
export const SCHEMAS = readdirSync(root).filter((f) => f.endsWith('.schema.json')).map((f) => read(f));

/** True for an ArrayBuffer from any realm (jsdom, Node, a worker). */
export const isArrayBuffer = (value) => Object.prototype.toString.call(value) === '[object ArrayBuffer]';

const utf8Length = (text) => new TextEncoder().encode(text).length;

/**
 * Turns corpus placeholders into values: `{ "$binary": n }` is an ArrayBuffer of n zero bytes, and
 * `{ "$repeat": "ab", "count": n }` is "ab" repeated n times.
 */
export function materialize(value) {
  if (Array.isArray(value)) return value.map(materialize);
  if (value === null || typeof value !== 'object') return value;
  if (Object.keys(value).length === 1 && Number.isInteger(value.$binary)) return new ArrayBuffer(value.$binary);
  if (typeof value.$repeat === 'string' && Number.isInteger(value.count)) return value.$repeat.repeat(value.count);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, materialize(v)]));
}

export function createProtocol({ Ajv2020, addFormats }) {
  // `unicode: false` makes maxLength count UTF-16 code units, as the protocol does. ajv marks the
  // option deprecated but still honours it; the schema tests fail if that ever changes.
  const logger = { log: console.log, warn: (...a) => String(a[0]).includes('option unicode') || console.warn(...a), error: console.error };
  const ajv = new Ajv2020({ strict: true, strictTypes: false, strictRequired: false, unicode: false, allErrors: true, logger });
  addFormats(ajv);
  ajv.addKeyword({ keyword: 'maxBytes', schemaType: 'number' });
  ajv.addKeyword({
    keyword: 'x-mioti-binary',
    schemaType: 'boolean',
    validate: (_flag, data, parent) => isArrayBuffer(data) && data.byteLength <= (parent.maxBytes ?? Infinity),
  });
  ajv.addKeyword({
    keyword: 'x-mioti-maxUtf8Bytes',
    schemaType: 'number',
    validate: (max, data) => typeof data !== 'string' || utf8Length(data) <= max,
  });
  ajv.addKeyword({
    keyword: 'x-mioti-maxMessageBytes',
    schemaType: 'number',
    validate: (max, data) => utf8Length(JSON.stringify(data)) <= max,
  });
  // mioti.json's rules across fields, which JSON Schema can't state. The file size is checked on the
  // file's bytes, before parsing, so here it is only an annotation.
  ajv.addKeyword({ keyword: 'x-mioti-maxFileBytes', schemaType: 'number' });
  ajv.addKeyword({
    keyword: 'x-mioti-boardStatsDeclared',
    schemaType: 'boolean',
    validate: (_flag, data) => {
      const stats = data?.stats;
      const boards = data?.boards;
      if (stats === null || typeof stats !== 'object' || !Array.isArray(boards)) return true;
      return boards.every((b) => b === null || typeof b !== 'object' || typeof b.stat !== 'string' || Object.hasOwn(stats, b.stat));
    },
  });
  ajv.addKeyword({
    keyword: 'x-mioti-uniqueKeys',
    schemaType: 'array',
    validate: (keys, data) => {
      if (!Array.isArray(data)) return true;
      return keys.every((key) => {
        const seen = data.filter((item) => item !== null && typeof item === 'object' && key in item).map((item) => item[key]);
        return new Set(seen).size === seen.length;
      });
    },
  });
  for (const schema of SCHEMAS) ajv.addSchema(schema);

  const compiled = new Map();
  const compile = (ref) => {
    if (!compiled.has(ref)) {
      const fn = ajv.getSchema(ref);
      if (!fn) throw new Error('No schema at ' + ref);
      compiled.set(ref, fn);
    }
    return compiled.get(ref);
  };

  return {
    ajv,
    /** `{ valid, errors }` for `value` against the schema at `ref`. */
    validate(ref, value) {
      const fn = compile(ref);
      const valid = fn(value);
      return { valid, errors: fn.errors ?? [] };
    },
    /** `true` when `value` matches. Throws with the reasons otherwise, for readable test failures. */
    assertValid(ref, value, label = ref) {
      const fn = compile(ref);
      if (!fn(value)) throw new Error(`${label} doesn't match ${ref}: ${ajv.errorsText(fn.errors)}`);
      return true;
    },
    /** The enum or const values at `ref`, such as every request type. */
    values(ref) {
      const [id, pointer] = ref.split('#');
      const schema = SCHEMAS.find((s) => s.$id === id);
      const node = pointer.split('/').slice(1).reduce((n, key) => n[key.replaceAll('~1', '/').replaceAll('~0', '~')], schema);
      return node.enum ?? [node.const];
    },
  };
}

/**
 * A corpus file's entries, with placeholders turned into values. Each entry is
 * `{ name, ref, value | raw, expect, ...context }`; `expect` is `valid`, `ignored` or an error code.
 * `game` entries are `mioti.json` files; `rule` names the only `x-mioti-` rule that refuses one.
 */
export function corpus(name) {
  return read(`corpus/${name}.json`).map((entry) => ({ ...entry, value: materialize(entry.value) }));
}

/** Every released revision's baseline: the messages it accepted, which later revisions must accept. */
export function released() {
  return readdirSync(join(root, 'released'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ revision: f.slice(0, -5), entries: read(`released/${f}`).map((e) => ({ ...e, value: materialize(e.value) })) }));
}
