#!/usr/bin/env python3
"""Import official Chainlink Data Feed metadata; do not infer token identity from a ticker alone."""
import argparse, collections, concurrent.futures, datetime, hashlib, json, pathlib, re, urllib.request
ROOT = pathlib.Path(__file__).resolve().parents[1]
CATALOGS = {'ethereum':'mainnet','plasma':'plasma-mainnet','arbitrum':'ethereum-mainnet-arbitrum-1','base':'ethereum-mainnet-base-1','bsc':'bsc-mainnet','arc':'arc-mainnet','monad':'monad-mainnet','hyperevm':'hyperliquid-mainnet','avalanche':'avalanche-mainnet','robinhood':'robinhood-mainnet','polygon':'matic-mainnet','optimism':'ethereum-mainnet-optimism-1'}
# Explicit identity aliases for native wrappers and naming differences in official catalogs.
ALIASES = {'WETH': ('ETH', ['Ethereum']),
 'ETH': ('ETH', ['Ethereum']),
 'WETH#arc-128cc466': ('ETH', ['Ethereum']),
 'WMON': ('MON', ['Monad']),
 'WXPL': ('XPL', ['Plasma']),
 'USDT': ('USDT', ['Tether', 'Tether USD']),
 'USDC': ('USDC', ['Circle USD']),
 'WBTC': ('WBTC', ['Wrapped Bitcoin']),
 'cbBTC': ('cbBTC', ['Coinbase Wrapped Bitcoin', 'Coinbase Wrapped BTC']),
 'wstETH': ('wstETH', ['wstETH / USD Calculated', 'Wrapped stETH', 'Lido wstETH']),
 'sUSDai': ('sUSDai', ['Staked USDai']),
 'FRAX#6953': ('FRAX', ['FRAX']),
 'POL': ('POL', ['Polygon (MATIC)', 'POL', 'Polygon']),
 'USDS': ('USDS', ['USDS']),
 'sUSDe': ('sUSDe', ['Ethena Staked USDe']),
 'CRVUSD': ('crvUSD', ['crvUSD']),
 'FRXUSD': ('frxUSD', ['Frax USD']),
 'XAUt': ('XAUt', ['Tether Gold']),
 'ICP': ('ICP', ['Internet Computer Protocol']),
 'AERO': ('AERO', ['Aerodrome Finance']),
 'EURC': ('EURC', ['Circle EUR']),
 'CRV': ('CRV', ['Curve', 'Curve DAO']),
 'FET': ('FET', ['Fetch.ai']),
 'IMX': ('IMX', ['Immutable X']),
 'XCN': ('XCN', ['Chain']),
 'ZRX': ('ZRX', ['0x']),
 'SNX': ('SNX', ['Synthetix Network']),
 'BUSD': ('BUSD', ['Binance USD']),
 'LUSD': ('LUSD', ['Liquity USD']),
 'KNC': ('KNC', ['Kyber Network']),
 'WOO': ('WOO', ['Woo Network']),
 'JOE': ('JOE', ['Trader Joe']),
 'AVNT': ('AVNT', ['Avantis']),
 'MAGIC': ('MAGIC', ['Magic']),
 'DEGEN': ('DEGEN', ['Degen (Base)']),
 'C98': ('C98', ['C98']),
 'MLN': ('MLN', ['Melon']),
 'USDTB': ('USDtb', ['Ethena USDtb']),
 'LBTC': ('LBTC', ['LBTC / BTC', 'Lombard Staked BTC']),
 'LsETH': ('LsETH', ['Liquid Staked ETH']),
 'OETH': ('OETH', ['Origin Ether']),
 'pufETH': ('pufETH', ['pufETH']),
 'rETH': ('rETH', ['Rocket Pool ETH']),
 'rswETH': ('rswETH', ['Restaked Swell ETH']),
 'tBTC': ('tBTC', ['tBTC']),
 'weETH': ('weETH', ['Wrapped eETH']),
 'cbDOGE': ('cbDOGE', ['Coinbase Wrapped DOGE']),
 'cbETH': ('cbETH', ['Coinbase Wrapped Staked ETH', 'cbETH']),
 'cbXRP': ('cbXRP', ['Coinbase Wrapped XRP']),
 'JitoSOL': ('JitoSOL', ['Jito Staked SOL']),
 'SOL': ('SOL', ['Solana']),
 'superOETHb': ('superOETHb', ['Super OETH']),
 'osETH': ('osETH', ['StakeWise Staked ETH']),
 'IAUon': ('IAUon', ['iShares Gold Trust (Ondo API)', 'iShares Gold Trust (Ondo Tokenized ETF)']),
 'SPYon': ('SPYon', ['SPDR S&P 500 ETF (Ondo API)', 'SPDR S&P 500 ETF (Ondo Tokenized ETF)']),
 'QQQon': ('QQQon', ['Invesco QQQ (Ondo API)', 'Invesco QQQ (Ondo Tokenized ETF)']),
 'TSLAon': ('TSLAon', ['Tesla (Ondo API)']),
 'MSTRon': ('MSTRon',
            ['Microstrategy Inc Class A (Ondo API)', 'Microstrategy Inc Class A (Ondo Tokenized Equity)']),
 'SGOVon': ('SGOVon',
            ['iShares 0-3 Month Treasury Bond ETF', 'iShares 0-3 Month Treasury Bond ETF (Ondo API)']),
 'STRCon': ('STRCon', ['Strategy Inc Variable Rate Perpetual Stretch Preferred Stock'])}
def normal(s):return re.sub(r'[^a-z0-9]','',s.lower().replace(' token',''))
def discover(config, catalogs, metadata):
 groups, skipped = {}, []
 for group, token in config.items():
  if not any(n in token for n in CATALOGS):continue
  symbol, extra = ALIASES.get(group,(group.split('#')[0],[]))
  identities = {normal(x) for x in extra}
  evidence=[]
  for m in metadata:
   row=m.get('sources',{}).get(group)
   if row:identities.add(normal(row['name']));evidence.append(row['url'])
  # Exact registered group spelling is additional evidence only for unambiguous descriptive assets.
  sources=[]
  for network, feeds in catalogs.items():
   expanded=[]
   for original in feeds:
    expanded.append(original)
    if original.get('secondaryProxyAddress'):expanded.append({**original,'proxyAddress':original['secondaryProxyAddress'],'path':(original.get('path') or '')+'-secondary'})
   for f in expanded:
    docs=f.get('docs',{}); base=docs.get('baseAsset',''); quote=docs.get('quoteAsset','')
    # This official catalog entry labels the quote USD; its verified contract/config explicitly returns USDC per PST.
    if (f.get('proxyAddress') or '').lower()=='0x4be50be32db1510240d542f77c5b36ca0d0965e6':quote='USDC'
    if base.lower()!=symbol.lower():continue
    if not f.get('proxyAddress') or not re.fullmatch(r'0x[0-9a-fA-F]{40}',f['proxyAddress']) or not f.get('heartbeat') or docs.get('productType')!='Price' or quote not in ['USD','ETH','BTC','USDC','USDT'] or f.get('feedCategory')=='deprecating' or 'test' in f.get('path','').lower():continue
    if normal(f.get('assetName','')) not in identities and not any(o.get('kind')=='chainlink' and o.get('network')==network and o.get('address','').lower()==f['proxyAddress'].lower() for o in token.get('_intrinsicOracles',[])):
     skipped.append({'asset':group,'network':network,'feed':f['proxyAddress'],'name':f['name'],'assetName':f.get('assetName'),'reason':'Asset identity needs review; ticker match alone is insufficient.'});continue
    quote_feed=None
    if quote!='USD':
     quotes=[q for q in feeds if q.get('docs',{}).get('baseAsset')==quote and q.get('docs',{}).get('quoteAsset')=='USD' and q.get('proxyAddress') and q.get('heartbeat') and q.get('docs',{}).get('productType')=='Price']
     quotes.sort(key=lambda q:('svr' in q['path'], 'calculated' in q['path'], q['path']))
     if not quotes:continue
     q=quotes[0];quote_feed={'address':q['proxyAddress'],'description':q['name'],'decimals':q['decimals'],'heartbeatSeconds':q['heartbeat']}
    source={'network':network,'kind':'chainlink','address':f['proxyAddress'],'description':f['name'],'decimals':f['decimals'],'heartbeatSeconds':f['heartbeat'],'baseAsset':base,'quoteAsset':quote,'label':f"Chainlink {f['name']} on {network}",'catalogUrl':f"https://reference-data-directory.vercel.app/feeds-{CATALOGS[network]}.json",'feedPath':f.get('path') or (base.lower()+'-'+quote.lower()+'-'+f['proxyAddress'].lower()),'identityEvidence': evidence or ['Reviewed canonical token/wrapped-native identity in config/token-matches.json'],**({'quoteFeed':quote_feed} if quote_feed else {})}
    if not any(s['network']==network and s['address'].lower()==source['address'].lower() for s in sources):sources.append(source)
  sources.sort(key=lambda s:(list(CATALOGS).index(s['network']),s['quoteAsset']!='USD','svr' in s['feedPath'],'calculated' in s['feedPath'],s['feedPath']))
  if sources:groups[group]=sources
 return groups,skipped
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--catalog-dir',default='/tmp/defimon-chainlink');a.add_argument('--apply',action='store_true');args=a.parse_args()
 directory=pathlib.Path(args.catalog_dir);directory.mkdir(parents=True,exist_ok=True)
 def load(n):
  p=directory/(n+'.json')
  if not p.exists():
   with urllib.request.urlopen(f'https://reference-data-directory.vercel.app/feeds-{CATALOGS[n]}.json',timeout=20) as r:p.write_bytes(r.read())
  return n,json.loads(p.read_text())
 with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:catalogs=dict(pool.map(load,CATALOGS))
 config=json.loads((ROOT/'config/token-matches.json').read_text());metadata=[json.loads((ROOT/p).read_text()) for p in ['config/token-matches.sources.json','config/token-matches.coingecko.sources.json']]
 groups,skipped=discover(config,catalogs,metadata)
 report={'generatedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'policy':'Exact official catalog base asset plus reviewed identity names from the existing CoinGecko/CoinMarketCap contract-verified config; explicit native wrapper aliases. No contract identities are merged. Ethereum feeds have strict selection priority. Ratio feeds require a USD quote feed. Live answers, decimals, description, timestamps and chain ID are verified by the reader.','catalogs':{n:{'url':f'https://reference-data-directory.vercel.app/feeds-{CATALOGS[n]}.json','records':len(v),'sha256':hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()} for n,v in catalogs.items()},'summary':{'configuredAssets':len(config),'assetsWithSources':len(groups),'feedSources':sum(map(len,groups.values())),'feedsByNetwork':dict(collections.Counter(s['network'] for v in groups.values() for s in v))},'assets':{k:{'preferredNetwork':'ethereum' if any(s['network']=='ethereum' for s in v) else v[0]['network'],'sources':len(v)} for k,v in groups.items()},'unmatchedAssets':[k for k in config if k not in groups],'identityReview':skipped}
 (ROOT/'analysis/chainlink-price-oracles.json').write_text(json.dumps(report,indent=2)+'\n')
 if args.apply:
  for k,v in groups.items():
   previous={(s['network'],s['address'].lower()):s for s in config[k].get('_priceOracles',[])}
   for source in v:
    old=previous.get((source['network'],source['address'].lower()))
    if old:source['description']=old['description']
   config[k]['_priceOracles']=v
  (ROOT/'config/token-matches.json').write_text(json.dumps(config,indent=2,ensure_ascii=False)+'\n')
 print(json.dumps(report['summary'],indent=2))
