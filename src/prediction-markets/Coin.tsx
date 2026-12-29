import type { Asset } from './shared';

export const names = { BTC: 'Bitcoin', ETH: 'Ethereum' };
export function Coin({ asset }: { asset: Asset }) {
  return (
    <svg className="pm-coin" aria-hidden="true" viewBox="0 0 32 32" width="25" height="25">
      <circle cx="16" cy="16" r="16" fill={asset === 'BTC' ? '#f7931a' : '#526bc9'} />
      {asset === 'BTC' ? (
        <g transform="rotate(14 16 16)" fill="none" stroke="white">
          <path d="M10 9h8c6 0 6 6.7 0 6.7h-5 6c6.5 0 6.5 7.3 0 7.3h-9M13 9v14" strokeWidth="2.9" />
          <path d="M14 6v3m4-3v3m-4 14v3m4-3v3" strokeWidth="1.7" />
        </g>
      ) : (
        <>
          <path d="M16 4 9 16l7 4 7-4zM9 17.5 16 28l7-10.5-7 4z" fill="#fff" />
          <path d="M16 4v16l7-4zM16 21.5V28l7-10.5z" fill="#bfceff" />
        </>
      )}
    </svg>
  );
}
