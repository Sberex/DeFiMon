import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { KpiNumberKind } from './RollingNumber';
export type { KpiNumberKind };

/**
 * KPI figure that rolls its digits (NumberFlow) only while the value changes, e.g. after a wallet refresh.
 * The wallet view unmounts while a refresh loads, so the last shown value is remembered per wallet + KPI
 * (`memoryKey`); a different wallet has no remembered value and therefore never rolls from another wallet's figures.
 * At rest it is the exact formatted text from the existing helpers, so copy/paste, screen readers and
 * tests always see the same string as before. Users who prefer reduced motion never see the animation.
 *
 * NumberFlow (~6 KB gzip) is split out of the initial bundle and fetched once a real wallet is shown. A roll
 * starts only when that module is already loaded, and it is decided before the first paint, so the new value
 * never flashes and then jumps back to the old one (no Suspense fallback, no post-paint effect).
 */
type RollingProps = { from: number; to: number; kind: KpiNumberKind; approx: boolean; text: string; onDone: () => void };
const FALLBACK_MS = 1600;
const lastShown = new Map<string, number>();
let Rolling: ComponentType<RollingProps> | null = null;
let rollingLoad: Promise<unknown> | null = null;
const preloadRolling = () => { rollingLoad ??= import('./RollingNumber').then(m => { Rolling = m.default; }, () => { rollingLoad = null; }); };
const reducedMotion = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const canRoll = (from: number | undefined, to: number): from is number => from !== undefined && from !== to && Rolling !== null && !reducedMotion();

export function KpiNumber({ value, kind, text, approx = false, memoryKey }: { value: number; kind: KpiNumberKind; text: string; approx?: boolean; memoryKey?: string }) {
    const remembered = memoryKey === undefined ? undefined : lastShown.get(memoryKey);
    const previous = useRef(remembered ?? value);
    // Mount after a refresh: decide during the first render, so the first paint already shows the old value rolling.
    const [transition, setTransition] = useState<{ from: number; to: number } | null>(() => canRoll(remembered, value) ? { from: remembered, to: value } : null);
    useLayoutEffect(() => {
        if (memoryKey !== undefined) { preloadRolling(); lastShown.set(memoryKey, value); }
        const from = previous.current;
        previous.current = value;
        // Change while mounted: layout effect runs before paint, so the new text is never painted first.
        if (canRoll(from, value)) setTransition(t => t?.to === value ? t : { from, to: value });
    }, [value, memoryKey]);
    useLayoutEffect(() => {
        if (!transition) return;
        const timer = window.setTimeout(() => setTransition(null), FALLBACK_MS);
        return () => window.clearTimeout(timer);
    }, [transition]);
    const Component = Rolling;
    if (!transition || transition.to !== value || !Component) return <>{text}</>;
    return <Component key={`${transition.from}->${transition.to}`} from={transition.from} to={transition.to} kind={kind} approx={approx} text={text} onDone={() => setTransition(null)} />;
}
