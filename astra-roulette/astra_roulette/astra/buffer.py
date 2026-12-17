"""Sliding video buffer for Astra's client-side video reads.

Only the wheel region is kept (cropped and downscaled JPEGs with content timestamps), so
nothing else on screen can ever be transmitted. Frames repeated by the capture are skipped.
"""
from __future__ import annotations

import base64
from collections import deque

import cv2
import numpy as np


class SlidingVideoBuffer:
    def __init__(self, seconds: float = 12.0, max_side: int = 768, jpeg_quality: int = 80, video_id: str = "wheel_live"):
        self.seconds, self.max_side, self.q, self.video_id = seconds, max_side, jpeg_quality, video_id
        self.frames: deque = deque()  # (t, jpeg bytes)
        self.size = (0, 0)
        self.fps = 0.0

    def push(self, frame_bgr: np.ndarray, t: float, box: tuple | None = None) -> None:
        """box = (y0, y1, x0, x1) of the wheel in the frame."""
        if box is not None:
            y0, y1, x0, x1 = box
            frame_bgr = frame_bgr[y0:y1, x0:x1]
        h, w = frame_bgr.shape[:2]
        k = self.max_side / max(h, w)
        if k < 1:
            frame_bgr = cv2.resize(frame_bgr, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", frame_bgr, [cv2.IMWRITE_JPEG_QUALITY, self.q])
        if not ok:
            return
        self.size = (frame_bgr.shape[1], frame_bgr.shape[0])
        self.frames.append((t, buf.tobytes()))
        while self.frames and self.frames[0][0] < t - self.seconds:
            self.frames.popleft()
        if len(self.frames) > 5:
            self.fps = (len(self.frames) - 1) / max(self.frames[-1][0] - self.frames[0][0], 1e-6)

    def snapshot(self) -> "VideoSegment":
        return VideoSegment(self.video_id, list(self.frames), self.size, self.fps)


class VideoSegment:
    """Immutable copy handed to Astra: times are re-based to the start of the segment."""

    def __init__(self, video_id, frames, size, fps):
        self.video_id, self.frames, self.size, self.fps = video_id, frames, size, fps
        self.t0 = frames[0][0] if frames else 0.0
        self.t1 = frames[-1][0] if frames else 0.0

    def metadata(self) -> dict:
        return {"duration_seconds": round(self.t1 - self.t0, 3), "width": self.size[0], "height": self.size[1],
                "source_fps": round(self.fps, 2), "has_audio": False}

    def read(self, start, end, fps, size=None, crop=None, max_frames: int = 48) -> list:
        end = (self.t1 - self.t0) if end is None else end
        fps = max(0.1, min(float(fps or 2), self.fps or 25))
        out, next_t = [], float(start or 0.0)
        for t, jpg in self.frames:
            rel = t - self.t0
            if rel < next_t - 1e-6 or rel >= end:
                continue
            data = jpg
            if size or crop:
                img = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
                if crop:
                    x, y, w, h = (int(crop.get(k, 0)) for k in ("x", "y", "width", "height"))
                    img = img[y:y + h, x:x + w]
                if size:
                    img = cv2.resize(img, (int(size["width"]), int(size["height"])), interpolation=cv2.INTER_AREA)
                data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, self.q if hasattr(self, "q") else 80])[1].tobytes()
            out.append({"timestamp_seconds": round(rel, 3), "image_url": "data:image/jpeg;base64," + base64.b64encode(data).decode()})
            next_t = rel + 1.0 / fps
            if len(out) >= max_frames:
                break
        return out
