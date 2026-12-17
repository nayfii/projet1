"""User experiments: the researcher's own recordings added to the experimental dataset.

One experiment = an early video (the first seconds of a spin), an optional full video, the
real result typed by the user, and the recording context. Rules:
  * the split (train / val / independent_test) is derived from a salted hash of the SESSION id,
    so every spin of a recording session lands in the same split and can never leak across;
  * the typed result is stored apart from the observations and only joined by the evaluation /
    training tables - the tracker and the predictor never see it;
  * the time origin is the real launch only if the user says the launch is visible; otherwise
    it is recorded as unknown and forecasts are indexed by "seconds since the clip started".
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import numpy as np

from ..physics.kinematics import find_exit
from ..vision.tracker import FrameTracker, Observation
from ..vision.video import read_frames
from ..wheel import INDEX_OF

F = {n: i for i, n in enumerate(Observation.FIELDS)}
SALT = "astra-user-experiments-v1"
SCHEMA = """
CREATE TABLE IF NOT EXISTS user_experiments(id INTEGER PRIMARY KEY, created_at REAL, session_id TEXT, split TEXT,
    early_video TEXT, full_video TEXT, result_number INTEGER, wheel_type TEXT, camera_config TEXT, native_fps REAL,
    launch_visible INTEGER, launch_t_s REAL, metadata TEXT, status TEXT, quality TEXT, obs_path TEXT);
"""


def split_of_session(session_id: str) -> str:
    h = int(hashlib.sha256(f"{SALT}:{session_id}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return "train" if h < 0.70 else "val" if h < 0.85 else "independent_test"


class ExperimentLab:
    def __init__(self, store, root: Path):
        self.store, self.root = store, Path(root)
        self.store.db.executescript(SCHEMA)
        self.root.mkdir(parents=True, exist_ok=True)

    def add(self, early_video: bytes, result_number: int, session_id: str, wheel_type: str = "", camera_config: str = "",
            native_fps: float | None = None, launch_visible: bool = False, launch_t_s: float | None = None,
            metadata: dict | None = None, full_video: bytes | None = None, suffix: str = ".mp4") -> dict:
        if not 0 <= int(result_number) <= 36:
            raise ValueError("result_number must be between 0 and 36")
        if not session_id.strip():
            raise ValueError("session_id is required (it decides the train / validation / test split)")
        cur = self.store.db.execute(
            "INSERT INTO user_experiments(created_at, session_id, split, result_number, wheel_type, camera_config, native_fps,"
            " launch_visible, launch_t_s, metadata, status) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (time.time(), session_id.strip(), split_of_session(session_id.strip()), int(result_number), wheel_type, camera_config,
             native_fps, int(launch_visible), launch_t_s, json.dumps(metadata or {}), "imported"))
        eid = cur.lastrowid
        d = self.root / f"{eid:06d}"
        d.mkdir(parents=True, exist_ok=True)
        (d / f"early{suffix}").write_bytes(early_video)
        full = None
        if full_video:
            (d / f"full{suffix}").write_bytes(full_video)
            full = str(d / f"full{suffix}")
        self.store.db.execute("UPDATE user_experiments SET early_video=?, full_video=? WHERE id=?", (str(d / f"early{suffix}"), full, eid))
        self.store.db.commit()
        return self.get(eid)

    def get(self, eid: int) -> dict:
        return self.store.rows("SELECT * FROM user_experiments WHERE id=?", (eid,))[0]

    def list(self) -> list[dict]:
        return self.store.rows("SELECT * FROM user_experiments ORDER BY id DESC")

    def counts(self) -> dict:
        out = {"total": 0, "train": 0, "val": 0, "independent_test": 0, "analysed": 0, "unusable": 0}
        for r in self.list():
            out["total"] += 1
            out[r["split"]] += 1
            out["analysed"] += r["status"] == "analysed"
            out["unusable"] += r["status"] == "calibration_mismatch"
        return out

    def process(self, eid: int, calib) -> dict:
        """Run the causal tracker over the recording. The result is NOT read here."""
        r = self.get(eid)
        path = r["full_video"] or r["early_video"]
        tr = FrameTracker(calib, native_fps=r["native_fps"])
        rows = [tr.process(f, t).as_row() for _, t, f in read_frames(path)]
        obs = np.array(rows, np.float32) if rows else np.zeros((0, len(F)), np.float32)
        uniq = obs[obs[:, F["duplicate"]] == 0] if len(obs) else obs
        q = {
            "frames": int(len(obs)), "unique_frames": int(len(uniq)),
            "duration_s": float(obs[-1, F["t"]]) if len(obs) else 0.0,
            "zero_seen_share": float(np.mean(~np.isnan(uniq[:, F["zero_deg"]]))) if len(uniq) else 0.0,
            "ball_on_track_share": float(np.mean(uniq[:, F["ball_zone"]] == 1)) if len(uniq) else 0.0,
            "registration": [float(v) for v in (tr.registration or ())],
        }
        t_exit, _ = find_exit(obs) if len(obs) else (float("nan"), float("nan"))
        q["track_exit_seen"] = bool(not np.isnan(t_exit))
        first_ball = uniq[uniq[:, F["ball_zone"]] == 1][:1, F["t"]] if len(uniq) else []
        q["first_ball_t_s"] = float(first_ball[0]) if len(first_ball) else None
        if r["launch_visible"]:
            q["time_origin"] = "launch"
            q["origin_t_s"] = r["launch_t_s"] if r["launch_t_s"] is not None else q["first_ball_t_s"]
        else:
            q["time_origin"], q["origin_t_s"] = "unknown_launch_not_visible", 0.0
        # a wheel / camera that does not match the calibration gives almost no detections
        ok = q["zero_seen_share"] > 0.3 and q["ball_on_track_share"] > 0.1
        status = "analysed" if ok else "calibration_mismatch"
        obs_path = str(Path(r["early_video"]).parent / "obs.npz")
        np.savez_compressed(obs_path, obs=obs, t_exit=t_exit)
        self.store.db.execute("UPDATE user_experiments SET status=?, quality=?, obs_path=? WHERE id=?", (status, json.dumps(q), obs_path, eid))
        self.store.db.commit()
        return self.get(eid)

    def spins(self, splits=("train", "val")) -> list[dict]:
        """Analysed experiments as spin dicts for the sample tables. `independent_test` is only
        returned when asked for explicitly (final evaluation)."""
        out = []
        for r in self.list():
            if r["status"] != "analysed" or r["split"] not in splits:
                continue
            q = json.loads(r["quality"])
            z = np.load(r["obs_path"])
            out.append({"name": f"user_{r['id']}", "split": r["split"], "obs": z["obs"], "pocket": INDEX_OF[r["result_number"]],
                        "share": 1.0, "t_rest": float("nan"), "origin_t_s": q["origin_t_s"] or 0.0, "time_origin": q["time_origin"]})
        return out
