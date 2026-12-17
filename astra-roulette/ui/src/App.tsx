import { useCallback, useEffect, useState } from "react";
import { AstraCenter, ResearchCenter, TrainingCenter } from "./Centers";
import { AstraTraining, ExperimentImport, PerformanceBoard } from "./Lab";
import { LiveDashboard } from "./LiveDashboard";
import { Sandbox } from "./Sandbox";
import type { Status } from "./types";

const TABS = [["live", "Live"], ["sandbox", "Sandbox"], ["performance", "Performance 1–5 s"], ["training", "Training Center"], ["teacher", "Astra Training"],
  ["astra", "Astra Intelligence"], ["research", "Research Center"]] as const;
type Tab = (typeof TABS)[number][0];

export function App() {
  const [tab, setTab] = useState<Tab>("live");
  const [status, setStatus] = useState<Status | null>(null);
  const [offline, setOffline] = useState(false);
  const refresh = useCallback(() => {
    fetch("/api/status").then((r) => r.json()).then((s) => { setStatus(s); setOffline(false); }).catch(() => setOffline(true));
  }, []);
  useEffect(() => { refresh(); const id = setInterval(refresh, 5000); return () => clearInterval(id); }, [refresh]);
  return (
    <div className="app">
      <header className="top">
        <div className="brand"><span className="logo" />ASTRA <em>Live Roulette Intelligence</em></div>
        <nav>{TABS.map(([k, label]) => <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{label}</button>)}</nav>
        <div className="pills">
          <span className={`pill ${offline ? "bad" : status?.calibrated && status?.model_loaded ? "ok" : "warn"}`}>
            {offline ? "moteur local injoignable" : status?.calibrated && status?.model_loaded ? "moteur local prêt" : "moteur incomplet"}</span>
          <span className="pill">Astra : {status?.astra.status ?? "—"}</span>
        </div>
      </header>
      <p className="notice">Logiciel expérimental de recherche. Aucune prédiction n'est garantie ; aucune mise n'est placée ni suggérée.</p>
      {/* the live view stays mounted so capture keeps running while other tabs are consulted */}
      <main style={{ display: tab === "live" ? "block" : "none" }}><LiveDashboard status={status} /></main>
      {/* the sandbox stays mounted too: it must see every snapshot to lock selections on time */}
      <main style={{ display: tab === "sandbox" ? "block" : "none" }}><Sandbox /></main>
      {tab === "performance" && <main><PerformanceBoard /></main>}
      {tab === "training" && <main><div className="grid-two"><ExperimentImport /></div><TrainingCenter /></main>}
      {tab === "teacher" && <main><AstraTraining refreshStatus={refresh} /></main>}
      {tab === "astra" && <main><AstraCenter status={status} refresh={refresh} /></main>}
      {tab === "research" && <main><ResearchCenter /></main>}
    </div>
  );
}
