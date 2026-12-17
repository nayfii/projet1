"""Kinematic state estimation from causal observations.

Everything here takes observation arrays that already end at the prediction time: the
functions cannot look ahead because they are never given the future.

Measured directly: ball angle (when in frame), zero-pocket angle, time.
Estimated: angular speeds, ball deceleration (fits), and extrapolated positions.
Not observable with this camera: ball height, spin of the ball, track tilt (only its effect).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..vision.tracker import Observation

F = {name: i for i, name in enumerate(Observation.FIELDS)}
NAN = float("nan")


def unwrap_gappy(t: np.ndarray, th: np.ndarray) -> np.ndarray:
    """Unwrap angles of a smooth rotation seen with gaps, bridging gaps with the local speed."""
    th = np.asarray(th, float)
    out = np.empty_like(th)
    if len(th) == 0:
        return out
    out[0] = th[0]
    w = None
    for i in range(1, len(th)):
        dt = t[i] - t[i - 1]
        d = (th[i] - out[i - 1] + 180.0) % 360.0 - 180.0
        if w is not None and abs(w * dt) > 90.0:
            pred = w * dt
            d = pred + ((th[i] - (out[i - 1] + pred) + 180.0) % 360.0 - 180.0)
        out[i] = out[i - 1] + d
        if 0 < dt < 0.2:
            wi = d / dt
            w = wi if w is None else 0.7 * w + 0.3 * wi
    return out


def robust_polyfit(t: np.ndarray, y: np.ndarray, deg: int, iters: int = 3):
    """Polynomial fit with outlier rejection. Returns (coeffs highest-first, residual sd, n used)."""
    keep = np.ones(len(t), bool)
    c = np.zeros(deg + 1)
    sd = NAN
    for _ in range(iters):
        if keep.sum() <= deg + 1:
            break
        c = np.polyfit(t[keep], y[keep], deg)
        r = y - np.polyval(c, t)
        sd = 1.4826 * np.median(np.abs(r[keep] - np.median(r[keep]))) + 1e-6
        keep = np.abs(r) < max(3.5 * sd, 1.5)
    return c, float(sd), int(keep.sum())


@dataclass
class State:
    """Kinematic state at prediction time T (angles in degrees, lab frame, clockwise positive)."""
    t: float
    ok: bool
    n_ball: int = 0
    n_zero: int = 0
    span_ball: float = 0.0  # seconds of ball data used
    ball_deg: float = NAN  # extrapolated to T
    ball_w: float = NAN  # deg/s at T
    ball_a: float = NAN  # deg/s^2 (signed like ball_w when accelerating)
    ball_fit_sd: float = NAN
    ball_gap: float = NAN  # seconds since the ball was last seen
    zero_deg: float = NAN
    zero_w: float = NAN
    zero_fit_sd: float = NAN
    zero_gap: float = NAN

    @property
    def direction(self) -> float:
        return float(np.sign(self.ball_w)) if self.ok else NAN


def state_at(obs: np.ndarray, T: float | None = None, window: float = 3.0, min_ball: int = 10) -> State:
    """Kinematic state from observations with t <= T (obs must not contain later frames for a
    causal use; T defaults to the last timestamp)."""
    o = obs[obs[:, F["duplicate"]] == 0]
    if T is None:
        T = float(o[-1, F["t"]]) if len(o) else 0.0
    o = o[o[:, F["t"]] <= T + 1e-9]
    st = State(t=T, ok=False)
    # rotor
    zm = ~np.isnan(o[:, F["zero_deg"]]) & (o[:, F["t"]] > T - window)
    tz = o[zm, F["t"]]
    st.n_zero = int(zm.sum())
    if st.n_zero >= 6:
        thz = unwrap_gappy(tz, o[zm, F["zero_deg"]])
        c, sd, _ = robust_polyfit(tz - T, thz, 1)
        st.zero_deg, st.zero_w, st.zero_fit_sd, st.zero_gap = float(c[1] % 360.0), float(c[0]), sd, float(T - tz[-1])
    # ball on track
    bm = (o[:, F["ball_zone"]] == 1) & (o[:, F["t"]] > T - window)
    tb = o[bm, F["t"]]
    st.n_ball = int(bm.sum())
    if st.n_ball >= min_ball and st.n_zero >= 6:
        thb = unwrap_gappy(tb, o[bm, F["ball_deg"]])
        span = float(tb[-1] - tb[0])
        deg = 2 if span > 1.0 and st.n_ball >= 18 else 1
        c, sd, _ = robust_polyfit(tb - T, thb, deg)
        st.span_ball, st.ball_fit_sd, st.ball_gap = span, sd, float(T - tb[-1])
        st.ball_deg = float(c[-1] % 360.0)
        st.ball_w = float(c[-2])
        st.ball_a = float(2 * c[0]) if deg == 2 else NAN
        st.ok = bool(abs(st.ball_w) > 20 and abs(st.zero_w) > 5 and st.ball_gap < 1.5)
    return st


@dataclass
class SpinEvents:
    t_exit: float = NAN  # ball leaves the outer track
    exit_deg: float = NAN  # lab angle (track plane) at exit
    exit_w: float = NAN  # ball angular speed at exit
    t_contact: float = NAN  # first detection in the pocket ring
    contact_pocket: int = -1
    t_rest: float = NAN
    final_pocket: int = -1


def find_exit(obs: np.ndarray, rho_on: float = 0.985, rho_off: float = 0.972) -> tuple[float, float]:
    """Time and lab angle at which the ball leaves the track (non-causal helper for labels
    and analysis). Returns (nan, nan) if not found."""
    o = obs[obs[:, F["duplicate"]] == 0]
    outer = o[(o[:, F["ball_zone"]] == 1) | (o[:, F["ball_zone"]] == 2)]
    if len(outer) < 5:
        return NAN, NAN
    rho, t = outer[:, F["ball_rho"]], outer[:, F["t"]]
    on = np.nonzero(rho > rho_on)[0]
    if len(on) == 0:
        return NAN, NAN
    last_on = on[-1]
    after = np.nonzero((np.arange(len(rho)) > last_on) & (rho < rho_off))[0]
    if len(after) == 0:
        return NAN, NAN
    first = after[0]
    sel = after[(t[after] - t[first]) < 0.5]
    t_exit = float(t[first])
    if len(sel) >= 3:
        c = np.polyfit(t[sel], rho[sel], 1)
        if c[0] < -0.02:
            t_exit = float(np.clip((rho_off - c[1]) / c[0], t[last_on], t[first]))
    return t_exit, float(outer[first, F["ball_deg"]])
