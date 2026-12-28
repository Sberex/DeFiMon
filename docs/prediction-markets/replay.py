"""Audit the two v1.2 challengers on the supplied v1.1 holdout.

Python 3.11+ and NumPy 2.x. Pass the release ZIP or the research data ZIP.
Only reads four CSV files. No network calls, extraction or model fitting on test losses.
CSV to stdout. Delta = benchmark loss minus challenger loss, in spot percentage points.
"""
import csv
import io
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from math import exp, log, sqrt
from statistics import NormalDist
from zipfile import ZipFile

import numpy as np

KEYS = ('lo95', 'lo90', 'median', 'hi90', 'hi95')
MODELS = ('original', 'recentered', 'spot', 'combined', 'adaptive')
TAILS = np.array([.025, .05, .95, .975])
NORMAL = np.array([NormalDist().inv_cdf(q) for q in TAILS])


def datasets(archive):
    child = 'research/DeFiMon-Polymarket-Forecasts-data.zip'
    if child in archive.namelist():
        with ZipFile(io.BytesIO(archive.read(child))) as data:
            return datasets(data)

    def read(name):
        return csv.DictReader(io.StringIO(archive.read(name).decode('utf-8-sig')))

    calendar, predictions = {}, defaultdict(dict)
    for day in ('wed', 'fri'):
        for row in read(f'{day}/calendar.csv'):
            key = row['key']
            assert key not in calendar
            # Earlier contracts observed a minute starting at noon. Wait for it to close.
            delay = 60 if row['candle'] == 'starts noon' else 0
            assert row['candle'] in ('starts noon', 'ends noon')
            row['known'] = datetime.fromisoformat(row['expiry']) + timedelta(seconds=delay)
            row['at'] = datetime.fromisoformat(row['asof'])
            row['scale'] = float(row['rv']) * sqrt(float(row['hours']) / 24)
            assert row['at'] < row['known'] and row['scale'] > 0
            calendar[key] = row
        for r in read(f'reference/{day}/heldout.csv'):
            name, k = r['method'], r['key']
            if name not in MODELS:
                continue
            assert name not in predictions[k] and r['asof'] == calendar[k]['asof']
            for field in ('spot', 'pm'):
                assert abs(float(r[field]) - float(calendar[k][field])) < 1e-6
            predictions[k][name] = np.array([float(r[x] or 'nan') for x in KEYS])
            if name == 'combined':
                calendar[k]['signal'] = int(r['families']) > 0
    assert len(calendar) == 2016 and len(predictions) == 1008
    assert all(set(v) == set(MODELS) for v in predictions.values())
    return calendar, predictions


def candidates(blend, spot, scale, settled):
    """Only previous, already observable closes contribute to the reference tails."""
    assert len(settled) >= 36 and np.all(np.diff(blend) >= 0) and blend[0] > 0
    half = blend * sqrt(spot / blend[2])
    weight = len(settled) / (len(settled) + 100)
    empirical = np.quantile(settled, TAILS, method='linear')
    q = (1 - weight) * NORMAL + weight * empirical
    q[:2] = np.minimum(q[:2], 0)
    q[2:] = np.maximum(q[2:], 0)
    reference = half[2] * np.exp(scale * np.insert(q, 2, 0))
    tails = np.sqrt(half * reference)
    assert np.all(np.diff(tails) >= 0)
    return half, tails


def score(v, s, y):
    lo95, lo90, m, hi90, hi95 = v
    mae = abs(y - m) * 100 / s
    width = np.array([hi90 - lo90, hi95 - lo95]) * 100 / s
    below = np.array([y < lo90, y < lo95])
    above = np.array([y > hi90, y > hi95])
    miss = np.maximum(0, np.maximum([lo90-y, lo95-y], [y-hi90, y-hi95]))
    intervals = width + (100 / s) * np.array([20, 40]) * miss
    wis = (.5 * mae + .05 * intervals[0] + .025 * intervals[1]) / 2.5
    return np.array([mae, wis, *width, *below, *above, *intervals])


def compare(calendar, predictions):
    past = defaultdict(list)
    for row in calendar.values():
        past[row['asset'], row['h']].append(row)
    samples = []
    for k, methods in sorted(predictions.items()):
        r = calendar[k]
        s, y = float(r['spot']), float(r['pm'])
        a, h = r['asset'], r['h']
        settled = [log(float(u['pm']) / float(u['spot'])) / u['scale']
                   for u in past[a, h] if u['known'] < r['at']]
        half, tails = candidates(methods['combined'], s, r['scale'], settled)
        estimates = dict(methods, half=half, tails=tails)
        scores = {name: score(v, s, y) for name, v in estimates.items()}
        monday = r['known'].date() - timedelta(days=r['known'].weekday())
        samples.append((monday, a, int(h), r['signal'], scores))
    return samples


def report(samples):
    weeks = sorted({r[0] for r in samples})
    assert len(weeks) == 36 and (weeks[-1]-weeks[0]).days == 35*7
    # Joint bootstrap. One weight per calendar week for every asset, day and lead.
    starts = np.random.default_rng(20261228).integers(0, 36, size=(10000, 9, 1))
    indices = ((starts + np.arange(4)) % 36).reshape(10000, 36)
    counts = np.array([np.bincount(x, minlength=36) for x in indices], dtype=float)
    wk = np.array([weeks.index(x[0]) for x in samples])
    assets = np.array([x[1] for x in samples])
    leads = np.array([x[2] for x in samples])
    signals = np.array([x[3] for x in samples])
    data = {m: np.array([x[4][m] for x in samples]) for m in samples[0][4]}
    full = np.isfinite(data['recentered'][:, 1])
    missing = ~np.isfinite(data['recentered'][:, 0])
    assert (signals.sum(), full.sum(), missing.sum()) == (997, 827, 60)
    output = csv.writer(sys.stdout, lineterminator='\n')
    output.writerow(['sample','asset','lead','model','n','mae','wis','width90','width95',
                     'below90','below95','above90','above95','is90','is95','benchmark',
                     'deltaMAE','loMAE','hiMAE','deltaWIS','loWIS','hiWIS'])
    for group, valid in [('matched', full & signals), ('signal', signals),
                         ('noMedian', missing & signals), ('noSignal', ~signals)]:
        for asset in ('both', 'BTC', 'ETH'):
            for h in (None, *range(144, -1, -24)):
                keep = valid.copy()
                if asset != 'both':
                    keep &= assets == asset
                if h is not None:
                    keep &= leads == h
                if not keep.any():
                    continue
                denom = counts @ np.bincount(wk[keep], minlength=36)
                ref = 'recentered' if group == 'matched' else 'spot'
                for name, values in data.items():
                    if group == 'noSignal' and name != 'spot':
                        continue
                    v = values[keep]
                    if not np.isfinite(v).all():
                        continue
                    avg = v.mean(axis=0)
                    avg[4:8] = v[:, 4:8].sum(axis=0)
                    delta = data[ref][keep, :2] - v[:, :2]
                    diffs = np.zeros((36, 2))
                    np.add.at(diffs, wk[keep], delta)
                    ci = [None] * 6
                    if len(set(wk[keep])) >= 12:
                        draws = (counts @ diffs)[denom > 0] / denom[denom > 0, None]
                        bounds = np.quantile(draws, [.025, .975], axis=0)
                        ci = np.vstack([delta.mean(axis=0), bounds]).T.ravel().round(6)
                    lead = 'all' if h is None else f'{157-h}-{158-h}h'
                    output.writerow([group, asset, lead,
                                     name, len(v), *avg.round(6), ref, *ci])


if __name__ == '__main__':
    with ZipFile(sys.argv[1]) as source:
        report(compare(*datasets(source)))
