import { useEffect, useMemo, useState } from 'react';
import { apiUrl } from './api';
import { MonitorStatus } from './MonitorStatus';
import { networkNames, networkOrder } from './networks';
import { fitsNow, parseRoomAlertInput, roomAmount, roomKey, type RoomAlert, type RoomAlertInput, type RoomCoin, type RoomMarket, type RoomMarketNow } from './room-alerts';
import { walletFetch } from './sign-in';
import { parseWalletHistory, type SavedWallet, type WalletHistoryResponse } from './wallet-history';
import './styles/losses.css';
import config from '../config/config.json' with { type: 'json' };
/** "Room in a full market" on the Alerts page: a market and a coin are chosen from lists, so the wallet needs no position there. */
const idOf = (m: Pick<RoomMarket, 'network' | 'protocol' | 'market'>) => `${m.network}/${m.protocol}/${m.market}`;
/** The checks run about every 5 minutes, and may be late. */
const FIRST_CHECK = 15 * 60_000;
/** Less than this part of the cap left is called full. */
const isFull = (c: RoomCoin) => c.free !== null && c.cap !== null && c.free < c.cap / 1000;
const inList = (c: RoomCoin) => !c.open ? 'takes no deposits' : isFull(c) ? 'full' : `${roomAmount(c.free!)} fit`;
const now = (c: RoomCoin) => !c.open ? `This market takes no deposits of ${c.symbol} now.` : `The cap is ${roomAmount(c.cap!)} ${c.symbol}. ${isFull(c) ? `The market is full: ${c.free ? `only ${roomAmount(c.free)} ${c.symbol} fits` : 'nothing fits'} now.` : `${roomAmount(c.free!)} ${c.symbol} fits now.`}`;
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl(path), { signal }); if (!response.ok) throw new Error(); return response.json() as Promise<T>;
}
export function RoomAlerts({ address, wallet, onSaved }: { address: string; wallet: SavedWallet; onSaved: (response: WalletHistoryResponse) => void }) {
  const on = (wallet.roomAlerts ?? []).filter(a => a.enabled);
  const [adding, setAdding] = useState(false), [markets, setMarkets] = useState<RoomMarket[] | null>(null), [chosen, setChosen] = useState(''), [shown, setShown] = useState<RoomMarketNow | null>(null), [reserve, setReserve] = useState(''), [least, setLeast] = useState('');
  const [failed, setFailed] = useState(0), [saving, setSaving] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const needed = adding || on.length > 0;
  useEffect(() => {
    if (!needed || markets) return; const abort = new AbortController();
    read<{ markets: RoomMarket[] }>('/api/room-markets', abort.signal).then(r => setMarkets(r.markets), () => { if (!abort.signal.aborted) setError('The list of markets could not be loaded. Try again.'); });
    return () => abort.abort();
  }, [needed, markets, failed]);
  useEffect(() => {
    setShown(null); setReserve(''); setLeast(''); if (!chosen) return; const abort = new AbortController(); setError('');
    read<RoomMarketNow>(`/api/room-markets/${chosen}`, abort.signal).then(setShown, () => { if (!abort.signal.aborted) setError('This market could not be read. Try again.'); });
    return () => abort.abort();
  }, [chosen, failed]);
  // The fullest first, because those are waited for. Coins that the market takes no deposits of come last.
  const coins = useMemo(() => (shown?.coins ?? []).filter(c => c.cap !== null).sort((a, b) => Number(b.open) - Number(a.open) || a.free! / a.cap! - b.free! / b.cap! || a.symbol.localeCompare(b.symbol)), [shown]);
  const coin = coins.find(c => c.reserve === reserve), byNetwork = networkOrder.flatMap(n => { const list = (markets ?? []).filter(m => m.network === n); return list.length ? [[n, list] as const] : []; });
  const nameOf = (a: RoomAlert) => { const m = markets?.find(m => idOf(m) === idOf(a)); return m ? `${m.name} on ${networkNames[m.network]}` : networkNames[a.network]; };
  const before = coin && shown && on.find(a => roomKey(a) === roomKey({ ...shown.market, reserve: coin.reserve }));
  const wanted = Number(least.trim().replace(',', '.'));
  function choose(next: string) {
    const c = coins.find(x => x.reserve === next), old = c && shown && on.find(a => roomKey(a) === roomKey({ ...shown.market, reserve: next }));
    setReserve(next); setMessage(''); setLeast(String(old?.least ?? c?.suggested ?? ''));
  }
  async function save(input: RoomAlertInput, done: string) {
    setSaving(true); setError(''); setMessage('');
    try {
      const response = await walletFetch(address, `/api/wallet-history/${address}/room-alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }), result: WalletHistoryResponse & { error?: string } = await response.json();
      if ((response.status === 409 || response.status === 400) && result.error) { setError(result.error); return; }
      if (!response.ok || result.wallet?.address.toLowerCase() !== address.toLowerCase()) throw new Error();
      result.wallet = parseWalletHistory({ version: 1, wallets: [result.wallet] }).wallets[0]; onSaved(result); setMessage(done);
      if (input.enabled) { setAdding(false); setChosen(''); }
    } catch { setError('The alert could not be saved. Try again.'); } finally { setSaving(false); }
  }
  function submit(event: React.FormEvent) {
    event.preventDefault(); if (!shown || !coin || saving) return;
    let input; try { input = parseRoomAlertInput({ network: shown.market.network, protocol: shown.market.protocol, market: shown.market.market, reserve: coin.reserve, least: wanted, enabled: true }); } catch { setError(`Enter how much ${coin.symbol} has to fit, above zero.`); return; }
    void save(input, `Saved. You get a message when at least ${roomAmount(input.least)} ${coin.symbol} fits.`);
  }
  return <article className="protocol room-alerts" aria-label="Room in full markets"><div className="protocol-heading"><h3>Room in full markets</h3></div><div className="alert-form">
    <p className="alert-note">Many markets take only so much of each coin, up to a cap. Choose a full market here and get a message at the next check after there is room for your amount. You need no position there.</p>
    {on.length > 0 && <><ul className="room-list">{on.map(a => <li key={roomKey(a)}><span><strong>{a.symbol}</strong> in {nameOf(a)}<small>when at least {roomAmount(a.least)} {a.symbol} fits</small></span><button type="button" className="secondary" disabled={saving} aria-label={`Turn off ${a.symbol} in ${nameOf(a)}`} onClick={() => { const { symbol, updatedAt: _u, ...input } = a; void save({ ...input, enabled: false }, `The alert for ${symbol} is off.`); }}>Turn off</button></li>)}</ul>{on.every(a => Date.now() - Date.parse(a.updatedAt) < FIRST_CHECK) ? <p className="alert-note">The first check comes in about 5 minutes.</p> : <MonitorStatus wallet={wallet} kind="room" />}</>}
    {!adding ? <button type="button" className="secondary" onClick={() => { setAdding(true); setMessage(''); }}>{on.length ? 'Add another market' : 'Choose a market'}</button>
      : <form className="step-form" aria-label="Wait for room in a market" onSubmit={submit}>
        <label className="step-field wide"><span>Market</span><select aria-label="Market" value={chosen} disabled={!markets || saving} onChange={e => { setMessage(''); setChosen(e.target.value); }}><option value="">{markets ? 'Choose a market' : 'Loading markets…'}</option>{byNetwork.map(([n, list]) => <optgroup key={n} label={networkNames[n]}>{list.map(m => <option key={idOf(m)} value={idOf(m)}>{m.name}</option>)}</optgroup>)}</select></label>
        {chosen && <label className="step-field"><span>Coin</span><select aria-label="Coin" value={reserve} disabled={!shown || saving} onChange={e => choose(e.target.value)}><option value="">{!shown ? error ? 'Not loaded' : 'Loading coins…' : coins.length ? 'Choose a coin' : 'No coin has a cap here'}</option>{coins.map(c => <option key={c.reserve} value={c.reserve}>{c.symbol}: {inList(c)}</option>)}</select></label>}
        {coin && <label className="step-field"><span>Tell me from</span><span className="step-input"><input type="text" inputMode="decimal" aria-label={`At least this much ${coin.symbol}`} value={least} disabled={saving} onChange={e => { setLeast(e.target.value); setError(''); }} /><i aria-hidden="true">{coin.symbol}</i></span></label>}
        {coin && <button className="secondary" type="submit" disabled={saving}>{saving ? 'Saving…' : before ? 'Save new amount' : 'Tell me'}</button>}
        {coin && shown && <p className="alert-note room-now">{now(coin)}{wanted > 0 && fitsNow(coin) >= wanted ? ' Your amount fits already, so the first message comes at the next check.' : ''}{coin.priceUsd && wanted > 0 ? ` ${roomAmount(wanted)} ${coin.symbol} is worth about $${Math.round(wanted * coin.priceUsd).toLocaleString('en-US')}.` : ''} After a message it stays quiet until the market filled up again, or until {config.alerts.roomAgainTimes === 2 ? 'twice' : `${config.alerts.roomAgainTimes} times`} as much fits. <a href={shown.market.url} target="_blank" rel="noreferrer">Open the lender’s page ↗</a></p>}
        {shown && !shown.complete && <p className="alert-note room-now">Some coins of this market could not be read and are missing in the list.</p>}
      </form>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error} {(adding && (!markets || chosen && !shown)) && <button type="button" className="secondary" onClick={() => { setError(''); setFailed(n => n + 1); }}>Try again</button>}</p>}
  </div></article>;
}
