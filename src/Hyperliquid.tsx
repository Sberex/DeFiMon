import { farApart, largePart, type MarketFacts } from './bad-day';
import { MerklNow } from './Pools';
import { ProtocolLogo } from './ProtocolLogo';
import type { ReactNode } from 'react';
import { usd } from './components/institutional/position-rows';
import { hyperliquidTotals, liquidationDistance, type HyperliquidAccount, type HyperliquidMode, type HyperliquidResult, type HyperliquidStake } from './hyperliquid';
const SMALL_USD = 0.01;
export const amount = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 7 }), price = (n: number | null) => n === null ? 'None' : n.toLocaleString('en-US', { maximumSignificantDigits: 6 });
export const percent = (n: number | null, signed = false) => n === null ? 'Unavailable' : `${signed && n > 0 ? '+' : ''}${(n * 100).toFixed(2)}%`;
export const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const modes: Record<HyperliquidMode, string> = { separate: 'Trading and coins kept apart', unified: 'One balance for trading and coins', 'portfolio-margin': 'Portfolio margin' };
const vaultUrl = (address: string) => `https://app.hyperliquid.xyz/vaults/${address}`, explorerUrl = (address: string) => `https://app.hyperliquid.xyz/explorer/address/${address}`;

/** Said only when the exchange's price is well away from the price outside. */
export const ApartNote = ({ facts }: { facts?: MarketFacts }) => { const apart = farApart(facts); return apart === null ? null : <small className="market-note">{(Math.abs(apart) * 100).toFixed(1)}% {apart > 0 ? 'above' : 'below'} the price outside</small>; };
export function Table({ name, head, wide = false, place = 'Hyperliquid', children }: { name: string; head: string[]; wide?: boolean; place?: string; children: ReactNode }) {
  return <><h4 className="hyperliquid-table-title">{name}</h4>{wide && <p className="table-scroll-hint">Swipe the table to see more</p>}<div className="table-wrap"><table className={`hyperliquid-table${wide ? ' wide' : ''}`}><caption className="sr-only">{name} on {place}</caption><thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div></>;
}

/** Rewards and price apart: a falling price must not hide the rewards, and a rising one is no yield. */
function Staked({ stake: s, dollars, signed }: { stake: HyperliquidStake; dollars: (n: number | null) => string; signed: (n: number) => string }) {
  const m = s.month, line = (n: number | null) => n === null ? 'Unavailable' : signed(n);
  return <Table name="Staking" wide head={['Coin', 'Amount', 'Value', 'Rewards, last 30 days', 'Price change, last 30 days', 'Withdrawal']}>
    <tr><td><strong>HYPE, staked</strong>{!!s.suspended && <small>{amount(s.suspended)} with a suspended validator, which pays nothing</small>}</td>
      <td>{amount(s.amount)}{s.leaving > 0 && <small>{amount(s.leaving)} on its way out</small>}</td><td>{dollars(s.valueUsdc)}</td>
      <td>{m ? line(m.rewardsUsdc) : 'Unavailable'}{m && <small>{amount(m.rewards)} HYPE{m.rate !== null && `, ${percent(m.rate)} a year`}</small>}</td><td>{m ? line(m.priceUsdc) : 'Unavailable'}</td>
      <td>{s.freeOn === null ? '8 days' : `Last coins free on ${day(s.freeOn)}`}<small>{s.freeOn === null ? '1 with the validator, 7 in the queue' : 'Others take 8 days'}</small></td></tr>
  </Table>;
}

function Account({ account: a, usdc, risk }: { account: HyperliquidAccount; usdc: number | null; risk: boolean }) {
  const dollars = (n: number | null) => usd(n === null || usdc === null ? null : n * usdc);
  const small = (n: number | null) => n !== null && usdc !== null && Math.abs(n * usdc) < SMALL_USD;
  const shown = a.balances.filter(b => !small(b.valueUsdc)), hidden = a.balances.length - shown.length, signed = (n: number) => `${n > 0 && usdc !== null ? '+' : ''}${dollars(n)}`;
  return <div className="position hyperliquid-account">
    <div className="position-title"><div className="position-identity">
      <h3>{a.name === null ? 'Main account' : `Sub-account ${a.name}`}</h3>
      <p className="position-market-links"><a href={explorerUrl(a.address)} target="_blank" rel="noreferrer"><code>{a.address}</code> ↗</a></p>
    </div><strong>{dollars(a.netUsdc)}</strong></div>
    <p className="hyperliquid-account-note">{modes[a.mode]}{a.margin && ` · Margin in use ${percent(a.margin.ratio)}; forced closing starts at ${(a.margin.limit * 100).toFixed(0)}%`}</p>
    {a.perps.length > 0 && <Table name="Open positions" wide head={['Market', 'Size', 'Entry price', 'Price now', 'Forced closing price', 'Unrealized P&L', 'Margin', 'Funding']}>
      {a.perps.map(p => { const room = liquidationDistance(p); return <tr key={`${p.dex}:${p.coin}`}>
        <td><strong>{p.coin}</strong><small>{p.side === 'long' ? 'Long' : 'Short'} · {p.leverage}× {p.isolated ? 'isolated' : 'cross'}</small>{p.dex && <small>{p.dex} market</small>}</td>
        <td>{amount(p.size)} {p.coin}<small>{dollars(p.valueUsdc)}</small>{largePart(p.valueUsdc, p.facts) !== null && <small className="market-note">Large for this market</small>}</td>
        <td>{price(p.entryPrice)}</td><td>{price(p.markPrice)}<ApartNote facts={p.facts} /></td>
        <td>{price(p.liquidationPrice)}{room !== null && <small>{room >= 1 ? `${Math.round(room * 100).toLocaleString('en-US')}%` : percent(room)} away</small>}</td>
        <td>{signed(p.unrealizedPnlUsdc)}</td><td>{dollars(p.marginUsdc)}</td>
        <td>{signed(p.fundingUsdc)} since opened<small>{p.fundingApr === null ? 'Current rate unavailable' : `Now ${p.fundingApr < 0 ? 'pays' : 'receives'} ${percent(Math.abs(p.fundingApr))} a year`}</small></td>
      </tr>; })}
    </Table>}
    {!risk && a.vaults.length > 0 && <Table name="Vaults" wide head={['Vault', 'Your money', 'Your P&L, all time', 'The vault, last 30 days', 'Withdrawal', 'Whole vault']}>
      {a.vaults.map(v => <tr key={v.address}>
        <td><strong><a href={vaultUrl(v.address)} target="_blank" rel="noreferrer">{v.name ?? 'Vault'} ↗</a></strong><small><code>{v.address}</code></small>{v.leads && <small>You lead this vault</small>}{v.closed && <small>Closed to new deposits</small>}</td>
        <td>{dollars(v.equityUsdc)}{!!v.leaderPartUsdc && <small>After the leader’s {percent(v.leaderFee)} of the profit, {dollars(v.leaderPartUsdc)}. Hyperliquid shows {dollars(v.equityUsdc + v.leaderPartUsdc)}</small>}{v.leaderPartUsdc === null && <small>Before the leader’s part of the profit, which could not be read</small>}{v.since !== null && <small>Since {day(v.since)}</small>}</td>
        <td>{v.allTimePnlUsdc === null ? 'Unavailable' : signed(v.allTimePnlUsdc)}<MerklNow position={v} /></td>
        <td>{v.month === null ? 'Unavailable' : <>{percent(v.month.result, true)}{v.month.days < 30 && ` in ${v.month.days} days`}<small>Largest fall {percent(v.month.fall)}, ever {percent(v.month.largestFall)}</small></>}</td>
        <td>{v.lockedUntil === null ? 'Not locked' : `Locked until ${day(v.lockedUntil)}`}</td>
        <td>{dollars(v.vaultUsdc)}{v.payableUsdc !== null && <small>{dollars(v.payableUsdc)} can be paid out now</small>}</td>
      </tr>)}
    </Table>}
    {!risk && a.staked && <Staked stake={a.staked} dollars={dollars} signed={signed} />}
    {a.loans.length > 0 && <Table name="Lending" head={['Coin', 'Supplied', 'Supply APR', 'Borrowed', 'Borrow APR']}>
      {a.loans.map(l => <tr key={l.symbol}><td><strong>{l.symbol}</strong></td><td>{l.supplied ? amount(l.supplied) : '—'}{l.supplied > 0 && <small>{dollars(l.suppliedUsdc)}</small>}</td><td>{l.supplied ? percent(l.supplyApr) : '—'}</td><td>{l.borrowed ? amount(l.borrowed) : '—'}{l.borrowed > 0 && <small>{dollars(l.borrowedUsdc)}</small>}</td><td>{l.borrowed ? percent(l.borrowApr) : '—'}</td></tr>)}
    </Table>}
    {a.loanHealthFactor !== null && <p className="hyperliquid-account-note">Health factor of the loans, from Hyperliquid: {a.loanHealthFactor.toFixed(4)}. It counts pledged coins at the share Hyperliquid lends against them.</p>}
    {!risk && (shown.length > 0 || a.perpUsdc !== 0) && <Table name="Balances" head={['Where', 'Amount', 'Value']}>
      {a.perpUsdc !== 0 && <tr><td><strong>Trading balance</strong><small>Includes unrealized P&L</small></td><td>—</td><td>{dollars(a.perpUsdc)}</td></tr>}
      {shown.map((b, i) => <tr key={`${b.symbol}:${i}`}><td><strong>{b.symbol}</strong>{b.outcome && <small>Share in a yes/no market</small>}{b.symbol === 'USDC' && a.mode !== 'separate' && <small>{b.amount < 0 ? 'Borrowed for trading' : 'Includes unrealized P&L'}</small>}</td><td>{amount(b.amount)}</td><td>{dollars(b.valueUsdc)}</td></tr>)}
    </Table>}
    {!risk && hidden > 0 && <p className="hyperliquid-account-note">{hidden} balance{hidden === 1 ? '' : 's'} under $0.01 not listed.</p>}
  </div>;
}

export function HyperliquidView({ result, risk = false }: { result?: HyperliquidResult | null; risk?: boolean }) {
  if (!result) return null;
  const t = hyperliquidTotals(result), accounts = result.accounts.filter(a => !risk || a.perps.length > 0 || a.loans.some(l => l.borrowed > 0));
  if (!accounts.length && (risk || !result.warnings.length)) return null;
  const parts: [string, number | null][] = [['Trading and coins', t.tradingUsd], ['Vaults', t.vaultsUsd], ['Lending, after loans', t.loansUsd], ['Staked HYPE', t.stakedUsd]];
  return <section aria-label="Hyperliquid" className="protocol hyperliquid">
    <div className="protocol-heading"><div className="protocol-name"><ProtocolLogo id="hyperliquid" name="Hyperliquid" /><div><h3><a href="https://app.hyperliquid.xyz/" target="_blank" rel="noreferrer">Hyperliquid ↗</a></h3><small>{risk ? 'Open positions and loans' : 'Trading positions, vaults, coins, lending and staking'}</small></div></div><span className={`status ${result.status}`}>{result.status === 'ok' ? 'Checked' : result.status === 'partial' ? 'Partially checked' : 'Unavailable'}</span></div>
    {accounts.length > 0 && <div className="protocol-interest"><div className="protocol-interest-totals">
      {!risk && <strong>Net value {usd(result.usdcUsd === null ? null : t.valueUsd)}</strong>}
      {!risk && parts.filter(([, v]) => v === null || Math.abs(v) >= SMALL_USD).map(([name, v]) => <span key={name}>{name} {usd(v)}</span>)}
      {t.positions > 0 && <><span>{t.positions} open position{t.positions === 1 ? '' : 's'}, size {usd(t.exposureUsd)}</span><span>Unrealized P&L {usd(t.unrealizedUsd)}</span></>}
    </div><p>{risk ? 'Hyperliquid closes a position by force when the price reaches its forced closing price. For cross positions that price moves with the rest of the account.' : 'Unrealized P&L is already inside the balances and is not added again. Funding, vault results, lending interest and staking rewards are not in Monthly NPL.'}</p></div>}
    {result.warnings.map(w => <p key={w} className="notice protocol-warning">{w}</p>)}
    {accounts.map(a => <Account key={a.address} account={a} usdc={result.usdcUsd} risk={risk} />)}
    {accounts.length > 0 && !risk && <details className="wallet-coverage"><summary>How these figures work</summary>
      <p>Read from Hyperliquid’s public API at {new Date(result.updatedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC. It always answers with the current state, so these figures are not tied to a block.</p>
      <p>Hyperliquid counts in USDC. DeFiMon turns that into dollars with the Chainlink USDC price{result.usdcUsd === null ? ', which could not be read' : ` (${result.usdcUsd.toFixed(5)})`}. Coins use the price of their own market on Hyperliquid; a coin that is hardly traded may sell for less.</p>
      <p>Each account is compared with Hyperliquid’s own total. Its total still holds the vault leaders’ part of the profit, which is taken at a withdrawal, so DeFiMon takes it off first.</p>
      <p>A vault’s result comes from the vault’s own record of its value and profit. It trades, so this is a result and not a rate of interest. A fall between two points of the record is not seen. Staking rewards count at the price of the day they came.</p>
    </details>}
  </section>;
}
