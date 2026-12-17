import { useEffect, useState } from "react";
import { Bar } from "./Charts";
import { type Status, num, pct } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const MODELS: [string, string][] = [["chance", "Hasard (référence)"], ["A_physics", "A — Physique"], ["B_ml", "B — ML supervisé"],
  ["C_temporal", "C — Deep learning temporel"], ["D_hybrid", "D — Hybride physique + ML"]];
const KS = [1, 3, 5, 7, 10];

export function useReports() {
  const [rep, setRep] = useState<Any>(null);
  useEffect(() => { fetch("/api/research/reports").then((r) => r.json()).then(setRep).catch(() => setRep({})); }, []);
  return rep;
}

function Missing({ what }: { what: string }) {
  return <div className="empty">{what} n'a pas encore été produit sur cette machine.</div>;
}

function ModelTable({ block }: { block: Any }) {
  return (
    <table className="table">
      <thead><tr><th>Modèle</th><th>n</th>{KS.map((k) => <th key={k}>Top {k}</th>)}<th>Err. angulaire médiane</th><th>Log loss</th><th>Brier</th></tr></thead>
      <tbody>
        {MODELS.filter(([k]) => block[k]).map(([k, label]) => {
          const m = block[k];
          return (
            <tr key={k} className={k === "chance" ? "ref" : ""}>
              <td>{label}</td><td>{m.n}</td>
              {KS.map((kk) => {
                const t = m[`top${kk}`];
                const sig = k !== "chance" && t.p_value < 0.05;
                return <td key={kk} className={sig ? "sig" : ""} title={`IC 95 % ${pct(t.ci95[0])}–${pct(t.ci95[1])} · p = ${t.p_value.toPrecision(2)}`}>{pct(t.acc)}</td>;
              })}
              <td>{num(m.angular_error_deg.median, 0)}°</td><td>{num(m.log_loss.value, 3)}</td><td>{num(m.brier.value, 4)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Horizons({ report, title }: { report: Any; title: string }) {
  const hs = Object.keys(report.by_horizon).filter((h) => h !== "all");
  const [h, setH] = useState(hs[0]);
  return (
    <section className="card wide">
      <header className="card-head"><h2>{title}</h2>
        <div className="seg">{hs.map((x) => <button key={x} className={x === h ? "active" : ""} onClick={() => setH(x)}>{x} s avant sortie</button>)}</div>
      </header>
      <ModelTable block={report.by_horizon[h]} />
      <p className="muted small">Référence hasard : top 1 = 2,70 %, top 3 = 8,11 %, top 5 = 13,51 %, top 7 = 18,92 %, top 10 = 27,03 %. Une case en surbrillance
        signifie p &lt; 0,05 (test binomial unilatéral, non corrigé pour comparaisons multiples). Survolez pour l'intervalle de confiance.</p>
    </section>
  );
}

export function TrainingCenter() {
  const rep = useReports();
  if (!rep) return <div className="empty">Chargement…</div>;
  const val = rep.validation;
  if (!val) return <Missing what="Le rapport d'entraînement" />;
  const ds = val.model_info.dataset;
  const fall = val.fall_stage;
  return (
    <div className="grid-two">
      <section className="card">
        <header className="card-head"><h2>Dataset RouletteVision</h2><span className="badge real">données réelles</span></header>
        <dl className="kv">
          <div><dt>Lancers</dt><dd>{ds.spins_total}</dd></div>
          <div><dt>Exploitables</dt><dd>{ds.spins_usable}</dd></div>
          <div><dt>Résultat ou sortie illisible</dt><dd>{ds.spins_no_result_or_exit}</dd></div>
        </dl>
        <table className="table">
          <thead><tr><th>Échantillons</th>{Object.keys(ds.samples.train).map((h) => <th key={h}>{h} s</th>)}</tr></thead>
          <tbody>{["train", "val", "test"].map((s) => <tr key={s}><td>{s}{s === "test" ? " (verrouillé)" : ""}</td>{Object.values(ds.samples[s]).map((v, i) => <td key={i}>{v as number}</td>)}</tr>)}</tbody>
        </table>
        <p className="muted small">Répartition 70 / 15 / 15 par lancer (hachage déterministe). Le dataset ne fournit ni session ni identifiant de roulette.</p>
      </section>
      <section className="card">
        <header className="card-head"><h2>Modèles entraînés</h2></header>
        <table className="table">
          <thead><tr><th>Modèle</th><th>Log loss (val.)</th><th>Part d'uniforme retenue</th><th>Largeur du noyau</th></tr></thead>
          <tbody>{MODELS.slice(1).map(([k, label]) => {
            const m = val.model_info[k];
            return m ? <tr key={k}><td>{label}</td><td>{num(m.val_log_loss, 4)}</td><td>{pct(m.uniform_mix, 0)}</td><td>{m.bw_deg ? `${m.bw_deg}°` : "—"}</td></tr> : null;
          })}
            <tr className="ref"><td>Hasard</td><td>{num(Math.log(37), 4)}</td><td>100 %</td><td>—</td></tr></tbody>
        </table>
        <p className="muted small">« Part d'uniforme » : pondération vers la distribution uniforme choisie sur la validation. 100 % signifie que le modèle
          n'apporte aucune information mesurable et s'abstient.</p>
        {val.model_info.A_physics?.params && (
          <p className="muted small">Physique ajustée : vitesse critique de sortie {num(val.model_info.A_physics.params.w_c, 0)}°/s · frottement {num(val.model_info.A_physics.params.a, 1)}°/s² ·
            durée moyenne de chute {num(val.model_info.A_physics.params.tau_f, 2)} s.</p>
        )}
      </section>
      <Horizons report={val} title="Comparaison des modèles — validation" />
      {fall && (
        <section className="card wide">
          <header className="card-head"><h2>Analyse des erreurs — phase de chute et rebonds</h2><span className="badge real">mesuré</span></header>
          <dl className="kv">
            <div><dt>Durée sortie → repos (médiane)</dt><dd>{num(fall.fall_time_s.median, 2)} s</dd></div>
            <div><dt>10 % – 90 %</dt><dd>{num(fall.fall_time_s.p10, 2)} – {num(fall.fall_time_s.p90, 2)} s</dd></div>
            <div><dt>Reste dans la 1re case touchée</dt><dd>{pct(fall.same_pocket_as_first_contact)}</dd></div>
            <div><dt>À ±2 cases du 1er contact</dt><dd>{pct(fall.within_2_pockets_of_first_contact)} (hasard 13,5 %)</dd></div>
          </dl>
          <div className="hist">{fall.final_minus_first_contact_pocket_hist.map((v: number, i: number) => (
            <div key={i} title={`${i} cases : ${pct(v)}`} style={{ height: `${Math.min(100, v * 600)}%` }} />))}</div>
          <p className="muted small">Histogramme : écart (en cases, dans le sens de la bille) entre la première case touchée et la case finale.</p>
        </section>
      )}
      {rep.history && (
        <section className="card wide">
          <header className="card-head"><h2>Historique des versions</h2></header>
          <table className="table"><thead><tr><th>Version</th><th>Changement</th><th>Statut</th><th>Mesure</th></tr></thead>
            <tbody>{rep.history.map((h: Any, i: number) => <tr key={i}><td>{h.version}</td><td>{h.change}</td><td>{h.status}</td><td>{h.metric}</td></tr>)}</tbody></table>
        </section>
      )}
    </div>
  );
}

export function ResearchCenter() {
  const rep = useReports();
  const [exp, setExp] = useState<Any[]>([]);
  useEffect(() => { fetch("/api/experiments?limit=30").then((r) => r.json()).then(setExp).catch(() => {}); }, []);
  if (!rep) return <div className="empty">Chargement…</div>;
  const replay = rep.replay;
  return (
    <div className="grid-two">
      {rep.test ? <Horizons report={rep.test} title="Test indépendant (verrouillé) — évaluation finale" /> : <section className="card wide"><Missing what="Le rapport de test indépendant" /></section>}
      <section className="card wide">
        <header className="card-head"><h2>Replay as Live — conditions idéales et dégradées</h2><span className="badge sim">simulation</span></header>
        {!replay ? <Missing what="Le rapport Replay as Live" /> : (
          <table className="table">
            <thead><tr><th>Condition</th><th>Lancers</th><th>Résultat lu en direct</th><th>Accord avec l'étiquette</th><th>Top 5 (1 s avant sortie)</th><th>vs hasard</th><th>Vision p95</th><th>Total local p95</th></tr></thead>
            <tbody>{Object.entries(replay).map(([c, r]: [string, Any]) => {
              const m = r.leads["1.0"]?.all_spins;
              return (
                <tr key={c}><td>{c}</td><td>{r.spins}</td><td>{pct(r.live_result_reading.read_rate)}</td><td>{pct(r.live_result_reading.agreement_with_offline_label)}</td>
                  <td>{m ? pct(m.top5.acc) : "—"}</td><td>{m ? <Bar value={m.top5.acc} chance={m.top5.chance} max={0.4} /> : "—"}</td>
                  <td>{num(r.latency_ms.vision?.p95)} ms</td><td>{num(r.latency_ms.local_total?.p95)} ms</td></tr>
              );
            })}</tbody>
          </table>
        )}
        <p className="muted small">Chaque lancer est rejoué image par image dans le moteur temps réel, qui n'a jamais accès aux images futures. Les abstentions comptent comme des prévisions uniformes.</p>
      </section>
      <section className="card wide">
        <header className="card-head"><h2>Expériences enregistrées</h2>
          <a className="button" href="/api/export.csv">Exporter (CSV)</a></header>
        {!exp.length ? <div className="empty small">Aucune expérience enregistrée pour l'instant. Lancez une analyse en direct ou un replay.</div> : (
          <table className="table">
            <thead><tr><th>#</th><th>Type</th><th>Source</th><th>Prédictions horodatées</th><th>Dernier top 3</th><th>Résultat mesuré</th></tr></thead>
            <tbody>{exp.map((e) => (
              <tr key={e.id}><td>{e.id}</td><td><span className={`badge ${e.kind === "replay" ? "sim" : "real"}`}>{e.kind === "replay" ? "simulation" : "direct"}</span></td>
                <td>{e.source}</td><td>{e.n_predictions}</td><td>{e.last_top ? JSON.parse(e.last_top).slice(0, 3).join(" · ") : "abstention"}</td><td>{e.result_number ?? "—"}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function AstraCenter({ status, refresh }: { status: Status | null; refresh: () => void }) {
  const rep = useReports();
  const [hist, setHist] = useState<Any[]>([]);
  useEffect(() => {
    const load = () => fetch("/api/astra/history").then((r) => r.json()).then(setHist).catch(() => {});
    load();
    const id = setInterval(load, 4000);
    return () => clearInterval(id);
  }, []);
  const a = status?.astra;
  const setConsent = async (allow: boolean) => {
    await fetch("/api/astra/consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ allow }) });
    refresh();
  };
  const last = hist.filter((h) => h.output).slice(-1)[0]?.output;
  const cmp = rep?.astra_comparison;
  return (
    <div className="grid-two">
      <section className="card">
        <header className="card-head"><h2>GPT-6.3 Astra</h2><span className="badge">{a?.status ?? "—"}</span></header>
        <dl className="kv">
          <div><dt>Modèle</dt><dd>{a?.model}</dd></div>
          <div><dt>Clé API</dt><dd>{a?.api_key_configured ? "configurée (côté serveur)" : "absente"}</dd></div>
          <div><dt>Envoi autorisé</dt><dd>{a?.consent ? "oui" : "non"}</dd></div>
        </dl>
        <label className="consent">
          <input type="checkbox" checked={!!a?.consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>J'autorise l'envoi à OpenAI des images de la zone de la roulette et des mesures du lancer en cours. Rien d'autre de l'écran n'est transmis.</span>
        </label>
        <p className="muted small">Astra audite les mesures et peut seulement confirmer, élargir l'incertitude ou demander l'abstention. Il ne fournit jamais de mesure ni de probabilité.
          Une réponse arrivée après la sortie de piste ou pour un lancer précédent est ignorée et journalisée comme obsolète.</p>
      </section>
      <section className="card">
        <header className="card-head"><h2>Valeur ajoutée mesurée</h2></header>
        {cmp ? (
          <table className="table"><thead><tr><th></th><th>n</th><th>Top 5</th><th>Log loss</th></tr></thead>
            <tbody><tr><td>Sans Astra</td><td>{cmp.without.n}</td><td>{pct(cmp.without.top5.acc)}</td><td>{num(cmp.without.log_loss.value, 3)}</td></tr>
              <tr><td>Avec Astra (modèle E)</td><td>{cmp.with.n}</td><td>{pct(cmp.with.top5.acc)}</td><td>{num(cmp.with.log_loss.value, 3)}</td></tr></tbody></table>
        ) : <div className="empty small">Non mesurée : aucune comparaison avec/sans Astra n'a pu être exécutée (clé API valide requise).</div>}
      </section>
      {(["observations", "limits", "recommendations"] as const).map((k) => (
        <section className="card" key={k}>
          <header className="card-head"><h2>{{ observations: "Observations scientifiques", limits: "Limites identifiées", recommendations: "Recommandations d'amélioration" }[k]}</h2></header>
          {last?.[k]?.length ? <ul className="list">{last[k].map((x: string, i: number) => <li key={i}>{x}</li>)}</ul> : <div className="empty small">Aucune analyse Astra pour l'instant.</div>}
        </section>
      ))}
      <section className="card">
        <header className="card-head"><h2>Hypothèses</h2></header>
        {last?.hypotheses?.length ? <ul className="list">{last.hypotheses.map((x: Any, i: number) => <li key={i}><strong>{x.statement}</strong><br /><span className="muted">Test : {x.how_to_test}</span></li>)}</ul>
          : <div className="empty small">Aucune analyse Astra pour l'instant.</div>}
      </section>
      <section className="card wide">
        <header className="card-head"><h2>Anomalies et audit des mesures</h2></header>
        {last ? (
          <table className="table"><thead><tr><th>Élément</th><th>Verdict</th><th>Détail</th></tr></thead>
            <tbody>
              {last.anomalies.map((x: Any, i: number) => <tr key={`a${i}`}><td>Anomalie</td><td>{x.severity}</td><td>{x.description} — {x.evidence}</td></tr>)}
              {last.measurement_audit.map((x: Any, i: number) => <tr key={`m${i}`}><td>{x.quantity} <span className="muted">({x.source_tool})</span></td><td>{x.verdict}</td><td>{x.comment}</td></tr>)}
            </tbody></table>
        ) : <div className="empty small">Aucune analyse Astra pour l'instant.</div>}
      </section>
      <section className="card wide">
        <header className="card-head"><h2>Journal des interventions</h2></header>
        {!hist.length ? <div className="empty small">Aucune requête envoyée.</div> : (
          <table className="table"><thead><tr><th>Lancer</th><th>Latence</th><th>Tours</th><th>Outils interrogés</th><th>Lectures vidéo</th><th>Décision</th><th>État</th></tr></thead>
            <tbody>{hist.slice().reverse().map((h, i) => (
              <tr key={i}><td>{h.spin_id}</td><td>{num(h.latency_s, 1)} s</td><td>{h.rounds}</td><td>{h.tool_calls.map((t: Any) => t.name).join(", ") || "—"}</td>
                <td>{h.video_reads.length}</td><td>{h.output?.supervision?.action ?? "—"}</td><td>{h.error ? `erreur : ${h.error}` : h.stale ? "obsolète (ignorée)" : "valide"}</td></tr>
            ))}</tbody></table>
        )}
      </section>
    </div>
  );
}
