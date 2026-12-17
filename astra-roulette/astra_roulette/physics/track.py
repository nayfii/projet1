"""Physics of the ball on a tilted track (energy form), calibrated on train trajectories.

Equation of motion along the rim (theta = lab angle, s = direction of travel):
    theta'' = -s*a  +  tilt term (first harmonic of the lab angle)
Integrating over the travelled distance D gives a relation that is LINEAR in the unknowns:
    w^2 = E - 2 a D - 2 Gc cos(theta) - 2 Gs sin(theta)
E is the spin's "energy" constant, a the rolling/air deceleration, (Gc, Gs) the tilt
(amplitude G = hypot, uphill direction from atan2). Fitted by least squares with one
intercept per spin.

Leaving the track: measured on the train split, ~80 % of exits happen inside one zone of the
picture, at 97-128 deg/s, while the speed itself is only weakly modulated by the tilt. So
the limit below which the rim no longer holds the ball is modelled as a localised "drop
zone": in energy form,
    B(theta) = B_lo + (B_hi - B_lo) * exp(-0.5 ((theta - theta_d(s)) / sigma)^2),
with one centre per direction of travel. The exit is the first point of the future path where
the energy E - 2 a D falls below B. (B_hi, B_lo, sigma, centres) are fitted to minimise the
exit-time and exit-angle errors of forecasts made 0.5-3 s ahead on train spins.

Measured: angles and times. Estimated here: local speeds, E, a, tilt, boundary.
Unobservable with this camera (so not in the model): ball spin, vertical motion, the exact
cone geometry.
"""
from __future__ import annotations

from dataclasses import dataclass, asdict

import numpy as np

from .kinematics import F, unwrap_gappy

NAN = float("nan")


def local_speeds(obs_past: np.ndarray, T: float | None = None, window: float = 6.0, half: int = 2):
    """Local angular speed from short runs of consecutive on-track detections.

    Returns (t, theta_unwrapped, w) at run-window centres; empty arrays if not enough data."""
    o = obs_past[obs_past[:, F["duplicate"]] == 0]
    if T is not None:
        o = o[(o[:, F["t"]] <= T + 1e-9) & (o[:, F["t"]] > T - window)]
    m = o[:, F["ball_zone"]] == 1
    t, th = o[m, F["t"]].astype(float), o[m, F["ball_deg"]].astype(float)
    if len(t) < 2 * half + 1:
        return np.array([]), np.array([]), np.array([])
    thu = unwrap_gappy(t, th)
    n = 2 * half + 1
    ts, ths, ws = [], [], []
    for i in range(half, len(t) - half):
        tt, yy = t[i - half:i + half + 1], thu[i - half:i + half + 1]
        if tt[-1] - tt[0] > (n - 1) * 0.04 * 1.6:  # a gap inside the window: skip
            continue
        tc = tt - tt.mean()
        ws.append(float((tc * (yy - yy.mean())).sum() / (tc * tc).sum()))
        ts.append(float(tt.mean()))
        ths.append(float(yy.mean()))
    return np.array(ts), np.array(ths), np.array(ws)


@dataclass
class TrackModel:
    a: float = 8.0
    Gc: float = 0.0
    Gs: float = 0.0
    B_hi: float = 124.0**2
    B_lo: float = 95.0**2
    sigma: float = 40.0
    theta_d_pos: float = 320.0
    theta_d_neg: float = 306.0
    step: float = 2.0  # integration step (deg)
    fit_info: dict | None = None

    # ---- calibration ---------------------------------------------------------------------
    def fit_dynamics(self, tracks: list[tuple[np.ndarray, np.ndarray]]) -> "TrackModel":
        """tracks: list of (theta_unwrapped, w) per spin (on-track part only)."""
        X, y = [], []
        for thu, w in tracks:
            if len(w) < 8:
                continue
            D = np.abs(thu - thu[0])
            r = np.radians(thu)
            Xi = np.column_stack([-2 * D, -2 * np.cos(r), -2 * np.sin(r)])
            X.append(Xi - Xi.mean(0))  # per-spin intercept removed
            y.append(w**2 - (w**2).mean())
        X, y = np.concatenate(X), np.concatenate(y)
        # robust: two passes with outlier rejection
        keep = np.ones(len(y), bool)
        for _ in range(3):
            beta, *_ = np.linalg.lstsq(X[keep], y[keep], rcond=None)
            res = y - X @ beta
            sd = 1.4826 * np.median(np.abs(res[keep]))
            keep = np.abs(res) < 3.5 * sd
        self.a, self.Gc, self.Gs = (float(b) for b in beta)
        self.fit_info = {**(self.fit_info or {}), "n_points": int(len(y)), "resid_sd_w2": float(sd),
                         "tilt_amplitude_G": float(np.hypot(self.Gc, self.Gs)),
                         "slowest_point_deg": float(np.degrees(np.arctan2(self.Gs, self.Gc)) % 360.0)}
        return self

    def fit_boundary(self, E: np.ndarray, theta: np.ndarray, sgn: np.ndarray, h: np.ndarray, travel: np.ndarray,
                     exit_deg: np.ndarray, exit_s: np.ndarray) -> "TrackModel":
        """Fit the drop zone on forecasts made h seconds before the real exit (train only).
        E/theta/sgn: energy states at T = t_exit - h; travel: real travel to the exit (mod 360)."""
        from scipy.optimize import minimize

        for sg, name in ((1.0, "theta_d_pos"), (-1.0, "theta_d_neg")):
            r = np.radians(exit_deg[exit_s == sg])
            if len(r) > 10:
                setattr(self, name, float(np.degrees(np.arctan2(np.sin(r).mean(), np.cos(r).mean())) % 360.0))

        def loss(x):
            self.B_hi, self.B_lo, self.sigma = (x[0] * 100) ** 2, (x[1] * 100) ** 2, abs(x[2]) * 40 + 5
            self.theta_d_pos, self.theta_d_neg = x[3] * 100, x[4] * 100
            tau, tr, _ = self.predict_exit_batch(E, theta, sgn)
            ang = np.abs((tr - travel + 180.0) % 360.0 - 180.0)
            return float(np.mean(np.minimum(np.abs(tau - h), 2.0)) + np.mean(ang) / 120.0)

        x0 = [1.24, 0.95, 1.0, self.theta_d_pos / 100, self.theta_d_neg / 100]
        best = minimize(loss, x0, method="Nelder-Mead", options={"xatol": 2e-3, "fatol": 1e-4, "maxiter": 400})
        final = loss(best.x)
        self.fit_info = {**(self.fit_info or {}), "boundary_loss": final, "n_forecasts": int(len(E))}
        return self

    # ---- use ------------------------------------------------------------------------------
    def tilt(self, theta_deg):
        r = np.radians(theta_deg)
        return 2 * self.Gc * np.cos(r) + 2 * self.Gs * np.sin(r)

    def boundary(self, theta_deg, sgn):
        centre = np.where(np.asarray(sgn) > 0, self.theta_d_pos, self.theta_d_neg)
        d = (np.asarray(theta_deg) - centre + 180.0) % 360.0 - 180.0
        return self.B_lo + (self.B_hi - self.B_lo) * np.exp(-0.5 * (d / self.sigma) ** 2)

    def energy_state(self, obs_past: np.ndarray, T: float, window: float = 4.0) -> dict | None:
        """Energy E referenced to the ball position at T, ball angle at T and direction.
        Uses every local speed of the window (far less noisy than a local polynomial)."""
        t, thu, w = local_speeds(obs_past, T, window)
        if len(w) < 4:
            return None
        s = float(np.sign(np.median(w)))
        if s == 0:
            return None
        w_last = float(np.median(np.abs(w[-3:])))
        # ball angle at T: last measured position advanced with the model speed over the gap
        o = obs_past[(obs_past[:, F["duplicate"]] == 0) & (obs_past[:, F["ball_zone"]] == 1) & (obs_past[:, F["t"]] <= T + 1e-9)]
        t_last, th_last = float(o[-1, F["t"]]), float(o[-1, F["ball_deg"]])
        gap = T - t_last
        thu_T = thu[-1] + (th_last - thu[-1] + 180.0) % 360.0 - 180.0  # unwrapped angle of the last detection
        D_i = np.abs(thu_T - thu)  # distance still to travel from sample i to the last detection
        E_last = float(np.median(w**2 - 2 * self.a * D_i + self.tilt(thu)))
        # advance over the gap (ball out of frame) in small steps
        th, E, left = th_last, E_last, gap
        while left > 1e-6:
            dt = min(0.05, left)
            wv = np.sqrt(max(E - self.tilt(th), (0.3 * w_last) ** 2))
            dD = wv * dt
            th, E, left = th + s * dD, E - 2 * self.a * dD, left - dt
        w_T = float(np.sqrt(max(E - self.tilt(th), 1.0)))
        return {"E": float(E), "theta": float(th % 360.0), "s": s, "w": w_T, "gap": float(gap), "n": int(len(w)),
                "E_sd": float(1.4826 * np.median(np.abs((w**2 - 2 * self.a * D_i + self.tilt(thu)) - E_last)))}

    def predict_exit_batch(self, E, theta, sgn, max_deg: float = 2880.0):
        """Vectorised: (time to exit s, travel to exit deg, speed at exit deg/s) per state."""
        E, theta, sgn = (np.atleast_1d(np.asarray(v, float)) for v in (E, theta, sgn))
        D = np.arange(0.0, max_deg, self.step)[None, :]
        th = theta[:, None] + sgn[:, None] * D
        En = E[:, None] - 2 * self.a * D
        w2 = En - self.tilt(th)
        below = (En < self.boundary(th, sgn[:, None])) | (w2 < 30.0**2)
        k = np.where(below.any(axis=1), np.argmax(below, axis=1), D.shape[1] - 1)
        w = np.sqrt(np.maximum(w2, 30.0**2))
        cum = np.cumsum(self.step / w, axis=1)
        rows = np.arange(len(E))
        tau = np.where(k > 0, cum[rows, np.maximum(k - 1, 0)], 0.0)
        return tau, D[0, k], w[rows, k]

    def predict_exit(self, E: float, theta: float, s: float) -> tuple[float, float, float]:
        tau, tr, w = self.predict_exit_batch([E], [theta], [s])
        return float(tau[0]), float(tr[0]), float(w[0])

    def to_dict(self):
        return asdict(self)


def calibrate_track(spins: list[dict], horizons=(0.5, 1.0, 1.5, 2.0, 3.0), log=print) -> TrackModel:
    """Fit the track model on TRAIN spins. Each spin: {"obs": array, "t_exit": float, "exit_deg": float}."""
    tm = TrackModel()
    tracks = []
    for sp in spins:
        if np.isnan(sp["t_exit"]):
            continue
        obs = sp["obs"]
        _, thu, w = local_speeds(obs[obs[:, F["t"]] <= sp["t_exit"] - 0.12], None)
        if len(w) >= 8:
            tracks.append((thu, w))
    tm.fit_dynamics(tracks)
    E, th, sg, hh, travel, ex_deg, ex_s = [], [], [], [], [], [], []
    for sp in spins:
        if np.isnan(sp["t_exit"]):
            continue
        obs = sp["obs"]
        first = True
        for h in horizons:
            T = sp["t_exit"] - h
            if T < 0.6:
                continue
            es = tm.energy_state(obs[obs[:, F["t_capture"]] <= T], T)
            if es is None or es["gap"] > 1.5:
                continue
            E.append(es["E"]), th.append(es["theta"]), sg.append(es["s"]), hh.append(h)
            travel.append((es["s"] * (sp["exit_deg"] - es["theta"])) % 360.0)
            if first:
                ex_deg.append(sp["exit_deg"]), ex_s.append(es["s"])
                first = False
    tm.fit_boundary(np.array(E), np.array(th), np.array(sg), np.array(hh), np.array(travel), np.array(ex_deg), np.array(ex_s))
    tm.fit_info["n_spins"] = len(tracks)
    log(f"track model: a={tm.a:.2f} deg/s^2, tilt G={tm.fit_info['tilt_amplitude_G']:.0f}, drop zone at "
        f"{tm.theta_d_pos:.0f}/{tm.theta_d_neg:.0f} deg (sigma {tm.sigma:.0f}), leaves below {np.sqrt(tm.B_hi):.0f} deg/s in the zone, "
        f"{np.sqrt(max(tm.B_lo, 0)):.0f} deg/s elsewhere")
    return tm
