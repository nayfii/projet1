"""Local backend (FastAPI + WebSocket). Binds to 127.0.0.1 only.

  WS /ws/live    frames captured by the desktop UI (binary: 8-byte float64 capture time in ms
                 + JPEG) -> JSON state after each processed frame. Newest frame wins: if the
                 engine is busy, older queued frames are dropped and counted.
  WS /ws/replay  Replay-as-Live of a dataset spin (simulation), same JSON + preview frames.
  GET /api/...   status, reports, model versions, experiment export.

Environment: ASTRA_DATA (dataset root), ASTRA_ARTIFACTS (calibration.npz, bundle.pkl, reports),
ASTRA_DB (SQLite path), OPENAI_API_KEY (only read by the Astra engine, never sent to the UI).
"""
from __future__ import annotations

import asyncio
import base64
import csv
import io
import json
import os
import struct
import time
from pathlib import Path

import cv2
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from .. import __version__
from ..astra.buffer import SlidingVideoBuffer
from ..astra.client import AstraClient
from ..astra.engine import AstraEngine, apply_supervision
from ..dataset.split import SpinKey, split_of
from ..live.engine import LocalEngine
from ..live.predictor import DynamicPredictor
from ..live.replay import CONDITIONS, ReplaySource
from ..live.store import Store
from ..vision.calibrate import Calibration
from ..wheel import WHEEL_ORDER

ROOT = Path(__file__).resolve().parents[2]
ART = Path(os.environ.get("ASTRA_ARTIFACTS", ROOT / "artifacts"))
DATA = Path(os.environ.get("ASTRA_DATA", ROOT / "data"))
UI_DIST = ROOT / "ui" / "dist"

app = FastAPI(title="ASTRA Live Roulette Intelligence", version=__version__)
_state: dict = {}


def ctx() -> dict:
    if not _state:
        _state["calib"] = Calibration.load(ART / "calibration.npz") if (ART / "calibration.npz").exists() else None
        _state["predictor"] = DynamicPredictor.load(ART / "bundle.pkl") if (ART / "bundle.pkl").exists() else None
        _state["store"] = Store(os.environ.get("ASTRA_DB", str(ART / "experiments.sqlite")) if ART.exists() else ":memory:")
        _state["astra"] = None
        _state["astra_consent"] = False
    return _state


def astra_engine() -> AstraEngine | None:
    c = ctx()
    if c["astra"] is None and c["astra_consent"] and os.environ.get("OPENAI_API_KEY"):
        c["astra"] = AstraEngine(AstraClient(), store=c["store"], allow_upload=True)
    return c["astra"]


def _report(name: str):
    p = ART / name
    return json.loads(p.read_text()) if p.exists() else None


@app.get("/api/status")
def status():
    c = ctx()
    a = c["astra"]
    return {
        "version": __version__, "calibrated": c["calib"] is not None, "model_loaded": c["predictor"] is not None,
        "primary_model": c["predictor"].model if c["predictor"] else None,
        "calibration_stats": c["calib"].stats if c["calib"] else None,
        "dataset_available": DATA.exists(), "conditions": list(CONDITIONS),
        "astra": {"api_key_configured": bool(os.environ.get("OPENAI_API_KEY")), "consent": c["astra_consent"],
                  "status": a.status if a else ("waiting for consent" if not c["astra_consent"] else "no API key"),
                  "model": "gpt-6.3-astra"},
    }


@app.post("/api/astra/consent")
def consent(body: dict):
    """Explicit user authorisation to send wheel-region frames and measurements to OpenAI."""
    c = ctx()
    c["astra_consent"] = bool(body.get("allow"))
    if not c["astra_consent"] and c["astra"] is not None:
        c["astra"].allow_upload = False
    elif c["astra"] is not None:
        c["astra"].allow_upload = True
    return {"consent": c["astra_consent"]}


@app.get("/api/astra/history")
def astra_history():
    a = ctx()["astra"]
    if a is None:
        return []
    return [{"spin_id": h.spin_id, "content_t": h.content_t, "latency_s": h.result.latency_s, "stale": h.stale,
             "error": h.result.error, "rounds": h.result.rounds, "tool_calls": h.result.tool_calls,
             "video_reads": h.result.video_reads, "usage": h.result.usage, "output": h.result.output} for h in a.history]


@app.get("/api/research/reports")
def reports():
    return {"validation": _report("report_val.json"), "test": _report("report_test.json"),
            "replay": _report("report_replay.json"), "astra_comparison": _report("report_astra.json"),
            "history": _report("history.json")}


@app.get("/api/spins")
def list_spins(split: str = "val", limit: int = 60):
    out = []
    for s, n in ((1, 438), (2, 430), (3, 326), (4, 509)):
        for i in range(1, n + 1):
            k = SpinKey(s, i)
            if split_of(k) == split and k.input_path(DATA).exists():
                out.append(k.name)
    return out[:limit]


@app.get("/api/experiments")
def experiments(limit: int = 200):
    st: Store = ctx()["store"]
    return st.rows(
        "SELECT s.id, s.session_id, se.kind, se.source, s.started_t, s.exit_t, s.rest_t, s.result_number,"
        " (SELECT COUNT(*) FROM predictions p WHERE p.spin_id = s.id) AS n_predictions,"
        " (SELECT top FROM predictions p WHERE p.spin_id = s.id AND p.abstained = 0 ORDER BY p.id DESC LIMIT 1) AS last_top"
        " FROM spins s JOIN sessions se ON se.id = s.session_id ORDER BY s.id DESC LIMIT ?", (limit,))


@app.get("/api/export.csv")
def export_csv():
    st: Store = ctx()["store"]
    rows = st.rows("SELECT p.*, s.result_number, s.result_written_at, s.exit_t FROM predictions p JOIN spins s ON s.id = p.spin_id ORDER BY p.id")
    buf = io.StringIO()
    if rows:
        w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    return PlainTextResponse(buf.getvalue(), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=astra_experiments.csv"})


class Session:
    """One capture or replay session: engine + Astra hook + snapshot enrichment."""

    def __init__(self, kind: str, source: str, native_fps: float | None):
        c = ctx()
        if c["calib"] is None:
            raise RuntimeError("no calibration available")
        self.store: Store = c["store"]
        self.sid = self.store.session(source, kind, {"native_fps": native_fps})
        self.engine = LocalEngine(c["calib"], c["predictor"], self.store, self.sid, native_fps=native_fps)
        self.buffer = SlidingVideoBuffer()
        self.kind = kind
        self._astra_spin = None

    def step(self, frame: np.ndarray, t_capture: float, stage_ms: dict) -> dict:
        snap = self.engine.process(frame, t_capture, stage_ms)
        eng, st = self.engine, self.engine.state
        if not snap["duplicate"] and getattr(eng.tracker, "ring_box", None):
            self.buffer.push(frame, snap["t"], eng.tracker.ring_box)
        astra = astra_engine()
        info = {"status": status()["astra"]["status"], "supervised": False, "action": None}
        if astra is not None:
            # one deep audit per spin, once enough of the spin has been seen; never blocks
            if (st.phase in ("stable_rotation", "deceleration") and st.spin_id != self._astra_spin
                    and st.spin_started_t is not None and snap["t"] - st.spin_started_t > 1.5):
                if astra.submit(st.spin_id, snap["t"], list(eng.obs), st.last_prediction, self.buffer.snapshot(),
                                _report("report_val.json") and {"available": True}, eng.lat.summary()):
                    self._astra_spin = st.spin_id
            adv = astra.advice_for(st.spin_id, st.phase)
            info["status"] = astra.status
            if adv is not None and snap["prediction"] is not None and not snap["prediction"]["frozen"]:
                probs, abst = apply_supervision(np.array(snap["prediction"]["probs"]), adv.action)
                order = np.argsort(-probs, kind="stable")
                snap["prediction_supervised"] = {"probs": [float(p) for p in probs], "abstained": abst or snap["prediction"]["abstained"],
                                                 "top": [WHEEL_ORDER[i] for i in order[:10]], "action": adv.action,
                                                 "advice_age_s": snap["t"] - adv.content_t}
                info.update(supervised=True, action=adv.action)
                eng.lat.add("astra_api", adv.result.latency_s * 1e3)
        snap["astra"] = info
        snap["latency_ms"] = eng.lat.summary()
        snap["kind"] = self.kind  # "live" = real capture, "replay" = simulation
        reg = eng.tracker.registration
        if reg is not None:
            ring = eng.tracker.ring
            snap["geometry"] = {"cx": ring.cx, "cy": ring.cy, "ax": ring.ax, "ay": ring.ay,
                                "frame": [frame.shape[1], frame.shape[0]]}
        return snap


@app.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await ws.accept()
    loop = asyncio.get_running_loop()
    session: Session | None = None
    paused = False
    latest: dict = {"msg": None, "skipped": 0}
    wake = asyncio.Event()

    async def reader():
        nonlocal session, paused
        try:
            while True:
                m = await ws.receive()
                if m.get("type") == "websocket.disconnect":
                    break
                if m.get("text"):
                    cmd = json.loads(m["text"])
                    if cmd.get("type") == "start":
                        session = Session("live", cmd.get("source", "screen"), cmd.get("native_fps"))
                        paused = False
                        await ws.send_text(json.dumps({"type": "started", "session_id": session.sid}))
                    elif cmd.get("type") == "pause":
                        paused = bool(cmd.get("paused", True))
                    elif cmd.get("type") == "stop":
                        session = None
                elif m.get("bytes") and session is not None and not paused:
                    if latest["msg"] is not None:
                        latest["skipped"] += 1  # backpressure: keep only the newest frame
                    latest["msg"] = (m["bytes"], time.perf_counter())
                    wake.set()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            latest["msg"] = "closed"
            wake.set()

    task = asyncio.create_task(reader())
    try:
        while True:
            await wake.wait()
            wake.clear()
            msg = latest["msg"]
            if msg == "closed":
                break
            if msg is None or session is None:
                continue
            latest["msg"] = None
            data, t_recv = msg
            (t_ms,) = struct.unpack("<d", data[:8])
            t0 = time.perf_counter()
            frame = cv2.imdecode(np.frombuffer(data, np.uint8, offset=8), cv2.IMREAD_COLOR)
            if frame is None:
                continue
            stage = {"queue": (t0 - t_recv) * 1e3, "decode": (time.perf_counter() - t0) * 1e3}
            sess = session
            snap = await loop.run_in_executor(None, sess.step, frame, t_ms / 1e3, stage)
            snap["type"] = "state"
            snap["capture_ms"] = t_ms
            snap["skipped_by_backpressure"] = latest["skipped"]
            await ws.send_text(json.dumps(snap))
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        task.cancel()


@app.websocket("/ws/replay")
async def ws_replay(ws: WebSocket):
    """Simulation: replays a dataset spin at real speed through the same engine."""
    await ws.accept()
    loop = asyncio.get_running_loop()
    try:
        cmd = json.loads(await ws.receive_text())
        st, idx = cmd["spin"].split("_")
        key = SpinKey(int(st[1:]), int(idx))
        cond = CONDITIONS.get(cmd.get("condition", "ideal"), CONDITIONS["ideal"])
        session = Session("replay", f"{key.name}:{cond.name}", None)
        src = iter(ReplaySource([key.input_path(DATA), key.output_path(DATA)], cond, realtime=False))
        wall0, n = time.perf_counter(), 0
        while True:
            fr = await loop.run_in_executor(None, next, src, None)
            if fr is None:
                break
            wait = fr.t_arrival - (time.perf_counter() - wall0)  # real-time pacing
            if wait > 0:
                await asyncio.sleep(wait)
            snap = await loop.run_in_executor(None, session.step, fr.frame, fr.t_arrival, {"decode": fr.decode_ms})
            snap["type"], snap["t_source"] = "state", fr.t_source
            n += 1
            if n % 2 == 0:  # preview at half rate, downscaled
                small = cv2.resize(fr.frame, (640, int(640 * fr.frame.shape[0] / fr.frame.shape[1])))
                snap["preview"] = base64.b64encode(cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 60])[1]).decode()
            await ws.send_text(json.dumps(snap))
        await ws.send_text(json.dumps({"type": "ended"}))
    except (WebSocketDisconnect, RuntimeError):
        pass


from .lab_routes import build_router  # noqa: E402

app.include_router(build_router(ctx, ART, DATA))


if UI_DIST.exists():
    app.mount("/assets", StaticFiles(directory=UI_DIST / "assets"), name="assets")

    @app.get("/")
    def index():
        return FileResponse(UI_DIST / "index.html")
else:
    @app.get("/")
    def index_missing():
        return JSONResponse({"error": "UI not built. Run: cd ui && npm install && npm run build"}, status_code=503)
