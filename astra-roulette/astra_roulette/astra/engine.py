"""Astra Deep Intelligence Engine (engine B).

Runs in its own thread; the local engine never waits for it. Astra can query the internal
scientific tools and look at the buffered video, and returns a structured audit. It is never
asked for - and its schema cannot carry - a measurement or a probability: its only lever on
the forecast is a supervision decision (trust / widen uncertainty / abstain) that is applied
to the local distribution (model E).

Staleness rule: every request is stamped with (spin id, content time). An answer is applied
only if the same spin is still before track exit; otherwise it is logged as stale and ignored.
"""
from __future__ import annotations

import queue
import threading
import time
from dataclasses import dataclass

import numpy as np

from ..physics.kinematics import F, robust_polyfit, state_at, unwrap_gappy
from ..wheel import N_POCKETS
from .client import AstraClient, AstraResult

INSTRUCTIONS = """You are the scientific supervisor of a roulette video-analysis experiment (university research,
no betting). A local engine tracks the ball and rotor and produces a probability forecast.
Your job: audit its measurements and assumptions using the tools and the video segment.
Rules:
- Never state a physical measurement or a probability that does not come from a tool result or
  from what you can verify in the video frames. If something cannot be observed, say so.
- Use tools to request complementary analyses before concluding. Challenge the local hypotheses.
- Timestamps in the video are seconds from the start of the provided segment.
- Your supervision decision may only: trust the local forecast, widen its uncertainty, or abstain."""

AUDIT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["scene_understanding", "observations", "anomalies", "hypotheses", "measurement_audit",
                 "limits", "recommendations", "supervision"],
    "properties": {
        "scene_understanding": {"type": "string"},
        "observations": {"type": "array", "items": {"type": "string"}},
        "anomalies": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["description", "evidence", "severity"],
            "properties": {"description": {"type": "string"}, "evidence": {"type": "string"},
                           "severity": {"type": "string", "enum": ["low", "medium", "high"]}}}},
        "hypotheses": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["statement", "how_to_test"],
            "properties": {"statement": {"type": "string"}, "how_to_test": {"type": "string"}}}},
        "measurement_audit": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["quantity", "source_tool", "verdict", "comment"],
            "properties": {"quantity": {"type": "string"}, "source_tool": {"type": "string"},
                           "verdict": {"type": "string", "enum": ["consistent", "doubtful", "inconsistent", "not_verifiable"]},
                           "comment": {"type": "string"}}}},
        "limits": {"type": "array", "items": {"type": "string"}},
        "recommendations": {"type": "array", "items": {"type": "string"}},
        "supervision": {"type": "object", "additionalProperties": False, "required": ["action", "reason"],
                        "properties": {"action": {"type": "string", "enum": ["trust_local", "widen_uncertainty", "abstain"]},
                                       "reason": {"type": "string"}}},
    },
}

WIDEN_MIX = 0.5  # fixed blend with uniform when Astra asks to widen; not chosen by the model


def _fn(name, description, properties=None, required=None):
    return {"type": "function", "name": name, "description": description, "strict": True,
            "parameters": {"type": "object", "properties": properties or {}, "required": required or [],
                           "additionalProperties": False}}


def build_tools(obs: np.ndarray, T: float, prediction, model_report: dict | None, latency: dict | None) -> dict:
    """Internal scientific tools over a frozen copy of the causal observations (t <= T)."""
    o = obs[obs[:, F["duplicate"]] == 0]

    def kinematic_state(args):
        st = state_at(obs, T, window=float(args["window_s"]))
        return {k: (None if isinstance(v, float) and np.isnan(v) else v) for k, v in st.__dict__.items()}

    def trajectory(args):
        m = (o[:, F["ball_zone"]] > 0) if args["object"] == "ball" else ~np.isnan(o[:, F["zero_deg"]])
        col = F["ball_deg"] if args["object"] == "ball" else F["zero_deg"]
        step = max(1, int(m.sum() // 60))
        rows = o[m][::step]
        return {"unit": "degrees, clockwise on screen, lab frame", "n_measured": int(m.sum()),
                "samples": [{"t": round(float(r[F["t"]]), 3), "angle": round(float(r[col]), 2),
                             "zone": int(r[F["ball_zone"]])} for r in rows]}

    def alternative_fit(args):
        m = (o[:, F["ball_zone"]] == 1) & (o[:, F["t"]] > T - float(args["window_s"]))
        if m.sum() < 8:
            return {"error": "not enough ball measurements in this window"}
        t = o[m, F["t"]]
        th = unwrap_gappy(t, o[m, F["ball_deg"]])
        c, sd, n = robust_polyfit(t - T, th, int(args["degree"]))
        return {"degree": int(args["degree"]), "n_used": n, "residual_sd_deg": sd,
                "angle_at_T_deg": float(c[-1] % 360), "speed_at_T_deg_s": float(c[-2]),
                "accel_deg_s2": float(2 * c[-3]) if len(c) >= 3 else None}

    def local_prediction(_):
        if prediction is None:
            return {"available": False}
        return {"available": True, "abstained": prediction.abstained, "model": prediction.model,
                "top10_numbers": prediction.top[:10], "sector_mass": {str(k): v for k, v in prediction.sector.items()},
                "entropy_bits": prediction.entropy_bits, "max_entropy_bits": float(np.log2(N_POCKETS)),
                "time_to_exit_s": prediction.time_to_exit_s, "quality": prediction.quality}

    def validation_report(_):
        return model_report or {"available": False}

    def latency_stats(_):
        return latency or {}

    def frame_statistics(_):
        t = o[:, F["t"]]
        gaps = np.diff(t) if len(t) > 1 else np.array([0.0])
        return {"unique_frames": int(len(o)), "duplicates": int((obs[:, F["duplicate"]] == 1).sum()),
                "median_frame_interval_s": float(np.median(gaps)), "max_gap_s": float(gaps.max()),
                "ball_visible_fraction": float((o[:, F["ball_zone"]] > 0).mean()) if len(o) else 0.0}

    num = {"type": "number"}
    return {
        "get_kinematic_state": (_fn("get_kinematic_state", "Fitted ball and rotor state at the current time.",
                                    {"window_s": num}, ["window_s"]), kinematic_state),
        "get_trajectory": (_fn("get_trajectory", "Measured angles over time (downsampled).",
                               {"object": {"type": "string", "enum": ["ball", "rotor_zero"]}}, ["object"]), trajectory),
        "run_alternative_fit": (_fn("run_alternative_fit", "Re-fit the ball angle with another window and polynomial degree.",
                                    {"window_s": num, "degree": {"type": "integer", "enum": [1, 2, 3]}}, ["window_s", "degree"]),
                                alternative_fit),
        "get_local_prediction": (_fn("get_local_prediction", "Current forecast of the local engine."), local_prediction),
        "get_validation_report": (_fn("get_validation_report", "Measured validation performance of the local models."), validation_report),
        "get_latency_stats": (_fn("get_latency_stats", "Measured processing latencies."), latency_stats),
        "get_frame_statistics": (_fn("get_frame_statistics", "Capture statistics: duplicates, gaps, ball visibility."), frame_statistics),
    }


def apply_supervision(probs: np.ndarray, action: str) -> tuple[np.ndarray, bool]:
    """Model E: Astra's decision applied to the local distribution. Returns (probs, abstained)."""
    p = np.asarray(probs, float)
    if action == "abstain":
        return np.full(N_POCKETS, 1.0 / N_POCKETS), True
    if action == "widen_uncertainty":
        return (1 - WIDEN_MIX) * p + WIDEN_MIX / N_POCKETS, False
    return p, False


@dataclass
class AstraAdvice:
    spin_id: int | None
    content_t: float
    requested_at: float
    answered_at: float
    result: AstraResult
    stale: bool = False

    @property
    def action(self) -> str:
        out = self.result.output or {}
        return (out.get("supervision") or {}).get("action", "trust_local")


class AstraEngine:
    def __init__(self, client: AstraClient, store=None, allow_upload: bool = False):
        self.client, self.store, self.allow_upload = client, store, allow_upload
        self.q: queue.Queue = queue.Queue(maxsize=1)
        self.latest: AstraAdvice | None = None
        self.history: list[AstraAdvice] = []
        self.status = "idle" if allow_upload else "disabled (no upload consent)"
        self.busy = False
        self._lock = threading.Lock()
        self._th = threading.Thread(target=self._loop, daemon=True)
        self._th.start()

    def submit(self, spin_id, content_t, obs, prediction, segment, model_report=None, latency=None) -> bool:
        """Non-blocking. Returns False (and does nothing) if consent is missing or Astra is busy."""
        if not self.allow_upload or self.busy or self.q.full():
            return False
        self.q.put_nowait((spin_id, content_t, time.time(), np.array(obs, np.float32, copy=True), prediction, segment,
                           model_report, latency))
        return True

    def _loop(self):
        while True:
            spin_id, content_t, req_at, obs, pred, seg, rep, lat = self.q.get()
            self.busy, self.status = True, "analysing"
            tools = build_tools(obs, content_t, pred, rep, lat)
            text = (f"Audit the current spin. Local content time T={content_t:.2f}s; the video segment covers the last "
                    f"{seg.metadata()['duration_seconds'] if seg else 0}s before T. Verify the tracking against the video, "
                    "check the kinematic fits with the tools, list anomalies and decide the supervision action.")
            res = self.client.run(INSTRUCTIONS, text, AUDIT_SCHEMA, "spin_audit", tools, seg)
            adv = AstraAdvice(spin_id, content_t, req_at, time.time(), res)
            with self._lock:
                self.history.append(adv)
                self.history = self.history[-50:]
                self.latest = adv
            self.busy = False
            self.status = f"error: {res.error}" if res.error else "idle"

    def advice_for(self, spin_id, phase: str) -> AstraAdvice | None:
        """Latest advice if still valid for this spin; stale answers are flagged and ignored."""
        with self._lock:
            adv = self.latest
        if adv is None or adv.result.error or adv.result.output is None:
            return None
        if adv.spin_id != spin_id or phase not in ("stable_rotation", "deceleration"):
            if not adv.stale:
                adv.stale = True
                if self.store is not None:
                    self.store.astra_event(adv.spin_id, adv.requested_at, adv.answered_at, adv.content_t, "audit", True,
                                           {"action": adv.action, "latency_s": adv.result.latency_s})
            return None
        return adv
