import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// WCAG 2.2 AA contrast for the institutional design tokens (spec §3): 4.5:1 for normal text,
// 3:1 for large text and UI boundaries. Same formula as Color.review / oklch.com contrast readouts.
const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
const token = (name: string) => {
    const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{3,6})`, 'i'));
    if (!match) throw new Error(`Missing hex token --${name}`);
    const hex = match[1].length === 4 ? match[1].slice(1).split('').map(c => c + c).join('') : match[1].slice(1);
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
};
const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (fg: string, bg: string) => {
    const [a, b] = [luminance(token(fg)), luminance(token(bg))].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
};

const text: [string, string][] = [
    ['dm-text', 'dm-bg'], ['dm-text', 'dm-surface'], ['dm-text', 'dm-surface-alt'], ['dm-text', 'dm-surface-hover'],
    ['dm-muted', 'dm-bg'], ['dm-muted', 'dm-surface'], ['dm-muted', 'dm-surface-alt'], ['dm-muted', 'dm-unknown-soft'],
    ['dm-navy-text', 'dm-navy'], ['dm-navy-muted', 'dm-navy'],
    ['dm-primary', 'dm-surface'], ['dm-primary', 'dm-primary-soft'], ['dm-navy-text', 'dm-primary'], ['dm-navy-text', 'dm-primary-hover'],
    ['dm-positive', 'dm-surface'], ['dm-positive', 'dm-positive-soft'],
    ['dm-negative', 'dm-surface'], ['dm-negative', 'dm-negative-soft'],
    ['dm-warning', 'dm-surface'], ['dm-warning', 'dm-warning-soft'],
    ['dm-unknown', 'dm-surface'], ['dm-unknown', 'dm-unknown-soft'],
];
const boundaries: [string, string][] = [['dm-control-border', 'dm-surface'], ['dm-control-border', 'dm-surface-alt'], ['dm-focus', 'dm-surface'], ['dm-focus', 'dm-bg']];

describe('institutional design token contrast (WCAG 2.2 AA)', () => {
    it.each(text)('%s on %s is at least 4.5:1', (fg, bg) => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));
    it.each(boundaries)('%s against %s is at least 3:1', (fg, bg) => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3));
});
