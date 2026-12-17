"""Replay as Live: play recorded clips as if they were a live stream.

Frames are produced strictly in order; the consumer can never reach a future frame.
`Degradation` simulates what a real screen capture of a web stream suffers from.

Clocks: `t_source` is the time inside the recording (ground truth), `t_arrival` is when the
frame reaches the analyser (after speed change, network latency and jitter). The engine only
ever sees `t_arrival`.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Iterator

import cv2
import numpy as np


@dataclass
class Degradation:
    name: str = "ideal"
    drop_prob: float = 0.0  # probability that a captured frame is lost
    burst_drop: float = 0.0  # probability per frame of starting a 0.3 s outage
    jpeg_quality: int | None = None  # re-compress every frame (None = untouched)
    scale: float = 1.0  # resolution change (0.5 = half width and height)
    scale_switch_at: float | None = None  # from this source time on, use `scale` (before: 1.0)
    speed: float = 1.0  # playback speed (0.9 = stream running 10 % slow)
    latency_ms: float = 0.0  # constant network + capture delay
    jitter_ms: float = 0.0  # random extra delay per frame (uniform 0..jitter)
    camera_change_at: float | None = None  # from this source time on, zoom/shift the picture
    camera_zoom: float = 1.0
    camera_shift: tuple = (0.0, 0.0)  # fraction of width/height
    seed: int = 0

    def to_dict(self):
        return asdict(self)


CONDITIONS = {
    "ideal": Degradation("ideal"),
    "drop10": Degradation("drop10", drop_prob=0.10),
    "burst": Degradation("burst", burst_drop=0.02),
    "jpeg30": Degradation("jpeg30", jpeg_quality=30),
    "half_res": Degradation("half_res", scale=0.5),
    "res_switch": Degradation("res_switch", scale=0.6, scale_switch_at=1.0),
    "slow10": Degradation("slow10", speed=0.9),
    "latency300": Degradation("latency300", latency_ms=300, jitter_ms=60),
    "camera_change": Degradation("camera_change", camera_change_at=0.8, camera_zoom=0.85, camera_shift=(0.04, -0.03)),
    "realistic": Degradation("realistic", drop_prob=0.03, jpeg_quality=50, scale=0.67, latency_ms=250, jitter_ms=40),
}


@dataclass
class ReplayFrame:
    frame: np.ndarray
    t_source: float
    t_arrival: float
    decode_ms: float


class ReplaySource:
    def __init__(self, paths: list[Path], degradation: Degradation | None = None, realtime: bool = False):
        self.paths, self.d, self.realtime = [Path(p) for p in paths], degradation or Degradation(), realtime
        self.rng = np.random.default_rng(self.d.seed)

    def __iter__(self) -> Iterator[ReplayFrame]:
        d, t_off, outage_until = self.d, 0.0, -1.0
        wall0 = time.perf_counter()
        last_arrival = -1.0
        for path in self.paths:
            cap = cv2.VideoCapture(str(path))
            fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            i = 0
            while True:
                t0 = time.perf_counter()
                ok, f = cap.read()
                if not ok:
                    break
                t_src = t_off + i / fps
                i += 1
                if d.burst_drop and self.rng.random() < d.burst_drop:
                    outage_until = t_src + 0.3
                if t_src < outage_until or (d.drop_prob and self.rng.random() < d.drop_prob):
                    continue
                if d.camera_change_at is not None and t_src >= d.camera_change_at:
                    h, w = f.shape[:2]
                    z = d.camera_zoom
                    M = np.float32([[z, 0, w * (1 - z) / 2 + d.camera_shift[0] * w],
                                    [0, z, h * (1 - z) / 2 + d.camera_shift[1] * h]])
                    f = cv2.warpAffine(f, M, (w, h))
                sc = d.scale if (d.scale_switch_at is None or t_src >= d.scale_switch_at) else 1.0
                if sc != 1.0:
                    f = cv2.resize(f, None, fx=sc, fy=sc, interpolation=cv2.INTER_AREA)
                if d.jpeg_quality is not None:
                    _, buf = cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, d.jpeg_quality])
                    f = cv2.imdecode(buf, cv2.IMREAD_COLOR)
                t_arr = t_src / d.speed + d.latency_ms / 1e3 + (self.rng.random() * d.jitter_ms / 1e3 if d.jitter_ms else 0.0)
                t_arr = max(t_arr, last_arrival + 1e-4)  # frames stay in order
                last_arrival = t_arr
                decode_ms = (time.perf_counter() - t0) * 1e3
                if self.realtime:
                    wait = t_arr - (time.perf_counter() - wall0)
                    if wait > 0:
                        time.sleep(wait)
                yield ReplayFrame(f, t_src, t_arr, decode_ms)
            cap.release()
            t_off += i / fps
