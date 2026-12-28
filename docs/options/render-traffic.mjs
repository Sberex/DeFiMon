// Planning estimates in decimal kB and GB. No credentials, providers or live traffic.
import settings from './strategy-v1.json' with { type: 'json' };
import assert from 'node:assert/strict';
const s = settings.schedule;
const seconds = (utc) => Date.parse('2027-01-01T' + utc + ':00Z') / 1000;
const fast = seconds(s.fastWindowEndUtc) - seconds(s.fastWindowStartUtc);
const idle = 86400 - fast;
const previews = 86400 / s.previewEverySeconds;
const slotSeconds = s.entrySlots.map(seconds);
assert.ok(slotSeconds.every((t) => t >= seconds(s.fastWindowStartUtc) && t < seconds(s.fastWindowEndUtc)));
const extraScans = slotSeconds.filter((t) => (t - seconds('00:00')) % s.previewEverySeconds).length;
const entries = slotSeconds.length;
const scans = previews + extraScans - entries;
const visits = Number(process.argv[2] ?? 100);
const historyKB = Number(process.argv[3] ?? 0);
const pendingMinutes = Number(process.argv[4] ?? 60);
assert.ok([visits, historyKB, pendingMinutes].every((x) => Number.isFinite(x) && x >= 0));
const GB = (dailyKB) => (dailyKB * 30) / 1e6;
const beats = fast / s.publishHeartbeatSeconds + idle / s.idleHeartbeatSeconds;
const confirmations = 2;
const marks = 52; // 13 hours open
const revisions = scans + entries + confirmations + marks + 2;
const polls = 600 / s.idlePagePollSeconds;
const changes = 1 + (600 - s.idlePagePollSeconds) / s.previewEverySeconds;
// Overview plus event detail on first view / changed revision. No cache credit across users.
const visitKB = polls * (3 + 2) + changes * (3 + 12);
for (const optimized of [false, true]) {
  // 14-event preview. Allow for five catalog calls expiring between scans.
  const metadata = 154 * (optimized ? 4 : 24) + (optimized ? 138 : 300) * 4;
  const resolutions = (optimized ? 2 : 24) * pendingMinutes;
  const requests = scans * 45 + metadata + entries * 50 + confirmations * 30 + marks * 4 + resolutions;
  const worker = {
    heartbeat: GB(beats * 2),
    marketRequests: GB(requests * 1.5 + scans * 35 + (entries + confirmations) * 12 + pendingMinutes * 1.6),
    drive: GB(scans * 130 + (entries + confirmations) * 45 + (marks + 2) * 15 + revisions * 12 * 1.5),
    history: GB(historyKB * (optimized ? 2 : revisions)),
  };
  const fixedGB = Object.values(worker).reduce((a, b) => a + b, 0);
  const visitorsGB = GB(visits * visitKB);
  console.log(
    JSON.stringify(
      {
        optimized,
        scans,
        requests,
        monthlyHeartbeats: beats * 30,
        worker,
        fixedGB,
        visitsPerDay: visits,
        visitorsGB,
        totalGB: fixedGB + visitorsGB,
      },
      (k, v) => (typeof v === 'number' ? Number(v.toFixed(5)) : v),
      2,
    ),
  );
}
