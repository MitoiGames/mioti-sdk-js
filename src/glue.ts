/**
 * A string-only face of the SDK for engine wrappers (Godot's JavaScriptBridge, Unity's .jslib):
 * arguments and results are JSON, with binary data as `{ "$bytes": base64 }`.
 */

import { getMioti, type MiotiSdk } from './index';

function toBase64(buffer: ArrayBuffer): string {
  let text = '';
  for (const byte of new Uint8Array(buffer)) text += String.fromCharCode(byte);
  return btoa(text);
}

function fromBase64(value: string): ArrayBuffer {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}

function decode(value: unknown): unknown {
  if (value && typeof value === 'object' && '$bytes' in value) return fromBase64(String((value as { $bytes: string }).$bytes));
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]));
  return value;
}

function encode(value: unknown): unknown {
  if (value instanceof ArrayBuffer) return { $bytes: toBase64(value) };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]));
  return value;
}

const METHODS = ['multiplayerConfig', 'multiplayerShare', 'multiplayerInviteLink', 'setInputMode', 'ready', 'player', 'save', 'load', 'listSaves', 'deleteSave', 'submitScore', 'getLeaderboard', 'reportStats', 'getStats', 'reportRoomResult'] as const;

/** Resolves to `{"ok":true,"value":…}` or `{"ok":false,"code":…,"message":…}`, never rejects. */
export function callJson(method: string, argsJson: string, sdk: MiotiSdk = getMioti()): Promise<string> {
  const run = async () => {
    if (!(METHODS as readonly string[]).includes(method)) throw Object.assign(new Error('Unknown method.'), { code: 'invalid' });
    const args = decode(JSON.parse(argsJson)) as unknown[];
    const fn = sdk[method as (typeof METHODS)[number]] as (...a: unknown[]) => Promise<unknown>;
    return fn(...args);
  };
  return run().then(
    (value) => JSON.stringify({ ok: true, value: encode(value ?? null) }),
    (error: { code?: string; message?: string; currentVersion?: number }) =>
      JSON.stringify({ ok: false, code: error.code ?? 'unavailable', message: error.message ?? 'Failed.', currentVersion: error.currentVersion }),
  );
}
