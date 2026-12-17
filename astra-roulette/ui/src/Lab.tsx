import { useCallback, useEffect, useState } from "react";
import { num, pct } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const MODEL_LABEL: Record<string, string> = { chance: "Hasard (référence)", A_physics: "A — Physique classique", B_ml: "B — ML supervisé",
  C_temporal: "C — Réseau temporel", D_hybrid: "D — Hybride" };
const usd = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2) + " $");

function useJson(url: string, every = 0): [Any, () => void] {
  const [v, setV] = useState<Any>(null);
  const load = useCallback(() => { fetch(url).then((r) => r.json()).then(setV).catch(() => setV({})); }, [url]);
  useEffect(() => { load(); if (every) { const id = setInterval(load, every); return () => clearInterval(id); } }, [load, every]);
  return [v, load];
}

/* ------------------------------------------------------------------ performance by observation time */
export function PerformanceBoard() {
  const [rep] = useJson("/api/early/reports");
  const [split, setSplit] = useState<"validation" | "test">("validation");
  const [model, setModel] = useState<string | null>(null);
  if (!rep) return <div className="empty">Chargement…</div>;
  const r = rep[split];
  const primary = r?.model_info?.primary_model ?? "D_hybrid";
  const m = model ?? primary;
  const hs = r ? Object.keys(r.by_horizon).filter((h) => h !== "all") : [];
  const sl = rep.spin_level?.results?.[split === "validation" ? "val" : "test"];
  return (
    <div className="grid-two">
      <section className="card wide">
        <div className="card-head">
          <h2>Précision selon la durée d'observation <span className="badge real">données réelles</span></h2>
          <div className="seg">
            <button className={split === "validation" ? "active" : ""} onClick={() => setSplit("validation")}>Validation</button>
            <button className={split === "test" ? "active" : ""} onClick={() => setSplit("test")}>Test indépendant</button>
          </div>
        </div>
        {rep.dataset_audit && <p className="warn small">Origine du temps : {rep.dataset_audit.summary_fr}</p>}
        {!r ? <div className="empty">Ce rapport n'a pas encore été produit sur cette machine.</div> : (
          <>
            <div className="seg" style={{ marginBottom: 8 }}>{Object.keys(MODEL_LABEL).filter((k) => k !== "chance" && r.by_horizon[hs[0]]?.[k]).map((k) =>
              <button key={k} className={m === k ? "active" : ""} onClick={() => setModel(k)}>{MODEL_LABEL[k]}{k === primary ? " ★" : ""}</button>)}</div>
            <table className="table">
              <thead><tr><th>Observation</th><th>Lancers mesurables</th><th>Top 1 (2,7 %)</th><th>Top 5 (13,5 %)</th><th>Top 10 (27,0 %)</th><th>Secteur 9 (24,3 %)</th>
                <th>Erreur angulaire médiane (hasard 90°)</th><th>Log loss (hasard 3,611)</th><th>Calibration (ECE)</th><th>Abstention</th></tr></thead>
              <tbody>{hs.map((h) => {
                const x = r.by_horizon[h][m];
                if (!x) return null;
                const td = (kk: string) => <td className={x[kk].p_value < 0.05 ? "sig" : ""} title={`IC 95 % ${pct(x[kk].ci95[0])}–${pct(x[kk].ci95[1])} · p = ${x[kk].p_value.toPrecision(2)}`}>{pct(x[kk].acc)}</td>;
                return (<tr key={h}><td>{num(+h, 0)} s</td><td>{x.n}</td>{td("top1")}{td("top5")}{td("top10")}{td("sector9")}
                  <td>{num(x.angular_error_deg.median, 0)}°</td><td className={x.log_loss.value < x.log_loss.chance ? "" : "bad"}>{num(x.log_loss.value, 3)}</td>
                  <td>{num(x.calibration.ece_top1, 3)}</td><td>{pct(x.abstention_rate, 0)}</td></tr>);
              })}</tbody>
            </table>
            <p className="muted small">En vert : écart au hasard avec p &lt; 0,05 pour cette ligne seule (survolez pour l'intervalle de confiance). Cinq lignes × plusieurs colonnes :
              un vert isolé peut être un hasard. ★ = modèle retenu sur la validation. Les lancers où la bille a déjà quitté la piste avant l'instant indiqué sont exclus (colonne « mesurables »).</p>
            {sl && <>
              <div className="card-head"><h2>Test global par lancer (bootstrap, 1 à 5 s confondus)</h2></div>
              <table className="table"><thead><tr><th>Modèle</th><th>Lancers</th><th>Top 10</th><th>IC 95 %</th><th>Gain de log loss vs hasard</th><th>IC 95 %</th><th>P(gain ≤ 0)</th></tr></thead>
                <tbody>{Object.entries(sl).map(([k, v]: [string, Any]) => (
                  <tr key={k}><td>{MODEL_LABEL[k] ?? k}</td><td>{v.spins}</td><td>{pct(v.top10_rate)}</td><td>{pct(v.top10_ci95[0])} – {pct(v.top10_ci95[1])}</td>
                    <td className={v.log_gain_ci95[0] > 0 ? "sig" : ""}>{num(v.log_gain_nats_per_forecast, 4)}</td><td>{num(v.log_gain_ci95[0], 4)} – {num(v.log_gain_ci95[1], 4)}</td><td>{num(v.p_gain_le_0, 3)}</td></tr>))}</tbody></table>
            </>}
          </>
        )}
      </section>
      <section className="card">
        <div className="card-head"><h2>Latence locale mesurée <span className="badge real">mesures</span></h2></div>
        {!rep.latency ? <div className="empty small">Banc de latence non exécuté.</div> : (
          <>
            <table className="table"><thead><tr><th>Étape</th><th>n</th><th>Médiane</th><th>p95</th><th>p99</th><th>Max</th></tr></thead>
              <tbody>{[...Object.entries(rep.latency.stages), ...Object.entries(rep.latency.elementary_ops)].map(([k, v]: [string, Any]) => v.n ? (
                <tr key={k}><td>{k}</td><td>{v.n}</td><td>{num(v.median_ms, 3)} ms</td><td>{num(v.p95_ms, 3)}</td><td>{num(v.p99_ms, 3)}</td><td>{num(v.max_ms, 2)}</td></tr>) : null)}</tbody></table>
            <p className="muted small">Horloge : {rep.latency.clock}. Non inclus : {rep.latency.not_included.join(" ; ")}. Une étape interne n'est pas la latence totale.</p>
          </>)}
      </section>
      <section className="card">
        <div className="card-head"><h2>Contribution mesurable d'Astra</h2></div>
        {rep.astra_contribution?.measured ? (
          <dl className="kv tight">
            <div><dt>Lancers annotés (validation)</dt><dd>{rep.astra_contribution.annotated_spins}</dd></div>
            <div><dt>Part signalée par Astra</dt><dd>{pct(rep.astra_contribution.flagged_share)}</dd></div>
            <div><dt>Log loss sans Astra</dt><dd>{num(rep.astra_contribution.without_astra.log_loss.value, 3)}</dd></div>
            <div><dt>Log loss avec abstention Astra</dt><dd>{num(rep.astra_contribution.with_astra_abstention.log_loss.value, 3)}</dd></div>
          </dl>
        ) : <div className="empty small"><strong>Non mesurée.</strong>{rep.astra_contribution?.reason ?? "Aucune annotation Astra n'a encore été produite (aucun appel réel effectué)."}</div>}
        <p className="muted small">Coût de chaque expérimentation Astra : voir l'onglet « Astra Training ». L'entraînement local ne coûte rien en API.</p>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ Astra training centre */
export function AstraTraining({ refreshStatus }: { refreshStatus: () => void }) {
  const [o, reload] = useJson("/api/teacher/overview", 4000);
  const [limit, setLimit] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  if (!o || !o.ledger) return <div className="empty">Chargement…</div>;
  const led = o.ledger, q = o.annotation_quality;
  const post = (url: string, body: Any) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.detail ?? r.statusText); return j; });
  const run = (p: Any) => {
    const hi = Math.ceil(p.cost_high * 100) / 100;
    const ok = window.confirm(`Palier ${p.stage === "all" ? "dataset complet" : p.stage + " vidéos"} : ${p.to_call} appels Astra.\n` +
      `Coût estimé : ${p.cost_low.toFixed(2)} à ${p.cost_high.toFixed(2)} $ (${p.basis}).\nBudget restant : ${usd(p.remaining_budget)}.\n\n` +
      `Autoriser une dépense maximale de ${hi.toFixed(2)} $ pour ce palier ?`);
    if (!ok) return;
    post("/api/teacher/run", { stage: p.stage, authorized_usd: hi }).then(() => { setMsg("Palier lancé."); reload(); }).catch((e) => setMsg(String(e.message)));
  };
  const consent = (allow: boolean) => post("/api/astra/consent", { allow }).then(() => { reload(); refreshStatus(); });
  return (
    <div className="grid-two">
      <section className="card wide">
        <div className="card-head"><h2>Astra Training Center — GPT-6.3 Astra comme enseignant</h2>
          <span className="muted small">Astra annote et audite ; il ne produit ni mesure ni probabilité, et ses poids ne sont pas modifiables.</span></div>
        <dl className="kv">
          <div><dt>Vidéos disponibles</dt><dd>{o.videos_available}</dd></div>
          <div><dt>Analysées localement</dt><dd>{o.videos_analysed_locally}</dd></div>
          <div><dt>Annotées par Astra</dt><dd>{o.videos_annotated_by_astra}</dd></div>
          <div><dt>Expériences personnelles</dt><dd>{o.user_experiments.total}</dd></div>
          <div><dt>Appels API (réussis)</dt><dd>{led.calls} ({led.calls_ok})</dd></div>
          <div><dt>Tokens entrée / sortie</dt><dd>{led.input_tokens} / {led.output_tokens}</dd></div>
          <div><dt>Coût réel dépensé</dt><dd>{usd(led.spent_usd)}</dd></div>
          <div><dt>Coût moyen par vidéo</dt><dd>{led.mean_cost_per_video_usd == null ? "non mesuré" : usd(led.mean_cost_per_video_usd)}</dd></div>
          <div><dt>Limite de dépenses</dt><dd>{led.budget_limit_usd == null ? "non définie" : usd(led.budget_limit_usd)}</dd></div>
          <div><dt>Budget restant</dt><dd>{usd(led.remaining_usd)}</dd></div>
        </dl>
        <p className="muted small">Coût = tokens renvoyés par l'API × tarif ({led.prices.input_per_mtok} $ / {led.prices.output_per_mtok} $ par million de tokens entrée / sortie).</p>
        <div className="controls">
          <input type="number" min={0} step={1} placeholder="Limite en $" value={limit} onChange={(e) => setLimit(e.target.value)} style={{ width: 120 }} />
          <button onClick={() => post("/api/teacher/budget", { limit_usd: +limit }).then(() => { setMsg("Limite enregistrée."); reload(); }).catch((e) => setMsg(String(e.message)))} disabled={limit === ""}>Définir la limite de dépenses</button>
          <span className="spacer" />
          <span className={`pill ${o.api_key_configured ? "ok" : "bad"}`}>{o.api_key_configured ? "clé API présente" : "clé API absente"}</span>
        </div>
        <label className="consent"><input type="checkbox" checked={o.consent} onChange={(e) => consent(e.target.checked)} />
          <span>J'autorise l'envoi à OpenAI d'images recadrées sur la roulette (premières secondes des vidéos d'entraînement et de validation) et de rapports chiffrés. Jamais les vidéos de test.</span></label>
        {msg && <p className="warn">{msg}</p>}
      </section>
      <section className="card wide">
        <div className="card-head"><h2>Paliers d'annotation (progressifs, avec autorisation)</h2></div>
        <table className="table"><thead><tr><th>Palier</th><th>Déjà en cache</th><th>Appels à faire</th><th>Coût estimé</th><th>Base de l'estimation</th><th></th></tr></thead>
          <tbody>{o.stages.map((p: Any) => (
            <tr key={String(p.stage)}><td>{p.stage === "all" ? "Dataset complet (hors test)" : `${p.stage} vidéos`}</td><td>{p.cached} / {p.target}</td><td>{p.to_call}</td>
              <td>{p.cost_low.toFixed(2)} – {p.cost_high.toFixed(2)} $</td><td className="small muted">{p.basis}</td>
              <td>{p.allowed && o.consent && o.api_key_configured && !o.job.running
                ? <button className="primary" onClick={() => run(p)} disabled={p.to_call === 0}>Estimer et autoriser…</button>
                : <span className="small muted">{o.job.running ? "traitement en cours" : !o.consent ? "consentement requis" : !o.api_key_configured ? "clé API requise" : p.reason}</span>}</td></tr>))}</tbody></table>
        {o.job.last && <p className="small">Dernier traitement — palier {String(o.job.last.stage)} : {o.job.last.done} / {o.job.last.target}, dépensé {usd(o.job.last.spent_usd)}
          {o.job.last.error ? <span className="bad"> · erreur : {o.job.last.error}</span> : o.job.running ? " · en cours" : " · terminé"}</p>}
      </section>
      <section className="card">
        <div className="card-head"><h2>Qualité des annotations (vérifiées localement)</h2></div>
        {!q.annotations ? <div className="empty small">Aucune annotation. Chaque annotation sera comparée aux mesures locales et recevra une incertitude.</div> : (
          <>
            <dl className="kv tight"><div><dt>Annotations</dt><dd>{q.annotations}</dd></div><div><dt>Incertitude moyenne</dt><dd>{num(q.mean_uncertainty, 2)}</dd></div>
              <div><dt>Signalées (qualité / anomalie)</dt><dd>{q.flagged_quality_or_anomaly}</dd></div></dl>
            <table className="table"><thead><tr><th>Champ</th><th>Vérifiés</th><th>Accord avec la mesure locale</th></tr></thead>
              <tbody>{Object.entries(q.agreement_with_local_measurements).map(([k, v]: [string, Any]) => <tr key={k}><td>{k}</td><td>{v.n}</td><td>{pct(v.rate)}</td></tr>)}</tbody></table>
            <p className="muted small">Non vérifiables localement : {q.unverifiable_fields.join(", ")}.</p>
          </>)}
      </section>
      <section className="card">
        <div className="card-head"><h2>Erreurs et propositions d'Astra</h2></div>
        {o.errors.length === 0 && o.proposals.length === 0 && <div className="empty small">Rien pour l'instant.</div>}
        <ul className="list">
          {o.errors.map((e: Any, i: number) => <li key={"e" + i} className="small"><span className="bad">Erreur</span> · {e.purpose} {e.video ?? ""} — {e.error}</li>)}
          {o.proposals.map((p: Any) => { const a = JSON.parse(p.payload); return (
            <li key={p.id} className="small"><b>Audit #{p.id}</b> — <span className="muted">proposé, non testé (rien n'est appliqué automatiquement)</span>
              <ul>{(a.proposed_experiments ?? []).map((x: Any, i: number) => <li key={i}><b>{x.title}</b> — {x.rationale} <i>Validation : {x.validation_protocol}</i></li>)}</ul></li>); })}
        </ul>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ user experiments */
export function ExperimentImport() {
  const [data, reload] = useJson("/api/lab/experiments", 5000);
  const [file, setFile] = useState<File | null>(null);
  const [full, setFull] = useState<File | null>(null);
  const [f, setF] = useState({ result: "", session: "", wheel: "", camera: "", fps: "", launch: false, launchT: "", notes: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = (k: string) => (e: Any) => setF((p) => ({ ...p, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const valid = file && f.session.trim() && f.result !== "" && +f.result >= 0 && +f.result <= 36;
  const submit = async () => {
    if (!file) return;
    setBusy(true); setMsg(null);
    const q = new URLSearchParams({ result_number: f.result, session_id: f.session.trim(), wheel_type: f.wheel, camera_config: f.camera, launch_visible: String(f.launch), notes: f.notes, filename: file.name });
    if (f.fps) q.set("native_fps", f.fps);
    if (f.launch && f.launchT) q.set("launch_t_s", f.launchT);
    try {
      const r = await fetch("/api/lab/experiments?" + q, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? "import refusé");
      if (full) await fetch(`/api/lab/experiments/${j.id}/full`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: full });
      setMsg(`Expérience #${j.id} ajoutée — affectée à : ${SPLIT[j.split]}.`);
      setFile(null); setFull(null); setF((p) => ({ ...p, result: "", notes: "" }));
      reload();
    } catch (e) { setMsg("Erreur : " + (e as Error).message); }
    setBusy(false);
  };
  const c = data?.counts;
  return (
    <section className="card wide">
      <div className="card-head"><h2>Ajouter une expérience au dataset expérimental</h2>
        {c && <span className="muted small">{c.total} expériences · entraînement {c.train} · validation {c.val} · test indépendant {c.independent_test} · inexploitables {c.unusable}</span>}</div>
      <div className="form">
        <label>Vidéo des 4–5 premières secondes *<input type="file" accept="video/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label>Vidéo complète (facultatif)<input type="file" accept="video/*" onChange={(e) => setFull(e.target.files?.[0] ?? null)} /></label>
        <label>Résultat réel (0–36) *<input type="number" min={0} max={36} value={f.result} onChange={up("result")} /></label>
        <label>Identifiant de session *<input type="text" value={f.session} onChange={up("session")} placeholder="ex. labo-2026-12-17-A" /></label>
        <label>Type de roulette<input type="text" value={f.wheel} onChange={up("wheel")} placeholder="ex. automatique, 37 cases" /></label>
        <label>Configuration de la caméra<input type="text" value={f.camera} onChange={up("camera")} placeholder="ex. fixe, plongée 20°, 1080p" /></label>
        <label>Fréquence native (images/s)<input type="number" min={1} value={f.fps} onChange={up("fps")} placeholder="détectée si vide" /></label>
        <label>Notes / métadonnées<input type="text" value={f.notes} onChange={up("notes")} /></label>
        <label className="check"><input type="checkbox" checked={f.launch} onChange={up("launch")} />Le lancement réel de la bille est visible</label>
        {f.launch && <label>Instant du lancement dans la vidéo (s)<input type="number" min={0} step={0.01} value={f.launchT} onChange={up("launchT")} placeholder="1re détection si vide" /></label>}
      </div>
      <div className="controls"><button className="primary" disabled={!valid || busy} onClick={submit}>{busy ? "Import…" : "Ajouter au dataset"}</button>
        <span className="muted small">La répartition entraînement / validation / test est automatique, par session : une vidéo de test n'est jamais utilisée pour optimiser. Sans lancement visible, l'origine du temps est notée « inconnue ».</span></div>
      {msg && <p className="warn">{msg}</p>}
      {data?.experiments?.length > 0 && (
        <table className="table"><thead><tr><th>#</th><th>Session</th><th>Ensemble</th><th>Résultat</th><th>Roulette</th><th>Origine du temps</th><th>Durée</th><th>État</th></tr></thead>
          <tbody>{data.experiments.map((x: Any) => (
            <tr key={x.id}><td>{x.id}</td><td>{x.session_id}</td><td>{SPLIT[x.split]}</td><td>{x.result_number ?? "masqué (test)"}</td><td>{x.wheel_type || "—"}</td>
              <td>{x.quality ? (x.quality.time_origin === "launch" ? `lancement à ${num(x.quality.origin_t_s, 2)} s` : "inconnue") : "—"}</td>
              <td>{x.quality ? num(x.quality.duration_s, 1) + " s" : "—"}</td>
              <td className={x.status === "calibration_mismatch" ? "bad" : ""}>{STATUS[x.status] ?? x.status}</td></tr>))}</tbody></table>)}
    </section>
  );
}
const SPLIT: Record<string, string> = { train: "entraînement", val: "validation", independent_test: "test indépendant" };
const STATUS: Record<string, string> = { imported: "importée, analyse en cours", analysed: "analysée", calibration_mismatch: "roulette / caméra non reconnue (calibration à refaire)" };
