/**
 * Bridge_Messages between a game (the SDK) and the Play_Shell, protocol version 1.
 *
 * Requests:  { mioti: 1, id, type, payload }
 * Responses: { mioti: 1, id, ok: true, payload } or { mioti: 1, id, ok: false, error }
 * Handshake: the shell posts { mioti: 1, type: 'init' }; the SDK answers { mioti: 1, type: 'init-ack', sdk }.
 */

export const PROTOCOL = 1;

export type ErrorCode =
  | 'unauthenticated'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'too_large'
  | 'invalid'
  | 'unavailable'
  | 'version_conflict'
  | 'not_supported';

export const ERROR_CODES: readonly ErrorCode[] = [
  'unauthenticated',
  'quota_exceeded',
  'rate_limited',
  'too_large',
  'invalid',
  'unavailable',
  'version_conflict',
  'not_supported',
];

export interface SaveMeta {
  slot: number;
  version: number;
  updatedAt: string;
  sizeBytes: number;
}

export interface LeaderboardEntry {
  rank: number;
  displayName: string;
  score: number;
  achievedAt: string;
}

export interface PlayerInfo {
  displayName: string;
}

export type SaveData = string | ArrayBuffer;

/** What the player is using right now. */
export type InputMode = 'kbm' | 'gamepad' | 'touch';
export const INPUT_MODES: readonly InputMode[] = ['kbm', 'gamepad', 'touch'];

/** The shell's hint about the device, before the game reads any input. */
export interface InputHint {
  touch: boolean;
  pointer: 'coarse' | 'fine';
  gamepads: number;
}

/** How reports of a stat add up. */
export type StatAggregate = 'sum' | 'max' | 'min' | 'last' | 'streak';
export const STAT_AGGREGATES: readonly StatAggregate[] = ['sum', 'max', 'min', 'last', 'streak'];

/** What happened in one match, by stat ID: an integer, or a boolean for `streak` stats. */
export type StatReport = Record<string, number | boolean>;

/** A player's stored value of one stat. `current` is the current run, on `streak` stats only. */
export interface StatValue {
  value: number;
  current?: number;
}

/** Every stat the player has a value for, by stat ID. */
export interface StatsResult {
  stats: Record<string, StatValue>;
}

/** One seat's stats in a room's match. `seat` is the room's seat ID: `host` or a guest's. */
export interface RoomResult {
  seat: string;
  stats: StatReport;
}

/** `mioti.json`, the game file at the root of a build. */
/** Platform capabilities a build requests in `mioti.json`. Only the upload scanner grants them. */
export interface GameCapabilities {
  online_multiplayer?: { protocol: 1; max_players: 4 | 6 };
}

export interface GameDeclaration {
  mioti: 1;
  capabilities?: GameCapabilities;
  /** Required unless at least one capability is requested. */
  stats?: Record<string, { aggregate: StatAggregate; maximum?: number }>;
  boards?: { id: string; stat: string; title: string; format?: 'number' | 'duration' }[];
}

/** Payload and result of each request type. */
export interface Requests {
  'multiplayer.invite': {
    payload: { code?: string | null };
    result: { code: string | null };
  };
  'multiplayer.config': {
    payload: { version: 1 };
    result: { signalingUrl: string; ticket: string; iceServers: RTCIceServer[] };
  };
  'multiplayer.share': { payload: Record<string, never>; result: null };
  'multiplayer.inviteLink': { payload: Record<string, never>; result: { url: string | null } };
  'input.mode': { payload: { mode: InputMode }; result: null };
  ready: {
    payload: Record<string, never>;
    result: { protocol: 1; signedIn: boolean; player: PlayerInfo | null; input?: InputHint };
  };
  player: { payload: Record<string, never>; result: PlayerInfo | null };
  save: { payload: { slot: number; data: SaveData; expectedVersion?: number }; result: SaveMeta };
  load: { payload: { slot: number }; result: { meta: SaveMeta; data: SaveData } | null };
  list: { payload: Record<string, never>; result: SaveMeta[] };
  delete: { payload: { slot: number }; result: null };
  score: { payload: { board: string; score: number }; result: { bestScore: number; isNewBest: boolean } };
  leaderboard: { payload: { board: string; limit: number }; result: LeaderboardEntry[] };
  'stats.report': { payload: { stats: StatReport }; result: StatsResult };
  'stats.get': { payload: Record<string, never>; result: StatsResult };
  /** Always fails with `not_supported` for now: the result has no shape yet. */
  'stats.reportRoom': { payload: { results: RoomResult[] }; result: unknown };
}

export type RequestType = keyof Requests;
export const REQUEST_TYPES: readonly RequestType[] = [
  'multiplayer.invite',
  'multiplayer.config',
  'multiplayer.share',
  'multiplayer.inviteLink',
  'input.mode',
  'ready',
  'player',
  'save',
  'load',
  'list',
  'delete',
  'score',
  'leaderboard',
  'stats.report',
  'stats.get',
  'stats.reportRoom',
];

export interface RequestMessage<T extends RequestType = RequestType> {
  mioti: 1;
  id: string;
  type: T;
  payload: Requests[T]['payload'];
}

export type ResponseMessage =
  | { mioti: 1; id: string; ok: true; payload: unknown }
  | { mioti: 1; id: string; ok: false; error: { code: ErrorCode; message: string; currentVersion?: number } };

export const MAX_SLOTS = 5;
export const MAX_INLINE_BYTES = 65_536;
export const MAX_BYTES_PER_GAME = 5_242_880;
export const MAX_SCORE = Number.MAX_SAFE_INTEGER;
export const BOARD_PATTERN = /^[a-z0-9-]{1,32}$/;
export const STAT_PATTERN = /^[a-z0-9-]{1,32}$/;
export const MAX_STATS_PER_REPORT = 16;
export const MAX_ROOM_RESULTS = 16;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isSlot(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < MAX_SLOTS;
}

export function isScore(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function isBoard(value: unknown): value is string {
  return typeof value === 'string' && BOARD_PATTERN.test(value);
}

/** A stat report the schema accepts: 1 to 16 stat IDs, each an integer from 0 to 2^53 - 1 or a boolean. */
export function statReportProblem(value: unknown): string | null {
  if (!isRecord(value)) return 'stats must be an object of stat IDs';
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > MAX_STATS_PER_REPORT) return 'stats must have 1 to 16 entries';
  for (const [id, v] of entries) {
    if (!STAT_PATTERN.test(id)) return `stat ID "${id}" must match ^[a-z0-9-]{1,32}$`;
    if (typeof v !== 'boolean' && !isScore(v)) return `${id} must be a whole number from 0 to 2^53 - 1, or a boolean`;
  }
  return null;
}
