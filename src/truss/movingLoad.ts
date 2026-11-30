import { evaluateTrussIldAtX } from './ild';
import { TrussIldResult, UnitSystem } from './types';

export interface MovingLoadAxle {
  /** Load magnitude (kN or kip, positive downward) */
  load: number;
  /** Distance behind the lead axle (m or ft). Lead axle has offset = 0. */
  offset: number;
}

export type MovingLoadDirection = 'ltr' | 'rtl' | 'both';

export interface MovingVehiclePreset {
  key: string;
  name: string;
  /** Axles specified as [load, spacingFromPrevAxle] */
  axlesSI: Array<{ load: number; spacing: number }>;
  axlesUS: Array<{ load: number; spacing: number }>;
}

export const MOVING_VEHICLE_PRESETS: MovingVehiclePreset[] = [
  {
    key: 'hl93',
    name: 'AASHTO HL-93 Truck (3 Axles)',
    axlesSI: [
      { load: 35, spacing: 0 },
      { load: 145, spacing: 4.3 },
      { load: 145, spacing: 4.3 },
    ],
    axlesUS: [
      { load: 8, spacing: 0 },
      { load: 32, spacing: 14 },
      { load: 32, spacing: 14 },
    ],
  },
  {
    key: 'light_2',
    name: '2-Axle Truck',
    axlesSI: [
      { load: 40, spacing: 0 },
      { load: 80, spacing: 4.0 },
    ],
    axlesUS: [
      { load: 10, spacing: 0 },
      { load: 20, spacing: 12 },
    ],
  },
  {
    key: 'tandem',
    name: 'AASHTO Design Tandem',
    axlesSI: [
      { load: 110, spacing: 0 },
      { load: 110, spacing: 1.2 },
    ],
    axlesUS: [
      { load: 25, spacing: 0 },
      { load: 25, spacing: 4 },
    ],
  },
  {
    key: 'train_4',
    name: '4-Axle Train / Heavy Bogie',
    axlesSI: [
      { load: 60, spacing: 0 },
      { load: 120, spacing: 3.0 },
      { load: 120, spacing: 4.0 },
      { load: 60, spacing: 3.0 },
    ],
    axlesUS: [
      { load: 15, spacing: 0 },
      { load: 30, spacing: 10 },
      { load: 30, spacing: 14 },
      { load: 15, spacing: 10 },
    ],
  },
];

export interface AxleSample {
  axleIndex: number;
  x: number;
  load: number;
  ordinate: number;
  contribution: number;
  onSpan: boolean;
}

export interface MovingLoadEval {
  leadX: number;
  direction: 'ltr' | 'rtl';
  totalResponse: number;
  axles: AxleSample[];
}

export interface MovingLoadEnvelopeResult {
  valid: boolean;
  wheelbase: number;
  maxPos: MovingLoadEval | null;
  minNeg: MovingLoadEval | null;
  maxAbs: MovingLoadEval | null;
}

export function buildOffsetsFromSpacings(
  rows: Array<{ load: number; spacing: number }>
): MovingLoadAxle[] {
  let acc = 0;
  return rows
    .filter((r) => Number.isFinite(r.load) && r.load > 0)
    .map((r, idx) => {
      if (idx > 0 && Number.isFinite(r.spacing) && r.spacing > 0) {
        acc += r.spacing;
      }
      return { load: r.load, offset: idx === 0 ? 0 : acc };
    });
}

export function getPresetRowsForUnit(
  presetKey: string,
  unit: UnitSystem
): Array<{ load: number; spacing: number }> {
  const found =
    MOVING_VEHICLE_PRESETS.find((p) => p.key === presetKey) || MOVING_VEHICLE_PRESETS[0];
  const src = unit === 'US' ? found.axlesUS : found.axlesSI;
  return src.map((r) => ({ load: r.load, spacing: r.spacing }));
}

export function evaluateTrussMovingVehicle(
  ild: TrussIldResult,
  axles: MovingLoadAxle[],
  leadX: number,
  direction: 'ltr' | 'rtl'
): MovingLoadEval {
  let total = 0;
  const samples: AxleSample[] = [];
  const sign = direction === 'ltr' ? -1 : 1; // Trailing axles sit behind lead axle

  axles.forEach((ax, idx) => {
    const x = leadX + sign * ax.offset;
    const onSpan = x >= ild.xMin - 1e-6 && x <= ild.xMax + 1e-6;
    let ord = 0;
    if (onSpan) {
      const s = evaluateTrussIldAtX(ild, x);
      ord = s ? s.ordinate : 0;
    }
    const contrib = ax.load * ord;
    total += contrib;
    samples.push({
      axleIndex: idx,
      x,
      load: ax.load,
      ordinate: ord,
      contribution: contrib,
      onSpan,
    });
  });

  if (Math.abs(total) < 1e-7) total = 0;
  return {
    leadX,
    direction,
    totalResponse: total,
    axles: samples,
  };
}

export function computeTrussMovingLoadEnvelope(
  ild: TrussIldResult,
  axles: MovingLoadAxle[],
  directionMode: MovingLoadDirection
): MovingLoadEnvelopeResult {
  if (!ild.valid || ild.points.length < 2 || axles.length === 0) {
    return { valid: false, wheelbase: 0, maxPos: null, minNeg: null, maxAbs: null };
  }

  const wheelbase = axles.reduce((mx, a) => Math.max(mx, a.offset), 0);
  const dirs: Array<'ltr' | 'rtl'> =
    directionMode === 'both' ? ['ltr', 'rtl'] : [directionMode];

  let maxPos: MovingLoadEval | null = null;
  let minNeg: MovingLoadEval | null = null;
  let maxAbs: MovingLoadEval | null = null;

  const span = Math.max(1e-6, ild.xMax - ild.xMin);

  for (const dir of dirs) {
    const candidates = new Set<number>();
    const minLead = dir === 'ltr' ? ild.xMin : ild.xMin - wheelbase;
    const maxLead = dir === 'ltr' ? ild.xMax + wheelbase : ild.xMax;
    const totalSweep = Math.max(span, maxLead - minLead);

    // 1. Exact critical alignments: place every axle directly on every ILD panel joint
    for (const pt of ild.points) {
      for (const ax of axles) {
        const leadX = dir === 'ltr' ? pt.x + ax.offset : pt.x - ax.offset;
        candidates.add(Math.round(leadX * 1e5) / 1e5);
      }
    }

    // 2. Dense sweep along full travel path
    const steps = 160;
    for (let i = 0; i <= steps; i++) {
      const leadX = minLead + (totalSweep * i) / steps;
      candidates.add(Math.round(leadX * 1e5) / 1e5);
    }

    for (const leadX of candidates) {
      const ev = evaluateTrussMovingVehicle(ild, axles, leadX, dir);
      if (ev.totalResponse > 1e-6 && (!maxPos || ev.totalResponse > maxPos.totalResponse)) {
        maxPos = ev;
      }
      if (ev.totalResponse < -1e-6 && (!minNeg || ev.totalResponse < minNeg.totalResponse)) {
        minNeg = ev;
      }
      if (!maxAbs || Math.abs(ev.totalResponse) > Math.abs(maxAbs.totalResponse)) {
        maxAbs = ev;
      }
    }
  }

  return {
    valid: true,
    wheelbase,
    maxPos,
    minNeg,
    maxAbs,
  };
}
