import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { HistoryPnl } from '../src/HistoryPnl';
import { rebuildNetwork } from '../server/tx-history/rebuild';
import { matchBridges } from '../server/tx-history/bridges';
import { buildReport } from '../server/tx-history/report';
import type { PriceBook } from '../server/tx-history/prices';
import type { InterpretedTx } from '../server/tx-history/types';

const start = Date.UTC(2026, 0, 1)/1000, feb = Date.UTC(2026, 1, 1)/1000, end = Date.UTC(2026, 2, 1)/1000;
const prices: PriceBook = { gaps: [], rateSources: {}, rate: () => null,
  price: (_, token, t) => token === 'missing' ? null : token === 'coin' ? (t < feb ? 2000 : 2500) : 1 };
type Amounts = Record<string, number>;
function network(events: [number, InterpretedTx['category'], Amounts, number?, string?][], closing: Amounts, network: 'ethereum'|'base' = 'ethereum', smartAt?: Map<number, Map<string, Map<string, number>>>) {
  const map = (amounts: Amounts) => new Map(Object.entries(amounts).map(([k,v]) => [network+'|'+(k.includes('|') ? k : 'wallet|'+k),v]));
  return rebuildNetwork({network, prices, smartAt, boundaries:[start,feb], anchorTime:end, holdings:map(closing),
    locations:new Map(), anchorRates:new Map(), rateLinks:new Map(),
    events:events.map(([timestamp,category,changes,gasNative,note],i) => ({network, category, timestamp, hash:'tx'+i,
      gasNative, deltas:map(changes), rates:[], opened:[], notes:note?[note]:[], block:i,index:0}))});
}
function report(...results: ReturnType<typeof network>[]) {
  const symbol = (_:unknown,t:string)=>t;
  const data = buildReport({address:'0x1',anchorFile:null,from:start,anchorTime:end,boundaries:[start,feb],results,prices,
    ...matchBridges(results.flatMap(r=>r.ledger),symbol),symbol,locations:new Map(),notRebuilt:[],spamRemoved:0,notes:[]});
  for (const m of data.report.months) {
    const p = m.pnl!;
    expect(p.total).toBeCloseTo(m.netValueEnd-m.netValueStart-m.moneyInOut-m.unexplained, 2);
    expect(p.total).toBeCloseTo(p.netOperating+p.realized+p.unrealized,2);
    // The Manifest's statement explains the same change in value, from its own bookings.
    const s = data.report.statement!.find(x=>x.month===m.month)!;
    expect(s.opening+s.totals.external+s.totals.totalPnl+s.totals.notClassified).toBeCloseTo(s.closing,1);
    expect(s.totals.external).toBeCloseTo(m.moneyInOut,1); expect(s.totals.notClassified).toBeCloseTo(m.unexplained,1); expect(s.totals.totalPnl).toBeCloseTo(p.total,1);
    expect(s.unclassifiedIn+s.unclassifiedOut).toBeCloseTo(s.totals.notClassified,1);
  }
  for (const row of data.ledger) if (row.category!=='Spam') expect(row.line).toBeDefined();
  return data;
}
describe('economic history',()=>{
  it('books an execution loss exceeding $50 immediately, with gas separate',()=>{
    const {report:r,ledger}=report(network([[start+5,'Swap',{cash:-100000,other:99945,native:-5},5]],{other:99945}));
    expect(r.months[0].pnl).toMatchObject({execution:-55,gas:-5,total:-60});
    expect(ledger[0].realizedUsd).toBe(-55);
    expect(r.netValueByChain[0].other).toEqual([0,0,0]);
  });
  it('releases weighted gains on partial disposal without counting January appreciation again',()=>{
    const {report:r}=report(network([[start+1,'Swap',{cash:-2000,coin:1}],[feb+1,'Swap',{cash:-2500,coin:1}],
      [feb+2,'Position',{coin:-1,'pool|coin':1}],[feb+3,'Swap',{coin:-1,cash:2500}]],{cash:2500,'pool|coin':1}));
    expect(r.months[0].pnl).toMatchObject({realized:0,unrealized:500,total:500});
    expect(r.months[1].pnl).toMatchObject({realized:250,unrealized:-250,total:0});
    const html=renderToStaticMarkup(createElement(HistoryPnl,{months:r.months}));
    expect(html).toContain('Realized trading P&amp;L'); expect(html).toContain('+$500.00');
  });
  it('records liquidation loss and treats a large external withdrawal as capital plus gas',()=>{
    const {report:r}=report(network([[start+1,'Position',{'pool|cash':10000,'pool|collateral':-10500},0,'Liquidation'],
      [start+2,'Transfer out',{cash:-20000,native:-5},5]],{}));
    expect(r.months[0]).toMatchObject({moneyInOut:-20000,unexplained:0,liquidations:1,pnl:{liquidation:-500,gas:-5,total:-505}});
  });
  it('carries principal in transit and books the bridge difference only on arrival',()=>{
    const {report:r}=report(network([[feb-300,'Bridge',{cash:-100000,native:-5},5]],{}),
      network([[feb+100,'Bridge',{cash:99970}]],{cash:99970},'base'));
    expect(r.months[0]).toMatchObject({netValueEnd:100000,moneyInOut:0,income:{bridgeCosts:0},unexplained:0,pnl:{total:-5}});
    expect(r.months[1]).toMatchObject({netValueStart:100000,moneyInOut:0,income:{bridgeCosts:-30},unexplained:0,pnl:{total:-30}});
    expect(r.bridges.costUsd).toBe(-30);
  });
  it('preserves basis across an internal bridge',()=>{
    const {report:r}=report(network([[feb+1,'Bridge',{coin:-1}]],{}),
      network([[feb+2,'Bridge',{coin:1}],[feb+3,'Swap',{coin:-1,cash:2500}]],{cash:2500},'base'));
    expect(r.months[1].pnl).toMatchObject({realized:500,unrealized:-500,total:0});
  });
  it('moves accumulated pool gains from unrealized to realized on closure',()=>{
    const snapshots = new Map([start,feb].map(t => [t,new Map([['univ3:1',new Map([['cash',t===start?100:110]])]])] as const));
    const {report:r}=report(network([[feb+1,'Position',{'univ3:1|cash':-115,cash:115}]],{cash:115},'ethereum',snapshots));
    expect(r.months[0]).toMatchObject({unexplained:0,pnl:{unrealized:10,realized:0,total:10}});
    expect(r.months[1]).toMatchObject({unexplained:0,pnl:{unrealized:-10,realized:15,total:5}});
  });
  it('leaves a position with a missing counterpart unexplained',()=>{
    const {report:r}=report(network([[start+1,'Position',{'pool|cash':5000}]],{'pool|cash':5000}));
    expect(r.months[0]).toMatchObject({unexplained:5000,pnl:{unresolved:1,total:0}});
  });
  it('does not match unrelated one-sided or unpriced orders',()=>{
    const {report:r,ledger}=report(network([[start+1,'Swap',{cash:-1200}],[start+2,'Swap',{other:1190}],
      [start+3,'Swap',{cash:-100,missing:1}]],{other:1190,missing:1}));
    expect(r.months[0]).toMatchObject({unexplained:-110,pnl:{unresolved:3,realized:0,total:0}});
    expect(ledger.every(r=>r.incomplete && r.realizedUsd===undefined)).toBe(true);
  });
});
