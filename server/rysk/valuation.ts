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
// A mark must be for this exact short and settlement basis. No production mark provider yet.
export function valueShort(
  put: boolean,
  quantity: number,
  locked: number,
  collateralPrice: number | null,
  spot: number | null,
  strikeUsd: number | null,
  unitMark: number | null = null,
) {
  const grossUsd = collateralPrice === null ? null : locked * collateralPrice;
  const liabilityUsd =
    unitMark === null || unitMark < 0 || !Number.isFinite(unitMark) ? null : quantity * unitMark;
  const intrinsicUsd =
    spot === null || strikeUsd === null ? null : quantity * Math.max(0, put ? strikeUsd - spot : spot - strikeUsd);
  return {
    grossUsd,
    liabilityUsd,
    intrinsicUsd,
    netUsd: grossUsd === null || liabilityUsd === null ? null : grossUsd - liabilityUsd,
  };
}
