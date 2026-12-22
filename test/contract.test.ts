// The SDK against the protocol schema: every request it sends is valid, it accepts every valid
// result, and mock mode only returns valid results.

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { corpus, createProtocol } from '../schema/test/protocol.mjs';
import { MiotiError, createBridge, createMock, type MiotiSdk } from '../src/index';

const protocol = createProtocol({ Ajv2020, addFormats });
const B = 'urn:mioti:protocol:v1:bridge#/$defs/';
const SHELL = 'https://play.example';

function connected() {
  const target = new EventTarget();
  const parent = { postMessage: vi.fn() };
  const win = { parent, addEventListener: target.addEventListener.bind(target), location: { search: '' } } as unknown as Window;
  const deliver = (data: unknown) => {
    const event = new Event('message');
    Object.defineProperties(event, { data: { value: data }, origin: { value: SHELL }, source: { value: parent } });
    target.dispatchEvent(event);
  };
  const sdk = createBridge(win);
  deliver({ mioti: 1, type: 'init' });
  const sent = () => parent.postMessage.mock.calls.map((call) => call[0] as Record<string, unknown>);
  const last = () => sent().at(-1)!;
  const reply = (payload: unknown) => deliver({ mioti: 1, id: last()['id'], ok: true, payload });
  return { sdk, sent, last, reply };
}

/** One call of every request type, with the arguments a game would pass. */
const calls: [string, (sdk: MiotiSdk) => Promise<unknown>][] = [
  ['multiplayer.invite', (s) => s.multiplayerInvite()],
  ['multiplayer.invite', (s) => s.multiplayerInvite(null)],
  ['multiplayer.invite', (s) => s.multiplayerInvite('ABCDEFG')],
  ['multiplayer.config', (s) => s.multiplayerConfig()],
  ['multiplayer.share', (s) => s.multiplayerShare()],
  ['multiplayer.inviteLink', (s) => s.multiplayerInviteLink()],
  ['input.mode', (s) => s.setInputMode('gamepad')],
  ['input.mode', (s) => s.setInputMode('touch')],
  ['ready', (s) => s.ready()],
  ['player', (s) => s.player()],
  ['save', (s) => s.save(0, 'progress')],
  ['save', (s) => s.save(4, new ArrayBuffer(8), { expectedVersion: 2 })],
  ['save', (s) => s.save(1, '', { expectedVersion: 0 })],
  ['load', (s) => s.load(3)],
  ['list', (s) => s.listSaves()],
  ['delete', (s) => s.deleteSave(2)],
  ['score', (s) => s.submitScore('main', 0)],
  ['score', (s) => s.submitScore('wins-2v2', Number.MAX_SAFE_INTEGER)],
  ['leaderboard', (s) => s.getLeaderboard('main')],
  ['leaderboard', (s) => s.getLeaderboard('main', { limit: 50 })],
  ['stats.report', (s) => s.reportStats({ kills: 7, 'match-won': true })],
  ['stats.report', (s) => s.reportStats({ 'fastest-exfil-ms': Number.MAX_SAFE_INTEGER, 'match-won': false })],
  ['stats.get', (s) => s.getStats()],
  ['stats.reportRoom', (s) => s.reportRoomResult([{ seat: 'host', stats: { kills: 3 } }, { seat: 'g7Qx2', stats: { 'match-won': false } }])],
];

/** The EXFIL declaration from the design. */
const EXFIL = corpus('game').find((e) => e.name === 'EXFIL')!.value as object;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('requests the SDK sends', () => {
  it('answers init with a valid init-ack', () => {
    const { sent } = connected();
    protocol.assertValid(B + 'initAck', sent()[0]);
  });

  for (const [type, call] of calls) {
    it(`${type} is valid`, () => {
      const { sdk, last } = connected();
      void call(sdk).catch(() => {});
      expect(last()['type']).toBe(type);
      protocol.assertValid(B + 'request', last());
    });
  }

  it('are valid for any arguments the SDK lets through', async () => {
    const anything = fc.oneof(fc.integer({ min: -2, max: 8 }), fc.double(), fc.string({ maxLength: 40 }), fc.constant(undefined));
    // Awaited: fast-check 5's assert returns a promise, and an unawaited failure doesn't fail the test.
    await fc.assert(
      fc.asyncProperty(anything, anything, anything, fc.string({ maxLength: 40 }), fc.dictionary(fc.string({ maxLength: 34 }), fc.oneof(anything, fc.boolean()), { maxKeys: 18 }), async (a, b, c, board, stats) => {
        const { sdk, sent } = connected();
        const before = sent().length;
        const attempts = [
          sdk.save(a as number, String(b), { expectedVersion: c as number }),
          sdk.load(a as number),
          sdk.deleteSave(a as number),
          sdk.submitScore(board, a as number),
          sdk.getLeaderboard(board, { limit: b as number }),
          sdk.reportStats(stats as Record<string, number | boolean>),
          sdk.reportRoomResult([{ seat: board, stats: stats as Record<string, number | boolean> }]),
        ];
        // Calls the SDK refuses never reach the shell. Everything else must be valid.
        for (const p of attempts) p.catch((e: unknown) => expect(e).toBeInstanceOf(MiotiError));
        await Promise.resolve();
        for (const message of sent().slice(before)) protocol.assertValid(B + 'request', message);
        vi.runAllTimers();
      }),
      { numRuns: 300 },
    );
  });
});

describe('results the SDK accepts', () => {
  const invoke: Record<string, (sdk: MiotiSdk) => Promise<unknown>> = Object.fromEntries(calls.map(([type, call]) => [type, call]));
  const results = corpus('bridge').filter((e) => e.ref.startsWith(B + 'result.') && e.expect === 'valid');

  for (const entry of results) {
    const type = entry.ref.slice((B + 'result.').length);
    it(`${type}: ${entry.name}`, async () => {
      const { sdk, reply } = connected();
      const pending = invoke[type]!(sdk);
      reply(entry.value);
      const value = await pending;
      // Requests that only acknowledge resolve to nothing; the invite link resolves to the URL;
      // everything else is passed through.
      const nothing = ['delete', 'multiplayer.share', 'input.mode'];
      const expected = nothing.includes(type) ? undefined
        : type === 'multiplayer.inviteLink' ? (entry.value as { url: string | null }).url : entry.value;
      expect(value).toEqual(expected);
    });
  }
});

describe('mock mode', () => {
  const fresh = () => {
    localStorage.clear();
    return createMock(localStorage);
  };

  it('returns valid results for every supported request', async () => {
    const sdk = fresh();
    protocol.assertValid(B + 'result.ready', await sdk.ready());
    await expect(sdk.setInputMode('touch')).resolves.toBeUndefined();
    await expect(sdk.multiplayerShare()).resolves.toBeUndefined();
    await expect(sdk.multiplayerInviteLink()).resolves.toBeNull();
    await expect(sdk.setInputMode('mouse' as never)).rejects.toMatchObject({ code: 'invalid' });
    protocol.assertValid(B + 'result.player', await sdk.player());
    protocol.assertValid(B + 'result.save', await sdk.save(0, 'hello'));
    protocol.assertValid(B + 'result.save', await sdk.save(1, new ArrayBuffer(4)));
    protocol.assertValid(B + 'result.load', await sdk.load(0));
    protocol.assertValid(B + 'result.load', await sdk.load(1));
    protocol.assertValid(B + 'result.load', await sdk.load(2));
    protocol.assertValid(B + 'result.list', await sdk.listSaves());
    protocol.assertValid(B + 'result.score', await sdk.submitScore('main', 5));
    protocol.assertValid(B + 'result.leaderboard', await sdk.getLeaderboard('main'));
    await sdk.deleteSave(0);
    protocol.assertValid(B + 'result.stats.get', await sdk.getStats());
    protocol.assertValid(B + 'result.stats.report', await sdk.reportStats({ kills: 3, 'match-won': true }));
    await expect(sdk.reportRoomResult([{ seat: 'host', stats: { kills: 1 } }])).rejects.toMatchObject({ code: 'not_supported' });
  });

  it('stays valid over any sequence of stat reports, with every declared board', async () => {
    const value = fc.oneof(fc.integer({ min: 0, max: 50 }), fc.constant(Number.MAX_SAFE_INTEGER));
    const report = fc.record(
      { kills: value, exfils: value, 'rounds-won': value, 'match-won': fc.boolean(), 'fastest-exfil-ms': value },
      { requiredKeys: [] },
    ).filter((r) => Object.keys(r).length > 0);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fc.assert(
      fc.asyncProperty(fc.array(report, { maxLength: 12 }), async (reports) => {
        localStorage.clear();
        const sdk = createMock(localStorage, { game: EXFIL });
        for (const r of reports) {
          try {
            protocol.assertValid(B + 'result.stats.report', await sdk.reportStats(r));
          } catch (e) {
            expect(e).toMatchObject({ code: 'invalid' }); // over a declared maximum
          }
        }
        protocol.assertValid(B + 'result.stats.get', await sdk.getStats());
        for (const board of ['rounds-won', 'win-streak', 'kills', 'fastest-exfil']) {
          protocol.assertValid(B + 'result.leaderboard', await sdk.getLeaderboard(board, { limit: 50 }));
        }
      }),
      { numRuns: 50 },
    );
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('stays valid over any sequence of saves and scores', async () => {
    const step = fc.oneof(
      fc.record({ kind: fc.constant('save' as const), slot: fc.integer({ min: 0, max: 4 }), size: fc.integer({ min: 0, max: 2000 }), binary: fc.boolean() }),
      fc.record({ kind: fc.constant('score' as const), board: fc.constantFrom('main', 'kills'), score: fc.integer({ min: 0, max: 1e6 }) }),
      fc.record({ kind: fc.constant('delete' as const), slot: fc.integer({ min: 0, max: 4 }) }),
    );
    // Awaited: fast-check 5's assert returns a promise, and an unawaited failure doesn't fail the test.
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 20 }), async (steps) => {
        const sdk = fresh();
        for (const s of steps) {
          if (s.kind === 'save') protocol.assertValid(B + 'result.save', await sdk.save(s.slot, s.binary ? new ArrayBuffer(s.size) : 'x'.repeat(s.size)));
          else if (s.kind === 'score') protocol.assertValid(B + 'result.score', await sdk.submitScore(s.board, s.score));
          else await sdk.deleteSave(s.slot);
        }
        protocol.assertValid(B + 'result.list', await sdk.listSaves());
        for (const board of ['main', 'kills']) protocol.assertValid(B + 'result.leaderboard', await sdk.getLeaderboard(board, { limit: 50 }));
        for (let slot = 0; slot < 5; slot++) protocol.assertValid(B + 'result.load', await sdk.load(slot));
      }),
      { numRuns: 50 },
    );
  });
});
