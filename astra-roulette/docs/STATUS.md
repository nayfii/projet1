# Status (v0.1, 2026-12-17)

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

## Partial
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

## Known issues and risks
- Predictive edge is small and not statistically established on the test set (see RESULTS).
- Result labels come from our own reader; their error rate is only spot-checked.
- 108 of 1 703 spins have no confident result reading; ≈ 10 % of exit forecasts are badly off.
- The ball is out of the picture for part of each lap; long-horizon forecasts (> 2 s) are
  available for a minority of spins and are no better than chance.
- The dataset and its reference repository declare no licence: videos and derived artifacts
  are deliberately not committed.
- This folder lives inside an unrelated product repository; moving it to its own repository
  is the owner's decision.
