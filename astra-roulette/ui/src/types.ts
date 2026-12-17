export const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20,
  14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
export const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export interface Sector { centre: number; numbers: number[]; mass: number; chance: number }
export interface Prediction {
  t: number; age_s: number; abstained: boolean; reason: string; model: string; probs: number[]; top: number[];
  sector: Record<string, Sector>; arc_deg: number[]; time_to_exit_s: number | null; entropy_bits: number;
  quality: Record<string, number>; frozen: boolean;
}
export interface Lock { after_s: number; available: boolean; reason?: string; abstained?: boolean; top?: number[]; probs?: number[]; content_t: number;
  sector5?: Sector; compute_ms?: number }
export interface Lat { median: number; p95: number; p99: number; n: number }
export interface Snapshot {
  type: string; t: number; phase: string; duplicate: boolean; kind: "live" | "replay";
  observation: { zero_deg: number | null; ball_zone: number; ball_deg: number | null; ball_xy: number[] | null; ball_pocket_number: number | null };
  prediction: Prediction | null;
  prediction_supervised?: { probs: number[]; abstained: boolean; top: number[]; action: string; advice_age_s: number };
  result_number: number | null;
  spin?: { started_t: number | null; elapsed_s: number | null; time_origin: string; id: number | null };
  locks?: Lock[];
  stats: { frames: number; unique_frames: number; dropped_frames: number; capture_fps: number; native_fps: number; scene_recalibrations: number };
  events: { t: number; event: string; number?: number }[];
  astra: { status: string; supervised: boolean; action: string | null };
  latency_ms: Record<string, Lat>;
  geometry?: { cx: number; cy: number; ax: number; ay: number; frame: number[] };
  capture_ms?: number; skipped_by_backpressure?: number; preview?: string; t_source?: number;
}
export interface Status {
  version: string; calibrated: boolean; model_loaded: boolean; primary_model: string | null; dataset_available: boolean;
  conditions: string[]; calibration_stats: Record<string, number> | null;
  astra: { api_key_configured: boolean; consent: boolean; status: string; model: string };
}
export const PHASE_LABEL: Record<string, string> = {
  waiting: "Attente", stable_rotation: "Rotation stable", deceleration: "Décélération", track_exit: "Sortie de piste",
  bounces: "Collisions / rebonds", at_rest: "Immobilisation",
};
export const pct = (v: number | null | undefined, d = 1) => (v == null || Number.isNaN(v) ? "—" : (100 * v).toFixed(d) + " %");
export const num = (v: number | null | undefined, d = 1) => (v == null || Number.isNaN(v) ? "—" : v.toFixed(d));
