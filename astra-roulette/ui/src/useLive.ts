import { publishSnapshot } from "./bus";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Snapshot } from "./types";

export interface Region { x: number; y: number; w: number; h: number } // fractions of the captured picture
export interface ClientStats {
  captureFps: number; sentFps: number; lostFrames: number; encodeMs: number; roundTripMs: number; displayMs: number;
  notSent: number; sourceLabel: string; width: number; height: number;
}
const EMPTY: ClientStats = { captureFps: 0, sentFps: 0, lostFrames: 0, encodeMs: 0, roundTripMs: 0, displayMs: 0, notSent: 0, sourceLabel: "", width: 0, height: 0 };
export type Mode = "idle" | "ready" | "running" | "paused" | "replay";
const MAX_WIDTH = 1280;

function wsUrl(path: string) {
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`;
}

/** Screen capture (getDisplayMedia) -> JPEG frames over WebSocket -> engine snapshots. */
export function useLive(videoRef: React.RefObject<HTMLVideoElement>) {
  const [mode, setMode] = useState<Mode>("idle");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [stats, setStats] = useState<ClientStats>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [region, setRegion] = useState<Region>({ x: 0, y: 0, w: 1, h: 1 });
  const [history, setHistory] = useState<{ t: number; ball: number | null; rotor: number | null; tte: number | null }[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const modeRef = useRef<Mode>("idle");
  const regionRef = useRef(region);
  const busy = useRef(false);
  const counters = useRef({ cb: 0, sent: 0, lost: 0, notSent: 0, lastPresented: 0, enc: 0, rt: 0, disp: 0, t0: performance.now() });
  regionRef.current = region;
  modeRef.current = mode;

  const onMessage = useCallback((ev: MessageEvent) => {
    const tRecv = performance.now();
    const m = JSON.parse(ev.data);
    if (m.type !== "state") {
      if (m.type === "ended") setMode((cur) => (cur === "replay" ? "idle" : cur));
      return;
    }
    const s = m as Snapshot;
    if (s.capture_ms != null) counters.current.rt = 0.8 * counters.current.rt + 0.2 * (tRecv - s.capture_ms);
    requestAnimationFrame(() => { counters.current.disp = 0.8 * counters.current.disp + 0.2 * (performance.now() - tRecv); });
    publishSnapshot(s, tRecv);
    setSnap(s);
    if (!s.duplicate) {
      setHistory((h) => {
        const q = s.prediction?.quality;
        const live = s.prediction && !s.prediction.frozen;
        const next = [...h, { t: s.t, ball: live && q ? q.ball_speed_deg_s : null, rotor: live && q ? q.rotor_speed_deg_s : null,
          tte: live ? s.prediction!.time_to_exit_s : null }];
        return next.length > 600 ? next.slice(-600) : next;
      });
    }
  }, []);

  const openSocket = useCallback((path: string, hello: object) => new Promise<WebSocket>((resolve, reject) => {
    const s = new WebSocket(wsUrl(path));
    s.binaryType = "arraybuffer";
    s.onopen = () => { s.send(JSON.stringify(hello)); resolve(s); };
    s.onerror = () => reject(new Error("Connexion au moteur local impossible"));
    s.onmessage = onMessage;
    s.onclose = () => { if (ws.current === s) { ws.current = null; setMode((m) => (m === "running" || m === "paused" || m === "replay" ? (stream.current ? "ready" : "idle") : m)); } };
  }), [onMessage]);

  const selectSource = useCallback(async () => {
    setError(null);
    try {
      stream.current?.getTracks().forEach((t) => t.stop());
      // The browser/OS picker lets the user choose a screen, a window or a tab. Nothing is captured before that.
      const st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60 } }, audio: false });
      stream.current = st;
      const track = st.getVideoTracks()[0];
      track.onended = () => { stop(); stream.current = null; setMode("idle"); };
      const v = videoRef.current!;
      v.srcObject = st;
      await v.play();
      const set = track.getSettings();
      setStats((s) => ({ ...s, sourceLabel: track.label, width: set.width ?? 0, height: set.height ?? 0 }));
      setRegion({ x: 0, y: 0, w: 1, h: 1 });
      setMode("ready");
    } catch (e) {
      setError(e instanceof DOMException && e.name === "NotAllowedError" ? "Capture refusée ou annulée." : String(e));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoRef]);

  const start = useCallback(async () => {
    if (!stream.current) return;
    setError(null);
    try {
      ws.current?.close();
      ws.current = await openSocket("/ws/live", { type: "start", source: stats.sourceLabel || "screen" });
      setHistory([]);
      counters.current = { cb: 0, sent: 0, lost: 0, notSent: 0, lastPresented: 0, enc: 0, rt: 0, disp: 0, t0: performance.now() };
      setMode("running");
    } catch (e) { setError(String(e)); }
  }, [openSocket, stats.sourceLabel]);

  const pause = useCallback(() => {
    setMode((m) => {
      const next = m === "running" ? "paused" : m === "paused" ? "running" : m;
      ws.current?.send(JSON.stringify({ type: "pause", paused: next === "paused" }));
      return next;
    });
  }, []);

  const stop = useCallback(() => {
    ws.current?.close();
    ws.current = null;
    setMode(stream.current ? "ready" : "idle");
  }, []);

  const replay = useCallback(async (spin: string, condition: string) => {
    setError(null);
    try {
      ws.current?.close();
      setHistory([]);
      ws.current = await openSocket("/ws/replay", { spin, condition });
      setMode("replay");
    } catch (e) { setError(String(e)); }
  }, [openSocket]);

  // capture loop: one callback per frame actually presented by the browser
  useEffect(() => {
    const v = videoRef.current;
    if (!v || mode !== "running") return;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d", { alpha: false })!;
    let handle = 0;
    let alive = true;
    const hasRvfc = "requestVideoFrameCallback" in HTMLVideoElement.prototype;
    const tick = async (now: number, meta?: VideoFrameCallbackMetadata) => {
      if (!alive) return;
      const c = counters.current;
      c.cb += 1;
      if (meta) {
        if (c.lastPresented && meta.presentedFrames - c.lastPresented > 1) c.lost += meta.presentedFrames - c.lastPresented - 1;
        c.lastPresented = meta.presentedFrames;
      }
      const sock = ws.current;
      if (sock && sock.readyState === 1 && modeRef.current === "running" && v.videoWidth) {
        if (busy.current || sock.bufferedAmount > 2_000_000) {
          c.notSent += 1; // never queue stale frames
        } else {
          busy.current = true;
          const r = regionRef.current;
          const sx = Math.round(r.x * v.videoWidth), sy = Math.round(r.y * v.videoHeight);
          const sw = Math.max(16, Math.round(r.w * v.videoWidth)), sh = Math.max(16, Math.round(r.h * v.videoHeight));
          const k = Math.min(1, MAX_WIDTH / sw);
          canvas.width = Math.round(sw * k); canvas.height = Math.round(sh * k);
          const t0 = performance.now();
          g.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(async (blob) => {
            if (blob && sock.readyState === 1) {
              const body = await blob.arrayBuffer();
              const out = new Uint8Array(8 + body.byteLength);
              new DataView(out.buffer).setFloat64(0, now, true);
              out.set(new Uint8Array(body), 8);
              sock.send(out);
              c.sent += 1;
              c.enc = 0.8 * c.enc + 0.2 * (performance.now() - t0);
            }
            busy.current = false;
          }, "image/jpeg", 0.85);
        }
      }
      schedule();
    };
    const schedule = () => {
      handle = hasRvfc ? v.requestVideoFrameCallback(tick) : requestAnimationFrame((t) => tick(t));
    };
    schedule();
    return () => { alive = false; if (hasRvfc) v.cancelVideoFrameCallback(handle); else cancelAnimationFrame(handle); };
  }, [mode, videoRef]);

  useEffect(() => {
    const id = setInterval(() => {
      const c = counters.current;
      const dt = (performance.now() - c.t0) / 1000;
      if (dt <= 0) return;
      setStats((s) => ({ ...s, captureFps: c.cb / dt, sentFps: c.sent / dt, lostFrames: s.lostFrames + c.lost, notSent: s.notSent + c.notSent,
        encodeMs: c.enc, roundTripMs: c.rt, displayMs: c.disp }));
      c.cb = 0; c.sent = 0; c.lost = 0; c.notSent = 0; c.t0 = performance.now();
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => () => { ws.current?.close(); stream.current?.getTracks().forEach((t) => t.stop()); }, []);

  return { mode, snap, stats, error, region, setRegion, history, selectSource, start, pause, stop, replay };
}
