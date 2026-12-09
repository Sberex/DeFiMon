import { pendleRegistry } from './pendle-registry.js';
import { pendlePtStrategyAssets } from '../src/pendle-strategy-assets.js';
export async function loadPendleStrategyAssets() { return pendlePtStrategyAssets(await pendleRegistry.read()); }
