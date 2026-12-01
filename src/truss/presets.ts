import {
  TRUSS_CONV,
  TrussHinge,
  TrussJoint,
  TrussLoad,
  TrussMember,
  TrussState,
  TrussSupport,
  UnitSystem,
  cleanNum,
} from './types';

export interface TrussPresetMeta {
  key: string;
  name: string;
  subtitle: string;
}

export const TRUSS_PRESET_LIST: TrussPresetMeta[] = [
  {
    key: 'custom',
    name: 'Custom Truss (Build by Coordinates)',
    subtitle: 'Add members using (x, y) coordinates, length & angle, or slope',
  },
  {
    key: 'pratt_4',
    name: 'Pratt Truss (4-Panel Simply Supported)',
    subtitle: '16 m span · 4 m height · diagonals in tension under gravity',
  },
  {
    key: 'warren_4',
    name: 'Warren Truss (4-Panel Simply Supported)',
    subtitle: '16 m span · 3.5 m height · alternating equilateral-style diagonals',
  },
  {
    key: 'howe_4',
    name: 'Howe Truss (4-Panel Simply Supported)',
    subtitle: '16 m span · 4 m height · diagonals sloping upward toward center',
  },
  {
    key: 'fink_roof',
    name: 'Fink / Triangular Roof Truss',
    subtitle: '12 m span · 4 m ridge height · gravity + lateral wind load',
  },
  {
    key: 'cantilever_3',
    name: 'Cantilever Truss',
    subtitle: '9 m overhang · 3 m depth · pin & vertical roller wall supports',
  },
  {
    key: 'three_hinged_arch',
    name: '3-Hinged Arch / Compound Truss (with Hinge)',
    subtitle: '16 m span · 4 m crown rise · two pinned wings joined by internal hinge H1',
  },
];

function buildSIState(
  presetKey: string,
  presetName: string,
  jointsSpec: Array<[number, number]>,
  membersSpec: Array<[number, number]>, // 1-based joint numbers
  supportsSpec: Array<[number, 'pin' | 'roller_h' | 'roller_v']>,
  loadsSpec: Array<[number, number, number]>, // [jointNum, fx, fy]
  defaultE = 200,
  defaultA = 2500,
  hingesSpec: Array<[number, string]> = [] // [jointNum, label]
): TrussState {
  const joints: TrussJoint[] = jointsSpec.map(([x, y], idx) => ({
    id: idx + 1,
    label: `J${idx + 1}`,
    x,
    y,
  }));

  const members: TrussMember[] = membersSpec.map(([s, e], idx) => ({
    id: idx + 1,
    label: `M${idx + 1}`,
    startId: s,
    endId: e,
    customE: null,
    customA: null,
  }));

  const supports: TrussSupport[] = supportsSpec.map(([jointId, type], idx) => ({
    id: idx + 1,
    jointId,
    type,
  }));

  const loads: TrussLoad[] = loadsSpec.map(([jointId, fx, fy], idx) => ({
    id: idx + 1,
    jointId,
    fx,
    fy,
  }));

  const hinges: TrussHinge[] = hingesSpec.map(([jointId, label], idx) => ({
    id: idx + 1,
    jointId,
    label: label || `H${idx + 1}`,
    mode: 'joint',
    splitSourceMemberLabel: null,
  }));

  return {
    presetKey,
    presetName,
    defaultE,
    defaultA,
    joints,
    members,
    supports,
    loads,
    hinges,
    nextJointId: joints.length + 1,
    nextMemberId: members.length + 1,
    nextSupportId: supports.length + 1,
    nextLoadId: loads.length + 1,
    nextHingeId: hinges.length + 1,
  };
}

export function createTrussPreset(key: string, unitSystem: UnitSystem): TrussState {
  let si: TrussState;
  switch (key) {
    case 'custom':
      si = buildSIState('custom', 'Custom Truss', [], [], [], []);
      break;

    case 'warren_4':
      si = buildSIState(
        'warren_4',
        'Warren Truss (4-Panel Simply Supported)',
        [
          [0, 0],   // J1
          [4, 0],   // J2
          [8, 0],   // J3
          [12, 0],  // J4
          [16, 0],  // J5
          [2, 3.5], // J6
          [6, 3.5], // J7
          [10, 3.5],// J8
          [14, 3.5],// J9
        ],
        [
          [1, 2], [2, 3], [3, 4], [4, 5],         // Bottom chord
          [6, 7], [7, 8], [8, 9],                 // Top chord
          [1, 6], [6, 2], [2, 7], [7, 3],         // Diagonals left
          [3, 8], [8, 4], [4, 9], [9, 5],         // Diagonals right
        ],
        [
          [1, 'pin'],
          [5, 'roller_h'],
        ],
        [
          [2, 0, -50],
          [3, 0, -60],
          [4, 0, -50],
        ]
      );
      break;

    case 'howe_4':
      si = buildSIState(
        'howe_4',
        'Howe Truss (4-Panel Simply Supported)',
        [
          [0, 0],  // J1
          [4, 0],  // J2
          [8, 0],  // J3
          [12, 0], // J4
          [16, 0], // J5
          [4, 4],  // J6
          [8, 4],  // J7
          [12, 4], // J8
        ],
        [
          [1, 2], [2, 3], [3, 4], [4, 5], // Bottom chord
          [6, 7], [7, 8],                 // Top chord
          [1, 6], [5, 8],                 // End posts
          [2, 6], [3, 7], [4, 8],         // Verticals
          [2, 7], [4, 7],                 // Howe diagonals (up toward center)
        ],
        [
          [1, 'pin'],
          [5, 'roller_h'],
        ],
        [
          [2, 0, -45],
          [3, 0, -60],
          [4, 0, -45],
        ]
      );
      break;

    case 'fink_roof':
      si = buildSIState(
        'fink_roof',
        'Fink / Triangular Roof Truss',
        [
          [0, 0],  // J1 (Left eave)
          [4, 0],  // J2 (Bottom inner left)
          [8, 0],  // J3 (Bottom inner right)
          [12, 0], // J4 (Right eave)
          [3, 2],  // J5 (Left rafter mid)
          [6, 4],  // J6 (Ridge apex)
          [9, 2],  // J7 (Right rafter mid)
        ],
        [
          [1, 2], [2, 3], [3, 4],         // Bottom tie chord
          [1, 5], [5, 6], [6, 7], [7, 4], // Top rafters
          [5, 2], [2, 6], [6, 3], [3, 7], // Internal Fink webs
        ],
        [
          [1, 'pin'],
          [4, 'roller_h'],
        ],
        [
          [5, 10, -25],
          [6, 0, -40],
          [7, 0, -25],
        ]
      );
      break;

    case 'cantilever_3':
      si = buildSIState(
        'cantilever_3',
        'Cantilever Truss',
        [
          [0, 0], // J1 (Wall bottom pin)
          [3, 0], // J2
          [6, 0], // J3
          [9, 0], // J4 (Free tip)
          [0, 3], // J5 (Wall top vertical roller)
          [3, 3], // J6
          [6, 3], // J7
        ],
        [
          [1, 2], [2, 3], [3, 4], // Bottom chord
          [5, 6], [6, 7],         // Top chord
          [1, 5], [2, 6], [3, 7], // Verticals
          [5, 2], [6, 3], [7, 4], // Diagonals
        ],
        [
          [1, 'pin'],
          [5, 'roller_v'],
        ],
        [
          [3, 0, -25],
          [4, 0, -40],
        ]
      );
      break;

    case 'three_hinged_arch':
      si = buildSIState(
        'three_hinged_arch',
        '3-Hinged Arch / Compound Truss (with Hinge)',
        [
          [0, 0],  // J1 (Left Pin Support)
          [4, 0],  // J2 (Left Lower Inner)
          [4, 3],  // J3 (Left Upper Chord)
          [8, 4],  // J4 (Crown Internal Hinge H1)
          [12, 0], // J5 (Right Lower Inner)
          [12, 3], // J6 (Right Upper Chord)
          [16, 0], // J7 (Right Pin Support)
        ],
        [
          [1, 2], [1, 3], [2, 3], [3, 4], [2, 4], // Left rigid sub-truss wing (5 bars)
          [4, 5], [4, 6], [5, 6], [5, 7], [6, 7], // Right rigid sub-truss wing (5 bars)
        ],
        [
          [1, 'pin'],
          [7, 'pin'],
        ],
        [
          [3, 0, -40],
          [4, 0, -60],
          [6, 0, -40],
        ],
        200,
        2500,
        [[4, 'H1']]
      );
      break;

    case 'pratt_4':
    default:
      si = buildSIState(
        'pratt_4',
        'Pratt Truss (4-Panel Simply Supported)',
        [
          [0, 0],  // J1
          [4, 0],  // J2
          [8, 0],  // J3
          [12, 0], // J4
          [16, 0], // J5
          [4, 4],  // J6
          [8, 4],  // J7
          [12, 4], // J8
        ],
        [
          [1, 2], [2, 3], [3, 4], [4, 5], // Bottom chord
          [6, 7], [7, 8],                 // Top chord
          [1, 6], [5, 8],                 // Inclined end posts
          [2, 6], [3, 7], [4, 8],         // Verticals
          [6, 3], [8, 3],                 // Pratt diagonals (down toward center)
        ],
        [
          [1, 'pin'],
          [5, 'roller_h'],
        ],
        [
          [2, 0, -40],
          [3, 0, -60],
          [4, 0, -40],
        ]
      );
      break;
  }

  return unitSystem === 'US' ? convertTrussStateUnits(si, 'SI', 'US') : si;
}

export function convertTrussStateUnits(
  state: TrussState,
  from: UnitSystem,
  to: UnitSystem
): TrussState {
  if (from === to) return state;
  const toSI = to === 'SI';
  const kLen = toSI ? TRUSS_CONV.FT_TO_M : 1 / TRUSS_CONV.FT_TO_M;
  const kForce = toSI ? TRUSS_CONV.KIP_TO_KN : 1 / TRUSS_CONV.KIP_TO_KN;
  const kE = toSI ? TRUSS_CONV.KSI_TO_GPA : 1 / TRUSS_CONV.KSI_TO_GPA;
  const kA = toSI ? TRUSS_CONV.IN2_TO_MM2 : 1 / TRUSS_CONV.IN2_TO_MM2;

  return {
    ...state,
    defaultE: cleanNum(state.defaultE * kE, 2),
    defaultA: cleanNum(state.defaultA * kA, 2),
    joints: state.joints.map((j) => ({
      ...j,
      x: cleanNum(j.x * kLen, 3),
      y: cleanNum(j.y * kLen, 3),
    })),
    members: state.members.map((m) => ({
      ...m,
      customE: m.customE !== null ? cleanNum(m.customE * kE, 2) : null,
      customA: m.customA !== null ? cleanNum(m.customA * kA, 2) : null,
    })),
    supports: state.supports.map((s) => ({ ...s })),
    hinges: (state.hinges || []).map((h) => ({ ...h })),
    loads: state.loads.map((l) => ({
      ...l,
      fx: cleanNum(l.fx * kForce, 2),
      fy: cleanNum(l.fy * kForce, 2),
    })),
  };
}
