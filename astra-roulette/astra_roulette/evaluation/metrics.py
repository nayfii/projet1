"""Evaluation metrics for 37-pocket probability forecasts.

`probs` is (n, 37) over pocket INDICES (0 = zero, clockwise physical order), `y` the true
pocket index. Chance levels: top-k = k/37.
"""
from __future__ import annotations

import numpy as np
from scipy import stats

from ..wheel import N_POCKETS, POCKET_DEG, circ_dist_pockets

TOP_KS = (1, 3, 5, 7, 10)
SECTOR_WIDTHS = (3, 5, 7, 9, 11)


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (float("nan"), float("nan"))
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return float(c - h), float(c + h)


def best_sector(probs: np.ndarray, width: int) -> np.ndarray:
    """Centre index of the physically contiguous sector of `width` pockets with most mass."""
    ext = np.concatenate([probs, probs[:, : width - 1]], axis=1)
    cs = np.cumsum(np.concatenate([np.zeros((len(probs), 1)), ext], axis=1), axis=1)
    mass = cs[:, width:width + N_POCKETS] - cs[:, :N_POCKETS]
    start = np.argmax(mass, axis=1)
    return (start + width // 2) % N_POCKETS


def circular_mean_index(probs: np.ndarray) -> np.ndarray:
    ang = 2 * np.pi * np.arange(N_POCKETS) / N_POCKETS
    return (np.arctan2(probs @ np.sin(ang), probs @ np.cos(ang)) % (2 * np.pi)) * N_POCKETS / (2 * np.pi)


def evaluate(probs: np.ndarray, y: np.ndarray, abstained: np.ndarray | None = None) -> dict:
    """All metrics, on the non-abstained forecasts. Never call this with fabricated data."""
    probs, y = np.asarray(probs, float), np.asarray(y, int)
    n_all = len(y)
    if abstained is not None:
        keep = ~np.asarray(abstained, bool)
        probs, y = probs[keep], y[keep]
    n = len(y)
    out: dict = {"n_total": n_all, "n": n, "abstention_rate": 1 - n / n_all if n_all else float("nan")}
    if n == 0:
        return out
    order = np.argsort(-probs, axis=1, kind="stable")
    rank = np.argmax(order == y[:, None], axis=1)
    for k in TOP_KS:
        hits = int((rank < k).sum())
        lo, hi = wilson(hits, n)
        chance = k / N_POCKETS
        out[f"top{k}"] = {
            "acc": hits / n, "ci95": [lo, hi], "chance": chance, "hits": hits,
            "p_value": float(stats.binomtest(hits, n, chance, alternative="greater").pvalue),
        }
    for wd in SECTOR_WIDTHS:
        centre = best_sector(probs, wd)
        hits = int((circ_dist_pockets(centre, y) <= wd // 2).sum())
        lo, hi = wilson(hits, n)
        chance = wd / N_POCKETS
        out[f"sector{wd}"] = {
            "acc": hits / n, "ci95": [lo, hi], "chance": chance, "hits": hits,
            "p_value": float(stats.binomtest(hits, n, chance, alternative="greater").pvalue),
        }
    # angular error between the forecast's circular mean and the true pocket
    cm = circular_mean_index(probs)
    d = np.abs(cm - y) % N_POCKETS
    err = np.minimum(d, N_POCKETS - d) * POCKET_DEG
    out["angular_error_deg"] = {"mean": float(err.mean()), "median": float(np.median(err)),
                                "chance_mean": 90.0, "chance_median": 90.0}
    p_true = np.clip(probs[np.arange(n), y], 1e-9, 1)
    out["log_loss"] = {"value": float(-np.log(p_true).mean()), "chance": float(np.log(N_POCKETS))}
    onehot = np.zeros_like(probs)
    onehot[np.arange(n), y] = 1
    out["brier"] = {"value": float(((probs - onehot) ** 2).sum(axis=1).mean()), "chance": 1 - 1 / N_POCKETS}
    # calibration of the top-1 confidence (expected calibration error, 8 quantile bins)
    conf = probs.max(axis=1)
    correct = (rank == 0).astype(float)
    edges = np.quantile(conf, np.linspace(0, 1, 9))
    ece, bins = 0.0, []
    for a, b in zip(edges[:-1], edges[1:]):
        m = (conf >= a) & (conf <= b)
        if m.sum():
            ece += m.mean() * abs(conf[m].mean() - correct[m].mean())
            bins.append({"conf": float(conf[m].mean()), "acc": float(correct[m].mean()), "n": int(m.sum())})
    out["calibration"] = {"ece_top1": float(ece), "bins": bins}
    return out


def uniform_probs(n: int) -> np.ndarray:
    return np.full((n, N_POCKETS), 1.0 / N_POCKETS)


def summary_line(name: str, m: dict) -> str:
    if not m.get("n"):
        return f"{name}: no forecasts"
    parts = [f"{name:28s} n={m['n']:4d}"]
    for k in TOP_KS:
        t = m[f"top{k}"]
        parts.append(f"top{k} {100 * t['acc']:5.1f}% (p={t['p_value']:.3g})")
    parts.append(f"ang.err med {m['angular_error_deg']['median']:.0f}°")
    parts.append(f"logloss {m['log_loss']['value']:.3f}/{m['log_loss']['chance']:.3f}")
    return "  ".join(parts)
