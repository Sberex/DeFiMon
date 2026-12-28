/** Protocols with a logo in public/protocol-logos, by the id of the reader or exchange. */
export const protocolLogoIds: readonly string[] = [
  'aave-v3', 'aave-v4', 'morpho', 'compound', 'fluid', 'euler', 'spark', 'hyperlend', 'venus', 'benqi', 'flux', 'moonwell', 'cooler', 'curvance', 'dolomite', 'lido-lend', 'sky', 'ethena', 're-protocol', 'axis', '3jane',
  'hyperliquid', 'lighter', 'aster', 'arcus', 'gmx', 'boros', 'veranta', 'risex', 'nado', 'polymarket', 'gains', 'ostium', 'rysk', 'lista', 'curve-llamalend', 'uniswap', 'pancakeswap', 'curve', 'aero', 'aerodrome', 'velodrome', 'sushiswap',
  'quickswap', 'project-x', 'hyperswap', 'nest', 'metric', 'balancer', 'lfj', 'pharaoh', 'convex', 'stake-dao', 'yieldbasis', 'pendle',
];
/** Aave Horizon is a separate Aave v3 market with the same logo, Compound v2 is the older Compound, and Midnight is Morpho’s. */
export const sameLogo: Record<string, string> = { 'aave-horizon': 'aave-v3', 'compound-v2': 'compound', midnight: 'morpho' };

/** The logo beside a protocol's name. The name is always written next to it, so screen readers skip it. A protocol without a logo gets its first letter. */
export function ProtocolLogo({ id, name, small = false }: { id: string; name: string; small?: boolean }) {
  const file = sameLogo[id] ?? id, known = protocolLogoIds.includes(file);
  return <span className={`protocol-logo${known ? ' protocol-image' : ''}${small ? ' small' : ''}`} aria-hidden="true">
    {known ? <img src={`${import.meta.env.BASE_URL}protocol-logos/${file}.webp`} alt="" width={34} height={34} loading="lazy" decoding="async" /> : name[0]}
  </span>;
}
