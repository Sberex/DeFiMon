/**
 * The report offered on /marketoutlook (docs/website/market-outlook.md). The PDF itself is never in this public repository: the server
 * reads it from the private Google Drive folder below and gives it to people who signed in with a wallet.
 */
export const MARKET_REPORT = { file: 'DeFiMon-2027-Bitcoin-and-Ether-Outlook.pdf', title: 'Bitcoin and Ether: 2027 outlook', pages: 12 } as const;
/** The page's address, and its name in wallet history. */
export const MARKET_OUTLOOK = 'marketoutlook';
/** What the server answers to a signed-in wallet: where the file is, for a limited time. */
export interface ReportLink { path: string }
