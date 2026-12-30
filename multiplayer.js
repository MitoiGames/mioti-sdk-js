// Optional ES module. Copy next to mioti-sdk.js. One host, up to three guests (five with maxPlayers: 6).
// All peer inputs are untrusted. Only the host should advance the game simulation.
//
// Each peer has two data channels: `game`, reliable and ordered (the default), and `fast`,
// unordered with no retransmits, for snapshots and inputs where only the newest one matters.
// Messages are JSON values or binary (an ArrayBuffer or a typed array), up to 16 KiB either way.
import * as sdk from './mioti-sdk.js';
const { multiplayerConfig } = sdk;
export const invitedRoom = async () => (await sdk.multiplayerInvite?.().catch(() => null))?.code ?? null;
const displayInvite = code => sdk.multiplayerInvite?.(code).catch(() => {});

const MAX_MESSAGE = 16384;
const CHANNELS = ['game', 'fast'];
const encoder = new TextEncoder();
function fits(data) {
  if (data instanceof ArrayBuffer) return data.byteLength <= MAX_MESSAGE;
  return typeof data === 'string' && data.length <= MAX_MESSAGE && encoder.encode(data).length <= MAX_MESSAGE;
}
// The reliable channel queues up to 64 KiB. The fast channel drops instead: a late snapshot is
// worse than none.
function writable(channel, fast) {
  return channel?.readyState === 'open' && channel.bufferedAmount <= (fast ? MAX_MESSAGE : 65536);
}
// What a channel sends for a message: binary as is, anything else as JSON. Null if too large.
function encode(message) {
  let data = message;
  if (ArrayBuffer.isView(message)) data = message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength);
  else if (!(message instanceof ArrayBuffer)) data = JSON.stringify(message);
  return fits(data) ? data : null;
}
// A roster from the room service, checked: up to six seats, each an ID and a display name.
function readRoster(seats) {
  if (!Array.isArray(seats) || seats.length > 6) return null;
  const valid = seats.every(s => s && typeof s.id === 'string' && s.id.length >= 1 && s.id.length <= 12
    && typeof s.name === 'string' && s.name.length >= 1 && s.name.length <= 64);
  return valid ? seats.map(({id, name}) => ({id, name})) : null;
}
function channelOf(options) {
  const channel = options?.channel ?? 'game';
  if (!CHANNELS.includes(channel)) throw new Error('channel must be "game" or "fast".');
  return channel;
}
// Loopback signaling is for local test servers, such as `mioti preview --players`.
const secure = url => url.startsWith('wss://') || /^ws:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(url);

export async function openRoom(options = {}) {
  const { code, discover = false, publicRoom = false, maxPlayers = 4, queue, capacity, relayOnly = false,
    onMessage = () => {}, onPeer = () => {}, onStatus = () => {}, onRoster = () => {} } = options;
  const creating = code === undefined && !discover;
  const queued = queue !== undefined;
  if (queued && (typeof queue !== 'string' || !/^[a-z0-9-]{1,32}$/.test(queue)))
    throw new Error('queue must match ^[a-z0-9-]{1,32}$.');
  if (queued && creating && (publicRoom !== true || ![2, 4].includes(capacity) || Object.hasOwn(options, 'maxPlayers')))
    throw new Error('a queued room must be public with capacity 2 or 4, and no maxPlayers.');
  if (queued && !creating && !discover)
    throw new Error('queue is only valid for discovery or queued room creation.');
  const peers = new Map();
  let socket, resume, closed = false, retry = 0, ping, pongDeadline, reconnectTimer;
  let roomCode = code?.trim().toUpperCase(), playerId, locked = false;
  let guestTimeout, guestFailures = 0, roster = [];
  const sendSignal = m => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m));
  };
  function drop(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    clearTimeout(peer.fallback);
    peer.pc.close();
    if (peer.open) onPeer(id, false);
  }
  let controls = false, detach, resumeBy = 0;
  const room = {
    get code() { return roomCode; },
    get id() { return playerId; },
    get isHost() { return playerId === 'host'; },
    get locked() { return locked; },
    get peers() { return [...peers.keys()].filter(id => peers.get(id).open); },
    /** Who is in the room, host first: `[{id, name}]`, from the room service. Empty until it sends one. */
    get roster() { return roster.map(seat => ({...seat})); },
    send(id, message, options) {
      const name = channelOf(options);
      const peer = peers.get(id);
      const ch = peer?.open ? peer[name] : undefined;
      if (!writable(ch, name === 'fast')) return false;
      const data = encode(message);
      if (data === null) return false;
      ch.send(data);
      return true;
    },
    broadcast(message, options) {
      const name = channelOf(options);
      // Encode a simulation update once, regardless of room size.
      let data;
      for (const peer of peers.values()) {
        if (!peer.open || !writable(peer[name], name === 'fast')) continue;
        if (data === undefined) {
          data = encode(message);
          if (data === null) return;
        }
        peer[name].send(data);
      }
    },
    /** Host only: the shell leaves fullscreen and opens its Invite panel (link and QR code). */
    share() {
      if (!room.isHost) return Promise.reject(new Error('Only the host can share a room.'));
      return sdk.multiplayerShare();
    },
    /** Host only: the room's invite link, built by the shell, or null. */
    inviteLink() {
      if (!room.isHost) return Promise.resolve(null);
      return sdk.multiplayerInviteLink();
    },
    lock(value = true) {
      if (!room.isHost) throw new Error('Only the host can lock a room.');
      sendSignal({type:'lock', locked:Boolean(value)});
    },
    kick(id) {
      if (!controls || !room.isHost || closed || socket?.readyState !== WebSocket.OPEN ||
          id === 'host' || !roster.some(s => s.id === id)) return false;
      sendSignal({type:'kick', id});
      drop(id);
      return true;
    },
    async connection(id) {
      const peer = peers.get(id);
      if (!peer?.open) return null;
      const stats = await peer.pc.getStats();
      if (peers.get(id) !== peer) return null;
      for (const stat of stats.values()) {
        if (stat.type !== 'transport' || !stat.selectedCandidatePairId) continue;
        const pair = stats.get(stat.selectedCandidatePairId);
        if (!pair) continue;
        const local = stats.get(pair.localCandidateId)?.candidateType;
        const remote = stats.get(pair.remoteCandidateId)?.candidateType;
        return {
          path: local === 'relay' || remote === 'relay' ? 'relay' : local && remote ? 'direct' : 'unknown',
          ms: Number.isFinite(pair.currentRoundTripTime) ? Math.round(pair.currentRoundTripTime * 1000) : null
        };
      }
      return null;
    },
    async transport(id) {
      const stats = await peers.get(id)?.pc.getStats();
      if (!stats) return null;
      for (const s of stats.values()) {
        if (s.type === 'transport' && s.selectedCandidatePairId) {
          const pair = stats.get(s.selectedCandidatePairId);
          return pair ? stats.get(pair.localCandidateId)?.candidateType ?? null : null;
        }
      }
      return null;
    },
    reconnect() { if (!closed) socket?.close(); },
    close() {
      if (closed) return;
      closed = true;
      detach?.();
      if (room.isHost) displayInvite(null);
      stopHeartbeat();
      clearTimeout(reconnectTimer);
      sendSignal({type:'leave'});
      socket?.close();
      for (const id of peers.keys()) drop(id);
      onStatus('closed');
    },
  };

  function guestFailure() {
    if (closed || room.isHost || socket?.readyState !== WebSocket.OPEN) return;
    clearTimeout(guestTimeout);
    // An admitted socket is not proof of a working data channel. Bound retries
    // even when signaling works but this network blocks both WebRTC paths.
    if (++guestFailures > 1) {
      onStatus('negotiation_failed');
      room.close();
    } else room.reconnect();
  }

  function stopHeartbeat() {
    clearTimeout(guestTimeout);
    clearInterval(ping);
    clearTimeout(pongDeadline);
    pongDeadline = undefined;
    globalThis.removeEventListener?.('online', checkSocket);
  }
  function checkSocket() {
    if (closed || socket?.readyState !== WebSocket.OPEN || pongDeadline !== undefined) return;
    sendSignal({type:'ping'});
    pongDeadline = setTimeout(() => room.reconnect(), 15000);
  }

  function peer(id, iceServers, direct) {
    drop(id);
    const pc = new RTCPeerConnection({iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all'});
    const p = {pc, direct, open:false};
    peers.set(id, p);
    function receive(channel, name) {
      channel.binaryType = 'arraybuffer';
      channel.onmessage = e => {
        if (!p.open || peers.get(id) !== p || p[name] !== channel || !fits(e.data)) return;
        let value = e.data;
        if (typeof value === 'string') {
          try { value = JSON.parse(value); } catch { return; }
        }
        onMessage(id, value, {channel: name});
      };
    }
    function attach(channel) {
      if (channel.label === 'fast') {
        if (p.fast || peers.get(id) !== p) return channel.close();
        p.fast = channel;
        receive(channel, 'fast');
        // Losing the fast channel loses only speed: the peer stays on `game`.
        channel.onclose = () => { if (p.fast === channel) p.fast = undefined; };
        return;
      }
      if (p.game || peers.get(id) !== p) return channel.close();
      p.game = channel;
      channel.onopen = () => {
        if (peers.get(id) !== p) return;
        clearTimeout(p.fallback);
        clearTimeout(guestTimeout);
        guestFailures = 0;
        p.open = true;
        onPeer(id, true);
      };
      receive(channel, 'game');
      channel.onclose = () => {
        if (peers.get(id) !== p) return;
        // The host may replace an unfinished direct attempt with a relay offer.
        if (!p.open && p.direct) return;
        drop(id);
        if (!room.isHost) guestFailure();
      };
    }
    if (room.isHost) {
      attach(pc.createDataChannel('game'));
      attach(pc.createDataChannel('fast', {ordered: false, maxRetransmits: 0}));
    } else pc.ondatachannel = e => attach(e.channel);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed' || peers.get(id) !== p) return;
      if (p.direct && !p.open) return; // The host's fallback timer owns this attempt.
      // A failed guest should never tear down other players' connections.
      drop(id);
      if (!room.isHost) guestFailure();
      else onStatus('peer_unavailable');
    };
    return p;
  }

  // Exchange one description per direction instead of forwarding each candidate.
  async function describe(id, p) {
    const {pc, direct} = p;
    const owner = socket;
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== 'complete') await new Promise(resolve => {
      const timer = setTimeout(resolve, direct ? 1200 : 4500);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); }
      };
    });
    if (closed || owner !== socket || peers.get(id) !== p) return;
    const {type, sdp} = pc.localDescription;
    sendSignal({type:'signal', to:id, data:{type, sdp, ...(direct ? {direct:true} : {})}});
  }

  async function connect() {
    const {signalingUrl, ticket, iceServers} = await multiplayerConfig();
    const stun = iceServers.filter(s => typeof s.urls === 'string' && s.urls.startsWith('stun:'));
    let servers = iceServers, until = Date.now() + 180000, refreshing, pending;
    function finishRelay(ice, ttl) {
      if (!pending) return;
      clearTimeout(pending.timer);
      const request = pending;
      pending = undefined;
      if (!Array.isArray(ice) || !Number.isInteger(ttl) || ttl < 1) {
        request.reject(new Error('Relay unavailable'));
        return;
      }
      servers = ice;
      until = request.start + Math.max(0, Math.min(ttl, 300) - 30) * 1000;
      request.resolve(servers);
    }
    async function withRelay() {
      if (Date.now() < until) return servers;
      if (!refreshing) {
        // One request for simultaneous arrivals. Old servers use refresh tickets.
        const request = controls ? new Promise((resolve, reject) => {
          pending = {resolve, reject, start:Date.now(), timer:setTimeout(() => finishRelay(), 6500)};
          sendSignal({type:'relay'});
        }) : multiplayerConfig().then(result => {
          servers = result.iceServers;
          until = Date.now() + 180000;
          return servers;
        });
        refreshing = request.finally(() => { refreshing = undefined; });
      }
      return refreshing;
    }
    if (closed) return;
    if (!secure(signalingUrl)) throw new Error('Secure signaling required.');
    return new Promise((resolve, reject) => {
      const ws = socket = new WebSocket(signalingUrl);
      let admitted = false;
      const arrivals = new Map();
      async function offer(id, direct, fallbackFor) {
        const arrival = arrivals.get(id);
        const previous = peers.get(id);
        const config = direct ? stun : await withRelay();
        if (closed || ws !== socket || ws.readyState !== WebSocket.OPEN || arrivals.get(id) !== arrival || peers.get(id) !== previous) return;
        if (fallbackFor && (fallbackFor.open || fallbackFor !== previous)) return;
        const p = peer(id, config, direct);
        if (direct) {
          // One bounded retry for this guest, with TURN available on both sides.
          p.fallback = setTimeout(() => {
            if (!p.open && peers.get(id) === p)
              offer(id, false, p).catch(() => onStatus('negotiation_failed'));
          }, 4500);
        }
        await describe(id, p);
      }
      const timer = setTimeout(() => ws.close(), resume ? 6500 : 12000);
      ws.onopen = () => sendSignal({
        type:creating ? 'create' : 'join', ticket, code:roomCode, resume, discover, public:publicRoom,
        ...(queue !== undefined ? {queue} : {}),
        ...(creating && queue !== undefined ? {capacity} : {}),
        ...(creating && queue === undefined && maxPlayers === 6 ? {maxPlayers} : {}),
        directFirst:!relayOnly && stun.length > 0
      });
      ws.onmessage = async e => {
        if (closed || ws !== socket || ws.readyState !== WebSocket.OPEN) return;
        try {
          const m = JSON.parse(e.data);
          if (m.type === 'relay' && admitted && controls) {
            finishRelay(m.iceServers, m.ttl);
          } else if (m.type === 'error') {
            if (!admitted) { reject(new Error(m.error)); ws.close(); }
            else {
              onStatus(m.error);
              if (m.error === 'expired' || m.error === 'limited') room.close();
            }
          } else if (m.type === 'room') {
            clearTimeout(timer);
            admitted = true;
            controls = m.controls === true;
            if (controls) until = 0;
            resumeBy = 0;
            roomCode = m.code;
            playerId = m.id;
            locked = m.locked;
            if (room.isHost) displayInvite(roomCode);
            resume = m.resume;
            retry = 0;
            // Public hosts still reclaim expired reservations promptly for discovery.
            ping = setInterval(checkSocket, room.isHost && publicRoom ? 90000 : 240000);
            globalThis.addEventListener?.('online', checkSocket);
            if (!room.isHost) guestTimeout = setTimeout(guestFailure, 25000);
            resolve();
            onStatus('connected');
          } else if (m.type === 'pong') {
            clearTimeout(pongDeadline);
            pongDeadline = undefined;
          } else if (m.type === 'guest' && room.isHost) {
            arrivals.set(m.id, {});
            await offer(m.id, !relayOnly && m.directFirst === true && stun.length > 0);
          } else if (m.type === 'signal') {
            if (room.isHost && m.data.type === 'answer') {
              const p = peers.get(m.from);
              if (p && p.direct === (m.data.direct === true)) await p.pc.setRemoteDescription(m.data);
            } else if (!room.isHost && m.from === 'host' && m.data.type === 'offer') {
              const direct = !relayOnly && m.data.direct === true;
              const config = direct ? stun : await withRelay();
              if (closed || ws !== socket || ws.readyState !== WebSocket.OPEN) return;
              const p = peer('host', config, direct);
              await p.pc.setRemoteDescription(m.data);
              await describe('host', p);
            }
          } else if (m.type === 'roster') {
            const next = readRoster(m.seats);
            if (next) { roster = next; onRoster(room.roster); }
          } else if (m.type === 'left') { arrivals.delete(m.id); drop(m.id); }
          else if (m.type === 'closed') room.close();
          else if (m.type === 'full') { locked = true; onStatus('full'); }
          else if (m.type === 'lock') { locked = m.locked; onStatus(locked ? 'locked' : 'unlocked'); }
        } catch { onStatus('negotiation_failed'); }
      };
      ws.onclose = () => {
        finishRelay();
        clearTimeout(timer);
        if (ws !== socket) return;
        stopHeartbeat();
        if (!admitted) return reject(new Error('connection_failed'));
        if (!closed) retryConnection();
      };
    });
  }
  function retryConnection(error) {
    if (closed) return;
    if (!resumeBy) resumeBy = Date.now() + 43000;
    if (['expired','not_found','resume_denied','limited','forbidden','locked','rate_limited'].includes(error?.code ?? error?.message)) {
      onStatus(error.message);
      room.close();
      return;
    }
    if (++retry > 5 || Date.now() >= resumeBy) { room.close(); return; }
    onStatus('reconnecting');
    reconnectTimer = setTimeout(() => {
      if (Date.now() >= resumeBy) return room.close();
      connect().catch(retryConnection);
    }, Math.min(5000, 500 * 2**retry));
  }
  await connect();
  if (!closed && sdk.registerRoomControls) {
    const handler = async ({action, seat, request}, reply) => {
      if (active.size !== 1 || !Number.isSafeInteger(request)) return;
      if (action === 'kick' && typeof seat === 'string' && seat.length <= 12) return reply({sent:room.kick(seat)});
      if (action !== 'inspect') return;
      const seats = await Promise.all(roster.filter(s => s.id !== playerId).map(async s =>
        ({...s, link:await room.connection(s.id).catch(() => null)})));
      if (!closed && active.size === 1) reply({seats, host:controls && room.isHost, reconnecting:retry > 0});
    };
    active.add(handler);
    if (active.size === 1) unregister = sdk.registerRoomControls((data, reply) => {
      for (const fn of active) void fn(data, reply).catch(() => {});
    });
    detach = () => { if (active.delete(handler) && !active.size) unregister?.(); };
  }
  return room;
}

export const createRoom = options => openRoom({...options, code:undefined, discover:false});
export const joinRoom = (code, options) => openRoom({...options, code, discover:false});
export const quickJoin = options => openRoom({...options, code:undefined, discover:true});
export const findRoom = quickJoin;

const active = new Set();
let unregister;
