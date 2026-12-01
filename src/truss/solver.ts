import {
  AxialClassification,
  TRUSS_CONV,
  TrussDisplacementResult,
  TrussMemberResult,
  TrussReactionResult,
  TrussSolveResult,
  TrussState,
  UnitSystem,
} from './types';

function solveLinearSystem(AInput: number[][], bInput: number[]): number[] | null {
  const n = bInput.length;
  if (n === 0) return [];

  const A = AInput.map((row) => row.slice());
  const b = bInput.slice();

  // Compute row scaling factors for scaled partial pivoting
  const rowScale = new Float64Array(n);
  let maxGlobalEntry = 0;
  for (let i = 0; i < n; i++) {
    let maxRow = 0;
    for (let j = 0; j < n; j++) {
      const av = Math.abs(A[i][j]);
      if (av > maxRow) maxRow = av;
    }
    if (maxRow === 0 || !Number.isFinite(maxRow)) return null;
    rowScale[i] = maxRow;
    if (maxRow > maxGlobalEntry) maxGlobalEntry = maxRow;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let bestScore = -1;
    for (let r = col; r < n; r++) {
      const score = Math.abs(A[r][col]) / rowScale[r];
      if (score > bestScore) {
        bestScore = score;
        pivotRow = r;
      }
    }

    const pivotVal = A[pivotRow][col];
    // Singularity / near-mechanism guard
    if (
      !Number.isFinite(pivotVal) ||
      Math.abs(pivotVal) <= 1e-10 * Math.max(1, maxGlobalEntry) ||
      bestScore <= 1e-10
    ) {
      return null;
    }

    if (pivotRow !== col) {
      const tmpRow = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
      const tmpS = rowScale[col];
      rowScale[col] = rowScale[pivotRow];
      rowScale[pivotRow] = tmpS;
    }

    const diag = A[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = A[r][col] / diag;
      if (factor === 0) continue;
      A[r][col] = 0;
      for (let c = col + 1; c < n; c++) {
        A[r][c] -= factor * A[col][c];
      }
      b[r] -= factor * b[col];
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let j = i + 1; j < n; j++) {
      sum -= A[i][j] * x[j];
    }
    const val = sum / A[i][i];
    if (!Number.isFinite(val)) return null;
    x[i] = val;
  }
  return x;
}

export function solveTruss(state: TrussState, unitSystem: UnitSystem): TrussSolveResult {
  const isUS = unitSystem === 'US';
  const kLen = isUS ? TRUSS_CONV.FT_TO_M : 1;
  const kForce = isUS ? TRUSS_CONV.KIP_TO_KN : 1;
  const kE = isUS ? TRUSS_CONV.KSI_TO_GPA : 1;
  const kArea = isUS ? TRUSS_CONV.IN2_TO_MM2 : 1;

  const joints = state.joints;
  const members = state.members;
  const supports = state.supports;
  const loads = state.loads;
  const rawHinges = Array.isArray(state.hinges) ? state.hinges : [];

  const jCount = joints.length;
  const mCount = members.length;

  const jointIndexMap = new Map<number, number>();
  joints.forEach((j, idx) => jointIndexMap.set(j.id, idx));

  const validHinges = rawHinges.filter((h) => jointIndexMap.has(h.jointId));
  const hingeByJointId = new Map(validHinges.map((h) => [h.jointId, h]));
  const hingeCount = validHinges.length;

  // Build restrained DOF mask
  const nDof = jCount * 2;
  const fixedDof = new Array<boolean>(nDof).fill(false);

  for (const sup of supports) {
    const jIdx = jointIndexMap.get(sup.jointId);
    if (jIdx === undefined) continue;
    if (sup.type === 'pin') {
      fixedDof[2 * jIdx] = true;
      fixedDof[2 * jIdx + 1] = true;
    } else if (sup.type === 'roller_h') {
      // Horizontal roller restrains vertical motion (uy = 0)
      fixedDof[2 * jIdx + 1] = true;
    } else if (sup.type === 'roller_v') {
      // Vertical roller restrains horizontal motion (ux = 0)
      fixedDof[2 * jIdx] = true;
    }
  }

  let rCount = 0;
  for (let i = 0; i < nDof; i++) {
    if (fixedDof[i]) rCount++;
  }

  const doi = mCount + rCount - 2 * jCount;

  const makeUnstable = (warningMessage: string): TrussSolveResult => ({
    stable: false,
    stabilityStatus: 'unstable',
    jointCount: jCount,
    memberCount: mCount,
    reactionCount: rCount,
    hingeCount,
    degreeOfIndeterminacy: doi,
    warningMessage,
    reactions: [],
    members: [],
    displacements: [],
    maxTension: null,
    maxCompression: null,
    maxDisplacement: null,
    equilibriumCheck: { sumFx: 0, sumFy: 0, sumM: 0 },
  });

  if (jCount < 2) {
    return makeUnstable('Add at least 2 joints to define a truss structure.');
  }
  if (mCount < 1) {
    return makeUnstable('Add at least 1 member connecting two joints.');
  }

  // Validate members and detect isolated joints
  const jointDegree = new Array<number>(jCount).fill(0);
  const memberGeom: Array<{
    m: typeof members[number];
    iIdx: number;
    kIdx: number;
    L_m: number;
    L_disp: number;
    c: number;
    s: number;
    angleDeg: number;
    E_disp: number;
    A_disp: number;
    EA_kN: number;
  }> = [];

  for (const m of members) {
    const iIdx = jointIndexMap.get(m.startId);
    const kIdx = jointIndexMap.get(m.endId);
    if (iIdx === undefined || kIdx === undefined) {
      return makeUnstable(`Member ${m.label} references a missing joint.`);
    }
    if (iIdx === kIdx) {
      return makeUnstable(`Member ${m.label} starts and ends at the same joint.`);
    }
    const ji = joints[iIdx];
    const jk = joints[kIdx];
    const dxDisp = jk.x - ji.x;
    const dyDisp = jk.y - ji.y;
    const L_disp = Math.hypot(dxDisp, dyDisp);
    if (L_disp < 1e-7) {
      return makeUnstable(`Member ${m.label} (${ji.label}–${jk.label}) has zero length.`);
    }
    const E_disp = m.customE !== null && m.customE > 0 ? m.customE : state.defaultE;
    const A_disp = m.customA !== null && m.customA > 0 ? m.customA : state.defaultA;
    if (!(E_disp > 0) || !(A_disp > 0)) {
      return makeUnstable(`Member ${m.label} requires positive E and A values.`);
    }

    const L_m = L_disp * kLen;
    // Consistent SI: E (GPa = 1e6 kN/m^2) * A (mm^2 = 1e-6 m^2) = EA in kN
    const EA_kN = (E_disp * kE) * (A_disp * kArea);
    const c = dxDisp / L_disp;
    const s = dyDisp / L_disp;
    const angleDeg = (Math.atan2(dyDisp, dxDisp) * 180) / Math.PI;

    jointDegree[iIdx]++;
    jointDegree[kIdx]++;
    memberGeom.push({
      m,
      iIdx,
      kIdx,
      L_m,
      L_disp,
      c,
      s,
      angleDeg,
      E_disp,
      A_disp,
      EA_kN,
    });
  }

  for (let idx = 0; idx < jCount; idx++) {
    if (jointDegree[idx] === 0) {
      return makeUnstable(
        `Joint ${joints[idx].label} is disconnected (no members attached). Connect or remove it.`
      );
    }
  }

  // Check for unbraced collinear hinge / degree-2 joint mechanisms before matrix assembly
  const incidentMembers: Array<Array<{ c: number; s: number }>> = Array.from(
    { length: jCount },
    () => []
  );
  for (const g of memberGeom) {
    incidentMembers[g.iIdx].push({ c: g.c, s: g.s });
    incidentMembers[g.kIdx].push({ c: -g.c, s: -g.s });
  }

  for (let idx = 0; idx < jCount; idx++) {
    const jt = joints[idx];
    const hinge = hingeByJointId.get(jt.id);
    const inc = incidentMembers[idx];
    if (inc.length === 2) {
      const cross = Math.abs(inc[0].c * inc[1].s - inc[0].s * inc[1].c);
      if (cross < 1e-4) {
        // Two collinear bars meet at this joint: check if a support restrains perpendicular motion
        const fixX = fixedDof[2 * idx];
        const fixY = fixedDof[2 * idx + 1];
        const nx = -inc[0].s;
        const ny = inc[0].c;
        const hasTransverseRestraint =
          (fixX && Math.abs(nx) > 1e-3) || (fixY && Math.abs(ny) > 1e-3);
        if (!hasTransverseRestraint && hinge) {
          return makeUnstable(
            `Geometrically unstable mechanism at Internal Hinge ${hinge.label} (${jt.label}): two collinear members meet here with no transverse restraint. Connect a web member/link or add a support to stabilize the hinge.`
          );
        }
      }
    }
  }

  if (rCount < 3) {
    return makeUnstable(
      `Externally unstable: only ${rCount} reaction component${rCount === 1 ? '' : 's'} (r < 3). Add supports to prevent rigid-body motion.`
    );
  }

  if (mCount + rCount < 2 * jCount) {
    const hingeHint =
      hingeCount > 0
        ? ' Note: compound or 3-hinged trusses with an internal hinge typically require two pin supports (r = 4) or triangulated web members connecting to the hinge.'
        : '';
    return makeUnstable(
      `Geometrically unstable (m + r < 2j): ${mCount} members + ${rCount} reactions = ${mCount + rCount} < ${2 * jCount}. Add diagonal bracing or support restraints.${hingeHint}`
    );
  }

  // Assemble global stiffness matrix K (in kN/m) — pin-jointed 2-DOF truss formulation naturally enforces
  // zero moment transfer (full rotational release) at every joint including Internal Hinges.
  const K: number[][] = Array.from({ length: nDof }, () => new Array<number>(nDof).fill(0));
  for (const g of memberGeom) {
    const kBar = g.EA_kN / g.L_m;
    const cc = g.c * g.c * kBar;
    const ss = g.s * g.s * kBar;
    const cs = g.c * g.s * kBar;

    const dofs = [2 * g.iIdx, 2 * g.iIdx + 1, 2 * g.kIdx, 2 * g.kIdx + 1];
    const ke = [
      [cc, cs, -cc, -cs],
      [cs, ss, -cs, -ss],
      [-cc, -cs, cc, cs],
      [-cs, -ss, cs, ss],
    ];
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) {
        K[dofs[a]][dofs[b]] += ke[a][b];
      }
    }
  }

  // Assemble global applied force vector F (in kN)
  const F = new Array<number>(nDof).fill(0);
  for (const ld of loads) {
    const jIdx = jointIndexMap.get(ld.jointId);
    if (jIdx === undefined) continue;
    F[2 * jIdx] += ld.fx * kForce;
    F[2 * jIdx + 1] += ld.fy * kForce;
  }

  // Partition into free DOFs
  const freeDofs: number[] = [];
  for (let i = 0; i < nDof; i++) {
    if (!fixedDof[i]) freeDofs.push(i);
  }

  const nFree = freeDofs.length;
  const Kff: number[][] = Array.from({ length: nFree }, (_, r) =>
    Array.from({ length: nFree }, (_, c) => K[freeDofs[r]][freeDofs[c]])
  );
  const Ff = freeDofs.map((d) => F[d]);

  const uf = solveLinearSystem(Kff, Ff);
  if (!uf) {
    if (hingeCount > 0) {
      return makeUnstable(
        'Geometric instability detected with Internal Hinge(s): the hinge forms an unbraced mechanism or lies collinearly with the supports (e.g., 3 collinear hinges). Offset the hinge out of line, add a triangulated web member, or add support restraint.'
      );
    }
    return makeUnstable(
      'Global stiffness matrix is singular: geometric instability detected (mechanism, collinear rollers, or concurrent reactions).'
    );
  }

  // Full displacement vector u (in meters)
  const u = new Array<number>(nDof).fill(0);
  for (let i = 0; i < nFree; i++) {
    u[freeDofs[i]] = uf[i];
  }

  // Full nodal reaction vector R = K*u - F (in kN)
  const R = new Array<number>(nDof).fill(0);
  for (let i = 0; i < nDof; i++) {
    if (!fixedDof[i]) continue;
    let ku = 0;
    for (let j = 0; j < nDof; j++) {
      ku += K[i][j] * u[j];
    }
    R[i] = ku - F[i];
  }

  // Build support reactions in display units
  const reactions: TrussReactionResult[] = [];
  // Track reactions per joint so if two supports exist on same joint we don't double count
  const seenSupportJoint = new Set<number>();
  for (const sup of supports) {
    const jIdx = jointIndexMap.get(sup.jointId);
    if (jIdx === undefined || seenSupportJoint.has(sup.jointId)) continue;
    seenSupportJoint.add(sup.jointId);
    const j = joints[jIdx];
    const hasX = fixedDof[2 * jIdx];
    const hasY = fixedDof[2 * jIdx + 1];
    reactions.push({
      supportId: sup.id,
      jointId: j.id,
      jointLabel: j.label,
      type: sup.type,
      rx: hasX ? R[2 * jIdx] / kForce : null,
      ry: hasY ? R[2 * jIdx + 1] / kForce : null,
      x: j.x,
      y: j.y,
    });
  }

  // Compute member forces, stresses, elongations
  const rawForcesKN: number[] = [];
  let maxAbsForceKN = 0;
  for (const g of memberGeom) {
    const dux = u[2 * g.kIdx] - u[2 * g.iIdx];
    const duy = u[2 * g.kIdx + 1] - u[2 * g.iIdx + 1];
    const axialDisp_m = g.c * dux + g.s * duy;
    const N_kN = (g.EA_kN / g.L_m) * axialDisp_m;
    rawForcesKN.push(N_kN);
    if (Math.abs(N_kN) > maxAbsForceKN) maxAbsForceKN = Math.abs(N_kN);
  }

  const zeroForceTolKN = Math.max(1e-5, maxAbsForceKN * 1e-6);
  const memberResults: TrussMemberResult[] = [];
  let maxTension: TrussMemberResult | null = null;
  let maxCompression: TrussMemberResult | null = null;

  for (let idx = 0; idx < memberGeom.length; idx++) {
    const g = memberGeom[idx];
    let N_kN = rawForcesKN[idx];
    let classification: AxialClassification = '0';
    if (Math.abs(N_kN) <= zeroForceTolKN) {
      N_kN = 0;
      classification = '0';
    } else if (N_kN > 0) {
      classification = 'T';
    } else {
      classification = 'C';
    }

    const axialForceDisp = N_kN / kForce;
    // Stress: MPa = (kN / mm^2) * 1000; US ksi = kip / in^2
    const stressDisp = isUS
      ? axialForceDisp / g.A_disp
      : (N_kN / g.A_disp) * 1000;
    // Elongation: dL_m = N_kN * L_m / EA_kN
    const dL_m = (N_kN * g.L_m) / g.EA_kN;
    const elongationDisp = isUS ? dL_m / (TRUSS_CONV.IN_TO_MM * 0.001) : dL_m * 1000;

    const mr: TrussMemberResult = {
      id: g.m.id,
      label: g.m.label,
      startId: g.m.startId,
      endId: g.m.endId,
      startLabel: joints[g.iIdx].label,
      endLabel: joints[g.kIdx].label,
      length: g.L_disp,
      angleDeg: g.angleDeg,
      E: g.E_disp,
      A: g.A_disp,
      axialForce: axialForceDisp,
      classification,
      stress: stressDisp,
      elongation: elongationDisp,
    };
    memberResults.push(mr);

    if (classification === 'T' && (!maxTension || mr.axialForce > maxTension.axialForce)) {
      maxTension = mr;
    }
    if (
      classification === 'C' &&
      (!maxCompression || mr.axialForce < maxCompression.axialForce)
    ) {
      maxCompression = mr;
    }
  }

  // Displacements in mm (SI) or in (US)
  const dispScale = isUS ? 1 / (TRUSS_CONV.IN_TO_MM * 0.001) : 1000;
  const displacements: TrussDisplacementResult[] = [];
  let maxDisplacement: TrussDisplacementResult | null = null;
  for (let idx = 0; idx < jCount; idx++) {
    const ux = u[2 * idx] * dispScale;
    const uy = u[2 * idx + 1] * dispScale;
    const uMag = Math.hypot(ux, uy);
    const dr: TrussDisplacementResult = {
      jointId: joints[idx].id,
      jointLabel: joints[idx].label,
      x: joints[idx].x,
      y: joints[idx].y,
      ux: Math.abs(ux) < 1e-12 ? 0 : ux,
      uy: Math.abs(uy) < 1e-12 ? 0 : uy,
      uMag: Math.abs(uMag) < 1e-12 ? 0 : uMag,
    };
    displacements.push(dr);
    if (!maxDisplacement || dr.uMag > maxDisplacement.uMag) {
      maxDisplacement = dr;
    }
  }

  // Global equilibrium verification (in display units)
  let sumFx = 0;
  let sumFy = 0;
  let sumM = 0;
  for (const ld of loads) {
    const jIdx = jointIndexMap.get(ld.jointId);
    if (jIdx === undefined) continue;
    const j = joints[jIdx];
    sumFx += ld.fx;
    sumFy += ld.fy;
    sumM += j.x * ld.fy - j.y * ld.fx;
  }
  for (const r of reactions) {
    const rx = r.rx ?? 0;
    const ry = r.ry ?? 0;
    sumFx += rx;
    sumFy += ry;
    sumM += r.x * ry - r.y * rx;
  }

  return {
    stable: true,
    stabilityStatus: doi === 0 ? 'determinate' : 'indeterminate',
    jointCount: jCount,
    memberCount: mCount,
    reactionCount: rCount,
    hingeCount,
    degreeOfIndeterminacy: doi,
    warningMessage: '',
    reactions,
    members: memberResults,
    displacements,
    maxTension,
    maxCompression,
    maxDisplacement,
    equilibriumCheck: { sumFx, sumFy, sumM },
  };
}
