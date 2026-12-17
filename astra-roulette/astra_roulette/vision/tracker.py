"""Causal per-frame tracker: one frame in, one Observation out. No access to future frames."""
from __future__ import annotations

import time
from dataclasses import dataclass

import cv2
import numpy as np

from .calibrate import ROTOR_N_R, ROTOR_N_THETA, ROTOR_RHO, TRACK_MIN_RHO, Calibration
from .detect import bright_blob, green_zero_centroid, red_ring_moments
from .geometry import PolarUnwrapper
from .video import ContentClock, DuplicateDetector
from ..wheel import N_POCKETS

NAN = float("nan")
RIM_RHO = 1.118  # bright metal rim between the numbers and the cone, in ring units


@dataclass
class Observation:
    index: int
    t_capture: float
    t: float  # estimated content time (s)
    duplicate: bool  # True: no new image content -> not a new physical observation
    zero_deg: float = NAN  # rotor: angle of the zero pocket (ring plane)
    ball_zone: int = 0  # 0 none, 1 on track, 2 between track and rotor, 3 on rotor
    ball_deg: float = NAN  # ball angle: track plane in zones 1-2, ring plane in zone 3
    ball_rho: float = NAN  # radius in the same plane as ball_deg
    ball_rel_deg: float = NAN  # zone 3 only: ball angle relative to the zero pocket
    ball_x: float = NAN
    ball_y: float = NAN
    ball_area: float = 0.0
    ball_peak: float = 0.0
    ball_pocket: int = -1  # zone 3 only: pocket index (0 = zero, clockwise) read from the adjacent number
    pocket_score: float = 0.0  # correlation of the local number band with the rotor template
    pocket_frac: float = NAN  # position of the ball inside its pocket, in pockets (-0.5..0.5)
    cv_ms: float = 0.0

    FIELDS = ("index", "t_capture", "t", "duplicate", "zero_deg", "ball_zone", "ball_deg", "ball_rho",
              "ball_rel_deg", "ball_x", "ball_y", "ball_area", "ball_peak", "ball_pocket",
              "pocket_score", "pocket_frac", "cv_ms")

    def as_row(self):
        return [float(getattr(self, f)) for f in self.FIELDS]


class FrameTracker:
    def __init__(self, calib: Calibration, native_fps: float | None = None, auto_register: bool = True):
        self.calib = calib
        self.auto_register = auto_register
        self.clock = ContentClock(native_fps if native_fps is not None else calib.native_fps)
        self.rho_axis = np.linspace(ROTOR_RHO[0], ROTOR_RHO[1], ROTOR_N_R)
        self.pocket_rows = int(round(ROTOR_N_R * (0.90 - ROTOR_RHO[0]) / (ROTOR_RHO[1] - ROTOR_RHO[0])))
        self.pocket_bins = ROTOR_N_THETA // N_POCKETS
        tpl = calib.rotor_template[self.pocket_rows:].astype(np.float32)
        self.half = int(1.5 * self.pocket_bins)
        # number band of the rotor template (rotor frame: zero pocket centred on column 0)
        self.num_template = np.concatenate([tpl[:, -self.half:], tpl, tpl[:, :self.half]], axis=1)
        self.rho_exit = calib.track_rho_exit
        self.registration = None  # (sx, sy, tx, ty): reference framing -> current frames
        self.registration_changes = 0
        self._drift = 0
        self._z_t, self._z_deg, self._z_w = None, NAN, NAN  # last measured zero: time, angle, speed
        self.i = 0
        self.shape = None
        self._left_track, self._last_track_t = False, None

    # scene registration ---------------------------------------------------------------------
    def _estimate_registration(self, frame_bgr: np.ndarray):
        """Coarse framing from the red pockets, then refined on the bright metal rim.

        If the result is compatible with the reference framing we keep the reference
        exactly (the single-frame estimate is noisier than the calibration)."""
        h, w = frame_bgr.shape[:2]
        red = red_ring_moments(frame_bgr, step=max(1, w // 480))
        if red is None:
            return None
        rcx, rcy, rsx, rsy = self.calib.red_ref
        s0 = 0.5 * (red[2] / rsx + red[3] / rsy)
        base = (w / self.calib.frame_w, h / self.calib.frame_h)  # plain resize of the reference
        coarse = (s0, s0, red[0] - s0 * rcx, red[1] - s0 * rcy)
        if (abs(s0 / base[0] - 1) < 0.04 and abs(coarse[2]) < 0.025 * w and abs(coarse[3]) < 0.025 * w
                and abs(base[0] / base[1] - 1) < 0.01):
            return (base[0], base[1], 0.0, 0.0)
        return self._sane(self._refine_on_rim(frame_bgr, coarse), w, h)

    def _sane(self, reg, w, h):
        """A framing is usable only if most of the wheel lies inside the picture."""
        if reg is None or not (0.2 < reg[0] < 5 and 0.2 < reg[1] < 5):
            return None
        ring = self.calib.ring.transformed(*reg)
        x, y = ring.from_polar(1.0, np.arange(0, 360, 10.0))
        inside = (x >= 0) & (x < w) & (y >= 0) & (y < h)
        return reg if inside.mean() >= 0.6 else None

    def _refine_on_rim(self, frame_bgr: np.ndarray, coarse):
        """Maximise brightness along the rotor rim (a thin bright static ellipse)."""
        from scipy.optimize import minimize
        grey = cv2.GaussianBlur(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY), (0, 0), 3.0).astype(np.float32)
        th = np.arange(0, 360, 2.0)
        ref = self.calib.ring

        def cost(p):
            s, tx, ty = p
            x, y = ref.transformed(s, s, tx, ty).from_polar(RIM_RHO, th)
            v = cv2.remap(grey, x.astype(np.float32)[None], y.astype(np.float32)[None], cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_CONSTANT)
            return -float(v.mean())

        best = None
        for ds in (0.97, 1.0, 1.03):  # a few starts: the rim is thin
            r = minimize(cost, [coarse[0] * ds, coarse[2], coarse[3]], method="Nelder-Mead",
                         options={"xatol": 0.05, "fatol": 0.05, "initial_simplex": [
                             [coarse[0] * ds, coarse[2], coarse[3]], [coarse[0] * ds * 1.02, coarse[2], coarse[3]],
                             [coarse[0] * ds, coarse[2] + 8, coarse[3]], [coarse[0] * ds, coarse[2], coarse[3] + 8]]})
            if best is None or r.fun < best.fun:
                best = r
        s, tx, ty = best.x
        return (float(s), float(s), float(tx), float(ty))

    def configure(self, frame_shape, reg) -> None:
        """(Re)build every lookup for a framing: x' = sx*x + tx, y' = sy*y + ty."""
        h, w = frame_shape[:2]
        sx, sy, tx, ty = reg
        self.registration, self.shape, self.scale = reg, (h, w), sx * sy
        self.ring, self.track = self.calib.ring.transformed(*reg), self.calib.track.transformed(*reg)
        M = np.float32([[sx, 0, tx], [0, sy, ty]])
        bg = cv2.warpAffine(self.calib.background, M, (w, h), flags=cv2.INTER_AREA, borderValue=0)
        self.bg16 = bg.astype(np.int16)
        yy, xx = np.mgrid[0:h, 0:w]
        rho_ring, _ = self.ring.to_polar(xx, yy)
        # rows near the frame border of the reference recording carry codec artefacts
        self.track_mask = ((rho_ring > TRACK_MIN_RHO) & (yy < h - max(3, int(10 * sy))) & (yy > 2)).astype(np.uint8)
        ys, xs = np.where(rho_ring < 1.25)
        self.ring_box = (int(ys.min()), int(ys.max()) + 1, int(xs.min()), int(xs.max()) + 1)
        self.unwrap = PolarUnwrapper(self.ring, ROTOR_RHO[0], ROTOR_RHO[1], ROTOR_N_THETA, ROTOR_N_R)
        self.dd = DuplicateDetector(step=max(1, w // 240))

    def _check_registration(self, frame_bgr: np.ndarray) -> None:
        """First frame: register. Later (every 15 frames): re-register if the framing moved
        durably (window resized, camera changed). Result overlays must not trigger it."""
        if self.registration is None or self.shape != frame_bgr.shape[:2]:
            reg = self._estimate_registration(frame_bgr) if self.auto_register else None
            if reg is None or not (0.2 < reg[0] < 5 and 0.2 < reg[1] < 5):
                h, w = frame_bgr.shape[:2]
                reg = (w / self.calib.frame_w, h / self.calib.frame_h, 0.0, 0.0)
            if self.registration is not None:
                self.registration_changes += 1
            self.configure(frame_bgr.shape, reg)
            return
        if not self.auto_register or self.i % 15:
            return
        reg = self._estimate_registration(frame_bgr)
        if reg is None:
            return
        sx, sy, tx, ty = self.registration
        moved = abs(reg[0] / sx - 1) > 0.06 or abs(reg[2] - tx) > 0.05 * frame_bgr.shape[1] or abs(reg[3] - ty) > 0.05 * frame_bgr.shape[0]
        self._drift = self._drift + 1 if moved else 0
        if self._drift >= 4:  # ~2 s of sustained change
            self._drift = 0
            self.registration_changes += 1
            self.configure(frame_bgr.shape, reg)


    def _update_rotor(self, ob: Observation) -> float:
        """Track the rotor; return the measured zero angle, or a short constant-speed
        extrapolation (<= 0.5 s) when the zero pocket is not visible in this frame."""
        if not np.isnan(ob.zero_deg):
            if self._z_t is not None and 0 < ob.t - self._z_t < 0.3:
                w = ((ob.zero_deg - self._z_deg + 180.0) % 360.0 - 180.0) / (ob.t - self._z_t)
                self._z_w = w if np.isnan(self._z_w) else 0.8 * self._z_w + 0.2 * w
            self._z_t, self._z_deg = ob.t, ob.zero_deg
            return ob.zero_deg
        if self._z_t is not None and not np.isnan(self._z_w) and ob.t - self._z_t < 0.5:
            return float((self._z_deg + self._z_w * (ob.t - self._z_t)) % 360.0)
        return NAN

    def process(self, frame_bgr: np.ndarray, t_capture: float) -> Observation:
        t0 = time.perf_counter()
        self._check_registration(frame_bgr)
        dup = self.dd.is_duplicate(frame_bgr)
        ob = Observation(self.i, t_capture, self.clock.update(t_capture, dup), dup)
        self.i += 1
        if dup:
            ob.cv_ms = (time.perf_counter() - t0) * 1e3
            return ob
        grey = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)

        # rotor: zero pocket
        y0, y1, x0, x1 = self.ring_box
        z = green_zero_centroid(frame_bgr[y0:y1, x0:x1], None, min_area=1500 * self.scale)
        if z:
            rho, phi = self.ring.to_polar(z[0] + x0, z[1] + y0)
            if 0.85 < rho < 1.12:
                ob.zero_deg = float(phi)
        zero_est = self._update_rotor(ob)

        # ball outside the rotor (static background)
        b = bright_blob(grey.astype(np.int16) - self.bg16, self.track_mask, 45, 150 * self.scale, 4000 * self.scale)
        if b:
            rho, th = self.track.to_polar(b[0], b[1])
            ob.ball_zone = 1 if rho > self.rho_exit else 2
            ob.ball_deg, ob.ball_rho = float(th), float(rho)
            ob.ball_x, ob.ball_y, ob.ball_area, ob.ball_peak = b[0], b[1], b[2], b[5]
        # The rotor search only starts once the ball has left the track (it is merely out of
        # frame during part of each revolution while still on the track).
        if ob.ball_zone == 1:
            self._last_track_t, self._left_track = ob.t, False
        elif ob.ball_zone == 2 or self._last_track_t is None or ob.t - self._last_track_t > 1.5:
            self._left_track = True
        if self._left_track and ob.ball_zone != 1:
            self._rotor_ball(grey, ob, zero_est)  # wins over a zone-2 blob
        ob.cv_ms = (time.perf_counter() - t0) * 1e3
        return ob

    # ball on the rotor -------------------------------------------------------------------
    def _rotor_ball(self, grey: np.ndarray, ob: Observation, zero_est: float) -> None:
        """Find a ball lying in the pocket ring and read its pocket from the adjacent number.

        All 37 pockets look alike apart from slowly varying lighting, so a ball is the place
        where a pocket differs from BOTH its neighbours (no template of the lighting needed).
        The pocket identity is then read locally by matching the number band next to the ball
        against the rotor template, which is immune to residual angular distortion.
        """
        strip = self.unwrap(grey).astype(np.float32)
        P = self.pocket_bins
        s = cv2.GaussianBlur(strip[: self.pocket_rows], (0, 0), 2.0)
        d = s - np.maximum(np.roll(s, P, axis=1), np.roll(s, -P, axis=1))
        r, c = np.unravel_index(int(np.argmax(d)), d.shape)
        peak = float(d[r, c])
        if peak < 70:
            return
        cols = (np.arange(ROTOR_N_THETA) - c) % ROTOR_N_THETA
        far = (cols > 1.5 * P) & (cols < ROTOR_N_THETA - 1.5 * P)
        runner_up = float(d[:, far].max())
        if peak < 1.8 * runner_up:
            return
        # sub-bin column: intensity-weighted centroid around the peak
        lo = np.arange(c - P // 2, c + P // 2 + 1)
        wts = np.clip(d[:, lo % ROTOR_N_THETA].max(axis=0), 0, None)
        col = float((wts * lo).sum() / max(wts.sum(), 1e-6))
        th = ((col + 0.5) * self.unwrap.deg_per_bin) % 360.0
        rho = float(self.rho_axis[r])
        x, y = self.ring.from_polar(rho, th)
        ob.ball_zone, ob.ball_deg, ob.ball_rho = 3, float(th), rho
        ob.ball_x, ob.ball_y, ob.ball_area, ob.ball_peak = float(x), float(y), 0.0, peak
        if not np.isnan(zero_est):
            ob.ball_rel_deg = float((th - zero_est) % 360.0)
        # read the pocket from the numbers next to the ball
        ci = int(round(col))
        idx = np.arange(ci - self.half, ci + self.half + 1) % ROTOR_N_THETA
        patch = strip[self.pocket_rows:, idx]
        res = cv2.matchTemplate(self.num_template, patch, cv2.TM_CCOEFF_NORMED)[0]
        if not np.isnan(zero_est):
            # only accept matches consistent with the zero pocket position (+-2 pockets)
            expect = ((col - zero_est / self.unwrap.deg_per_bin) % ROTOR_N_THETA)
            off = (np.arange(len(res)) - expect + ROTOR_N_THETA / 2) % ROTOR_N_THETA - ROTOR_N_THETA / 2
            res = np.where(np.abs(off) <= 2.5 * P, res, -1.0)
        j = int(np.argmax(res[:ROTOR_N_THETA]))
        ob.pocket_score = float(res[j])
        # res[j]: patch centred on the ball matches template centred on rotor column j
        pos = j / P
        ob.ball_pocket = int(round(pos)) % N_POCKETS
        ob.pocket_frac = float(pos - round(pos))
