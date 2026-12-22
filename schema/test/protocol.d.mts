export interface CorpusEntry {
  name: string;
  ref: string;
  value: unknown;
  /** The frame as sent, for entries that aren't JSON. */
  raw?: string;
  /** `valid`, `ignored` (bridge messages the shell drops) or the error code the platform answers. */
  expect: string;
  /** Room entries: who sends it, `new` (a fresh connection), `host` or `guest`. */
  role?: 'new' | 'host' | 'guest';
  /** Game entries: the only `x-mioti-` rule that refuses this file, which JSON Schema alone can't. */
  rule?: string;
}

export interface Protocol {
  ajv: unknown;
  validate(ref: string, value: unknown): { valid: boolean; errors: unknown[] };
  assertValid(ref: string, value: unknown, label?: string): true;
  values(ref: string): unknown[];
}

export const VERSION: { protocol: number; revision: string };
export const SCHEMAS: { $id: string; $defs: Record<string, unknown> }[];
export function isArrayBuffer(value: unknown): value is ArrayBuffer;
export function materialize(value: unknown): unknown;
export function createProtocol(deps: { Ajv2020: unknown; addFormats: unknown }): Protocol;
export function corpus(name: 'bridge' | 'rooms' | 'http' | 'game'): CorpusEntry[];
export function released(): { revision: string; entries: { name: string; ref: string; value: unknown }[] }[];
