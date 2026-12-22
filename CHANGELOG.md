# Changelog

This project follows [semantic versioning](https://semver.org). The protocol schema has its own
changelog in [`schema/v1/CHANGELOG.md`](schema/v1/CHANGELOG.md).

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
