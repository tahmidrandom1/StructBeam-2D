export type UnitSystem = 'SI' | 'US';
export type UnitSwitchMode = 'convert' | 'keep';

export type SupportType = 'pin' | 'roller_h' | 'roller_v';

export type AxialClassification = 'T' | 'C' | '0';

export interface TrussJoint {
  id: number;
  label: string;
  x: number;
  y: number;
}

export interface TrussMember {
  id: number;
  label: string;
  startId: number;
  endId: number;
  customE: number | null;
  customA: number | null;
}

export interface TrussSupport {
  id: number;
  jointId: number;
  type: SupportType;
}

export interface TrussLoad {
  id: number;
  jointId: number;
  fx: number;
  fy: number;
}

export type TrussHingeMode = 'joint' | 'split';

export interface TrussHinge {
  id: number;
  jointId: number;
  label: string;
  mode: TrussHingeMode;
  splitSourceMemberLabel?: string | null;
}

export interface TrussState {
  presetKey: string;
  presetName: string;
  defaultE: number; // GPa (SI) or ksi (US)
  defaultA: number; // mm^2 (SI) or in^2 (US)
  joints: TrussJoint[];
  members: TrussMember[];
  supports: TrussSupport[];
  loads: TrussLoad[];
  hinges?: TrussHinge[];
  nextJointId: number;
  nextMemberId: number;
  nextSupportId: number;
  nextLoadId: number;
  nextHingeId?: number;
}

export interface TrussReactionResult {
  supportId: number;
  jointId: number;
  jointLabel: string;
  type: SupportType;
  rx: number | null; // null if DOF is not restrained
  ry: number | null;
  x: number;
  y: number;
}

export interface TrussMemberResult {
  id: number;
  label: string;
  startId: number;
  endId: number;
  startLabel: string;
  endLabel: string;
  length: number; // m or ft
  angleDeg: number;
  E: number; // GPa or ksi
  A: number; // mm^2 or in^2
  axialForce: number; // kN or kip (+T, -C)
  classification: AxialClassification;
  stress: number; // MPa or ksi
  elongation: number; // mm or in
}

export interface TrussDisplacementResult {
  jointId: number;
  jointLabel: string;
  x: number;
  y: number;
  ux: number; // mm or in
  uy: number; // mm or in
  uMag: number; // mm or in
}

export interface TrussSolveResult {
  stable: boolean;
  stabilityStatus: 'determinate' | 'indeterminate' | 'unstable';
  jointCount: number;
  memberCount: number;
  reactionCount: number;
  hingeCount: number;
  degreeOfIndeterminacy: number; // m + r - 2j
  warningMessage: string;
  reactions: TrussReactionResult[];
  members: TrussMemberResult[];
  displacements: TrussDisplacementResult[];
  maxTension: TrussMemberResult | null;
  maxCompression: TrussMemberResult | null;
  maxDisplacement: TrussDisplacementResult | null;
  equilibriumCheck: {
    sumFx: number;
    sumFy: number;
    sumM: number;
  };
}

export type TrussIldTarget =
  | { kind: 'reaction'; jointId: number; component: 'rx' | 'ry' }
  | { kind: 'member'; memberId: number };

export interface TrussIldPanelPoint {
  jointId: number;
  jointLabel: string;
  x: number;
  y: number;
  ordinate: number;
}

export interface TrussIldResult {
  valid: boolean;
  message: string;
  target: TrussIldTarget;
  targetLabel: string;
  targetShortLabel: string;
  unitLabel: string;
  loadedJointIds: number[];
  points: TrussIldPanelPoint[];
  xMin: number;
  xMax: number;
  maxPos: { ordinate: number; x: number; jointLabel: string } | null;
  minNeg: { ordinate: number; x: number; jointLabel: string } | null;
  maxAbs: { ordinate: number; x: number; jointLabel: string } | null;
}

export interface TrussPdfOptions {
  schematic: boolean;
  reactions: boolean;
  members: boolean;
  displacements: boolean;
  ild: boolean;
  handCalc?: boolean;
}

export interface StructBeamBridge {
  getUnitSystem: () => UnitSystem;
  onUnitSystemChange: (cb: (u: UnitSystem, mode: UnitSwitchMode) => void) => void;
  getTheme: () => 'light' | 'dark';
  onThemeChange: (cb: (t: 'light' | 'dark') => void) => void;
  getActiveMode: () => 'beam' | 'truss';
  setActiveMode: (mode: 'beam' | 'truss') => void;
  onModeChange: (cb: (mode: 'beam' | 'truss') => void) => void;
  encodeCanvasesToPdfData: (
    canvases: HTMLCanvasElement[],
    meta: {
      fileName: string;
      filePrefix: string;
      selectedCount: number;
      modalTitle: string;
      shareText: string;
    }
  ) => unknown;
  openTrussPdfPreview: (
    builder: (opts: TrussPdfOptions) => unknown,
    options: TrussPdfOptions
  ) => void;
  showToast: (msg: string) => void;
}

declare global {
  interface Window {
    __structBeamBridge?: StructBeamBridge;
  }
}

export const TRUSS_CONV = {
  FT_TO_M: 0.3048,
  IN_TO_MM: 25.4,
  KIP_TO_KN: 4.4482216152605,
  KSI_TO_GPA: 0.006894757293168,
  KSI_TO_MPA: 6.894757293168,
  IN2_TO_MM2: 645.16,
} as const;

export const TRUSS_UNITS: Record<
  UnitSystem,
  {
    len: string;
    force: string;
    e: string;
    area: string;
    stress: string;
    disp: string;
  }
> = {
  SI: {
    len: 'm',
    force: 'kN',
    e: 'GPa',
    area: 'mm²',
    stress: 'MPa',
    disp: 'mm',
  },
  US: {
    len: 'ft',
    force: 'kip',
    e: 'ksi',
    area: 'in²',
    stress: 'ksi',
    disp: 'in',
  },
};

export function cleanNum(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, digits);
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function fmtVal(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '0.00';
  const cleaned = Math.abs(v) < Math.pow(10, -(digits + 2)) ? 0 : v;
  return cleaned.toFixed(digits);
}

export function fmtSigned(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '0.00';
  const tol = Math.pow(10, -(digits + 1));
  if (Math.abs(v) < tol) return (0).toFixed(digits);
  return (v > 0 ? '+' : '') + v.toFixed(digits);
}

export function supportTypeLabel(type: SupportType): string {
  if (type === 'pin') return 'Pin (Rx, Ry)';
  if (type === 'roller_h') return 'Horizontal Roller (Ry)';
  return 'Vertical Roller (Rx)';
}

export function supportShortLabel(type: SupportType): string {
  if (type === 'pin') return 'Pin';
  if (type === 'roller_h') return 'H-Roller';
  return 'V-Roller';
}
