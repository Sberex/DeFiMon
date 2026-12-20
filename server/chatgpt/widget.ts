// Self-contained MCP Apps resource. No remote scripts, storage or wallet connection.
export const widget = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark;--muted:light-dark(#53637c,#b7c6de);--line:light-dark(#dfe5f0,#364355)}
body{margin:0;font:14px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}
header{background:#162c58;color:white;padding:20px;border-radius:15px}
small,time{color:var(--muted);font-size:12px}header small{color:#c6dbff}
h1{font-size:clamp(23px,6vw,34px);margin:4px 0;overflow-wrap:anywhere}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin:16px 4px}
b{display:block;overflow-wrap:anywhere}summary{font-weight:600;cursor:pointer;padding:12px 4px}
article{display:flex;justify-content:space-between;gap:8px;border-top:1px solid var(--line);padding:10px 4px;overflow-wrap:anywhere}
.risk{text-align:right;flex:0 0 42%}.risk strong{display:block}time{display:block;margin:10px 4px}
</style></head><body>
<header><small id="owner">SBEREX / DeFiMon</small><h1 id="net">Checking portfolio…</h1><span id="coverage"></span></header>
<section id="metrics"></section><details open><summary id="title">Lending positions</summary><div id="rows"></div></details>
<time id="stamp"></time>
<script>
const el=id=>document.getElementById(id);
const usd=n=>Number.isFinite(n)?n.toLocaleString('en-US',{style:'currency',currency:'USD'}):'Unknown';
function add(parent,tag,text){
  const node=document.createElement(tag);
  node.textContent=text;
  parent.append(node);
  return node;
}
function render(d){
  if(!d || !Array.isArray(d.positions)) return;
  el('owner').textContent='SBEREX / DeFiMon · '+d.address.slice(0,6)+'…'+d.address.slice(-4);
  el('net').textContent=usd(d.netValueUsd);
  el('coverage').textContent=d.partial?'Known subtotal · Incomplete coverage':'Net value · Checked assets';
  el('metrics').replaceChildren();
  for(const [label,value] of [['Supplied',d.suppliedUsd],['Borrowed',d.borrowedUsd],['Est. monthly NPL',d.estimatedMonthlyNplUsd]]){
    const cell=add(el('metrics'),'div','');
    add(cell,'small',label);
    add(cell,'b',usd(value));
  }
  el('title').textContent='Lending positions · '+d.positions.length+' of '+d.positionCount;
  el('rows').replaceChildren();
  for(const p of d.positions){
    const row=add(el('rows'),'article','');
    const cell=add(row,'div','');
    add(cell,'b',p.market);
    add(cell,'small',p.protocol+' · '+p.network);
    const status=add(row,'div','');
    status.className='risk';
    add(status,'strong',p.riskLabel);
    add(status,'small','HF '+(Number.isFinite(p.healthFactor)?p.healthFactor.toFixed(4):'—'));
    if(p.riskBands==='pegged') add(status,'small',' · '+(p.pegFamily||'')+' pegged');
  }
  el('stamp').textContent='As of '+d.asOf+' · '+d.excludedBadDebtCount+' bad debt positions excluded';
}
const send=msg=>window.parent.postMessage({jsonrpc:'2.0',...msg},'*');
window.addEventListener('message',event=>{
  if(event.source!==window.parent || event.data?.jsonrpc!=='2.0') return;
  const m=event.data;
  if(m.id===1 && m.result) send({method:'ui/notifications/initialized',params:{}});
  if(m.method==='ui/notifications/tool-result'){
    if(m.params?.isError) el('net').textContent='Portfolio unavailable';
    else render(m.params?.structuredContent);
  }
});
send({id:1,method:'ui/initialize',params:{appInfo:{name:'DeFiMon',version:'0.2.0'},appCapabilities:{},protocolVersion:'2026-01-26'}});
render(window.openai?.toolOutput);
</script></body></html>`;
