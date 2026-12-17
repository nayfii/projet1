import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeSnapshots } from "./bus";
import { RED, WHEEL_ORDER, type Lock, type Snapshot, num, pct } from "./types";

/* Experimental selection sandbox. Local simulation only: it highlights numbers on a drawn grid,
   locks them at a simulated closing time and compares them with the observed result.
   It never clicks, types or sends anything outside this page. */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const ROWS = [3, 2, 1].map((r) => Array.from({ length: 12 }, (_, c) => 3 * c + r));
const KS = [1, 3, 5, 7, 10];
interface Trial { key: string; id: number | null; closeAfter: number; k: number; numbers: number[]; abstained: boolean; available: boolean;
  reason?: string; elapsed: number; selectMs: number; renderMs: number | null; result: number | null; hit: boolean | null; lockedAt: string }

export function Sandbox() {
  const [closeAfter, setCloseAfter] = useState(4);
  const [k, setK] = useState(5);
  const [mode, setMode] = useState<"top" | "sector">("top");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [log, setLog] = useState<Any>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(0.35);
  const cfg = useRef({ closeAfter, k, mode });
  cfg.current = { closeAfter, k, mode };
  const cur = useRef<Trial | null>(null);

  const refresh = useCallback(() => { fetch("/api/sandbox/trials?limit=30").then((r) => r.json()).then(setLog).catch(() => {}); }, []);
  useEffect(refresh, [refresh]);

  useEffect(() => subscribeSnapshots((s, tRecv) => {
    setSnap(s);
    const key = `${s.kind}:${s.spin?.id ?? ""}:${s.spin?.started_t ?? ""}`;
    const c = cfg.current;
    const lock: Lock | undefined = s.locks?.find((l) => l.after_s === c.closeAfter);
    // 1. closing time reached for this spin: lock the selection, once
    if (lock && s.spin?.started_t != null && cur.current?.key !== key) {
      const numbers = !lock.available || lock.abstained ? []
        : c.mode === "sector" ? (lock.sector5?.numbers ?? []) : (lock.top ?? []).slice(0, c.k);
      const selectMs = performance.now() - tRecv;  // message received -> selection decided
      const t: Trial = { key, id: null, closeAfter: c.closeAfter, k: c.mode === "sector" ? 5 : c.k, numbers, abstained: !!lock.abstained,
        available: lock.available, reason: lock.reason, elapsed: s.spin.elapsed_s ?? c.closeAfter, selectMs, renderMs: null,
        result: null, hit: null, lockedAt: new Date().toISOString() };
      cur.current = t;
      setTrial({ ...t });
      requestAnimationFrame(() => requestAnimationFrame(() => {  // selection is on screen after the next paint
        t.renderMs = performance.now() - tRecv - selectMs;
        setTrial({ ...t });
        fetch("/api/sandbox/trials", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          source: s.kind, spin_id: s.spin?.id, close_after_s: t.closeAfter, k: t.k, mode: c.mode, numbers: t.numbers, abstained: t.abstained,
          available: t.available, content_t: lock.content_t, elapsed_s: t.elapsed, select_ms: t.selectMs, render_ms: t.renderMs }) })
          .then((r) => r.json()).then((j) => { t.id = j.id; }).catch(() => {});
      }));
    }
    // 2. the real result is revealed: compare, once
    const t = cur.current;
    if (t && t.key === key && t.result == null && s.result_number != null) {
      t.result = s.result_number;
      t.hit = t.numbers.includes(s.result_number);
      setTrial({ ...t });
      const send = () => t.id == null ? setTimeout(send, 150) : fetch(`/api/sandbox/trials/${t.id}/result`, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ result_number: s.result_number }) }).then(refresh).catch(() => {});
      send();
    }
  }), [refresh]);

  const elapsed = snap?.spin?.elapsed_s ?? null;
  const inSpin = snap != null && snap.phase !== "waiting" && elapsed != null;
  const key = snap ? `${snap.kind}:${snap.spin?.id ?? ""}:${snap.spin?.started_t ?? ""}` : "";
  const locked = trial && trial.key === key ? trial : null;
  const live = !locked && snap?.prediction && !snap.prediction.abstained ? snap.prediction : null;
  const liveNums = live ? (mode === "sector" ? (live.sector?.["5"]?.numbers ?? []) : live.top.slice(0, k)) : [];
  const probs = locked ? null : snap?.prediction?.probs ?? null;
  const lockProbs = locked ? snap?.locks?.find((l) => l.after_s === locked.closeAfter)?.probs ?? null : null;
  const dist = lockProbs ?? probs;
  const maxP = dist ? Math.max(...dist) : 1;
  const remaining = inSpin && !locked ? Math.max(0, closeAfter - (elapsed ?? 0)) : null;

  const cell = (n: number) => {
    const sel = locked?.numbers.includes(n), est = liveNums.includes(n), res = locked?.result === n || (!locked && snap?.result_number === n);
    return (
      <div key={n} className={`gcell ${n === 0 ? "green" : RED.has(n) ? "red" : "black"} ${sel ? "sel" : ""} ${est ? "est" : ""} ${res ? "res" : ""}`}>
        {n}{dist && <i style={{ height: `${(100 * dist[WHEEL_ORDER.indexOf(n)]) / maxP}%` }} />}
      </div>
    );
  };

  return (
    <div className="grid-two">
      <section className="card wide">
        <div className="card-head">
          <h2>Bac à sable de sélection automatique <span className="badge sim">simulation locale</span></h2>
          <span className="muted small">Aucune mise, aucun compte, aucune action hors de cette page.</span>
        </div>
        <div className="controls">
          <span className="muted">Fermeture simulée après</span>
          <div className="seg">{[1, 2, 3, 4, 5].map((s) => <button key={s} className={closeAfter === s ? "active" : ""} onClick={() => setCloseAfter(s)}>{s} s</button>)}</div>
          <span className="muted">Sélection</span>
          <div className="seg">
            {KS.map((kk) => <button key={kk} className={mode === "top" && k === kk ? "active" : ""} onClick={() => { setMode("top"); setK(kk); }}>Top {kk}</button>)}
            <button className={mode === "sector" ? "active" : ""} onClick={() => setMode("sector")}>Secteur physique (5)</button>
          </div>
        </div>
        <div className="chrono">
          <div><span className="muted small">Chronomètre du lancer</span><b>{inSpin ? num(elapsed, 2) + " s" : "—"}</b></div>
          <div><span className="muted small">Fermeture dans</span><b className={remaining != null && remaining < 1 ? "hot" : ""}>{locked ? "FERMÉ" : remaining != null ? num(remaining, 2) + " s" : "—"}</b></div>
          <div><span className="muted small">Origine du temps</span><b className="small">{snap?.spin?.time_origin === "first_detection_launch_unknown" ? "1re détection de la bille (lancement réel inconnu)" : "—"}</b></div>
          <div><span className="muted small">État</span><b className="small">{!snap ? "en attente du moteur (démarrez un direct ou un rejeu dans Live)" : locked ? (locked.result != null ? "résultat comparé" : "sélection verrouillée") : inSpin ? "observation" : "attente d'un lancer"}</b></div>
        </div>
        <div className="gridwrap">
          {shot && <img src={shot} alt="" style={{ opacity }} />}
          <div className="rgrid">
            <div className="zero">{cell(0)}</div>
            <div className="rows">{ROWS.map((row, i) => <div key={i} className="grow">{row.map(cell)}</div>)}</div>
          </div>
        </div>
        <div className="legend">
          <span><span className="dot est" />estimation en cours (non verrouillée)</span>
          <span><span className="dot" style={{ background: "var(--accent)" }} />sélection verrouillée</span>
          <span><span className="dot" style={{ background: "var(--ok)" }} />résultat réel observé</span>
          <span className="muted">Barres : probabilité estimée par numéro</span>
        </div>
        {locked && (
          <dl className="kv">
            <div><dt>Sélection</dt><dd>{!locked.available ? "indisponible" : locked.abstained ? "abstention" : locked.numbers.join(" · ")}</dd></div>
            <div><dt>Verrouillée à</dt><dd>{num(locked.elapsed, 2)} s · {locked.lockedAt.slice(11, 23)}</dd></div>
            <div><dt>Décision interne</dt><dd>{num(locked.selectMs, 2)} ms</dd></div>
            <div><dt>Rendu à l'écran</dt><dd>{locked.renderMs == null ? "…" : num(locked.renderMs, 1) + " ms"}</dd></div>
            <div><dt>Résultat réel</dt><dd>{locked.result ?? "en attente"}</dd></div>
            <div><dt>Comparaison</dt><dd style={{ color: locked.hit == null ? undefined : locked.hit ? "var(--ok)" : "var(--bad)" }}>
              {locked.hit == null ? "—" : locked.numbers.length === 0 ? "pas de sélection" : locked.hit ? "dans la sélection" : "hors sélection"}</dd></div>
          </dl>
        )}
        {locked && !locked.available && <p className="warn">Sélection indisponible : {locked.reason === "ball already off the track" ? "la bille avait déjà quitté la piste avant la fermeture." : locked.reason}</p>}
        <div className="card-head"><h2>Secteurs physiques (ordre du cylindre)</h2></div>
        <div className="strip">{WHEEL_ORDER.map((n, i) => (
          <div key={n} className={`${n === 0 ? "green" : RED.has(n) ? "red" : "black"} ${locked?.numbers.includes(n) ? "sel" : liveNums.includes(n) ? "est" : ""}`}
            title={dist ? pct(dist[i], 2) : ""}><i style={{ height: dist ? `${(100 * dist[i]) / maxP}%` : 0 }} />{n}</div>))}</div>
        <div className="controls">
          <label className="button">Image de référence de la grille…<input type="file" accept="image/*" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setShot(URL.createObjectURL(f)); }} /></label>
          {shot && <><input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(+e.target.value)} />
            <button onClick={() => setShot(null)}>Retirer</button></>}
          <span className="muted small">L'image reste sur cet ordinateur ; elle sert de fond visuel uniquement.</span>
        </div>
      </section>
      <section className="card wide">
        <div className="card-head"><h2>Essais enregistrés</h2><button onClick={refresh}>Actualiser</button></div>
        {!log || log.trials.length === 0 ? <div className="empty small">Aucun essai. Lancez un rejeu ou un direct dans l'onglet Live : la sélection se verrouille seule à la fermeture.</div> : (
          <>
            <table className="table"><thead><tr><th>Réglage</th><th>Essais comparés</th><th>Abstentions</th><th>Résultat dans la sélection</th><th>Hasard</th><th>Décision (moy.)</th><th>Rendu (moy.)</th></tr></thead>
              <tbody>{Object.entries(log.summary).map(([g, v]: [string, Any]) => (
                <tr key={g}><td>{g}</td><td>{v.resolved}</td><td>{v.abstained}</td><td>{v.hits} / {v.resolved} ({pct(v.hit_rate_all)})</td><td>{pct(v.chance)}</td>
                  <td>{num(v.mean_select_ms, 2)} ms</td><td>{num(v.mean_render_ms, 1)} ms</td></tr>))}</tbody></table>
            <p className="muted small">Trop peu d'essais ne prouvent rien : comparez toujours au hasard et au nombre d'essais.</p>
            <table className="table"><thead><tr><th>#</th><th>Source</th><th>Fermeture</th><th>Sélection</th><th>Résultat</th><th>Décision</th><th>Rendu</th></tr></thead>
              <tbody>{log.trials.map((t: Any) => (
                <tr key={t.id}><td>{t.id}</td><td>{t.source === "replay" ? "rejeu (simulation)" : "direct"}</td><td>{t.close_after_s} s</td>
                  <td>{!t.available ? "indisponible" : t.abstained ? "abstention" : t.numbers.join(" · ")}</td>
                  <td style={{ color: t.hit == null ? undefined : t.hit ? "var(--ok)" : "var(--bad)" }}>{t.result_number ?? "—"}</td>
                  <td>{num(t.select_ms, 2)} ms</td><td>{num(t.render_ms, 1)} ms</td></tr>))}</tbody></table>
          </>
        )}
      </section>
    </div>
  );
}
