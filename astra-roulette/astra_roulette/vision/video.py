"""Frame sources and native-frame-rate handling."""
from __future__ import annotations

from pathlib import Path
from typing import Iterator

import cv2
import numpy as np


def read_frames(path: Path) -> Iterator[tuple[int, float, np.ndarray]]:
    """Yield (index, container timestamp in s, BGR frame)."""
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    i = 0
    while True:
        ok, f = cap.read()
        if not ok:
            break
        yield i, i / fps, f
        i += 1
    cap.release()


class DuplicateDetector:
    """Flags frames that carry no new image content (capture rate > native video rate).

    A repeated frame is NOT a new physical observation and must not be used as one.
    """

    def __init__(self, step: int = 8, thresh: float = 0.6):
        self.step, self.thresh, self.prev = step, thresh, None

    def is_duplicate(self, frame_bgr: np.ndarray) -> bool:
        g = frame_bgr[:: self.step, :: self.step, 1].astype(np.int16)
        dup = self.prev is not None and self.prev.shape == g.shape and float(np.abs(g - self.prev).mean()) < self.thresh
        self.prev = g
        return bool(dup)


class ContentClock:
    """Estimates the time of the *content* of each captured frame.

    When a 25 fps stream is captured at 30 fps, the capture timestamp is late by 0..1 native
    period. If the native period is known we count unique frames and keep that clock within
    [t_capture - period, t_capture] (which also absorbs dropped frames). Purely causal.
    """

    def __init__(self, native_fps: float | None):
        self.period = 1.0 / native_fps if native_fps else None
        self.t = None

    def update(self, t_capture: float, is_duplicate: bool) -> float:
        if self.period is None:
            self.t = t_capture
            return self.t
        if self.t is None:
            self.t = t_capture - self.period / 2
        elif not is_duplicate:
            self.t += self.period
        self.t = min(max(self.t, t_capture - self.period), t_capture)
        return self.t
