"""Download and verify the RouletteVision dataset (Hugging Face).

Usage: python -m astra_roulette.dataset.download --root /path/to/data [--workers 12] [--limit N]

Every file is checked against the size and SHA-256 published by the Hub.
A manifest (manifest.csv) records set, spin id, kind, path, size, sha256, verified.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

REPO = "mp-coder/RouletteVision-Dataset"
API = f"https://huggingface.co/api/datasets/{REPO}?blobs=true"
RESOLVE = f"https://huggingface.co/datasets/{REPO}/resolve/main/"
NAME_RE = re.compile(r"S(\d)_(INPUT|OUTPUT)_(\d+)\.mp4$")


def list_remote() -> list[dict]:
    with urllib.request.urlopen(API, timeout=60) as r:
        info = json.load(r)
    out = []
    for s in info["siblings"]:
        m = NAME_RE.search(s["rfilename"])
        if not m:
            continue
        lfs = s.get("lfs") or {}
        out.append(
            {
                "set": int(m.group(1)),
                "kind": m.group(2).lower(),
                "spin": int(m.group(3)),
                "rfilename": s["rfilename"],
                "size": lfs.get("size", s.get("size")),
                "sha256": lfs.get("sha256", ""),
            }
        )
    out.sort(key=lambda d: (d["set"], d["spin"], d["kind"]))
    return out


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def local_path(root: Path, item: dict) -> Path:
    return root / f"S{item['set']}" / f"S{item['set']}_{item['kind'].upper()}_{item['spin']}.mp4"


def fetch(root: Path, item: dict, retries: int = 4) -> tuple[dict, bool, str]:
    dest = local_path(root, item)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size == item["size"]:
        ok = not item["sha256"] or sha256_of(dest) == item["sha256"]
        if ok:
            return item, True, "cached"
    url = RESOLVE + urllib.parse.quote(item["rfilename"])
    err = ""
    for attempt in range(retries):
        try:
            tmp = dest.with_suffix(".part")
            with urllib.request.urlopen(url, timeout=120) as r, tmp.open("wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            if tmp.stat().st_size != item["size"]:
                raise IOError(f"size mismatch {tmp.stat().st_size} != {item['size']}")
            if item["sha256"] and sha256_of(tmp) != item["sha256"]:
                raise IOError("sha256 mismatch")
            tmp.rename(dest)
            return item, True, "downloaded"
        except Exception as e:  # noqa: BLE001 - retried, reported in manifest
            err = repr(e)
            time.sleep(2**attempt)
    return item, False, err


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True, type=Path)
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--limit", type=int, default=0, help="only the first N spins per set (0 = all)")
    args = ap.parse_args(argv)

    items = list_remote()
    if args.limit:
        items = [i for i in items if i["spin"] <= args.limit]
    args.root.mkdir(parents=True, exist_ok=True)
    rows, failed, done = [], 0, 0
    with ThreadPoolExecutor(args.workers) as ex:
        futs = [ex.submit(fetch, args.root, it) for it in items]
        for fut in as_completed(futs):
            item, ok, msg = fut.result()
            done += 1
            failed += not ok
            rows.append({**item, "path": str(local_path(args.root, item).relative_to(args.root)), "verified": int(ok), "note": msg})
            if done % 100 == 0 or done == len(items):
                print(f"{done}/{len(items)} failed={failed}", flush=True)
    rows.sort(key=lambda d: (d["set"], d["spin"], d["kind"]))
    with (args.root / "manifest.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print(f"files={len(rows)} failed={failed} bytes={sum(r['size'] for r in rows if r['verified'])}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
