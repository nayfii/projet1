"""Dynamic prediction: causal observations -> pocket distribution, sectors, exit estimate."""
from __future__ import annotations

import pickle
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

from ..evaluation.metrics import best_sector
from ..models.learned import sequence_features
from ..models.samples import features_at
from ..wheel import N_POCKETS, POCKET_DEG, WHEEL_ORDER, neighbours


@dataclass
class Prediction:
    t: float  # content time of the last observation used
    abstained: bool
    reason: str = ""
    model: str = ""
    probs: list = field(default_factory=lambda: [1.0 / N_POCKETS] * N_POCKETS)  # by pocket index
    top: list = field(default_factory=list)  # numbers by decreasing probability
    sector: dict = field(default_factory=dict)  # width -> {centre_number, numbers, mass}
    arc_deg: list = field(default_factory=list)  # [start, end] of the 68% arc, rotor frame (0 = zero pocket)
    time_to_exit_s: float = float("nan")
    quality: dict = field(default_factory=dict)
    entropy_bits: float = float(np.log2(N_POCKETS))

    def top_k(self, k: int) -> list:
        return self.top[:k]


class DynamicPredictor:
    def __init__(self, bundle, model: str | None = None, min_gain_bits: float = 0.02):
        self.bundle = bundle
        self.model = model or bundle.info.get("primary_model", "A_physics")
        self.min_gain_bits = min_gain_bits

    @staticmethod
    def load(path: Path, model: str | None = None) -> "DynamicPredictor":
        with Path(path).open("rb") as f:
            return DynamicPredictor(pickle.load(f), model)

    def predict(self, obs_past: np.ndarray, T: float) -> Prediction:
        """`obs_past` must only contain frames already received (the caller's buffer)."""
        feat = features_at(obs_past, T, getattr(self.bundle, "track", None))
        if feat is None:
            return Prediction(t=T, abstained=True, reason="insufficient or unreliable observations")
        df = pd.DataFrame([feat])
        seqs = sequence_features(obs_past, feat)[None] if self.model == "C_temporal" else None
        # single-row inference: one thread (thread pools cost far more than the computation itself)
        with threadpool_limits(limits=1):
            probs = self.bundle.predict(df, seqs, only=self.model)[self.model][0]
            tau, _ = self.bundle.models["A_physics"].predict_exit(df)
        ent = float(-(probs * np.log2(np.clip(probs, 1e-12, 1))).sum())
        order = np.argsort(-probs, kind="stable")
        pr = Prediction(
            t=T, abstained=False, model=self.model, probs=[float(p) for p in probs],
            top=[WHEEL_ORDER[i] for i in order], time_to_exit_s=float(tau[0]), entropy_bits=ent,
            quality={"ball_fit_sd_deg": feat["ball_fit_sd"], "zero_fit_sd_deg": feat["zero_fit_sd"],
                     "n_ball": int(feat["n_ball"]), "span_s": feat["span_ball"], "ball_gap_s": feat["ball_gap"],
                     "ball_speed_deg_s": feat["abs_w"], "rotor_speed_deg_s": feat["abs_wr"]},
        )
        for wd in (3, 5, 7, 9, 11):
            c = int(best_sector(probs[None], wd)[0])
            idx = neighbours(c, wd // 2)
            pr.sector[wd] = {"centre": WHEEL_ORDER[c], "numbers": [WHEEL_ORDER[i] for i in idx],
                             "mass": float(probs[idx].sum()), "chance": wd / N_POCKETS}
        # smallest contiguous arc holding 68% of the mass
        for wd in range(1, N_POCKETS + 1):
            c = int(best_sector(probs[None], wd)[0])
            idx = neighbours(c, wd // 2) if wd % 2 else [(c - wd // 2 + j) % N_POCKETS for j in range(wd)]
            if probs[idx].sum() >= 0.68:
                pr.arc_deg = [float((idx[0] - 0.5) * POCKET_DEG % 360), float((idx[-1] + 0.5) * POCKET_DEG % 360)]
                break
        # abstain when the forecast is indistinguishable from uniform
        if np.log2(N_POCKETS) - ent < self.min_gain_bits:
            pr.abstained, pr.reason = True, "forecast carries no information beyond chance"
        return pr
