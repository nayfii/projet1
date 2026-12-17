import numpy as np
import pytest

from astra_roulette.evaluation.metrics import best_sector, evaluate, uniform_probs, wilson
from astra_roulette.models.density import ResidualDensity
from astra_roulette.physics.kinematics import F, state_at, unwrap_gappy
from astra_roulette.vision.geometry import PlaneMap, fit_ellipse
from astra_roulette.vision.tracker import Observation
from astra_roulette.vision.video import ContentClock, DuplicateDetector
from astra_roulette.wheel import (INDEX_OF, N_POCKETS, POCKET_DEG, WHEEL_ORDER, circ_dist_pockets, neighbours,
                                  number_from_rel_angle)


def test_wheel_layout_is_a_permutation_and_physical_neighbours():
    assert sorted(WHEEL_ORDER) == list(range(37))
    # 26 and 32 sit next to the zero on a European wheel; 1 and 2 do not sit next to each other
    assert [WHEEL_ORDER[i] for i in neighbours(0, 1)] == [26, 0, 32]
    assert circ_dist_pockets(INDEX_OF[1], INDEX_OF[2]) > 1
    assert number_from_rel_angle(POCKET_DEG * 1.4) == 32 and number_from_rel_angle(-POCKET_DEG * 0.9) == 26


def test_plane_map_roundtrip_and_boost_keeps_circle():
    pm = PlaneMap(960, 580, 430, 400, 1.5, 0.01, -0.03)
    th = np.linspace(0, 359, 97)
    x, y = pm.from_polar(1.0, th)
    rho, th2 = pm.to_polar(x, y)
    assert np.allclose(rho, 1.0, atol=1e-9)
    assert np.allclose((th2 - th + 180) % 360 - 180, 0, atol=1e-7)
    # the unit circle is still the fitted ellipse whatever the boost
    cx, cy, ax, ay, rot = fit_ellipse(np.stack([x, y], 1))
    assert abs(ax - 430) < 0.5 and abs(ay - 400) < 0.5


def test_duplicate_detector_and_content_clock():
    rng = np.random.default_rng(0)
    dd, clock = DuplicateDetector(step=1), ContentClock(25.0)
    frames = [rng.integers(0, 255, (16, 16, 3), dtype=np.uint8) for _ in range(5)]
    seq = [0, 1, 1, 2, 3, 4, 4]  # two repeated frames
    flags = [dd.is_duplicate(frames[i]) for i in seq]
    assert flags == [False, False, True, False, False, False, True]
    ts = [clock.update(i / 30.0, f) for i, f in enumerate(flags)]
    assert all(b >= a for a, b in zip(ts, ts[1:]))
    assert all(i / 30.0 - 1 / 25.0 - 1e-9 <= t <= i / 30.0 + 1e-9 for i, t in enumerate(ts))


def _synthetic_obs(t_end=3.0, w_ball=-150.0, a=10.0, w_rotor=60.0, gap=(100, 160)):
    rows = []
    for i in range(int(t_end * 25)):
        t = i / 25.0
        ball = (40 + w_ball * t + 0.5 * a * t * t) % 360
        o = Observation(i, t, t, False, zero_deg=(10 + w_rotor * t) % 360)
        if not (gap[0] < ball < gap[1]):  # ball out of frame on part of each lap
            o.ball_zone, o.ball_deg, o.ball_rho = 1, ball, 1.0
        rows.append(o.as_row())
    return np.array(rows, np.float32)


def test_state_estimation_recovers_kinematics_through_gaps():
    obs = _synthetic_obs()
    st = state_at(obs, 2.96)
    assert st.ok
    assert abs(st.ball_w - (-150 + 10 * 2.96)) < 2.0
    assert abs(st.ball_a - 10.0) < 2.0
    assert abs(st.zero_w - 60.0) < 0.5
    t = np.array([0, 0.04, 0.08, 0.6]); th = np.array([0, 354, 348, 270.0])
    assert np.allclose(unwrap_gappy(t, th), [0, -6, -12, -90])


def test_metrics_chance_level_and_perfect_forecast():
    rng = np.random.default_rng(1)
    y = rng.integers(0, N_POCKETS, 4000)
    m = evaluate(uniform_probs(len(y)), y)
    assert abs(m["log_loss"]["value"] - np.log(37)) < 1e-9
    # random forecasts: top-k close to k/37 and not significant
    p = rng.dirichlet(np.ones(37), len(y))
    m = evaluate(p, y)
    for k in (1, 3, 5, 7, 10):
        assert abs(m[f"top{k}"]["acc"] - k / 37) < 0.03
    perfect = np.eye(37)[y]
    m = evaluate(perfect, y)
    assert m["top1"]["acc"] == 1.0 and m["angular_error_deg"]["median"] < 1e-6 and m["top1"]["p_value"] < 1e-12
    lo, hi = wilson(10, 100)
    assert lo < 0.1 < hi


def test_best_sector_wraps_around_the_wheel():
    p = np.full((1, 37), 0.0)
    p[0, [36, 0, 1]] = [0.3, 0.4, 0.3]
    assert best_sector(p, 3)[0] == 0


def test_density_maps_offset_to_the_right_pocket():
    rd = ResidualDensity(bw_deg=8).fit(np.zeros(50))
    s, zero, ball = np.array([1.0, -1.0]), np.array([30.0, 30.0]), np.array([100.0, 100.0])
    k_true = 7
    mu = (s * (k_true * POCKET_DEG + zero - ball)) % 360
    probs = rd.pocket_probs(mu, s, zero, ball)
    assert np.allclose(probs.sum(1), 1) and list(probs.argmax(1)) == [k_true, k_true]
