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
