// The paper run of the improved method: its name, its files in Google Drive and what the page may show of it.
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
import { digest } from '../markets.mjs';
import { bootstrap, drive } from '../storage.mjs';
import { account, balance } from './engine.mjs';
import { accuracy, advantage, performance } from './results.mjs';
export const runId = process.env.OPTIONS_IMPROVED_RUN_ID || cfg.strategyId;
const publicFields = [
  'accountId',
  'id',
  'asset',
  'kind',
  'slug',
  'side',
  'shares',
  'time',
  'end',
  'state',
  'reason',
  'first',
  'second',
  'cost',
  'fillUtc',
  'settledUtc',
  'profit',
  'payout',
];
function project(state, now) {
  const own = balance(state, now);
  const result = performance(state, now);
  return {
    accounts: [own],
    results: [result],
    capacity: null,
    forecast: { accuracy: accuracy(state.scores), advantage: advantage(state.scores) },
    events: state.events,
    health: state.health,
    missed: state.missed ?? 0,
    firstDay: state.firstDay,
    phase: own.paused ? 'paused' : state.phase,
    journal: state.journal
      .map((r) => ({ ...Object.fromEntries(publicFields.map((k) => [k, r[k]])), label: r.bin.label }))
      .reverse(),
  };
}
export const improvedRun = { run: runId, strategy: digest(cfg), project };
export const improvedDrive = () => drive(cfg.storage.folder);
/**
 * The run's two fixed files, found by name in the run's own Drive folder. Null while they don't exist.
 * Two files with one name would mean two ledgers, so that stops the run.
 */
export async function locate(client) {
  const [head, status] = await Promise.all(
    ['head', 'status'].map(async (kind) => {
      const name = `${kind}-${runId}.json`;
      const same = (await client.listContaining(name)).filter((f) => f.name === name);
      if (same.length > 1) throw Error('More than one ' + kind + ' file');
      return same[0]?.id ?? null;
    }),
  );
  if (!head !== !status) throw Error('Incomplete run files');
  return head ? { head, status } : null;
}
export const create = (client) => bootstrap(client, improvedRun);
/** Settings of the read-only API for this run. */
export const improvedView = {
  ...improvedRun,
  version: cfg.strategyId,
  profiles: [account],
  async files(client) {
    // `peek` never creates the folder: a visitor of the page must not write to Drive.
    return (await client.peek(`head-${runId}.json`)) ? locate(client) : null;
  },
  busy: () => false,
  late: (beat, utc, now) =>
    !(now - Math.min(beat ?? NaN, Date.parse(utc)) <= cfg.schedule.staleAfterSeconds * 1000 && beat <= now + 500),
};
