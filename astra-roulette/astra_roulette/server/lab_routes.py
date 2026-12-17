"""Research routes: early-prediction reports, latency benchmark, user experiments, Astra teacher
(budget + staged annotation), experimental selection sandbox. Everything is local; the only
network use is the Astra teacher, behind consent + spending limit + per-run authorisation."""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request

from ..astra.teacher import STAGES, AstraTeacher, BudgetError
from ..lab.experiments import ExperimentLab

SANDBOX_SCHEMA = """
CREATE TABLE IF NOT EXISTS sandbox_trials(id INTEGER PRIMARY KEY, created_at REAL, source TEXT, spin_id INTEGER, close_after_s REAL,
    k INTEGER, mode TEXT, numbers TEXT, abstained INTEGER, available INTEGER, content_t REAL, elapsed_s REAL,
    select_ms REAL, render_ms REAL, engine_to_ui_ms REAL, result_number INTEGER, hit INTEGER, resolved_at REAL);
"""


def build_router(ctx, art: Path, data: Path) -> APIRouter:
    r = APIRouter()
    job: dict = {"running": False, "last": None}

    def store():
        st = ctx()["store"]
        st.db.executescript(SANDBOX_SCHEMA)
        return st

    def lab() -> ExperimentLab:
        return ExperimentLab(store(), art / "user_experiments")

    def teacher() -> AstraTeacher:
        return AstraTeacher(store(), data, data / "derived" / "obs", ctx()["calib"])

    def report(name):
        p = art / name
        return json.loads(p.read_text()) if p.exists() else None

    # ------------------------------------------------------------ performance by observation time
    @r.get("/api/early/reports")
    def early_reports():
        return {"validation": report("report_early_val.json"), "test": report("report_early_test.json"),
                "spin_level": report("report_early_spinlevel.json"), "dataset_audit": report("dataset_audit.json"),
                "latency": report("report_latency.json"), "astra_contribution": report("report_astra_contribution.json")}

    # ------------------------------------------------------------ user experiments
    @r.get("/api/lab/experiments")
    def list_experiments():
        rows = lab().list()
        for x in rows:
            x["quality"] = json.loads(x["quality"]) if x["quality"] else None
            x["metadata"] = json.loads(x["metadata"]) if x["metadata"] else {}
            # the typed result of an independent-test experiment is not shown back: it is only for the evaluator
            if x["split"] == "independent_test":
                x["result_number"] = None
        return {"counts": lab().counts(), "experiments": rows}

    @r.post("/api/lab/experiments")
    async def add_experiment(request: Request, result_number: int, session_id: str, wheel_type: str = "", camera_config: str = "",
                             native_fps: float | None = None, launch_visible: bool = False, launch_t_s: float | None = None,
                             notes: str = "", filename: str = "early.mp4"):
        """Body = the early video file (raw bytes). The optional full video is added with PUT .../full."""
        body = await request.body()
        if len(body) < 1000:
            raise HTTPException(400, "empty or truncated video")
        try:
            row = lab().add(body, result_number, session_id, wheel_type, camera_config, native_fps, launch_visible, launch_t_s,
                            {"notes": notes, "filename": filename}, suffix=Path(filename).suffix or ".mp4")
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        if ctx()["calib"] is not None:
            threading.Thread(target=lambda: lab().process(row["id"], ctx()["calib"]), daemon=True).start()
        return {"id": row["id"], "split": row["split"], "status": row["status"]}

    @r.put("/api/lab/experiments/{eid}/full")
    async def add_full(eid: int, request: Request):
        body = await request.body()
        row = lab().get(eid)
        p = Path(row["early_video"]).with_name("full" + Path(row["early_video"]).suffix)
        p.write_bytes(body)
        store().db.execute("UPDATE user_experiments SET full_video=?, status='imported' WHERE id=?", (str(p), eid))
        store().db.commit()
        if ctx()["calib"] is not None:
            threading.Thread(target=lambda: lab().process(eid, ctx()["calib"]), daemon=True).start()
        return {"id": eid}

    # ------------------------------------------------------------ Astra teacher
    @r.get("/api/teacher/overview")
    def teacher_overview():
        n = len(list((data / "derived" / "obs").glob("*.npz"))) if (data / "derived" / "obs").exists() else 0
        o = teacher().overview(n)
        o["job"] = job
        o["consent"] = ctx()["astra_consent"]
        o["api_key_configured"] = bool(os.environ.get("OPENAI_API_KEY"))
        o["user_experiments"] = lab().counts()
        return o

    @r.post("/api/teacher/budget")
    def set_budget(body: dict):
        limit = float(body["limit_usd"])
        if limit < 0:
            raise HTTPException(400, "limit must be >= 0")
        teacher().set_setting("budget_limit_usd", limit)
        if "full_dataset_justified" in body:
            teacher().set_setting("full_dataset_justified", bool(body["full_dataset_justified"]))
        return teacher().ledger()

    def _guard():
        if not ctx()["astra_consent"]:
            raise HTTPException(403, "consent to send wheel-region frames to OpenAI is off")
        if not os.environ.get("OPENAI_API_KEY"):
            raise HTTPException(409, "no OpenAI API key configured on the server")
        if job["running"]:
            raise HTTPException(409, "an Astra job is already running")

    @r.post("/api/teacher/run")
    def run_stage(body: dict):
        """body: {stage: 20|100|500|"all", authorized_usd: amount approved by the user for this run}."""
        _guard()
        stage = body["stage"] if body["stage"] == "all" else int(body["stage"])
        if stage not in STAGES:
            raise HTTPException(400, f"stage must be one of {STAGES}")
        t, auth = teacher(), float(body.get("authorized_usd", 0))
        plan = t.plan(stage)
        if not plan.allowed:
            raise HTTPException(409, plan.reason)
        if auth < plan.cost_high:
            raise HTTPException(409, f"authorisation {auth:.2f} USD is below the upper estimate {plan.cost_high:.2f} USD")

        def work():
            job.update(running=True, last={"stage": stage, "started_at": time.time(), "done": 0, "target": plan.target, "spent_usd": 0.0})
            try:
                out = t.run_stage(stage, auth, progress=lambda d, n, s: job["last"].update(done=d, spent_usd=s))
                job["last"].update(result=out, finished_at=time.time())
            except (BudgetError, Exception) as e:  # noqa: BLE001 - reported to the UI
                job["last"].update(error=f"{type(e).__name__}: {e}", finished_at=time.time())
            finally:
                job["running"] = False
        threading.Thread(target=work, daemon=True).start()
        return {"started": True, "plan": plan.to_dict()}

    @r.post("/api/teacher/audit")
    def audit(body: dict):
        _guard()
        rep = {"early_validation": report("report_early_val.json"), "exit_validation": report("report_val.json"),
               "spin_level": report("report_early_spinlevel.json"), "latency": report("report_latency.json")}
        try:
            return teacher().audit(rep, float(body.get("authorized_usd", 0)))
        except BudgetError as e:
            raise HTTPException(409, str(e)) from e

    # ------------------------------------------------------------ selection sandbox (simulation only)
    @r.post("/api/sandbox/trials")
    def add_trial(body: dict):
        st = store()
        cur = st.db.execute(
            "INSERT INTO sandbox_trials(created_at, source, spin_id, close_after_s, k, mode, numbers, abstained, available, content_t,"
            " elapsed_s, select_ms, render_ms, engine_to_ui_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (time.time(), body.get("source", ""), body.get("spin_id"), body.get("close_after_s"), body.get("k"), body.get("mode"),
             json.dumps(body.get("numbers", [])), int(bool(body.get("abstained"))), int(bool(body.get("available", True))),
             body.get("content_t"), body.get("elapsed_s"), body.get("select_ms"), body.get("render_ms"), body.get("engine_to_ui_ms")))
        st.db.commit()
        return {"id": cur.lastrowid}

    @r.post("/api/sandbox/trials/{tid}/result")
    def resolve_trial(tid: int, body: dict):
        st = store()
        row = st.rows("SELECT numbers, result_number FROM sandbox_trials WHERE id=?", (tid,))
        if not row:
            raise HTTPException(404, "unknown trial")
        if row[0]["result_number"] is not None:
            raise HTTPException(409, "trial already resolved")  # a locked selection is compared once, never edited
        res = int(body["result_number"])
        st.db.execute("UPDATE sandbox_trials SET result_number=?, hit=?, resolved_at=? WHERE id=?",
                      (res, int(res in json.loads(row[0]["numbers"])), time.time(), tid))
        st.db.commit()
        return {"id": tid, "hit": res in json.loads(row[0]["numbers"])}

    @r.get("/api/sandbox/trials")
    def trials(limit: int = 200):
        st = store()
        rows = st.rows("SELECT * FROM sandbox_trials ORDER BY id DESC LIMIT ?", (limit,))
        for x in rows:
            x["numbers"] = json.loads(x["numbers"])
        groups = {}
        for x in st.rows("SELECT close_after_s c, k, COUNT(*) n, SUM(hit) hits, SUM(abstained) abst, AVG(select_ms) sel, AVG(render_ms) ren"
                         " FROM sandbox_trials WHERE result_number IS NOT NULL AND available=1 GROUP BY close_after_s, k"):
            played = x["n"] - (x["abst"] or 0)
            groups[f"{x['c']:g}s/top{x['k']}"] = {"resolved": x["n"], "abstained": x["abst"] or 0, "hits": x["hits"] or 0,
                                                 "hit_rate_all": (x["hits"] or 0) / x["n"], "chance": x["k"] / 37,
                                                 "played": played, "mean_select_ms": x["sel"], "mean_render_ms": x["ren"]}
        return {"trials": rows, "summary": groups, "note": "simulation only: no stake, no account, no external action"}

    return r
