"""Scene calibration from TRAIN spins only.

Produces a Calibration (saved as .npz):
  * static background of the scene (median image) for ball detection on the track,
  * number-ring plane map: ellipse traced by the zero pocket + boost making the rotor's
    angular speed uniform,
  * ball-track plane map: ellipse traced by the ball + boost making its angle smooth in time,
  * rotor template: median appearance of the rotor in its own rotating frame.

Usage: python -m astra_roulette.vision.calibrate --data ROOT --out calib.npz [--n 48]
"""
from __future__ import annotations

import argparse
import json
import random
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from scipy.optimize import least_squares

from ..dataset.split import spins
from .detect import bright_blob, green_zero_centroid, red_ring_moments
from .geometry import PlaneMap, PolarUnwrapper, fit_ellipse
from .video import DuplicateDetector, read_frames

NATIVE_FPS = 25.0
ROTOR_RHO = (0.66, 1.12)  # annulus of the rotor (pockets + numbers) in ring units
TRACK_MIN_RHO = 1.15  # outside the rotor rim, in ring units
ROTOR_N_THETA, ROTOR_N_R = 1480, 72


@dataclass
class Calibration:
    ring: PlaneMap
    track: PlaneMap
    background: np.ndarray  # grey uint8, full frame
    rotor_template: np.ndarray  # grey uint8 (n_r, n_theta) in rotor frame (zero at theta=0)
    frame_w: int
    frame_h: int
    native_fps: float
    track_rho_exit: float  # track-plane radius below which the ball has left the track
    red_ref: tuple  # (cx, cy, sd_x, sd_y) of the red-pocket pixels in the reference framing
    stats: dict

    def save(self, path: Path) -> None:
        np.savez_compressed(
            path, background=self.background, rotor_template=self.rotor_template,
            meta=json.dumps({
                "ring": self.ring.to_dict(), "track": self.track.to_dict(), "frame_w": self.frame_w,
                "frame_h": self.frame_h, "native_fps": self.native_fps,
                "track_rho_exit": self.track_rho_exit, "stats": self.stats, "red_ref": list(self.red_ref),
            }),
        )

    @staticmethod
    def load(path: Path) -> "Calibration":
        z = np.load(path, allow_pickle=False)
        m = json.loads(str(z["meta"]))
        return Calibration(PlaneMap(**m["ring"]), PlaneMap(**m["track"]), z["background"], z["rotor_template"],
                           m["frame_w"], m["frame_h"], m["native_fps"], m["track_rho_exit"], tuple(m["red_ref"]), m["stats"])


def _unwrap_deg(a: np.ndarray) -> np.ndarray:
    return np.degrees(np.unwrap(np.radians(a)))


def _poly_resid(t: np.ndarray, th: np.ndarray, deg: int) -> np.ndarray:
    c = np.polyfit(t - t.mean(), th, deg)
    return th - np.polyval(c, t - t.mean())


def _fit_boost(base: PlaneMap, tracks: list[tuple[np.ndarray, np.ndarray, np.ndarray]], deg: int,
               max_gap_s: float | None = None):
    """tracks: list of (t, x, y). Find boost minimising residual of a per-track polynomial angle law."""

    def resid(p, return_all=True):
        pm = PlaneMap(base.cx, base.cy, base.ax, base.ay, base.rot_deg, p[0], p[1])
        out = []
        for t, x, y in tracks:
            _, th = pm.to_polar(x, y)
            thu = _unwrap_monotone(t, th, max_gap_s)
            out.append(_poly_resid(t, thu, deg))
        return np.concatenate(out)

    r0 = resid([0, 0])
    sol = least_squares(resid, [0.0, 0.0], loss="soft_l1", f_scale=1.0, bounds=([-0.3, -0.3], [0.3, 0.3]))
    r1 = resid(sol.x)
    pm = PlaneMap(base.cx, base.cy, base.ax, base.ay, base.rot_deg, float(sol.x[0]), float(sol.x[1]))
    return pm, float(np.sqrt(np.median(r0**2))), float(np.sqrt(np.median(r1**2))), float(np.percentile(np.abs(r1), 95))


def _unwrap_monotone(t, th, max_gap_s):
    """Unwrap angles of a slowly-varying rotation observed with gaps.

    Uses the local angular speed (from consecutive close samples) to bridge gaps.
    """
    th = np.asarray(th, float)
    out = np.empty_like(th)
    out[0] = th[0]
    w = None
    for i in range(1, len(th)):
        dt = t[i] - t[i - 1]
        d = (th[i] - out[i - 1] + 180.0) % 360.0 - 180.0
        if w is not None and abs(w * dt) > 90.0:
            pred = w * dt
            d = pred + ((th[i] - (out[i - 1] + pred) + 180.0) % 360.0 - 180.0)
        out[i] = out[i - 1] + d
        if dt > 0 and dt < 0.2:
            wi = d / dt
            w = wi if w is None else 0.7 * w + 0.3 * wi
    return out


def calibrate(data_root: Path, n_spins: int = 48, seed: int = 0, log=print) -> Calibration:
    rng = random.Random(seed)
    train = spins("train")
    sample = rng.sample(train, n_spins)

    # ---- pass 1: background + zero pocket positions --------------------------------------
    bg_frames, zero_tracks, reds = [], [], []
    w = h = None
    # framing check: a minority of clips are framed differently; calibrate on the majority framing
    first = {}
    for key in sample:
        for _, _, f in read_frames(key.input_path(data_root)):
            first[key] = red_ring_moments(f)
            break
    med_sd = float(np.median([v[2] for v in first.values() if v]))
    sample = [k for k in sample if first[k] and abs(first[k][2] / med_sd - 1) < 0.03]
    reds = np.array([first[k][:4] for k in sample])
    red_ref = tuple(float(v) for v in np.median(reds, axis=0))
    log(f"reference framing: {len(sample)} spins, red ring ref {tuple(round(v, 1) for v in red_ref)}")
    for key in sample:
        for path in (key.input_path(data_root), key.output_path(data_root)):
            dd, k, ts, xs, ys = DuplicateDetector(), 0, [], [], []
            for i, _, f in read_frames(path):
                if h is None:
                    h, w = f.shape[:2]
                if dd.is_duplicate(f):
                    continue
                k += 1
                if "INPUT" in path.name and i % 12 == 5:
                    bg_frames.append(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY))
                z = green_zero_centroid(f, None, min_area=1500 * (w * h) / (1920 * 1080))
                if z:
                    ts.append(k / NATIVE_FPS), xs.append(z[0]), ys.append(z[1])
            if len(ts) > 20:
                zero_tracks.append((np.array(ts), np.array(xs), np.array(ys)))
    background = np.median(np.stack(bg_frames), axis=0).astype(np.uint8)
    pts = np.concatenate([np.stack([x, y], 1) for _, x, y in zero_tracks])
    cx, cy, ax, ay, rot = fit_ellipse(pts)
    ring0 = PlaneMap(cx, cy, ax, ay, rot)
    # rotor: constant speed over one clip -> degree-1 law (degree 2 tolerates slow drift)
    ring, r_before, r_after, r_p95 = _fit_boost(ring0, zero_tracks, deg=2)
    rho_z, _ = ring.to_polar(pts[:, 0], pts[:, 1])
    log(f"ring ellipse c=({cx:.1f},{cy:.1f}) ax={ax:.1f} ay={ay:.1f} rot={rot:.2f} boost=({ring.bx:.4f},{ring.by:.4f})")
    log(f"rotor angle residual (deg, RMS-median): affine {r_before:.3f} -> projective {r_after:.3f}, p95 {r_p95:.3f}")

    # ---- pass 2: ball on the track + rotor template ---------------------------------------
    yy, xx = np.mgrid[0:h, 0:w]
    rho_ring, _ = ring.to_polar(xx, yy)
    track_mask = ((rho_ring > TRACK_MIN_RHO) & (yy < h - 10) & (yy > 2)).astype(np.uint8)
    bg16 = background.astype(np.int16)
    unwrap = PolarUnwrapper(ring, ROTOR_RHO[0], ROTOR_RHO[1], ROTOR_N_THETA, ROTOR_N_R)
    ball_tracks, strips = [], []
    scale = (w * h) / (1920 * 1080)
    for key in sample:
        for path in (key.input_path(data_root), key.output_path(data_root)):
            dd, k, ts, xs, ys = DuplicateDetector(), 0, [], [], []
            is_in = "INPUT" in path.name
            for i, _, f in read_frames(path):
                if dd.is_duplicate(f):
                    continue
                k += 1
                grey = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
                if is_in:
                    b = bright_blob(grey.astype(np.int16) - bg16, track_mask, 45, 150 * scale, 4000 * scale)
                    if b:
                        ts.append(k / NATIVE_FPS), xs.append(b[0]), ys.append(b[1])
                if k % 9 == 4:
                    z = green_zero_centroid(f, None, min_area=1500 * scale)
                    if z:
                        _, phi = ring.to_polar(z[0], z[1])
                        strip = unwrap(grey)
                        strips.append(np.roll(strip, -int(round(float(phi) / unwrap.deg_per_bin)), axis=1))
            if is_in and len(ts) > 12:
                # the last native frames of an input clip are already leaving the track
                ball_tracks.append((np.array(ts)[:-6], np.array(xs)[:-6], np.array(ys)[:-6]))
    rotor_template = np.median(np.stack(strips), axis=0).astype(np.uint8)
    bpts = np.concatenate([np.stack([x, y], 1) for _, x, y in ball_tracks])
    # robust ellipse: fit, drop outliers, refit
    for _ in range(3):
        bcx, bcy, bax, bay, brot = fit_ellipse(bpts)
        pm = PlaneMap(bcx, bcy, bax, bay, brot)
        rho, _ = pm.to_polar(bpts[:, 0], bpts[:, 1])
        bpts = bpts[np.abs(rho - 1) < 0.03]
    track0 = PlaneMap(bcx, bcy, bax, bay, brot)
    clean = []
    for t, x, y in ball_tracks:
        rho, _ = track0.to_polar(x, y)
        m = np.abs(rho - 1) < 0.03
        if m.sum() > 12:
            clean.append((t[m], x[m], y[m]))
    track, b_before, b_after, b_p95 = _fit_boost(track0, clean, deg=3, max_gap_s=1.0)
    rho_b = np.concatenate([track.to_polar(x, y)[0] for _, x, y in clean])
    log(f"track ellipse c=({bcx:.1f},{bcy:.1f}) ax={bax:.1f} ay={bay:.1f} rot={brot:.2f} boost=({track.bx:.4f},{track.by:.4f})")
    log(f"ball angle residual (deg): affine {b_before:.3f} -> projective {b_after:.3f}, p95 {b_p95:.3f}")
    log(f"ball radius on track: mean {rho_b.mean():.4f} sd {rho_b.std():.4f}")
    stats = {
        "n_spins": len(sample), "seed": seed, "zero_points": int(len(pts)), "ball_points": int(len(bpts)),
        "rotor_angle_resid_affine_deg": r_before, "rotor_angle_resid_projective_deg": r_after,
        "rotor_angle_resid_p95_deg": r_p95, "ball_angle_resid_affine_deg": b_before,
        "ball_angle_resid_projective_deg": b_after, "ball_angle_resid_p95_deg": b_p95,
        "zero_rho_sd": float(rho_z.std()), "ball_rho_sd": float(rho_b.std()),
    }
    return Calibration(ring, track, background, rotor_template, w, h, NATIVE_FPS,
                       track_rho_exit=float(1 - max(0.03, 4 * rho_b.std())), red_ref=red_ref, stats=stats)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--n", type=int, default=48)
    a = ap.parse_args(argv)
    cal = calibrate(a.data, a.n)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    cal.save(a.out)
    print(json.dumps(cal.stats, indent=1))


if __name__ == "__main__":
    main()
