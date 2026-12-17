"""No future leakage: a forecast at time T must not change when later frames exist or are altered."""
import numpy as np

from astra_roulette.live.replay import Degradation, ReplaySource
from astra_roulette.models.samples import features_at, truncate
from astra_roulette.physics.kinematics import F
from tests.test_core import _synthetic_obs


def test_features_identical_with_or_without_future_frames():
    obs = _synthetic_obs(t_end=4.0)
    T = 2.0
    past = truncate(obs, T)
    assert past[:, F["t_capture"]].max() <= T + 1e-9
    f1 = features_at(past, T)
    tampered = obs.copy()
    tampered[obs[:, F["t_capture"]] > T, F["ball_deg"]] = 123.0  # corrupt the future
    f2 = features_at(truncate(tampered, T), T)
    assert f1 == f2


def test_replay_delivers_frames_in_order_and_never_early(tmp_path):
    import cv2

    path = tmp_path / "clip.mp4"
    vw = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 30, (64, 48))
    for i in range(45):
        vw.write(np.full((48, 64, 3), i * 5, np.uint8))
    vw.release()
    d = Degradation("t", drop_prob=0.2, latency_ms=200, jitter_ms=50, seed=3)
    frames = list(ReplaySource([path], d))
    assert 20 < len(frames) < 45  # some frames were dropped
    arr = [f.t_arrival for f in frames]
    assert all(b > a for a, b in zip(arr, arr[1:]))
    assert all(f.t_arrival >= f.t_source + 0.2 - 1e-9 for f in frames)  # never before it was "broadcast"
