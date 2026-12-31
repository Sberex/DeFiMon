import { readdirSync } from 'node:fs';
import * as chains from 'viem/chains';
import { describe, expect, it } from 'vitest';
import { vaultDeployments, vaultPageHref } from '../src/morpho-vault-actions.js';
import { networkNames } from '../src/networks.js';
import { SITE } from '../src/site.js';
import type { NetworkId } from '../src/types.js';
import { changeWalletNetwork, walletNetworks, type VaultWalletProvider } from '../src/vault-wallet.js';
import { appOf, listedFirst, unnamedWallet, walletApps } from '../src/wallet-apps.js';

const vault = '0x60f410c7D3783Dba1C5e840346A86adE8bAA086F', page = `${SITE}${vaultPageHref('base', vault)}`;
const provider = (flags: Record<string, unknown> = {}) => ({ request: async () => null, ...flags }) as unknown as VaultWalletProvider;

describe('the wallets of the specification', () => {
  it('have a logo, a website and a name of their own', () => {
    expect(readdirSync(new URL('../public/wallet-logos', import.meta.url)).map(f => f.replace(/\.webp$/, '')).sort()).toEqual(walletApps.map(a => a.id).sort());
    for (const key of ['id', 'name', 'rdns', 'get'] as const) expect(new Set(walletApps.map(a => a[key])).size).toBe(walletApps.length);
    expect(walletApps.every(a => new URL(a.get).protocol === 'https:')).toBe(true);
  });
  it('open the same vault in the app’s browser', () => {
    const link = Object.fromEntries(walletApps.flatMap(a => a.open ? [[a.id, new URL(a.open(page))]] : []));
    expect(Object.keys(link)).toEqual(['metamask', 'rabby', 'coinbase', 'okx', 'phantom']);
    expect(link.metamask!.href).toBe(`https://link.metamask.io/dapp/app.sberex.com/?page=morpho-vault&network=base&vault=${vault}`);
    expect(link.rabby!.searchParams.get('dapp')).toBe(page); expect(link.rabby!.searchParams.get('_cmd')).toBe('open-dapp'); expect(link.coinbase!.searchParams.get('cb_url')).toBe(page);
    expect(new URL(link.okx!.searchParams.get('deeplink')!).searchParams.get('dappUrl')).toBe(page);
    expect(link.phantom!.origin).toBe('https://phantom.com'); expect(decodeURIComponent(link.phantom!.pathname)).toBe(`/ul/browse/${page}`); expect(link.phantom!.searchParams.get('ref')).toBe(SITE);
  });
  it('are recognised by their own name', () => {
    const find = (name: string, rdns?: string) => appOf({ provider: provider(), info: { uuid: '1', name, rdns } })?.id;
    expect([find('MetaMask', 'io.metamask'), find('MetaMask', 'io.metamask.mobile'), find('Rabby Wallet'), find('OKX Wallet', 'com.okex.wallet')]).toEqual(['metamask', 'metamask', 'rabby', 'okx']);
    // Another wallet may call itself MetaMask. Its own name counts.
    expect([find('MetaMask', 'com.example.copy'), find('A new wallet', 'com.example'), find('A new wallet')]).toEqual([undefined, undefined, undefined]);
  });
  it('stand before other installed wallets, which keep their order', () => {
    const installed = [['Keplr', 'app.keplr'], ['Phantom', 'app.phantom'], ['MetaMask', 'io.metamask'], ['Cosmostation Wallet', 'io.cosmostation'], ['TronLink', 'org.tronlink.www']];
    expect(listedFirst(installed.map(([name, rdns]) => ({ provider: provider(), info: { uuid: rdns!, name: name!, rdns } }))).map(c => c.info.name)).toEqual(['MetaMask', 'Phantom', 'Keplr', 'Cosmostation Wallet', 'TronLink']);
  });
  it('get their name when they do not announce themselves, although many say they are MetaMask', () => {
    const name = (flags: Record<string, unknown>) => unnamedWallet(provider(flags)).info.name;
    expect([name({ isMetaMask: true }), name({ isMetaMask: true, isRabby: true }), name({ isMetaMask: true, isTrust: true }), name({ isOkxWallet: true }), name({ isMetaMask: false }), name({})]).toEqual(['MetaMask', 'Rabby Wallet', 'Trust Wallet', 'OKX Wallet', 'Browser wallet', 'Browser wallet']);
  });
});

describe('the network of the wallet', () => {
  const refused = (code: number, message = 'no') => Object.assign(new Error(message), { code });
  /** A wallet on Ethereum that knows only `known`, and changes `late` questions after it said yes. */
  function wallet(known: number[], { error = refused(4902), late = 0, declines = false } = {}) {
    let chain = 1, next = 1, wait = 0; const asked: { method: string; params?: any[] }[] = [];
    const request = async ({ method, params }: { method: string; params?: any[] }) => {
      if (method === 'eth_chainId') { if (chain !== next && wait-- <= 0) chain = next; return `0x${chain.toString(16)}`; }
      asked.push({ method, params }); const id = Number(params![0].chainId); if (declines) throw refused(4001);
      if (method === 'wallet_addEthereumChain') { known.push(id); return null; }
      if (!known.includes(id)) throw error; next = id; wait = late; return null;
    };
    return { asked, provider: { request } as VaultWalletProvider, chain: () => chain };
  }
  it('is left alone, changed, or added first', async () => {
    const same = wallet([1]); await changeWalletNetwork(same.provider, 'ethereum', 0); expect(same.asked).toEqual([]);
    const known = wallet([1, 8453]); await changeWalletNetwork(known.provider, 'base', 0); expect(known.asked.map(a => a.method)).toEqual(['wallet_switchEthereumChain']); expect(known.chain()).toBe(8453);
    for (const error of [refused(4902), Object.assign(refused(-32603), { data: { originalError: { code: 4902 } } }), refused(-32603, 'Unrecognized chain ID "0x1237".')]) {
      const w = wallet([1], { error }); await changeWalletNetwork(w.provider, 'robinhood', 0); expect(w.chain()).toBe(4663);
      expect(w.asked.map(a => a.method)).toEqual(['wallet_switchEthereumChain', 'wallet_addEthereumChain', 'wallet_switchEthereumChain']);
      expect(w.asked[1]!.params).toEqual([{ chainId: '0x1237', chainName: 'Robinhood Chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] }]);
    }
  });
  it('waits for a wallet that answers before it has changed, and gives up on one that never does', async () => {
    const slow = wallet([1, 8453], { late: 3 }); await changeWalletNetwork(slow.provider, 'base', 0); expect(slow.chain()).toBe(8453);
    await expect(changeWalletNetwork(wallet([1, 8453], { late: 99 }).provider, 'base', 0)).rejects.toThrow('stayed on another network');
  });
  it('adds nothing when the person declines or the wallet fails for another reason', async () => {
    const no = wallet([1, 8453], { declines: true }); await expect(changeWalletNetwork(no.provider, 'base', 0)).rejects.toMatchObject({ code: 4001 }); expect(no.asked).toHaveLength(1);
    const fails = wallet([1], { error: refused(-32603, 'Something else') }); await expect(changeWalletNetwork(fails.provider, 'base', 0)).rejects.toMatchObject({ code: -32603 }); expect(fails.asked).toHaveLength(1);
  });
  it('is described as the network describes itself', () => {
    const known = Object.values(chains) as { id: number; nativeCurrency: { symbol: string } }[];
    expect(Object.keys(walletNetworks).sort()).toEqual(Object.keys(vaultDeployments).filter(n => n !== 'ethereum').sort());
    for (const [network, { coin, node }] of Object.entries(walletNetworks)) { const id = vaultDeployments[network as NetworkId]!.chainId; expect([network, known.find(c => c.id === id)!.nativeCurrency.symbol]).toEqual([network, coin]); expect(node).toMatch(/^https:/); expect(networkNames[network as NetworkId]).toBeTruthy(); }
  });
});
