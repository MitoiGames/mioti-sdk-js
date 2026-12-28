import { MiotiError } from './errors';
import {
  BOARD_PATTERN,
  MAX_SCORE,
  STAT_AGGREGATES,
  STAT_PATTERN,
  isRecord,
  type GameDeclaration,
  type LeaderboardEntry,
  type Requests,
  type RequestType,
  type SaveData,
  type SaveMeta,
  type StatAggregate,
  type StatsResult,
} from './protocol';

const PREFIX = 'mioti-mock:';
const ME = 'Mock Player';
const MAX_FILE_BYTES = 16_384;

export interface MockOptions {
  /**
   * The game's `mioti.json`, parsed. Leave it out and the mock fetches `mioti.json` next to the page
   * once, on the first stats, score or leaderboard call. `null`: no declaration, and no fetch.
   */
  game?: object | null;
}

/**
 * Why MIOTI would refuse this `mioti.json`, or `null` if it accepts it. The same rules as
 * schema/v1/game.schema.json, including its x-mioti- rules. The registry rule (an aggregate can't
 * change between builds) needs earlier builds, so only the platform checks it.
 */
export function declarationProblem(value: unknown): string | null {
  if (!isRecord(value)) return 'mioti.json must be an object';
  if (value['mioti'] !== 1) return '"mioti" must be 1';
  const capabilities = value['capabilities'];
  if (capabilities !== undefined) {
    if (!isRecord(capabilities)) return '"capabilities" must be an object';
    const unknown = Object.keys(capabilities).find((k) => k !== 'online_multiplayer');
    if (unknown !== undefined) return `"${unknown}" isn't a capability MIOTI can grant`;
    const online = capabilities['online_multiplayer'];
    if (online !== undefined) {
      if (!isRecord(online)) return '"online_multiplayer" must be an object';
      const extra = Object.keys(online).find((k) => k !== 'protocol' && k !== 'max_players');
      if (extra !== undefined) return `"online_multiplayer" has an unknown field "${extra}"`;
      if (online['protocol'] !== 1) return '"online_multiplayer" protocol must be 1';
      if (online['max_players'] !== 4 && online['max_players'] !== 6) return '"online_multiplayer" max_players must be 4 or 6';
    }
  }
  const stats = value['stats'];
  if (stats === undefined && isRecord(capabilities) && Object.keys(capabilities).length > 0) {
    return value['boards'] === undefined || (Array.isArray(value['boards']) && value['boards'].length === 0)
      ? null : 'boards need "stats"';
  }
  if (!isRecord(stats)) return '"stats" must be an object';
  const ids = Object.keys(stats);
  if (ids.length < 1 || ids.length > 16) return '"stats" must have 1 to 16 entries';
  for (const id of ids) {
    if (!STAT_PATTERN.test(id)) return `stat ID "${id}" must match ^[a-z0-9-]{1,32}$`;
    const stat = stats[id];
    if (!isRecord(stat)) return `stat "${id}" must be an object`;
    const extra = Object.keys(stat).find((k) => k !== 'aggregate' && k !== 'maximum');
    if (extra !== undefined) return `stat "${id}" has an unknown field "${extra}"`;
    if (!STAT_AGGREGATES.includes(stat['aggregate'] as StatAggregate)) return `stat "${id}" needs an aggregate: sum, max, min, last or streak`;
    if ('maximum' in stat) {
      if (stat['aggregate'] === 'streak') return `stat "${id}" is a streak, which takes no maximum`;
      const max = stat['maximum'];
      if (!Number.isSafeInteger(max) || (max as number) < 1) return `stat "${id}" maximum must be a whole number from 1 to 2^53 - 1`;
    }
  }
  const boards = value['boards'];
  if (boards === undefined) return null;
  if (!Array.isArray(boards) || boards.length > 8) return '"boards" must be an array of 0 to 8 boards';
  const seenIds = new Set<unknown>();
  const seenStats = new Set<unknown>();
  for (const board of boards) {
    if (!isRecord(board)) return 'each board must be an object';
    const extra = Object.keys(board).find((k) => !['id', 'stat', 'title', 'format'].includes(k));
    if (extra !== undefined) return `a board has an unknown field "${extra}"`;
    const { id, stat, title, format } = board;
    if (typeof id !== 'string' || !BOARD_PATTERN.test(id)) return 'board IDs must match ^[a-z0-9-]{1,32}$';
    if (typeof stat !== 'string' || !Object.hasOwn(stats, stat)) return `board "${id}" must name a stat in "stats"`;
    // Control characters: U+0000 to U+001F and U+007F to U+009F.
    if (typeof title !== 'string' || title.length < 1 || title.length > 40 || /[\u0000-\u001f\u007f-\u009f]/.test(title)) {
      return `board "${id}" title must be 1 to 40 characters, with no control characters`;
    }
    if (format !== undefined && format !== 'number' && format !== 'duration') return `board "${id}" format must be "number" or "duration"`;
    if (seenIds.has(id)) return `two boards have the ID "${id}"`;
    if (seenStats.has(stat)) return `stat "${stat}" feeds two boards; each stat feeds at most one`;
    seenIds.add(id);
    seenStats.add(stat);
  }
  return null;
}

interface Declared {
  game: GameDeclaration | null;
  /** Why the declaration is refused, when it is. */
  refused: string | null;
}

interface StoredStats {
  values: Record<string, number>;
  current: Record<string, number>;
}

/** Ranks entries best first. Equal scores share a rank. */
function rank(entries: LeaderboardEntry[], lower: boolean): LeaderboardEntry[] {
  entries.sort((a, b) => (lower ? a.score - b.score : b.score - a.score));
  entries.forEach((e, i) => (e.rank = i > 0 && entries[i - 1]!.score === e.score ? entries[i - 1]!.rank : i + 1));
  return entries;
}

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

async function fetchDeclaration(): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch('mioti.json', { cache: 'no-store' });
  } catch {
    return null;
  }
  // Dev servers often answer a missing file with the app's index.html.
  if (!response.ok || (response.headers.get('content-type') ?? '').includes('text/html')) return null;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_FILE_BYTES) return { refused: 'mioti.json is over 16 KiB' };
  try {
    return { value: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { refused: "mioti.json isn't valid JSON" };
  }
}

/**
 * The platform without the platform: saves in `localStorage` under `mioti-mock:`, local
 * leaderboards and stats, so a game can be tested by opening it directly.
 */
export function mockHandler(storage: Storage, options: MockOptions = {}) {
  const read = <T>(key: string): T | null => {
    const raw = storage.getItem(PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  };
  const write = (key: string, value: unknown) => storage.setItem(PREFIX + key, JSON.stringify(value));
  const saves = (): StoredSave[] =>
    [0, 1, 2, 3, 4].map((slot) => read<StoredSave>(`save:${slot}`)).filter((s): s is StoredSave => s !== null);

  let declared: Promise<Declared> | undefined;
  const declaration = (): Promise<Declared> =>
    (declared ??= (async () => {
      let value: unknown = options.game;
      if (value === undefined) {
        const fetched = (await fetchDeclaration()) as { value?: unknown; refused?: string } | null;
        if (fetched?.refused !== undefined) return refuse(fetched.refused);
        value = fetched?.value ?? null;
      }
      if (value === null) return { game: null, refused: null };
      const problem = declarationProblem(value);
      return problem === null ? { game: value as GameDeclaration, refused: null } : refuse(problem);
    })());
  const refuse = (reason: string): Declared => {
    console.warn(`[mioti mock] MIOTI would refuse this mioti.json: ${reason}. Stats are off until it's fixed.`);
    return { game: null, refused: reason };
  };

  // Aggregates the mock picked for stats mioti.json doesn't declare, and the stats it warned about.
  const discovered = new Map<string, StatAggregate>();
  const aggregateOf = (game: GameDeclaration | null, id: string) => game?.stats?.[id]?.aggregate ?? discovered.get(id);

  const statsResult = (stored: StoredStats): StatsResult => ({
    stats: Object.fromEntries(
      Object.entries(stored.values).map(([id, value]) =>
        [id, id in stored.current ? { value, current: stored.current[id]! } : { value }]),
    ),
  });

  const reportStats = async (report: Record<string, number | boolean>): Promise<StatsResult> => {
    const { game, refused } = await declaration();
    if (refused !== null) throw new MiotiError('invalid', `mioti.json is refused: ${refused}`);
    // Check the whole report before changing anything, as the platform does.
    const plan: [string, StatAggregate, number | boolean][] = [];
    for (const [id, v] of Object.entries(report)) {
      const declaredStat = game?.stats?.[id];
      let aggregate = aggregateOf(game, id);
      if (aggregate === undefined) {
        aggregate = typeof v === 'boolean' ? 'streak' : 'sum';
        discovered.set(id, aggregate);
        console.warn(
          `[mioti mock] "${id}" isn't declared in mioti.json. MIOTI refuses undeclared stats; the mock counts it as a ${aggregate}. ` +
            `Add it to "stats" in mioti.json (aggregates: sum, max, min, last, streak):\n` +
            `  ${JSON.stringify(id)}: { "aggregate": "${aggregate}" }`,
        );
      }
      if (aggregate === 'streak' && typeof v !== 'boolean') throw new MiotiError('invalid', `${id} is a streak stat: report true or false.`);
      if (aggregate !== 'streak' && typeof v !== 'number') throw new MiotiError('invalid', `${id} is a ${aggregate} stat: report a whole number.`);
      const max = declaredStat?.maximum ?? MAX_SCORE;
      if (typeof v === 'number' && v > max) throw new MiotiError('invalid', `${id} is at most ${max} per report.`);
      plan.push([id, aggregate, v]);
    }
    const stored = read<StoredStats>('stats') ?? { values: {}, current: {} };
    const { values, current } = stored;
    for (const [id, aggregate, v] of plan) {
      const old = values[id];
      if (aggregate === 'streak') {
        const run = v ? (current[id] ?? 0) + 1 : 0;
        current[id] = run;
        values[id] = Math.max(old ?? 0, run);
      } else {
        const n = v as number;
        values[id] = aggregate === 'sum' ? Math.min((old ?? 0) + n, MAX_SCORE)
          : aggregate === 'max' ? Math.max(old ?? n, n)
          : aggregate === 'min' ? Math.min(old ?? n, n)
          : n;
      }
    }
    write('stats', stored);
    for (const board of game?.boards ?? []) {
      if (!(board.stat in report)) continue;
      const lower = game!.stats![board.stat]!.aggregate === 'min';
      const value = values[board.stat]!;
      const entries = read<LeaderboardEntry[]>(`board:${board.id}`) ?? [];
      const mine = entries.find((e) => e.displayName === ME);
      const others = entries.filter((e) => e !== mine);
      // Higher-first boards list a player once the value is above 0; lower-first ones after the first report.
      const listed = lower || value > 0;
      const entry = mine && mine.score === value ? mine : { rank: 0, displayName: ME, score: value, achievedAt: new Date().toISOString() };
      write(`board:${board.id}`, rank(listed ? [...others, entry] : others, lower));
    }
    return statsResult(stored);
  };

  return async function handle<T extends RequestType>(
    type: T,
    payload: Requests[T]['payload'],
  ): Promise<Requests[T]['result']> {
    const p = payload as Record<string, unknown>;
    switch (type) {
      case 'ready':
        return { protocol: 1, signedIn: true, player: { displayName: ME }, input: inputHint() } as Requests[T]['result'];
      case 'input.mode':
      case 'multiplayer.share':
        return null as Requests[T]['result'];
      case 'multiplayer.inviteLink':
        return { url: null } as Requests[T]['result'];
      case 'player':
        return { displayName: ME } as Requests[T]['result'];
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
        const fed = (await declaration()).game?.boards?.find((b) => b.id === board);
        if (fed) throw new MiotiError('invalid', `${board} is fed by the stat ${fed.stat}; report stats instead.`);
        const entries = read<LeaderboardEntry[]>(`board:${board}`) ?? [];
        const mine = entries.find((e) => e.displayName === ME);
        if (mine && mine.score >= score) return { bestScore: mine.score, isNewBest: false } as Requests[T]['result'];
        const others = entries.filter((e) => e !== mine);
        write(`board:${board}`, rank([...others, { rank: 0, displayName: ME, score, achievedAt: new Date().toISOString() }], false));
        return { bestScore: score, isNewBest: true } as Requests[T]['result'];
      }
      case 'leaderboard': {
        const { board, limit } = p as Requests['leaderboard']['payload'];
        await declaration();
        return (read<LeaderboardEntry[]>(`board:${board}`) ?? []).slice(0, limit) as Requests[T]['result'];
      }
      case 'stats.report':
        return reportStats((p as Requests['stats.report']['payload']).stats) as Promise<Requests[T]['result']>;
      case 'stats.get': {
        const { refused } = await declaration();
        if (refused !== null) throw new MiotiError('invalid', `mioti.json is refused: ${refused}`);
        return statsResult(read<StoredStats>('stats') ?? { values: {}, current: {} }) as Requests[T]['result'];
      }
      case 'stats.reportRoom':
        throw new MiotiError('not_supported', 'Room results are not supported yet.');
    }
    throw new MiotiError('invalid', 'Unknown request.');
  };
}
