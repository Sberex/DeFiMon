import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { networks } from '../server/networks';
import { protocolLogoIds, sameLogo } from '../src/ProtocolLogo';

it('has a picture for every listed protocol and lists every picture', () => {
  const files = readdirSync(new URL('../public/protocol-logos', import.meta.url)).map(f => f.replace(/\.webp$/, ''));
  expect([...protocolLogoIds].sort()).toEqual(files.sort());
});
it('covers every protocol read on every network', () => {
  const read = [...new Set(Object.values(networks).flatMap(n => n.protocolIds))];
  expect(read.filter(id => !protocolLogoIds.includes(sameLogo[id] ?? id))).toEqual([]);
});
