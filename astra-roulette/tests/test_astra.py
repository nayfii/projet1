"""Astra client protocol against a scripted transport (no network), following the item
types documented by OpenAI for client-side video reads and function calling."""
import json
import time

import numpy as np

from astra_roulette.astra.buffer import SlidingVideoBuffer
from astra_roulette.astra.client import AstraClient
from astra_roulette.astra.engine import AUDIT_SCHEMA, AstraEngine, apply_supervision, build_tools
from astra_roulette.wheel import N_POCKETS
from tests.test_core import _synthetic_obs

FINAL = {"scene_understanding": "top view of a wheel", "observations": [], "anomalies": [], "hypotheses": [],
         "measurement_audit": [], "limits": [], "recommendations": [],
         "supervision": {"action": "widen_uncertainty", "reason": "fit residual is high"}}


def scripted_transport(log):
    def send(payload):
        log.append(json.loads(json.dumps(payload)))  # snapshot: the client keeps extending its input list
        n = len(log)
        if n == 1:
            return {"output": [
                {"type": "video_metadata_call", "call_id": "m1", "execution": "client", "video_id": "wheel_live"},
                {"type": "function_call", "call_id": "f1", "name": "get_kinematic_state", "arguments": json.dumps({"window_s": 2.0})}]}
        if n == 2:
            return {"output": [{"type": "video_read_call", "call_id": "v1", "execution": "client", "status": "completed",
                                "video_id": "wheel_live", "start_seconds": 0, "end_seconds": 1,
                                "modalities": ["frames"], "frames": {"fps": 2, "size": {"width": 64, "height": 48}}}]}
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(FINAL)}]}],
                "usage": {"input_tokens": 10, "output_tokens": 5}}
    return send


def _segment():
    buf = SlidingVideoBuffer(seconds=5)
    for i in range(50):
        buf.push(np.full((96, 128, 3), i, np.uint8), i / 25.0)
    return buf.snapshot()


def test_client_handles_video_reads_functions_and_structured_output():
    log = []
    obs = _synthetic_obs()
    tools = build_tools(obs, 2.9, None, None, None)
    res = AstraClient(scripted_transport(log), effort="max").run("sys", "audit", AUDIT_SCHEMA, "spin_audit", tools, _segment())
    assert res.error is None and res.rounds == 3 and res.output == FINAL
    first = log[0]
    assert first["model"] == "gpt-6.3-astra" and first["reasoning"] == {"effort": "max"} and first["store"] is False
    assert {"type": "video_read", "execution": "client"} in first["tools"]
    assert first["input"][0]["content"][0] == {"type": "input_video_reference", "execution": "client", "video_id": "wheel_live"}
    assert first["text"]["format"]["type"] == "json_schema" and first["text"]["format"]["strict"] is True
    # second request: previous output replayed, then our answers in call order
    kinds = [i.get("type") for i in log[1]["input"][1:]]
    assert kinds == ["video_metadata_call", "function_call", "video_metadata_call_output", "function_call_output"]
    state = json.loads(log[1]["input"][-1]["output"])
    assert abs(state["zero_w"] - 60.0) < 1.0  # the tool returned a real fitted value
    vout = log[2]["input"][-1]
    assert vout["type"] == "video_read_call_output" and vout["call_id"] == "v1"
    ts = [f["timestamp_seconds"] for f in vout["output"]["frames"]]
    assert ts == sorted(ts) and len(ts) == 2 and all(f["image_url"].startswith("data:image/jpeg;base64,") for f in vout["output"]["frames"])


def test_supervision_can_only_flatten_never_sharpen():
    p = np.zeros(N_POCKETS); p[3] = 1.0
    w, abst = apply_supervision(p, "widen_uncertainty")
    assert not abst and abs(w.sum() - 1) < 1e-12 and w[3] < 1 and w.max() == w[3]
    u, abst = apply_supervision(p, "abstain")
    assert abst and np.allclose(u, 1 / N_POCKETS)
    assert np.allclose(apply_supervision(p, "trust_local")[0], p)


def test_engine_requires_consent_and_discards_stale_answers():
    log = []
    client = AstraClient(scripted_transport(log))
    obs = _synthetic_obs()
    assert AstraEngine(client, allow_upload=False).submit(1, 2.9, obs, None, _segment()) is False
    assert log == []  # nothing was sent without consent
    eng = AstraEngine(client, allow_upload=True)
    assert eng.submit(7, 2.9, obs, None, _segment()) is True
    for _ in range(100):
        if eng.latest is not None:
            break
        time.sleep(0.05)
    assert eng.advice_for(7, "deceleration").action == "widen_uncertainty"
    assert eng.advice_for(8, "deceleration") is None  # a new spin started: stale
    assert eng.latest.stale is True
    assert eng.advice_for(7, "bounces") is None
