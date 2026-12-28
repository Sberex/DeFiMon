// Offline specification tests. With --html, write a self-contained preview to stdout.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const doc = read('../prediction-markets.md');
const fixture = JSON.parse(read('seven-day.json'));
const fields = ['median', 'range90', 'range95'];
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' });
const dateOf = t => new Date(t).toISOString().slice(0, 10);

// Enumerate local noons independently. Do not add 24h to the last settlement.
function nextSeven(instant) {
  const slots = [];
  for (let day = Date.parse(dateOf(instant)); slots.length < 7; day += 86400000) {
    const noon = [16,17].map(h => day + h*3600000).find(t => time.format(t) === '12:00');
    assert.ok(noon);
    if (noon > Date.parse(instant)) slots.push(noon);
  }
  return slots;
}
assert.equal(dateOf(nextSeven('2026-12-28T16:59:59Z')[0]), '2026-12-28');
assert.equal(dateOf(nextSeven('2026-12-28T17:00:00Z')[6]), '2027-01-04');
for (const [date, hours] of [['2027-03-13',23], ['2027-11-06',25]]) {
  const [a,b] = nextSeven(date+'T09:00:00Z');
  assert.equal(b-a,hours*3600000);
}

function ordered(r) {
  if (r.median === null) {
    assert.equal(r.range90, null);
    assert.equal(r.range95, null);
    return;
  }
  assert.ok(r.median > 0 && Number.isFinite(r.median));
  let [lo, hi] = [r.median, r.median];
  for (const band of [r.range90, r.range95]) {
    if (band === null) continue;
    assert.equal(band.length, 2);
    assert.ok(band[0] > 0 && band[0] <= lo && hi <= band[1] && Number.isFinite(band[1]));
    [lo, hi] = band;
  }
}

// Independent recomputation from the projected inputs. Fixed inverse-normal values
// for the two Up quotes avoid adding a numerical dependency to the page example.
function checkBlend(s, d) {
  const f = d.forecast;
  const z = new Map([[.0475,-1.6695925772881866],[.0355,-1.8054774570971486]]).get(Number(s.upProbability.toFixed(6)));
  assert.ok(Number.isFinite(z));
  const t = f.leadHours / 24, sd = s.dailyVolatility, root = Math.sqrt(t);
  const clip = (v, c) => Math.min(c, Math.max(-c, v));
  const premium = v => v === null ? 0 : clip(Math.log(v/s.spot), .5*sd*root);
  const up = Math.log(s.upStart/s.spot) + sd*Math.sqrt(s.upDays)*z;
  const mu = .30*premium(d.median) + .20*premium(f.binMedian)
    + .05*clip(up, .5*sd*Math.sqrt(Math.min(t, s.upDays)));
  const m = s.spot*Math.exp(mu);
  assert.ok(Math.abs(m - f.median) < 1e-6);
  const vol = x => Math.min(2*sd, Math.max(.5*sd, x ?? sd));
  for (const i of [0,1]) {
    const scale = .35*sd + .30*vol(f.aboveVolatility[i]) + .20*vol(f.binVolatility[i])
      + .15*vol(s.hitVolatility[i]);
    for (const [k, q] of [['range90',1.6448536269514722], ['range95',1.959963984540054]]) {
      assert.ok(Math.abs(m*Math.exp((i ? 1 : -1)*q*scale*root) - f[k][i]) < 1e-6);
    }
  }
}

assert.equal(fixture.fixtureOnly, true);
assert.equal(fixture.captures.length, 2);
for (const [index, snapshot] of fixture.captures.entries()) {
  for (const a of ['BTC','ETH']) {
    const s = snapshot[a], slots = nextSeven(s.asOfUtc);
    assert.equal(s.asset, a);
    assert.equal(s.dates.length, 7);
    assert.equal(s.dates.filter(r => r.median !== null).length, index ? 6 : 7);
    if (!index) {
      for (const k of ['range90','range95']) assert.equal(s.dates.filter(r => r[k]).length, 6);
    }
    for (const [i,r] of s.dates.entries()) {
      const f = r.forecast;
      assert.equal(r.date, dateOf(slots[i]));
      assert.equal(Date.parse(r.settleUtc), slots[i]);
      assert.ok(Math.abs(f.leadHours * 3600000 - (slots[i]-Date.parse(s.asOfUtc))) < 5);
      ordered(r);
      ordered(f);
      const missing = fields.filter(k => r[k] === null);
      assert.deepEqual(f.fallbackFields, missing);
      assert.equal(f.status, missing.length ? 'fallback' : 'estimated');
      if (!index) checkBlend(s, r);
      const short = new Date(slots[i]).toLocaleDateString('en-US', {month:'short',day:'numeric',timeZone:'UTC'});
      const slug = (a === 'BTC' ? 'bitcoin' : 'ethereum') + '-';
      const label = new Date(slots[i]).toLocaleDateString('en-US', {month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
      for (const [url, type] of [[r.aboveUrl, 'above'], [r.binUrl, 'price']]) {
        assert.equal(url, 'https://polymarket.com/event/' + slug + type + '-on-' + label.toLowerCase().replaceAll(/,? /g, '-'));
      }
      const printed = fields.map(k => [f[k]].flat().map(x => number.format(x)).join('–') + (missing.includes(k) ? '†' : ''));
      assert.ok(doc.replaceAll('**','').includes('['+short+']('+r.aboveUrl+') | '+printed.join(' | ')));
    }
  }
}
assert.deepEqual(fixture.captures[1].BTC.dates.map(d=>Math.round(d.forecast.median)),
  [50037,50020,50000,49996,50004,50001,50034]);
if (process.argv.includes('--html')) {
  const html = read('preview.html');
  const tag = '<script type="application/json" id="fixture">';
  assert.ok(html.includes(tag+'null'));
  process.stdout.write(html.replace(tag+'null', () => tag + JSON.stringify(fixture).replaceAll('<', '\\u003c')));
} else {
  console.log('Verified 28 dated rows, all printed prices, model fallbacks, fresh blend arithmetic and DST rollovers.');
}
