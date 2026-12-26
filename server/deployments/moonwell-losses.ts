/** Part of each Moonwell market on Base that nobody can pay back.
 *
 *  On 27 August 2026 about $11 million was borrowed there against a coin with a false price. The markets still
 *  count those loans as money that comes back, so their own figures show no loss. Borrowing is closed since,
 *  so the list of borrowers can't grow. Counted by scripts/moonwell-losses.ts from every borrower's account:
 *  block 75416151, 62,954 wallets borrowed ever, 23,966 still owe, $9,779,700 of loans have no collateral left,
 *  $18,102,404 is lent. Collateral that is itself a deposit in a market with losses counts with its covered part.
 *  Run the script again when Moonwell pays a loss, opens borrowing or closes the loans. */
export const moonwellLosses = {
  on: '2026-12-26',
  share: {
    '0x703843c3379b52f9ff486c9f5892218d2a065cc8': 0.072, // USDC, $7,761 lent
    '0x628ff693426583d9a7fb391e54366292f509d457': 0.954, // WETH, $1,960,971 lent
    '0x3bf93770f2d4a794c3d9ebefbaebae2a8f09a5e5': 1, // cbETH, $1,220,274 lent
    '0x73b06d8d18de422e269645eace15400de7462417': 0.487, // DAI, $19,152 lent
    '0xedc817a28e8b93b03976fbd4a3ddbc9f7d176c22': 0.846, // USDC, $5,940,637 lent
    '0x627fe393bc6edda28e99ae648fd6ff362514304b': 0.991, // wstETH, $893,252 lent
    '0xcb1dacd30638ae38f2b94ea64f066045b7d45f44': 0.018, // rETH, $843,523 lent
    '0x73902f619ceb9b31fd8efecf435cbdf89e369ba6': 0.142, // AERO, $536,372 lent
    '0xb8051464c8c92209c92f3a4cd9c73746c4c3cfb3': 0.001, // weETH, $58,921 lent
    '0xf877acafa28c19b96727966690b2f44d35ad5976': 1, // cbBTC, $2,819,772 lent
    '0xb682c840b5f4fc58b20769e691a6fa1305a501a2': 1, // EURC, $296,371 lent
    '0xfc41b49d064ac646015b459c522820db9472f4b5': 0, // wrsETH, $20,777 lent
    '0xdc7810b47eaab250de623f0ee07764afa5f71ed1': 0.066, // WELL, $130,412 lent
    '0xb6419c6c2e60c4025d6d06ee4f913ce89425a357': 1, // USDS, $7,856 lent
    '0x9a858ebff1beb0d3495bb0e2897c1528ed84a218': 0.09, // tBTC, $9,509 lent
    '0x10ff57877b79e9bd949b3815220ec87b9fc5d2ee': 0.003, // LBTC, $2,141,770 lent
    '0xde8df9d942d78ede3ca06e60712582f79cfffc64': 1, // VIRTUAL, $398,545 lent
    '0x6308204872bdb7432df97b04b42443c714904f3e': 1, // MORPHO, $175,345 lent
    '0xb4fb8fed5b3aaa8434f0b19b1b623d977e07e86d': 1, // cbXRP, $609,497 lent
    '0x2f90bb22eb3979f5ffad31ea6c3f0792ca66da32': 1, // MAMO, $8,625 lent
    '0xd64bcb70c613a6d1f4d7d57ba64bb4a0767a9682': 0.262, // VVV, $3,064 lent
  } as Readonly<Record<string, number>>,
};
