/**
 * Starts the "Rebuild wallet history from transactions" workflow for one wallet (History → "Add one more month"), so
 * the added month does not wait for the next daily run. Needs a GitHub token that may run workflows (Actions: write):
 * WALLET_HISTORY_DISPATCH_TOKEN, else COOKBOOK_GITHUB_TOKEN. Returns false when no token is set or GitHub refuses; the
 * month is then added at the next daily rebuild.
 */
export type RebuildDispatcher = (wallet: string) => Promise<boolean>;
export function githubRebuildDispatcher(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch, repository = 'Sberex/DeFiMon'): RebuildDispatcher {
  return async wallet => {
    const token = env.WALLET_HISTORY_DISPATCH_TOKEN || env.COOKBOOK_GITHUB_TOKEN;
    if (!token) return false;
    try {
      const response = await fetcher(`https://api.github.com/repos/${repository}/actions/workflows/wallet-history-rebuild.yml/dispatches`, {
        method: 'POST', signal: AbortSignal.timeout(10_000),
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main', inputs: { wallet } }),
      });
      if (!response.ok) console.warn(`History rebuild for ${wallet} not started: GitHub answered ${response.status}`);
      return response.ok;
    } catch { return false; }
  };
}
