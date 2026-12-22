# Protocol 1 schema changelog

Revisions within protocol 1 only add: new message types, new optional fields, new error codes. Anything
that would reject a message protocol 1 accepts needs protocol 2.

## 1.1.0

`multiplayer.config`'s `signalingUrl` may also be `ws://` on loopback (`127.0.0.1`, `localhost`,
`[::1]`), for local test servers such as `mioti preview`. MIOTI itself still answers with `wss://`.

## 1.0.0

First written description of protocol 1 as the Play Shell, the room service and the Play API behave
today: bridge requests and replies, the `init` handshake, room service messages, and the public
leaderboard API. Room codes from players (`roomCodeInput`) ignore case and surrounding spaces. `multiplayer.config` is for signed-in players and fails with `unauthenticated` for guests.

A revision is released with the first SDK release that carries it. Until then it can still change.
