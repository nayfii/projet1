# Status (v0.2 — Master Upgrade 2.0, 2026-12-17)

## Done and verified
- Dataset pipeline: download, checksum verification, manifest, locked 70/15/15 split.
- Vision: projective calibration, causal tracker (rotor angle, ball on track, ball in pocket,
  duplicate-frame detection, automatic re-registration after resize / camera change).
- Offline extraction of all 1 703 spins; result reading (spot-checked 8/8 by eye).
- Physics: kinematics, tilted-track + drop-zone model, exit-time / exit-position forecasts.
- Models A (physics), B (gradient boosting), C (temporal network), D (hybrid) trained,
  tuned on validation, evaluated once on the locked test set.
- Evaluation: top-k, sectors, angular error, log loss, Brier, calibration, binomial tests,
  spin-level bootstrap.
- Live engine: phases, dynamic forecasts, abstention, result reading, per-stage latency,
  SQLite log of every forecast before the result is known.
- Replay-as-Live with degradations (frame loss, bursts, JPEG, half resolution, resolution
  switch, slow-down, latency, camera change).
- Server (FastAPI + WebSocket), React UI (Live, Training, Astra, Research), production build.
- Automated tests: 12 (geometry, wheel, metrics, causality / no future access, Astra protocol).

- **Early-prediction protocol** (1–5 s of observation, causal, result joined only by the evaluator), trained,
  validated and evaluated on the locked test set; dataset audit showing the launch is not in the recordings.
- **Locked forecasts in the live engine** at 1, 2, 3, 4, 5 s after the first detection of the ball (never rewritten,
  monotonic timestamp, stored before the result).
- **Selection sandbox** (local simulation): roulette grid, automatic highlight, physical sectors, distribution, chronometer,
  simulated closing, automatic lock, timestamp, comparison with the observed result, trial log. Verified in Chromium.
- **Latency benchmark** per stage (median / p95 / p99 / max, monotonic ns clock) + elementary operations.
- **User experiments**: import form (early video, optional full video, real result, wheel, camera, fps, launch visible or not,
  session id), automatic per-session split train / validation / independent test, analysis by the local tracker.
- **Performance dashboard** by observation time, with chance and classical-physics references, calibration, abstention,
  latency, Astra contribution (shown as "not measured").
- Automated tests: 17.

## Partial
- **Astra Teacher Engine + Astra Training Center**: annotation with client-side `video_read`, verification of each annotation
  against local measurements with an uncertainty, token/cost ledger, spending limit, per-run authorisation, staged roll-out
  20 → 100 → 500 → full (locked), cache, audit of reports with stored (never auto-applied) proposals, with/without comparison.
  **All of it is tested only with a scripted transport: the API key is expired, so zero real calls, zero real cost, zero
  annotations.** Cost figures shown before the first real calls are a-priori bounds labelled as such.
- User experiments are stored, split and analysed, but **not yet merged into the training tables** (`ExperimentLab.spins()`
  provides them; the training command does not read them yet). A wheel/camera different from the calibrated one is flagged
  "calibration mismatch" and cannot be used until a calibration is made for it.
- Live Learning Lab: replay-as-live, locks, reveal, evaluation and logging work; the "Astra analyses the weaknesses" step is
  implemented (audit) but never run for real; proposals are tested by hand, not automatically.
- The live engine uses the model trained on "seconds before exit"; the early tables use a model trained on "seconds of
  observation". One unified model for both is the next clean-up.
- Screen capture: `getDisplayMedia` path implemented and exercised on Linux (Chromium
  capturing a video-player window under a virtual display). **Not run on macOS or Windows.**
- Electron shell (`desktop/`): written, never launched.
- Astra engine: complete code path, tested only with a scripted transport that replays the
  documented API shapes. The available API key is expired → no real call, model E unmeasured.
- Calibration: automatic for this wheel/camera family only. A different wheel needs a new
  calibration run on recorded spins; there is no in-app calibration wizard.
- Continuous-learning loop: experiments, model versions and reports are logged and shown;
  retraining is a command, not a button, and nothing is auto-promoted.

## Not started
- Native ScreenCaptureKit / Windows Graphics Capture bindings.
- Persistent-reasoning research audits with Astra (option exists, never exercised).
- Installer / packaging / code signing.
- Any dataset other than RouletteVision.

## Next improvements justified by the data
1. Record spins **including the launch** (user experiments): the only way to answer the 4–5 s question for real.
2. Process frames at half resolution: same accuracy in the replay test, vision p95 10 ms instead of 28 ms.
3. Run the 20-video Astra benchmark once a valid key and a budget are given; continue only if annotations agree with local
   measurements and bring a measurable gain on validation.
4. More independent spins: the sector-level edge (~+5 points on top-10) is at the limit of significance with ~215 test spins.

## Known issues and risks
- The locked test set has been read twice (once per protocol); it must not be used again for model decisions.
- OS-level screen capture could not be exercised in the Linux test container (browser test uses an injected stream).
- Predictive edge is small and not statistically established on the test set (see RESULTS).
- Result labels come from our own reader; their error rate is only spot-checked.
- 108 of 1 703 spins have no confident result reading; ≈ 10 % of exit forecasts are badly off.
- The ball is out of the picture for part of each lap; long-horizon forecasts (> 2 s) are
  available for a minority of spins and are no better than chance.
- The dataset and its reference repository declare no licence: videos and derived artifacts
  are deliberately not committed.
- This folder lives inside an unrelated product repository; moving it to its own repository
  is the owner's decision.
