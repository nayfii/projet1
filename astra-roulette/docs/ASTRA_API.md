# GPT-6.3 Astra — what was verified and how it is used

Source: official OpenAI documentation (developers.openai.com/api/docs), read on 2026-12-17.
Nothing below was assumed from memory; features we could not confirm in the docs are not used.

| Capability | Documented form | Use in this project |
|---|---|---|
| Model | `gpt-6.3-astra`, Responses API; inputs text / image / audio | `astra/client.py` |
| Reasoning effort | `low` … `xhigh`, `max` | `max` for audits (never on the fast path) |
| Video understanding | tool `{"type":"video_read","execution":"client"}`; content part `input_video_reference`; the model emits `video_read_call`, we answer with `video_read_call_output` (frames, strictly increasing timestamps) | client-side execution: only frames from our own sliding buffer, cropped to the wheel |
| Function calling | `{"type":"function", name, parameters, strict}` → `function_call_output` | 7 internal read-only tools (measurements, model outputs, latency, calibration…) |
| Structured outputs | `text.format` = `json_schema` | audit verdict (`trust` / `widen` / `abstain`, hypotheses, anomalies) |
| Stateless continuation | `store:false` + `include:["reasoning.encrypted_content"]` | default, nothing stored at OpenAI by our request |
| Persistent reasoning (beta) | `reasoning.experimental.persistent.deadline`, `clock` tool, `background:true` | implemented as an option for long research audits; **never exercised** |

## Rules enforced in code
- Astra never produces a measurement or a probability. Its structured answer can only keep,
  widen (blend towards uniform) or suppress the local forecast (`astra/engine.py::apply_supervision`).
- Asynchronous thread; the local engine never waits for it.
- Staleness: an answer is applied only if it concerns the current spin and the ball has not
  left the track since the request; otherwise it is logged as `stale` and ignored.
- Nothing is sent without the explicit consent switch (off at every start).

## Honest status
The API key present in the environment is **expired** (`expired_secret_key`). Every Astra code
path was therefore tested only against a scripted transport that replays the documented
message shapes (`tests/test_astra.py`). No real Astra response has ever been received, so
"with Astra vs without Astra" (model E) is **not measured**.

## Teacher engine (Master Upgrade 2.0)
`astra/teacher.py` uses the same documented features (Responses API, `video_read` with client execution, structured
outputs, reasoning effort `max`) for offline work: clip annotation and report audits. GPT-6.3 Astra cannot be fine-tuned;
nothing here changes its weights — its output only supervises local models (flags, abstention, proposals).
Guards: consent switch, spending limit, per-run authorisation at least equal to the upper cost estimate, progressive
stages (20 → 100 → 500 → full dataset locked until explicitly justified), cache by (video, prompt version), test split
never sent, three consecutive API errors stop a run. Price table: 8 USD / 40 USD per million input / output tokens
(pricing page, 2026-12-17), editable. Cost before any real call: 0.30–1.10 USD per video **assumed, not measured**.
Status: never run against the real API.
