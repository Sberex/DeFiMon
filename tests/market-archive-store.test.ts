import { it, expect, vi } from 'vitest';
import { openArchive, type Drive } from '../server/market-archive/store.js';
import { reader } from '../server/market-archive/read.js';
import { planned } from '../server/market-archive/day.js';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import type { Loan, Collector } from '../server/market-archive/types.js';
const day = '2026-01-01';
function fixture() {
  const data = new Map<string, Uint8Array>(),
    props = new Map<string, Record<string, string>>();
  const drive: Drive = {
    listDetailed: async () => Array.from(props, ([name, appProperties]) => ({ name, id: name, appProperties })),
    uploadBytes: async (name, bytes, p) => {
      data.set(name, bytes);
      props.set(name, p);
      return { id: name };
    },
    replaceBytes: async (id, bytes, p) => {
      data.set(id, bytes);
      props.set(id, p);
    },
    confirmBytes: async (id, p) => {
      props.set(id, p);
    },
    downloadBytes: async (id) => Uint8Array.from(data.get(id)!),
  };
  return { drive, data, props };
}
const loan = (net: string, value = 1, time = 1): Loan => ({
  t: 'loan',
  id: 'm',
  net,
  lender: 'a',
  supplied: '125981',
  borrowed: null,
  price: null,
  priceScale: null,
  borrowRate: null,
  supplyRate: null,
  limit: null,
  supplyCap: null,
  borrowCap: null,
  lent: null,
  collateral: null,
  lentDecimals: null,
  collateralDecimals: null,
  debt: [value, time],
  deposit: null,
  flags: [],
});
it('retains saved rows, retries only a failed network and does nothing on completion', async () => {
  const { drive } = fixture(),
    parts = ['base/a', 'arc/a'];
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const db = await openArchive(drive);
  const get = vi.fn<Collector>(async (_, p) => ({ rows: [loan(p.split('/')[0])] }));
  get.mockRejectedValueOnce(Error('private detail'));
  const now = () => planned(day) + 1900;
  expect(await db.save('loans', day, parts, get, now)).toBe(1);
  const first = await db.read('loans', day);
  expect(first!.header.parts['arc/a']).toMatchObject({ state: 'saved', late: true });
  const resumed = await openArchive(drive);
  await resumed.save('loans', day, parts, get, now);
  const result = await resumed.read('loans', day);
  expect(result!.rows[0]).toEqual(first!.rows[0]);
  expect(result!.header.parts['base/a'].tries).toBe(2);
  const write = vi.spyOn(drive, 'replaceBytes');
  await resumed.save('loans', day, parts, get, now);
  expect(write).not.toHaveBeenCalled();
  expect(get.mock.calls.map((c) => c[1])).toEqual(['base/a', 'arc/a', 'base/a']);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/125981|private|jsonl|https/);
  log.mockRestore();
});
it('retries corrupt readback and rejects unknown formats and bad checksums', async () => {
  const { drive, data, props } = fixture(),
    db = await openArchive(drive);
  vi.spyOn(drive, 'downloadBytes').mockResolvedValueOnce(new Uint8Array([1]));
  const retry = vi.spyOn(drive, 'replaceBytes');
  await db.save('loans', day, ['base/a'], async () => ({ rows: [loan('base')] }));
  expect(retry).toHaveBeenCalledTimes(1);
  const name = [...data.keys()][0],
    v = gzipSync('{"format":88}');
  data.set(name, v);
  await expect(db.read('loans', day)).rejects.toThrow(/checksum/);
  props.get(name)!.sha256 = createHash('sha256').update(v).digest('hex');
  await expect(db.read('loans', day)).rejects.toThrow(/format/);
});
it('reports missing days and extends a stale counter to the next actual reading', async () => {
  const { drive } = fixture(),
    db = await openArchive(drive);
  for (const d of [day, '2026-01-03', '2026-01-04'])
    await db.save(
      'loans',
      d,
      ['base/a'],
      async () => ({ rows: [d.endsWith('4') ? loan('base', Math.exp((0.05 * 3) / 365), 259201) : loan('base')] }),
      () => planned('2026-01-05'),
    );
  expect(db.days('loans', '2026-01-04').map((d) => d.state)).toEqual(['filled', 'missing', 'filled', 'filled']);
  const r = await reader(async () => db).loanCost(loan('base'), day, '2026-01-03');
  expect(r?.rate).toBeCloseTo(0.05);
  expect(r?.extended).toBe(true);
});
