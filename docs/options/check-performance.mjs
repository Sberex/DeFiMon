/** Optional argument is the monthly research export directory from the review pack. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import config from './strategy-v1.json' with { type: 'json' };
import { compareSizes } from './example-quotes.mjs';
import { report, capacity, ratios, requiredVolume } from './performance.mjs';

const { account: { accountId }, comparisonAccounts } = config;
const examples = compareSizes();
assert.deepEqual(examples.map(x => [Number(x.initialCash), x.shares, x.cost, x.status]), [
  [100, 5, 1.20886, 'FILL'], [1000, 10, 2.45793, 'FILL'],
  [10000, 100, null, 'DEPTH'], [100000, 1000, null, 'DEPTH']
]);
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-10, a+' differs from '+b);
const target = config.evaluation.researchTarget;
assert.deepEqual([target.lower, target.upper], [0.3, 0.5]);
assert.equal(ratios(1000,365,500,300).band,'within');
assert.equal(ratios(1000,365,500,500).band,'within');
assert.equal(ratios(1000,365,500,501).band,'above');
assert.equal(ratios(1000,365,100,-50).band,'below');
assert.throws(() => ratios(1000,0,100,5));
for (const rate of [0,-0.5,null]) assert.equal(requiredVolume(1000,rate),null);
for (const s of examples) {
  const goal = requiredVolume(Number(s.initialCash),0.1);
  near(goal[0].annualTurnover,3);
  near(goal[1].annualTurnover,5);
  near(goal[1].annualProfit,Number(s.initialCash)*0.50);
}

const base = { accountId, firstDay:'2027-01-01', lastDay:'2027-01-02', fills:[] };
const empty = report(base);
assert.equal(empty.tradingRoi,null);
assert.equal(empty.portfolioApr,0);
assert.equal(empty.maxDrawdown,0);
assert.equal(empty.utilization,0);
assert.equal(empty.apr95,null);
const open = { accountId, id:'a', asset:'BTC', fillUtc:'2027-01-01T12:00:00Z', cost:'4.00000' };
const unsettled = report({ ...base, fills:[open] });
assert.equal(unsettled.maxDrawdown,null);
assert.equal(unsettled.missingMarks,2);
assert.equal(unsettled.utilization,0.003);
assert.equal(unsettled.settledProfit,0);
assert.equal(unsettled.turnover,0);
assert.equal(unsettled.sustained,false);
const win = { ...open, settledUtc:'2027-01-02T00:00:00Z', payout:'10' };
const loss = { ...open, id:'b', asset:'ETH', fillUtc:'2027-01-01T13:00:00Z',
  settledUtc:'2027-01-01T19:00:00Z', cost:'2', payout:'0' };
const result = report({ ...base, fills:[win,loss], exitValues:{'2027-01-01':'1.00000'} });
near(result.maxDrawdown,0.005);
near(result.utilization,(4*12 + 2*6)/(48*1000));
assert.equal(result.settledProfit,4);
assert.equal(result.settledCost,6);
near(result.tradingRoi,4/6);
near(result.portfolioApr,0.73);
near(result.tradingRoi * result.annualTurnover,result.portfolioApr);
assert.equal(result.band,'above');
assert.equal(result.sustained,false);
assert.throws(() => report({ ...base, fills:[win,win] }),/Duplicate/);
assert.throws(() => report({ ...base, fills:[{...open,accountId:'lot-100'}] }),/Mixed/);
assert.throws(() => report({ ...base, fills:[{...win,payout:null}] }),/Incomplete/);
assert.throws(() => report({ ...base, fills:[{...win,settledUtc:'2027-01-03T00:00:00Z'}] }),/period/);

// Arithmetic fixture only. Every day earns exactly $1 regardless of weekday.
const year = { ...base, lastDay:'2027-12-31', fills:Array.from({length:365}, (_,i) => {
  const date = new Date(Date.UTC(2027,0,1+i)).toISOString().slice(0,10);
  return { accountId, id:String(i), asset:i%2?'BTC':'ETH', cost:'9', payout:'10',
    fillUtc:date+'T04:00:12Z', settledUtc:date+'T18:00:00Z' };
}) };
const yearResult = report({ ...year, coverageVerified:true, brierImprovementLower:0.001 });
assert.equal(yearResult.sustained,true);
assert.equal(yearResult.evidenceStatus,'floor-supported');
assert.equal(empty.evidenceStatus,'collecting');
assert.ok(yearResult.profit95[0] > 0);
assert.equal(yearResult.settlementDates,365);
assert.equal(yearResult.portfolioApr,0.365);
assert.deepEqual(yearResult.apr95,[0.365,0.365]);
assert.equal(yearResult.afterExtraCent,328.5);
assert.equal(yearResult.withoutBestWeek,358);
assert.equal(report(year).supported,false);
const unproven = report({ ...year, coverageVerified:true, brierImprovementLower:-0.001 });
assert.equal(unproven.supported,false);
assert.equal(unproven.evidenceStatus,'floor-unproven');
const concentrated = report({ ...year, coverageVerified:true, brierImprovementLower:0.001,
  fills:year.fills.map((f,i)=>({ ...f, payout:i<7?'10':'9' })) });
assert.equal(concentrated.withoutBestWeek <= 0 || concentrated.apr95[0] <= 0,true);
assert.equal(concentrated.supported,false);
const other = comparisonAccounts.map(a => report({ ...year, accountId:a.accountId, fills:[] }));
assert.deepEqual(capacity([yearResult,...other]), {largestProfitableTestedUsd:1000, largestMeetingFloorUsd:1000});
assert.equal(capacity([report(year),...other]).largestProfitableTestedUsd,null);
assert.throws(() => capacity([empty,...other]),/Mismatched/);
console.log('Verified four paper sizes, independent depth, all six metrics and research thresholds.');

if (process.argv[2]) {
  const load = file => JSON.parse(readFileSync(join(process.argv[2],file),'utf8'));
  const months = load('research-btc-eth-range-v1-index.json').files.map(f => load(f.name));
  assert.ok(months.every(m => m.forwardAccount === false && m.mode === 'historical-research'));
  const events = months.flatMap(m => m.events), signals = months.flatMap(m => m.signals);
  assert.equal(new Set(events.map(row => row.event)).size,285);
  assert.equal(new Set(signals.map(row => row.event_id)).size,79);
  const dates = events.map(e => e.day).sort();
  const days = 1 + (Date.parse(dates.at(-1)) - Date.parse(dates[0]))/86400000;
  assert.equal(days,249);
  for (const [key, count, cost, net, apr] of [
    ['theoretical',79,361.85548827,38.14451173,5.59], ['proxy',2,12.91544910,7.08455090,1.04]
  ]) {
    const rows = signals.filter(row => row[key+'_cost'] !== null);
    assert.equal(rows.length,count);
    const sum = field => Number(rows.reduce((total,row) => {
      const value = row[key+'_'+field];
      assert.match(value,/^-?\d+\.\d{8}$/);
      return total + BigInt(value.replace('.',''));
    },0n)) / 1e8;
    near(sum('cost'),cost);
    near(sum('pnl'),net);
    const r = ratios(Number(config.account.initialCash),days,cost,net);
    assert.equal(Number((100*r.portfolioApr).toFixed(2)),apr);
    if (key === 'theoretical') {
      const goal = requiredVolume(1000,r.tradingRoi);
      assert.deepEqual(goal.map(x=>Math.round(x.annualSpend)),[2846,4743]);
      assert.deepEqual(goal.map(x=>(x.dailySpend*days/count).toFixed(2)),['24.58','40.96']);
    }
    console.log(key, {days,count,cost,net,...r});
  }
}
