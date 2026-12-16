import { useEffect, useState } from 'react';
import NumberFlow from '@number-flow/react';

export type KpiNumberKind = 'usd' | 'percent';

export default function RollingNumber({ from, to, kind, approx, text, onDone }: { from: number; to: number; kind: KpiNumberKind; approx: boolean; text: string; onDone: () => void }) {
    const [shown, setShown] = useState(from);
    useEffect(() => { const frame = window.requestAnimationFrame(() => setShown(to)); return () => window.cancelAnimationFrame(frame); }, [to]);
    const usd = kind === 'usd';
    return <>
        <span className="sr-only">{text}</span>
        <NumberFlow
            aria-hidden="true"
            className="kpi-number"
            value={usd ? shown : shown * 100}
            prefix={approx ? '≈ ' : undefined}
            suffix={usd ? undefined : '%'}
            format={usd
                ? { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }
                : { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }}
            locales="en-US"
            onAnimationsFinish={() => { if (shown === to) onDone(); }}
        />
    </>;
}
