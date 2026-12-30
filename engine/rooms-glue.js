// Rooms for engine wrappers (Godot's JavaScriptBridge, Unity's .jslib), with strings only: one
// call per frame to collect everything that arrived, and one to send everything the game queued.
// Built into dist/mioti-sdk-engine.iife.js as `Mioti.rooms`. Binary messages cross as base64.
import { openRoom, invitedRoom } from '../multiplayer.js';

const rooms = new Map();
let nextHandle = 0;
// Messages wait here until the engine polls. A game that stops polling loses messages beyond
// this, not memory. Peer and status events are always kept.
export const MAX_QUEUED = 4096;
const ERRORS = ['unauthenticated', 'rate_limited', 'unavailable', 'invalid', 'full', 'locked', 'not_found',
  'host_away', 'duplicate', 'resume_denied', 'expired', 'limited', 'ticket', 'busy', 'connection_failed'];

function toBase64(buffer) {
  let text = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function fromBase64(value) {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}

function failure(error) {
  const code = [error?.code, error?.message].find(c => ERRORS.includes(c)) ?? 'unavailable';
  return JSON.stringify({ ok: false, code, message: typeof error?.message === 'string' ? error.message : code });
}

function options(json) {
  const given = JSON.parse(json || '{}');
  const picked = {};
  if (given.publicRoom === true) picked.publicRoom = true;
  if (given.maxPlayers === 6) picked.maxPlayers = 6;
  if (typeof given.queue === 'string') picked.queue = given.queue;
  if (given.capacity === 2 || given.capacity === 4) picked.capacity = given.capacity;
  if (given.relayOnly === true) picked.relayOnly = true;
  return picked;
}

/**
 * Opens a room: `kind` is `create`, `join` (with `code`) or `find`. Resolves to
 * `{"ok":true,"value":{"handle","code","id","isHost","locked"}}` or `{"ok":false,"code","message"}`.
 */
export async function open(kind, code, optionsJson) {
  try {
    if (!['create', 'join', 'find'].includes(kind)) throw Object.assign(new Error('invalid'), { code: 'invalid' });
    const queue = [];
    let dropped = false;
    const push = event => {
      if (event.t === 'msg' && queue.length >= MAX_QUEUED) {
        if (!dropped) queue.push({ t: 'status', status: 'overflow' });
        dropped = true;
        return;
      }
      queue.push(event);
    };
    const room = await openRoom({
      ...options(optionsJson),
      code: kind === 'join' ? String(code ?? '') : undefined,
      discover: kind === 'find',
      onPeer: (id, online) => push({ t: 'peer', id, online }),
      onStatus: status => push({ t: 'status', status }),
      onRoster: seats => push({ t: 'roster', seats }),
      onMessage: (from, value, info) => push(value instanceof ArrayBuffer
        ? { t: 'msg', from, ch: info.channel, b64: toBase64(value) }
        : { t: 'msg', from, ch: info.channel, value }),
    });
    const handle = ++nextHandle;
    rooms.set(handle, { room, queue, clear: () => { dropped = false; } });
    return JSON.stringify({ ok: true, value: { handle, code: room.code, id: room.id, isHost: room.isHost, locked: room.locked } });
  } catch (error) {
    return failure(error);
  }
}

/** Everything since the last poll: `{"events":[…],"locked":bool,"peers":[…],"roster":[…]}`, or `null` if closed. */
export function poll(handle) {
  const entry = rooms.get(handle);
  if (!entry) return 'null';
  const events = entry.queue.splice(0);
  entry.clear();
  return JSON.stringify({ events, locked: entry.room.locked, peers: entry.room.peers, roster: entry.room.roster });
}

/**
 * Sends a batch: `[{"to": id or "*", "ch": "game" or "fast", "b64": … or "value": …}]`. Returns how
 * many weren't sent (congested, too large or no such peer). Broadcasts count once.
 */
export function send(handle, batchJson) {
  const entry = rooms.get(handle);
  if (!entry) return 0;
  let failed = 0;
  for (const item of JSON.parse(batchJson)) {
    const message = typeof item.b64 === 'string' ? fromBase64(item.b64) : item.value;
    const channel = item.ch === 'fast' ? 'fast' : 'game';
    if (item.to === '*') entry.room.broadcast(message, { channel });
    else if (!entry.room.send(String(item.to), message, { channel })) failed++;
  }
  return failed;
}

export function lock(handle, locked) {
  const room = rooms.get(handle)?.room;
  if (room?.isHost) room.lock(Boolean(locked));
}

export function kick(handle, seat) {
  return rooms.get(handle)?.room.kick(seat) ?? false;
}

export function reconnect(handle) {
  rooms.get(handle)?.room.reconnect();
}

export function close(handle) {
  const entry = rooms.get(handle);
  rooms.delete(handle);
  entry?.room.close();
}

/** The room code from an invite link, as `{"ok":true,"value":code or null}`. */
export async function invited() {
  return JSON.stringify({ ok: true, value: await invitedRoom() });
}
