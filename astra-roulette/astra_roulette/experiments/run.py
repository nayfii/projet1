"""Train, tune and compare the predictive models.

    python -m astra_roulette.experiments.run --obs DIR --out runs/exp1            # train + validation report
    python -m astra_roulette.experiments.run --obs DIR --out runs/exp1 --final-test   # frozen models on the locked test set

Protocol: parameters are fitted on TRAIN; kernel widths / uniform blend / early stopping use
VALIDATION; TEST is only read by --final-test, with the already-saved models, and every such
access is appended to <out>/test_access.log.
"""
from __future__ import annotations

import argparse
import json
import pickle
import time
from pathlib import Path

import numpy as np
import pandas as pd

from ..dataset.split import SpinKey, spins
from ..physics.kinematics import find_exit
from ..physics.track import TrackModel, calibrate_track
from ..evaluation.metrics import evaluate, summary_line, uniform_probs
from ..wheel import N_POCKETS
from .. import __version__
from ..models.density import ResidualDensity, tune_density, wrap, log_loss
from ..models.learned import HybridModel, MLModel, TemporalModel, sequence_features
from ..models.physics import PhysicsModel
from ..models.samples import HORIZONS, OBS_DURATIONS, ORIGIN_CLIP_START, build_table, load_spin, truncate


def get_track(obs_dir: Path, out: Path, log=print) -> TrackModel:
    """Track model, fitted on TRAIN spins only, cached next to the samples."""
    cache = out / "track.pkl"
    if cache.exists():
        with cache.open("rb") as f:
            return pickle.load(f)
    sp = []
    for k in spins("train"):
        try:
            d = load_spin(obs_dir, k)
        except FileNotFoundError:
            continue
        d["t_exit"], d["exit_deg"] = find_exit(d["obs"])
        sp.append(d)
    tm = calibrate_track(sp, log=log)
    with cache.open("wb") as f:
        pickle.dump(tm, f)
    return tm


def get_table(obs_dir: Path, out: Path, keys=None, protocol: str = "exit") -> pd.DataFrame:
    cache = out / "samples.pkl"
    if cache.exists():
        return pd.read_pickle(cache)
    df = build_table(obs_dir, track=get_track(obs_dir, out), anchor="start" if protocol == "early" else "exit")
    df.to_pickle(cache)
    return df


def sequences(obs_dir: Path, df: pd.DataFrame) -> np.ndarray:
    out, cache = [], {}
    for _, r in df.iterrows():
        if r["spin"] not in cache:
            st, idx = r["spin"].split("_")
            cache = {r["spin"]: load_spin(obs_dir, SpinKey(int(st[1:]), int(idx)))["obs"]}
        out.append(sequence_features(truncate(cache[r["spin"]], r["T"]), r))
    return np.stack(out) if out else np.zeros((0, 75, 5), np.float32)


from ..models.bundle import Bundle, _arr  # noqa: E402  (kept in its own module so pickles load anywhere)


def train(obs_dir: Path, out: Path, log=print, protocol: str = "exit") -> Bundle:
    df = get_table(obs_dir, out, protocol=protocol)
    HZ = OBS_DURATIONS if protocol == "early" else HORIZONS
    us = df[df["usable"] == True]  # noqa: E712
    tr, va = us[us["split"] == "train"].reset_index(drop=True), us[us["split"] == "val"].reset_index(drop=True)
    yv = va["final_pocket"].to_numpy(int)
    B = Bundle()
    B.track = get_track(obs_dir, out)
    B.info["protocol"] = {"name": protocol, "horizons": list(HZ), "meaning": "seconds of observation since the time origin" if protocol == "early" else "seconds before the ball leaves the track", "time_origin": ORIGIN_CLIP_START}
    B.info["track"] = {**B.track.to_dict()} if hasattr(B.track, "to_dict") else {}
    spin_rows = df.drop_duplicates("spin")
    B.info["dataset"] = {
        "spins_total": int(len(spin_rows)),
        "spins_usable": int(us["spin"].nunique()),
        "spins_no_result_or_exit": int(len(spin_rows) - us["spin"].nunique()),
        "samples": {sp: {str(h): int(((us["split"] == sp) & (us["h"] == h)).sum()) for h in HZ} for sp in ("train", "val", "test")},
        "not_usable_reasons": ({str(k): int(v) for k, v in df[df["usable"] == False]["why"].value_counts().items()} if "why" in df else {}),  # noqa: E712
    }
    log(json.dumps(B.info["dataset"]))

    # A - physics (5 parameters; in-sample residuals are fine)
    A = PhysicsModel().fit(tr)
    B.models["A_physics"] = A
    B.dens["A_physics"], B.info["A_physics"] = tune_density(
        wrap(_arr(tr, "offset") - A.predict_mu(tr)), _arr(tr, "abs_w"), A.predict_mu(va), va, yv, _arr(va, "abs_w"))
    B.info["A_physics"]["params"] = A.info()
    log("A " + json.dumps(B.info["A_physics"]))

    # B / D - learned; residuals from out-of-fold predictions
    for M in (MLModel(), HybridModel(A)):
        oof = M.oof_mu(tr)
        M.fit(tr)
        B.models[M.name] = M
        B.dens[M.name], B.info[M.name] = tune_density(
            wrap(_arr(tr, "offset") - oof), _arr(tr, "abs_w"), M.predict_mu(va), va, yv, _arr(va, "abs_w"))
        log(M.name + " " + json.dumps(B.info[M.name]))

    # C - temporal network on raw sequences
    Xtr, Xva = sequences(obs_dir, tr), sequences(obs_dir, va)
    t0 = time.time()
    C = TemporalModel().fit(Xtr, _arr(tr, "offset"), Xva, _arr(va, "offset"))
    best = None
    for mix in (0.0, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0):
        ll = log_loss(C.pocket_probs(Xva, _arr(va, "s"), _arr(va, "zero_deg"), _arr(va, "ball_deg"), mix), yv)
        if best is None or ll < best[0] - 1e-6:
            best = (ll, mix)
    B.models["C_temporal"] = C
    B.info["C_temporal"] = {"val_log_loss": best[0], "uniform_mix": best[1], "train_seconds": time.time() - t0,
                            "val_ce_history": C.history[::5]}
    log("C " + json.dumps(B.info["C_temporal"]))
    # primary model = best validation log loss; if none beats uniform, the live engine abstains
    uni = float(np.log(N_POCKETS))
    cand = {k: B.info[k]["val_log_loss"] for k in ("A_physics", "B_ml", "D_hybrid", "C_temporal")}
    B.info["primary_model"] = min(cand, key=cand.get)
    B.info["uniform_log_loss"] = uni
    B.info["beats_uniform_on_val"] = {k: bool(v < uni - 1e-4) for k, v in cand.items()}
    log("primary " + B.info["primary_model"] + " " + json.dumps(cand))
    with (out / "bundle.pkl").open("wb") as f:
        pickle.dump(B, f)
    return B


def report(B: Bundle, obs_dir: Path, df: pd.DataFrame, split: str, log=print) -> dict:
    us = df[(df["usable"] == True) & (df["split"] == split)].reset_index(drop=True)  # noqa: E712
    res = {"split": split, "version": __version__, "by_horizon": {}, "model_info": {k: v for k, v in B.info.items()}}
    HZ = B.info.get("protocol", {}).get("horizons", list(HORIZONS))
    label = "s of observation" if B.info.get("protocol", {}).get("name") == "early" else "s before track exit"
    for h in list(HZ) + ["all"]:
        d = us if h == "all" else us[us["h"] == h]
        d = d.reset_index(drop=True)
        if len(d) == 0:
            continue
        probs = B.predict(d, sequences(obs_dir, d))
        y = d["final_pocket"].to_numpy(int)
        res["by_horizon"][str(h)] = {name: evaluate(p, y) for name, p in probs.items()}
        log(f"--- {split} | {h} {label}")
        for name, p in probs.items():
            log(summary_line(name, res["by_horizon"][str(h)][name]))
    # the three physical events, judged separately (model A's exit forecast)
    A = B.models["A_physics"]
    ev = {}
    for h in HZ:
        d = us[us["h"] == h]
        if len(d) < 5:
            continue
        tau, th = A.predict_exit(d)
        lead = _arr(d, "lead") if "lead" in d else np.full(len(d), h)
        ev[str(h)] = {
            "n": int(len(d)),
            "lead_s_median": float(np.median(lead)),
            "exit_time_abs_err_s": {"median": float(np.median(np.abs(tau - lead))), "p90": float(np.percentile(np.abs(tau - lead), 90))},
            "exit_angle_abs_err_deg": {"median": float(np.median(np.abs(wrap(th - _arr(d, "exit_travel"))))),
                                       "p90": float(np.percentile(np.abs(wrap(th - _arr(d, "exit_travel"))), 90))},
        }
    res["exit_forecast"] = ev
    d0 = us[us["h"] == HZ[0]]
    if len(d0):
        sc = d0["scatter_pockets"].dropna().to_numpy(int)
        hist = np.bincount(sc, minlength=N_POCKETS) / max(len(sc), 1)
        res["fall_stage"] = {
            "n": int(len(sc)),
            "fall_time_s": {q: float(np.percentile(d0["t_fall"].dropna(), p)) for q, p in (("p10", 10), ("median", 50), ("p90", 90))},
            "final_minus_first_contact_pocket_hist": [round(float(v), 4) for v in hist],
            "same_pocket_as_first_contact": float(hist[0]),
            "within_2_pockets_of_first_contact": float(hist[[0, 1, 2, 35, 36]].sum()),
        }
    return res


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--obs", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--final-test", action="store_true")
    ap.add_argument("--protocol", default="exit", choices=["exit", "early"])
    a = ap.parse_args(argv)
    a.out.mkdir(parents=True, exist_ok=True)
    df = get_table(a.obs, a.out, protocol=a.protocol)
    if a.final_test:
        with (a.out / "bundle.pkl").open("rb") as f:
            B = pickle.load(f)
        with (a.out / "test_access.log").open("a") as f:
            f.write(f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} final-test evaluation, protocol {a.protocol}, version {__version__}\n")
        res = report(B, a.obs, df, "test")
        (a.out / "report_test.json").write_text(json.dumps(res, indent=1))
    else:
        B = train(a.obs, a.out, protocol=a.protocol)
        res = report(B, a.obs, df, "val")
        (a.out / "report_val.json").write_text(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
