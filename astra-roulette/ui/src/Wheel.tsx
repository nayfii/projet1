import { RED, WHEEL_ORDER } from "./types";

const N = 37;
const STEP = 360 / N;

function arc(r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => [100 + r * Math.cos((a * Math.PI) / 180), 100 + r * Math.sin((a * Math.PI) / 180)];
  const [x0, y0] = p(r1, a0), [x1, y1] = p(r1, a1), [x2, y2] = p(r0, a1), [x3, y3] = p(r0, a0);
  const large = (a1 - a0 + 360) % 360 > 180 ? 1 : 0;
  return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3}Z`;
}

interface Props {
  probs: number[] | null; // estimate, by pocket index (0 = zero, clockwise)
  abstained: boolean;
  sector: number[] | null; // numbers of the estimated sector
  measuredPocket: number | null; // measured: number under the ball (on the rotor)
  result: number | null;
  rotation: number; // measured zero angle (deg) so the drawing turns like the real rotor
  simulated: boolean;
}

/** Circular view. Outer ring = probability heat map (estimate); inner ring = wheel; dot = measured ball. */
export function Wheel({ probs, abstained, sector, measuredPocket, result, rotation, simulated }: Props) {
  const max = probs ? Math.max(...probs) : 0;
  const uniform = 1 / N;
  const sectorSet = new Set(sector ?? []);
  return (
    <svg viewBox="0 0 200 200" className="wheel" role="img" aria-label="Roue et distribution de probabilité">
      <g transform={`rotate(${rotation - 90} 100 100)`}>
        {WHEEL_ORDER.map((n, i) => {
          const a0 = (i - 0.5) * STEP, a1 = (i + 0.5) * STEP;
          const p = probs ? probs[i] : uniform;
          const heat = !probs || abstained ? 0 : Math.max(0, Math.min(1, (p - uniform) / Math.max(max - uniform, 1e-6)));
          const colour = n === 0 ? "#1f9d55" : RED.has(n) ? "#c8323c" : "#1b1e26";
          const mid = (i * STEP * Math.PI) / 180;
          const inSector = sectorSet.has(n) && !abstained;
          return (
            <g key={n}>
              <path d={arc(78, 96, a0 + 0.4, a1 - 0.4)} fill={`rgba(245,176,65,${0.06 + 0.94 * heat})`} className="est" />
              {inSector && <path d={arc(96.8, 98.6, a0, a1)} fill="#f5b041" />}
              <path d={arc(56, 76, a0 + 0.3, a1 - 0.3)} fill={colour} stroke={n === result ? "#fff" : "none"} strokeWidth={n === result ? 1.6 : 0} />
              <text x={100 + 66 * Math.cos(mid)} y={100 + 66 * Math.sin(mid)} className="num"
                transform={`rotate(${i * STEP + 90} ${100 + 66 * Math.cos(mid)} ${100 + 66 * Math.sin(mid)})`}>{n}</text>
              {n === measuredPocket && <circle cx={100 + 49 * Math.cos(mid)} cy={100 + 49 * Math.sin(mid)} r={3.4} className="ball" />}
            </g>
          );
        })}
      </g>
      <circle cx="100" cy="100" r="40" className="hub" />
      <text x="100" y="97" className="hub-big">{result ?? "—"}</text>
      <text x="100" y="110" className="hub-small">{result != null ? "résultat mesuré" : simulated ? "simulation" : "en attente"}</text>
    </svg>
  );
}
