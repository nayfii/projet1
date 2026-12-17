"""Deterministic, locked 70/15/15 split.

The dataset ships no session or wheel metadata (verified: file names only carry set and
spin index), so the split is per spin, by a salted hash of the spin key. The test split is
"locked": research code must go through `spins(split)` and only the final evaluation
command may request split="test" (it records each use in runs/test_access.log).
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

SALT = "astra-roulette-split-v1"
SET_SIZES = {1: 438, 2: 430, 3: 326, 4: 509}


@dataclass(frozen=True, order=True)
class SpinKey:
    set: int
    spin: int

    @property
    def name(self) -> str:
        return f"S{self.set}_{self.spin}"

    def input_path(self, root: Path) -> Path:
        return Path(root) / f"S{self.set}" / f"S{self.set}_INPUT_{self.spin}.mp4"

    def output_path(self, root: Path) -> Path:
        return Path(root) / f"S{self.set}" / f"S{self.set}_OUTPUT_{self.spin}.mp4"


def split_of(key: SpinKey) -> str:
    h = int(hashlib.sha256(f"{SALT}:{key.set}:{key.spin}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return "train" if h < 0.70 else ("val" if h < 0.85 else "test")


def all_spins() -> list[SpinKey]:
    return [SpinKey(s, i) for s, n in SET_SIZES.items() for i in range(1, n + 1)]


def spins(split: str) -> list[SpinKey]:
    assert split in ("train", "val", "test")
    return [k for k in all_spins() if split_of(k) == split]
