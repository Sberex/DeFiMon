import config from '../config/config.json';
import { chain, money } from './history-format';
import { STATEMENT_LINES } from './manifest';
import type { LedgerFileRow } from './wallet-months';
const MOST = config.manifest.losses.limits.peggedSlippagePercent;
/** Colour of a transaction type label (as in the approved design): positions blue, swaps grey, rewards and money in
 * green, internal moves (bridges between own networks) purple, money out red, spam amber, gas-only and failed muted. */
function typeTone(category: string): string {
  if (category === 'Position') return 'position';
  if (category === 'Swap') return 'swap';
  if (category === 'Reward' || category === 'Transfer in') return 'in';
  if (category === 'Transfer out') return 'out';
  if (category === 'Bridge' || category.startsWith('Internal move')) return 'internal';
  if (category === 'Spam') return 'spam';
  return 'muted';
}
export const TxHead = () => <thead><tr><th scope="col">Time (UTC)</th><th scope="col">Network</th><th scope="col">Type</th><th scope="col" className="numeric">Value</th><th scope="col">What changed</th></tr></thead>;
export function TxRow({ r }: { r: LedgerFileRow }) {
  const line = r.line && r.line !== 'moved' ? STATEMENT_LINES[r.line]?.name : null;
  return <tr><td>{r.time.slice(0, 16).replace('T', ' ')}</td><td>{chain(r.network)}</td><td><span className={`months-type ${typeTone(r.category)}`}>{r.category}</span>{line && <small className="months-sub">{line}</small>}</td><td className="numeric">{r.incomplete ? 'Incomplete' : money(r.valueUsd, true)}
    {r.realizedUsd !== undefined && <small className="months-sub">Realized {money(r.realizedUsd, true)}</small>}
    {r.gasUsd !== undefined && <small className="months-sub">Gas {money(-r.gasUsd, true)}</small>}</td><td>{r.description ?? r.changes}{(r.incomplete || !r.description) && r.notes && <small className="months-sub">{r.notes}</small>}{r.attack && <small className="months-sub">A bot traded right before and after this swap and took about {money(r.attack.usd)}</small>}{r.allowedPercent !== undefined && r.allowedPercent > MOST * 1.05 && <small className="months-sub">It would have accepted {r.allowedPercent}% less. Coins worth the same need no more than {MOST}%</small>}{r.events && r.events.length > 0 && <details className="months-sub"><summary>{r.events.length} events{r.method ? ` · method ${r.method}` : ''}</summary><ul>{r.events.map(e => <li key={e}>{e}</li>)}</ul></details>}<small className="months-sub months-hash">{r.hash}</small></td></tr>;
}
