/** Offline Drive contract and crash tests. No credentials or HTTP requests. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialHead, restore, readView, commit } from './drive-files.mjs';
import { compareSizes } from './example-quotes.mjs';

const { expected } = JSON.parse(readFileSync(new URL('example.json', import.meta.url)));
const run = 'test-only';
const files = new Map([['head', JSON.stringify(initialHead(run))]]);
const names = [];
let failNext = '';
const reader = {
  async download(id) {
    assert(files.has(id), 'Missing Drive file');
    return files.get(id);
  }
};
const writer = {
  ...reader,
  async upload(name, text) {
    const id = 'test-' + names.push(name);
    files.set(id, text);
    return { id };
  },
  async update(id, text) {
    assert.equal(id, 'head');
    const when = failNext;
    failNext = '';
    if (when === 'before') throw Error('Interrupted before commit');
    files.set(id, text);
    if (when === 'after') throw Error('Drive response lost');
  }
};
const restart = () => restore(reader, 'head', run);
const view = () => readView(reader, 'head', run);
let state = await restart();
const save = (change, month) => commit(writer, 'head', state, change, { cash: change.cash }, month);
const first = { key: 'attempt-1/fill', utc: '2027-01-31T04:00:14Z', cash: expected.cashAfterFill, cost: expected.confirmationCost };
const settled = { key: 'attempt-1/payout', utc: '2027-02-01T01:00:00Z', cash: '1007.54207', payout: '10.00000' };
const close = { month: '2027-01', opening: '1000.00000', closing: first.cash, open: ['attempt-1'], journal: [first] };
assert.equal(await view(), null);
assert.equal(await save(first), 1);
const stale = await restart();
failNext = 'before';
await assert.rejects(save(settled, close), /Interrupted/);
assert.equal((await view()).revision, 1);
state = await restart();
assert.equal(state.records.size, 1);
assert.equal(state.head.history, null);
failNext = 'after';
assert.equal(await save(settled, close), 2);
state = await restart();
const count = files.size;
assert.equal(await save(settled, close), 2);
assert.equal(await save(first), 1);
assert.equal(files.size, count);
assert.equal(state.records.size, 2);
assert.deepEqual((await view()).data, { cash: '1007.54207' });
assert.deepEqual(JSON.parse(files.get(state.head.history.id)).closedMonth, close);
await assert.rejects(save({ ...settled, cash:'2000.00000' }), /Conflicting/);
await assert.rejects(commit(writer, 'head', stale, settled, {}), /Head changed/);
await assert.rejects(restore(reader, 'head', 'other-run'), /Invalid head/);
await assert.rejects(restore(reader, 'missing', run), /Missing Drive file/);
files.set(state.head.batch.id, '{}');
await assert.rejects(restart(), /digest mismatch/);
files.set(state.head.view.id, '{}');
await assert.rejects(view(), /digest mismatch/);
// One snapshot commits all size comparisons under one revision, even across retries.
const cases = compareSizes().map(({accountId, status, cost}) => ({
  accountId, status, cost: cost === null ? null : cost.toFixed(5)
}));
const revision = { key: 'day-1/BTC/sizes', utc: '2027-01-11T04:00:14Z', cases };
const portfolio = 'four-sizes';
files.set('head', JSON.stringify(initialHead(portfolio)));
const reboot = () => restore(reader,'head',portfolio);
const recordSizes = async () => commit(writer,'head',await reboot(),revision,{cases});
assert.equal(await recordSizes(),1);
assert.equal(await recordSizes(),1);
const stored = await readView(reader,'head',portfolio);
assert.deepEqual(stored.data.cases,cases);
assert.equal(new Set(cases.map(c => c.accountId)).size,4);
assert.equal(cases.filter(c=>c.status==='FILL').length,2);
assert.equal((await reboot()).records.size,1);
console.log('Verified private data, rollover, views, interruption, replay, integrity and four-account commits.');
