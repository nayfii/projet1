"""Backtest through the live engine in Replay-as-Live mode, under a chosen degradation.

For each spin the engine is fed frame by frame; every prediction is stored with its arrival
time. Afterwards (and only then) predictions are compared with the result. For a lead time h
we use the latest prediction available at real time <= t_exit - h, where real time accounts
for stream latency. Ground-truth exit time and winning pocket come from the clean offline pass.

    python -m astra_roulette.experiments.replay_eval --data ROOT --obs DIR --calib C --bundle B --split val --conditions ideal,realistic
"""
from __future__ import annotations

import argparse
import json
from multiprocessing import Pool
from pathlib import Path

import numpy as np

from ..dataset.split import spins
from ..evaluation.metrics import evaluate, summary_line
from ..live.engine import LocalEngine
from ..live.predictor import DynamicPredictor
from ..live.replay import CONDITIONS, ReplaySource
from ..models.samples import load_spin, spin_events
from ..vision.calibrate import Calibration
from ..wheel import INDEX_OF, N_POCKETS

LEADS = (0.0, 0.5, 1.0, 2.0)
_ctx = {}


def run_spin(args):
    key, data, obs_dir, calib, bundle, cond, model = args
    if "cal" not in _ctx:
        import cv2
        cv2.setNumThreads(1)
        _ctx["cal"], _ctx["pred"] = Calibration.load(calib), DynamicPredictor.load(bundle, model)
    spin = load_spin(obs_dir, key)
    ev = spin_events(spin)
    if np.isnan(ev["t_exit"]) or ev["final_pocket"] < 0:
        return None
    d = CONDITIONS[cond]
    eng = LocalEngine(_ctx["cal"], _ctx["pred"], native_fps=None)
    preds, result, seen = [], None, 0
    for fr in ReplaySource([key.input_path(data), key.output_path(data)], d):
        snap = eng.process(fr.frame, fr.t_arrival, {"decode": fr.decode_ms})
        lp = eng.state.last_prediction
        if lp is not None and eng.state.phase in ("stable_rotation", "deceleration") and id(lp) != seen:
            seen = id(lp)
            preds.append((fr.t_arrival, lp.abstained, np.asarray(lp.probs, np.float32)))
        if snap["result_number"] is not None and result is None:
            result = snap["result_number"]
    # the real-world clock of an arrival time t_arr is t_arr itself (source time = real time / speed + latency)
    exit_real = ev["t_exit"] / d.speed
    out = {"spin": key.name, "y": ev["final_pocket"], "engine_result": result, "leads": {},
           "lat": eng.lat.summary(), "dropped": eng.state.dropped_frames, "recal": eng.state.registration_changes}
    for h in LEADS:
        ok = [p for p in preds if p[0] <= exit_real - h]
        out["leads"][h] = None if not ok else (bool(ok[-1][1]), ok[-1][2])
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    for a in ("--data", "--obs", "--calib", "--bundle"):
        ap.add_argument(a, required=True)
    ap.add_argument("--split", default="val", choices=["train", "val", "test"])
    ap.add_argument("--conditions", default="ideal")
    ap.add_argument("--model", default=None)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args(argv)
    keys = spins(a.split)
    if a.limit:
        keys = keys[: a.limit]
    report = {}
    for cond in a.conditions.split(","):
        jobs = [(k, a.data, a.obs, a.calib, a.bundle, cond, a.model) for k in keys]
        with Pool(a.workers) as pool:
            res = [r for r in pool.imap_unordered(run_spin, jobs, chunksize=2) if r]
        y = np.array([r["y"] for r in res])
        rep = {"condition": CONDITIONS[cond].to_dict(), "spins": len(res), "leads": {}}
        read = [r for r in res if r["engine_result"] is not None]
        rep["live_result_reading"] = {
            "read_rate": len(read) / max(len(res), 1),
            "agreement_with_offline_label": float(np.mean([INDEX_OF[r["engine_result"]] == r["y"] for r in read])) if read else None}
        print(f"=== {cond}: {len(res)} spins | live result read {rep['live_result_reading']}")
        for h in LEADS:
            have = np.array([r["leads"][h] is not None for r in res])
            probs = np.stack([r["leads"][h][1] if r["leads"][h] is not None else np.full(N_POCKETS, 1 / N_POCKETS) for r in res])
            abst = np.array([r["leads"][h][0] if r["leads"][h] is not None else True for r in res])
            m_all = evaluate(probs, y)  # abstentions count as uniform forecasts
            m_sel = evaluate(probs, y, abstained=abst)
            rep["leads"][str(h)] = {"available_rate": float(have.mean()), "all_spins": m_all, "non_abstained": m_sel}
            print(summary_line(f"lead {h}s (all)", m_all))
            print(summary_line(f"lead {h}s (non-abst.)", m_sel))
        lat = {}
        for stage in ("decode", "vision", "prediction", "local_total"):
            vals = [r["lat"][stage] for r in res if stage in r["lat"]]
            if vals:
                lat[stage] = {q: float(np.median([v[q] for v in vals])) for q in ("median", "p95", "p99")}
        rep["latency_ms"] = lat
        rep["dropped_frames_mean"] = float(np.mean([r["dropped"] for r in res]))
        rep["recalibrations_mean"] = float(np.mean([r["recal"] for r in res]))
        print("latency ms", json.dumps(lat))
        report[cond] = rep
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
