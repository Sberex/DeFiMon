import { isDeepStrictEqual } from 'node:util';
import { attempt, balance, confirm, day, money, profiles, quote, settle } from './engine.mjs';
import { read, headOf, run } from './storage.mjs';
import { digest } from './markets.mjs';
import cfg from '../../docs/options/strategy-v1.json' with { type: 'json' };

function check(ok, revision) {
  if (!ok) throw Error('Options replay mismatch at revision ' + revision);
}

// Reconstruct only from the preceding checkpoint and evidence available at
// this revision. The end-of-run journal must never seed an earlier decision.
export function replayJournal(previous, batch) {
  const { key, evidence, revision } = batch;
  const now = Date.parse(batch.utc);
  const [kind, raw] = key.split('-');
  const slot = Number(raw);
  const rows = structuredClone(previous);
  check(Number.isFinite(now) && Number.isSafeInteger(slot), revision);
  if (kind === 'entry') {
    const timely = now >= slot && now - slot <= cfg.schedule.decisionDeadlineMs;
    check(timely === evidence.onTime && typeof evidence.enabled === 'boolean', revision);
    if (timely && evidence.enabled) {
      for (const data of Object.values(evidence.batch)) {
        for (const s of data?.items ?? []) {
          if (s.prices && now - s.reference.at <= 3000 && Object.values(s.books).every((b) => now - b.at <= 3000))
            rows.push(...attempt(rows, s, now));
        }
      }
    }
  } else if (kind === 'confirmation' || kind === 'restart') {
    for (const row of rows.filter((r) => r.state === 'reserved')) {
      if (kind === 'restart') Object.assign(row, { state: 'skipped', reason: 'INTERRUPTED' });
      else
        confirm(
          row,
          evidence[row.asset]?.items.find((s) => s.event.end === row.end),
          now,
        );
    }
  } else if (kind === 'settlement') {
    for (const row of rows.filter((r) => r.state === 'open')) {
      const id = row.bin.id;
      if (!Object.hasOwn(evidence, id)) continue;
      const result = evidence[id];
      const a = profiles.find((p) => p.accountId === row.accountId);
      if (result?.pay) {
        check(
          slot >= row.end &&
            result.pay.length === 2 &&
            result.pay.every((x) => Number.isInteger(x) && x >= 0) &&
            result.pay[0] + result.pay[1] === 1000000,
          revision,
        );
        settle(row, result, slot);
        if (balance(a, rows, slot).paused) row.lossPause = true;
      } else {
        const mark = quote(result, row.side, 0, a, 1, true);
        row.mark = typeof mark === 'number' ? money(mark) : null;
        row.markTime = slot;
      }
    }
  } else check(kind === 'preview', revision);
  return rows;
}

export async function replay(c, headId, limit = 12) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw Error('Choose 1–1000 revisions');
  const head = await headOf(c, headId);
  if (!head.revision) throw Error('No committed observations');
  let batch = await read(c, head.batch);
  let current = await read(c, head.ledger);
  check(digest(current) === head.ledgerHash && isDeepStrictEqual(head.ledger, batch.ledger), head.revision);
  const stats = { revision: head.revision, checked: 0, entries: 0, confirmations: 0, settlements: 0 };
  for (let i = head.revision; i > 0 && stats.checked < limit; i--) {
    check(batch.runId === run && batch.revision === i && Boolean(batch.previous) === i > 1, i);
    const before = i > 1 ? await read(c, batch.previous) : null;
    if (before) check(before.revision === i - 1 && before.runId === run, i);
    const prior = before ? await read(c, before.ledger) : { journal: [] };
    if (batch.key.startsWith('entry-')) {
      stats.entries++;
      check(!batch.evidence.enabled || day(+batch.key.slice(6)) >= current.firstDay, i);
    }
    if (batch.key.startsWith('confirmation-')) stats.confirmations++;
    if (batch.key.startsWith('settlement-')) stats.settlements++;
    const rows = replayJournal(prior.journal, batch);
    check(isDeepStrictEqual(rows, current.journal), i);
    for (const a of profiles) {
      const account = balance(a, rows, Date.parse(batch.utc));
      const net = rows
        .filter((r) => r.accountId === a.accountId)
        .reduce(
          (sum, r) => sum + Math.round(Number(r.payout ?? 0) * 1e5) - Math.round(Number(r.cost ?? 0) * 1e5),
          0,
        );
      check(
        Math.round(+account.cash * 1e5) === Math.round(+a.initialCash * 1e5) + net && +account.available >= 0,
        i,
      );
    }
    stats.checked++;
    batch = before;
    current = prior;
  }
  return stats;
}
