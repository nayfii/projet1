# ASTRA Live Roulette Intelligence — research prototype (v0.1)

Experimental software that watches a physical roulette wheel through screen capture, measures
the ball and the rotor in real time, and tests **scientifically** whether the outcome can be
forecast better than chance. It has no betting feature. Results (including the negative ones)
are in [`docs/RESULTS.md`](docs/RESULTS.md); what is done / not done is in
[`docs/STATUS.md`](docs/STATUS.md).

> This folder is independent from the rest of the repository (the SME workspace product).

## Layout
```
astra_roulette/
  dataset/      download + verify RouletteVision, locked 70/15/15 split
  vision/       projective wheel geometry, calibration, causal frame tracker
  pipeline/     offline extraction of observations + result reading
  physics/      kinematics, tilted-track / drop-zone model
  models/       A physics, B gradient boosting, C temporal network, D hybrid, density layer
  evaluation/   top-k, sectors, log loss, Brier, calibration, tests against chance
  experiments/  training + validation, Replay-as-Live backtest, locked final test
  live/         fast local engine, dynamic predictor, replay source, SQLite store
  astra/        GPT-6.3 Astra client, sliding video buffer, supervision engine (E), teacher engine (annotation, budget)
  lab/          user experiments (import, per-session split)
  bench/        latency benchmark
  server/       FastAPI + WebSocket (loopback)
ui/             React + TypeScript desktop UI (Live, Training, Astra, Research)
desktop/        Electron shell (not yet run on macOS / Windows)
tests/          automated tests (causality, geometry, metrics, Astra protocol)
```

## Install
```bash
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
cd ui && npm install && npm run build
```

## Reproduce the study
```bash
python -m astra_roulette.dataset.download --root data                    # 13.7 GB, checksums verified
python -m astra_roulette.vision.calibrate --data data --out artifacts/calibration.npz
python -m astra_roulette.pipeline.extract --data data --calib artifacts/calibration.npz --out data/derived/obs
python -m astra_roulette.experiments.run --obs data/derived/obs --out runs/exp1          # train + validation
python -m astra_roulette.experiments.replay_eval --data data --obs data/derived/obs \
    --calib artifacts/calibration.npz --bundle runs/exp1/bundle.pkl --split val --conditions ideal,realistic
python -m astra_roulette.experiments.run --obs data/derived/obs --out runs/exp1 --final-test   # once, locked test set
```

## Run the application
```bash
ASTRA_DATA=data ASTRA_ARTIFACTS=artifacts uvicorn astra_roulette.server.app:app --host 127.0.0.1 --port 8765
```
Open http://127.0.0.1:8765 next to the window showing the roulette, click **Choisir la source**,
pick that window in the system dialog, then **Démarrer l'analyse**. Without a live source,
**Replay as Live** plays a dataset spin through exactly the same engine (labelled simulation).

Astra (optional): export `OPENAI_API_KEY` before starting the server and enable the consent
switch in the Astra tab. See [`docs/ASTRA_API.md`](docs/ASTRA_API.md) and [`docs/SECURITY.md`](docs/SECURITY.md).

## Early-prediction study, latency benchmark, UI check
```bash
python -m astra_roulette.experiments.run --obs data/derived/obs --out runs/early1 --protocol early          # 1-5 s of observation
python -m astra_roulette.bench.latency --data data --calib artifacts/calibration.npz --bundle artifacts/bundle.pkl --out artifacts/report_latency.json
cd ui && node ../scripts/ui_e2e.cjs data/S1/S1_INPUT_1.mp4 data/S1/S1_OUTPUT_1.mp4 /tmp/shots                 # server must be running
```
Reports read by the UI live in the artifacts folder (`report_early_val.json`, `report_early_test.json`,
`report_early_spinlevel.json`, `dataset_audit.json`, `report_latency.json`).

Tabs: **Live** (capture / replay), **Sandbox** (automatic selection on a simulated grid), **Performance 1–5 s**,
**Training Center** (import your own experiments), **Astra Training** (budget, staged annotation), **Astra Intelligence**, **Research Center**.

## Tests
```bash
pytest -q
cd ui && npm run build     # type check + production build
```
