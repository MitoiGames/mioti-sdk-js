import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MiotiError, TIMEOUT_MS, createBridge, createMioti, createMock } from '../src/index';

const SHELL = 'https://play.example';

function fakeWindow() {
  const target = new EventTarget();
  const parent = { postMessage: vi.fn() };
  const win = {
    parent,
    addEventListener: target.addEventListener.bind(target),
    location: { search: '' },
    localStorage: window.localStorage,
  } as unknown as Window;
  const deliver = (data: unknown, origin = SHELL, source: unknown = parent) => {
    const event = new Event('message');
    Object.defineProperties(event, {
      data: { value: data },
      origin: { value: origin },
      source: { value: source },
    });
    target.dispatchEvent(event);
  };
  const sent = () => parent.postMessage.mock.calls.map((call) => call[0] as Record<string, unknown>);
  const reply = (id: unknown, payload: unknown) => deliver({ mioti: 1, id, ok: true, payload });
  return { win, parent, deliver, sent, reply };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('bridge', () => {
  it('queues calls until init, then sends them to the shell origin', async () => {
    const f = fakeWindow();
    const sdk = createBridge(f.win);
    const result = sdk.submitScore('main', 10);
    expect(f.sent()).toEqual([]);

    f.deliver({ mioti: 1, type: 'init' });
    const [ack, request] = f.parent.postMessage.mock.calls;
    expect(ack?.[0]).toMatchObject({ mioti: 1, type: 'init-ack' });
    expect(ack?.[1]).toBe(SHELL);
    expect(request?.[0]).toMatchObject({ mioti: 1, type: 'score', payload: { board: 'main', score: 10 } });
    expect(request?.[1]).toBe(SHELL);

    f.reply((request?.[0] as { id: string }).id, { bestScore: 10, isNewBest: true });
    await expect(result).resolves.toEqual({ bestScore: 10, isNewBest: true });
  });

  it('turns error responses into typed errors', async () => {
    const f = fakeWindow();
    const sdk = createBridge(f.win);
    f.deliver({ mioti: 1, type: 'init' });
    const result = sdk.save(0, 'x', { expectedVersion: 1 });
    const id = f.sent()[1]?.['id'];
    f.deliver({ mioti: 1, id, ok: false, error: { code: 'version_conflict', message: 'changed', currentVersion: 3 } });
    await expect(result).rejects.toMatchObject({ code: 'version_conflict', currentVersion: 3 });

    const other = sdk.listSaves();
    f.deliver({ mioti: 1, id: f.sent()[2]?.['id'], ok: false, error: { code: 'bogus' } });
    await expect(other).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('passes not_supported through', async () => {
    const f = fakeWindow();
    const sdk = createBridge(f.win);
    f.deliver({ mioti: 1, type: 'init' });
    const report = sdk.reportStats({ kills: 1 });
    expect(f.sent()[1]).toMatchObject({ type: 'stats.report', payload: { stats: { kills: 1 } } });
    f.deliver({ mioti: 1, id: f.sent()[1]?.['id'], ok: false, error: { code: 'invalid', message: 'Peer-hosted sessions are unranked.' } });
    await expect(report).rejects.toMatchObject({ code: 'invalid', message: 'Peer-hosted sessions are unranked.' });
    const room = sdk.reportRoomResult([{ seat: 'host', stats: { kills: 1 } }]);
    f.deliver({ mioti: 1, id: f.sent()[2]?.['id'], ok: false, error: { code: 'not_supported', message: 'Not yet.' } });
    await expect(room).rejects.toMatchObject({ code: 'not_supported' });
  });

  it('times out after 10 seconds, also while waiting for init', async () => {
    const f = fakeWindow();
    const sdk = createBridge(f.win);
    const result = sdk.ready();
    vi.advanceTimersByTime(TIMEOUT_MS);
    await expect(result).rejects.toBeInstanceOf(MiotiError);
    await expect(result).rejects.toMatchObject({ code: 'unavailable' });
    // A late init doesn't send the expired call.
    f.deliver({ mioti: 1, type: 'init' });
    expect(f.sent().map((m) => m['type'])).toEqual(['init-ack']);
  });

  it('ignores a second init from another origin', () => {
    const f = fakeWindow();
    createBridge(f.win);
    f.deliver({ mioti: 1, type: 'init' });
    f.deliver({ mioti: 1, type: 'init' }, 'https://evil.example');
    expect(f.parent.postMessage).toHaveBeenCalledTimes(1);
  });

  it('validates arguments before sending', async () => {
    const f = fakeWindow();
    const sdk = createBridge(f.win);
    await expect(sdk.save(5, 'x')).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.load(-1)).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.submitScore('Main', 1)).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.submitScore('main', 1.5)).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.submitScore('main', -1)).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.getLeaderboard('main', { limit: 51 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.save(0, new ArrayBuffer(5_242_881))).rejects.toMatchObject({ code: 'too_large' });
    await expect(sdk.reportStats({})).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ Kills: 1 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ kills: -1 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ kills: 1.5 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ kills: '7' } as never)).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats(Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`s${i}`, 1])))).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportRoomResult([])).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportRoomResult([{ seat: '', stats: { kills: 1 } }])).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportRoomResult([{ seat: 'host', stats: {} }])).rejects.toMatchObject({ code: 'invalid' });
    expect(f.parent.postMessage).not.toHaveBeenCalled();
  });

  it('transfers a copy of binary saves', () => {
    const f = fakeWindow();
    const sdk = createBridge(f.win);
    f.deliver({ mioti: 1, type: 'init' });
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    void sdk.save(1, buffer).catch(() => {});
    const call = f.parent.postMessage.mock.calls[1];
    expect(buffer.byteLength).toBe(3);
    expect((call?.[2] as ArrayBuffer[])[0]?.byteLength).toBe(3);
  });

  // Property 5 (SDK side): only window.parent with the recorded origin is heard.
  it('accepts responses only from the parent and the recorded origin', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            fromParent: fc.boolean(),
            origin: fc.constantFrom(SHELL, 'https://evil.example', 'null', ''),
            matchingId: fc.boolean(),
          }),
          { maxLength: 8 },
        ),
        async (events) => {
          const f = fakeWindow();
          const sdk = createBridge(f.win);
          f.deliver({ mioti: 1, type: 'init' });
          let settled = false;
          const result = sdk.player().then(
            () => (settled = true),
            () => (settled = true),
          );
          const id = f.sent()[1]?.['id'];
          let expected = false;
          for (const e of events) {
            const source = e.fromParent ? f.parent : { postMessage() {} };
            f.deliver({ mioti: 1, id: e.matchingId ? id : 'other', ok: true, payload: null }, e.origin, source);
            expected ||= e.fromParent && e.origin === SHELL && e.matchingId;
          }
          await Promise.resolve();
          await Promise.resolve();
          expect(settled).toBe(expected);
          vi.advanceTimersByTime(TIMEOUT_MS);
          await result;
        },
      ),
    );
  });
});

describe('mock mode', () => {
  beforeEach(() => window.localStorage.clear());

  it('is chosen when not framed', () => {
    expect(createMioti(window).mode).toBe('mock');
  });

  it('saves, loads and keeps the best score', async () => {
    vi.useRealTimers();
    const sdk = createMock(window.localStorage);
    expect((await sdk.ready()).signedIn).toBe(true);
    const meta = await sdk.save(0, 'hello');
    expect(meta).toMatchObject({ slot: 0, version: 1, sizeBytes: 5 });
    await expect(sdk.save(0, 'x', { expectedVersion: 0 })).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await sdk.load(0))?.data).toBe('hello');
    await sdk.save(1, new Uint8Array([9, 8]).buffer);
    const binary = (await sdk.load(1))?.data as ArrayBuffer;
    expect(Array.from(new Uint8Array(binary))).toEqual([9, 8]);
    expect((await sdk.listSaves()).map((s) => s.slot)).toEqual([0, 1]);
    await sdk.deleteSave(0);
    expect(await sdk.load(0)).toBeNull();

    await sdk.submitScore('main', 50);
    expect(await sdk.submitScore('main', 10)).toEqual({ bestScore: 50, isNewBest: false });
    expect((await sdk.getLeaderboard('main'))[0]).toMatchObject({ rank: 1, score: 50 });
  });
});

describe('mock stats', () => {
  const EXFIL = {
    mioti: 1,
    stats: {
      kills: { aggregate: 'sum', maximum: 40 },
      best: { aggregate: 'max' },
      'fastest-exfil-ms': { aggregate: 'min', maximum: 600000 },
      level: { aggregate: 'last' },
      'match-won': { aggregate: 'streak' },
    },
    boards: [
      { id: 'kills', stat: 'kills', title: 'Kills' },
      { id: 'level', stat: 'level', title: 'Level' },
      { id: 'win-streak', stat: 'match-won', title: 'Best win streak' },
      { id: 'fastest-exfil', stat: 'fastest-exfil-ms', title: 'Fastest exfil', format: 'duration' },
    ],
  };
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it('applies each aggregate as the design states', async () => {
    const sdk = createMock(window.localStorage, { game: EXFIL });
    expect(await sdk.getStats()).toEqual({ stats: {} });
    await sdk.reportStats({ kills: 7, best: 5, 'fastest-exfil-ms': 90000, level: 3, 'match-won': true });
    const second = await sdk.reportStats({ kills: 40, best: 2, 'fastest-exfil-ms': 120000, level: 1, 'match-won': true });
    expect(second.stats).toEqual({
      kills: { value: 47 },
      best: { value: 5 },
      'fastest-exfil-ms': { value: 90000 },
      level: { value: 1 },
      'match-won': { value: 2, current: 2 },
    });
    await sdk.reportStats({ 'match-won': false });
    const third = await sdk.reportStats({ 'match-won': true });
    expect(third.stats['match-won']).toEqual({ value: 2, current: 1 });
    expect(await sdk.getStats()).toEqual(third);
    expect(warn).not.toHaveBeenCalled();
  });

  it('caps a sum at 2^53 - 1', async () => {
    const sdk = createMock(window.localStorage, { game: { mioti: 1, stats: { total: { aggregate: 'sum' } } } });
    await sdk.reportStats({ total: Number.MAX_SAFE_INTEGER });
    expect((await sdk.reportStats({ total: 5 })).stats['total']).toEqual({ value: Number.MAX_SAFE_INTEGER });
  });

  it('refuses the whole report for a wrong type or a value over maximum', async () => {
    const sdk = createMock(window.localStorage, { game: EXFIL });
    await expect(sdk.reportStats({ kills: 41 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ kills: 1, 'match-won': 1 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ kills: true })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.reportStats({ kills: 40 })).resolves.toBeDefined();
    expect((await sdk.getStats()).stats).toEqual({ kills: { value: 40 } });
  });

  it('moves declared boards, lowest first for min stats', async () => {
    const sdk = createMock(window.localStorage, { game: EXFIL });
    // A higher-first board lists a player once the value is above 0.
    await sdk.reportStats({ kills: 0, 'match-won': false, 'fastest-exfil-ms': 0 });
    expect(await sdk.getLeaderboard('kills')).toEqual([]);
    expect(await sdk.getLeaderboard('win-streak')).toEqual([]);
    expect(await sdk.getLeaderboard('fastest-exfil')).toMatchObject([{ rank: 1, displayName: 'Mock Player', score: 0 }]);
    await sdk.reportStats({ kills: 5, level: 4 });
    expect(await sdk.getLeaderboard('kills')).toMatchObject([{ rank: 1, score: 5 }]);
    // `last` can go down, and off a higher-first board at 0.
    await sdk.reportStats({ level: 0 });
    expect(await sdk.getLeaderboard('level')).toEqual([]);

    const others = [
      { rank: 1, displayName: 'Ana', score: 70000, achievedAt: '2026-12-22T20:00:00Z' },
      { rank: 2, displayName: 'Bo', score: 95000, achievedAt: '2026-12-22T20:00:00Z' },
    ];
    window.localStorage.setItem('mioti-mock:board:fastest-exfil', JSON.stringify(others));
    window.localStorage.removeItem('mioti-mock:stats');
    await sdk.reportStats({ 'fastest-exfil-ms': 80000 });
    expect((await sdk.getLeaderboard('fastest-exfil')).map((e) => [e.rank, e.displayName, e.score])).toEqual([
      [1, 'Ana', 70000],
      [2, 'Mock Player', 80000],
      [3, 'Bo', 95000],
    ]);
  });

  it('refuses score for a board a stat feeds, and keeps it for other boards', async () => {
    const sdk = createMock(window.localStorage, { game: EXFIL });
    await expect(sdk.submitScore('kills', 3)).rejects.toMatchObject({ code: 'invalid', message: 'kills is fed by the stat kills; report stats instead.' });
    await expect(sdk.submitScore('main', 3)).resolves.toEqual({ bestScore: 3, isNewBest: true });
  });

  it('accepts undeclared stats and warns once each, with a declaration to paste', async () => {
    const sdk = createMock(window.localStorage, { game: null });
    await sdk.reportStats({ kills: 2, 'match-won': true });
    await sdk.reportStats({ kills: 3, 'match-won': true });
    expect((await sdk.getStats()).stats).toEqual({ kills: { value: 5 }, 'match-won': { value: 2, current: 2 } });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]![0])).toContain('"kills": { "aggregate": "sum" }');
    expect(String(warn.mock.calls[1]![0])).toContain('"match-won": { "aggregate": "streak" }');
    // The type a stat was first reported with sticks.
    await expect(sdk.reportStats({ kills: true })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('fetches mioti.json next to the page once', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(EXFIL), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const sdk = createMock(window.localStorage);
    await sdk.reportStats({ kills: 1 });
    await expect(sdk.reportStats({ kills: 41 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sdk.submitScore('kills', 1)).rejects.toMatchObject({ code: 'invalid' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0] as unknown[])[0]).toBe('mioti.json');
  });

  it('treats a missing mioti.json as no declaration', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })));
    const sdk = createMock(window.localStorage);
    await expect(sdk.reportStats({ kills: 1 })).resolves.toEqual({ stats: { kills: { value: 1 } } });
  });

  it('turns stats off for a declaration MIOTI would refuse, as the platform does', async () => {
    const broken = { mioti: 1, stats: { kills: { aggregate: 'sum' } }, boards: [{ id: 'deaths', stat: 'deaths', title: 'Deaths' }] };
    const sdk = createMock({ game: broken });
    await expect(sdk.reportStats({ kills: 1 })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('must name a stat') });
    await expect(sdk.getStats()).rejects.toMatchObject({ code: 'invalid' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"mioti": 1,', { headers: { 'content-type': 'application/json' } })));
    await expect(createMock(window.localStorage).reportStats({ kills: 1 })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('JSON') });
  });

  it('answers stats.reportRoom with not_supported', async () => {
    const sdk = createMock({ game: EXFIL });
    await expect(sdk.reportRoomResult([{ seat: 'host', stats: { kills: 1 } }])).rejects.toMatchObject({ code: 'not_supported' });
  });
});
