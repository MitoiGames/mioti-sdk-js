# MIOTI multiplayer rooms

**One host + up to three guests.** The host simulates the game. MIOTI finds rooms, negotiates WebRTC and supplies temporary TURN relay access. Players use their browsers and must be signed in to MIOTI. Declare online_multiplayer in mioti.json and confirm the grant in Studio. Never bundle account details or an API key.

**Signed-in players only.** For a guest, `multiplayerConfig()`, and with it `createRoom`, `joinRoom` and `quickJoin`, fails with `unauthenticated`, and the player shows its sign-in prompt. Offer local play meanwhile. `invitedRoom()` still works for guests, so keep an incoming code and join once the player has signed in.

To try it, publish a game that uses the module and open it in two signed-in browsers: host in one and join with its seven-character code in the other.

## Add it to a game

1. Copy `mioti-sdk.js` and `multiplayer.js` from a release (or `dist/` after `npm run build`) into your web export beside `index.html`. Include your game logic as an ES module, for example `<script type="module" src="./game.js"></script>`. Use the included SDK version in place of any older copy.
2. Start networking only after a player chooses multiplayer. For single-player keep your existing game loop, saves and score handling.
3. Include these files in your normal game ZIP. Put `index.html` at the root. No server dependencies belong in the ZIP. Upload it as usual and test it in the MIOTI Play Shell. Direct local previews have no room service.

```js
import {createRoom, joinRoom, findRoom} from './multiplayer.js';

let room;
const options = {
  onPeer(id, online) {
    // Send a full state snapshot to new or returning guests.
    if (room?.isHost && online) room.send(id, {state: snapshot()});
  },
  onMessage(id, msg) {
    if (room.isHost) {
      // Check legal actions, ownership and rate limits in your own game.
      if (validInput(id, msg)) applyInput(id, msg);
    } else if (id === 'host' && msg?.state) {
      drawSnapshot(msg.state);
    }
  },
  onStatus(status) { console.log(status); }
};

async function start(mode, code) {
  try {
    if (mode === 'host') room = await createRoom(options);
    if (mode === 'join') room = await joinRoom(code, options);
    if (mode === 'find') room = await findRoom(options);
    showRoomCode(room.code);
  } catch (error) {
    showError(error.message);
  }
}

// From your own simulation tick, e.g. 10 to 30 times per second. Snapshots go on the fast
// channel: a lost one is replaced by the next, instead of holding it up.
function tick() {
  if (!room?.isHost) return;
  simulate();
  room.broadcast({state: snapshot()}, {channel: 'fast'});
}

// From guest input
function move(direction) {
  if (room && !room.isHost) room.send('host', {direction});
}
```

Replace the game-specific functions in the snippet with your own.

## Connection and cost behavior

Gameplay travels over WebRTC. Keep simulation and rendering local and send only changes that matter to other players. For frequent snapshots, send the newest state at a bounded rate and skip unchanged updates. Never resend a backlog after congestion. Send a full snapshot when a guest joins or returns.

The host first tries a direct connection for each guest. After 4.5 seconds without an open data channel, the host retries that guest once with TURN available. Other guests keep playing. A relay can add latency and usage charges. `relayOnly:true` skips the direct attempt for that player.

A private room checks in every four minutes per player. Public hosts check in every 90 seconds to return expired seats to discovery. Guests use the four-minute interval in both cases. The SDK also checks the socket when the browser comes back online. If signaling works but a guest still has no working data channel after 25 seconds, the guest retries once. A second failure reports `negotiation_failed` and closes the guest session. Offer a manual retry or local play. Call `room.close()` when leaving multiplayer, including on return to the title screen.

Existing game builds retain their bundled JavaScript. To adopt these changes, replace the two SDK files in your next normal release. The bridge stays on protocol v1.

## Room controls

- `createRoom({...options, publicRoom:true})` opts into legacy unnamed discovery. Default rooms are code-only. Set `maxPlayers: 6` for a six-seat custom room; the legacy default is four.
- Named matchmaking uses `createRoom({publicRoom:true, queue:'casual-1v1', capacity:2})` and `quickJoin({queue:'casual-1v1'})` (also `findRoom`). Queue names match `^[a-z0-9-]{1,32}$`; capacity is 2 or 4. Discovery is exact by game, build and queue. At capacity the service locks the room and `onStatus('full')` fires for every member. Discovery may lag briefly. Custom rooms should stay private rather than sharing a matchmaking queue.
- `room.id` is `host` or an opaque guest ID. `room.peers` lists connected IDs. Only the host connects to all guests. Guests can send to the host only.
- `room.send(id, message)` returns false if disconnected, congested or over 16 KiB. `room.broadcast(message)` sends to connected peers, encoding once. A message is any JSON value, or binary: an `ArrayBuffer` or a typed array, which arrives as an `ArrayBuffer`.
- Each peer has two channels. `game`, the default, is reliable and ordered: use it for events that must arrive, such as hits, chat and round results. `fast` is unordered and never retransmits: use it for snapshots and inputs where only the newest one matters. Pass `{channel: 'fast'}` as the last argument to `send` or `broadcast`. Under load, `fast` drops the message (and `send` returns false) instead of queuing it. `onMessage(id, message, {channel})` says which channel a message came on.
- `room.roster` lists who is in the room, host first: `[{id, name}]`, where `name` is the player's display name, as on leaderboards. `onRoster(roster)` is called whenever it changes. Names aren't unique and aren't account identifiers; use `id` to tell players apart. Every member is signed in.
- `room.lock(true)` and `room.lock(false)` control new arrivals. `room.close()` leaves. If the host leaves the room closes. There is no host migration.
- Brief disconnects reconnect automatically in the same page. A seat is held for 45 seconds. `room.reconnect()` retries manually. A reload loses the in-memory reconnect secret. Rooms last up to two hours.
- Use `relayOnly:true` for relay testing or if players should not share direct ICE addresses. Normal play permits direct WebRTC and relay fallback. `await room.transport(id)` reports the selected local candidate type.
- Handle `full`, `locked`, `not_found`, `host_away`, `duplicate`, `resume_denied` and connection errors. Offer a retry or local play. Do not retry a consumed ticket.
- **Unranked.** Keep points in the host simulation. Entering multiplayer disables ranked submissions for that play session. Start a fresh signed-in launch to resume ranked single-player. Never trust peer scores, HTML or identity claims.

## Custom integrations

The module calls `multiplayerConfig()` in `mioti-sdk.js`. Protocol v1 sends `{mioti:1,id,type:"multiplayer.config",payload:{version:1}}` through the existing parent bridge. The result contains only `signalingUrl`, `ticket` and `iceServers`. Do not log or persist tickets, reconnect secrets or ICE credentials. The ticket expires in 60 seconds and is consumed on first use.

Send JSON over WSS. The first frame is `create` (with `maxPlayers:6` for six seats) or `join`, with the ticket; then, on supported servers, `kick` and `relay` alongside `signal`, `lock`, `leave` and `ping`. The server answers `room`, `relay`, `guest`, `signal`, `lock`, `pong`, `left`, `closed` or `error`. Reconnect with a fresh ticket, the same code and the last resume value. The SDK handles all of this for you. Every message, field, limit and error code is in the [protocol schema](schema/README.md): [`rooms.schema.json`](schema/v1/rooms.schema.json) for the socket and [`bridge.schema.json`](schema/v1/bridge.schema.json) for `multiplayer.config`.

### Room links and QR codes
Bundle both JS files from the same release. Hosting shows **Invite** in the Play bar.
From inside the game, even in fullscreen, the host can call `await room.share()`: the Play Shell
leaves fullscreen and opens the same panel. `await room.inviteLink()` returns the link itself,
built by the shell, to copy or show in your own lobby. Neither lets the game choose the link. The QR is generated locally. The link contains only
the game path and a seven-character room code in the fragment. Anyone with it
can request entry while the room is open. Normal access, build, lock and capacity
checks still apply. The game must explicitly handle incoming invites:

```js
import { invitedRoom, joinRoom } from './multiplayer.js';
const code = await invitedRoom();
if (code) roomInput.value = code;
joinButton.onclick = () => joinRoom(roomInput.value, options);
```

No connection is opened by reading a link. Continue to support manual codes.

## Room controls and connection details

Use `room.kick(seat.id)` on the host. A true result means the request was sent.
Watch the roster for confirmation. Removal blocks that account in this room for five minutes.
Use `await room.connection(id)` for an on-demand {path, ms} sample or null. The path
is direct, relay or unknown. The RTT may be unavailable. Never use these hints to score a game.
The Player menu can request these details for a single room. No network addresses are shared.

Update the browser bundle and multiplayer module together. The new service issues STUN-only
tickets and releases temporary TURN details only to connected seats with a live counterpart.
The module checks for room controls before using this path. Old modules need updating on
networks requiring a relay. Engine wrappers require a separately released, pinned SDK bundle.
