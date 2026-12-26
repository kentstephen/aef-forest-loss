# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy"]
# ///
"""Dating a clearing from few pictures, graded on planted changes with an exact date. No download.

A plant: standing-forest pixels keep their own real NBR series up to a day T and take the series of real open ground
in the same square after it, so clouds, snow and seasons are the real ones and the day is known. 40 clearings of
60 pixels a place, T spread over the middle two years. Reads data/<place>_nbr.npz (cheap_months.py).
Rules: fall4 (up to 4 looks either side), step (all looks either side, so the fall has to last), step green (step,
only pictures where the standing forest is green: no snow, no bare branches).
Also prints the two-picture finder's cutoffs, and the real lit ground dated by each rule.

    uv run scripts/cheap_dates.py <place>
"""
import datetime as dt
import json
import sys
from pathlib import Path

import warnings

import numpy as np

warnings.filterwarnings("ignore", category=RuntimeWarning)

HERE = Path(__file__).resolve().parent.parent


def split(V, days, k=None):
    """The split with the strongest lasting fall. V looks x pixels, NaN = not seen. k: only the k looks either side."""
    T, n = V.shape
    lo, hi, size = np.full(n, np.nan), np.full(n, np.nan), np.full(n, np.nan)
    for i in range(n):
        t = np.flatnonzero(np.isfinite(V[:, i]))
        m = len(t)
        if m < 2:
            continue
        v = V[t, i]
        if k:
            d = np.array([v[max(0, j - k):j].mean() - v[j:j + k].mean() for j in range(1, m)])
            j = int(np.argmax(d))
        else:
            c, a = np.cumsum(v)[:-1], np.arange(1, m)
            d = c / a - (v.sum() - c) / (m - a)
            j = int(np.argmax(d * np.sqrt(a * (m - a) / m)))
        lo[i], hi[i], size[i] = days[t[j]], days[t[j + 1]], d[j]
    return lo, hi, size


def halving(V, days, clear, k, stop=45):
    n, e = len(days), max(1, len(days) // 6)
    use = {int(np.argmax(clear[:e])), n - e + int(np.argmax(clear[-e:]))}
    while True:
        ix = sorted(use)
        lo, hi, _ = split(V[ix], days[ix], k)
        add = set()
        for a, b in {(a, b) for a, b in zip(lo, hi) if b - a > stop}:
            if ((lo == a) & (hi == b)).sum() < .1 * len(lo):
                continue
            c = [i for i in range(n) if a < days[i] < b and i not in use and clear[i] > .2]
            if c:
                add.add(max(c, key=lambda i: clear[i] - 1.5 * abs(days[i] - (a + b) / 2) / (b - a)))
        if not add:
            return ix
        use |= add


def main():
    name = sys.argv[1]
    z = np.load(HERE / f"data/{name}_nbr.npz")
    V, days = z["V"].astype(np.float32), z["days"].astype(float)
    clear, rng, out = np.isfinite(V).mean(1), np.random.default_rng(0), {}
    hit, still = z["hit"], z["still"]
    # the finder: the same-season pair, by cutoff
    y = np.array([dt.date.fromordinal(int(d)) for d in days])
    Y = y[0].year + 1
    m0, m1 = (5, 9) if name == "riau" else (6, 9)
    s = {q: [i for i, d in enumerate(y) if d.year == q and m0 <= d.month <= m1] for q in (Y - 1, Y + 1)}
    pairs = {"one picture a year": {q: V[max(v, key=lambda i: clear[i])] for q, v in s.items()},
             "median of up to 3": {q: np.nanmedian(V[sorted(v, key=lambda i: -clear[i])[:3]], 0) for q, v in s.items()}}
    print(f"== {name}  pair pictures {[str(y[max(v, key=lambda i: clear[i])]) for v in s.values()]}")
    for tag, p in pairs.items():
        a, b = p[Y - 1], p[Y + 1]
        ok = np.isfinite(a) & np.isfinite(b)
        print(f"  {tag}: NBR at Hansen loss {np.nanmedian(a[hit]):.2f} -> {np.nanmedian(b[hit]):.2f}; at standing {np.nanmedian(a[still]):.2f} -> {np.nanmedian(b[still]):.2f}")
        for wood in (.4, .2):
            r = {str(c): [round(float(((a > wood) & (a - b > c))[g & ok].mean()), 3) for g in (hit, still)] for c in (.1, .15, .2, .3)}
            out[f"pair, {tag}, before over {wood}"] = r
            print(f"    before over {wood}: cutoff [found, standing lit] {r}")
    forest = z["forest"]
    if forest.sum() < 500:
        base = np.zeros(len(V), np.float32)
        green = np.ones(len(V), bool)
    else:
        base = np.array([np.nanmedian(v[forest]) if np.isfinite(v[forest]).sum() > 100 else np.nan for v in V])
        green = base >= .75 * np.nanpercentile(base, 90)
    R = V - base[:, None]
    ym = np.array([d.year * 12 + d.month - 1 for d in y])

    def slots(n, keep):
        return sorted({max(np.flatnonzero((ym // n == b) & keep), key=lambda i: clear[i]) for b in np.unique(ym[keep] // n)})
    rules = {"fall4": (4, np.ones(len(V), bool)), "step": (None, np.ones(len(V), bool)), "step green": (None, green)}
    out["green_pictures"] = [int(green.sum()), len(green)]
    grp = {}
    never = still & forest & (z["loss"] == 0)
    seen = np.isfinite(V).sum(0) >= 10
    lasting = np.nanmedian(np.where(green[:, None], R, np.nan), 0)
    openg = ~z["aef"] & ~never & seen & (lasting < -.15) & (z["loss"] != Y - 2000)
    print(f"  green pictures {green.sum()} of {len(green)}; plant from {(never & seen).sum()} standing px onto {openg.sum()} open px")
    if (never & seen).sum() > 500 and openg.sum() > 100:
        F, O = np.flatnonzero(never & seen), np.flatnonzero(openg)
        Ts = np.linspace(days[0] + 180, days[-1] - 180, 40)
        for T in Ts:
            f, o = rng.choice(F, 60), rng.choice(O, 60)
            P = np.where(days[:, None] < T, R[:, f], R[:, o])
            for rn, (k, keep) in rules.items():
                w = np.flatnonzero(keep)
                for sch, ix in (("all looks", w), ("monthly", slots(1, keep)), ("2-monthly", slots(2, keep)), ("quarterly", slots(3, keep)),
                                ("halving", w[halving(P[w], days[w], clear[w], k)])):
                    ix = np.array(ix)
                    a, b, zs = split(P[ix], days[ix], k)
                    g = grp.setdefault((rn, sch), dict(n=[], mb=[], px=[], holds=[], patch=[], held=[], wide=[]))
                    mid = (a + b) / 2
                    ok = np.isfinite(mid)
                    if not ok.any():  # nothing seen twice under these looks: a miss
                        for q, v in (("n", len(ix)), ("mb", z["mb"][ix].sum() / 1e6), ("px", 0), ("holds", 0), ("patch", 0), ("held", 0), ("wide", np.inf)):
                            g[q].append(v)
                        continue
                    g["n"].append(len(ix)), g["mb"].append(z["mb"][ix].sum() / 1e6)
                    g["px"].append(np.mean(np.abs(mid[ok] - T) <= 31)), g["holds"].append(np.mean((a[ok] <= T) & (b[ok] >= T)))
                    # the clearing as a whole: the interval most of its pixels share
                    q, c = np.unique(np.stack([a[ok], b[ok]], 1), axis=0, return_counts=True)
                    A, B = q[np.argmax(c)]
                    g["patch"].append(abs((A + B) / 2 - T) <= 31), g["held"].append(A <= T <= B), g["wide"].append(B - A)
        print(f"  {'rule':<11}{'pictures':<11}{'n':>5}{'MB':>6}{'pixel <=31 d':>14}{'pixel holds':>13}{'clearing <=31 d':>17}{'holds':>7}{'days wide':>11}")
        for (rn, sch), g in grp.items():
            m = {k: float(np.mean(v)) for k, v in g.items()}
            m["wide"] = float(np.median(g["wide"]))
            out[f"plant, {rn}, {sch}"] = m
            print(f"  {rn:<11}{sch:<11}{m['n']:5.0f}{m['mb']:6.1f}{m['px']:14.0%}{m['holds']:13.0%}{m['patch']:17.0%}{m['held']:7.0%}{m['wide']:11.0f}")
    lit = np.flatnonzero(z["aef"])
    lit = rng.choice(lit, min(len(lit), 2500), replace=False)
    for rn, (k, keep) in rules.items():
        w = np.flatnonzero(keep)
        a, b, _ = split(R[w][:, lit], days[w], k)
        mid = (a + b) / 2
        mo = {}
        for d in mid[np.isfinite(mid)]:
            q = dt.date.fromordinal(int(d)).strftime("%Y-%m")
            mo[q] = mo.get(q, 0) + 1
        top = sorted(((v / len(lit), q) for q, v in mo.items()), reverse=True)[:6]
        out[f"real lit ground, {rn}"] = [[q, round(v, 3)] for v, q in top]
        print(f"  real lit ground, {rn}: " + ", ".join(f"{q} {v:.0%}" for v, q in top))
        if name == "jasper":
            kd = dt.date(2024, 7, 24).toordinal()
            print(f"    holds Jul 24 2024: {np.nanmean((a <= kd) & (b >= kd)):.0%}")
    json.dump(out, open(HERE / f"results/cheap_months/{name}_dates.json", "w"), indent=1)


if __name__ == "__main__":
    main()
