'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require.resolve('../public/index.html'),'utf8');
const start=html.indexOf('function updateSnapshotJitter(');
const end=html.indexOf('\nfunction serverStep(',start);
assert.ok(start>=0&&end>start,'snapshot timing and remote interpolation helpers exist');
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const helpers=vm.runInNewContext(html.slice(start,end)+'\n({sampleRemoteSnapshot,updateSnapshotJitter});', {clamp,Math});
const sample=helpers.sampleRemoteSnapshot;
const updateJitter=helpers.updateSnapshotJitter;
let timing=updateJitter(0,50);
assert.equal(timing.delay,100,'steady 20Hz snapshots use the 100ms baseline');
timing=updateJitter(timing.jitter,250);
assert.equal(timing.jitter,40);
assert.equal(timing.delay,180,'large arrival jitter increases interpolation buffer');
timing=updateJitter(timing.jitter,5000);
assert.equal(timing.delay,220,'interpolation buffer has a hard upper bound');
for(let i=0;i<30;i++)timing=updateJitter(timing.jitter,50);
assert.ok(timing.delay<120,'buffer shrinks again after stable delivery');
const snapshots=[
 {time:0,x:0,y:0,z:0,face:Math.PI-.1},
 {time:50,x:5,y:1,z:0,face:-Math.PI+.1},
 {time:100,x:10,y:2,z:0,face:-Math.PI+.3}
];
let value=sample(snapshots,25);
assert.equal(value.x,2.5);
assert.equal(value.y,.5);
assert.ok(Math.abs(Math.abs(value.face)-Math.PI)<.11,'angle interpolation follows shortest path across +/-PI');
value=sample(snapshots,125);
assert.equal(value.x,12.5,'short snapshot gap extrapolates using latest velocity');
assert.equal(value.y,2.5);
value=sample(snapshots,500,75);
assert.equal(value.x,17.5,'extrapolation is capped to 75ms instead of running away');
assert.equal(sample([],100),null);
value=sample([snapshots[0]],200);
assert.equal(value.x,0,'single sample remains stable');
value=sample(snapshots,-20);
assert.equal(value.x,0,'render time before buffer clamps to earliest known state');
console.log('PASS: remote interpolation handles jitter gaps, bounded extrapolation, angle wrap and empty buffers');
