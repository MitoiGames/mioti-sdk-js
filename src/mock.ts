import { MiotiError } from './errors';
import type { LeaderboardEntry, Requests, RequestType, SaveData, SaveMeta } from './protocol';

const PREFIX = 'mioti-mock:';

interface StoredSave {
  meta: SaveMeta;
  /** `s`: text, `b`: binary in base64. */
  t: 's' | 'b';
  d: string;
}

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

function sizeOf(data: SaveData): number {
  return typeof data === 'string' ? new TextEncoder().encode(data).length : data.byteLength;
}

/** The same hint the Play Shell gives, read from this page. */
function inputHint() {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads().filter(Boolean).length : 0;
  const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  return { touch, pointer: coarse ? ('coarse' as const) : ('fine' as const), gamepads: Math.min(pads, 16) };
}

/**
 * The platform without the platform: saves in `localStorage` under `mioti-mock:` and a local
 * leaderboard, so a game can be tested by opening it directly.
 */
export function mockHandler(storage: Storage) {
  const read = <T>(key: string): T | null => {
    const raw = storage.getItem(PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  };
  const write = (key: string, value: unknown) => storage.setItem(PREFIX + key, JSON.stringify(value));
  const saves = (): StoredSave[] =>
    [0, 1, 2, 3, 4].map((slot) => read<StoredSave>(`save:${slot}`)).filter((s): s is StoredSave => s !== null);

  return async function handle<T extends RequestType>(
    type: T,
    payload: Requests[T]['payload'],
  ): Promise<Requests[T]['result']> {
    const p = payload as Record<string, unknown>;
    switch (type) {
      case 'ready':
        return { protocol: 1, signedIn: true, player: { displayName: 'Mock Player' }, input: inputHint() } as Requests[T]['result'];
      case 'input.mode':
      case 'multiplayer.share':
        return null as Requests[T]['result'];
      case 'multiplayer.inviteLink':
        return { url: null } as Requests[T]['result'];
      case 'player':
        return { displayName: 'Mock Player' } as Requests[T]['result'];
      case 'save': {
        const { slot, data, expectedVersion } = p as Requests['save']['payload'];
        const current = read<StoredSave>(`save:${slot}`);
        const version = current?.meta.version ?? 0;
        if (expectedVersion !== undefined && expectedVersion !== version) {
          throw new MiotiError('version_conflict', 'The save changed since it was read.', version);
        }
        const meta: SaveMeta = { slot, version: version + 1, updatedAt: new Date().toISOString(), sizeBytes: sizeOf(data) };
        const total = saves().reduce((sum, s) => sum + (s.meta.slot === slot ? 0 : s.meta.sizeBytes), 0);
        if (total + meta.sizeBytes > 5_242_880) throw new MiotiError('quota_exceeded', 'Over the save quota.');
        const stored: StoredSave =
          typeof data === 'string' ? { meta, t: 's', d: data } : { meta, t: 'b', d: toBase64(data) };
        write(`save:${slot}`, stored);
        return meta as Requests[T]['result'];
      }
      case 'load': {
        const stored = read<StoredSave>(`save:${p['slot']}`);
        if (stored === null) return null as Requests[T]['result'];
        const data = stored.t === 's' ? stored.d : fromBase64(stored.d);
        return { meta: stored.meta, data } as Requests[T]['result'];
      }
      case 'list':
        return saves().map((s) => s.meta) as Requests[T]['result'];
      case 'delete':
        storage.removeItem(`${PREFIX}save:${p['slot']}`);
        return null as Requests[T]['result'];
      case 'score': {
        const { board, score } = p as Requests['score']['payload'];
        const entries = read<LeaderboardEntry[]>(`board:${board}`) ?? [];
        const mine = entries.find((e) => e.displayName === 'Mock Player');
        if (mine && mine.score >= score) return { bestScore: mine.score, isNewBest: false } as Requests[T]['result'];
        const others = entries.filter((e) => e !== mine);
        const all = [...others, { rank: 0, displayName: 'Mock Player', score, achievedAt: new Date().toISOString() }];
        all.sort((a, b) => b.score - a.score);
        all.forEach((e, i) => (e.rank = i > 0 && all[i - 1]!.score === e.score ? all[i - 1]!.rank : i + 1));
        write(`board:${board}`, all);
        return { bestScore: score, isNewBest: true } as Requests[T]['result'];
      }
      case 'leaderboard': {
        const { board, limit } = p as Requests['leaderboard']['payload'];
        return (read<LeaderboardEntry[]>(`board:${board}`) ?? []).slice(0, limit) as Requests[T]['result'];
      }
    }
    throw new MiotiError('invalid', 'Unknown request.');
  };
}
