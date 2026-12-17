"""GPT-6.3 Astra client (OpenAI Responses API), written against the official docs
(developers.openai.com/api/docs, checked 2026-12-17):

  * model id `gpt-6.3-astra`, endpoint POST /v1/responses
  * reasoning effort: low | medium | high | xhigh | max  (we use `max` for deep audits)
  * video understanding: tool {"type": "video_read", "execution": "client"} + content part
    {"type": "input_video_reference", "execution": "client", "video_id": ...}; the model emits
    `video_read_call` items (start_seconds, end_seconds, frames.fps/size/crop) that the app
    answers with `video_read_call_output` (frames as data URLs, strictly increasing timestamps),
    and may ask for metadata (answered with `video_metadata_call_output`).
  * function calling: tools {"type": "function", name, parameters, strict}; `function_call`
    items answered with `function_call_output`.
  * structured outputs: text.format = {"type": "json_schema", name, schema, strict}.
  * stateless continuation: store=false, include=["reasoning.encrypted_content"], and the full
    previous output is appended to the input before the new results.

Client-side video reads are used on purpose: the recording never leaves the machine as a file;
only the frames Astra asks for (cropped to the wheel) are sent.

The transport is injectable so the protocol is unit-tested without network. NOTE: no live call
could be made while building this (the API key available was expired), see docs/STATUS.md.
"""
from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass, field
from typing import Callable

MODEL = "gpt-6.3-astra"
API_URL = "https://api.openai.com/v1/responses"


class AstraError(RuntimeError):
    pass


def http_transport(api_key: str | None = None, timeout: float = 600.0) -> Callable[[dict], dict]:
    import httpx

    key = api_key or os.environ.get("OPENAI_API_KEY")
    if not key:
        raise AstraError("OPENAI_API_KEY is not set")

    def send(payload: dict) -> dict:
        r = httpx.post(API_URL, json=payload, headers={"Authorization": f"Bearer {key}"}, timeout=timeout)
        if r.status_code >= 400:
            try:
                msg = r.json().get("error", {}).get("message", r.text[:200])
            except Exception:  # noqa: BLE001
                msg = r.text[:200]
            raise AstraError(f"OpenAI API error {r.status_code}: {msg}")
        return r.json()

    return send


@dataclass
class AstraResult:
    output: dict | None  # parsed structured output
    latency_s: float
    rounds: int
    tool_calls: list = field(default_factory=list)  # [{name, arguments}] functions Astra invoked
    video_reads: list = field(default_factory=list)  # [{start, end, fps, n_frames}]
    usage: dict = field(default_factory=dict)
    error: str | None = None


class AstraClient:
    def __init__(self, transport: Callable[[dict], dict] | None = None, effort: str = "max", max_rounds: int = 12):
        self._transport, self.effort, self.max_rounds = transport, effort, max_rounds

    @property
    def transport(self):
        if self._transport is None:
            self._transport = http_transport()
        return self._transport

    def run(self, instructions: str, user_text: str, schema: dict, schema_name: str,
            functions: dict[str, tuple[dict, Callable[[dict], object]]] | None = None,
            video=None) -> AstraResult:
        """One agentic exchange. `functions`: name -> (tool definition, python callable).
        `video`: object with .video_id, .metadata() and .read(start, end, fps, size, crop)."""
        t0 = time.time()
        tools = [d for d, _ in (functions or {}).values()]
        content = [{"type": "input_text", "text": user_text}]
        if video is not None:
            tools.append({"type": "video_read", "execution": "client"})
            content.insert(0, {"type": "input_video_reference", "execution": "client", "video_id": video.video_id})
        inp: list = [{"role": "user", "content": content}]
        res = AstraResult(None, 0.0, 0)
        try:
            for _ in range(self.max_rounds):
                payload = {
                    "model": MODEL, "instructions": instructions, "input": inp, "tools": tools,
                    "reasoning": {"effort": self.effort}, "store": False,
                    "include": ["reasoning.encrypted_content"],
                    "text": {"format": {"type": "json_schema", "name": schema_name, "schema": schema, "strict": True}},
                }
                resp = self.transport(payload)
                res.rounds += 1
                for k, v in (resp.get("usage") or {}).items():
                    if isinstance(v, (int, float)):
                        res.usage[k] = res.usage.get(k, 0) + v
                out_items = resp.get("output", [])
                inp.extend(out_items)
                pending = []
                for item in out_items:
                    typ = item.get("type")
                    if typ == "function_call":
                        name = item.get("name")
                        args = json.loads(item.get("arguments") or "{}")
                        res.tool_calls.append({"name": name, "arguments": args})
                        try:
                            value = functions[name][1](args) if functions and name in functions else {"error": "unknown tool"}
                        except Exception as e:  # noqa: BLE001 - reported to the model, not raised
                            value = {"error": f"tool failed: {type(e).__name__}"}
                        pending.append({"type": "function_call_output", "call_id": item["call_id"], "output": json.dumps(value)})
                    elif typ == "video_metadata_call" and video is not None:
                        pending.append({"type": "video_metadata_call_output", "execution": "client",
                                        "call_id": item["call_id"], "output": video.metadata()})
                    elif typ == "video_read_call" and video is not None:
                        fr = item.get("frames") or {}
                        frames = video.read(item.get("start_seconds", 0.0), item.get("end_seconds"), fr.get("fps", 2),
                                            fr.get("size"), fr.get("crop"))
                        res.video_reads.append({"start": item.get("start_seconds"), "end": item.get("end_seconds"),
                                                "fps": fr.get("fps"), "n_frames": len(frames)})
                        output = {"frames": frames} if frames else "No frames available for this interval; request a range inside the buffered segment."
                        pending.append({"type": "video_read_call_output", "call_id": item["call_id"], "execution": "client",
                                        "status": "completed", "output": output})
                if not pending:
                    text = resp.get("output_text") or _output_text(out_items)
                    res.output = json.loads(text) if text else None
                    break
                inp.extend(pending)
            else:
                res.error = "max rounds reached without a final answer"
        except (AstraError, json.JSONDecodeError, KeyError) as e:
            res.error = f"{type(e).__name__}: {e}"
        res.latency_s = time.time() - t0
        return res


def _output_text(items: list) -> str:
    parts = []
    for it in items:
        if it.get("type") == "message":
            for c in it.get("content", []):
                if c.get("type") == "output_text":
                    parts.append(c.get("text", ""))
    return "".join(parts)
