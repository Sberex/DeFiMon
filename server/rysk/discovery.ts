import { keccak256, type Address } from 'viem';
import type { ChainClient } from '../rpc.js';
import { abi } from './abis.js';
import { deployments } from './deployments.js';
import type { RyskNetwork } from '../../src/rysk.js';

export async function verify(client: ChainClient, network: RyskNetwork, blockNumber: bigint) {
  const d = deployments[network],
    c = d.contracts;
  if ((await client.getChainId()) !== d.id || blockNumber < BigInt(d.block))
    throw Error('Unverified chain or block');
  const match = (value: string | undefined, expected: string) => {
    if (value?.toLowerCase() !== expected) throw Error('Deployment mismatch');
  };
  const checks = (
    [
      [c.operator, 'controller', c.Controller],
      [c.operator, 'factory', c.OtokenFactory],
      [c.operator, 'marginPool', c.MarginPool],
      [c.operator, 'mmarket', c.mmarket],
      [c.Controller, 'implementation', c.controllerImpl],
      [c.ControllerLogic, 'implementation', c.logicImpl],
      [c.MarginPool, 'implementation', c.poolImpl],
      [c.Controller, 'addressbook', c.book],
      [c.book, 'getController', c.Controller],
      [c.book, 'getControllerLogic', c.ControllerLogic],
      [c.book, 'getOracle', c.Oracle],
      [c.book, 'getMarginPool', c.MarginPool],
      [c.book, 'getMarginCalculator', c.MarginCalculator],
      [c.book, 'getWhitelist', c.Whitelist],
      [c.book, 'getOtokenFactory', c.OtokenFactory],
    ] as const
  ).map(async ([address, functionName, expected]) =>
    match(await client.readContract({ address, abi, functionName, blockNumber }), expected),
  );
  await Promise.all([
    ...checks,
    client
      .getStorageAt({
        address: c.operator,
        slot: '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
        blockNumber,
      })
      .then((v) => match('0x' + v?.slice(-40), c.operatorImpl)),
  ]);
}
// Check the entire bytecode roster during diagnostics. Runtime rechecks all upgrade pointers.
export async function checkHashes(client: ChainClient, network: RyskNetwork, blockNumber: bigint) {
  const d = deployments[network];
  for (const name of Object.keys(d.contracts) as (keyof typeof d.contracts)[]) {
    const code = await client.getCode({ address: d.contracts[name], blockNumber });
    if (!code || keccak256(code) !== d.hashes[name]) throw Error('Code mismatch ' + name);
  }
}
export function vault(client: ChainClient, address: Address, owner: Address, id: bigint, blockNumber: bigint) {
  return client.readContract({
    address,
    abi,
    functionName: 'getVaultWithDetails',
    args: [owner, id],
    blockNumber,
  });
}
