# Protocol 1 schema changelog

Revisions within protocol 1 only add: new message types, new optional fields, new error codes. Anything
that would reject a message protocol 1 accepts needs protocol 2.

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
