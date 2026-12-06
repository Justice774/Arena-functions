'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('public/index.html', 'utf8');
const gameplay = require('../public/arena-gameplay.js');
const arenaGeometry = require('../public/arena-geometry.js');
const arenaWorld = require('../public/arena-world.js');
const serverScript = fs.readFileSync('server.js', 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=/.test(attrs))
  .map(([, , code]) => code);

if (scripts.length === 0) throw new Error('No inline scripts found in public/index.html');

for (let i = 0; i < scripts.length; i++) {
  new vm.Script(scripts[i], { filename: 'public/index.html:inline-script-' + (i + 1) });
}

const gameScript = scripts.find(code => code.includes('const ARENA_GEOMETRY=') && code.includes('function makeBody('));
if (!gameScript) throw new Error('Could not locate arena gameplay helpers');

const sandbox = { blocks: [], walls: [], ARENA: 24, FIGHTER_HEIGHT: 1.9, clamp: (v,a,b) => Math.max(a,Math.min(b,v)) };
const geometry = arenaGeometry.create(sandbox);

const worldBlocks = arenaWorld.createBlocks(24);
assert.equal(worldBlocks.length, 16, 'shared arena layout preserves all 16 static cover blocks');
assert.ok(worldBlocks.some(b => b.x0 < 0 && b.x1 > 0 && b.z0 < 0 && b.z1 > 0 && b.h === 2.4), 'shared world contains the central raised cover');
assert.ok(worldBlocks.slice(-4).every(b => b.color === 0x2a3260), 'the four boundary blocks retain their distinct material color');
assert.throws(() => arenaWorld.createBlocks(0), RangeError, 'invalid arena sizes are rejected');
assert.ok(html.includes('window.ArenaWorld.createBlocks(ARENA)'), 'browser builds rendered cover from the shared server-readable world definition');

const hurtStart = gameScript.indexOf('function hurt(');
const hurtEnd = gameScript.indexOf('function feed(', hurtStart);
if (hurtStart < 0 || hurtEnd <= hurtStart) throw new Error('Could not isolate damage handler');
const damageSandbox = {
  solidBlocksSegment: geometry.solidBlocksSegment,
  wallBlocksSegment: geometry.wallBlocksSegment,
  foe: () => true,
  net: null, player: null, CALM: 5, diff: 1, mode: 'time', coop: false, GOAL: 7,
  floatText: () => {}, rnd: () => 0, netLog: () => {}, burst: () => {},
  feed: () => {}, teamKills: () => 0, finish: () => {}, fighters: []
};
vm.runInNewContext(gameScript.slice(hurtStart, hurtEnd), damageSandbox, {filename:'public/index.html:damage-handler'});
const attacker = {x:-2,y:0,z:0,d:{m:1},bot:false,calm:0,kills:0,hp:100};
const victim = {x:2,y:0,z:0,alive:true,shield:0,absorb:0,guard:0,hp:100,d:{hp:100},calm:0};
sandbox.walls=[];
sandbox.blocks=[{x0:-.5,x1:.5,z0:-1,z1:1,h:2}];
assert.equal(damageSandbox.hurt(victim,10,attacker,'test'),false,'central damage handler rejects hits through cover');
assert.equal(victim.hp,100,'blocked hits do not change health');
sandbox.blocks=[];
assert.equal(damageSandbox.hurt(victim,10,attacker,'test'),true,'clear line of sight allows damage');
assert.equal(victim.hp,90,'clear hits apply damage');
sandbox.blocks=[];
sandbox.walls=[{x:0,z:0,nx:1,nz:0,half:3,baseY:0,h:2.6}];
victim.hp=100;
assert.equal(damageSandbox.hurt(victim,10,attacker,'test'),false,'central damage handler rejects hits through the 1/x wall');
assert.equal(victim.hp,100,'wall-blocked hits do not change health');
assert.equal(geometry.solidBlocksSegment({x:NaN,y:0,z:0},{x:2,y:0,z:0}),true,'invalid damage origins fail closed');
sandbox.blocks=[];sandbox.walls=[];
assert.equal(geometry.solidBlocksSegment({x:-20,y:0,z:-20},{x:20,y:0,z:20}),false,'clear long damage rays are rejected by the broad phase without sampling');
sandbox.blocks=[{x0:-.5,x1:.5,z0:-.5,z1:.5,h:2}];
assert.equal(geometry.solidBlocksSegment({x:-2,y:0,z:-.5},{x:1,y:0,z:2.5}),false,'broad-phase AABB overlap must not create false-positive damage blocking');
const originalSolidAt=geometry.solidAt;let broadPhaseSamples=0;
sandbox.solidAt=(...args)=>{broadPhaseSamples++;return originalSolidAt(...args);};
sandbox.blocks=[];sandbox.walls=[];
assert.equal(geometry.solidBlocksSegment({x:-20,y:0,z:-20},{x:20,y:0,z:20}),false);
assert.equal(broadPhaseSamples,0,'clear rays must skip all narrow-phase samples');
sandbox.solidAt=originalSolidAt;
sandbox.blocks=[];



sandbox.blocks=[];
console.log('PASS: damage ray broad phase skips clear-line sampling without false-positive obstruction');
const owner = {};
sandbox.walls.push({ owner, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: 0, h: 2.6 });

assert.equal(geometry.solidAt(0, 1, 0, owner), true, 'wall owner projectiles must be blocked');
assert.equal(geometry.solidAt(0, 1, 0, {}), true, 'enemy projectiles must be blocked');
assert.equal(
  geometry.wallBlocksSegment({ x: -2, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }),
  true,
  'damage paths through the wall must be blocked'
);

sandbox.walls = [{ x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: 2.4, h: 5 }];
assert.equal(geometry.blocked(0, 0, 0), false, 'fighters below a raised wall can pass underneath');
assert.equal(geometry.blocked(0, 0, 2.4), true, 'fighters on the wall platform are blocked');
assert.equal(geometry.blocked(0, 0, 5), false, 'fighters above the wall are not blocked');
assert.equal(geometry.solidAt(0, 1, 0, owner), false, 'projectiles below a raised wall can pass underneath');
assert.equal(geometry.solidAt(0, 3, 0, owner), true, 'projectiles crossing the wall height are blocked');
assert.equal(geometry.solidAt(0, 5, 0, owner), false, 'projectiles above the wall are not blocked');
sandbox.walls=[];
sandbox.blocks=[{x0:-.1,x1:.1,z0:-1,z1:1,h:2}];
const dashStop=geometry.sweepMove(-2,0,4,0,0);
assert.ok(dashStop.x < -.6, 'fast dash must stop before a thin obstacle instead of tunnelling through it');
assert.ok(dashStop.x > -1, 'swept movement should advance up to the obstacle face');
const jumpOver=geometry.sweepMove(-2,0,4,0,0,.55,3);
assert.ok(jumpOver.x > 1, 'a jump high enough to clear cover may pass over it');
sandbox.blocks=[{x0:-.1,x1:.1,z0:-1,z1:1,h:2}];
const slide=geometry.sweepMove(-2,0,4,2,0);
assert.ok(slide.z > 1, 'diagonal movement should slide around a blocking face');
sandbox.blocks=[];
sandbox.walls=[{x:0,z:0,nx:1,nz:0,half:4,baseY:0,h:2.6}];
const wallDash=geometry.sweepMove(-2,0,4,0,0);
assert.ok(wallDash.x <= -.8, 'dash must stop at an absolute 1/x wall');
const trappedEscape=geometry.sweepMove(0,0,1,0,0);
assert.ok(trappedEscape.x > .8, 'fighter overlapped by a newly created wall must retain emergency escape');
sandbox.walls=[];
const edgeMove=geometry.sweepMove(23,0,5,0,0);
assert.equal(edgeMove.x,23.4,'movement must remain inside the arena boundary');
console.log('PASS: swept movement prevents dash tunnelling, slides along cover, respects walls and arena bounds, and permits valid jump clearance');
sandbox.walls=[{owner,x:0,z:0,nx:1,nz:0,half:3,baseY:0,h:2.6}];
assert.equal(geometry.solidBlocksSegment({x:-2,y:0,z:0},{x:2,y:0,z:0}),true,'field damage is blocked by walls');
sandbox.walls=[];
sandbox.blocks=[{x0:-.5,x1:.5,z0:-1,z1:1,h:2}];
assert.equal(geometry.solidBlocksSegment({x:-2,y:0,z:0},{x:2,y:0,z:0}),true,'field damage is blocked by arena cover');
assert.equal(geometry.solidBlocksSegment({x:-2,y:3,z:0},{x:2,y:3,z:0}),false,'effects above cover height are not blocked');

console.log('PASS: syntax for ' + scripts.length + ' inline scripts');
console.log('PASS: absolute 1/x wall ownership and vertical-span geometry');
console.log('PASS: central damage handler blocks cover and permits clear hits');

assert.equal(gameplay.sproutSpeed(0), 5);
assert.equal(gameplay.sproutSpeed(1), 14);
assert.equal(gameplay.sproutDamage(0), 5);
assert.equal(gameplay.sproutDamage(20), 26);
assert.equal(gameplay.fieldRadius(0.5), 0.9);
assert.equal(gameplay.fieldRadius(3), 3);
assert.deepEqual(gameplay.fieldTickTimes(), [0.8, 1.3, 1.8, 2.3, 2.8]);
assert.equal(gameplay.sinWhipDamage(false), 13);
assert.equal(gameplay.sinWhipDamage(true), 25);
assert.equal(gameplay.isSinCrest(Math.PI / 4), true);
assert.equal(gameplay.isSinCrest(0), false);
assert.equal(gameplay.redMoveMultiplier(1, 3), 1.5);
assert.equal(gameplay.redMoveMultiplier(0, 2), 1);
assert.equal(gameplay.redMoveMultiplier(0, 1), 0.6);
assert.equal(gameplay.redMoveMultiplier(0, 0), 1);
assert.equal(gameplay.angleWithinArc(0.1, 0), true);
assert.equal(gameplay.angleWithinArc(1, 0), false);
assert.equal(gameplay.angleWithinArc(-Math.PI + 0.1, Math.PI), true);
assert.match(html, /if\(k==='exp'\) sprout\(f\)/);
assert.match(html, /if\(k==='exp'\) growField\(f,aim\)/);
assert.match(html, /f\.surge=GAMEPLAY\.RED_SURGE_DURATION/);
assert.match(html, /e\.type==='sprout'/);
assert.match(html, /e\.type==='field'/);
assert.match(html, /e\.type==='whip'/);
assert.match(html, /e\.type==='ring'/);
assert.match(html, /new THREE\.RingGeometry\(1,1\.14/);
assert.match(html, /function spawn\(f\)[\s\S]*?if\(blocked\(x,z,y,\.55\)\)continue/, 'respawn candidates must reject solid overlap');
assert.match(html, /f\.y=groundAt\(f\.x,f\.z,\.55,20\);[\s\S]*?splash\(f,f\.x,f\.y\+\.5,f\.z,4,25,'прыжок'\)/, 'leap completion must settle on the actual landing surface');
assert.match(html, /function reach\(f,aim,max\)[\s\S]*?if\(!blocked\(x,z,y\)&&y<=f\.y\+3\.3\)/, 'teleport landing candidates must be collision-free');
assert.match(html, /while\(P\.length&&Math\.hypot\(P\[0\]\.x-f\.x,P\[0\]\.z-f\.z\)<\.45[\s\S]*?mx=0;mz=0;/, 'bots must consume the final path waypoint and stop instead of charging into blocked targets');
assert.ok(html.includes("effects.push({type:'ring',m,t:-i*.3,owner:f,x:f.x,y:f.y,z:f.z,hit:new Set(),a:f.face,arc});"), 'blue waves must retain their world-space origin');
assert.ok(html.includes('const ARENA_GEOMETRY=window.ArenaGeometry.create('));
assert.match(html, /if\(from&&solidBlocksSegment\(origin\|\|from,t\)\) return false/);
assert.match(html, /!solidBlocksSegment\(e,t\)\) t\.held=\.1/);
assert.match(html, /!solidBlocksSegment\(f,o\)\)\{beam2\(f,o/);
assert.equal((html.match(/\.hp-=/g)||[]).length,1,'all health loss must pass through the central damage handler');
console.log('PASS: blue wave origin and centralized wall/cover damage blocking');
console.log('PASS: red sprout, growth field, surge and blue precision tuning');

console.log('PASS: respawn safety, teleport landing validation and leap landing recovery');

// Hot-path enemy queries reuse stable per-owner arrays instead of allocating Array.filter results.
const enemyStart=gameScript.indexOf('const foe=');
const enemyEnd=gameScript.indexOf('const teamKills=',enemyStart);
if(enemyStart<0||enemyEnd<=enemyStart) throw new Error('Could not isolate enemy-list helpers');
const enemySandbox={fighters:[]};
vm.runInNewContext(gameScript.slice(enemyStart,enemyEnd)+'\nglobalThis.__enemyHelpers={enemies};',enemySandbox,{filename:'public/index.html:enemy-cache'});
const red={team:1,alive:true},blue={team:2,alive:true},ally={team:1,alive:true},dead={team:2,alive:false};
enemySandbox.fighters=[red,blue,ally,dead];
const firstEnemyList=enemySandbox.__enemyHelpers.enemies(red);
assert.deepEqual(Array.from(firstEnemyList),[blue],'enemy cache excludes allies and dead fighters');
assert.strictEqual(enemySandbox.__enemyHelpers.enemies(red),firstEnemyList,'enemy cache reuses the same owner array');
blue.alive=false;dead.alive=true;
assert.deepEqual(Array.from(enemySandbox.__enemyHelpers.enemies(red)),[dead],'reused enemy cache refreshes alive state');
assert.notStrictEqual(enemySandbox.__enemyHelpers.enemies(blue),firstEnemyList,'different owners do not share a mutable enemy list');
assert.ok(gameScript.includes("f.hpBar=f.tag.querySelector('i')"),'fighter HP bar DOM node is cached on creation');
assert.ok(gameScript.includes('const bar=f.hpBar;'),'render loop uses cached HP bar instead of querying the DOM every frame');
assert.ok(gameScript.includes('dx*dx+dz*dz>e.width*e.width'),'sprout collision uses squared distance');
assert.ok(gameScript.includes('dx*dx+dz*dz>(radius+.4)*(radius+.4)'),'growth field collision uses squared distance');
assert.ok(gameScript.includes('closestSq=Infinity')&&gameScript.includes('closestSq<=.3025'),'sinusoidal whip uses squared distance for point proximity');
assert.ok(gameScript.includes('d2<inner*inner||d2>outer*outer'),'ring collision uses squared radial bounds');
assert.ok(gameScript.includes('d2<R*R){const d=Math.sqrt(d2);hurt(t,max*(1-(d/R)**2),owner,label);}'),'splash performs a squared-distance rejection before square root');
assert.ok(gameScript.includes('dx*dx+dz*dz<(e.r+.4)*(e.r+.4)'),'circular zone checks use squared distance');
assert.ok(gameScript.includes('const aimMeshes=blocks.slice(0,-4).map(b=>b.mesh);'),'static arena raycast targets are cached once');
assert.ok(gameScript.includes('ray.intersectObjects(aimMeshes,false)'),'aim updates reuse cached raycast targets');
assert.ok(!gameScript.includes('ray.intersectObjects(blocks.slice(0,-4).map'),'aim updates do not allocate a mesh array every frame');


console.log('PASS: hot-path enemy lists and fighter HUD references are reused safely');

assert.match(gameScript,/const raw=Math\.hypot\(o\.x-f\.x,o\.z-f\.z\)\+o\.hp\*\.03;[\s\S]*?if\(raw>=best\) continue;[\s\S]*?const score=raw\+\(sees\(f,o\)\?0:8\)/,'bot target selection skips line-of-sight checks for candidates that cannot win');
console.log('PASS: bot target selection avoids provably unnecessary line-of-sight checks');

console.log('PASS: bot path completion does not stall or revert to blocked straight-line movement');

// Bot navigation must use the same vertical wall clearance as fighter collision.
const navStart=gameScript.indexOf('function navHeight(');
const navEnd=gameScript.indexOf('// можно ли дойти',navStart);
if(navStart<0||navEnd<=navStart) throw new Error('Could not isolate bot navigation height helper');
const navSandbox={ARENA:24,NAV:48,walls:[],blocks:[{x0:-2,x1:2,z0:-2,z1:2,h:1}],FIGHTER_HEIGHT:1.9,
  clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),
  groundAt:(x,z,r,y)=>{
    let g=0;for(const b of navSandbox.blocks)if(x+r>b.x0&&x-r<b.x1&&z+r>b.z0&&z-r<b.z1&&b.h<=y+.35)g=Math.max(g,b.h);return g;
  }};
vm.runInNewContext(gameScript.slice(gameScript.indexOf('const NAV=ARENA*2'),navEnd),navSandbox,{filename:'public/index.html:bot-nav-height'});
assert.equal(navSandbox.navHeight(0,0),1,'static navigation cache preserves platform height');
assert.equal(navSandbox.navHeight(5,5),0,'static navigation cache preserves ordinary floor height');
navSandbox.walls=[{x:0,z:0,nx:1,nz:0,half:3,baseY:3.1,h:5}];
assert.equal(navSandbox.navHeight(0,0),1,'bots can navigate under a raised wall when their full body clears its underside');
navSandbox.walls=[{x:0,z:0,nx:1,nz:0,half:3,baseY:0,h:2.6}];
assert.equal(navSandbox.navHeight(0,0),99,'bots cannot route through a wall intersecting their body');
assert.equal(navSandbox.navHeight(0,0.9),99,'bots cannot route through the wall thickness');
const pathBuffers=[navSandbox.NAV_HEIGHTS,navSandbox.NAV_FROM,navSandbox.NAV_QUEUE];
const route=navSandbox.findPath({x:-5,y:0,z:0},{x:5,y:0,z:0});
assert.ok(Array.isArray(route)&&route.length>0,'bot pathfinder returns a route');
assert.ok(route.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.z)&&Number.isFinite(p.h)),'bot route waypoints remain finite');
navSandbox.findPath({x:-5,y:0,z:0},{x:5,y:0,z:0});
assert.deepEqual([navSandbox.NAV_HEIGHTS,navSandbox.NAV_FROM,navSandbox.NAV_QUEUE],pathBuffers,'pathfinding reuses all three preallocated scratch buffers');
console.log('PASS: bot navigation respects raised-wall vertical clearance and reuses pathfinding buffers');

// Temporary invincibility walls must not be spawned inside cover or on top of another wall.
const wallFnStart=gameScript.indexOf('function invWallPlacement(');
const wallFnEnd=gameScript.indexOf('function skillE(',wallFnStart);
if(wallFnStart<0||wallFnEnd<=wallFnStart) throw new Error('Could not isolate temporary wall placement helper');
const wallSandbox={ARENA:32,blocks:[],walls:[],fighters:[],FIGHTER_HEIGHT:1.9};
vm.runInNewContext(gameScript.slice(wallFnStart,wallFnEnd),wallSandbox,{filename:'public/index.html:inv-wall-placement'});
const wallOwner={x:0,y:0,z:0,face:0};
assert.ok(wallSandbox.invWallPlacement(wallOwner),'clear forward wall placement is allowed');
wallSandbox.blocks=[{x0:-1,x1:1,z0:1.5,z1:3.5,h:3}];
assert.equal(wallSandbox.invWallPlacement(wallOwner),null,'wall placement inside solid cover is rejected');
wallSandbox.blocks=[];wallSandbox.walls=[{x:0,z:2.4,nx:0,nz:1,half:3,baseY:0,h:2.6}];
assert.equal(wallSandbox.invWallPlacement(wallOwner),null,'overlapping temporary walls are rejected');
wallSandbox.walls=[];wallOwner.x=30;
assert.equal(wallSandbox.invWallPlacement(wallOwner),null,'wall placement outside arena bounds is rejected');
wallOwner.x=0;wallOwner.face=0;
wallSandbox.fighters=[wallOwner,{x:0,y:0,z:2.4,alive:true}];
assert.equal(wallSandbox.invWallPlacement(wallOwner),null,'wall placement through another fighter is rejected');
wallSandbox.fighters=[wallOwner,{x:3.4,y:0,z:2.4,alive:true}];
assert.equal(wallSandbox.invWallPlacement(wallOwner),null,'wall placement near its endpoint cannot clip a fighter radius');
wallSandbox.fighters=[wallOwner,{x:0,y:3, z:2.4,alive:true}];
assert.ok(wallSandbox.invWallPlacement(wallOwner),'fighters fully above the wall do not block placement');
wallSandbox.fighters=[wallOwner,{x:0,y:-2,z:2.4,alive:true}];
assert.ok(wallSandbox.invWallPlacement(wallOwner),'fighters fully below the wall do not block placement');
wallSandbox.fighters=[wallOwner,{x:0,y:0,z:7,alive:true}];
assert.ok(wallSandbox.invWallPlacement(wallOwner),'fighters outside the wall clearance do not block placement');
wallSandbox.fighters=[wallOwner,{x:0,y:0,z:2.4,alive:false}];
assert.ok(wallSandbox.invWallPlacement(wallOwner),'dead fighters do not block placement');
console.log('PASS: temporary wall placement avoids cover, overlapping walls, arena bounds, and living fighters');

// An invalid wall placement must not send a network action or consume cooldown.
const skillStart=gameScript.indexOf('function skillE(');
const skillEnd=gameScript.indexOf('/* ---------- Боты ---------- */',skillStart);
if(skillStart<0||skillEnd<=skillStart) throw new Error('Could not isolate skillE');
let wallNetActions=0;
const skillSandbox={
  invWallPlacement:()=>null,
  netAction:()=>{wallNetActions++;},
  GAMEPLAY:{RED_SURGE_DURATION:1.6,RED_OVERHEAT_DURATION:3},
  fighters:[],walls:[],scene:{add:()=>{}},
  THREE:{Mesh:class{},BoxGeometry:class{}},
  mat:()=>({})
};
vm.runInNewContext(gameScript.slice(skillStart,skillEnd),skillSandbox,{filename:'public/index.html:skillE'});
const blockedWallUser={kind:'inv',face:0,x:0,y:0,z:0,alive:true,cde:0,leap:null,dash:null,d:{e:[0,5],color:0xffffff}};
skillSandbox.skillE(blockedWallUser,{x:0,y:0,z:1});
assert.equal(blockedWallUser.cde,0,'invalid wall placement must preserve the skill cooldown');
assert.equal(wallNetActions,0,'invalid wall placement must not emit a network action');
console.log('PASS: rejected 1/x wall placement does not consume cooldown or emit a network action');


assert.ok(html.includes('peer(id){return peerIndex.get(id)||null;}'),'host input reads use the cached peer index');
assert.ok(html.includes('peerView=[self]'),'peer view arrays are rebuilt only when the server peer list changes');
assert.ok(html.includes('if(now-net.inputSent<33) return;'),'guest input traffic is capped at 30 Hz');
assert.ok(html.includes('const i=net.room.inputFrom(f.remote)'),'remote fighters read their latest dedicated input message by peer id');
console.log('PASS: multiplayer peer lookups are cached and guest input updates are rate-limited');

assert.ok(html.includes("new URLSearchParams(location.search).get('perf')==='1'"),'performance overlay is opt-in');
assert.ok(html.includes('perfUpdateSum+=updateMs')&&html.includes('perfDrawSum+=renderStart-drawStart')&&html.includes('perfRenderSum+=end-renderStart'),'performance overlay separates simulation, DOM drawing, and WebGL render costs');
assert.ok(html.includes("fighters '+fighters.length+'  effects '+effects.length"),'performance overlay reports active simulation load');
console.log('PASS: optional performance overlay measures frame, simulation, draw and render costs');


const broadcastStart=serverScript.indexOf('function schedulePeerBroadcast(');
const broadcastEnd=serverScript.indexOf('function removeClient(',broadcastStart);
if(broadcastStart<0||broadcastEnd<=broadcastStart) throw new Error('Could not isolate room broadcast scheduler');
let timerId=0,broadcastCount=0,broadcastRevision=-1;
const pendingTimers=new Map();
const room={id:'arena-test',revision:0,broadcastTimer:null};
const serverSandbox={
  rooms:new Map([[room.id,room]]),
  broadcastPeers:r=>{broadcastCount++;broadcastRevision=r.revision;},
  setTimeout:(fn,delay)=>{const id=++timerId;pendingTimers.set(id,{fn,delay});return id;},
  clearTimeout:id=>pendingTimers.delete(id)
};
vm.runInNewContext(serverScript.slice(broadcastStart,broadcastEnd)+'\nglobalThis.__scheduler={schedulePeerBroadcast,cancelPeerBroadcast};',serverSandbox,{filename:'server.js:room-broadcast'});
serverSandbox.__scheduler.schedulePeerBroadcast(room);
room.revision=1;
serverSandbox.__scheduler.schedulePeerBroadcast(room);
room.revision=2;
serverSandbox.__scheduler.schedulePeerBroadcast(room);
assert.equal(pendingTimers.size,1,'many rapid presence updates schedule only one room broadcast');
const [timerKey,timerTask]=pendingTimers.entries().next().value;
assert.equal(timerTask.delay,33,'room presence broadcasts are coalesced to roughly 30 Hz');
pendingTimers.delete(timerKey);
timerTask.fn();
assert.equal(broadcastCount,1,'coalesced updates produce one peer snapshot');
assert.equal(broadcastRevision,2,'the broadcast contains the latest room state');
assert.equal(room.broadcastTimer,null,'broadcast timer clears after delivery');
serverSandbox.__scheduler.schedulePeerBroadcast(room);
serverSandbox.__scheduler.cancelPeerBroadcast(room);
assert.equal(pendingTimers.size,0,'room removal cancels a pending broadcast');
console.log('PASS: server coalesces room presence snapshots and cancels pending broadcasts safely');


// Dedicated directional channels keep high-frequency input/state out of
// room-wide presence snapshots. The server validates who may send each type.
assert.ok(html.includes("type:'input',input"),'guest input uses a dedicated channel');
assert.ok(html.includes("type:'state',state"),'host snapshots use a dedicated channel');
assert.ok(html.includes('inputFrom(id){return peerInputs.get(id)||null;}'),'host reads latest input by peer id');
assert.ok(html.includes('latestState(){return latestState;}'),'guest reads latest host snapshot');
assert.ok(html.includes('net.room.sendState(g).catch(()=>{})'),'host sends state through dedicated channel');
assert.ok(html.includes('net.room.sendInput({m:net.matchId'),'guest sends controls through dedicated channel');
assert.ok(!html.includes('host.presence.g')&&!html.includes('presence.inp'),'high-frequency traffic is no longer embedded in presence');
const routeStart=serverScript.indexOf('function routeInput(');
const routeEnd=serverScript.indexOf('function removeClient(',routeStart);
if(routeStart<0||routeEnd<=routeStart) throw new Error('Could not isolate directional routing');
const routed=[];
const hostSocket={clientId:'host'},guestA={clientId:'a'},guestB={clientId:'b'};
const routeRoom={host:hostSocket,clients:new Set([hostSocket,guestA,guestB])};
const routeSandbox={send:(ws,data)=>routed.push({ws,data})};
vm.runInNewContext(serverScript.slice(routeStart,routeEnd)+'\nglobalThis.__routes={routeInput,routeState};',routeSandbox,{filename:'server.js:directional-routing'});
routeSandbox.__routes.routeInput(routeRoom,guestA,{mx:1});
assert.equal(routed.length,1,'guest input produces one routed message');
assert.strictEqual(routed[0].ws,hostSocket,'guest input is sent only to host');
assert.equal(routed[0].data.id,'a','input includes the sender identity');
routeSandbox.__routes.routeInput(routeRoom,hostSocket,{mx:1});
routeSandbox.__routes.routeInput(routeRoom,guestA,{payload:'x'.repeat(2100)});
assert.equal(routed.length,1,'host input and oversized input are rejected');
routeSandbox.__routes.routeState(routeRoom,hostSocket,{id:'match',f:[]});
assert.equal(routed.length,3,'host state is sent to guests');
assert.ok(routed.slice(1).every(x=>x.ws!==hostSocket),'host snapshots are not echoed');
routeSandbox.__routes.routeState(routeRoom,guestA,{id:'forged'});
routeSandbox.__routes.routeState(routeRoom,hostSocket,{payload:'x'.repeat(12100)});
assert.equal(routed.length,3,'guest-forged and oversized states are rejected');
console.log('PASS: multiplayer input is routed only to host and host snapshots only to guests');
