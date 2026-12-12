import { describe, expect, it } from 'vitest';
import { analyticsPageLocation, isMeasurementId } from '../src/analytics';

describe('Google Analytics privacy', () => {
  it('removes the wallet and added tokens from the address sent to Analytics', () => {
    const href = 'https://app.sberex.com/?wallet=0x1111111111111111111111111111111111111111&section=alerts&tokens=base:0x2222222222222222222222222222222222222222#x';
    const sent = analyticsPageLocation(href);
    expect(sent).toBe('https://app.sberex.com/?section=alerts');
    expect(sent).not.toMatch(/0x1111|0x2222|wallet|tokens/);
  });
  it('keeps non-wallet values such as the Morpho vault page', () => {
    expect(analyticsPageLocation('https://app.sberex.com/?page=morpho-vault&network=base&vault=0xabc')).toBe('https://app.sberex.com/?page=morpho-vault&network=base&vault=0xabc');
  });
  it('accepts only GA4 measurement IDs', () => {
    expect(isMeasurementId('G-NXE4KVHDTQ')).toBe(true);
    for (const bad of ['', undefined, 'UA-123-1', 'G-<script>', 'GTM-ABC123']) expect(isMeasurementId(bad)).toBe(false);
  });
});
