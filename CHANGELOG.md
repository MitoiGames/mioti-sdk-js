# Changelog

This project follows [semantic versioning](https://semver.org). The protocol schema has its own
changelog in [`schema/v1/CHANGELOG.md`](schema/v1/CHANGELOG.md).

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
