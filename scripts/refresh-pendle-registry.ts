import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createPendleRegistry } from '../server/pendle-registry.js';
import { createPersistentPendleCatalog } from '../server/pendle-registry-catalog.js';
import { createPendleCatalog } from '../server/pendle.js';
if(process.env.HTTPS_PROXY||process.env.HTTP_PROXY)setGlobalDispatcher(new EnvHttpProxyAgent());
// Bootstrap the committed seed; production wallet requests handle GitHub persistence.
const store=createPendleRegistry({token:()=>undefined});
const catalog=createPersistentPendleCatalog(createPendleCatalog(),store);
await catalog.refresh();
const file=await store.read();
console.log(JSON.stringify({lastAttempt:file.lastRefreshAttemptAt,lastComplete:file.lastRefreshCompletedAt,markets:file.markets.length,chains:file.catalogs.map(c=>c.chainId)}));
