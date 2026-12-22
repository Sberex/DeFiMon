import { useMemo, useState } from 'react';
import { riskNames } from './components/institutional/position-rows';
import { money } from './history-format';
import { LOSSES, pieces, type Piece } from './losses';
import { Table } from './LossView';
import { STEPS, bridgeRisk, planStep, safeHealth, steppable, swapRisk, type StepKind, type StepResult } from './planned-step';
import type { Portfolio } from './types';
import './styles/losses.css';

const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), lost = (n: number) => Math.round(n) ? `−${whole(n)}` : '$0', pct = (part: number) => `${(part * 100).toFixed(1).replace(/\.0$/, '')}%`;
const LIMITS = LOSSES.limits, KINDS = [...Object.entries(STEPS).map(([id, s]) => [id, s.name] as const), ['swap', 'Swap one coin for another'] as const, ['bridge', 'Move money to another network'] as const];
type Kind = StepKind | 'swap' | 'bridge';
/** An empty field is not a zero: nothing is worked out until it holds a number. */
const read = (text: string, most = Infinity) => { const n = Number(text.replaceAll(',', '')); return text.trim() && Number.isFinite(n) && n >= 0 && n <= most ? n : null; };
function Field({ label, value, onChange, unit, before }: { label: string; value: string; onChange: (v: string) => void; unit?: string; before?: string }) {
  return <label className="step-field"><span>{label}</span><span className="step-input">{before && <i aria-hidden="true">{before}</i>}<input type="text" inputMode="decimal" aria-label={label} value={value} onChange={e => onChange(e.target.value)} />{unit && <i aria-hidden="true">{unit}</i>}</span></label>;
}

function LoanStep({ piece, kind, usd, fall }: { piece: Piece; kind: StepKind; usd: number; fall: number }) {
  const plan = planStep(piece, kind, usd, fall), wanted = safeHealth(piece); if (plan.refused) return <p className="notice" role="status">{plan.refused}</p>;
  const { without: now, with: then } = plan, closer = (then.saleAt ?? 1) < (now.saleAt ?? 1), extra = then.loss - now.loss;
  const health = (r: StepResult) => r.healthFactor === null ? 'No loan left' : <>{r.healthFactor.toFixed(3)}<small>{riskNames[r.risk]}</small></>;
  const row = (name: string, cell: (r: StepResult) => React.ReactNode) => ({ key: name, cells: [name, cell(now), cell(then)] });
  return <>
    <p className="step-answer" role="status"><strong>{then.forcedSale && !now.forcedSale ? `After this step, a ${pct(fall)} fall would lead to a forced sale.` : then.saleAt === null ? 'After this step there is no loan left, so nothing can be sold by force.' : closer ? 'This step brings a forced sale closer.' : 'This step moves a forced sale further away.'}</strong> {Math.abs(extra) >= 1 && `With a ${pct(fall)} fall you would lose ${whole(Math.abs(extra))} ${extra > 0 ? 'more' : 'less'} in this loan.`}</p>
    <Table name="If you don’t and if you do" columns={[{ label: 'What happens' }, { label: 'If you don’t', numeric: true }, { label: 'If you do', numeric: true }]} rows={[
      row('Health factor', health), row('A fall that starts a forced sale', r => r.saleAt === null ? 'None' : r.saleAt < 0.0005 ? 'Any' : pct(r.saleAt)),
      row(`You lose if the collateral falls ${pct(fall)}`, r => <>{lost(r.loss)}{r.forcedSale && <small className="loss-over">Forced sale, {whole(r.saleLoss)} of it</small>}</>),
      row(`Repay then to be back at ${wanted}`, r => r.repay >= 1 ? whole(r.repay) : 'Nothing'),
      row('Earns or costs a year', r => r.yearly === null ? 'Not known' : `${r.yearly < 0 ? '−' : '+'}${whole(Math.abs(r.yearly))}`),
      row(`Forced sale if the rate jumps ${LOSSES.rateJumpPoints} points`, r => r.healthFactor === null ? 'None' : r.yearly === null ? 'Not known' : r.days === null ? 'Never' : <span className={r.days < LIMITS.daysToReact ? 'loss-over' : undefined}>{r.days > 730 ? 'Over 2 years' : `${Math.floor(r.days)} days`}</span>),
    ]} />
    <p className="loss-note">The collateral falls and the debt does not. The lender’s price falls with it, and the loan is closed in full. Money you borrow or take out stays with you, so only this loan is tested. Interest is before rewards, at today’s rates.</p>
  </>;
}

/** "Try a step before you take it": the same fall in prices, once if you take the step and once if you don't. */
export function PlannedStepView({ portfolio, netValue }: { portfolio: Portfolio; netValue: number | null }) {
  const loans = useMemo(() => pieces(portfolio).filter(steppable).sort((a, b) => b.debt - a.debt), [portfolio]);
  const [kind, setKind] = useState<Kind>(loans.length ? 'borrow' : 'swap'), [chosen, setChosen] = useState(''), [amount, setAmount] = useState('1000'), [fallText, setFall] = useState<string | null>(null), [slippage, setSlippage] = useState('0.5');
  const piece = loans.find(p => p.id === chosen) ?? loans[0], usd = read(amount), fall = read(fallText ?? (piece?.pegged ? '2' : '20'), 99), limit = read(slippage, 100), loan = kind !== 'swap' && kind !== 'bridge';
  if (netValue === null || netValue <= 0) return null;
  const swap = usd !== null && limit !== null ? swapRisk(usd, limit) : null, bridge = usd !== null ? bridgeRisk(usd, netValue) : null;
  return <section className="loss-view" aria-label="Try a step before you take it">
    <div className="section-label"><h3>Try a step before you take it</h3></div>
    <p>DeFiMon works out what a step could cost. It only calculates: nothing is sent and nothing is saved.</p>
    <div className="step-form" role="group" aria-label="The step">
      <label className="step-field wide"><span>What you plan</span><select aria-label="What you plan" value={kind} onChange={e => setKind(e.target.value as Kind)}>{KINDS.filter(([id]) => loans.length || id === 'swap' || id === 'bridge').map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      {loan && piece && <label className="step-field wide"><span>Loan</span><select aria-label="Loan" value={piece.id} onChange={e => setChosen(e.target.value)}>{loans.map(p => <option key={p.id} value={p.id}>{p.protocol}, {p.chain}: {p.label}, owes {whole(p.debt)}</option>)}</select></label>}
      <Field label={loan ? `${STEPS[kind].amount}` : 'Amount'} before="$" value={amount} onChange={setAmount} />
      {loan && <Field label="Test a fall of" unit="%" value={fallText ?? (piece?.pegged ? '2' : '20')} onChange={setFall} />}
      {kind === 'swap' && <Field label="Slippage limit" unit="%" value={slippage} onChange={setSlippage} />}
    </div>
    {usd === null || loan && fall === null || kind === 'swap' && limit === null ? <p className="notice" role="status">Enter an amount{loan ? ' and a fall between 0 and 99%' : kind === 'swap' ? ' and a limit between 0 and 100%' : ''}.</p>
      : loan && piece ? <LoanStep piece={piece} kind={kind} usd={usd} fall={fall! / 100} />
      : kind === 'swap' ? <p className="step-answer" role="status"><strong>This swap could cost you up to {money(swap!.canLose)}.</strong> A bot can push the price until your limit is used up. Between coins worth the same, such as two dollar coins, {LIMITS.peggedSlippagePercent}% is enough: then it is at most {money(swap!.atRule)}. Check the full address of the coin you buy, because a fake coin takes everything.</p>
      : <p className="step-answer" role="status"><strong>All {whole(usd)} is at risk on the way: {pct(bridge!.share)} of your net value.</strong> {bridge!.parts > 1 ? `Your limit is ${LIMITS.oneBridgeTransferPercent}%, so send it in ${bridge!.parts} parts of up to ${whole(bridge!.most)}, each after the one before has arrived.` : `That is within your limit of ${LIMITS.oneBridgeTransferPercent}%.`}</p>}
  </section>;
}
