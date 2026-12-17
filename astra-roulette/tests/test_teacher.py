"""Astra teacher: budget rules, staged roll-out, cache, test-split protection; user experiment splits."""
import json

import pytest

from astra_roulette.astra.client import AstraClient
from astra_roulette.astra.teacher import AstraTeacher, BudgetError
from astra_roulette.dataset.split import spins
from astra_roulette.lab.experiments import ExperimentLab, split_of_session
from astra_roulette.live.store import Store

ANN = {"launch_visible": False, "ball_on_track_at_start": True, "ball_direction": "clockwise", "rotor_direction": "counterclockwise",
       "ball_laps_in_clip": 1.5, "quality_issues": ["none"], "anomalies": [], "confidence": 0.8, "notes": ""}


def _teacher(tmp_path, calls):
    def send(payload):
        calls.append(payload["model"])
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(ANN)}]}],
                "usage": {"input_tokens": 20_000, "output_tokens": 5_000}}
    t = AstraTeacher(Store(), tmp_path, tmp_path, None, AstraClient(send))
    t._clip = lambda key, seconds=5.0: None  # no dataset in unit tests
    t.verify = lambda key, ann: {"checks": {"ball_direction": True}, "verified_fields": 1, "agreement": 1.0, "uncertainty": 0.2}
    return t


def test_no_spending_without_limit_and_sufficient_authorisation(tmp_path):
    calls = []
    t = _teacher(tmp_path, calls)
    assert not t.plan(20).allowed and "limit" in t.plan(20).reason
    t.set_setting("budget_limit_usd", 30.0)
    plan = t.plan(20)
    assert plan.allowed and plan.to_call == 20 and plan.cost_high <= 30
    with pytest.raises(BudgetError):
        t.run_stage(20, authorized_usd=1.0)
    assert calls == []


def test_stage_runs_once_then_is_served_from_cache_with_real_cost(tmp_path):
    calls = []
    t = _teacher(tmp_path, calls)
    t.set_setting("budget_limit_usd", 30.0)
    out = t.run_stage(20, authorized_usd=25.0)
    assert out["annotated_or_cached"] == 20 and len(calls) == 20
    per_video = (20_000 * 8 + 5_000 * 40) / 1e6
    led = t.ledger()
    assert abs(led["spent_usd"] - 20 * per_video) < 1e-9 and abs(led["mean_cost_per_video_usd"] - per_video) < 1e-9
    assert t.plan(20).to_call == 0
    t.run_stage(20, authorized_usd=25.0)
    assert len(calls) == 20  # nothing paid twice
    assert "measured" in t.plan(100).basis  # later estimates use the measured cost


def test_stages_are_progressive_and_full_dataset_is_locked(tmp_path):
    t = _teacher(tmp_path, [])
    t.set_setting("budget_limit_usd", 10_000.0)
    assert not t.plan(100).allowed and "20-video benchmark" in t.plan(100).reason
    assert not t.plan("all").allowed


def test_test_split_is_never_sent(tmp_path):
    t = _teacher(tmp_path, [])
    with pytest.raises(ValueError):
        t.annotate(spins("test")[0])
    assert all(k not in set(spins("test")) for k in t.sample("all"))


def test_user_experiment_split_is_per_session(tmp_path):
    lab = ExperimentLab(Store(), tmp_path)
    a = lab.add(b"x", 17, "session-A", wheel_type="auto", launch_visible=True, launch_t_s=0.4)
    b = lab.add(b"y", 3, "session-A")
    assert a["split"] == b["split"] == split_of_session("session-A")
    assert {split_of_session(f"s{i}") for i in range(200)} == {"train", "val", "independent_test"}
    with pytest.raises(ValueError):
        lab.add(b"z", 37, "session-A")
    with pytest.raises(ValueError):
        lab.add(b"z", 5, " ")
    assert lab.counts()["total"] == 2
