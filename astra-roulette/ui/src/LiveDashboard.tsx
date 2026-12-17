import { useEffect, useRef, useState } from "react";
import { Bar, LineChart } from "./Charts";
import { PHASE_LABEL, RED, type Status, num, pct } from "./types";
import { useLive, type Region } from "./useLive";
import { Wheel } from "./Wheel";

function NumChip({ n, strong }: { n: number; strong?: boolean }) {
  return <span className={`chip ${n === 0 ? "green" : RED.has(n) ? "red" : "black"} ${strong ? "strong" : ""}`}>{n}</span>;
}

export function LiveDashboard({ status }: { status: Status | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const live = useLive(videoRef);
  const { mode, snap, stats, history } = live;
  const [selecting, setSelecting] = useState(false);
  const [drag, setDrag] = useState<Region | null>(null);
  const [spins, setSpins] = useState<string[]>([]);
  const [spin, setSpin] = useState("");
  const [cond, setCond] = useState("ideal");

  useEffect(() => {
    fetch("/api/spins?split=val&limit=80").then((r) => r.json()).then((s: string[]) => { setSpins(s); setSpin(s[0] ?? ""); }).catch(() => {});
  }, []);

  const pr = snap?.prediction ?? null;
  const sup = snap?.prediction_supervised;
  const probs = sup ? sup.probs : pr?.probs ?? null;
  const abst = sup ? sup.abstained : pr?.abstained ?? true;
  const sector5 = pr?.sector?.["5"];
  const isReplay = mode === "replay";
  const lat = snap?.latency_ms ?? {};
  const g = snap?.geometry;
  const ready = status?.calibrated && status?.model_loaded;

  // region selection by dragging on the preview
  const rel = (e: React.PointerEvent) => {
    const b = stageRef.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) };
  };
  const origin = useRef<{ x: number; y: number } | null>(null);

  const ballStyle = (() => {
    const o = snap?.observation;
    if (!o?.ball_xy || !g) return null;
    const r = isReplay ? { x: 0, y: 0, w: 1, h: 1 } : live.region;
    return { left: `${(r.x + (o.ball_xy[0] / g.frame[0]) * r.w) * 100}%`, top: `${(r.y + (o.ball_xy[1] / g.frame[1]) * r.h) * 100}%` };
  })();

  return (
    <div className="grid-live">
      <section className="card">
        <header className="card-head">
          <h2>Source vidéo</h2>
          <span className={`badge ${isReplay ? "sim" : mode === "running" ? "real" : ""}`}>
            {isReplay ? "Simulation — Replay as Live" : mode === "running" ? "Capture en direct" : mode === "paused" ? "En pause" : "Arrêté"}
          </span>
        </header>
        <div className="stage" ref={stageRef}
          onPointerDown={(e) => { if (!selecting) return; origin.current = rel(e); setDrag({ ...origin.current, w: 0, h: 0 }); }}
          onPointerMove={(e) => { if (!selecting || !origin.current) return; const p = rel(e); const o = origin.current;
            setDrag({ x: Math.min(o.x, p.x), y: Math.min(o.y, p.y), w: Math.abs(p.x - o.x), h: Math.abs(p.y - o.y) }); }}
          onPointerUp={() => { if (drag && drag.w > 0.05 && drag.h > 0.05) live.setRegion(drag); origin.current = null; setDrag(null); setSelecting(false); }}
          style={{ cursor: selecting ? "crosshair" : "default" }}>
          <video ref={videoRef} muted playsInline style={{ display: isReplay ? "none" : "block" }} />
          {isReplay && snap?.preview && <img alt="Lancer rejoué" src={`data:image/jpeg;base64,${snap.preview}`} />}
          {mode === "idle" && !isReplay && (
            <div className="empty">
              <strong>Aucune source sélectionnée</strong>
              <span>Choisissez un écran, une fenêtre ou un onglet. Rien n'est capturé avant votre autorisation.</span>
            </div>
          )}
          {!isReplay && mode !== "idle" && (live.region.w < 1 || live.region.h < 1) && (
            <div className="region" style={{ left: `${live.region.x * 100}%`, top: `${live.region.y * 100}%`, width: `${live.region.w * 100}%`, height: `${live.region.h * 100}%` }} />
          )}
          {drag && <div className="region drag" style={{ left: `${drag.x * 100}%`, top: `${drag.y * 100}%`, width: `${drag.w * 100}%`, height: `${drag.h * 100}%` }} />}
          {ballStyle && <div className="ball-marker" style={ballStyle} title="Bille (position mesurée)" />}
        </div>
        <div className="controls">
          <button onClick={live.selectSource} disabled={isReplay}>Choisir la source…</button>
          <button onClick={() => setSelecting((s) => !s)} disabled={mode === "idle" || isReplay} className={selecting ? "active" : ""}>
            {selecting ? "Tracez la zone…" : "Zone de la roulette"}
          </button>
          {(live.region.w < 1 || live.region.h < 1) && <button onClick={() => live.setRegion({ x: 0, y: 0, w: 1, h: 1 })}>Zone entière</button>}
          <span className="spacer" />
          <button className="primary" onClick={live.start} disabled={mode !== "ready" || !ready}>Start Live Analysis</button>
          <button onClick={live.pause} disabled={mode !== "running" && mode !== "paused"}>{mode === "paused" ? "Reprendre" : "Pause"}</button>
          <button onClick={live.stop} disabled={mode !== "running" && mode !== "paused" && mode !== "replay"}>Stop</button>
        </div>
        {!ready && status && <p className="warn">Moteur non prêt : calibration ou modèle absent (voir README, étape « artefacts »).</p>}
        {live.error && <p className="warn">{live.error}</p>}
        <div className="replay-row">
          <span className="muted">Replay as Live (simulation) :</span>
          <select value={spin} onChange={(e) => setSpin(e.target.value)} disabled={!spins.length}>{spins.map((s) => <option key={s}>{s}</option>)}</select>
          <select value={cond} onChange={(e) => setCond(e.target.value)}>{(status?.conditions ?? ["ideal"]).map((c) => <option key={c}>{c}</option>)}</select>
          <button onClick={() => live.replay(spin, cond)} disabled={!spin || mode === "running" || mode === "paused"}>Rejouer</button>
          {!spins.length && <span className="muted">dataset non disponible sur cette machine</span>}
        </div>
        <dl className="kv">
          <div><dt>Capture</dt><dd>{isReplay ? num(snap?.stats.capture_fps) : num(stats.captureFps)} i/s</dd></div>
          <div><dt>Vidéo native</dt><dd>{num(snap?.stats.native_fps)} i/s</dd></div>
          <div><dt>Images perdues</dt><dd>{(snap?.stats.dropped_frames ?? 0) + stats.lostFrames}</dd></div>
          <div><dt>Non envoyées</dt><dd>{stats.notSent + (snap?.skipped_by_backpressure ?? 0)}</dd></div>
          <div><dt>Recalibrations</dt><dd>{snap?.stats.scene_recalibrations ?? 0}</dd></div>
          <div><dt>Source</dt><dd title={stats.sourceLabel}>{isReplay ? "dataset" : stats.width ? `${stats.width}×${stats.height}` : "—"}</dd></div>
        </dl>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>Estimation</h2>
          <span className="badge phase">{PHASE_LABEL[snap?.phase ?? "waiting"]}</span>
        </header>
        <div className="wheel-row">
          <Wheel probs={probs} abstained={abst} sector={sector5?.numbers ?? null} measuredPocket={snap?.observation.ball_pocket_number ?? null}
            result={snap?.result_number ?? null} rotation={snap?.observation.zero_deg ?? 0} simulated={isReplay} />
          <div className="est-panel">
            {!pr && <div className="empty small">En attente d'un lancer observable.</div>}
            {pr && abst && (
              <div className="abstain">
                <strong>Abstention</strong>
                <span>{pr.reason || (sup ? "Astra recommande de s'abstenir." : "Observations insuffisantes.")}</span>
              </div>
            )}
            {pr && !abst && (
              <>
                <div className="top-line"><span className="muted">Plus probable</span><NumChip n={(sup?.top ?? pr.top)[0]} strong />
                  <span className="muted">{pct(Math.max(...(probs ?? [0])))} (hasard 2,7 %)</span></div>
                {[3, 5, 7, 10].map((k) => (
                  <div className="top-line" key={k}><span className="muted">Top {k}</span>
                    <span className="chips">{(sup?.top ?? pr.top).slice(0, k).map((n) => <NumChip key={n} n={n} />)}</span></div>
                ))}
                {sector5 && (
                  <div className="sector">
                    <div className="top-line"><span className="muted">Secteur physique (5 cases voisines)</span>
                      <span className="chips">{sector5.numbers.map((n) => <NumChip key={n} n={n} />)}</span></div>
                    <Bar value={sector5.mass} chance={sector5.chance} max={0.6} />
                    <span className="muted">{pct(sector5.mass)} estimé · hasard {pct(sector5.chance)}</span>
                  </div>
                )}
              </>
            )}
            {pr && (
              <dl className="kv tight">
                <div><dt>Sortie de piste dans</dt><dd>{pr.frozen ? "—" : `${num(pr.time_to_exit_s, 2)} s`}</dd></div>
                <div><dt>Arc à 68 %</dt><dd>{pr.arc_deg?.length ? `${num(pr.arc_deg[0], 0)}° → ${num(pr.arc_deg[1], 0)}°` : "—"}</dd></div>
                <div><dt>Information</dt><dd>{num(5.209 - pr.entropy_bits, 2)} bit</dd></div>
                <div><dt>Ancienneté</dt><dd>{num(pr.age_s, 2)} s{pr.frozen ? " (figée)" : ""}</dd></div>
                <div><dt>Qualité bille</dt><dd>±{num(pr.quality?.ball_fit_sd_deg, 1)}°</dd></div>
                <div><dt>Modèle</dt><dd>{pr.model}{sup ? ` + Astra (${sup.action})` : ""}</dd></div>
              </dl>
            )}
          </div>
        </div>
        <div className="legend">
          <span><i className="dot real" /> mesuré (bille, rotor, résultat)</span>
          <span><i className="dot est" /> estimé (probabilités, secteur)</span>
          <span><i className="dot sim" /> simulation (replay)</span>
        </div>
      </section>

      <section className="card">
        <header className="card-head"><h2>Vitesses mesurées</h2></header>
        <LineChart t={history.map((h) => h.t)} unit="°/s" series={[
          { label: "bille", colour: "#e8eaf0", values: history.map((h) => h.ball) },
          { label: "rotor", colour: "#7c8cff", values: history.map((h) => h.rotor) }]} />
        <header className="card-head"><h2>Temps estimé avant sortie de piste</h2></header>
        <LineChart t={history.map((h) => h.t)} unit="s" series={[{ label: "estimation", colour: "#f5b041", values: history.map((h) => h.tte), dashed: true }]} />
      </section>

      <section className="card">
        <header className="card-head"><h2>Latence mesurée (ms)</h2></header>
        <table className="table">
          <thead><tr><th>Étape</th><th>médiane</th><th>p95</th><th>p99</th></tr></thead>
          <tbody>
            {[["Encodage capture (navigateur)", null, stats.encodeMs], ["File d'attente", "queue"], ["Décodage", "decode"], ["Computer vision", "vision"],
              ["Physique + inférence", "prediction"], ["Total moteur local", "local_total"], ["API Astra", "astra_api"]].map(([label, key, v]) => {
              const l = key ? lat[key as string] : null;
              return (
                <tr key={label as string}><td>{label}</td>
                  <td>{l ? num(l.median) : v != null && !isReplay ? num(v as number) : "—"}</td><td>{l ? num(l.p95) : "—"}</td><td>{l ? num(l.p99) : "—"}</td></tr>
              );
            })}
            <tr><td>Aller-retour capture → estimation</td><td>{isReplay ? "—" : num(stats.roundTripMs)}</td><td>—</td><td>—</td></tr>
            <tr><td>Affichage</td><td>{num(stats.displayMs)}</td><td>—</td><td>—</td></tr>
          </tbody>
        </table>
        <p className="muted small">Astra : {snap?.astra.status ?? status?.astra.status ?? "—"}</p>
        <ul className="events">
          {(snap?.events ?? []).slice().reverse().map((e, i) => (
            <li key={i}><span className="muted">{num(e.t, 2)} s</span> {e.event}{e.number != null ? ` → ${e.number}` : ""}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
