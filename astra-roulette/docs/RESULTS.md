# Results (v0.1, 2026-12-17)

All numbers below were produced by the code in this repository on the RouletteVision dataset
(one automatic wheel, one fixed camera). Nothing is extrapolated. "Chance" = uniform over 37
pockets: top-1 2.70 %, top-3 8.11 %, top-5 13.51 %, top-7 18.92 %, top-10 27.03 %,
log loss ln 37 = 3.611.

## 1. Data actually usable
| | |
|---|---|
| Spins downloaded / checksums verified | 1 703 / 1 703 (3 406 videos, 13.7 GB) |
| Native content rate | 25 fps inside a 30 fps container (≈17 % repeated frames, detected and ignored) |
| Spins with a confident result reading (≥ 80 % agreement over the final rest) | 1 595 (108 uncertain or unreadable) |
| Spins usable for forecasting (result + detected track exit) | 1 534 |
| Split (salted hash, fixed before any modelling) | train 1 190 · validation 264 · test 249 spins |

The dataset has **no result labels**; the winning pocket is read by our own vision pipeline.
Manual check: 8 random spins compared by eye with the on-screen result banner → 8/8 correct.
That is a small sample; the label error rate is not measured precisely.

## 2. Measurement quality
| Quantity | Status | Accuracy |
|---|---|---|
| Rotor angle (zero pocket) | measured | residual 0.58° (p95 2.4°) after projective calibration |
| Ball angle on the track | measured when visible (it leaves the picture at the top and bottom of each lap) | residual 0.84° (p95 3.1°) |
| Ball / rotor angular speed, deceleration | estimated (local fits) | uncertainty reported with every forecast |
| Track tilt, friction, drop zone | estimated from train spins | see `physics/track.py` |
| Ball spin, exact bounce impulses, deflector contacts | **not observable** from this camera | treated as noise |

## 3. Physical events, judged separately (locked test set)
| Forecast made … before exit | Exit time error (median / p90) | Exit position error (median / p90) |
|---|---|---|
| 0.5 s | 0.12 s / 0.92 s | 17° / 90° |
| 1.0 s | 0.12 s / 1.00 s | 16° / 106° |
| 2.0 s | 0.13 s / 1.60 s | 20° / 123° |

Track exit is forecast well for most spins, with a heavy tail (≈ 1 spin in 10 badly wrong).
After the exit: the fall lasts 1.6–4.0 s (p10–p90, median 2.6 s) and the ball ends in the pocket
of its first rotor contact only 5 % of the time, within ±2 pockets 25 % of the time. **The
bounce stage is where almost all the information is lost.**

## 4. Final pocket — locked test set, evaluated once (`test_access.log`)
Forecasts made 0.5–2 s before the ball leaves the track; one row per model.
Rates are averaged per spin; intervals are spin-level bootstrap 95 % CIs.

| Model | Top-10 hit rate (chance 27.0 %) | Log-loss gain vs chance (nats; > 0 is better) | P(gain ≤ 0) |
|---|---|---|---|
| A — physics only | 30.9 % [25.4, 36.7] | +0.006 [−0.017, +0.029] | 0.32 |
| B — gradient boosting | 31.9 % [27.4, 36.5] | +0.003 [−0.013, +0.018] | 0.37 |
| C — temporal network (GRU) | 28.4 % [24.3, 32.6] | −0.002 [−0.012, +0.006] | 0.70 |
| **D — hybrid (physics + learning)**, selected on validation | 31.4 % [26.3, 36.5] | +0.014 [−0.007, +0.032] | 0.09 |
| E — hybrid supervised by Astra | **not measured** (no valid API key) | | |

On validation the same models showed a larger and significant gain (D: +0.026 nats
[+0.007, +0.045], top-10 35.9 %). On the independent test set the gain shrinks and its
confidence interval includes zero.

**Honest reading**
- Exact number: no evidence of better-than-chance prediction (test top-1 for D: 3.2 %, p = 0.16).
- Wide sectors: a small edge is suggested (≈ +4 points on top-10) on both validation and test,
  but on the test set alone it is **not statistically established** at the 5 % level.
- Pooled per-forecast p-values printed by the training log (e.g. p ≈ 1e-4 for top-10 on test)
  overstate the evidence because several forecasts of the same spin are correlated; the
  spin-level bootstrap above is the figure to trust.
- The temporal network brought nothing and would be dropped; the hybrid is kept as the live
  model with the caveat above. More independent spins are needed to settle the question.
- Everything is specific to this wheel, this camera and this dataset. No claim is made about
  any other wheel or about live streams.

## 5. Replay-as-Live (validation spins, full live engine, frames delivered causally)
REPLAY_TABLE

## 6. Latency (measured, per unique 1080p frame, 4 shared CPU cores, no GPU)
LATENCY_TABLE

Targets from the specification (60 fps capture, < 100 ms local update) are goals: the local
update budget is met on this machine; 60 fps capture was not tested and would add nothing
on 25 fps content.

## 7. What was not measured
- Astra (model E, video understanding, persistent reasoning): never called for real.
- Capture on macOS / Windows; Electron shell.
- Any live source other than the dataset replayed on screen.
- Robustness to a different wheel, camera angle or lighting (calibration is specific).
