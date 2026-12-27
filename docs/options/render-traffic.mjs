// Planning estimates in decimal kB and GB. No credentials, providers or live traffic.
import settings from './strategy-v1.json' with {type: 'json'};
import assert from 'node:assert/strict';
const s = settings.schedule;
const seconds = utc => Date.parse('2027-01-01T'+utc+':00Z')/1000;
const fast = seconds(s.fastWindowEndUtc) - seconds(s.fastWindowStartUtc);
const idle = 86400 - fast;
const previews = 86400 / s.previewEverySeconds;
const slotSeconds = s.entrySlots.map(seconds);
assert.ok(slotSeconds.every(t=>t>=seconds(s.fastWindowStartUtc) && t<seconds(s.fastWindowEndUtc)));
const extraScans = slotSeconds.filter(t => (t-seconds('00:00')) % s.previewEverySeconds).length;
const cycles = previews + extraScans + 2; // two additional confirmation reads
const revisions = cycles + 4; // up to two fills and two resolution updates
const visits = Number(process.argv[2] ?? 100);
assert.ok(Number.isFinite(visits) && visits >= 0);
const GB = dailyKB => dailyKB * 30 / 1e6;
for (const optimized of [false,true]) {
  const beats = fast / s.publishHeartbeatSeconds + idle / (optimized ? s.idleHeartbeatSeconds : s.publishHeartbeatSeconds);
  const polls = fast / s.activePagePollSeconds + idle / (optimized ? s.idlePagePollSeconds : s.activePagePollSeconds);
  const worker = {
    heartbeat: GB(beats * 2),
    drive: GB(revisions * (100 + 10 * 1.5)),
    marketRequests: GB((cycles * 30 + 120) * 1.5)
  };
  const fixed = Object.values(worker).reduce((a,b)=>a+b,0);
  // Single route, no cross-visitor cache credit. Two 1.5 kB Drive queries per poll.
  function reader(requests, changed) {
    return GB(requests * 3 + changed * (12 + 1.5) + (requests - changed) * 0.5);
  }
  const interval = optimized ? s.idlePagePollSeconds : s.activePagePollSeconds;
  const perVisit = reader(600 / interval, 1 + (600-interval)/s.previewEverySeconds);
  const summary = {optimized, monthlyHeartbeats:30*beats, monthlyTabPolls:30*polls,
    workerGB:worker, fixedGB:fixed, visitsPerDay:visits, visitorsGB:visits*perVisit,
    totalGB:fixed+visits*perVisit, oneContinuousTabExtraGB:reader(polls,revisions+1)};
  console.log(JSON.stringify(summary, (k,v)=>typeof v==='number'?Number(v.toFixed(5)):v,2));
}
