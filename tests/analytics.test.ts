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

import { consentRequiredRegions, readConsent, setConsent } from '../src/analytics';
describe('Google Consent Mode', () => {
  const fakeWindow = () => {
    const store = new Map<string, string>(); const calls: unknown[][] = [];
    return { calls, win: { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) }, gtag: (...args: unknown[]) => calls.push(args) } as unknown as Window };
  };
  it('saves the choice and updates consent, keeping advertising denied', () => {
    const { win, calls } = fakeWindow();
    expect(readConsent(win)).toBeNull();
    setConsent('granted', win);
    expect(readConsent(win)).toBe('granted');
    expect(calls).toEqual([['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' }]]);
    setConsent('denied', win);
    expect(readConsent(win)).toBe('denied');
  });
  it('covers the EEA, UK and Switzerland', () => {
    expect(consentRequiredRegions).toHaveLength(32);
    for (const code of ['DE', 'FR', 'GB', 'NO', 'CH', 'IS', 'LI']) expect(consentRequiredRegions).toContain(code);
  });
  it('treats blocked storage as no choice', () => {
    const win = { localStorage: { getItem: () => { throw new Error('blocked'); } } } as unknown as Window;
    expect(readConsent(win)).toBeNull();
  });
});
