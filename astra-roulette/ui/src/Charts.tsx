interface Series { label: string; colour: string; values: (number | null)[]; dashed?: boolean }

/** Minimal dependency-free line chart. */
export function LineChart({ t, series, unit, height = 110 }: { t: number[]; series: Series[]; unit: string; height?: number }) {
  const W = 320, H = height, pad = { l: 34, r: 6, t: 8, b: 16 };
  const all = series.flatMap((s) => s.values.filter((v): v is number => v != null && Number.isFinite(v)));
  if (t.length < 2 || all.length < 2) return <div className="empty small">Pas encore de mesures.</div>;
  const t0 = t[0], t1 = t[t.length - 1];
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
  const x = (v: number) => pad.l + ((v - t0) / Math.max(t1 - t0, 1e-6)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - ((v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart">
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="grid" />
          <text x={pad.l - 4} y={y(v) + 3} className="tick" textAnchor="end">{v.toFixed(0)}</text>
        </g>
      ))}
      {series.map((s) => {
        let d = "", pen = false;
        s.values.forEach((v, i) => {
          if (v == null || !Number.isFinite(v)) { pen = false; return; }
          d += `${pen ? "L" : "M"}${x(t[i]).toFixed(1)} ${y(v).toFixed(1)}`;
          pen = true;
        });
        return <path key={s.label} d={d} fill="none" stroke={s.colour} strokeWidth={1.6} strokeDasharray={s.dashed ? "4 3" : undefined} />;
      })}
      <text x={W - pad.r} y={H - 3} className="tick" textAnchor="end">{unit} · {(t1 - t0).toFixed(1)} s</text>
      {series.map((s, i) => (
        <g key={s.label} transform={`translate(${pad.l + 4 + i * 96} ${pad.t + 4})`}>
          <rect width="8" height="2" y="-1" fill={s.colour} /><text x="12" y="3" className="tick">{s.label}</text>
        </g>
      ))}
    </svg>
  );
}

export function Bar({ value, chance, max = 1 }: { value: number; chance: number; max?: number }) {
  return (
    <div className="bar" title={`${(100 * value).toFixed(1)} % (hasard ${(100 * chance).toFixed(1)} %)`}>
      <div className="bar-fill" style={{ width: `${Math.min(100, (100 * value) / max)}%` }} />
      <div className="bar-chance" style={{ left: `${Math.min(100, (100 * chance) / max)}%` }} />
    </div>
  );
}
