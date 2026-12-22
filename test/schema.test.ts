// The protocol schema's own tests: it compiles, it agrees with every label in the corpus, the corpus
// covers every message type, and the SDK's constants say the same as the schema.

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { SCHEMAS, VERSION, corpus, createProtocol, released } from '../schema/test/protocol.mjs';
import {
  BOARD_PATTERN,
  ERROR_CODES,
  MAX_BYTES_PER_GAME,
  MAX_SCORE,
  MAX_SLOTS,
  PROTOCOL,
  REQUEST_TYPES,
} from '../src/protocol';

const protocol = createProtocol({ Ajv2020, addFormats });
const B = 'urn:mioti:protocol:v1:bridge#/$defs/';
const R = 'urn:mioti:protocol:v1:rooms#/$defs/';
const D = 'urn:mioti:protocol:v1:defs#/$defs/';
const def = (ref: string) => {
  const [id, pointer] = ref.split('#/$defs/');
  return (SCHEMAS.find((s) => s.$id === id)!.$defs[pointer!] ?? {}) as Record<string, unknown>;
};

describe('schema', () => {
  it('compiles every definition in strict mode', () => {
    for (const schema of SCHEMAS) {
      for (const name of Object.keys(schema.$defs)) {
        expect(() => protocol.validate(`${schema.$id}#/$defs/${name}`, null), `${schema.$id} ${name}`).not.toThrow();
      }
    }
  });

  it('is protocol 1', () => {
    expect(VERSION.protocol).toBe(PROTOCOL);
    expect(VERSION.revision).toMatch(/^1\.\d+\.\d+$/);
  });
});

describe('corpus labels agree with the schema', () => {
  for (const entry of corpus('bridge')) {
    it(`bridge: ${entry.name}`, () => {
      if (entry.ref === B + 'request') {
        const envelope = protocol.validate(B + 'envelope', entry.value).valid;
        const request = protocol.validate(B + 'request', entry.value).valid;
        if (entry.expect === 'valid') expect(request).toBe(true);
        else if (entry.expect === 'ignored') expect(envelope).toBe(false);
        else expect([envelope, request]).toEqual([true, false]);
      } else {
        expect(protocol.validate(entry.ref, entry.value).valid).toBe(entry.expect === 'valid');
      }
    });
  }
  for (const name of ['rooms', 'http'] as const) {
    for (const entry of corpus(name)) {
      it(`${name}: ${entry.name}`, () => {
        if (entry.raw !== undefined) return expect(entry.expect).not.toBe('valid');
        expect(protocol.validate(entry.ref, entry.value).valid).toBe(entry.expect === 'valid');
      });
    }
  }
});

describe('revisions only add', () => {
  // Every message an earlier released revision of protocol 1 accepted must still be accepted.
  const baselines = released();
  it('has a baseline', () => expect(baselines.length).toBeGreaterThan(0));
  for (const { revision, entries } of baselines) {
    for (const entry of entries) {
      it(`${revision}: ${entry.name}`, () => protocol.assertValid(entry.ref, entry.value, entry.name));
    }
  }
});

describe('corpus coverage', () => {
  const bridge = corpus('bridge');
  const rooms = corpus('rooms');
  const typeOf = (value: unknown) => (value as { type?: unknown } | null)?.type;

  it('has valid and rejected examples of every bridge request type with a payload', () => {
    for (const type of protocol.values(B + 'requestType')) {
      const mine = bridge.filter((e) => e.ref === B + 'request' && typeOf(e.value) === type);
      expect(mine.some((e) => e.expect === 'valid'), `${type} valid`).toBe(true);
      const hasFields = Object.keys((def(B + 'payload.' + type)['properties'] as object | undefined) ?? {}).length > 0;
      if (hasFields) expect(mine.some((e) => e.expect !== 'valid' && e.expect !== 'ignored'), `${type} rejected`).toBe(true);
    }
  });

  it('has a valid example of every bridge result, the response and the handshake', () => {
    const refs = [
      ...protocol.values(B + 'requestType').map((t) => B + 'result.' + t),
      B + 'response',
      B + 'init',
      B + 'initAck',
    ];
    for (const ref of refs) expect(bridge.some((e) => e.ref === ref && e.expect === 'valid'), ref).toBe(true);
  });

  it('has valid and rejected examples of every room client type with fields', () => {
    for (const type of protocol.values(R + 'clientType')) {
      const mine = rooms.filter((e) => e.ref === R + 'clientMessage' && typeOf(e.value) === type);
      expect(mine.some((e) => e.expect === 'valid'), `${type} valid`).toBe(true);
      if (!['leave', 'ping'].includes(type as string)) expect(mine.some((e) => e.expect !== 'valid'), `${type} rejected`).toBe(true);
    }
  });

  it('has a valid example of every room server type', () => {
    for (const type of protocol.values(R + 'serverType')) {
      expect(rooms.some((e) => e.ref === R + 'serverMessage' && typeOf(e.value) === type && e.expect === 'valid'), String(type)).toBe(true);
    }
  });

  it('names only real outcomes', () => {
    const outcomes = new Set(['valid', 'ignored', ...protocol.values(D + 'bridgeErrorCode'), ...protocol.values(D + 'roomErrorCode')]);
    for (const entry of [...bridge, ...rooms, ...corpus('http')]) expect(outcomes, entry.name).toContain(entry.expect);
  });
});

describe('the SDK says the same as the schema', () => {
  it('request types', () => expect([...REQUEST_TYPES].sort()).toEqual(protocol.values(B + 'requestType').sort()));
  it('error codes', () => expect([...ERROR_CODES].sort()).toEqual(protocol.values(D + 'bridgeErrorCode').sort()));
  it('slots', () => expect(MAX_SLOTS - 1).toBe(def(D + 'slot')['maximum']));
  it('save size', () => {
    expect(MAX_BYTES_PER_GAME).toBe(def(D + 'saveText')['maxLength']);
    expect(MAX_BYTES_PER_GAME).toBe(def(D + 'saveText')['x-mioti-maxUtf8Bytes']);
    expect(MAX_BYTES_PER_GAME).toBe(def(D + 'saveBinary')['maxBytes']);
  });
  it('scores', () => expect(MAX_SCORE).toBe(def(D + 'score')['maximum']));
  it('board names', () => expect(BOARD_PATTERN.source).toBe(def(D + 'board')['pattern']));
});
