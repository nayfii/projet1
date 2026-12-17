"""European single-zero wheel layout. Sectors are physical neighbours, never numeric ones."""
from __future__ import annotations

import numpy as np

# Clockwise pocket order starting at zero.
WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5,
               24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]
N_POCKETS = 37
POCKET_DEG = 360.0 / N_POCKETS
INDEX_OF = {n: i for i, n in enumerate(WHEEL_ORDER)}


def pocket_index_from_rel_angle(rel_deg) -> np.ndarray:
    """Pocket index (0 = zero, clockwise) from angle relative to the centre of the zero pocket."""
    return np.round(np.asarray(rel_deg, float) / POCKET_DEG).astype(int) % N_POCKETS


def number_from_rel_angle(rel_deg) -> int:
    return WHEEL_ORDER[int(pocket_index_from_rel_angle(rel_deg))]


def circ_dist_pockets(i, j) -> np.ndarray:
    d = np.abs(np.asarray(i) - np.asarray(j)) % N_POCKETS
    return np.minimum(d, N_POCKETS - d)


def neighbours(index: int, half_width: int) -> list[int]:
    """Indices of the physical sector centred on `index` with `half_width` pockets on each side."""
    return [(index + k) % N_POCKETS for k in range(-half_width, half_width + 1)]


def wrap180(a):
    return (np.asarray(a, float) + 180.0) % 360.0 - 180.0
