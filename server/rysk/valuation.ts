export function premiumReturn(fills: { netUsd: number; capitalUsd: number; seconds: number }[]) {
  if (
    !fills.length ||
    fills.some(
      (f) => ![f.netUsd, f.capitalUsd, f.seconds].every(Number.isFinite) || f.capitalUsd <= 0 || f.seconds <= 0,
    )
  )
    return null;
  const premium = fills.reduce((a, f) => a + f.netUsd, 0);
  return {
    yield: premium / fills.reduce((a, f) => a + f.capitalUsd, 0),
    apr: (premium * 365 * 86400) / fills.reduce((a, f) => a + f.capitalUsd * f.seconds, 0),
  };
}
export const secondsPerYear = 365 * 86400;
// Owner rule (2026-12-21): option net value is the intrinsic (exercise) outcome at the
// reference price. Puts: price >= strike returns the locked collateral, below the strike
// the writer ends up with the underlying (plus any surplus collateral). Calls mirror this:
// price <= strike returns the locked underlying, above it the writer receives the strike.
// Time value is deliberately not included. `reference` is spot before expiry and the
// finalized oracle price once posted; delivered assets are valued at today's spot.
export function valueShort(
  put: boolean,
  quantity: number,
  locked: number,
  collateralPrice: number | null,
  spot: number | null,
  strikeUsd: number | null,
  strikePrice: number | null = null,
  reference: number | null = spot,
) {
  const grossUsd = collateralPrice === null ? null : locked * collateralPrice;
  if (
    grossUsd === null ||
    spot === null ||
    strikeUsd === null ||
    reference === null
  )
    return {
      grossUsd,
      liabilityUsd: null,
      intrinsicUsd: null,
      netUsd: null,
      exercised: null,
    };
  const exercised = put ? reference < strikeUsd : reference > strikeUsd;
  const strike = strikePrice ? strikeUsd / strikePrice : null; // strike in strike-asset units
  let netUsd: number | null = grossUsd;
  if (exercised)
    netUsd = put
      ? strike === null
        ? null
        : (locked - quantity * strike) * collateralPrice! + quantity * spot
      : strike === null
        ? null
        : (locked - quantity) * spot + quantity * strike * strikePrice!;
  const intrinsicUsd =
    quantity * Math.max(0, put ? strikeUsd - spot : spot - strikeUsd);
  return {
    grossUsd,
    intrinsicUsd,
    liabilityUsd: netUsd === null ? null : grossUsd - netUsd,
    netUsd,
    exercised,
  };
}
