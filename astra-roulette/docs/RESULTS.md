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
| Condition | Result read live (agreement with offline label) | Top-10 at 1 s before exit, all spins | Log loss at 1 s (chance 3.611) | Abstention at 1 s | Vision p95 |
|---|---|---|---|---|---|
| ideal | 100 % read, 99.3 % agree | 34.1 % (p=0.04) | 3.587 | 14 % | 28 ms |
| realistic | 100 % read, 99.3 % agree | 26.1 % (p=0.63) | 3.601 | 26 % | 14 ms |
| drop10 | 99 % read, 100.0 % agree | 29.0 % (p=0.33) | 3.597 | 18 % | 28 ms |
| half_res | 99 % read, 99.3 % agree | 33.3 % (p=0.06) | 3.585 | 14 % | 10 ms |
| jpeg30 | 100 % read, 99.3 % agree | 32.6 % (p=0.09) | 3.586 | 14 % | 27 ms |
| latency300 | 100 % read, 99.3 % agree | 32.6 % (p=0.09) | 3.589 | 31 % | 28 ms |
| camera_change | 99 % read, 99.3 % agree | 22.5 % (p=0.91) | 3.609 | 59 % | 71 ms |

138 validation spins per condition. With so few spins no single condition is individually significant; the table shows that degradations do not break the engine (result still read correctly, same order of accuracy), not that any condition beats chance.

## 6. Latency (measured, per unique 1080p frame, 4 shared CPU cores, no GPU)
| Stage | n | median | p95 | p99 | max |
|---|---|---|---|---|---|
| decode | 2450 | 1.692 ms | 2.972 | 4.945 | 13.53 |
| preprocess | 2450 | 0.195 ms | 0.289 | 0.361 | 2.67 |
| vision | 2450 | 19.716 ms | 23.642 | 27.289 | 249.08 |
| features | 89 | 1.310 ms | 1.649 | 1.878 | 2.11 |
| inference | 82 | 6.006 ms | 7.099 | 8.056 | 8.27 |
| selection | 82 | 0.079 ms | 0.133 | 0.195 | 0.28 |
| serialise | 2450 | 0.116 ms | 0.177 | 0.216 | 0.82 |
| local_total | 2450 | 20.101 ms | 28.559 | 34.994 | 249.24 |
| select_top5_and_sector | 2000 | 0.010 ms | 0.015 | 0.033 | 0.12 |
| argmax_only | 2000 | 0.001 ms | 0.002 | 0.003 | 0.05 |
| lock_record | 2000 | 0.001 ms | 0.002 | 0.003 | 0.13 |

Clock: `time.perf_counter_ns`. The 249 ms maximum is the first frame (lookup tables are built once). Browser side, measured in the UI during the end-to-end run: selection decided 0.2–0.4 ms after the engine message is received, shown on screen 22–28 ms later (one display frame). Screen acquisition + JPEG + loopback round trip measured earlier: median 49 ms, p95 115 ms. Astra round trip: not measured (no real call).

Targets from the specification (60 fps capture, < 100 ms local update) are goals: the local
update budget is met on this machine; 60 fps capture was not tested and would add nothing
on 25 fps content.

## 8. Early prediction: accuracy after 1–5 s of observation (Master Upgrade 2.0)

**Time origin.** The dataset does not contain the launch: at the first frame the ball is already circling and slowing down (median 143°/s; input clips last 2.3–6.5 s, median 3.9 s). "N seconds" below therefore means N seconds after the start of the clip; the real launch time is unknown. A forecast after N s uses only frames up to N s; the result is joined afterwards by the evaluator.

Share of spins where the ball is still on the track (forecast still meaningful): 1 s: 87 %, 2 s: 77 %, 3 s: 53 %, 4 s: 34 %, 5 s: 18 %. Median time left before the ball leaves the track: 1 s: 2.4 s, 2 s: 1.7 s, 3 s: 1.4 s, 4 s: 1.1 s, 5 s: 1.1 s.

Model selected on validation for this protocol: **A — physics** (log loss 3.602 vs 3.611). Locked test set, second and last access (logged):

| Observation | measurable spins | top-1 (2.7 %) | top-5 (13.5 %) | top-10 (27.0 %) | median angular error (90°) | log loss (3.611) |
|---|---|---|---|---|---|---|
| 1 s | 214 | 4.2 % | 16.8 % | 29.9 % (p=0.191) | 84° | 3.601 |
| 2 s | 188 | 3.7 % | 16.0 % | 33.0 % (p=0.042) | 73° | 3.603 |
| 3 s | 130 | 4.6 % | 19.2 % | 36.2 % (p=0.014) | 71° | 3.588 |
| 4 s | 89 | 1.1 % | 18.0 % | 38.2 % (p=0.014) | 74° | 3.584 |
| 5 s | 48 | 4.2 % | 18.8 % | 45.8 % (p=0.004) | 64° | 3.581 |

Spin-level bootstrap, 1–5 s pooled, model A: test top-10 32.9 % [27.7, 38.3], log-loss gain +0.0111 nats [-0.0050, +0.0271], P(gain ≤ 0) = 0.09; validation top-10 32.2 %, gain +0.0111 [-0.0058, +0.0278].
(Not selected, reported for transparency: hybrid D on test, gain +0.0087 [+0.0028, +0.0145] — a post-hoc observation, not a claim.)

**Reading.** (1) No horizon gives evidence for the exact number. (2) For wide sectors the same small edge as in section 4 appears (about +6 points on top-10), with a top-10 interval just above chance and a log-loss interval that still includes zero: suggestive, not established. (3) Accuracy does not clearly improve from 1 s to 5 s; the rows at 4 s and 5 s rest on 89 and 48 spins and their apparent rise is within noise. (4) Four seconds is not shown to be sufficient — nor insufficient: this dataset cannot answer the question for a real launch, because the launch is not in it. Recordings that include the launch (user experiments) are required.

The test set has now been read twice (once per protocol). Any further model change must be judged on validation and on new independent recordings, not on this test set again.

## 7. What was not measured
- Astra (model E, video understanding, persistent reasoning): never called for real.
- Capture on macOS / Windows; Electron shell. In the Linux test container Chromium could not open an OS capture source, so the browser test injects the video as a canvas stream: the OS-level capture step itself is untested.
- The live engine's own locks at 1–5 s over many spins (the tables use the offline causal pipeline with the same features; the live exit detector differs slightly: on 60 spins it was never early after the fix, late by > 0.5 s in 13 %).
- Any live source other than the dataset replayed on screen.
- Robustness to a different wheel, camera angle or lighting (calibration is specific).
