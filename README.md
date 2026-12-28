# MIOTI Games browser SDK

Cloud saves, stats, scores, leaderboards and multiplayer rooms for HTML5 games on MIOTI Games. It has
no runtime dependencies, is about 6 KB gzipped, and talks to the MIOTI Play Shell over `postMessage`.
Your game holds no API key, account details or server address.

The Godot addon ([`mioti-godot`](https://github.com/MitoiGames/mioti-godot)) embeds this SDK, pinned
by version and checksum.

## Install

Download `mioti-sdk.js` (ES module) or `mioti-sdk.iife.js` (classic script that defines the global
`Mioti`) from a [release](https://github.com/MitoiGames/mioti-sdk-js/releases), check it against
`SHA256SUMS`, and put it in your game next to `index.html`. Games must bundle every file: don't load
the SDK from a CDN.

## Use

```js
import * as Mioti from './mioti-sdk.js';

const { signedIn, player } = await Mioti.ready();
await Mioti.save(0, JSON.stringify(state));        // a string or an ArrayBuffer, up to 5 MB
const saved = await Mioti.load(0);                 // null, or { meta, data }
await Mioti.submitScore('main', 1200);             // { bestScore, isNewBest }
const top = await Mioti.getLeaderboard('main', { limit: 10 });
```

Every call returns a promise. A failed call rejects with a `MiotiError` whose `code` is one of
`unauthenticated` (guests can't submit scores or stats), `quota_exceeded`, `rate_limited`,
`too_large`, `invalid`, `unavailable`, `version_conflict` or `not_supported`. Slots are 0
to 4. Board names and stat IDs match `^[a-z0-9-]{1,32}$`.

**Mock mode.** Opened outside the Play Shell, or with `?mioti-mock=1` in the URL, the SDK keeps saves,
stats and leaderboards in `localStorage`, so you can build without the platform. `getMioti().mode`
tells you which mode is running.

## Build capabilities

Request the platform features your build uses in `mioti.json`, next to `index.html`:

```json
{
  "mioti": 1,
  "capabilities": {
    "online_multiplayer": { "protocol": 1, "max_players": 6 }
  }
}
```

- `online_multiplayer`: MIOTI rooms. `protocol` is `1`; `max_players` is `4` or `6` and caps every
  room the build creates.
- Requests aren't permissions. MIOTI's upload scanner validates them and grants them to that exact
  build. A build with an invalid or unknown request is rejected. Changing a request needs a new build,
  and listing tags never grant a capability.
- Without the grant, `createRoom`, `joinRoom` and `quickJoin` fail, and the Play Shell offers no
  cheating report. `mioti check` validates the request before upload.
- A file with capabilities doesn't need `stats`. Add `stats` and `boards` as below when the game reports
  them.

## Stats and leaderboards

Your game says what happened in a match. MIOTI adds it up and keeps the boards. Declare the stats and
boards in `mioti.json`, next to `index.html` at the root of your build:

```json
{
  "mioti": 1,
  "stats": {
    "kills":      { "aggregate": "sum", "maximum": 40 },
    "exfils":     { "aggregate": "sum", "maximum": 10 },
    "rounds-won": { "aggregate": "sum", "maximum": 10 },
    "match-won":  { "aggregate": "streak" },
    "fastest-exfil-ms": { "aggregate": "min", "maximum": 600000 }
  },
  "boards": [
    { "id": "rounds-won", "stat": "rounds-won", "title": "Rounds won" },
    { "id": "win-streak", "stat": "match-won", "title": "Best win streak" },
    { "id": "kills", "stat": "kills", "title": "Kills" },
    { "id": "fastest-exfil", "stat": "fastest-exfil-ms", "title": "Fastest exfil", "format": "duration" }
  ]
}
```

- `stats`: 1 to 16 stats. Each has an `aggregate`, and optionally a `maximum`, the largest value one
  report may carry (not on `streak`).

  | Aggregate | Report | The stored value becomes | Board order |
  | --- | --- | --- | --- |
  | `sum` | integer ≥ 0 | old + reported | highest first |
  | `max` | integer ≥ 0 | the larger of old and reported | highest first |
  | `min` | integer ≥ 0 | the smaller of old and reported | lowest first |
  | `last` | integer ≥ 0 | reported | highest first |
  | `streak` | `true` or `false` | the longest run of `true` | highest first |

- `boards`: up to 8, in the order the store page shows them. Each shows one stat, and a stat feeds at
  most one board. `title` is 1 to 40 characters. `format` is `number` (the default) or `duration`
  (milliseconds).
- A stat's aggregate can't change in a later build: use a new stat ID. A stat a build leaves out keeps
  its data.
- At most 16 KiB. `mioti check` checks the file, and `mioti pack` puts it in the ZIP. A build whose
  `mioti.json` is refused still publishes, with stats off: every stats call fails with `invalid` and
  the reason. A file with only capabilities has no stats. The exact format is [`schema/v1/game.schema.json`](schema/v1/game.schema.json).

```js
const { stats } = await Mioti.reportStats({ kills: 7, 'rounds-won': 2, 'match-won': true });
// stats: { kills: { value: 47 }, 'rounds-won': { value: 9 }, 'match-won': { value: 3, current: 1 }, … }
const mine = await Mioti.getStats();               // the same shape
const top = await Mioti.getLeaderboard('kills');   // declared boards work with getLeaderboard
```

- `reportStats(stats)` takes 1 to 16 stats: an integer from 0 to 2^53 - 1, or a boolean for `streak`
  stats. MIOTI refuses the whole report with `invalid` if any stat isn't declared, has the wrong type
  or is over its `maximum`. It resolves to `{ stats }`, every stat the player has a value for, each
  `{ value }`, with `current` (the current run) on `streak` stats. Guests get `unauthenticated`, and
  a session that opened a room gets `invalid`, as for scores. Stats are off in private tests.
- `getStats()` resolves to the same `{ stats }`.
- `reportRoomResult(results)` is for a room host when a match ends, with each seat's stats:
  `[{ seat: 'host', stats: { kills: 3 } }, …]`. It always fails with `not_supported` for now.
- `submitScore` still works for boards no stat feeds. For a declared board it fails with `invalid`.

**Stats in mock mode.** The mock reads `mioti.json` next to the page once, or takes it as an option:
`createMock({ game: declaration })`. It applies the aggregates, moves the declared boards and refuses
what MIOTI would refuse. A stat that isn't declared is still accepted, counted as a `sum` (a `streak`
for booleans), and the console shows, once per stat, a declaration to paste into `mioti.json`. That
way you can report first and declare after. MIOTI itself never accepts undeclared stats.

**Multiplayer.** `multiplayer.js` adds rooms over WebRTC for signed-in players, with a reliable
channel and a fast one, and JSON or binary messages. Named 2/4-player matchmaking queues isolate
`quickJoin({queue})` by exact game and build; private custom rooms remain code-only. See
[MULTIPLAYER.md](MULTIPLAYER.md).

**Input.** `ready()` includes `input`, the shell's hint about the device (`touch`, `pointer`,
`gamepads`), so the first screen can show the right prompts. Call `setInputMode('kbm' | 'gamepad' |
'touch')` when the player switches: the shell fades its own fullscreen controls for gamepad and
touch players. At most four calls a second.

**Engines.** `mioti-sdk-engine.iife.js` holds the SDK and rooms in one classic script, with a
string-only interface (`Mioti.callJson`, `Mioti.rooms`) for engine wrappers such as the Godot
addon.

**Existing localStorage saves.** [`examples/local-saves/`](examples/local-saves) moves a game that
already saves to `localStorage` onto cloud saves without changing the game.

## Protocol

[`schema/`](schema/README.md) describes every message between a game and MIOTI as JSON Schema, with
an example corpus. Read it if you write your own client or port the SDK to another engine.

## Develop

```sh
npm ci
npm run typecheck
npm test
npm run build   # dist/, with SHA256SUMS
```

## Releases

Releases are built by GitHub Actions from a signed `v*` tag on `main`, with `SHA256SUMS` and GitHub
artifact attestations. [SECURITY.md](SECURITY.md) shows how to verify one, and how to report a
vulnerability. Changes are in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
