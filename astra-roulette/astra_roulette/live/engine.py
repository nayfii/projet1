"""Fast Local Engine: frames in, tracked state + phase + predictions out. Strictly causal.

Latency is measured per stage on every frame (decode/capture stages are reported by the
frame source). The engine never waits for the Astra engine.
"""
from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field

import numpy as np

from ..physics.kinematics import F
from ..vision.calibrate import Calibration
from ..vision.tracker import FrameTracker, Observation
from ..wheel import WHEEL_ORDER
from .predictor import DynamicPredictor, Prediction
from .store import Store

EXIT_CONFIRM_FRAMES = 4  # consecutive unique frames with the ball seen on the rotor (0.16 s at 25 fps)
LOCK_AFTER_S = (1.0, 2.0, 3.0, 4.0, 5.0)
PHASES = ("waiting", "stable_rotation", "deceleration", "track_exit", "bounces", "at_rest")


class LatencyStats:
    def __init__(self, maxlen: int = 5000):
        self.buf: dict[str, deque] = {}
        self.maxlen = maxlen

    def add(self, stage: str, ms: float) -> None:
        self.buf.setdefault(stage, deque(maxlen=self.maxlen)).append(ms)

    def last(self, stage: str) -> float:
        return self.buf[stage][-1] if self.buf.get(stage) else 0.0

    def summary(self) -> dict:
        out = {}
        for k, v in self.buf.items():
            a = np.asarray(v)
            if len(a):
                out[k] = {"median": float(np.median(a)), "p95": float(np.percentile(a, 95)),
                          "p99": float(np.percentile(a, 99)), "max": float(a.max()), "n": int(len(a))}
        return out


@dataclass
class EngineState:
    phase: str = "waiting"
    spin_id: int | None = None
    spin_started_t: float | None = None
    exit_t: float | None = None
    result_number: int | None = None
    result_t: float | None = None
    last_prediction: Prediction | None = None
    frozen_prediction: Prediction | None = None  # last forecast made before the ball left the track
    frames: int = 0
    unique_frames: int = 0
    dropped_frames: int = 0
    capture_fps: float = 0.0
    native_fps: float = 0.0
    registration_changes: int = 0
    events: list = field(default_factory=list)
    # early protocol: forecast locked after N seconds of observation of the current spin (never rewritten)
    locks: dict = field(default_factory=dict)
    time_origin: str = "first_detection_launch_unknown"


class LocalEngine:
    def __init__(self, calib: Calibration, predictor: DynamicPredictor | None, store: Store | None = None,
                 session_id: int | None = None, native_fps: float | None = None, predict_every: int = 2,
                 buffer_s: float = 30.0):
        self.calib, self.predictor, self.store, self.session_id = calib, predictor, store, session_id
        self.tracker = FrameTracker(calib, native_fps=native_fps)
        self.obs: deque = deque()  # rows of the current spin only
        self.buffer_s, self.predict_every = buffer_s, predict_every
        self.state = EngineState()
        self.lat = LatencyStats()
        self._times: deque = deque(maxlen=120)  # (t_capture, duplicate)
        self._last_capture_t = None
        self._on_track_run = 0
        self._exit_run = 0
        self._back_run = 0
        self._rest_pocket, self._rest_run = -1, 0
        self._since_pred = 0
        self._idle_since = None

    # ------------------------------------------------------------------------------------
    def _event(self, t: float, name: str, **kw) -> None:
        self.state.events.append({"t": t, "event": name, **kw})
        self.state.events = self.state.events[-50:]

    def _new_spin(self, t: float) -> None:
        st = self.state
        st.spin_started_t, st.exit_t, st.result_number, st.result_t = t, None, None, None
        st.last_prediction = st.frozen_prediction = None
        st.locks = {}
        self.obs.clear()
        self._exit_run = self._rest_run = self._back_run = 0
        self._rest_pocket = -1
        if self.store is not None and self.session_id is not None:
            st.spin_id = self.store.spin(self.session_id, t)
        self._event(t, "spin_started")

    def process(self, frame_bgr: np.ndarray, t_capture: float, stage_ms: dict | None = None) -> dict:
        t0 = time.perf_counter()
        st = self.state
        for k, v in (stage_ms or {}).items():
            self.lat.add(k, v)
        # frame accounting: capture rate vs native (unique-content) rate, dropped frames
        if self._last_capture_t is not None:
            gap = t_capture - self._last_capture_t
            med = np.median(np.diff([x[0] for x in self._times])) if len(self._times) > 10 else None
            if med and gap > 1.7 * med:
                st.dropped_frames += int(round(gap / med)) - 1
        self._last_capture_t = t_capture
        ob: Observation = self.tracker.process(frame_bgr, t_capture)
        self.lat.add("vision", ob.cv_ms)
        self._times.append((t_capture, ob.duplicate))
        st.frames += 1
        st.unique_frames += not ob.duplicate
        if len(self._times) > 10:
            span = self._times[-1][0] - self._times[0][0]
            if span > 0:
                st.capture_fps = (len(self._times) - 1) / span
                st.native_fps = sum(1 for x in self._times if not x[1]) / span
        if self.tracker.registration_changes != st.registration_changes:
            st.registration_changes = self.tracker.registration_changes
            self._event(ob.t, "scene_recalibrated", registration=[round(float(v), 4) for v in self.tracker.registration])

        pred_ms = 0.0
        if not ob.duplicate:
            self._advance_phase(ob)
            if st.phase != "waiting":
                self.obs.append(ob.as_row())
                while self.obs and self.obs[0][F["t"]] < ob.t - self.buffer_s:
                    self.obs.popleft()
            due = [n for n in LOCK_AFTER_S if n not in st.locks and st.spin_started_t is not None and ob.t - st.spin_started_t >= n]
            if due and st.phase not in ("stable_rotation", "deceleration") and st.phase != "waiting":
                for n in due:  # too late: the ball had already left the track
                    st.locks[n] = {"after_s": n, "available": False, "reason": "ball already off the track", "content_t": ob.t,
                                   "locked_ns": time.perf_counter_ns()}
            if st.phase in ("stable_rotation", "deceleration") and self.predictor is not None:
                self._since_pred += 1
                if self._since_pred >= self.predict_every or due:
                    self._since_pred = 0
                    tp = time.perf_counter()
                    pr = self.predictor.predict(np.asarray(self.obs, np.float32), ob.t)
                    pred_ms = (time.perf_counter() - tp) * 1e3
                    self.lat.add("prediction", pred_ms)
                    st.last_prediction = pr
                    if not pr.abstained or st.frozen_prediction is None:
                        st.frozen_prediction = pr
                    if not np.isnan(pr.time_to_exit_s):
                        st.phase = "deceleration" if pr.time_to_exit_s < 2.0 else "stable_rotation"
                    if self.store is not None and st.spin_id is not None:
                        self.store.prediction(st.spin_id, pr, (time.perf_counter() - t0) * 1e3)
                    for n in due:
                        st.locks[n] = {"after_s": n, "available": True, "abstained": pr.abstained, "top": pr.top[:10],
                                       "probs": [round(float(v), 5) for v in pr.probs], "content_t": ob.t,
                                       "sector5": pr.sector.get(5), "locked_ns": time.perf_counter_ns(),
                                       "compute_ms": (time.perf_counter() - t0) * 1e3}
                        self._event(ob.t, "locked", after_s=n)
                        if self.store is not None and st.spin_id is not None:
                            self.store.prediction(st.spin_id, pr, (time.perf_counter() - t0) * 1e3, source=f"lock_{n:g}s")
        self.lat.add("local_total", (time.perf_counter() - t0) * 1e3)
        return self.snapshot(ob)

    def _advance_phase(self, ob: Observation) -> None:
        st = self.state
        if ob.ball_zone == 1:
            self._on_track_run += 1
            self._idle_since = None
        elif ob.ball_zone == 0:
            self._on_track_run = max(0, self._on_track_run - 0)  # gaps (ball out of frame) are normal
        if st.phase in ("waiting", "at_rest"):
            if ob.ball_zone == 1:
                if self._on_track_run >= 5:
                    self._new_spin(ob.t)
                    st.phase = "stable_rotation"
            else:
                self._on_track_run = 0 if ob.ball_zone != 0 else self._on_track_run
            return
        if st.phase in ("stable_rotation", "deceleration"):
            if ob.ball_zone == 2:
                self._exit_run += 1
                if self._exit_run >= EXIT_CONFIRM_FRAMES:
                    st.phase, st.exit_t = "track_exit", ob.t
                    self._back_run = 0
                    self._event(ob.t, "track_exit")
                    if self.store is not None and st.spin_id is not None:
                        self.store.spin_event(st.spin_id, exit_t=ob.t)
            elif ob.ball_zone == 1:
                self._exit_run = 0
            elif ob.ball_zone == 3:
                st.phase, st.exit_t = "bounces", ob.t
        if st.phase == "track_exit":
            # a false alarm (reflection read as "ball on the rotor"): the ball is seen circling again
            self._back_run = self._back_run + 1 if ob.ball_zone == 1 else (0 if ob.ball_zone in (2, 3) else self._back_run)
            if self._back_run >= 3:
                st.phase, st.exit_t, self._exit_run, self._back_run = "deceleration", None, 0, 0
                self._event(ob.t, "track_exit_retracted")
                return
        if st.phase in ("track_exit", "bounces"):
            if ob.ball_zone == 3 and ob.ball_pocket >= 0 and ob.pocket_score > 0.45:
                st.phase = "bounces"
                if ob.ball_pocket == self._rest_pocket:
                    self._rest_run += 1
                else:
                    self._rest_pocket, self._rest_run = ob.ball_pocket, 1
                if self._rest_run >= 15:  # 0.6 s in the same pocket at 25 fps
                    st.phase, st.result_t = "at_rest", ob.t
                    st.result_number = WHEEL_ORDER[self._rest_pocket]
                    self._on_track_run = 0
                    self._event(ob.t, "result", number=st.result_number)
                    if self.store is not None and st.spin_id is not None:
                        self.store.spin_event(st.spin_id, rest_t=ob.t, result_number=st.result_number)
            # give up on a spin whose ball is lost for long (camera cut, stream change)
            if ob.ball_zone == 0:
                self._idle_since = self._idle_since or ob.t
                if ob.t - self._idle_since > 12.0:
                    st.phase = "waiting"
                    self._on_track_run = 0
                    self._event(ob.t, "spin_abandoned")
            else:
                self._idle_since = None

    def snapshot(self, ob: Observation) -> dict:
        st = self.state
        pr = st.last_prediction if st.phase in ("stable_rotation", "deceleration") else st.frozen_prediction
        return {
            "t": ob.t, "t_capture": ob.t_capture, "phase": st.phase, "duplicate": ob.duplicate,
            "observation": {  # measured values (real data)
                "zero_deg": None if np.isnan(ob.zero_deg) else ob.zero_deg,
                "ball_zone": ob.ball_zone,
                "ball_deg": None if np.isnan(ob.ball_deg) else ob.ball_deg,
                "ball_xy": None if np.isnan(ob.ball_x) else [ob.ball_x, ob.ball_y],
                "ball_pocket_number": WHEEL_ORDER[ob.ball_pocket] if ob.ball_pocket >= 0 else None,
            },
            "prediction": None if pr is None else {  # estimates
                "t": pr.t, "age_s": ob.t - pr.t, "abstained": pr.abstained, "reason": pr.reason, "model": pr.model,
                "probs": pr.probs, "top": pr.top[:10], "sector": pr.sector, "arc_deg": pr.arc_deg,
                "time_to_exit_s": None if np.isnan(pr.time_to_exit_s) else pr.time_to_exit_s,
                "entropy_bits": pr.entropy_bits, "quality": pr.quality,
                "frozen": st.phase not in ("stable_rotation", "deceleration"),
            },
            "result_number": st.result_number,
            "spin": {"started_t": st.spin_started_t, "elapsed_s": None if st.spin_started_t is None else ob.t - st.spin_started_t,
                     "time_origin": st.time_origin, "id": st.spin_id},
            "locks": [st.locks[n] for n in sorted(st.locks)],
            "stats": {"frames": st.frames, "unique_frames": st.unique_frames, "dropped_frames": st.dropped_frames,
                      "capture_fps": st.capture_fps, "native_fps": st.native_fps,
                      "scene_recalibrations": st.registration_changes},
            "events": st.events[-5:],
        }
