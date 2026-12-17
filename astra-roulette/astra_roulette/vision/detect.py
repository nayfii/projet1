"""Low-level, per-frame detectors (no temporal state)."""
from __future__ import annotations

import cv2
import numpy as np


def green_zero_centroid(frame_bgr: np.ndarray, roi_mask: np.ndarray | None, min_area: float):
    """Centroid (x, y, area) of the green zero pocket, or None."""
    hsv = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2HSV)
    g = cv2.inRange(hsv, (40, 80, 40), (90, 255, 255))
    if roi_mask is not None:
        g &= roi_mask
    n, _, st, cen = cv2.connectedComponentsWithStats(g, connectivity=8)
    if n <= 1:
        return None
    k = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
    area = float(st[k, cv2.CC_STAT_AREA])
    if area < min_area:
        return None
    return float(cen[k][0]), float(cen[k][1]), area


def bright_blob(diff: np.ndarray, mask: np.ndarray, thresh: int, min_area: float, max_area: float):
    """Largest plausible bright blob in a background-subtracted grey image.

    Returns (x, y, area, w, h, peak) or None. Centroid is intensity-weighted.
    """
    m = ((diff > thresh) & (mask > 0)).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    best, best_score = None, 0.0
    for k in range(1, n):
        a = float(st[k, cv2.CC_STAT_AREA])
        w, h = int(st[k, cv2.CC_STAT_WIDTH]), int(st[k, cv2.CC_STAT_HEIGHT])
        if a < min_area or a > max_area:
            continue
        if min(w, h) < 0.25 * max(w, h) and a < 4 * min_area:  # thin line artefact
            continue
        if a > best_score:
            best, best_score = k, a
    if best is None:
        return None
    x0, y0 = st[best, cv2.CC_STAT_LEFT], st[best, cv2.CC_STAT_TOP]
    w, h = st[best, cv2.CC_STAT_WIDTH], st[best, cv2.CC_STAT_HEIGHT]
    sub = diff[y0:y0 + h, x0:x0 + w].astype(np.float32) * (lab[y0:y0 + h, x0:x0 + w] == best)
    tot = float(sub.sum())
    ys, xs = np.mgrid[0:h, 0:w]
    return (x0 + float((sub * xs).sum()) / tot, y0 + float((sub * ys).sum()) / tot,
            float(st[best, cv2.CC_STAT_AREA]), int(w), int(h), float(sub.max()))


def red_ring_moments(frame_bgr: np.ndarray, step: int = 4):
    """Centre and spread (cx, cy, sd_x, sd_y, n_pixels) of the saturated-red pixels.

    The red pockets are spread evenly around the number ring, so these moments locate and
    scale the wheel from a single frame, whatever the rotor angle.
    """
    small = frame_bgr[::step, ::step]
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    m = ((hsv[..., 0] < 8) | (hsv[..., 0] > 172)) & (hsv[..., 1] > 140) & (hsv[..., 2] > 90)
    ys, xs = np.nonzero(m)
    if len(xs) < 200:
        return None
    # robust: drop pixels far from the bulk (overlays, UI)
    cx, cy = np.median(xs), np.median(ys)
    for _ in range(2):
        sdx, sdy = xs.std(), ys.std()
        keep = (np.abs(xs - cx) < 2.2 * sdx) & (np.abs(ys - cy) < 2.2 * sdy)
        xs, ys = xs[keep], ys[keep]
        cx, cy = xs.mean(), ys.mean()
    return float(cx * step), float(cy * step), float(xs.std() * step), float(ys.std() * step), int(len(xs))
