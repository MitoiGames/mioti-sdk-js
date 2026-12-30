# Protocol 1 schema changelog

Revisions within protocol 1 only add: new message types, new optional fields, new error codes. Anything
that would reject a message protocol 1 accepts needs protocol 2.

## 1.6.0

A room with `controls: true` accepts `kick` and `relay`. A relay reply contains an
ICE list and its minimum remaining lifetime in seconds. Existing direct paths stay available.

## 1.5.0

Build capabilities in the game file. `mioti.json` may carry `capabilities`, which the upload scanner
validates and grants to that exact build. The first capability is `online_multiplayer`, with
`protocol` 1 and `max_players` 4 or 6. `stats` is no longer required when at least one capability is
requested. Every file 1.4.0 accepted is still accepted, except that `capabilities`, which earlier
revisions ignored as an unknown top-level field, now has a defined shape.

## 1.4.0

Named matchmaking queues: queued room creation carries `queue`, public `true` and a 2- or 4-seat
`capacity`; discovery can name the same queue. Queued rooms lock automatically at capacity and the
room service sends `full` to every member. Unnamed discovery and legacy 4/6-seat custom rooms remain
valid.

## 1.3.0

Stats and declared leaderboards. The game file, `mioti.json` at the root of a build, is described by
the new [`game.schema.json`](game.schema.json): 1 to 16 stats, each with an aggregate (`sum`, `max`,
`min`, `last`, `streak`) and an optional `maximum`, and up to 8 boards that each show one stat, with
a title and a format (`number` or `duration`). Its rules across fields are stated as
`x-mioti-maxFileBytes`, `x-mioti-boardStatsDeclared` and `x-mioti-uniqueKeys`.

Bridge requests `stats.report` (what happened in a match, which the platform adds up as the live
build declares), `stats.get` (the player's own stats) and `stats.reportRoom` (a room host's results
per seat, which always fails with `not_supported` for now, so it has no result yet). New bridge error
code `not_supported`. Stats from a session that opened a room get `invalid`, as scores do. `score` answers
`invalid` for a board a declared stat feeds, and boards fed by a `min` stat rank lowest first.

Public route `GET /public/v1/leaderboards/{game}`: every declared board of the live build, in order,
with its title, format, order and top entries.

## 1.2.0

Bridge requests `multiplayer.share` (the shell leaves fullscreen and opens its Invite panel),
`multiplayer.inviteLink` (the invite link, built by the shell) and `input.mode` (what the player is
using, at most four a second). `ready` may include `input`, the shell's hint about the device.

Room service message `roster`: sent to every member when someone is admitted, leaves or drops, with
each connected seat's ID and display name, host first. Older services never send it, and older
clients ignore it.

## 1.1.0

`multiplayer.config`'s `signalingUrl` may also be `ws://` on loopback (`127.0.0.1`, `localhost`,
`[::1]`), for local test servers such as `mioti preview`. MIOTI itself still answers with `wss://`.

## 1.0.0

First written description of protocol 1 as the Play Shell, the room service and the Play API behave
today: bridge requests and replies, the `init` handshake, room service messages, and the public
leaderboard API. Room codes from players (`roomCodeInput`) ignore case and surrounding spaces. `multiplayer.config` is for signed-in players and fails with `unauthenticated` for guests.

A revision is released with the first SDK release that carries it. Until then it can still change.
