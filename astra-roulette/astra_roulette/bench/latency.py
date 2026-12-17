"""Latency benchmark of the local path, stage by stage, with a monotonic nanosecond clock.

    python -m astra_roulette.bench.latency --data ROOT --calib C --bundle B --out report_latency.json

Stages (per unique frame unless stated):
  decode        video frame decode (OpenCV/FFmpeg)                       [replay only]
  preprocess    duplicate-frame test + colour conversion/down-sampling
  vision        full tracker step (rotor angle, ball, pocket)
  features      physical state estimation from the observation buffer    [per forecast]
  inference     selected model -> 37 probabilities                       [per forecast]
  selection     probabilities -> top-k numbers, physical sectors, lock    [per forecast]
  serialise     snapshot -> JSON sent to the UI
  local_total   whole engine step for a frame, as seen by the caller
Acquisition (screen capture + JPEG + loopback) and rendering are measured in the UI, Astra
round trips by the Astra engine: they are different clocks and are never added silently.
"""
from __future__ import annotations

import argparse
import json
import platform
import time
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

from ..dataset.split import spins
from ..evaluation.metrics import best_sector
from ..live.engine import LocalEngine
from ..live.predictor import DynamicPredictor
from ..models.samples import features_at
from ..vision.calibrate import Calibration
from ..vision.video import DuplicateDetector
from ..wheel import WHEEL_ORDER, neighbours

NS = time.perf_counter_ns


def summarise(ns: list) -> dict:
    a = np.asarray(ns, float) / 1e6
    return {"n": int(len(a)), "median_ms": float(np.median(a)), "p95_ms": float(np.percentile(a, 95)),
            "p99_ms": float(np.percentile(a, 99)), "max_ms": float(a.max())} if len(a) else {"n": 0}


def select(probs: np.ndarray, k: int = 5) -> dict:
    """The 'internal selection': numbers to highlight + best 5-pocket physical sector."""
    order = np.argsort(-probs, kind="stable")[:k]
    c = int(best_sector(probs[None], 5)[0])
    return {"numbers": [WHEEL_ORDER[i] for i in order], "sector": [WHEEL_ORDER[i] for i in neighbours(c, 2)]}


def run(data: Path, calib: Path, bundle: Path, n_spins: int = 12, split: str = "val") -> dict:
    cv2.setNumThreads(1)
    cal, pred = Calibration.load(calib), DynamicPredictor.load(bundle)
    T = {k: [] for k in ("decode", "preprocess", "vision", "features", "inference", "selection", "serialise", "local_total")}
    for key in spins(split)[:n_spins]:
        eng = LocalEngine(cal, pred, native_fps=None)
        dd = None
        for path in (key.input_path(data), key.output_path(data)):
            cap = cv2.VideoCapture(str(path))
            t_off = 0.0
            while True:
                t0 = NS()
                ok, fr = cap.read()
                if not ok:
                    break
                T["decode"].append(NS() - t0)
                dd = dd or DuplicateDetector(step=max(1, fr.shape[1] // 240))
                t0 = NS()
                dd.is_duplicate(fr)
                T["preprocess"].append(NS() - t0)
                t0 = NS()
                snap = eng.process(fr, t_off)
                T["local_total"].append(NS() - t0)
                T["vision"].append(int(eng.lat.last("vision") * 1e6))
                t0 = NS()
                json.dumps(snap)
                T["serialise"].append(NS() - t0)
                t_off += 1 / 30.0
                # the forecast path, timed in isolation on the same causal buffer
                if eng.state.phase in ("stable_rotation", "deceleration") and len(eng.obs) > 12 and eng.state.frames % 4 == 0:
                    obs = np.asarray(eng.obs, np.float32)
                    t0 = NS()
                    feat = features_at(obs, obs[-1, 2], getattr(pred.bundle, "track", None))
                    T["features"].append(NS() - t0)
                    if feat is not None:
                        df = pd.DataFrame([feat])
                        with threadpool_limits(limits=1):
                            t0 = NS()
                            p = pred.bundle.predict(df, None, only=pred.model)[pred.model][0]
                            T["inference"].append(NS() - t0)
                        t0 = NS()
                        select(p)
                        T["selection"].append(NS() - t0)
            cap.release()
    # elementary local operations, repeated (the only place where a ~1 ms target is meaningful)
    rng = np.random.default_rng(0)
    probs = rng.dirichlet(np.ones(37), 2000)
    micro = {"select_top5_and_sector": [], "argmax_only": [], "lock_record": []}
    for p in probs:
        t0 = NS(); select(p); micro["select_top5_and_sector"].append(NS() - t0)
        t0 = NS(); int(np.argmax(p)); micro["argmax_only"].append(NS() - t0)
        t0 = NS(); {"top": p.argsort()[-5:].tolist(), "locked_ns": NS()}; micro["lock_record"].append(NS() - t0)
    return {
        "clock": "time.perf_counter_ns (monotonic)", "machine": {"platform": platform.platform(), "cpu_count": cv2.getNumberOfCPUs(), "gpu": False},
        "model": pred.model, "spins": n_spins, "frame": "1920x1080 dataset frames",
        "stages": {k: summarise(v) for k, v in T.items()},
        "elementary_ops": {k: summarise(v) for k, v in micro.items()},
        "not_included": ["screen acquisition + JPEG + loopback (measured in the UI)", "rendering (measured in the UI)", "Astra round trip (measured by the Astra engine)"],
    }


def main(argv=None):
    ap = argparse.ArgumentParser()
    for a in ("--data", "--calib", "--bundle", "--out"):
        ap.add_argument(a, required=True, type=Path)
    ap.add_argument("--spins", type=int, default=12)
    a = ap.parse_args(argv)
    rep = run(a.data, a.calib, a.bundle, a.spins)
    a.out.write_text(json.dumps(rep, indent=1))
    for grp in ("stages", "elementary_ops"):
        for k, v in rep[grp].items():
            if v["n"]:
                print(f"{k:24s} n={v['n']:6d} median {v['median_ms']:8.3f}  p95 {v['p95_ms']:8.3f}  p99 {v['p99_ms']:8.3f}  max {v['max_ms']:8.3f} ms")


if __name__ == "__main__":
    main()
