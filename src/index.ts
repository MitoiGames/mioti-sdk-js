/**
 * mioti-sdk: cloud saves, scores, stats and leaderboards for games on MIOTI Games.
 *
 * Inside the Play_Shell the SDK talks to the shell over `postMessage`. Opened directly (not in a
 * frame), or with `?mioti-mock=1`, it runs in mock mode with local saves and a local leaderboard.
 */

import { MiotiError } from './errors';
import { mockHandler, type MockOptions } from './mock';
import {
  ERROR_CODES,
  INPUT_MODES,
  MAX_BYTES_PER_GAME,
  MAX_ROOM_RESULTS,
  PROTOCOL,
  statReportProblem,
  isBoard,
  isRecord,
  isScore,
  isSlot,
  type ErrorCode,
  type InputHint,
  type InputMode,
  type LeaderboardEntry,
  type PlayerInfo,
  type Requests,
  type RequestType,
  type RoomResult,
  type SaveData,
  type SaveMeta,
  type StatReport,
  type StatsResult,
} from './protocol';

export { MiotiError } from './errors';
export type {
  ErrorCode,
  GameDeclaration,
  InputHint,
  InputMode,
  LeaderboardEntry,
  PlayerInfo,
  RoomResult,
  SaveData,
  SaveMeta,
  StatAggregate,
  StatReport,
  StatsResult,
  StatValue,
} from './protocol';
export type { MockOptions } from './mock';

export const SDK_VERSION = '0.6.0';
export const PROTOCOL_VERSION = PROTOCOL;
/** Calls fail with `unavailable` after this long, including time waiting for the shell. */
export const TIMEOUT_MS = 10_000;

export interface MiotiSdk {
  multiplayerInvite(code?: string | null): Promise<{ code: string | null }>;
  multiplayerConfig(): Promise<Requests['multiplayer.config']['result']>;
  /** Opens the shell's Invite panel for the room this game hosts, leaving fullscreen first. */
  multiplayerShare(): Promise<void>;
  /** The invite link of the room this game hosts, or `null`. */
  multiplayerInviteLink(): Promise<string | null>;
  /** Tells the platform what the player is using right now. At most four a second. */
  setInputMode(mode: InputMode): Promise<void>;
  /** Resolves once the platform is connected. `input` is the shell's hint about the device. */
  ready(): Promise<{ protocol: 1; signedIn: boolean; player: PlayerInfo | null; input?: InputHint }>;
  /** The signed-in Player, or `null` for a guest. */
  player(): Promise<PlayerInfo | null>;
  save(slot: number, data: SaveData, options?: { expectedVersion?: number }): Promise<SaveMeta>;
  load(slot: number): Promise<{ meta: SaveMeta; data: SaveData } | null>;
  listSaves(): Promise<SaveMeta[]>;
  deleteSave(slot: number): Promise<void>;
  /** Higher is better. Only a new personal best is kept. */
  submitScore(board: string, score: number): Promise<{ bestScore: number; isNewBest: boolean }>;
  /** Best first: lowest first on a board fed by a `min` stat. */
  getLeaderboard(board: string, options?: { limit?: number }): Promise<LeaderboardEntry[]>;
  /**
   * Reports what happened in one match: 1 to 16 stats from `mioti.json`, each an integer (a boolean
   * for `streak` stats). The platform adds them up and moves the boards they feed. Resolves to every
   * stat the player has a value for. Signed-in players only, and not once the session opened a room.
   */
  reportStats(stats: StatReport): Promise<StatsResult>;
  /** The player's own stats. */
  getStats(): Promise<StatsResult>;
  /** A room host's stats for each seat when a match ends. Fails with `not_supported` for now. */
  reportRoomResult(results: RoomResult[]): Promise<unknown>;
  /** `bridge` inside the Play_Shell, `mock` otherwise. */
  readonly mode: 'bridge' | 'mock';
}

type Send = <T extends RequestType>(type: T, payload: Requests[T]['payload']) => Promise<Requests[T]['result']>;

function invalid(message: string): MiotiError {
  return new MiotiError('invalid', message);
}

function build(send: Send, mode: 'bridge' | 'mock'): MiotiSdk {
  const slot = (value: number) => {
    if (!isSlot(value)) throw invalid('slot must be an integer from 0 to 4');
  };
  const board = (value: string) => {
    if (!isBoard(value)) throw invalid('board must match ^[a-z0-9-]{1,32}$');
  };
  const guard = async <T>(check: () => void, call: () => Promise<T>) => {
    check();
    return call();
  };
  return {
    mode,
    multiplayerInvite: code => send('multiplayer.invite', code === undefined ? {} : { code }),
    multiplayerConfig: () => send('multiplayer.config', { version: 1 }),
    multiplayerShare: async () => void (await send('multiplayer.share', {})),
    multiplayerInviteLink: async () => (await send('multiplayer.inviteLink', {})).url,
    setInputMode: (mode) =>
      guard(
        () => {
          if (!INPUT_MODES.includes(mode)) throw invalid('mode must be "kbm", "gamepad" or "touch"');
        },
        async () => void (await send('input.mode', { mode })),
      ),
    ready: () => send('ready', {}),
    player: () => send('player', {}),
    save: (s, data, options = {}) =>
      guard(
        () => {
          slot(s);
          if (typeof data !== 'string' && !(data instanceof ArrayBuffer)) throw invalid('data must be a string or an ArrayBuffer');
          const size = typeof data === 'string' ? new TextEncoder().encode(data).length : data.byteLength;
          if (size > MAX_BYTES_PER_GAME) throw new MiotiError('too_large', 'A save can be at most 5 MB.');
          const expected = options.expectedVersion;
          if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 0)) throw invalid('expectedVersion must be a whole number');
        },
        () => {
          const payload: Requests['save']['payload'] = { slot: s, data };
          if (options.expectedVersion !== undefined) payload.expectedVersion = options.expectedVersion;
          return send('save', payload);
        },
      ),
    load: (s) => guard(() => slot(s), () => send('load', { slot: s })),
    listSaves: () => send('list', {}),
    deleteSave: (s) => guard(() => slot(s), async () => void (await send('delete', { slot: s }))),
    submitScore: (b, score) =>
      guard(
        () => {
          board(b);
          if (!isScore(score)) throw invalid('score must be a whole number from 0 to 2^53 - 1');
        },
        () => send('score', { board: b, score }),
      ),
    getLeaderboard: (b, options = {}) => {
      const limit = options.limit ?? 10;
      return guard(
        () => {
          board(b);
          if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw invalid('limit must be 1 to 50');
        },
        () => send('leaderboard', { board: b, limit }),
      );
    },
    reportStats: (stats) =>
      guard(
        () => {
          const problem = statReportProblem(stats);
          if (problem) throw invalid(problem);
        },
        () => send('stats.report', { stats: { ...stats } }),
      ),
    getStats: () => send('stats.get', {}),
    reportRoomResult: (results) =>
      guard(
        () => {
          if (!Array.isArray(results) || results.length < 1 || results.length > MAX_ROOM_RESULTS) throw invalid('results must be an array of 1 to 16 results');
          for (const r of results) {
            if (!isRecord(r) || typeof r.seat !== 'string' || r.seat.length < 1 || r.seat.length > 12) throw invalid('each result needs a seat ID');
            const problem = statReportProblem(r.stats);
            if (problem) throw invalid(problem);
          }
        },
        () => send('stats.reportRoom', { results: results.map((r) => ({ seat: r.seat, stats: { ...r.stats } })) }),
      ),
  };
}

function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: MiotiError) => void;
  timer: ReturnType<typeof setTimeout>;
}

// Optional room controls. Only the pinned parent can request a snapshot or removal.
// A game with multiple rooms must select a room itself instead of guessing.
type RoomControl = (action: string, id: string) => Promise<unknown>;
const controls = new Set<RoomControl>();
export function registerRoomControls(handler: RoomControl) {
  controls.add(handler);
  return () => controls.delete(handler);
}

/** The SDK over `postMessage` to `win.parent`. */
export function createBridge(win: Window = window): MiotiSdk {
  let shellOrigin: string | null = null;
  const queued: { id: string; message: unknown; transfer: Transferable[] }[] = [];
  const pending = new Map<string, Pending>();

  const post = (message: unknown, transfer: Transferable[]) => {
    win.parent.postMessage(message, shellOrigin as string, transfer);
  };

  win.addEventListener('message', (event: MessageEvent) => {
    // Only the frame's parent, and after the first `init`, only from that origin.
    if (event.source !== win.parent || win.parent === win) return;
    const data: unknown = event.data;
    if (!isRecord(data) || data['mioti'] !== PROTOCOL) return;
    if (data['type'] === 'init') {
      if (shellOrigin === null) shellOrigin = event.origin;
      if (event.origin !== shellOrigin) return;
      post({ mioti: PROTOCOL, type: 'init-ack', sdk: SDK_VERSION }, []);
      for (const item of queued.splice(0)) {
        if (pending.has(item.id)) post(item.message, item.transfer);
      }
      return;
    }
    if (shellOrigin === null || event.origin !== shellOrigin) return;
    if (data['type'] === 'room-controls' && controls.size === 1) {
      const action = data['action'], seat = data['seat'], request = data['request'];
      if ((action !== 'inspect' && action !== 'kick') || typeof request !== 'number' ||
        typeof seat !== 'string' || seat.length > 12) return;
      for (const handler of controls) {
        void handler(action, seat).then(snapshot => {
          if (controls.has(handler)) post({ mioti: PROTOCOL, type: 'room-summary', request, snapshot }, []);
        }).catch(() => {});
      }
      return;
    }
    const id = data['id'];
    if (typeof id !== 'string') return;
    const waiting = pending.get(id);
    if (!waiting) return;
    pending.delete(id);
    clearTimeout(waiting.timer);
    if (data['ok'] === true) {
      waiting.resolve(data['payload']);
    } else {
      const error = isRecord(data['error']) ? data['error'] : {};
      const code = ERROR_CODES.includes(error['code'] as ErrorCode) ? (error['code'] as ErrorCode) : 'unavailable';
      const message = typeof error['message'] === 'string' ? error['message'] : 'The request failed.';
      const current = typeof error['currentVersion'] === 'number' ? error['currentVersion'] : undefined;
      waiting.reject(new MiotiError(code, message, current));
    }
  });

  const send: Send = (type, payload) =>
    new Promise((resolve, reject) => {
      const id = randomId();
      let transfer: Transferable[] = [];
      let body: unknown = payload;
      // Transfer a copy, so the game keeps its own buffer.
      if (type === 'save' && (payload as Requests['save']['payload']).data instanceof ArrayBuffer) {
        const p = payload as Requests['save']['payload'];
        const copy = (p.data as ArrayBuffer).slice(0);
        body = { ...p, data: copy };
        transfer = [copy];
      }
      const message = { mioti: PROTOCOL, id, type, payload: body };
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new MiotiError('unavailable', 'The platform did not answer in time.'));
      }, TIMEOUT_MS);
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      if (shellOrigin === null) queued.push({ id, message, transfer });
      else post(message, transfer);
    });

  return build(send, 'bridge');
}

/**
 * The SDK without a platform, over `storage`. `options.game` is the game's `mioti.json`; without it
 * the mock fetches `mioti.json` next to the page. Also `createMock(options)`.
 */
export function createMock(storage?: Storage | MockOptions, options: MockOptions = {}): MiotiSdk {
  if (storage !== undefined && typeof (storage as Storage).getItem !== 'function') {
    options = storage as MockOptions;
    storage = undefined;
  }
  const handle = mockHandler((storage as Storage | undefined) ?? window.localStorage, options);
  return build((type, payload) => handle(type, payload), 'mock');
}

/** Mock mode when not framed, or with `?mioti-mock=1`. */
export function createMioti(win: Window = window): MiotiSdk {
  const forced = new URLSearchParams(win.location.search).get('mioti-mock') === '1';
  return win.parent === win || forced ? createMock(win.localStorage) : createBridge(win);
}

let instance: MiotiSdk | null = null;

/** The shared instance, created on first use. */
export function getMioti(): MiotiSdk {
  instance ??= createMioti();
  return instance;
}

export const multiplayerInvite = (code?: string | null) => getMioti().multiplayerInvite(code);
export const multiplayerConfig = () => getMioti().multiplayerConfig();
export const multiplayerShare = () => getMioti().multiplayerShare();
export const multiplayerInviteLink = () => getMioti().multiplayerInviteLink();
export const setInputMode: MiotiSdk['setInputMode'] = (mode) => getMioti().setInputMode(mode);
export const ready: MiotiSdk['ready'] = () => getMioti().ready();
export const player: MiotiSdk['player'] = () => getMioti().player();
export const save: MiotiSdk['save'] = (slot, data, options) => getMioti().save(slot, data, options);
export const load: MiotiSdk['load'] = (slot) => getMioti().load(slot);
export const listSaves: MiotiSdk['listSaves'] = () => getMioti().listSaves();
export const deleteSave: MiotiSdk['deleteSave'] = (slot) => getMioti().deleteSave(slot);
export const submitScore: MiotiSdk['submitScore'] = (board, score) => getMioti().submitScore(board, score);
export const getLeaderboard: MiotiSdk['getLeaderboard'] = (board, options) => getMioti().getLeaderboard(board, options);
export const reportStats: MiotiSdk['reportStats'] = (stats) => getMioti().reportStats(stats);
export const getStats: MiotiSdk['getStats'] = () => getMioti().getStats();
export const reportRoomResult: MiotiSdk['reportRoomResult'] = (results) => getMioti().reportRoomResult(results);

export { callJson } from './glue';
