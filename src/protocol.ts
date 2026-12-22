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
  | 'version_conflict';

export const ERROR_CODES: readonly ErrorCode[] = [
  'unauthenticated',
  'quota_exceeded',
  'rate_limited',
  'too_large',
  'invalid',
  'unavailable',
  'version_conflict',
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
