import assert from 'node:assert/strict';
import {test} from 'node:test';
import {copyFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// The optional module normally imports its sibling bundle from the game ZIP.
// Exercise it with a local stub of the shell bridge. No network or game files.
async function harness(t, options={}) {
  const dir = await mkdtemp(join(tmpdir(),'mioti-rooms-'));
  const module = join(dir,'multiplayer.js'), stub = join(dir,'mioti-sdk.js');
  await copyFile(new URL('../multiplayer.js',import.meta.url),module);
  await writeFile(stub,`
    let next = 0;
    export const multiplayerConfig = async () => ({
      signalingUrl:${JSON.stringify(options.signalingUrl ?? 'wss://rooms.test')}, ticket:String(++next),
      iceServers:[{urls:'stun:stun.test'}, {urls:['turn:turn.test'],username:'temp-'+next,credential:'temp'}]
    });
  `);
  const glueFile = join(dir,'engine','rooms-glue.js');
  if (options.glue) {
    await mkdir(join(dir,'engine'));
    await copyFile(new URL('../engine/rooms-glue.js',import.meta.url),glueFile);
  }
  t.after(async () => {
    await rm(dir,{recursive:true});
  });
  const {createRoom,joinRoom,quickJoin} = await import(pathToFileURL(module));
  const glue = options.glue ? await import(pathToFileURL(glueFile)) : undefined;
  const sockets = [], channels = [], fast = [], events = [], delivered = [], connections = [], rosters = [];
  const originalSocket = globalThis.WebSocket;
  t.after(() => {
    globalThis.WebSocket = originalSocket;
    delete globalThis.RTCPeerConnection;
  });
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor() { sockets.push(this); }
    send(body) { this.sent.push(JSON.parse(body)); }
    close() {
      if(this.readyState === 3) return;
      this.readyState = 3;
      this.onclose();
    }
    receive(body) { return this.onmessage({data:JSON.stringify(body)}); }
  };
  globalThis.RTCPeerConnection = class {
    constructor(config) {this.config=config; connections.push(this);}
    iceGatheringState = 'complete';
    createDataChannel(label, init) {
      const channel = {label,init,readyState:'open',bufferedAmount:0,sent:[],send(data){this.sent.push(data);},
        close(){this.readyState='closed';}};
      (label === 'fast' ? fast : channels).push(channel);
      return channel;
    }
    async setLocalDescription() {this.localDescription = {type:'offer'};}
    async setRemoteDescription(data) {this.answer=data;}
    close() {}
  };
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1770000000000});
  let open=options.guest ? opts=>joinRoom('ABCDEFG',opts) : options.discover ? quickJoin : createRoom;
  if (glue) open=()=>glue.open(options.discover?'find':options.guest?'join':'create','ABCDEFG',JSON.stringify(options.roomOptions??{}));
  const opening = open({...options,onStatus:s=>events.push(s), onRoster:r=>rosters.push(r), onMessage:(from,m,info)=>delivered.push(options.withInfo?{from,m,channel:info?.channel}:m)});
  await Promise.resolve();
  // A refused signaling URL rejects before any socket opens.
  if (!sockets.length) { await opening; throw new Error('No socket opened.'); }
  const ws = sockets[0];
  ws.onopen();
  assert.equal(ws.sent[0].ticket,'1');
  await ws.receive({type:'room',code:'ABCDEFG',id:options.guest?'guest':'host',resume:'secret',locked:false,controls:options.controls});
  const room = await opening;
  if (glue) {
    const {value} = JSON.parse(room);
    t.after(()=>glue.close(value.handle));
    return {ws,glue,opened:value,handle:value.handle,sockets,channels,fast,connections,rosters};
  }
  t.after(()=>room.close());
  return {ws,room,sockets,channels,fast,events,delivered,connections,rosters};
}

test('SDK encodes once, resumes with a fresh ticket and stops on invalid resume', async t => {
  const {ws,room,sockets,channels,events,delivered}=await harness(t);
  for(const id of ['a','b']){
    await ws.receive({type:'guest',id});
    channels.at(-1).onopen();
  }
  let encodes = 0;
  room.broadcast({toJSON(){++encodes;return {score:2};}});
  assert.equal(encodes,1);
  assert.deepEqual(channels.map(c=>c.sent[0]),['{"score":2}','{"score":2}']);
  channels[0].onmessage({data:JSON.stringify('🔥'.repeat(5000))});
  assert.deepEqual(delivered,[]);
  await ws.receive({type:'left',id:'a'});
  channels[0].onmessage({data:'1'});
  assert.deepEqual(delivered,[]);
  room.reconnect();
  t.mock.timers.tick(1000);
  await Promise.resolve();
  const retry = sockets[1];
  retry.onopen();
  assert.equal(retry.sent[0].ticket,'2');
  assert.equal(retry.sent[0].resume,'secret');
  await retry.receive({type:'error',error:'resume_denied'});
  await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(100000);
  assert.equal(events.at(-1),'closed');
  assert.equal(sockets.length,2);
});

const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('direct connections skip TURN and a stalled guest alone gets one fallback', async t=>{
  const {ws,room,channels,connections}=await harness(t);
  assert.equal(ws.sent[0].directFirst,true);
  for(const id of ['a','b'])await ws.receive({type:'guest',id,directFirst:true});
  assert.deepEqual(connections.map(c=>c.config.iceServers.length),[1,1]);
  channels[0].onopen();
  t.mock.timers.tick(4500);
  await flush();
  assert.equal(connections.length,3);
  assert.equal(connections.at(-1).config.iceServers.length,2);
  assert.equal(ws.sent.at(-1).to,'b');
  await ws.receive({type:'signal',from:'b',data:{type:'answer',direct:true}});
  assert.equal(connections.at(-1).answer,undefined);
  channels.at(-1).onopen();
  t.mock.timers.tick(10000);
  assert.equal(connections.length,3);
  assert.deepEqual(room.peers,['a','b']);
  connections[2].connectionState='failed';
  connections[2].onconnectionstatechange();
  assert.deepEqual(room.peers,['a']);
  assert.equal(ws.readyState,1);
});

test('private heartbeat checks every four minutes and detects a silent socket',async t=>{
  const {ws,sockets}=await harness(t);
  t.mock.timers.tick(239999);
  assert.equal(ws.sent.length,1);
  t.mock.timers.tick(1);
  assert.equal(ws.sent.at(-1).type,'ping');
  await ws.receive({type:'pong'});
  t.mock.timers.tick(240000);
  assert.equal(ws.sent.length,3);
  t.mock.timers.tick(15000);
  assert.equal(ws.readyState,3);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(sockets.length,2);
});

test('public hosts preserve discovery checks, forced relay stays private and refreshes once',async t=>{
  const {ws,connections}=await harness(t,{publicRoom:true,relayOnly:true});
  assert.equal(ws.sent[0].directFirst,false);
  for(let i=0;i<2;i++){
    t.mock.timers.tick(90000);
    assert.equal(ws.sent.at(-1).type,'ping');
    await ws.receive({type:'pong'});
  }
  await Promise.all(['a','b'].map(id=>ws.receive({type:'guest',id,directFirst:true})));
  assert.equal(connections.length,2);
  for(const c of connections){
    assert.equal(c.config.iceTransportPolicy,'relay');
    assert.equal(c.config.iceServers[1].username,'temp-2');
  }
});

test('queued rooms and discovery send exact queue scope and capacity', async t => {
  const host = await harness(t,{publicRoom:true,queue:'casual-1v1',capacity:2});
  assert.deepEqual(Object.fromEntries(Object.entries(host.ws.sent[0]).filter(([key]) =>
    ['public','queue','capacity'].includes(key))), {public:true,queue:'casual-1v1',capacity:2});
});

test('named Quick Join sends its queue and full locks the local room', async t => {
  const {ws,room,events}=await harness(t,{discover:true,queue:'casual-1v1'});
  assert.equal(ws.sent[0].discover,true);
  assert.equal(ws.sent[0].queue,'casual-1v1');
  await ws.receive({type:'full'});
  assert.equal(room.locked,true);
  assert.equal(events.at(-1),'full');
});

test('a guest with no working WebRTC path cannot create an endless reconnect loop',async t=>{
  const {ws,sockets,events}=await harness(t,{guest:true});
  t.mock.timers.tick(25000);
  assert.equal(ws.readyState,3);
  t.mock.timers.tick(1000);
  await flush();
  await sockets[1].receive({type:'room',code:'ABCDEFG',id:'guest',resume:'new',locked:false});
  t.mock.timers.tick(25000);
  await flush();
  t.mock.timers.tick(120000);
  assert.equal(sockets.length,2);
  assert.deepEqual(events.slice(-2),['negotiation_failed','closed']);
});

const channel = label => ({label,readyState:'open',bufferedAmount:0,sent:[],send(data){this.sent.push(data);},
  close(){this.readyState='closed';}});

test('the host opens a reliable game channel and an unordered fast channel per guest', async t => {
  const {ws,channels,fast}=await harness(t);
  await ws.receive({type:'guest',id:'a'});
  assert.equal(channels.length,1);
  assert.equal(fast.length,1);
  assert.equal(channels[0].init,undefined);
  assert.deepEqual(fast[0].init,{ordered:false,maxRetransmits:0});
  assert.equal(fast[0].binaryType,'arraybuffer');
  assert.equal(channels[0].binaryType,'arraybuffer');
});

test('send and broadcast pick the channel, and carry binary as is', async t => {
  const {ws,room,channels,fast}=await harness(t);
  for(const id of ['a','b']){
    await ws.receive({type:'guest',id});
    channels.at(-1).onopen();
  }
  assert.equal(room.send('a',{hp:3}),true);
  assert.deepEqual(channels[0].sent,['{"hp":3}']);
  const bytes=new Uint8Array([9,8,7,6]);
  assert.equal(room.send('a',bytes.subarray(1,3),{channel:'fast'}),true);
  assert.deepEqual([...new Uint8Array(fast[0].sent[0])],[8,7]);
  assert.ok(fast[0].sent[0] instanceof ArrayBuffer);
  let encodes=0;
  room.broadcast({toJSON(){++encodes;return 1;}},{channel:'fast'});
  assert.equal(encodes,1);
  assert.deepEqual(fast.map(c=>c.sent.at(-1)),['1','1']);
  assert.equal(room.send('a',new ArrayBuffer(16385)),false);
  assert.equal(room.send('a',new ArrayBuffer(16384)),true);
  assert.throws(()=>room.send('a',1,{channel:'other'}),/channel/);
  assert.equal(room.send('nobody',1,{channel:'fast'}),false);
});

test('the fast channel drops under load while the game channel still queues', async t => {
  const {ws,room,channels,fast}=await harness(t);
  await ws.receive({type:'guest',id:'a'});
  channels[0].onopen();
  fast[0].bufferedAmount=16385;
  channels[0].bufferedAmount=16385;
  assert.equal(room.send('a',1,{channel:'fast'}),false);
  assert.equal(room.send('a',1),true);
  room.broadcast(2,{channel:'fast'});
  assert.equal(fast[0].sent.length,0);
});

test('messages arrive with their channel, only once the peer is open, within the size limit', async t => {
  const {ws,room,channels,fast,delivered}=await harness(t,{withInfo:true});
  await ws.receive({type:'guest',id:'a'});
  fast[0].onmessage({data:'1'});
  assert.deepEqual(delivered,[]);
  channels[0].onopen();
  fast[0].onmessage({data:new Uint8Array([1,2]).buffer});
  channels[0].onmessage({data:'{"ok":true}'});
  fast[0].onmessage({data:new ArrayBuffer(16385)});
  fast[0].onmessage({data:'not json'});
  assert.equal(delivered.length,2);
  assert.equal(delivered[0].channel,'fast');
  assert.deepEqual([...new Uint8Array(delivered[0].m)],[1,2]);
  assert.deepEqual(delivered[1],{from:'a',m:{ok:true},channel:'game'});
  fast[0].onclose();
  assert.deepEqual(room.peers,['a']);
  assert.equal(room.send('a',1,{channel:'fast'}),false);
  assert.equal(room.send('a',1),true);
});

test('a guest attaches both channels by label and refuses extras', async t => {
  const {ws,room,connections,delivered}=await harness(t,{guest:true,withInfo:true});
  await ws.receive({type:'signal',from:'host',data:{type:'offer',sdp:'x'}});
  const pc=connections.at(-1);
  const game=channel('game'), quick=channel('fast'), extra=channel('game');
  pc.ondatachannel({channel:quick});
  pc.ondatachannel({channel:game});
  pc.ondatachannel({channel:extra});
  assert.equal(extra.readyState,'closed');
  game.onopen();
  assert.deepEqual(room.peers,['host']);
  quick.onmessage({data:'[1]'});
  assert.deepEqual(delivered,[{from:'host',m:[1],channel:'fast'}]);
  assert.equal(room.send('host',new Uint8Array([5]),{channel:'fast'}),true);
  assert.deepEqual([...new Uint8Array(quick.sent[0])],[5]);
});

test('loopback signaling may use ws://', async t => {
  const {ws}=await harness(t,{signalingUrl:'ws://127.0.0.1:8123/rooms'});
  assert.equal(ws.sent[0].type,'create');
});

for (const url of ['ws://rooms.example/', 'ws://127.0.0.1.example/', 'ws://localhost.example:80/']) {
  test(`signaling over ${url} is refused`, async t => {
    await assert.rejects(harness(t,{signalingUrl:url}),/Secure signaling/);
  });
}

const b64 = bytes => Buffer.from(bytes).toString('base64');

test('engine glue: open, poll events in order, send a batch', async t => {
  const {ws,glue,opened,handle,channels,fast}=await harness(t,{glue:true,roomOptions:{publicRoom:true,maxPlayers:6,code:'X',onMessage:1}});
  assert.deepEqual(opened,{handle,code:'ABCDEFG',id:'host',isHost:true,locked:false});
  assert.equal(ws.sent[0].public,true);
  assert.equal(ws.sent[0].maxPlayers,6);
  for(const id of ['a','b']){
    await ws.receive({type:'guest',id});
    channels.at(-1).onopen();
  }
  fast[0].onmessage({data:new Uint8Array([1,2,3]).buffer});
  channels[1].onmessage({data:'{"x":1}'});
  const first=JSON.parse(glue.poll(handle));
  assert.deepEqual(first.events,[
    {t:'status',status:'connected'},
    {t:'peer',id:'a',online:true},
    {t:'peer',id:'b',online:true},
    {t:'msg',from:'a',ch:'fast',b64:b64([1,2,3])},
    {t:'msg',from:'b',ch:'game',value:{x:1}},
  ]);
  assert.deepEqual(first.peers,['a','b']);
  assert.deepEqual(JSON.parse(glue.poll(handle)).events,[]);
  const failed=glue.send(handle,JSON.stringify([
    {to:'a',ch:'fast',b64:b64([7,7])},
    {to:'*',ch:'game',value:{tick:1}},
    {to:'nobody',ch:'game',value:1},
  ]));
  assert.equal(failed,1);
  assert.deepEqual([...new Uint8Array(fast[0].sent[0])],[7,7]);
  assert.deepEqual(channels.map(c=>c.sent.at(-1)),['{"tick":1}','{"tick":1}']);
  glue.lock(handle,true);
  assert.deepEqual(ws.sent.at(-1),{type:'lock',locked:true});
  glue.close(handle);
  assert.equal(glue.poll(handle),'null');
  assert.equal(glue.send(handle,'[]'),0);
});

test('engine glue carries named queue options and full status', async t => {
  const {ws,glue,handle}=await harness(t,{glue:true,roomOptions:{publicRoom:true,queue:'casual-1v1',capacity:2}});
  assert.equal(ws.sent[0].queue,'casual-1v1');
  assert.equal(ws.sent[0].capacity,2);
  await ws.receive({type:'full'});
  const poll=JSON.parse(glue.poll(handle));
  assert.equal(poll.locked,true);
  assert.deepEqual(poll.events.at(-1),{t:'status',status:'full'});
});

test('engine glue: a queue nobody polls drops messages, not peer or status events', async t => {
  const {ws,glue,handle,channels}=await harness(t,{glue:true});
  await ws.receive({type:'guest',id:'a'});
  channels[0].onopen();
  for(let i=0;i<glue.MAX_QUEUED+10;i++)channels[0].onmessage({data:String(i)});
  await ws.receive({type:'lock',locked:true});
  const {events,locked}=JSON.parse(glue.poll(handle));
  assert.equal(events.filter(e=>e.t==='msg').length,glue.MAX_QUEUED-2);
  assert.deepEqual(events.slice(-2),[{t:'status',status:'overflow'},{t:'status',status:'locked'}]);
  assert.equal(locked,true);
});

test('engine glue: failures come back as codes, and guests cannot lock', async t => {
  const {ws,glue,handle}=await harness(t,{glue:true,guest:true});
  const before=ws.sent.length;
  glue.lock(handle,true);
  assert.equal(ws.sent.length,before);
  assert.deepEqual(JSON.parse(await glue.open('other','','{}')),{ok:false,code:'invalid',message:'invalid'});
});

test('the roster comes from the room service, checked, and copies out', async t => {
  const {ws,room,rosters}=await harness(t);
  assert.deepEqual(room.roster,[]);
  await ws.receive({type:'roster',seats:[{id:'host',name:'Ana'},{id:'g1',name:'Ben',owner:'x'}]});
  assert.deepEqual(room.roster,[{id:'host',name:'Ana'},{id:'g1',name:'Ben'}]);
  assert.deepEqual(rosters,[[{id:'host',name:'Ana'},{id:'g1',name:'Ben'}]]);
  room.roster[0].name='Mallory';
  assert.equal(room.roster[0].name,'Ana');
  for(const seats of [undefined,'x',[{id:'host'}],[{id:'',name:'a'}],[{id:'host',name:'n'.repeat(65)}],
    Array.from({length:7},(_,i)=>({id:'g'+i,name:'n'}))]){
    await ws.receive({type:'roster',seats});
  }
  assert.equal(rosters.length,1);
  assert.equal(room.roster.length,2);
});

test('engine glue: the roster arrives as an event and with every poll', async t => {
  const {ws,glue,handle}=await harness(t,{glue:true});
  await ws.receive({type:'roster',seats:[{id:'host',name:'Ana'}]});
  const {events,roster}=JSON.parse(glue.poll(handle));
  assert.deepEqual(events.at(-1),{t:'roster',seats:[{id:'host',name:'Ana'}]});
  assert.deepEqual(roster,[{id:'host',name:'Ana'}]);
  assert.deepEqual(JSON.parse(glue.poll(handle)).roster,[{id:'host',name:'Ana'}]);
});

test('admitted peers share one relay grant, refresh ahead of expiry and drop removed peers', async t=>{
  const {ws,room,connections,channels}=await harness(t,{controls:true});
  const ids=['a','b'];
  await ws.receive({type:'roster',seats:ids.map(id=>({id,name:id}))});
  const offers=ids.map(id=>ws.receive({type:'guest',id}));
  assert.equal(ws.sent.filter(m=>m.type==='relay').length,1);
  assert.equal(connections.length,0);
  const grant={type:'relay',iceServers:[{urls:'turn:test'}],ttl:60};
  await ws.receive(grant);
  await Promise.all(offers);
  channels[0].onopen();
  assert.equal(room.kick('host'),false);
  assert.equal(room.kick('a'),true);
  assert.deepEqual(ws.sent.at(-1),{type:'kick',id:'a'});
  assert.deepEqual(room.peers,[]);
  t.mock.timers.tick(31000);
  const later=ws.receive({type:'guest',id:'c'});
  assert.equal(ws.sent.filter(m=>m.type==='relay').length,2);
  await ws.receive({type:'left',id:'c'});
  await ws.receive(grant);
  await later;
  assert.equal(connections.length,2);
});
test('guests cannot kick and direct connections request no relay',async t=>{
  const {room,ws}=await harness(t,{controls:true,guest:true});
  assert.equal(room.kick('a'),false);
  await ws.receive({type:'signal',from:'host',data:{type:'offer',direct:true,sdp:'x'}});
  assert.equal(ws.sent.some(m=>['relay','kick'].includes(m.type)),false);
});
