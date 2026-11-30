import { solveTruss } from './solver';
import {
  TrussIldPanelPoint,
  TrussIldResult,
  TrussIldTarget,
  TrussState,
  UnitSystem,
} from './types';

export function detectBottomChordJointIds(state: TrussState): number[] {
  if (state.joints.length === 0) return [];
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const j of state.joints) {
    if (j.y < yMin) yMin = j.y;
    if (j.y > yMax) yMax = j.y;
  }
  const height = Math.max(1e-6, yMax - yMin);
  const tol = Math.max(1e-3, height * 0.05);
  let bottom = state.joints.filter((j) => j.y <= yMin + tol);
  if (bottom.length < 2) {
    // Fallback: pick lowest joint at each distinct x column
    const byX = new Map<number, typeof state.joints[number]>();
    for (const j of state.joints) {
      const key = Math.round(j.x * 100);
      const cur = byX.get(key);
      if (!cur || j.y < cur.y) byX.set(key, j);
    }
    bottom = Array.from(byX.values());
  }
  return bottom.sort((a, b) => a.x - b.x || a.y - b.y).map((j) => j.id);
}

export function detectTopChordJointIds(state: TrussState): number[] {
  if (state.joints.length === 0) return [];
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const j of state.joints) {
    if (j.y < yMin) yMin = j.y;
    if (j.y > yMax) yMax = j.y;
  }
  const height = Math.max(1e-6, yMax - yMin);
  const tol = Math.max(1e-3, height * 0.05);
  const flatTop = state.joints.filter((j) => j.y >= yMax - tol);
  if (flatTop.length >= 2) {
    return flatTop.sort((a, b) => a.x - b.x || a.y - b.y).map((j) => j.id);
  }
  // Sloped/triangular roof truss: pick upper boundary joints (excluding inner bottom-chord nodes)
  const byX = new Map<number, typeof state.joints[number]>();
  for (const j of state.joints) {
    const key = Math.round(j.x * 100);
    const cur = byX.get(key);
    if (!cur || j.y > cur.y) byX.set(key, j);
  }
  const upperCandidates = Array.from(byX.values()).sort((a, b) => a.x - b.x);
  // Keep endpoints + any joint strictly above yMin + tol
  const filtered = upperCandidates.filter(
    (j, idx) => idx === 0 || idx === upperCandidates.length - 1 || j.y > yMin + tol
  );
  return (filtered.length >= 2 ? filtered : upperCandidates).map((j) => j.id);
}

export interface TrussIldTargetOption {
  value: string;
  label: string;
  group: 'Reactions' | 'Members';
  target: TrussIldTarget;
}

export function serializeIldTarget(target: TrussIldTarget): string {
  if (target.kind === 'reaction') {
    return `R:${target.jointId}:${target.component}`;
  }
  return `M:${target.memberId}`;
}

export function parseIldTarget(raw: string): TrussIldTarget | null {
  const parts = raw.split(':');
  if (parts[0] === 'R' && parts.length === 3) {
    const jointId = Number(parts[1]);
    const component = parts[2] === 'rx' ? 'rx' : 'ry';
    if (Number.isFinite(jointId)) return { kind: 'reaction', jointId, component };
  } else if (parts[0] === 'M' && parts.length === 2) {
    const memberId = Number(parts[1]);
    if (Number.isFinite(memberId)) return { kind: 'member', memberId };
  }
  return null;
}

export function buildIldTargetOptions(state: TrussState): TrussIldTargetOption[] {
  const opts: TrussIldTargetOption[] = [];
  const jointMap = new Map(state.joints.map((j) => [j.id, j]));

  for (const sup of state.supports) {
    const j = jointMap.get(sup.jointId);
    if (!j) continue;
    if (sup.type === 'pin' || sup.type === 'roller_h') {
      opts.push({
        value: serializeIldTarget({ kind: 'reaction', jointId: j.id, component: 'ry' }),
        label: `Reaction R_${j.label}y (Vertical at ${j.label})`,
        group: 'Reactions',
        target: { kind: 'reaction', jointId: j.id, component: 'ry' },
      });
    }
    if (sup.type === 'pin' || sup.type === 'roller_v') {
      opts.push({
        value: serializeIldTarget({ kind: 'reaction', jointId: j.id, component: 'rx' }),
        label: `Reaction R_${j.label}x (Horizontal at ${j.label})`,
        group: 'Reactions',
        target: { kind: 'reaction', jointId: j.id, component: 'rx' },
      });
    }
  }

  for (const m of state.members) {
    const js = jointMap.get(m.startId);
    const je = jointMap.get(m.endId);
    const pair = js && je ? `${js.label}–${je.label}` : '';
    opts.push({
      value: serializeIldTarget({ kind: 'member', memberId: m.id }),
      label: `Member ${m.label}${pair ? ` (${pair})` : ''}`,
      group: 'Members',
      target: { kind: 'member', memberId: m.id },
    });
  }

  return opts;
}

export function computeTrussIld(
  state: TrussState,
  unitSystem: UnitSystem,
  loadedJointIds: number[],
  target: TrussIldTarget
): TrussIldResult {
  const jointMap = new Map(state.joints.map((j) => [j.id, j]));
  const memberMap = new Map(state.members.map((m) => [m.id, m]));
  const unitLabel = unitSystem === 'US' ? 'kip/kip' : 'kN/kN';

  let targetLabel = '';
  let targetShortLabel = '';
  if (target.kind === 'reaction') {
    const j = jointMap.get(target.jointId);
    const jLbl = j ? j.label : `J${target.jointId}`;
    const dir = target.component === 'ry' ? 'y' : 'x';
    targetLabel = `Support Reaction R_${jLbl}${dir}`;
    targetShortLabel = `R_${jLbl}${dir}`;
  } else {
    const m = memberMap.get(target.memberId);
    if (m) {
      const js = jointMap.get(m.startId);
      const je = jointMap.get(m.endId);
      const pair = js && je ? ` (${js.label}–${je.label})` : '';
      targetLabel = `Axial Force in ${m.label}${pair}`;
      targetShortLabel = `N(${m.label})`;
    } else {
      targetLabel = `Member M${target.memberId}`;
      targetShortLabel = `M${target.memberId}`;
    }
  }

  // Filter valid loaded joints while preserving user's chosen order (or sorting left-to-right if duplicate)
  const validJoints = loadedJointIds
    .map((id) => jointMap.get(id))
    .filter((j): j is NonNullable<typeof j> => Boolean(j));

  if (validJoints.length < 2) {
    return {
      valid: false,
      message: 'Select at least 2 joints along the loaded chord to generate an Influence Line Diagram.',
      target,
      targetLabel,
      targetShortLabel,
      unitLabel,
      loadedJointIds: validJoints.map((j) => j.id),
      points: [],
      xMin: 0,
      xMax: 1,
      maxPos: null,
      minNeg: null,
      maxAbs: null,
    };
  }

  const points: TrussIldPanelPoint[] = [];

  for (const j of validJoints) {
    // Apply downward unit load P = -1 (1 kN or 1 kip downward) at joint j
    const unitState: TrussState = {
      ...state,
      loads: [{ id: 1, jointId: j.id, fx: 0, fy: -1 }],
    };
    const res = solveTruss(unitState, unitSystem);
    if (!res.stable) {
      return {
        valid: false,
        message: res.warningMessage || 'Truss is geometrically unstable — cannot compute ILD.',
        target,
        targetLabel,
        targetShortLabel,
        unitLabel,
        loadedJointIds: validJoints.map((v) => v.id),
        points: [],
        xMin: 0,
        xMax: 1,
        maxPos: null,
        minNeg: null,
        maxAbs: null,
      };
    }

    let ordinate = 0;
    if (target.kind === 'reaction') {
      const rxn = res.reactions.find((r) => r.jointId === target.jointId);
      if (rxn) {
        ordinate = target.component === 'ry' ? rxn.ry ?? 0 : rxn.rx ?? 0;
      }
    } else {
      const mr = res.members.find((m) => m.id === target.memberId);
      if (mr) ordinate = mr.axialForce;
    }

    if (Math.abs(ordinate) < 1e-9) ordinate = 0;
    points.push({
      jointId: j.id,
      jointLabel: j.label,
      x: j.x,
      y: j.y,
      ordinate,
    });
  }

  // Sort panel points left-to-right by x for continuous horizontal ILD plotting
  points.sort((a, b) => a.x - b.x);

  const xMin = points[0].x;
  const xMax = points[points.length - 1].x;

  if (Math.abs(xMax - xMin) < 1e-7) {
    return {
      valid: false,
      message: 'Selected loaded-path joints must span a non-zero horizontal distance.',
      target,
      targetLabel,
      targetShortLabel,
      unitLabel,
      loadedJointIds: points.map((p) => p.jointId),
      points: [],
      xMin,
      xMax,
      maxPos: null,
      minNeg: null,
      maxAbs: null,
    };
  }

  let maxPos: TrussIldResult['maxPos'] = null;
  let minNeg: TrussIldResult['minNeg'] = null;
  let maxAbs: TrussIldResult['maxAbs'] = null;

  for (const pt of points) {
    if (pt.ordinate > 1e-7 && (!maxPos || pt.ordinate > maxPos.ordinate)) {
      maxPos = { ordinate: pt.ordinate, x: pt.x, jointLabel: pt.jointLabel };
    }
    if (pt.ordinate < -1e-7 && (!minNeg || pt.ordinate < minNeg.ordinate)) {
      minNeg = { ordinate: pt.ordinate, x: pt.x, jointLabel: pt.jointLabel };
    }
    if (!maxAbs || Math.abs(pt.ordinate) > Math.abs(maxAbs.ordinate)) {
      maxAbs = { ordinate: pt.ordinate, x: pt.x, jointLabel: pt.jointLabel };
    }
  }

  return {
    valid: true,
    message: '',
    target,
    targetLabel,
    targetShortLabel,
    unitLabel,
    loadedJointIds: points.map((p) => p.jointId),
    points,
    xMin,
    xMax,
    maxPos,
    minNeg,
    maxAbs,
  };
}

export function evaluateTrussIldAtX(
  ild: TrussIldResult,
  xQuery: number
): { x: number; yChord: number; ordinate: number; snappedJoint: string | null } | null {
  if (!ild.valid || ild.points.length < 2) return null;
  const pts = ild.points;
  const x = Math.max(ild.xMin, Math.min(ild.xMax, xQuery));

  // Snap to exact panel point if within 1.5% of span
  const span = Math.max(1e-6, ild.xMax - ild.xMin);
  for (const pt of pts) {
    if (Math.abs(pt.x - x) <= span * 0.015) {
      return {
        x: pt.x,
        yChord: pt.y,
        ordinate: pt.ordinate,
        snappedJoint: pt.jointLabel,
      };
    }
  }

  // Linear interpolation between adjacent panel joints (panel-stringer behavior)
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (x >= a.x - 1e-9 && x <= b.x + 1e-9) {
      const dx = b.x - a.x;
      const t = dx > 1e-9 ? (x - a.x) / dx : 0;
      return {
        x,
        yChord: a.y + (b.y - a.y) * t,
        ordinate: a.ordinate + (b.ordinate - a.ordinate) * t,
        snappedJoint: null,
      };
    }
  }

  const last = pts[pts.length - 1];
  return {
    x: last.x,
    yChord: last.y,
    ordinate: last.ordinate,
    snappedJoint: last.jointLabel,
  };
}
