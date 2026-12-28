# Changelog

This project follows [semantic versioning](https://semver.org). The protocol schema has its own
changelog in [`schema/v1/CHANGELOG.md`](schema/v1/CHANGELOG.md).

## 0.6.0

- `mioti.json` can request platform capabilities. `capabilities.online_multiplayer` takes
  `{ "protocol": 1, "max_players": 4 | 6 }`. Requests aren't permissions: MIOTI's upload scanner
  validates them and grants them to that exact build. Without the grant the platform refuses
  multiplayer and room tickets, and the Play Shell offers no cheating report.
- A `mioti.json` with only capabilities no longer needs `stats`.
- `GameCapabilities` is exported, and `GameDeclaration.stats` is optional. Mock mode checks
  capability requests with the same rules.
- Protocol schema revision 1.5.0.

## 0.5.0

- Named matchmaking queues for public rooms. `createRoom({publicRoom:true, queue, capacity})` opens a
  2- or 4-seat queued room; `quickJoin({queue})` discovers only that exact game, build and queue.
  Queued rooms lock at capacity and report `full`. Legacy unnamed discovery and 4/6-seat custom
  rooms remain compatible.
- Protocol schema revision 1.4.0.

## 0.4.0

- Stats and declared leaderboards. `reportStats(stats)` reports what happened in a match and
  resolves to `{ stats }`, every stat the player has a value for (`{ value, current? }`).
  `getStats()` reads them. `reportRoomResult(results)` sends a room host's results per seat
  (`stats.reportRoom`) and fails with `not_supported` until the platform supports it. All three are
  in `callJson` too.
- `mioti.json`, the game file that declares stats and boards, is described by
  `schema/v1/game.schema.json`, and its type is exported as `GameDeclaration`.
- Mock mode keeps stats in `localStorage`, applies each aggregate, moves declared boards (lowest
  first for `min` stats), and refuses `submitScore` to a declared board. It reads `mioti.json` next to
  the page once, or takes it as `createMock({ game })`. Undeclared stats are accepted with a console
  warning, once per stat, that shows a declaration to paste.
- Error code `not_supported` reaches the game as it is. Earlier versions turned unknown codes into
  `unavailable`.
- Protocol schema revision 1.3.0, which adds all of the above and the public route
  `GET /public/v1/leaderboards/{game}`.

## 0.3.1

- First public release. Release assets now carry GitHub build provenance attestations; check one with `gh attestation verify <file> -R MitoiGames/mioti-sdk-js`. No code changes.

## 0.3.0

- Rooms: `room.roster`, who is in the room as `[{id, name}]`, and the `onRoster` option, from the
  room service's new `roster` message. Empty on services that don't send it yet.
- Rooms: `room.share()` opens the Play Shell's Invite panel, leaving fullscreen first, and
  `room.inviteLink()` returns the link (`multiplayerShare`, `multiplayerInviteLink`).
- `setInputMode(mode)` tells the platform what the player is using, and `ready()` may include
  `input`, the shell's hint about the device. Mock mode reads the hint from the page.
- Protocol schema revision 1.2.0, which adds all of the above.

## 0.2.0

- Rooms: a second data channel per peer, `fast`, unordered with no retransmits, for snapshots and
  inputs. `send` and `broadcast` take `{channel: 'fast'}`, and `onMessage` gets `{channel}`. Under
  load, `fast` drops a message instead of queuing it. `game`, reliable and ordered, stays the
  default.
- Rooms: binary messages. `send` and `broadcast` take an `ArrayBuffer` or a typed array, which
  arrives as an `ArrayBuffer`. The 16 KiB limit applies to both kinds.
- Rooms: signaling over `ws://` is allowed on loopback only, for local test servers. Protocol schema
  revision 1.1.0 says so.
- `mioti-sdk-engine.iife.js`: the SDK and rooms as one classic script for engine wrappers, with a
  string-only rooms interface (`Mioti.rooms`) that moves a whole frame's messages in one call each
  way.

## 0.1.0

First release from this repository.

- `mioti-sdk.js` (ES module) and `mioti-sdk.iife.js` (classic script, global `Mioti`): `ready`,
  `player`, `save`, `load`, `listSaves`, `deleteSave`, `submitScore`, `getLeaderboard`, and
  `multiplayerConfig` and `multiplayerInvite` for the multiplayer module. Saves take a string or an
  `ArrayBuffer`, up to 5 MB.
- Mock mode when the game isn't in the Play Shell, or with `?mioti-mock=1`: saves and a leaderboard
  in `localStorage`.
- `multiplayer.js`: rooms of four players (six with `maxPlayers: 6`), one of them the host, over WebRTC. Players must be signed in.
- Protocol 1 schema, revision 1.0.0, with its corpus and the contract tests.
