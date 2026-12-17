"""Projective wheel geometry.

A circle of the wheel (number ring, ball track) is seen by the camera as an ellipse, and
equal angles on the wheel are NOT equal angles on screen. We model the image -> wheel-plane
map as a homography built from:
  * the ellipse (centre, semi-axes, rotation) that the circle traces on screen, and
  * a 2-parameter "boost" (bx, by): the projective automorphism of the unit disk that
    restores uniform angles. It is calibrated from motion (the rotor turns at constant
    speed), see vision/calibrate.py.

Angle convention: degrees, 0 = +x (screen right), increasing clockwise on screen (y down).
Plane radius 1.0 = the calibrated circle.
"""
from __future__ import annotations

from dataclasses import dataclass, asdict

import cv2
import numpy as np


@dataclass(frozen=True)
class PlaneMap:
    cx: float
    cy: float
    ax: float  # semi-axis along the ellipse's first direction (pixels)
    ay: float  # semi-axis along the second direction (pixels)
    rot_deg: float = 0.0
    bx: float = 0.0
    by: float = 0.0

    def _affine(self):
        c, s = np.cos(np.radians(self.rot_deg)), np.sin(np.radians(self.rot_deg))
        return c, s

    def to_plane_xy(self, x, y):
        """Image pixels -> wheel-plane coordinates (unit circle = calibrated circle)."""
        c, s = self._affine()
        dx, dy = np.asarray(x, float) - self.cx, np.asarray(y, float) - self.cy
        u = (c * dx + s * dy) / self.ax
        v = (-s * dx + c * dy) / self.ay
        return _boost(u, v, -self.bx, -self.by)

    def to_image_xy(self, px, py):
        c, s = self._affine()
        u, v = _boost(np.asarray(px, float), np.asarray(py, float), self.bx, self.by)
        u, v = u * self.ax, v * self.ay
        return self.cx + c * u - s * v, self.cy + s * u + c * v

    def to_polar(self, x, y):
        px, py = self.to_plane_xy(x, y)
        return np.hypot(px, py), np.degrees(np.arctan2(py, px)) % 360.0

    def from_polar(self, rho, theta_deg):
        t = np.radians(theta_deg)
        return self.to_image_xy(rho * np.cos(t), rho * np.sin(t))

    def scaled(self, sx: float, sy: float) -> "PlaneMap":
        """Same scene captured at another resolution (rotation assumed ~0 or isotropic scale)."""
        return PlaneMap(self.cx * sx, self.cy * sy, self.ax * sx, self.ay * sy, self.rot_deg, self.bx, self.by)

    def transformed(self, sx: float, sy: float, tx: float, ty: float) -> "PlaneMap":
        """Scene mapped by x' = sx*x + tx, y' = sy*y + ty (rotation assumed small)."""
        return PlaneMap(self.cx * sx + tx, self.cy * sy + ty, self.ax * sx, self.ay * sy, self.rot_deg, self.bx, self.by)

    def to_dict(self):
        return asdict(self)


def _boost(u, v, bx, by):
    """Projective automorphism of the unit disk moving the origin to (bx, by).

    Along direction e = b/|b| with a = |b|: x' = ((1+a^2)x + 2a) / ((1+a^2) + 2a x),
    y' = (1-a^2) y / ((1+a^2) + 2a x)   (maps the unit circle onto itself).
    """
    a = float(np.hypot(bx, by))
    if a < 1e-12:
        return u, v
    ex, ey = bx / a, by / a
    x = u * ex + v * ey
    y = -u * ey + v * ex
    den = (1 + a * a) + 2 * a * x
    xp = ((1 + a * a) * x + 2 * a) / den
    yp = (1 - a * a) * y / den
    return xp * ex - yp * ey, xp * ey + yp * ex


def fit_ellipse(points_xy: np.ndarray) -> tuple[float, float, float, float, float]:
    """Least-squares ellipse; returns cx, cy, ax, ay, rot_deg with rot folded to (-45, 45]."""
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(np.asarray(points_xy, np.float32))
    ax, ay, rot = d1 / 2, d2 / 2, ang
    rot = (rot + 90) % 180 - 90
    if rot > 45:
        ax, ay, rot = ay, ax, rot - 90
    elif rot <= -45:
        ax, ay, rot = ay, ax, rot + 90
    return float(cx), float(cy), float(ax), float(ay), float(rot)


class PolarUnwrapper:
    """Precomputed remap of the plane annulus [rho0, rho1] into an (n_r, n_theta) image."""

    def __init__(self, pm: PlaneMap, rho0: float, rho1: float, n_theta: int = 1480, n_r: int = 64):
        self.pm, self.rho0, self.rho1, self.n_theta, self.n_r = pm, rho0, rho1, n_theta, n_r
        th = (np.arange(n_theta) + 0.5) * 360.0 / n_theta
        rr = np.linspace(rho0, rho1, n_r)
        R, T = np.meshgrid(rr, th, indexing="ij")
        x, y = pm.from_polar(R, T)
        self.mx, self.my = x.astype(np.float32), y.astype(np.float32)
        self.deg_per_bin = 360.0 / n_theta

    def __call__(self, frame: np.ndarray) -> np.ndarray:
        return cv2.remap(frame, self.mx, self.my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
