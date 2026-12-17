"""Run the causal tracker over every spin (input then output clip, one continuous timeline)
and store per-frame observations. The winning number is read from the END of the output
clip only and stored separately, so that predictors can never see it by accident.

Usage: python -m astra_roulette.pipeline.extract --data ROOT --calib calib.npz --out DIR [--workers 4]
"""
from __future__ import annotations

import argparse
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

import numpy as np

from ..dataset.split import SpinKey, all_spins
from ..vision.calibrate import Calibration
from ..vision.tracker import FrameTracker, Observation
from ..vision.video import read_frames

_cal = None
F = {name: i for i, name in enumerate(Observation.FIELDS)}


def read_result(obs: np.ndarray, native_fps: float = 25.0) -> dict:
    """Winning pocket from the tail of a spin: the pocket where the ball stays at rest.

    Returns pocket index (-1 if unreadable), vote share and number of supporting frames.
    """
    z3 = obs[(obs[:, F["ball_zone"]] == 3) & (obs[:, F["pocket_score"]] > 0.45) & ~np.isnan(obs[:, F["ball_rel_deg"]])]
    none = {"pocket": -1, "share": 0.0, "n": int(len(z3)), "frac": float("nan"), "t_rest": float("nan")}
    if len(z3) < 8:
        return none
    pockets = z3[:, F["ball_pocket"]].astype(int)
    last = pockets[-1]
    # walk back over the final run where the ball stays in the same pocket (tolerating rare glitches)
    i, miss = len(pockets) - 1, 0
    start = i
    while i >= 0 and miss <= 2:
        if pockets[i] == last:
            start, miss = i, 0
        else:
            miss += 1
        i -= 1
    run = pockets[start:]
    n = int((run == last).sum())
    if n < int(0.6 * native_fps):
        return {**none, "pocket": int(last), "share": n / max(len(run), 1) * 0.5, "n": n}
    frac = float(np.median(z3[start:, F["pocket_frac"]][run == last]))
    return {"pocket": int(last), "share": n / len(run), "n": n, "frac": frac, "t_rest": float(z3[start, F["t"]])}


def process_spin(args) -> tuple[str, int, float]:
    try:
        return _process_spin(args)
    except Exception as e:  # one unreadable recording must not stop the whole run
        key, _, _, out = args
        with (Path(out) / "failed.log").open("a") as f:
            f.write(f"{key.name}\t{type(e).__name__}: {e}\n")
        return key.name, -1, 0.0


def _process_spin(args) -> tuple[str, int, float]:
    global _cal
    key, data, calib, out = args
    dest = Path(out) / f"{key.name}.npz"
    if dest.exists():
        z = np.load(dest)
        return key.name, int(z["pocket"]), float(z["share"])
    if _cal is None:
        import cv2
        cv2.setNumThreads(1)  # one process per core; avoid thread oversubscription
        _cal = Calibration.load(calib)
    tr = FrameTracker(_cal)
    rows, n_in, t_off = [], 0, 0.0
    for path, is_in in ((key.input_path(data), True), (key.output_path(data), False)):
        last_t = 0.0
        for i, t, f in read_frames(path):
            rows.append(tr.process(f, t_off + t).as_row())
            last_t = t
        if is_in:
            n_in = len(rows)
            t_off = last_t + 1 / 30.0
    obs = np.array(rows, np.float32)
    res = read_result(obs)
    np.savez_compressed(dest, obs=obs, n_in=n_in, pocket=res["pocket"], share=res["share"],
                        votes=res["n"], frac=res["frac"], t_rest=res["t_rest"],
                        registration=np.array(tr.registration, np.float32), reg_changes=tr.registration_changes)
    return key.name, res["pocket"], res["share"]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--calib", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args(argv)
    Path(a.out).mkdir(parents=True, exist_ok=True)
    keys = all_spins()
    if a.limit:
        keys = keys[:: max(1, len(keys) // a.limit)][: a.limit]
    jobs = [(k, a.data, a.calib, a.out) for k in keys]
    done = bad = 0
    with Pool(a.workers) as pool:
        for name, pocket, share in pool.imap_unordered(process_spin, jobs, chunksize=4):
            done += 1
            bad += pocket < 0 or share < 0.8
            if done % 50 == 0 or done == len(jobs):
                print(f"{done}/{len(jobs)} uncertain_or_unreadable={bad}", flush=True)


if __name__ == "__main__":
    main()
