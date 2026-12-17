"""Astra Teacher Engine: GPT-6.3 Astra as annotator and scientific supervisor of the LOCAL models.

What it does            annotate early clips (video_read, client-side frames of the wheel only),
                        audit model errors, list untested hypotheses, propose experiments.
What it never does      produce a measurement, a probability or a label used as ground truth;
                        change its own weights (no fine-tuning exists for this model); run on the
                        test split; spend money without an explicit, sufficient authorisation.
Every annotation is checked against the local tracker and stored with an uncertainty.
Every call is priced from the token usage returned by the API and written to a ledger.
Annotations are cached by (video, prompt version): a video is never paid for twice.
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..dataset.split import SpinKey, all_spins, split_of
from ..vision.tracker import Observation
from ..vision.video import read_frames
from .buffer import SlidingVideoBuffer
from .client import AstraClient

F = {n: i for i, n in enumerate(Observation.FIELDS)}
PROMPT_VERSION = "annot-v1"
STAGES = (20, 100, 500, "all")
# USD per 1M tokens, from the official pricing page read on 2026-12-17. Editable in the settings table.
DEFAULT_PRICES = {"input_per_mtok": 8.0, "output_per_mtok": 40.0}
# Before any real call exists we can only bound the cost from assumptions, stated as such.
PRIOR_PER_VIDEO_USD = (0.30, 1.10)
PRIOR_ASSUMPTIONS = ("a priori, not measured: about 24 wheel-only frames per clip at 700-1500 tokens each plus the prompt "
                     "(18-38k input tokens), 4-20k output tokens at reasoning effort max")

SCHEMA = """
CREATE TABLE IF NOT EXISTS astra_calls(id INTEGER PRIMARY KEY, at REAL, purpose TEXT, video TEXT, ok INTEGER, error TEXT,
    input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, latency_s REAL, rounds INTEGER);
CREATE TABLE IF NOT EXISTS astra_annotations(video TEXT, version TEXT, created_at REAL, annotation TEXT, verification TEXT,
    uncertainty REAL, PRIMARY KEY(video, version));
CREATE TABLE IF NOT EXISTS astra_proposals(id INTEGER PRIMARY KEY, created_at REAL, kind TEXT, payload TEXT, status TEXT);
CREATE TABLE IF NOT EXISTS astra_settings(key TEXT PRIMARY KEY, value TEXT);
"""

ANNOTATION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["launch_visible", "ball_on_track_at_start", "ball_direction", "rotor_direction", "ball_laps_in_clip",
                 "quality_issues", "anomalies", "confidence", "notes"],
    "properties": {
        "launch_visible": {"type": "boolean", "description": "true only if the moment the ball is released is in the clip"},
        "ball_on_track_at_start": {"type": "boolean"},
        "ball_direction": {"type": "string", "enum": ["clockwise", "counterclockwise", "unclear"]},
        "rotor_direction": {"type": "string", "enum": ["clockwise", "counterclockwise", "unclear"]},
        "ball_laps_in_clip": {"type": "number", "description": "approximate number of full turns of the ball on the track"},
        "quality_issues": {"type": "array", "items": {"type": "string", "enum": [
            "motion_blur", "reflections", "occlusion", "ball_out_of_frame", "low_resolution", "compression", "overlay_on_wheel", "none"]}},
        "anomalies": {"type": "array", "items": {"type": "string"}, "description": "camera change, cut, frozen picture, second ball..."},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
        "notes": {"type": "string"},
    },
}
ANNOTATION_INSTRUCTIONS = (
    "You are the scientific supervisor of a research project that measures a physical roulette wheel on video. "
    "You are given the first seconds of one spin (wheel region only). Describe only what the frames show. "
    "Do not guess the outcome, do not estimate probabilities, do not invent numeric measurements beyond the fields requested. "
    "If something cannot be seen, answer 'unclear' or lower your confidence. Directions are as seen on screen.")
AUDIT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["weaknesses", "untested_hypotheses", "variables_to_examine", "proposed_experiments", "overclaims"],
    "properties": {
        "weaknesses": {"type": "array", "items": {"type": "string"}},
        "untested_hypotheses": {"type": "array", "items": {"type": "string"}},
        "variables_to_examine": {"type": "array", "items": {"type": "string"}},
        "overclaims": {"type": "array", "items": {"type": "string"}, "description": "statements in the report that the numbers do not support"},
        "proposed_experiments": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["title", "rationale", "validation_protocol"],
            "properties": {"title": {"type": "string"}, "rationale": {"type": "string"}, "validation_protocol": {"type": "string"}}}},
    },
}
AUDIT_INSTRUCTIONS = (
    "You audit a statistical study of roulette outcome forecasting. You receive only numeric reports produced by local models. "
    "Identify weaknesses, unsupported claims, hypotheses not yet tested and concrete experiments, each with a validation protocol "
    "that keeps the locked test set untouched. Never state a performance figure that is not in the report.")


class BudgetError(RuntimeError):
    pass


@dataclass
class Plan:
    stage: object
    target: int
    cached: int
    to_call: int
    cost_low: float
    cost_high: float
    basis: str
    remaining_budget: float | None
    allowed: bool
    reason: str

    def to_dict(self):
        return self.__dict__.copy()


class AstraTeacher:
    def __init__(self, store, data_root: Path, obs_dir: Path, calib=None, client: AstraClient | None = None, seed: int = 0):
        self.store, self.data, self.obs_dir, self.calib = store, Path(data_root), Path(obs_dir), calib
        self.client, self.seed = client or AstraClient(effort="max"), seed
        self.store.db.executescript(SCHEMA)

    # ---------------------------------------------------------------- settings / ledger
    def setting(self, key: str, default=None):
        r = self.store.rows("SELECT value FROM astra_settings WHERE key=?", (key,))
        return json.loads(r[0]["value"]) if r else default

    def set_setting(self, key: str, value) -> None:
        self.store.db.execute("INSERT INTO astra_settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                              (key, json.dumps(value)))
        self.store.db.commit()

    def prices(self) -> dict:
        return self.setting("prices", DEFAULT_PRICES)

    def cost_of(self, usage: dict) -> float:
        p = self.prices()
        return (usage.get("input_tokens", 0) * p["input_per_mtok"] + usage.get("output_tokens", 0) * p["output_per_mtok"]) / 1e6

    def _log_call(self, purpose: str, video: str | None, res) -> float:
        cost = self.cost_of(res.usage)
        self.store.db.execute(
            "INSERT INTO astra_calls(at, purpose, video, ok, error, input_tokens, output_tokens, cost_usd, latency_s, rounds) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (time.time(), purpose, video, int(res.error is None and res.output is not None), res.error,
             int(res.usage.get("input_tokens", 0)), int(res.usage.get("output_tokens", 0)), cost, res.latency_s, res.rounds))
        self.store.db.commit()
        return cost

    def ledger(self) -> dict:
        r = self.store.rows("SELECT COUNT(*) n, COALESCE(SUM(ok),0) ok, COALESCE(SUM(input_tokens),0) i, COALESCE(SUM(output_tokens),0) o,"
                            " COALESCE(SUM(cost_usd),0) c, AVG(latency_s) lat FROM astra_calls")[0]
        a = self.store.rows("SELECT COUNT(*) n, COALESCE(SUM(cost_usd),0) c FROM astra_calls WHERE purpose='annotate' AND ok=1")[0]
        limit = self.setting("budget_limit_usd")
        return {"calls": r["n"], "calls_ok": r["ok"], "input_tokens": r["i"], "output_tokens": r["o"], "spent_usd": r["c"],
                "mean_latency_s": r["lat"], "annotated_calls": a["n"],
                "mean_cost_per_video_usd": (a["c"] / a["n"]) if a["n"] else None,
                "budget_limit_usd": limit, "remaining_usd": None if limit is None else max(0.0, limit - r["c"]),
                "prices": self.prices(), "cost_basis": "token usage returned by the API x price table"}

    # ---------------------------------------------------------------- sampling / planning
    def sample(self, n) -> list[SpinKey]:
        """Representative sample: same share of every recording set, train + validation only."""
        keys = [k for k in all_spins() if split_of(k) != "test"]
        rng = np.random.default_rng(self.seed)
        order = rng.permutation(len(keys))  # one fixed order: stage 100 contains stage 20, etc.
        keys = [keys[i] for i in order]
        return keys if n == "all" else keys[: int(n)]

    def annotated(self) -> set:
        return {r["video"] for r in self.store.rows("SELECT video FROM astra_annotations WHERE version=?", (PROMPT_VERSION,))}

    def plan(self, stage) -> Plan:
        if stage not in STAGES:
            raise ValueError(f"stage must be one of {STAGES}")
        keys, done, led = self.sample(stage), self.annotated(), self.ledger()
        cached = sum(k.name in done for k in keys)
        todo = len(keys) - cached
        if led["annotated_calls"] >= 5:
            m = led["mean_cost_per_video_usd"]
            lo, hi, basis = todo * m * 0.8, todo * m * 1.3, f"measured on {led['annotated_calls']} videos (mean {m:.3f} USD), -20 % / +30 %"
        else:
            lo, hi, basis = todo * PRIOR_PER_VIDEO_USD[0], todo * PRIOR_PER_VIDEO_USD[1], PRIOR_ASSUMPTIONS
        allowed, reason = True, ""
        i = STAGES.index(stage)
        if i > 0:
            prev = STAGES[i - 1]
            prev_done = sum(k.name in done for k in self.sample(prev))
            if prev_done < 0.9 * len(self.sample(prev)):
                allowed, reason = False, f"the {prev}-video benchmark must be completed and reviewed first ({prev_done} annotated)"
        if allowed and stage == "all" and not self.setting("full_dataset_justified", False):
            allowed, reason = False, "full-dataset annotation is locked until the 500-video results are reviewed and marked as justifying the cost"
        if allowed and led["remaining_usd"] is None:
            allowed, reason = False, "no spending limit set"
        elif allowed and hi > led["remaining_usd"]:
            allowed, reason = False, f"upper estimate {hi:.2f} USD exceeds the remaining budget {led['remaining_usd']:.2f} USD"
        return Plan(stage, len(keys), cached, todo, lo, hi, basis, led["remaining_usd"], allowed, reason)

    # ---------------------------------------------------------------- annotation
    def _clip(self, key: SpinKey, seconds: float = 5.0):
        buf = SlidingVideoBuffer(seconds=seconds + 1, video_id=f"spin_{key.name}")
        box = None
        if self.calib is not None:
            r = self.calib.ring
            box = (int(max(0, r.cy - 1.75 * r.ay)), int(r.cy + 1.75 * r.ay), int(max(0, r.cx - 1.75 * r.ax)), int(r.cx + 1.75 * r.ax))
        for _, t, f in read_frames(key.input_path(self.data)):
            if t > seconds:
                break
            buf.push(f, t, box)
        return buf.snapshot()

    def verify(self, key: SpinKey, ann: dict) -> dict:
        """Compare what Astra says with what the local tracker measured. Unverifiable fields stay unverified."""
        z = np.load(self.obs_dir / f"{key.name}.npz")
        o = z["obs"][: int(z["n_in"])]
        o = o[(o[:, F["duplicate"]] == 0) & (o[:, F["t"]] <= 5.0)]
        checks = {}

        def turn_dir(col, zone=None):
            m = ~np.isnan(o[:, F[col]]) if zone is None else (o[:, F["ball_zone"]] == zone)
            t, a = o[m, F["t"]], o[m, F[col]]
            if len(t) < 6:
                return None, 0.0
            d = (np.diff(a) + 180.0) % 360.0 - 180.0
            ok = np.diff(t) < 0.09
            if ok.sum() < 4:
                return None, 0.0
            w = float(np.median(d[ok] / np.diff(t)[ok]))
            return w, float(np.sum(np.abs(d[ok]))) / 360.0

        # which screen direction is "angle increasing"? derived from the calibrated geometry itself
        x0, y0 = (float(v) for v in self.calib.ring.from_polar(1.0, 0.0))
        x1, y1 = (float(v) for v in self.calib.ring.from_polar(1.0, 90.0))
        cx, cy = self.calib.ring.cx, self.calib.ring.cy
        screen_cw_is_positive = ((x0 - cx) * (y1 - cy) - (y0 - cy) * (x1 - cx)) > 0  # image y axis points down
        for field, (w, laps) in (("ball_direction", turn_dir("ball_deg", 1)), ("rotor_direction", turn_dir("zero_deg"))):
            if w is None or ann.get(field) == "unclear":
                checks[field] = None
            else:
                local = "clockwise" if (w > 0) == screen_cw_is_positive else "counterclockwise"
                checks[field] = ann.get(field) == local
            if field == "ball_direction" and w is not None:
                checks["ball_laps_in_clip"] = bool(abs(ann.get("ball_laps_in_clip", -9) - laps) <= max(0.5, 0.25 * laps))
        first = o[o[:, F["t"]] < 0.4]
        if len(first):
            checks["ball_on_track_at_start"] = bool(ann.get("ball_on_track_at_start") == bool(np.any(first[:, F["ball_zone"]] == 1)))
        checks["launch_visible"] = None  # no local ground truth: stays an unverified opinion
        verif = [v for v in checks.values() if v is not None]
        agreement = float(np.mean(verif)) if verif else None
        conf = float(ann.get("confidence", 0.0))
        uncertainty = 1.0 - (conf if agreement is None else min(conf, agreement))
        return {"checks": checks, "verified_fields": len(verif), "agreement": agreement, "uncertainty": uncertainty}

    def annotate(self, key: SpinKey) -> dict:
        if split_of(key) == "test":
            raise ValueError("the locked test split is never sent to Astra")
        cached = self.store.rows("SELECT * FROM astra_annotations WHERE video=? AND version=?", (key.name, PROMPT_VERSION))
        if cached:
            return {"video": key.name, "cached": True, "cost_usd": 0.0, "annotation": json.loads(cached[0]["annotation"]),
                    "verification": json.loads(cached[0]["verification"])}
        res = self.client.run(ANNOTATION_INSTRUCTIONS, "Annotate this clip (first seconds of one spin).", ANNOTATION_SCHEMA,
                              "clip_annotation", video=self._clip(key))
        cost = self._log_call("annotate", key.name, res)
        if res.error or res.output is None:
            return {"video": key.name, "cached": False, "cost_usd": cost, "error": res.error or "empty answer"}
        ver = self.verify(key, res.output)
        self.store.db.execute("INSERT OR REPLACE INTO astra_annotations(video, version, created_at, annotation, verification, uncertainty) VALUES(?,?,?,?,?,?)",
                              (key.name, PROMPT_VERSION, time.time(), json.dumps(res.output), json.dumps(ver), ver["uncertainty"]))
        self.store.db.commit()
        return {"video": key.name, "cached": False, "cost_usd": cost, "annotation": res.output, "verification": ver}

    def run_stage(self, stage, authorized_usd: float, progress=None) -> dict:
        """Annotate a stage. `authorized_usd` is the amount the user explicitly approved for THIS run."""
        plan = self.plan(stage)
        if not plan.allowed:
            raise BudgetError(plan.reason)
        if authorized_usd < plan.cost_high:
            raise BudgetError(f"authorisation {authorized_usd:.2f} USD is below the upper estimate {plan.cost_high:.2f} USD")
        spent, done, errors, consecutive = 0.0, 0, 0, 0
        for key in self.sample(stage):
            if spent >= authorized_usd or self.ledger()["remaining_usd"] <= 0:
                break
            r = self.annotate(key)
            spent += r["cost_usd"]
            if "error" in r:
                errors += 1
                consecutive += 1
                if consecutive >= 3:  # e.g. invalid key: stop instead of burning calls
                    break
            else:
                done += 1
                consecutive = 0
            if progress:
                progress(done, plan.target, spent)
        return {"stage": stage, "annotated_or_cached": done, "errors": errors, "spent_usd": spent, "stopped_early": done + errors < plan.target,
                "quality": self.quality()}

    def quality(self) -> dict:
        rows = self.store.rows("SELECT verification, uncertainty, annotation FROM astra_annotations WHERE version=?", (PROMPT_VERSION,))
        if not rows:
            return {"annotations": 0}
        per_field, flagged = {}, 0
        for r in rows:
            v, a = json.loads(r["verification"]), json.loads(r["annotation"])
            flagged += bool(a.get("anomalies")) or any(q != "none" for q in a.get("quality_issues", []))
            for k, ok in v["checks"].items():
                if ok is not None:
                    per_field.setdefault(k, []).append(ok)
        return {"annotations": len(rows), "mean_uncertainty": float(np.mean([r["uncertainty"] for r in rows])),
                "agreement_with_local_measurements": {k: {"n": len(v), "rate": float(np.mean(v))} for k, v in per_field.items()},
                "flagged_quality_or_anomaly": flagged, "unverifiable_fields": ["launch_visible", "quality_issues", "anomalies"]}

    # ---------------------------------------------------------------- supervision of the local models
    def flags(self) -> dict:
        """video -> True when Astra reported an anomaly or a quality issue AND the annotation is not contradicted locally."""
        out = {}
        for r in self.store.rows("SELECT video, annotation, verification FROM astra_annotations WHERE version=?", (PROMPT_VERSION,)):
            a, v = json.loads(r["annotation"]), json.loads(r["verification"])
            trusted = v["agreement"] is None or v["agreement"] >= 0.5
            out[r["video"]] = trusted and (bool(a.get("anomalies")) or any(q != "none" for q in a.get("quality_issues", [])))
        return out

    def contribution(self, spins: list, probs: np.ndarray, y: np.ndarray, min_spins: int = 20) -> dict:
        """With vs without Astra on VALIDATION forecasts: the local model alone, against the same model
        abstaining on clips Astra flagged. Reported as 'not measured' when too few clips are annotated."""
        from ..evaluation.metrics import evaluate
        flags = self.flags()
        has = np.array([s in flags for s in spins])
        if len(set(np.asarray(spins)[has])) < min_spins:
            return {"measured": False, "reason": f"{len(set(np.asarray(spins)[has]))} annotated validation spins (< {min_spins})"}
        ab = np.array([flags.get(s, False) for s in spins])[has]
        return {"measured": True, "annotated_spins": int(len(set(np.asarray(spins)[has]))),
                "without_astra": evaluate(probs[has], y[has]), "with_astra_abstention": evaluate(probs[has], y[has], abstained=ab),
                "flagged_share": float(ab.mean())}

    def audit(self, report: dict, authorized_usd: float) -> dict:
        led = self.ledger()
        if led["remaining_usd"] is None or authorized_usd <= 0 or authorized_usd > led["remaining_usd"]:
            raise BudgetError("an audit needs a spending limit and an authorisation within the remaining budget")
        res = self.client.run(AUDIT_INSTRUCTIONS, "Report to audit (JSON):\n" + json.dumps(report)[:60000], AUDIT_SCHEMA, "study_audit")
        cost = self._log_call("audit", None, res)
        if res.error or res.output is None:
            return {"error": res.error or "empty answer", "cost_usd": cost}
        # proposals are stored for a human to test on validation; nothing is applied automatically
        self.store.db.execute("INSERT INTO astra_proposals(created_at, kind, payload, status) VALUES(?,?,?,?)",
                              (time.time(), "audit", json.dumps(res.output), "proposed_not_tested"))
        self.store.db.commit()
        return {"audit": res.output, "cost_usd": cost}

    def overview(self, n_analysed: int) -> dict:
        led, q = self.ledger(), self.quality()
        return {"videos_available": len(all_spins()), "videos_analysed_locally": n_analysed, "videos_annotated_by_astra": q.get("annotations", 0),
                "ledger": led, "annotation_quality": q, "stages": [self.plan(s).to_dict() for s in STAGES],
                "proposals": self.store.rows("SELECT id, created_at, kind, payload, status FROM astra_proposals ORDER BY id DESC LIMIT 20"),
                "errors": self.store.rows("SELECT at, purpose, video, error FROM astra_calls WHERE ok=0 ORDER BY id DESC LIMIT 20")}
