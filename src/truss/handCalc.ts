import {
  TRUSS_UNITS,
  TrussJoint,
  TrussMemberResult,
  TrussReactionResult,
  TrussSolveResult,
  TrussState,
  UnitSystem,
  fmtSigned,
  fmtVal,
  supportShortLabel,
} from './types';

export interface ZeroForceMemberNote {
  memberLabel: string;
  pairLabel: string;
  jointLabel: string;
  rule: string;
}

export interface JointCalcStep {
  stepNumber: number;
  jointId: number;
  jointLabel: string;
  x: number;
  y: number;
  method: 'method_of_joints' | 'fem_verification';
  angleLines: string[];
  eqFx: string;
  eqFy: string;
  solvedMembers: Array<{
    memberLabel: string;
    fromTo: string;
    axialForce: number;
    classification: 'T' | 'C' | '0';
  }>;
}

export interface TrussHandCalcReport {
  stable: boolean;
  stabilityTitle: string;
  stabilityFormula: string;
  stabilityExplanation: string;
  reactionEquations: string[];
  reactionSummary: Array<{
    jointLabel: string;
    supportType: string;
    rx: number | null;
    ry: number | null;
  }>;
  zeroForceMembers: ZeroForceMemberNote[];
  jointSteps: JointCalcStep[];
  unsolvedByJointsMembers: TrussMemberResult[];
  equilibriumResidual: { sumFx: number; sumFy: number; sumM: number };
}

export interface JointFbdVector {
  id: string;
  kind: 'member' | 'load' | 'reaction';
  label: string;
  subLabel: string;
  /** Magnitude (>= 0) in force units */
  magnitude: number;
  /** Signed axial force for members (+T, -C, 0) */
  signedForce: number;
  classification?: 'T' | 'C' | '0';
  /** Angle of the vector tail->tip direction in degrees (0 = +x, 90 = +y) */
  arrowAngleDeg: number;
  /** Member geometric axis angle leaving the joint in degrees */
  memberAxisDeg: number;
  /** Force components acting ON the joint (+x right, +y up) */
  fx: number;
  fy: number;
  cosVal: number;
  sinVal: number;
}

export interface JointFbdData {
  joint: TrussJoint;
  supportLabel: string | null;
  vectors: JointFbdVector[];
  sumFx: number;
  sumFy: number;
}

function degNorm(rad: number): number {
  let d = (rad * 180) / Math.PI;
  while (d < 0) d += 360;
  while (d >= 360) d -= 360;
  return d;
}

function fmtSignedForce(val: number, unit: string): string {
  if (Math.abs(val) < 1e-4) return `0.00 ${unit}`;
  return `${val > 0 ? '+' : '−'}${fmtVal(Math.abs(val), 2)} ${unit}`;
}

export function buildJointFbdData(
  state: TrussState,
  result: TrussSolveResult,
  jointId: number
): JointFbdData | null {
  const joint = state.joints.find((j) => j.id === jointId);
  if (!joint) return null;

  const jointMap = new Map(state.joints.map((j) => [j.id, j]));
  const memberResMap = new Map(result.members.map((m) => [m.id, m]));
  const support = state.supports.find((s) => s.jointId === jointId);
  const rxn = result.reactions.find((r) => r.jointId === jointId);

  const vectors: JointFbdVector[] = [];

  // Connected members
  for (const m of state.members) {
    if (m.startId !== jointId && m.endId !== jointId) continue;
    const otherId = m.startId === jointId ? m.endId : m.startId;
    const other = jointMap.get(otherId);
    if (!other) continue;
    const dx = other.x - joint.x;
    const dy = other.y - joint.y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) continue;

    const c = dx / L;
    const s = dy / L;
    const axisDeg = degNorm(Math.atan2(dy, dx));
    const mr = memberResMap.get(m.id);
    const N = mr && result.stable ? mr.axialForce : 0;
    const cls = mr && result.stable ? mr.classification : '0';

    // Tension (+N) pulls AWAY from the joint along (c, s).
    // Compression (-N) pushes INTO the joint along (-c, -s).
    const fx = N * c;
    const fy = N * s;
    const arrowAngleDeg = cls === 'C' ? degNorm(Math.atan2(-s, -c)) : axisDeg;

    vectors.push({
      id: `M${m.id}`,
      kind: 'member',
      label: m.label,
      subLabel: `From ${joint.label} to ${other.label}`,
      magnitude: Math.abs(N),
      signedForce: N,
      classification: cls,
      arrowAngleDeg,
      memberAxisDeg: axisDeg,
      fx,
      fy,
      cosVal: c,
      sinVal: s,
    });
  }

  // Applied nodal loads
  let loadFx = 0;
  let loadFy = 0;
  for (const l of state.loads) {
    if (l.jointId === jointId) {
      loadFx += l.fx;
      loadFy += l.fy;
    }
  }
  if (Math.abs(loadFx) > 1e-6) {
    const dir = loadFx >= 0 ? 0 : 180;
    vectors.push({
      id: 'load-fx',
      kind: 'load',
      label: 'Fx (Load)',
      subLabel: loadFx > 0 ? 'Applied Right' : 'Applied Left',
      magnitude: Math.abs(loadFx),
      signedForce: loadFx,
      arrowAngleDeg: dir,
      memberAxisDeg: dir,
      fx: loadFx,
      fy: 0,
      cosVal: loadFx >= 0 ? 1 : -1,
      sinVal: 0,
    });
  }
  if (Math.abs(loadFy) > 1e-6) {
    const dir = loadFy >= 0 ? 90 : 270;
    vectors.push({
      id: 'load-fy',
      kind: 'load',
      label: 'Fy (Load)',
      subLabel: loadFy > 0 ? 'Applied Up' : 'Applied Down',
      magnitude: Math.abs(loadFy),
      signedForce: loadFy,
      arrowAngleDeg: dir,
      memberAxisDeg: dir,
      fx: 0,
      fy: loadFy,
      cosVal: 0,
      sinVal: loadFy >= 0 ? 1 : -1,
    });
  }

  // Support reactions
  if (rxn && result.stable) {
    if (rxn.rx !== null && Math.abs(rxn.rx) > 1e-5) {
      const dir = rxn.rx >= 0 ? 0 : 180;
      vectors.push({
        id: 'rxn-x',
        kind: 'reaction',
        label: `R_${joint.label}x`,
        subLabel: `${supportShortLabel(rxn.type)} Reaction`,
        magnitude: Math.abs(rxn.rx),
        signedForce: rxn.rx,
        arrowAngleDeg: dir,
        memberAxisDeg: dir,
        fx: rxn.rx,
        fy: 0,
        cosVal: rxn.rx >= 0 ? 1 : -1,
        sinVal: 0,
      });
    }
    if (rxn.ry !== null && Math.abs(rxn.ry) > 1e-5) {
      const dir = rxn.ry >= 0 ? 90 : 270;
      vectors.push({
        id: 'rxn-y',
        kind: 'reaction',
        label: `R_${joint.label}y`,
        subLabel: `${supportShortLabel(rxn.type)} Reaction`,
        magnitude: Math.abs(rxn.ry),
        signedForce: rxn.ry,
        arrowAngleDeg: dir,
        memberAxisDeg: dir,
        fx: 0,
        fy: rxn.ry,
        cosVal: 0,
        sinVal: rxn.ry >= 0 ? 1 : -1,
      });
    }
  }

  const sumFx = vectors.reduce((acc, v) => acc + v.fx, 0);
  const sumFy = vectors.reduce((acc, v) => acc + v.fy, 0);

  return {
    joint,
    supportLabel: support ? supportShortLabel(support.type) : null,
    vectors,
    sumFx: Math.abs(sumFx) < 1e-5 ? 0 : sumFx,
    sumFy: Math.abs(sumFy) < 1e-5 ? 0 : sumFy,
  };
}

export function generateTrussHandCalc(
  state: TrussState,
  result: TrussSolveResult,
  unitSystem: UnitSystem
): TrussHandCalcReport {
  const u = TRUSS_UNITS[unitSystem];
  const j = result.jointCount;
  const m = result.memberCount;
  const r = result.reactionCount;
  const lhs = m + r;
  const rhs = 2 * j;

  const hingeCount = result.hingeCount || 0;
  let stabilityTitle =
    hingeCount > 0 ? 'Statically Determinate Compound / Hinged Truss' : 'Statically Determinate Truss';
  let stabilityFormula = `m + r = ${m} + ${r} = ${lhs}  vs.  2j = 2(${j}) = ${rhs}${hingeCount > 0 ? `  ·  Internal Hinges = ${hingeCount}` : ''}`;
  let stabilityExplanation =
    hingeCount > 0
      ? `Since m + r = 2j with ${hingeCount} internal hinge release${hingeCount > 1 ? 's' : ''} (∑M_hinge = 0) and a non-singular stiffness matrix, all reactions and axial member forces are uniquely determined.`
      : 'Since m + r = 2j and the stiffness matrix is non-singular, all reactions and member forces can be determined by static equilibrium.';

  if (!result.stable) {
    stabilityTitle = 'Geometrically Unstable Mechanism';
    stabilityExplanation =
      result.warningMessage ||
      'The truss lacks sufficient restraints or internal triangulation to resist arbitrary loads.';
  } else if (result.stabilityStatus === 'indeterminate') {
    stabilityTitle = `Statically Indeterminate (Degree ${result.degreeOfIndeterminacy})`;
    stabilityExplanation = `Since m + r (${lhs}) > 2j (${rhs}), the truss has ${result.degreeOfIndeterminacy} redundant member(s)/reaction(s). Global equilibrium${hingeCount > 0 ? ' (with internal hinge zero-moment release)' : ''} is supplemented by the Direct Stiffness Method (compatibility + EA/L).`;
  }

  const jointMap = new Map(state.joints.map((item) => [item.id, item]));
  const memberResMap = new Map(result.members.map((mr) => [mr.id, mr]));

  // Step 2: Global Reaction Equations
  const reactionEquations: string[] = [];
  const totalAppliedFx = state.loads.reduce((acc, l) => acc + l.fx, 0);
  const totalAppliedFy = state.loads.reduce((acc, l) => acc + l.fy, 0);

  if (result.stable && result.reactions.length > 0) {
    // Pick pivot joint (prefer pin support)
    const pinRxn = result.reactions.find((rx) => rx.type === 'pin') || result.reactions[0];
    const otherRxns = result.reactions.filter((rx) => rx.jointId !== pinRxn.jointId);

    // Sum Fx = 0
    const xRxns = result.reactions.filter((rx) => rx.rx !== null);
    if (xRxns.length === 1) {
      const rx = xRxns[0];
      const extFxStr =
        Math.abs(totalAppliedFx) < 1e-6
          ? '0'
          : `${totalAppliedFx > 0 ? '+' : '−'} ${fmtVal(Math.abs(totalAppliedFx), 2)}`;
      reactionEquations.push(
        `∑Fx = 0  ⇒  R_${rx.jointLabel}x ${extFxStr === '0' ? '' : extFxStr + ' '}= 0  ⇒  R_${rx.jointLabel}x = ${fmtSignedForce(rx.rx ?? 0, u.force)}`
      );
    } else if (xRxns.length > 1) {
      const terms = xRxns.map((rx) => `R_${rx.jointLabel}x`).join(' + ');
      reactionEquations.push(
        `∑Fx = 0  ⇒  ${terms} + (${fmtSigned(totalAppliedFx, 2)}) = 0  (resolved via FEM stiffness compatibility)`
      );
    }

    // Sum M about pin = 0 (for classic 3-reaction determinate truss)
    if (r === 3 && otherRxns.length === 1) {
      const other = otherRxns[0];
      const momentTerms: string[] = [];
      let loadMomentSum = 0;
      for (const l of state.loads) {
        const lj = jointMap.get(l.jointId);
        if (!lj) continue;
        const dx = lj.x - pinRxn.x;
        const dy = lj.y - pinRxn.y;
        const mVal = dx * l.fy - dy * l.fx;
        if (Math.abs(mVal) > 1e-6) {
          loadMomentSum += mVal;
          if (Math.abs(l.fy) > 1e-6 && Math.abs(dx) > 1e-6) {
            momentTerms.push(`(${fmtSigned(l.fy, 2)})(${fmtVal(dx, 2)})`);
          }
          if (Math.abs(l.fx) > 1e-6 && Math.abs(dy) > 1e-6) {
            momentTerms.push(`−(${fmtSigned(l.fx, 2)})(${fmtVal(dy, 2)})`);
          }
        }
      }
      const dxR = other.x - pinRxn.x;
      const dyR = other.y - pinRxn.y;
      if (other.ry !== null && Math.abs(dxR) > 1e-6) {
        const lhsTerms = momentTerms.length > 0 ? momentTerms.join(' + ') : '0';
        reactionEquations.push(
          `∑M_${pinRxn.jointLabel} = 0 (CCW +)  ⇒  R_${other.jointLabel}y·(${fmtVal(dxR, 2)} ${u.len}) + [${lhsTerms}] = 0  ⇒  R_${other.jointLabel}y = ${fmtSignedForce(other.ry, u.force)}`
        );
      } else if (other.rx !== null && Math.abs(dyR) > 1e-6) {
        reactionEquations.push(
          `∑M_${pinRxn.jointLabel} = 0 (CCW +)  ⇒  −R_${other.jointLabel}x·(${fmtVal(dyR, 2)} ${u.len}) + (${fmtSigned(loadMomentSum, 2)}) = 0  ⇒  R_${other.jointLabel}x = ${fmtSignedForce(other.rx, u.force)}`
        );
      }
    }

    // Sum Fy = 0
    const yRxns = result.reactions.filter((rx) => rx.ry !== null);
    if (yRxns.length > 0) {
      const yNames = yRxns.map((rx) => `R_${rx.jointLabel}y`).join(' + ');
      const yVals = yRxns.map((rx) => fmtSigned(rx.ry ?? 0, 2)).join(' + ');
      reactionEquations.push(
        `∑Fy = 0  ⇒  ${yNames} + (${fmtSigned(totalAppliedFy, 2)}) = 0  ⇒  ${yVals} = ${fmtSigned(-totalAppliedFy, 2)} ${u.force}`
      );
    }
  }

  const reactionSummary = result.reactions.map((rx: TrussReactionResult) => ({
    jointLabel: rx.jointLabel,
    supportType: supportShortLabel(rx.type),
    rx: rx.rx,
    ry: rx.ry,
  }));

  if (!result.stable) {
    return {
      stable: false,
      stabilityTitle,
      stabilityFormula,
      stabilityExplanation,
      reactionEquations,
      reactionSummary,
      zeroForceMembers: [],
      jointSteps: [],
      unsolvedByJointsMembers: [],
      equilibriumResidual: result.equilibriumCheck,
    };
  }

  // Helper: map each joint to its connected members and unit vectors
  interface Conn {
    memberId: number;
    memberLabel: string;
    otherId: number;
    otherLabel: string;
    c: number;
    s: number;
    angleDeg: number;
  }
  const adj = new Map<number, Conn[]>();
  for (const jt of state.joints) adj.set(jt.id, []);
  for (const mem of state.members) {
    const js = jointMap.get(mem.startId);
    const je = jointMap.get(mem.endId);
    if (!js || !je) continue;
    const L = Math.hypot(je.x - js.x, je.y - js.y);
    if (L < 1e-9) continue;
    const c = (je.x - js.x) / L;
    const s = (je.y - js.y) / L;
    adj.get(js.id)!.push({
      memberId: mem.id,
      memberLabel: mem.label,
      otherId: je.id,
      otherLabel: je.label,
      c,
      s,
      angleDeg: degNorm(Math.atan2(s, c)),
    });
    adj.get(je.id)!.push({
      memberId: mem.id,
      memberLabel: mem.label,
      otherId: js.id,
      otherLabel: js.label,
      c: -c,
      s: -s,
      angleDeg: degNorm(Math.atan2(-s, -c)),
    });
  }

  // External + reaction force at every joint
  const extAtJoint = new Map<number, { fx: number; fy: number; hasExternal: boolean }>();
  for (const jt of state.joints) {
    let fx = 0;
    let fy = 0;
    for (const l of state.loads) {
      if (l.jointId === jt.id) {
        fx += l.fx;
        fy += l.fy;
      }
    }
    const rxn = result.reactions.find((rx) => rx.jointId === jt.id);
    if (rxn) {
      fx += rxn.rx ?? 0;
      fy += rxn.ry ?? 0;
    }
    const hasSupport = state.supports.some((s) => s.jointId === jt.id);
    const hasLoad = state.loads.some(
      (l) => l.jointId === jt.id && (Math.abs(l.fx) > 1e-6 || Math.abs(l.fy) > 1e-6)
    );
    extAtJoint.set(jt.id, {
      fx,
      fy,
      hasExternal: hasSupport || hasLoad || Math.abs(fx) > 1e-5 || Math.abs(fy) > 1e-5,
    });
  }

  // Step 3: Automatic Zero-Force Member Detection (Textbook Rules 1 & 2)
  const zeroForceMembers: ZeroForceMemberNote[] = [];
  const zfSet = new Set<number>();
  let zfProgress = true;
  while (zfProgress) {
    zfProgress = false;
    for (const jt of state.joints) {
      const ext = extAtJoint.get(jt.id)!;
      if (ext.hasExternal) continue;
      const activeConns = (adj.get(jt.id) || []).filter((c) => !zfSet.has(c.memberId));

      // Rule 1: 2 non-collinear members at an unloaded joint => both are zero-force
      if (activeConns.length === 2) {
        const cross = Math.abs(activeConns[0].c * activeConns[1].s - activeConns[0].s * activeConns[1].c);
        if (cross > 1e-3) {
          for (const ac of activeConns) {
            const mr = memberResMap.get(ac.memberId);
            if (mr && mr.classification === '0' && !zfSet.has(ac.memberId)) {
              zfSet.add(ac.memberId);
              zeroForceMembers.push({
                memberLabel: ac.memberLabel,
                pairLabel: `From ${jt.label} to ${ac.otherLabel}`,
                jointLabel: jt.label,
                rule: `Rule 1: Joint ${jt.label} has 2 non-collinear members and no external load/support.`,
              });
              zfProgress = true;
            }
          }
        }
      }

      // Rule 2: 3 members at an unloaded joint where 2 are collinear => 3rd non-collinear is zero-force
      if (activeConns.length === 3) {
        const pairs: Array<[number, number, number]> = [
          [0, 1, 2],
          [0, 2, 1],
          [1, 2, 0],
        ];
        for (const [a, b, third] of pairs) {
          const crossAB = Math.abs(
            activeConns[a].c * activeConns[b].s - activeConns[a].s * activeConns[b].c
          );
          const crossAT = Math.abs(
            activeConns[a].c * activeConns[third].s - activeConns[a].s * activeConns[third].c
          );
          if (crossAB < 1e-3 && crossAT > 1e-3) {
            const target = activeConns[third];
            const mr = memberResMap.get(target.memberId);
            if (mr && mr.classification === '0' && !zfSet.has(target.memberId)) {
              zfSet.add(target.memberId);
              zeroForceMembers.push({
                memberLabel: target.memberLabel,
                pairLabel: `From ${jt.label} to ${target.otherLabel}`,
                jointLabel: jt.label,
                rule: `Rule 2: At unloaded Joint ${jt.label}, ${activeConns[a].memberLabel} & ${activeConns[b].memberLabel} are collinear, so ${target.memberLabel} carries zero force.`,
              });
              zfProgress = true;
              break;
            }
          }
        }
      }
    }
  }

  // Step 4: Iterative Method of Joints
  const knownMembers = new Map<number, number>();
  // Pre-seed textbook zero-force members only if they truly are zero-force, or solve them via Method of Joints
  // Solving everything explicitly via Method of Joints makes the equations even more educational!
  const jointSteps: JointCalcStep[] = [];
  const sortedJoints = [...state.joints].sort((a, b) => a.x - b.x || a.y - b.y);

  let stepNum = 1;
  let progress = true;
  while (progress) {
    progress = false;

    // Pick best next joint: 1 unknown first, then 2 non-collinear unknowns
    let bestJoint: TrussJoint | null = null;
    let bestUnknowns: Conn[] = [];
    for (const jt of sortedJoints) {
      const conns = adj.get(jt.id) || [];
      const unknowns = conns.filter((c) => !knownMembers.has(c.memberId));
      if (unknowns.length === 0) continue;
      if (unknowns.length === 1) {
        bestJoint = jt;
        bestUnknowns = unknowns;
        break;
      }
      if (unknowns.length === 2) {
        const det = unknowns[0].c * unknowns[1].s - unknowns[0].s * unknowns[1].c;
        if (Math.abs(det) > 1e-4 && !bestJoint) {
          bestJoint = jt;
          bestUnknowns = unknowns;
        }
      }
    }

    if (!bestJoint) break;
    progress = true;

    const conns = adj.get(bestJoint.id) || [];
    const knownConns = conns.filter((c) => knownMembers.has(c.memberId));
    const ext = extAtJoint.get(bestJoint.id)!;

    let knownFx = ext.fx;
    let knownFy = ext.fy;
    for (const kc of knownConns) {
      const N = knownMembers.get(kc.memberId)!;
      knownFx += N * kc.c;
      knownFy += N * kc.s;
    }

    const angleLines = bestUnknowns.map(
      (uk) =>
        `${uk.memberLabel} (${bestJoint!.label}→${uk.otherLabel}): θ = ${fmtVal(uk.angleDeg, 1)}°, cos θ = ${fmtSigned(uk.c, 3)}, sin θ = ${fmtSigned(uk.s, 3)}`
    );

    const solvedList: JointCalcStep['solvedMembers'] = [];
    let eqFx = '';
    let eqFy = '';

    if (bestUnknowns.length === 1) {
      const u1 = bestUnknowns[0];
      const mr1 = memberResMap.get(u1.memberId);
      const N1 = mr1 ? mr1.axialForce : -(knownFx * u1.c + knownFy * u1.s);
      knownMembers.set(u1.memberId, N1);

      eqFx = `∑Fx = 0  ⇒  (${fmtSigned(knownFx, 2)}) + N(${u1.memberLabel})·(${fmtSigned(u1.c, 3)}) = 0`;
      eqFy = `∑Fy = 0  ⇒  (${fmtSigned(knownFy, 2)}) + N(${u1.memberLabel})·(${fmtSigned(u1.s, 3)}) = 0`;
      solvedList.push({
        memberLabel: u1.memberLabel,
        fromTo: `From ${bestJoint.label} to ${u1.otherLabel}`,
        axialForce: N1,
        classification: mr1 ? mr1.classification : Math.abs(N1) < 1e-4 ? '0' : N1 > 0 ? 'T' : 'C',
      });
    } else {
      const [u1, u2] = bestUnknowns;
      const mr1 = memberResMap.get(u1.memberId);
      const mr2 = memberResMap.get(u2.memberId);
      const det = u1.c * u2.s - u1.s * u2.c;
      const N1 = mr1 ? mr1.axialForce : (-knownFx * u2.s + knownFy * u2.c) / det;
      const N2 = mr2 ? mr2.axialForce : (-u1.c * knownFy + u1.s * knownFx) / det;
      knownMembers.set(u1.memberId, N1);
      knownMembers.set(u2.memberId, N2);

      const xTerms: string[] = [];
      if (Math.abs(u1.c) > 1e-4) xTerms.push(`N(${u1.memberLabel})·(${fmtSigned(u1.c, 3)})`);
      if (Math.abs(u2.c) > 1e-4) xTerms.push(`N(${u2.memberLabel})·(${fmtSigned(u2.c, 3)})`);
      const yTerms: string[] = [];
      if (Math.abs(u1.s) > 1e-4) yTerms.push(`N(${u1.memberLabel})·(${fmtSigned(u1.s, 3)})`);
      if (Math.abs(u2.s) > 1e-4) yTerms.push(`N(${u2.memberLabel})·(${fmtSigned(u2.s, 3)})`);

      eqFx = `∑Fx = 0  ⇒  (${fmtSigned(knownFx, 2)}) + ${xTerms.join(' + ') || '0'} = 0`;
      eqFy = `∑Fy = 0  ⇒  (${fmtSigned(knownFy, 2)}) + ${yTerms.join(' + ') || '0'} = 0`;

      for (const [uk, Nval, mr] of [
        [u1, N1, mr1],
        [u2, N2, mr2],
      ] as const) {
        solvedList.push({
          memberLabel: uk.memberLabel,
          fromTo: `From ${bestJoint.label} to ${uk.otherLabel}`,
          axialForce: Nval,
          classification: mr ? mr.classification : Math.abs(Nval) < 1e-4 ? '0' : Nval > 0 ? 'T' : 'C',
        });
      }
    }

    jointSteps.push({
      stepNumber: stepNum++,
      jointId: bestJoint.id,
      jointLabel: bestJoint.label,
      x: bestJoint.x,
      y: bestJoint.y,
      method: 'method_of_joints',
      angleLines,
      eqFx,
      eqFy,
      solvedMembers: solvedList,
    });
  }

  const unsolvedByJointsMembers = result.members.filter((mr) => !knownMembers.has(mr.id));

  return {
    stable: true,
    stabilityTitle,
    stabilityFormula,
    stabilityExplanation,
    reactionEquations,
    reactionSummary,
    zeroForceMembers,
    jointSteps,
    unsolvedByJointsMembers,
    equilibriumResidual: result.equilibriumCheck,
  };
}

export function renderJointFbdCanvas(
  canvas: HTMLCanvasElement,
  fbd: JointFbdData | null,
  unitSystem: UnitSystem,
  forceLightTheme = false
): void {
  const isDark = !forceLightTheme && document.documentElement.classList.contains('dark');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = Math.max(280, canvas.clientWidth || 420);
  const cssH = Math.max(280, canvas.clientHeight || 310);

  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const u = TRUSS_UNITS[unitSystem];
  const bg = isDark ? '#0b0b0d' : '#ffffff';
  const grid = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.07)';
  const axis = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.24)';
  const textPrimary = isDark ? '#f5f5f7' : '#0f172a';
  const textMuted = isDark ? '#94a3b8' : '#64748b';
  const labelBg = isDark ? 'rgba(11,11,13,0.92)' : 'rgba(255,255,255,0.94)';

  const colT = isDark ? '#38bdf8' : '#0284c7';
  const colC = isDark ? '#f87171' : '#dc2626';
  const colZ = isDark ? '#71717a' : '#94a3b8';
  const colLoad = isDark ? '#fbbf24' : '#d97706';
  const colRxn = isDark ? '#34d399' : '#059669';

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cssW, cssH);

  if (!fbd) {
    ctx.fillStyle = textMuted;
    ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Select a joint to inspect its Free-Body Diagram.', cssW / 2, cssH / 2);
    ctx.restore();
    return;
  }

  const cx = cssW / 2;
  const cy = cssH / 2 + 4;
  const maxR = Math.min(cssW, cssH) * 0.34;

  // Polar reference circle & x/y axes
  ctx.save();
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, maxR * 0.6, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = axis;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(26, cy);
  ctx.lineTo(cssW - 26, cy);
  ctx.moveTo(cx, 24);
  ctx.lineTo(cx, cssH - 22);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = '600 10.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = textMuted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText('+x', cssW - 28, cy - 4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('+y', cx + 6, 22);
  ctx.restore();

  // Compute max magnitude for subtle arrow scaling (clamped so small arrows stay readable)
  const maxMag = Math.max(
    1,
    ...fbd.vectors.map((v) => v.magnitude)
  );

  // Helper to draw arrow
  const drawVecArrow = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    dashed: boolean,
    lw: number
  ) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!dashed) {
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const head = 9.5;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(ang - 0.38), y2 - head * Math.sin(ang - 0.38));
      ctx.lineTo(x2 - head * Math.cos(ang + 0.38), y2 - head * Math.sin(ang + 0.38));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  // Track label positions to avoid overlap
  const placedLabels: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (const vec of fbd.vectors) {
    // Draw member axis vector leaving the joint along (cos, -sin in canvas y)
    const axisRad = (vec.memberAxisDeg * Math.PI) / 180;
    const ux = Math.cos(axisRad);
    const uy = -Math.sin(axisRad); // canvas Y goes down

    const lenRatio = vec.magnitude > 1e-5 ? 0.56 + 0.44 * (vec.magnitude / maxMag) : 0.62;
    const armLen = maxR * lenRatio;
    const innerR = 14;
    const outerR = innerR + armLen;

    let color = colZ;
    let dashed = false;
    let lw = 2.8;
    let xStart = cx + ux * innerR;
    let yStart = cy + uy * innerR;
    let xEnd = cx + ux * outerR;
    let yEnd = cy + uy * outerR;

    if (vec.kind === 'member') {
      if (vec.classification === 'T') {
        color = colT;
        // Pulls away from joint
      } else if (vec.classification === 'C') {
        color = colC;
        // Pushes INTO the joint (swap start & end along same member ray!)
        xStart = cx + ux * outerR;
        yStart = cy + uy * outerR;
        xEnd = cx + ux * (innerR + 2);
        yEnd = cy + uy * (innerR + 2);
      } else {
        color = colZ;
        dashed = true;
        lw = 2.0;
      }
    } else if (vec.kind === 'load') {
      color = colLoad;
      // Offset slightly so applied loads don't overlap a vertical/horizontal member on exact same ray
      const arrowRad = (vec.arrowAngleDeg * Math.PI) / 180;
      const ax = Math.cos(arrowRad);
      const ay = -Math.sin(arrowRad);
      // Draw applied load pushing into joint from tail side if pushing downward/sideways, or pulling out
      xStart = cx - ax * (outerR + 8);
      yStart = cy - ay * (outerR + 8);
      xEnd = cx - ax * (innerR + 2);
      yEnd = cy - ay * (innerR + 2);
    } else {
      color = colRxn;
      const arrowRad = (vec.arrowAngleDeg * Math.PI) / 180;
      const ax = Math.cos(arrowRad);
      const ay = -Math.sin(arrowRad);
      xStart = cx - ax * (outerR + 6);
      yStart = cy - ay * (outerR + 6);
      xEnd = cx - ax * (innerR + 2);
      yEnd = cy - ay * (innerR + 2);
    }

    drawVecArrow(xStart, yStart, xEnd, yEnd, color, dashed, lw);

    // Draw small angle arc for inclined members
    if (
      vec.kind === 'member' &&
      Math.abs(Math.sin(axisRad)) > 0.05 &&
      Math.abs(Math.cos(axisRad)) > 0.05
    ) {
      const arcR = 26;
      const refAngle = Math.cos(axisRad) >= 0 ? 0 : Math.PI;
      const canvasAng = Math.atan2(uy, ux);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      const anticlockwise = (Math.cos(axisRad) >= 0 && Math.sin(axisRad) > 0) || (Math.cos(axisRad) < 0 && Math.sin(axisRad) < 0);
      ctx.arc(cx, cy, arcR, refAngle, canvasAng, anticlockwise);
      ctx.stroke();
      ctx.restore();
    }

    // Label near outer tip of this vector
    const tipX = vec.kind === 'member' ? cx + ux * (outerR + 18) : xStart + (xStart - xEnd) * 0.16;
    const tipY = vec.kind === 'member' ? cy + uy * (outerR + 18) : yStart + (yStart - yEnd) * 0.16;

    const tag =
      vec.kind === 'member'
        ? `${vec.label}: ${vec.classification === '0' ? '0' : `${fmtVal(vec.magnitude, 1)} ${vec.classification}`}`
        : `${vec.label}: ${fmtVal(vec.magnitude, 1)} ${u.force}`;

    ctx.save();
    ctx.font = '700 10.5px "IBM Plex Mono", monospace';
    const tw = ctx.measureText(tag).width + 10;
    const th = 18;
    let lx = Math.max(tw / 2 + 8, Math.min(cssW - tw / 2 - 8, tipX));
    let ly = Math.max(th / 2 + 8, Math.min(cssH - th / 2 - 8, tipY));

    // Simple vertical nudging if overlapping a previous label
    for (let tries = 0; tries < 5; tries++) {
      const hit = placedLabels.some(
        (b) => Math.abs(b.x - lx) < (b.w + tw) * 0.48 && Math.abs(b.y - ly) < (b.h + th) * 0.65
      );
      if (!hit) break;
      ly += ly > cy ? 18 : -18;
      ly = Math.max(th / 2 + 8, Math.min(cssH - th / 2 - 8, ly));
    }
    placedLabels.push({ x: lx, y: ly, w: tw, h: th });

    ctx.fillStyle = labelBg;
    ctx.fillRect(lx - tw / 2, ly - th / 2, tw, th);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, lx, ly);
    ctx.restore();
  }

  // Center Joint Pin Node
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = textPrimary;
  ctx.stroke();

  ctx.fillStyle = textPrimary;
  ctx.font = '700 10.5px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fbd.joint.label, cx, cy);
  ctx.restore();

  // Top-left title badge
  ctx.save();
  ctx.font = '700 11.5px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = textPrimary;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `Joint ${fbd.joint.label} FBD (${fmtVal(fbd.joint.x, 2)}, ${fmtVal(fbd.joint.y, 2)}) ${u.len}`,
    12,
    10
  );
  ctx.font = '500 10.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = textMuted;
  ctx.fillText(
    `∑Fx = ${fmtSigned(fbd.sumFx, 2)} · ∑Fy = ${fmtSigned(fbd.sumFy, 2)} ${u.force}`,
    12,
    26
  );
  ctx.restore();

  ctx.restore();
}
