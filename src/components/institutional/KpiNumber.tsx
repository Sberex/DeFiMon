import { lazy, Suspense, useEffect, useRef, useState } from 'react';
// NumberFlow (~6 KB gzip) is split out of the initial bundle and fetched once a real wallet is shown.
// A roll starts only after the chunk is ready, so the figure never flips back to an old value mid-load.
const loadRolling = () => import('./RollingNumber');
const RollingNumber = lazy(loadRolling);
let rollingReady = false;
let rollingLoad: Promise<unknown> | null = null;
const preloadRolling = () => { rollingLoad ??= loadRolling().then(() => { rollingReady = true; }, () => { rollingLoad = null; }); };

/**
 * KPI figure that rolls its digits (NumberFlow) only while the value changes, e.g. after a wallet refresh.
 * The wallet view unmounts while a refresh loads, so the last shown value is remembered per wallet + KPI
 * (`memoryKey`); a different wallet has no remembered value and therefore never rolls from another wallet's figures.
 * At rest it is the exact formatted text from the existing helpers, so copy/paste, screen readers and
 * tests always see the same string as before. Users who prefer reduced motion never see the animation.
 */
import type { KpiNumberKind } from './RollingNumber';
export type { KpiNumberKind };
const FALLBACK_MS = 1600;
const lastShown = new Map<string, number>();
const reducedMotion = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function KpiNumber({ value, kind, text, approx = false, memoryKey }: { value: number; kind: KpiNumberKind; text: string; approx?: boolean; memoryKey?: string }) {
    const previous = useRef(memoryKey !== undefined && lastShown.has(memoryKey) ? lastShown.get(memoryKey)! : value);
    const [transition, setTransition] = useState<{ from: number; to: number } | null>(null);
    useEffect(() => { if (memoryKey !== undefined) preloadRolling(); }, [memoryKey]);
    useEffect(() => {
        const from = previous.current;
        previous.current = value;
        if (memoryKey !== undefined) lastShown.set(memoryKey, value);
        if (from === value || !rollingReady || reducedMotion()) return;
        setTransition({ from, to: value });
    }, [value, memoryKey]);
    useEffect(() => {
        if (!transition) return;
        const timer = window.setTimeout(() => setTransition(null), FALLBACK_MS);
        return () => window.clearTimeout(timer);
    }, [transition]);
    if (!transition || transition.to !== value) return <>{text}</>;
    return <Suspense fallback={text}><RollingNumber key={`${transition.from}->${transition.to}`} from={transition.from} to={transition.to} kind={kind} approx={approx} text={text} onDone={() => setTransition(null)} /></Suspense>;
}
