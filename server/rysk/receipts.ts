import { formatUnits, parseEventLogs, type Address } from 'viem';
import type { ChainClient } from '../rpc.js';
import type { Payment, RyskNetwork, RyskPosition, RyskToken } from '../../src/rysk.js';
import { opened, deposited, minted, settled, transfer } from './abis.js';
import { deployments } from './deployments.js';
import { vault } from './discovery.js';

export function receiptReader(
  client: ChainClient,
  network: RyskNetwork,
  owner: Address,
  blockNumber: bigint,
  now: number,
  backup?: ChainClient,
) {
  const d = deployments[network],
    c = d.contracts;
  // Some paid providers cap eth_getLogs ranges or archive receipts; retry once on a logs-capable backup.
  // An empty answer is also retried: receipts are only searched where a vault says one exists.
  const getLogs: ChainClient['getLogs'] = ((params: Parameters<ChainClient['getLogs']>[0]) =>
    client.getLogs(params).then(
      (logs) => (logs.length || !backup ? logs : backup.getLogs(params)),
      (e) => (backup ? backup.getLogs(params) : Promise.reject(e)),
    )) as never;
  const getReceipt = (hash: `0x${string}`) =>
    client
      .getTransactionReceipt({ hash })
      .catch((e) => (backup ? backup.getTransactionReceipt({ hash }) : Promise.reject(e)));
  // Timestamp hints only narrow the receipt lookup. A miss never determines ownership or closure.
  async function range(timestamp: number) {
    let b = Number(blockNumber),
      t = now;
    for (let i = 0; i < 5; i++) {
      const delta = timestamp - t;
      if (Math.abs(delta) < 30) break;
      b = Math.max(
        d.created,
        Math.min(Number(blockNumber), b + Math.round(delta / (network === 'ethereum' ? 12 : 1))),
      );
      t = Number((await client.getBlock({ blockNumber: BigInt(b) })).timestamp);
    }
    return {
      fromBlock: BigInt(Math.max(d.created, b - 40)),
      toBlock: BigInt(Math.min(Number(blockNumber), b + 59)),
    };
  }
  async function opening(id: bigint, time: number) {
    const logs = await getLogs({
      address: c.ControllerLogic,
      event: minted,
      args: { owner, recipient: c.operator },
      strict: true,
      ...(await range(time)),
    });
    const matches = logs.filter((l) => l.args.vault === id);
    if (matches.length !== 1) return;
    return check(await getReceipt(matches[0].transactionHash), id, matches[0].blockHash);
  }
  // A saved opening transaction: one receipt read, verified exactly like a searched one.
  async function openingFromTx(hash: `0x${string}`, id: bigint) {
    return check(await getReceipt(hash), id);
  }
  async function check(receipt: Awaited<ReturnType<typeof getReceipt>>, id: bigint, blockHash?: `0x${string}`) {
    const mints = parseEventLogs({ abi: [minted], logs: receipt.logs }).filter(
      (l) =>
        l.address.toLowerCase() === c.ControllerLogic &&
        l.args.vault === id &&
        l.args.owner.toLowerCase() === owner.toLowerCase() &&
        l.args.recipient.toLowerCase() === c.operator,
    );
    if (mints.length !== 1) return;
    const log = mints[0];
    if (
      (blockHash && receipt.blockHash !== blockHash) ||
      receipt.status !== 'success' ||
      receipt.to?.toLowerCase() !== c.operator
    )
      return;
    if (parseEventLogs({ abi: [minted], logs: receipt.logs }).length !== 1) return;
    const creations = parseEventLogs({ abi: [opened], logs: receipt.logs }).filter(
      (l) =>
        l.address.toLowerCase() === c.Controller &&
        l.args.vault === id &&
        l.args.kind === 2n &&
        l.args.owner.toLowerCase() === owner.toLowerCase(),
    );
    if (creations.length !== 1) return;
    const deposits = parseEventLogs({ abi: [deposited], logs: receipt.logs }).filter(
      (l) =>
        l.address.toLowerCase() === c.ControllerLogic &&
        l.args.vault === id &&
        l.args.owner.toLowerCase() === owner.toLowerCase() &&
        l.args.from.toLowerCase() === owner.toLowerCase(),
    );
    if (deposits.length !== 1) return;
    const transfers = parseEventLogs({ abi: [transfer], logs: receipt.logs }).filter(
      (l) => l.args.from.toLowerCase() === c.mmarket && l.args.to.toLowerCase() === owner.toLowerCase(),
    );
    return {
      deposit: deposits[0].args,
      series: log.args.series,
      amount: log.args.amount,
      tx: log.transactionHash,
      block: String(log.blockNumber),
      payment: transfers.length === 1 ? transfers[0] : undefined,
    };
  }
  // The block that emptied the vault, found by reading its state at past blocks. It works for any settlement time and
  // needs no search over a long range of blocks, which many providers refuse or answer slowly.
  async function clearedAt(p: RyskPosition) {
    let before = (await range(p.expiry)).fromBlock,
      after = blockNumber;
    while (after - before > 1n) {
      const middle = (before + after) / 2n;
      const [v] = await vault(client, c.Controller, owner, BigInt(p.vault), middle);
      if (v.shorts.length || v.collateral.length) before = middle;
      else after = middle;
    }
    return after;
  }
  async function settlement(p: RyskPosition) {
    const args = { owner, series: p.series as Address };
    const find = async (fromBlock: bigint, toBlock: bigint) =>
      (
        await getLogs({ address: c.ControllerLogic, event: settled, args, strict: true, fromBlock, toBlock })
      ).filter((l) => l.args.vault === BigInt(p.vault));
    // Rysk usually settles one hour after expiry. The long search comes last: it is slow, and most providers refuse it.
    const searches = [
      async () => {
        const r = await range(Math.min(now, p.expiry + 3600));
        return find(r.fromBlock, r.toBlock);
      },
      async () => {
        const block = await clearedAt(p);
        return find(block, block);
      },
      () => find(BigInt(d.created), blockNumber),
    ];
    for (const search of searches) {
      const logs = await search().catch(() => []);
      if (logs.length === 1) return checkSettlement(await getReceipt(logs[0].transactionHash), p, logs[0].blockHash);
      if (logs.length) return;
    }
  }
  // A saved settlement transaction: one receipt read, verified exactly like a searched one.
  async function settlementFromTx(hash: `0x${string}`, p: RyskPosition) {
    return checkSettlement(await getReceipt(hash), p);
  }
  function checkSettlement(
    receipt: Awaited<ReturnType<typeof getReceipt>>,
    p: RyskPosition,
    blockHash?: `0x${string}`,
  ) {
    if ((blockHash && receipt.blockHash !== blockHash) || receipt.status !== 'success') return;
    const matches = parseEventLogs({ abi: [settled], logs: receipt.logs }).filter(
      (l) =>
        l.address.toLowerCase() === c.ControllerLogic &&
        l.args.vault === BigInt(p.vault) &&
        l.args.kind === 2n &&
        l.args.series.toLowerCase() === p.series.toLowerCase() &&
        l.args.owner.toLowerCase() === owner.toLowerCase() &&
        l.args.recipient.toLowerCase() === owner.toLowerCase(),
    );
    if (matches.length !== 1) return;
    const log = matches[0];
    const payments: Payment[] = [];
    const transfers = parseEventLogs({ abi: [transfer], logs: receipt.logs });
    function paid(token: RyskToken, amount: bigint) {
      if (!amount) return;
      if (
        !transfers.some(
          (l) =>
            l.address.toLowerCase() === token.address.toLowerCase() &&
            l.args.from.toLowerCase() === c.MarginPool &&
            l.args.to.toLowerCase() === owner.toLowerCase() &&
            l.args.value === amount,
        )
      )
        throw Error('Unverified payout');
      payments.push({
        token,
        amount: Number(formatUnits(amount, token.decimals)),
        raw: String(amount),
        tx: receipt.transactionHash,
        block: String(receipt.blockNumber),
      });
    }
    paid(p.collateral, log.args.collateralPayout);
    paid(p.put ? p.underlying : p.strikeAsset, log.args.strikePayout);
    return { proceeds: payments, settlementTx: receipt.transactionHash };
  }
  return { opening, openingFromTx, settlement, settlementFromTx };
}
