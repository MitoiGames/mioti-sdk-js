# MIOTI Games browser SDK

Cloud saves, scores, leaderboards and multiplayer rooms for HTML5 games on MIOTI Games. It has no
runtime dependencies, is about 3 KB gzipped, and talks to the MIOTI Play Shell over `postMessage`.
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
`unauthenticated` (guests can't submit scores), `quota_exceeded`, `rate_limited`, `too_large`,
`invalid`, `unavailable` or `version_conflict`. Slots are 0 to 4. Board names match
`^[a-z0-9-]{1,32}$`.

**Mock mode.** Opened outside the Play Shell, or with `?mioti-mock=1` in the URL, the SDK keeps saves
and a leaderboard in `localStorage`, so you can build without the platform. `getMioti().mode` tells
you which mode is running.

**Multiplayer.** `multiplayer.js` adds rooms over WebRTC for signed-in players, with a reliable
channel and a fast one, and JSON or binary messages. See [MULTIPLAYER.md](MULTIPLAYER.md).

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
