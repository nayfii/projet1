"""End-to-end check of the live path without a browser: sends the frames of a video file to
/ws/live exactly like the desktop UI does (timestamp + JPEG), paced in real time, and prints
what the engine reports.

    python scripts/ws_client_check.py VIDEO [VIDEO2 ...] [--width 1280] [--url ws://127.0.0.1:8765/ws/live]
"""
import argparse
import asyncio
import json
import struct
import time

import cv2
import websockets


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("videos", nargs="+")
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--url", default="ws://127.0.0.1:8765/ws/live")
    a = ap.parse_args()
    async with websockets.connect(a.url, max_size=None) as ws:
        await ws.send(json.dumps({"type": "start", "source": "ws_client_check"}))
        print(json.loads(await ws.recv()))
        phases, result, n_states, rts, last = [], None, 0, [], None

        async def reader():
            nonlocal result, n_states, last
            async for msg in ws:
                s = json.loads(msg)
                if s.get("type") != "state":
                    continue
                n_states += 1
                last = s
                rts.append(time.perf_counter() * 1e3 - s["capture_ms"])
                if not phases or phases[-1] != s["phase"]:
                    phases.append(s["phase"])
                    print(f"t={s['t']:.2f}s phase={s['phase']}")
                if s["result_number"] is not None and result is None:
                    result = s["result_number"]

        task = asyncio.create_task(reader())
        t0, sent, t_off = time.perf_counter(), 0, 0.0
        for path in a.videos:
            cap = cv2.VideoCapture(path)
            fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            i = 0
            while True:
                ok, f = cap.read()
                if not ok:
                    break
                due = t_off + i / fps
                i += 1
                await asyncio.sleep(max(0, due - (time.perf_counter() - t0)))
                if f.shape[1] > a.width:
                    f = cv2.resize(f, (a.width, int(f.shape[0] * a.width / f.shape[1])), interpolation=cv2.INTER_AREA)
                jpg = cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()
                await ws.send(struct.pack("<d", time.perf_counter() * 1e3) + jpg)
                sent += 1
            t_off += i / fps
        await asyncio.sleep(1.0)
        task.cancel()
        rts.sort()
        print(json.dumps({
            "frames_sent": sent, "states_received": n_states, "phases": phases, "result_number": result,
            "round_trip_ms": {"median": rts[len(rts) // 2], "p95": rts[int(len(rts) * 0.95)]} if rts else None,
            "skipped_by_backpressure": last and last.get("skipped_by_backpressure"),
            "stats": last and last["stats"], "latency_ms": last and {k: round(v["median"], 1) for k, v in last["latency_ms"].items()},
        }, indent=1))


asyncio.run(main())
