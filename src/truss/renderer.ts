import { evaluateTrussIldAtX } from './ild';
import {
  TRUSS_UNITS,
  TrussIldResult,
  TrussIldTarget,
  TrussSolveResult,
  TrussState,
  UnitSystem,
  fmtSigned,
  fmtVal,
} from './types';

export interface TrussJointHitTarget {
  id: number;
  label: string;
  cx: number;
  cy: number;
  labelX?: number;
  labelY?: number;
}

export interface TrussMemberHitTarget {
  id: number;
  label: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface TrussMirrorLinePreview {
  axisType: 'vertical' | 'horizontal' | 'line';
  ax1: number;
  ay1: number;
  ax2: number;
  ay2: number;
  axisLabel: string;
  ghostSegments: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  pickPoints?: Array<{ x: number; y: number; tag: string }>;
}

export interface TrussConnectPreview {
  startJointId: number;
  hoverJointId?: number | null;
  cursorPx?: { x: number; y: number } | null;
}

export interface TrussRenderOptions {
  unitSystem: UnitSystem;
  showJointIds: boolean;
  showMemberIds: boolean;
  showForceValues: boolean;
  showReactions: boolean;
  showLoads: boolean;
  showLoadValues?: boolean;
  showGridCoords?: boolean;
  showDeformed: boolean;
  deformSlider: number; // 10..400 (100 = normalized reference)
  hoveredJointId?: number | null;
  hoveredMemberId?: number | null;
  selectedMemberIds?: Set<number>;
  mirrorPreview?: TrussMirrorLinePreview | null;
  connectPreview?: TrussConnectPreview | null;
  ildTarget?: TrussIldTarget | null;
  loadedJointIds?: number[];
  ildProbeX?: number | null;
  ildResult?: TrussIldResult | null;
  movingLoad?: TrussIldMovingLoadOverlay | null;
  forceLightTheme?: boolean;
  showLegendOnCanvas?: boolean;
}

export interface TrussIldMovingLoadOverlay {
  axles: Array<{
    x: number;
    load: number;
    ordinate: number;
    onSpan: boolean;
  }>;
  leadX: number;
  totalResponse: number;
  direction: 'ltr' | 'rtl';
  vehicleType?: string;
  traceCurve?: Array<{ x: number; response: number }>;
}

export interface TrussIldRenderOptions {
  unitSystem: UnitSystem;
  probeX: number | null;
  forceLightTheme?: boolean;
  movingLoad?: TrussIldMovingLoadOverlay | null;
}

export interface TrussIldViewportMeta {
  padL: number;
  padR: number;
  plotW: number;
  xMin: number;
  xMax: number;
}

interface Palette {
  bg: string;
  grid: string;
  axis: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  labelBg: string;
  tension: string;
  tensionFill: string;
  compression: string;
  compressionFill: string;
  zeroForce: string;
  neutralMember: string;
  deformed: string;
  jointFill: string;
  jointStroke: string;
  supportStroke: string;
  supportFill: string;
  loadColor: string;
  reactionColor: string;
  highlight: string;
  unitLoadColor: string;
}

function getPalette(forceLight = false): Palette {
  const isDark = !forceLight && document.documentElement.classList.contains('dark');
  if (isDark) {
    return {
      bg: '#0b0b0d',
      grid: 'rgba(255, 255, 255, 0.055)',
      axis: 'rgba(255, 255, 255, 0.28)',
      textPrimary: '#f5f5f7',
      textSecondary: '#cfcfd6',
      textMuted: '#8e8e98',
      labelBg: 'rgba(11, 11, 13, 0.92)',
      tension: '#38bdf8',
      tensionFill: 'rgba(56, 189, 248, 0.18)',
      compression: '#f87171',
      compressionFill: 'rgba(248, 113, 113, 0.18)',
      zeroForce: '#94a3b8',
      neutralMember: '#a1a1aa',
      deformed: '#34d399',
      jointFill: '#18181d',
      jointStroke: '#f4f4f5',
      supportStroke: '#e4e4e7',
      supportFill: '#232329',
      loadColor: '#fbbf24',
      reactionColor: '#34d399',
      highlight: '#c084fc',
      unitLoadColor: '#c084fc',
    };
  }
  return {
    bg: '#ffffff',
    grid: 'rgba(15, 23, 42, 0.065)',
    axis: 'rgba(15, 23, 42, 0.30)',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    labelBg: 'rgba(255, 255, 255, 0.93)',
    tension: '#2563eb',
    tensionFill: 'rgba(37, 99, 235, 0.16)',
    compression: '#dc2626',
    compressionFill: 'rgba(220, 38, 38, 0.15)',
    zeroForce: '#64748b',
    neutralMember: '#475569',
    deformed: '#059669',
    jointFill: '#ffffff',
    jointStroke: '#0f172a',
    supportStroke: '#0f172a',
    supportFill: '#e2e8f0',
    loadColor: '#d97706',
    reactionColor: '#059669',
    highlight: '#7c3aed',
    unitLoadColor: '#7c3aed',
  };
}

function niceStep(range: number, targetTicks: number): number {
  if (!(range > 0) || !Number.isFinite(range)) return 1;
  const rough = range / Math.max(1, targetTicks);
  const exp = Math.floor(Math.log10(rough));
  const base = Math.pow(10, exp);
  const frac = rough / base;
  if (frac <= 1.2) return base;
  if (frac <= 2.5) return 2 * base;
  if (frac <= 5.5) return 5 * base;
  return 10 * base;
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth = 2.2,
  headLen = 8
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;
  const ux = dx / len;
  const uy = dy / len;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - ux * (headLen * 0.65), y2 - uy * (headLen * 0.65));
  ctx.stroke();

  const px = -uy;
  const py = ux;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - ux * headLen + px * (headLen * 0.45), y2 - uy * headLen + py * (headLen * 0.45));
  ctx.lineTo(x2 - ux * headLen - px * (headLen * 0.45), y2 - uy * headLen - py * (headLen * 0.45));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPillFreeLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  bg: string,
  font = '600 11.5px "IBM Plex Mono", monospace',
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle'
): void {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  const w = ctx.measureText(text).width;
  const padX = 5;
  const padY = 3;
  const h = 14;
  let rx = x - w / 2 - padX;
  if (align === 'left') rx = x - padX;
  else if (align === 'right') rx = x - w - padX;
  let ry = y - h / 2 - padY;
  if (baseline === 'top') ry = y - padY;
  else if (baseline === 'bottom') ry = y - h - padY;

  ctx.fillStyle = bg;
  ctx.fillRect(rx, ry, w + padX * 2, h + padY * 2);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * Computes a spacious, legible canvas width & height for interactive display so multi-panel trusses
 * are big and easy to read on phones and desktops alike (users can smoothly scroll left/right).
 */
export function computeTrussCanvasSize(
  state: TrussState,
  containerWidth: number,
  opts: {
    labelsActive: boolean;
    zoomScale?: number;
    fitToScreen?: boolean;
  }
): { width: number; height: number; scrollable: boolean; fitZoom: number } {
  const safeContainer = Math.max(280, Math.floor(containerWidth || 720));
  const zoom = Math.max(0.2, Math.min(2.2, opts.zoomScale ?? 1));
  const joints = state.joints;

  if (joints.length < 2) {
    const w = opts.fitToScreen ? safeContainer : Math.max(safeContainer, Math.round(safeContainer * zoom));
    return {
      width: w,
      height: 360,
      scrollable: w > safeContainer + 6,
      fitZoom: 1,
    };
  }

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const j of joints) {
    if (j.x < xMin) xMin = j.x;
    if (j.x > xMax) xMax = j.x;
    if (j.y < yMin) yMin = j.y;
    if (j.y > yMax) yMax = j.y;
  }
  const spanX = Math.max(1e-3, xMax - xMin);
  const spanY = Math.max(1e-3, yMax - yMin);

  // Count distinct X columns (bays)
  const sortedX = [...joints].map((j) => j.x).sort((a, b) => a - b);
  const xTol = Math.max(0.05, spanX * 0.025);
  let uniqueCols = 1;
  let prevX = sortedX[0];
  for (let i = 1; i < sortedX.length; i++) {
    if (sortedX[i] - prevX > xTol) {
      uniqueCols += 1;
      prevX = sortedX[i];
    }
  }
  const bays = Math.max(1, uniqueCols - 1);

  // Generous per-bay spacing at 100% zoom so joint IDs and member IDs never crowd each other
  const pxPerBay = opts.labelsActive ? 205 : 165;
  const aspectHeight = safeContainer < 640 ? 370 : 410;
  const aspectWidth = Math.round((spanX / Math.max(spanY, spanX * 0.16)) * (aspectHeight - 130) + 160);
  const idealBaseW = Math.max(safeContainer, bays * pxPerBay + 150, Math.min(2200, aspectWidth));
  const fitZoom = Math.min(1, safeContainer / Math.max(1, idealBaseW));

  if (opts.fitToScreen) {
    return {
      width: safeContainer,
      height: safeContainer < 640 ? 330 : 380,
      scrollable: false,
      fitZoom,
    };
  }

  const clampedW = Math.min(3200, Math.max(safeContainer, Math.round(idealBaseW * zoom)));
  const clampedH = Math.min(
    620,
    Math.max(310, Math.round(aspectHeight * Math.min(1.4, Math.max(0.82, 0.8 + zoom * 0.2))))
  );

  return {
    width: clampedW,
    height: clampedH,
    scrollable: clampedW > safeContainer + 6,
    fitZoom,
  };
}

function drawSupportSymbol(
  ctx: CanvasRenderingContext2D,
  type: 'pin' | 'roller_h' | 'roller_v',
  cx: number,
  cy: number,
  wallSide: 'left' | 'right',
  pal: Palette
): void {
  ctx.save();
  ctx.strokeStyle = pal.supportStroke;
  ctx.fillStyle = pal.supportFill;
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';

  if (type === 'pin') {
    const h = 14;
    const hw = 11;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 5);
    ctx.lineTo(cx - hw, cy + 5 + h);
    ctx.lineTo(cx + hw, cy + 5 + h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const gy = cy + 5 + h;
    ctx.beginPath();
    ctx.moveTo(cx - hw - 5, gy);
    ctx.lineTo(cx + hw + 5, gy);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    for (let hx = cx - hw - 2; hx <= cx + hw + 4; hx += 6) {
      ctx.beginPath();
      ctx.moveTo(hx, gy);
      ctx.lineTo(hx - 4, gy + 5);
      ctx.stroke();
    }
  } else if (type === 'roller_h') {
    const h = 12;
    const hw = 10;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 5);
    ctx.lineTo(cx - hw, cy + 5 + h);
    ctx.lineTo(cx + hw, cy + 5 + h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const ry = cy + 5 + h + 3.5;
    for (const dx of [-5.5, 5.5]) {
      ctx.beginPath();
      ctx.arc(cx + dx, ry, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    const gy = ry + 3.5;
    ctx.beginPath();
    ctx.moveTo(cx - hw - 5, gy);
    ctx.lineTo(cx + hw + 5, gy);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    for (let hx = cx - hw - 2; hx <= cx + hw + 4; hx += 6) {
      ctx.beginPath();
      ctx.moveTo(hx, gy);
      ctx.lineTo(hx - 4, gy + 5);
      ctx.stroke();
    }
  } else {
    // Vertical roller (horizontal constraint against vertical wall)
    const dir = wallSide === 'left' ? -1 : 1;
    const h = 12;
    const hw = 10;
    const apexX = cx + dir * 5;
    const baseX = apexX + dir * h;
    ctx.beginPath();
    ctx.moveTo(apexX, cy);
    ctx.lineTo(baseX, cy - hw);
    ctx.lineTo(baseX, cy + hw);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const rx = baseX + dir * 3.5;
    for (const dy of [-5.5, 5.5]) {
      ctx.beginPath();
      ctx.arc(rx, cy + dy, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    const wx = rx + dir * 3.5;
    ctx.beginPath();
    ctx.moveTo(wx, cy - hw - 5);
    ctx.lineTo(wx, cy + hw + 5);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    for (let hy = cy - hw - 2; hy <= cy + hw + 4; hy += 6) {
      ctx.beginPath();
      ctx.moveTo(wx, hy);
      ctx.lineTo(wx + dir * 5, hy + 4);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderTrussSchematic(
  canvas: HTMLCanvasElement,
  state: TrussState,
  result: TrussSolveResult,
  opts: TrussRenderOptions,
  explicitSize?: { width: number; height: number }
): { deformMultiplier: number; jointHits: TrussJointHitTarget[]; memberHits: TrussMemberHitTarget[] } {
  const pal = getPalette(opts.forceLightTheme);
  const dpr = explicitSize ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  const cssW = explicitSize ? explicitSize.width : Math.max(300, canvas.clientWidth || 720);
  const cssH = explicitSize ? explicitSize.height : Math.max(260, canvas.clientHeight || 380);

  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { deformMultiplier: 0, jointHits: [], memberHits: [] };

  ctx.save();
  ctx.scale(dpr, dpr);

  // Clean background
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  const u = TRUSS_UNITS[opts.unitSystem];
  const joints = state.joints;

  if (joints.length === 0) {
    // Draw a subtle technical coordinate grid so a fresh Custom Truss looks crisp and ready
    const step = 36;
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    for (let x = step; x < cssW; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x, cssH - 12);
      ctx.stroke();
    }
    for (let y = step; y < cssH; y += step) {
      ctx.beginPath();
      ctx.moveTo(12, y);
      ctx.lineTo(cssW - 12, y);
      ctx.stroke();
    }
    ctx.fillStyle = pal.textMuted;
    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Custom Truss Canvas', cssW / 2, cssH / 2 - 11);
    ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      'Add members below using (x, y) coordinates, angle, or slope — or pick a preset above.',
      cssW / 2,
      cssH / 2 + 11
    );
    ctx.restore();
    return { deformMultiplier: 0, jointHits: [], memberHits: [] };
  }

  // World bounding box
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const j of joints) {
    if (j.x < xMin) xMin = j.x;
    if (j.x > xMax) xMax = j.x;
    if (j.y < yMin) yMin = j.y;
    if (j.y > yMax) yMax = j.y;
  }
  const rawW = Math.max(1e-3, xMax - xMin);
  const rawH = Math.max(1e-3, yMax - yMin);
  const midX = (xMin + xMax) / 2;
  const midY = (yMin + yMax) / 2;

  const showGridNums = Boolean(opts.showGridCoords);
  const padL = showGridNums ? 74 : 58;
  const padR = showGridNums ? 68 : 58;
  const padT = showGridNums ? 68 : 56;
  const padB = showGridNums ? 78 : 66;
  const plotW = Math.max(120, cssW - padL - padR);
  const plotH = Math.max(100, cssH - padT - padB);

  const worldW = rawW < 1e-2 ? 4 : rawW;
  const worldH = rawH < 1e-2 ? Math.max(2, worldW * 0.35) : rawH;
  const scale = Math.min(plotW / worldW, plotH / worldH);

  const toCanvasX = (wx: number) => padL + plotW / 2 + (wx - midX) * scale;
  const toCanvasY = (wy: number) => padT + plotH / 2 - (wy - midY) * scale;

  // Subtle background grid (with axis numbers only when showGridCoords is enabled)
  const xStep = niceStep(worldW, Math.min(8, Math.floor(plotW / 75)));
  const yStep = niceStep(worldH, Math.min(5, Math.floor(plotH / 55)));
  const gxStart = Math.floor((midX - plotW / (2 * scale)) / xStep) * xStep;
  const gxEnd = Math.ceil((midX + plotW / (2 * scale)) / xStep) * xStep;
  const gyStart = Math.floor((midY - plotH / (2 * scale)) / yStep) * yStep;
  const gyEnd = Math.ceil((midY + plotH / (2 * scale)) / yStep) * yStep;

  ctx.save();
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.font = '500 10.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = pal.textMuted;

  for (let gx = gxStart; gx <= gxEnd + 1e-6; gx += xStep) {
    const px = toCanvasX(gx);
    if (px < padL - 10 || px > cssW - padR + 10) continue;
    ctx.beginPath();
    ctx.moveTo(px, padT - 12);
    ctx.lineTo(px, cssH - padB + 14);
    ctx.stroke();
    if (showGridNums) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(fmtVal(gx, xStep < 1 ? 1 : 0), px, cssH - 22);
    }
  }
  for (let gy = gyStart; gy <= gyEnd + 1e-6; gy += yStep) {
    const py = toCanvasY(gy);
    if (py < padT - 10 || py > cssH - padB + 10) continue;
    ctx.beginPath();
    ctx.moveTo(padL - 10, py);
    ctx.lineTo(cssW - padR + 10, py);
    ctx.stroke();
    if (showGridNums) {
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmtVal(gy, yStep < 1 ? 1 : 0), padL - 14, py);
    }
  }

  if (showGridNums) {
    ctx.fillStyle = pal.textMuted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(`x (${u.len})`, cssW - 10, cssH - 22);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`y (${u.len})`, 10, 10);
  }
  ctx.restore();

  const jointMap = new Map(joints.map((j) => [j.id, j]));
  const memberResMap = new Map(result.members.map((m) => [m.id, m]));
  const dispMap = new Map(result.displacements.map((d) => [d.jointId, d]));

  // Optional subtle highlight of loaded ILD chord path
  if (opts.loadedJointIds && opts.loadedJointIds.length >= 2) {
    const pathJoints = opts.loadedJointIds
      .map((id) => jointMap.get(id))
      .filter((j): j is NonNullable<typeof j> => Boolean(j))
      .sort((a, b) => a.x - b.x);
    if (pathJoints.length >= 2) {
      ctx.save();
      ctx.strokeStyle = pal.highlight;
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pathJoints.forEach((j, idx) => {
        const px = toCanvasX(j.x);
        const py = toCanvasY(j.y);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }
  }

  // Compute deformed displacement multiplier (auto-scaled to ~9% of truss span at slider=100)
  let deformMultiplier = 0;
  let dispWorldFactor = 0; // converts display disp (mm or in) to world coords (m or ft) * multiplier
  if (opts.showDeformed && result.stable && result.maxDisplacement && result.maxDisplacement.uMag > 1e-12) {
    const dispToWorld = opts.unitSystem === 'US' ? 1 / 12 : 1 / 1000;
    const maxDispWorld = result.maxDisplacement.uMag * dispToWorld;
    const baseRefWorld = Math.max(worldW, worldH) * 0.085;
    const autoMult = baseRefWorld / maxDispWorld;
    const sliderFactor = Math.max(0.05, opts.deformSlider / 100);
    deformMultiplier = autoMult * sliderFactor;
    dispWorldFactor = dispToWorld * deformMultiplier;
  }

  // Draw members & collect hit targets for interactive Geometry Helper selection
  const memberHits: TrussMemberHitTarget[] = [];
  for (const m of state.members) {
    const js = jointMap.get(m.startId);
    const je = jointMap.get(m.endId);
    if (!js || !je) continue;
    const x1 = toCanvasX(js.x);
    const y1 = toCanvasY(js.y);
    const x2 = toCanvasX(je.x);
    const y2 = toCanvasY(je.y);
    memberHits.push({ id: m.id, label: m.label, x1, y1, x2, y2 });

    const mr = memberResMap.get(m.id);
    const isIldTarget =
      opts.ildTarget && opts.ildTarget.kind === 'member' && opts.ildTarget.memberId === m.id;
    const isSelectedMember = Boolean(opts.selectedMemberIds && opts.selectedMemberIds.has(m.id));
    const isHoveredMember = opts.hoveredMemberId === m.id;

    // Highlight halo if selected as ILD target
    if (isIldTarget) {
      ctx.save();
      ctx.strokeStyle = pal.highlight;
      ctx.globalAlpha = 0.32;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    // Highlight halo if selected or hovered for Geometry Helpers (Repeat / Mirror)
    if (isSelectedMember || isHoveredMember) {
      ctx.save();
      ctx.strokeStyle = isSelectedMember ? '#14b8a6' : '#38bdf8';
      ctx.globalAlpha = isSelectedMember ? 0.38 : 0.22;
      ctx.lineWidth = isSelectedMember ? 12 : 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    let stroke = pal.neutralMember;
    let dashed = false;
    let lw = 3.2;

    if (result.stable && mr) {
      if (mr.classification === 'T') {
        stroke = pal.tension;
        lw = 3.6;
      } else if (mr.classification === 'C') {
        stroke = pal.compression;
        lw = 3.6;
      } else {
        stroke = pal.zeroForce;
        dashed = true;
        lw = 2.4;
      }
    }

    if (isSelectedMember) {
      stroke = '#2dd4bf';
      dashed = false;
      lw = 4.4;
    }

    if (opts.showDeformed && deformMultiplier > 0) {
      // Fade undeformed truss slightly when deformed overlay is active
      ctx.globalAlpha = 0.35;
      dashed = true;
      lw = 2.0;
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  // Live Mirror Axis & Ghost Preview Overlay (when choosing Mirror Symmetry plane)
  if (opts.mirrorPreview) {
    const mp = opts.mirrorPreview;
    ctx.save();

    // 1. Ghost mirrored bars
    for (const seg of mp.ghostSegments) {
      const gx1 = toCanvasX(seg.x1);
      const gy1 = toCanvasY(seg.y1);
      const gx2 = toCanvasX(seg.x2);
      const gy2 = toCanvasY(seg.y2);

      ctx.save();
      ctx.strokeStyle = '#e879f9';
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gx1, gy1);
      ctx.lineTo(gx2, gy2);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#e879f9';
      ctx.globalAlpha = 0.88;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(gx1, gy1);
      ctx.lineTo(gx2, gy2);
      ctx.stroke();

      // Ghost endpoint nodes
      ctx.setLineDash([]);
      ctx.fillStyle = pal.bg;
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 1.8;
      for (const [nx, ny] of [
        [gx1, gy1],
        [gx2, gy2],
      ]) {
        ctx.beginPath();
        ctx.arc(nx, ny, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Infinite Mirror Axis line across canvas
    const px1 = toCanvasX(mp.ax1);
    const py1 = toCanvasY(mp.ay1);
    const px2 = toCanvasX(mp.ax2);
    const py2 = toCanvasY(mp.ay2);
    const vx = px2 - px1;
    const vy = py2 - py1;
    const vLen = Math.hypot(vx, vy);
    if (vLen > 1e-4) {
      const ux = vx / vLen;
      const uy = vy / vLen;
      const ext = Math.max(cssW, cssH) * 1.6;
      const lx1 = px1 - ux * ext;
      const ly1 = py1 - uy * ext;
      const lx2 = px1 + ux * ext;
      const ly2 = py1 + uy * ext;

      ctx.save();
      ctx.beginPath();
      ctx.rect(8, 8, cssW - 16, cssH - 16);
      ctx.clip();

      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.1;
      ctx.setLineDash([9, 5]);
      ctx.beginPath();
      ctx.moveTo(lx1, ly1);
      ctx.lineTo(lx2, ly2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Place Mirror label cleanly inside viewport near axis midpoint
      const midPx = Math.max(66, Math.min(cssW - 66, (px1 + px2) / 2));
      const midPy = Math.max(24, Math.min(cssH - 24, mp.axisType === 'vertical' ? 24 : (py1 + py2) / 2 - 14));
      drawPillFreeLabel(
        ctx,
        mp.axisLabel,
        midPx,
        midPy,
        '#f59e0b',
        pal.labelBg,
        '700 11px "IBM Plex Mono", monospace'
      );
      ctx.restore();
    }

    // 3. Highlighted mirror pick points (P1 / P2)
    if (mp.pickPoints && mp.pickPoints.length > 0) {
      for (const pt of mp.pickPoints) {
        const cx = toCanvasX(pt.x);
        const cy = toCanvasY(pt.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, 10, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.stroke();
        drawPillFreeLabel(
          ctx,
          pt.tag,
          cx,
          cy - 18,
          '#f59e0b',
          pal.labelBg,
          '700 10.5px "IBM Plex Mono", monospace'
        );
        ctx.restore();
      }
    }

    ctx.restore();
  }

  // Live Interactive Joint-to-Joint Connect Rubber-Band Preview
  if (opts.connectPreview) {
    const cp = opts.connectPreview;
    const js = jointMap.get(cp.startJointId);
    if (js) {
      const sx = toCanvasX(js.x);
      const sy = toCanvasY(js.y);
      const je =
        cp.hoverJointId !== null && cp.hoverJointId !== undefined && cp.hoverJointId !== cp.startJointId
          ? jointMap.get(cp.hoverJointId)
          : undefined;

      ctx.save();

      if (je) {
        const ex = toCanvasX(je.x);
        const ey = toCanvasY(je.y);

        // Soft glowing preview halo
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 10;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.restore();

        // Crisp dashed snapped member line
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.setLineDash([8, 5]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.setLineDash([]);

        // Live length badge at midpoint
        const lenWorld = Math.hypot(je.x - js.x, je.y - js.y);
        drawPillFreeLabel(
          ctx,
          `${js.label} → ${je.label} · L = ${fmtVal(lenWorld, 2)} ${u.len}`,
          (sx + ex) / 2,
          (sy + ey) / 2 - 14,
          '#38bdf8',
          pal.labelBg,
          '700 11px "IBM Plex Mono", monospace'
        );

        // Target joint snap ring
        ctx.beginPath();
        ctx.arc(ex, ey, 11, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else if (cp.cursorPx) {
        ctx.strokeStyle = '#38bdf8';
        ctx.globalAlpha = 0.8;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(cp.cursorPx.x, cp.cursorPx.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Start joint glowing anchor ring
      ctx.beginPath();
      ctx.arc(sx, sy, 11.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(14, 165, 233, 0.25)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.restore();
    }
  }

  // Dedicated pass for Member Labels / Axial Forces (drawn cleanly ABOVE all bars)
  if ((opts.showMemberIds || opts.showForceValues) && !(opts.showDeformed && deformMultiplier > 0 && !opts.showForceValues)) {
    for (const m of state.members) {
      const js = jointMap.get(m.startId);
      const je = jointMap.get(m.endId);
      if (!js || !je) continue;
      const x1 = toCanvasX(js.x);
      const y1 = toCanvasY(js.y);
      const x2 = toCanvasX(je.x);
      const y2 = toCanvasY(je.y);
      const segLenPx = Math.hypot(x2 - x1, y2 - y1);
      if (segLenPx < 32) continue;

      const mr = memberResMap.get(m.id);
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      let angle = Math.atan2(y2 - y1, x2 - x1);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;

      let text = '';
      let txtColor = pal.textSecondary;
      if (result.stable && mr) {
        if (mr.classification === 'T') txtColor = pal.tension;
        else if (mr.classification === 'C') txtColor = pal.compression;
        else txtColor = pal.zeroForce;

        const forceStr =
          mr.classification === '0'
            ? '0'
            : `${fmtVal(Math.abs(mr.axialForce), 1)} ${mr.classification}`;
        if (opts.showMemberIds && opts.showForceValues) {
          text = `${m.label}: ${forceStr}`;
        } else if (opts.showForceValues) {
          text = forceStr;
        } else {
          text = m.label;
        }
      } else if (opts.showMemberIds) {
        text = m.label;
      }

      if (text) {
        // Place top-chord labels slightly above, bottom-chord labels slightly above inside bay,
        // and verticals/diagonals centered neatly on top of a crisp opaque backdrop
        const isNearlyHorizontal = Math.abs(y2 - y1) < 6;
        const isTopChord = isNearlyHorizontal && (js.y + je.y) / 2 > midY;
        const perpOffset = isNearlyHorizontal ? (isTopChord ? -13 : -13) : -12;

        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(angle);
        drawPillFreeLabel(
          ctx,
          text,
          0,
          perpOffset,
          txtColor,
          pal.labelBg,
          '600 11.5px "IBM Plex Mono", monospace'
        );
        ctx.restore();
      }
    }
  }

  // Draw Deformed Shape Overlay
  if (opts.showDeformed && deformMultiplier > 0) {
    ctx.save();
    ctx.strokeStyle = pal.deformed;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    for (const m of state.members) {
      const js = jointMap.get(m.startId);
      const je = jointMap.get(m.endId);
      if (!js || !je) continue;
      const ds = dispMap.get(js.id);
      const de = dispMap.get(je.id);
      const x1 = toCanvasX(js.x + (ds ? ds.ux * dispWorldFactor : 0));
      const y1 = toCanvasY(js.y + (ds ? ds.uy * dispWorldFactor : 0));
      const x2 = toCanvasX(je.x + (de ? de.ux * dispWorldFactor : 0));
      const y2 = toCanvasY(je.y + (de ? de.uy * dispWorldFactor : 0));
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.fillStyle = pal.deformed;
    for (const j of joints) {
      const d = dispMap.get(j.id);
      const px = toCanvasX(j.x + (d ? d.ux * dispWorldFactor : 0));
      const py = toCanvasY(j.y + (d ? d.uy * dispWorldFactor : 0));
      ctx.beginPath();
      ctx.arc(px, py, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Draw Supports
  for (const sup of state.supports) {
    const j = jointMap.get(sup.jointId);
    if (!j) continue;
    const cx = toCanvasX(j.x);
    const cy = toCanvasY(j.y);
    const wallSide = j.x <= midX ? 'left' : 'right';

    // Highlight halo if selected as ILD target reaction
    if (opts.ildTarget && opts.ildTarget.kind === 'reaction' && opts.ildTarget.jointId === j.id) {
      ctx.save();
      ctx.strokeStyle = pal.highlight;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    drawSupportSymbol(ctx, sup.type, cx, cy, wallSide, pal);
  }

  // Draw External Nodal Load Arrows (values shown only if showLoadValues is enabled)
  if (opts.showLoads) {
    const showLoadNums = Boolean(opts.showLoadValues);
    for (const ld of state.loads) {
      const j = jointMap.get(ld.jointId);
      if (!j) continue;
      const cx = toCanvasX(j.x);
      const cy = toCanvasY(j.y);
      const arrowLen = 32;

      if (Math.abs(ld.fy) > 1e-6) {
        const down = ld.fy < 0;
        const startY = down ? cy - arrowLen - 7 : cy + arrowLen + 7;
        const endY = down ? cy - 7 : cy + 7;
        drawArrow(ctx, cx, startY, cx, endY, pal.loadColor, 2.3, 8);
        if (showLoadNums) {
          drawPillFreeLabel(
            ctx,
            `${fmtVal(Math.abs(ld.fy), 1)} ${u.force}`,
            cx,
            down ? startY - 10 : startY + 10,
            pal.loadColor,
            pal.labelBg,
            '700 10.5px "IBM Plex Mono", monospace'
          );
        }
      }
      if (Math.abs(ld.fx) > 1e-6) {
        const right = ld.fx > 0;
        const startX = right ? cx - arrowLen - 7 : cx + arrowLen + 7;
        const endX = right ? cx - 7 : cx + 7;
        drawArrow(ctx, startX, cy, endX, cy, pal.loadColor, 2.3, 8);
        if (showLoadNums) {
          drawPillFreeLabel(
            ctx,
            `${fmtVal(Math.abs(ld.fx), 1)} ${u.force}`,
            right ? startX - 4 : startX + 4,
            cy - 12,
            pal.loadColor,
            pal.labelBg,
            '700 10.5px "IBM Plex Mono", monospace',
            right ? 'right' : 'left'
          );
        }
      }
    }
  }

  // Draw Support Reaction Arrows
  if (opts.showReactions && result.stable) {
    for (const rxn of result.reactions) {
      const cx = toCanvasX(rxn.x);
      const cy = toCanvasY(rxn.y);
      if (rxn.ry !== null && Math.abs(rxn.ry) > 1e-4) {
        const up = rxn.ry > 0;
        const baseOffset = 26;
        const sy = up ? cy + baseOffset + 24 : cy + baseOffset;
        const ey = up ? cy + baseOffset : cy + baseOffset + 24;
        drawArrow(ctx, cx, sy, cx, ey, pal.reactionColor, 2.1, 7);
        drawPillFreeLabel(
          ctx,
          `Ry=${fmtSigned(rxn.ry, 1)}`,
          cx,
          cy + baseOffset + 32,
          pal.reactionColor,
          pal.labelBg,
          '600 10px "IBM Plex Mono", monospace'
        );
      }
      if (rxn.rx !== null && Math.abs(rxn.rx) > 1e-4) {
        const right = rxn.rx > 0;
        const side = rxn.x <= midX ? -1 : 1;
        const offsetX = side * 28;
        const sx = right ? cx + offsetX - 18 : cx + offsetX + 18;
        const ex = right ? cx + offsetX + 6 : cx + offsetX - 6;
        drawArrow(ctx, sx, cy, ex, cy, pal.reactionColor, 2.1, 7);
        drawPillFreeLabel(
          ctx,
          `Rx=${fmtSigned(rxn.rx, 1)}`,
          cx + offsetX,
          cy + 14,
          pal.reactionColor,
          pal.labelBg,
          '600 10px "IBM Plex Mono", monospace'
        );
      }
    }
  }

  // Draw 2D Moving Vehicle driving directly along the Truss loaded chord OR unit load arrow when probing ILD
  if (opts.movingLoad && opts.movingLoad.axles.length > 0 && opts.ildResult && opts.ildResult.valid) {
    const ml = opts.movingLoad;
    const pts = opts.ildResult.points;
    if (pts.length >= 2) {
      const avgChordY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const deckY = toCanvasY(avgChordY) - 4;
      const clipL = Math.min(toCanvasX(opts.ildResult.xMin), toCanvasX(opts.ildResult.xMax)) - 14;
      const clipR = Math.max(toCanvasX(opts.ildResult.xMin), toCanvasX(opts.ildResult.xMax)) + 14;
      draw2DVehicle(ctx, {
        axlesPx: ml.axles.map((a) => ({
          px: toCanvasX(a.x),
          load: a.load,
          onSpan: a.onSpan,
        })),
        deckY,
        direction: ml.direction,
        vehicleType: ml.vehicleType || 'hl93',
        wheelAngle: ml.leadX * 1.45,
        unitForce: u.force,
        clipLeft: clipL,
        clipRight: clipR,
        pal,
        scale: 1,
        showAxleLabels: true,
      });
    }
  } else if (opts.ildProbeX !== null && opts.ildProbeX !== undefined && opts.ildResult && opts.ildResult.valid) {
    const probe = evaluateTrussIldAtX(opts.ildResult, opts.ildProbeX);
    if (probe) {
      const px = toCanvasX(probe.x);
      const py = toCanvasY(probe.yChord);
      drawArrow(ctx, px, py - 44, px, py - 7, pal.unitLoadColor, 2.6, 8);
      drawPillFreeLabel(
        ctx,
        `1 ${u.force} ↓`,
        px,
        py - 52,
        pal.unitLoadColor,
        pal.labelBg,
        '700 10.5px "IBM Plex Mono", monospace'
      );
    }
  }

  // Draw Joints & Optional Joint Labels (with clear non-overlapping support offsets + Internal Hinge symbol + hit targets for click-to-rename)
  const supportJointIds = new Set(state.supports.map((s) => s.jointId));
  const hingeMap = new Map((state.hinges || []).map((h) => [h.jointId, h]));
  const isDarkCanvas = !opts.forceLightTheme && document.documentElement.classList.contains('dark');
  const hingeRingColor = isDarkCanvas ? '#fbbf24' : '#d97706';
  const jointHits: TrussJointHitTarget[] = [];
  for (const j of joints) {
    const cx = toCanvasX(j.x);
    const cy = toCanvasY(j.y);
    const isLoadedPath = opts.loadedJointIds ? opts.loadedJointIds.includes(j.id) : false;
    const isHovered = opts.hoveredJointId === j.id;
    const hinge = hingeMap.get(j.id);

    ctx.save();
    if (isHovered) {
      ctx.beginPath();
      ctx.arc(cx, cy, hinge ? 13 : 11, 0, Math.PI * 2);
      ctx.fillStyle = pal.highlight;
      ctx.globalAlpha = 0.2;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = pal.highlight;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    if (hinge) {
      // Distinct Internal Hinge symbol: subtle halo + crisp open white circle with high-contrast amber ring
      ctx.beginPath();
      ctx.arc(cx, cy, 10.5, 0, Math.PI * 2);
      ctx.fillStyle = isDarkCanvas ? 'rgba(251, 191, 36, 0.18)' : 'rgba(217, 119, 6, 0.14)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, isHovered ? 7.8 : 7.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = isHovered ? pal.highlight : hingeRingColor;
      ctx.stroke();

      // Thin dark inner contrast ring so white core pops crisply even on white PDF backgrounds
      ctx.beginPath();
      ctx.arc(cx, cy, isHovered ? 5.2 : 4.7, 0, Math.PI * 2);
      ctx.lineWidth = 1.0;
      ctx.strokeStyle = isDarkCanvas ? 'rgba(15, 23, 42, 0.45)' : 'rgba(15, 23, 42, 0.35)';
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, isHovered ? 6.4 : 5.6, 0, Math.PI * 2);
      ctx.fillStyle = pal.jointFill;
      ctx.fill();
      ctx.lineWidth = isLoadedPath || isHovered ? 2.6 : 2.1;
      ctx.strokeStyle = isHovered || isLoadedPath ? pal.highlight : pal.jointStroke;
      ctx.stroke();
    }

    const hit: TrussJointHitTarget = { id: j.id, label: j.label, cx, cy };
    const hasSup = supportJointIds.has(j.id);
    const isUpper = j.y > midY + 1e-4;
    let labelDx = 0;
    let labelDy = isUpper ? -22 : 22;
    if (hasSup && !isUpper) {
      // Offset cleanly beside support triangle so joint ID never collides with support hatch
      labelDx = j.x <= midX ? -24 : 24;
      labelDy = 10;
    }

    if (opts.showJointIds || hinge) {
      hit.labelX = cx + labelDx;
      hit.labelY = cy + labelDy;
      const text = opts.showJointIds
        ? hinge
          ? `${j.label} (${hinge.label})`
          : j.label
        : hinge
          ? hinge.label
          : '';
      if (text) {
        drawPillFreeLabel(
          ctx,
          text,
          hit.labelX,
          hit.labelY,
          isHovered ? pal.highlight : hinge ? hingeRingColor : pal.textPrimary,
          pal.labelBg,
          '700 11.5px "IBM Plex Mono", monospace'
        );
      }
    }
    jointHits.push(hit);
    ctx.restore();
  }

  // On-canvas legend (shown in PDF exports or when requested; in interactive scrollable view the legend lives in the pinned header)
  const showLegend = opts.showLegendOnCanvas !== undefined ? opts.showLegendOnCanvas : Boolean(explicitSize);
  if (showLegend) {
    const legendItems: Array<{ color: string; label: string; dashed: boolean; isHinge?: boolean }> = [
      { color: pal.tension, label: 'Tension', dashed: false },
      { color: pal.compression, label: 'Compression', dashed: false },
      { color: pal.zeroForce, label: 'Zero', dashed: true },
    ];
    if (hingeMap.size > 0) {
      legendItems.push({ color: hingeRingColor, label: 'Internal Hinge', dashed: false, isHinge: true });
    }
    if (opts.showDeformed && deformMultiplier > 0) {
      legendItems.push({ color: pal.deformed, label: `Deformed (${Math.round(deformMultiplier)}×)`, dashed: false });
    }
    ctx.save();
    ctx.font = '600 10.5px "Plus Jakarta Sans", sans-serif';
    ctx.textBaseline = 'middle';
    let lx = cssW - 14;
    const ly = 16;
    for (let i = legendItems.length - 1; i >= 0; i--) {
      const item = legendItems[i];
      const tw = ctx.measureText(item.label).width;
      lx -= tw;
      ctx.fillStyle = pal.textSecondary;
      ctx.textAlign = 'left';
      ctx.fillText(item.label, lx, ly);
      lx -= 20;
      if (item.isHinge) {
        ctx.beginPath();
        ctx.arc(lx + 7, ly, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else {
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2.6;
        ctx.setLineDash(item.dashed ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + 14, ly);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      lx -= 14;
    }
    ctx.restore();
  }

  ctx.restore();
  return { deformMultiplier, jointHits, memberHits };
}

interface Draw2DVehicleOptions {
  axlesPx: Array<{ px: number; load: number; onSpan: boolean }>;
  deckY: number;
  direction: 'ltr' | 'rtl';
  vehicleType: string;
  wheelAngle: number;
  unitForce: string;
  clipLeft: number;
  clipRight: number;
  pal: Palette;
  scale?: number;
  showAxleLabels?: boolean;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function draw2DVehicle(ctx: CanvasRenderingContext2D, opts: Draw2DVehicleOptions): void {
  if (opts.axlesPx.length === 0) return;
  const s = opts.scale ?? 1;
  const isDark = document.documentElement.classList.contains('dark');
  const xs = opts.axlesPx.map((a) => a.px);
  const minAx = Math.min(...xs);
  const maxAx = Math.max(...xs);
  const dirSign = opts.direction === 'ltr' ? 1 : -1;
  const leadPx = opts.direction === 'ltr' ? maxAx : minAx;
  const tailPx = opts.direction === 'ltr' ? minAx : maxAx;
  const spanPx = Math.abs(maxAx - minAx);

  const wheelR = 6.2 * s;
  const wheelCy = opts.deckY - wheelR;
  const chassisY = wheelCy - 4.5 * s;

  ctx.save();
  // Softly clip horizontally to bridge viewport so vehicle smoothly enters & exits span
  ctx.beginPath();
  ctx.rect(opts.clipLeft, opts.deckY - 110 * s, Math.max(10, opts.clipRight - opts.clipLeft), 130 * s);
  ctx.clip();

  // Subtle shadow directly on deck
  ctx.fillStyle = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.16)';
  ctx.beginPath();
  ctx.ellipse((minAx + maxAx) / 2, opts.deckY - 0.5, Math.max(22 * s, spanPx / 2 + 16 * s), 2.6 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  const bodyLeft = Math.min(leadPx, tailPx) - 13 * s;
  const bodyRight = Math.max(leadPx, tailPx) + 13 * s;
  const totalW = Math.max(38 * s, bodyRight - bodyLeft);

  // Draw vehicle body in local coordinates facing +X (right), mirrored cleanly if RTL
  ctx.save();
  if (dirSign < 0) {
    const pivot = (bodyLeft + bodyRight) / 2;
    ctx.translate(pivot, 0);
    ctx.scale(-1, 1);
    ctx.translate(-pivot, 0);
  }

  const fRight = bodyRight; // front nose in facing-right frame
  const bLeft = bodyLeft;   // rear end in facing-right frame

  const vType = opts.vehicleType || 'hl93';
  if (vType === 'train_4') {
    // Sleek 2D Express Locomotive / Railcar
    const trainH = 26 * s;
    const trainTop = chassisY - trainH;
    // Lower bogie skirt
    ctx.fillStyle = isDark ? '#334155' : '#475569';
    drawRoundedRectPath(ctx, bLeft + 2 * s, chassisY - 5 * s, totalW - 4 * s, 6 * s, 2 * s);
    ctx.fill();

    // Aerodynamic train body
    const bodyGrad = ctx.createLinearGradient(0, trainTop, 0, chassisY);
    bodyGrad.addColorStop(0, '#38bdf8');
    bodyGrad.addColorStop(0.55, '#0284c7');
    bodyGrad.addColorStop(1, '#0369a1');
    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = isDark ? '#e0f2fe' : '#0c4a6e';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(bLeft + 2 * s, chassisY - 2 * s);
    ctx.lineTo(bLeft + 2 * s, trainTop + 5 * s);
    ctx.quadraticCurveTo(bLeft + 2 * s, trainTop, bLeft + 8 * s, trainTop);
    ctx.lineTo(fRight - 14 * s, trainTop);
    ctx.quadraticCurveTo(fRight - 3 * s, trainTop + 1 * s, fRight + 3 * s, chassisY - 6 * s);
    ctx.lineTo(fRight + 2 * s, chassisY - 2 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Accent racing stripe
    ctx.fillStyle = '#facc15';
    ctx.fillRect(bLeft + 3 * s, chassisY - 9.5 * s, totalW - 3 * s, 2.8 * s);

    // Cabin windshield
    ctx.fillStyle = isDark ? '#0f172a' : '#e0f2fe';
    ctx.beginPath();
    ctx.moveTo(fRight - 13 * s, trainTop + 4 * s);
    ctx.lineTo(fRight - 6 * s, trainTop + 4 * s);
    ctx.lineTo(fRight - 1 * s, trainTop + 12 * s);
    ctx.lineTo(fRight - 13 * s, trainTop + 12 * s);
    ctx.closePath();
    ctx.fill();

    // Passenger windows along train body
    const winCount = Math.max(2, Math.min(6, Math.floor((totalW - 26 * s) / (15 * s))));
    const winStart = bLeft + 8 * s;
    const winSpan = Math.max(12 * s, totalW - 28 * s);
    const step = winSpan / winCount;
    ctx.fillStyle = isDark ? '#bae6fd' : '#f0f9ff';
    for (let i = 0; i < winCount; i++) {
      drawRoundedRectPath(ctx, winStart + i * step, trainTop + 5 * s, Math.min(10 * s, step - 4 * s), 7.5 * s, 2 * s);
      ctx.fill();
    }

    // Roof pantograph
    const pantX = bLeft + totalW * 0.35;
    ctx.strokeStyle = isDark ? '#cbd5e1' : '#334155';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pantX - 5 * s, trainTop);
    ctx.lineTo(pantX, trainTop - 7 * s);
    ctx.lineTo(pantX + 6 * s, trainTop);
    ctx.moveTo(pantX - 6 * s, trainTop - 7 * s);
    ctx.lineTo(pantX + 6 * s, trainTop - 7 * s);
    ctx.stroke();

    // Glowing headlamp
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(fRight + 1 * s, chassisY - 6 * s, 2.3 * s, 0, Math.PI * 2);
    ctx.fill();
  } else if (vType === 'tandem') {
    // Compact Heavy Tandem Industrial Truck
    const bedH = 14 * s;
    const cabW = Math.min(22 * s, totalW * 0.48);
    const cabX = fRight - cabW;
    // Steel flatbed
    ctx.fillStyle = isDark ? '#475569' : '#64748b';
    drawRoundedRectPath(ctx, bLeft, chassisY - 5 * s, totalW, 6 * s, 2 * s);
    ctx.fill();
    // Heavy ballast block on tandem bed
    const blockW = Math.max(16 * s, cabX - bLeft - 3 * s);
    const blkGrad = ctx.createLinearGradient(0, chassisY - bedH - 6 * s, 0, chassisY - 5 * s);
    blkGrad.addColorStop(0, '#f59e0b');
    blkGrad.addColorStop(1, '#b45309');
    ctx.fillStyle = blkGrad;
    ctx.strokeStyle = isDark ? '#fde68a' : '#78350f';
    ctx.lineWidth = 1.3;
    drawRoundedRectPath(ctx, bLeft + 2 * s, chassisY - bedH - 5 * s, blockW, bedH, 3 * s);
    ctx.fill();
    ctx.stroke();

    // Forward cab
    ctx.fillStyle = '#ea580c';
    ctx.strokeStyle = isDark ? '#fed7aa' : '#7c2d12';
    drawRoundedRectPath(ctx, cabX, chassisY - 23 * s, cabW, 19 * s, 4 * s);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isDark ? '#bae6fd' : '#e0f2fe';
    drawRoundedRectPath(ctx, cabX + cabW * 0.38, chassisY - 20 * s, cabW * 0.52, 8 * s, 2 * s);
    ctx.fill();
  } else if (vType === 'light_2') {
    // Sleek 2-Axle Delivery / Utility Truck
    const cabW = Math.min(22 * s, totalW * 0.36);
    const cabX = fRight - cabW;
    const boxW = Math.max(18 * s, cabX - bLeft - 2.5 * s);
    // Chassis rail
    ctx.fillStyle = isDark ? '#475569' : '#334155';
    ctx.fillRect(bLeft + 2 * s, chassisY - 3 * s, totalW - 4 * s, 4 * s);
    // Cargo box
    const boxGrad = ctx.createLinearGradient(0, chassisY - 26 * s, 0, chassisY - 3 * s);
    boxGrad.addColorStop(0, isDark ? '#f8fafc' : '#ffffff');
    boxGrad.addColorStop(1, isDark ? '#cbd5e1' : '#e2e8f0');
    ctx.fillStyle = boxGrad;
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 1.5;
    drawRoundedRectPath(ctx, bLeft, chassisY - 26 * s, boxW, 23 * s, 3 * s);
    ctx.fill();
    ctx.stroke();
    // Accent stripe on cargo box
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(bLeft + 1 * s, chassisY - 12 * s, boxW - 2 * s, 3.2 * s);
    // Cab
    const cabGrad = ctx.createLinearGradient(0, chassisY - 21 * s, 0, chassisY - 3 * s);
    cabGrad.addColorStop(0, '#0284c7');
    cabGrad.addColorStop(1, '#0369a1');
    ctx.fillStyle = cabGrad;
    ctx.strokeStyle = isDark ? '#7dd3fc' : '#0c4a6e';
    ctx.beginPath();
    ctx.moveTo(cabX, chassisY - 3 * s);
    ctx.lineTo(cabX, chassisY - 21 * s);
    ctx.lineTo(cabX + cabW * 0.62, chassisY - 21 * s);
    ctx.lineTo(fRight, chassisY - 12 * s);
    ctx.lineTo(fRight, chassisY - 3 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Windshield
    ctx.fillStyle = isDark ? '#bae6fd' : '#e0f2fe';
    ctx.beginPath();
    ctx.moveTo(cabX + cabW * 0.35, chassisY - 19 * s);
    ctx.lineTo(cabX + cabW * 0.6, chassisY - 19 * s);
    ctx.lineTo(fRight - 2.5 * s, chassisY - 12.5 * s);
    ctx.lineTo(cabX + cabW * 0.35, chassisY - 12.5 * s);
    ctx.closePath();
    ctx.fill();
    // Headlight
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(fRight - 2.5 * s, chassisY - 8.5 * s, 2.8 * s, 3 * s);
  } else {
    // HL-93 Heavy Semi-Tractor + Cargo Trailer (Default)
    const cabW = Math.max(22 * s, Math.min(30 * s, totalW * 0.32));
    const cabX = fRight - cabW;
    const trailerW = Math.max(20 * s, cabX - bLeft - 4 * s);

    // Steel chassis rail linking tractor & trailer
    ctx.fillStyle = isDark ? '#64748b' : '#334155';
    ctx.fillRect(bLeft + 2 * s, chassisY - 3.5 * s, totalW - 4 * s, 4.2 * s);

    // Heavy Trailer Body
    const trGrad = ctx.createLinearGradient(0, chassisY - 28 * s, 0, chassisY - 4 * s);
    trGrad.addColorStop(0, '#f59e0b');
    trGrad.addColorStop(1, '#d97706');
    ctx.fillStyle = trGrad;
    ctx.strokeStyle = isDark ? '#fde68a' : '#92400e';
    ctx.lineWidth = 1.4;
    drawRoundedRectPath(ctx, bLeft, chassisY - 28 * s, trailerW, 24 * s, 3 * s);
    ctx.fill();
    ctx.stroke();

    // Subtle rib lines on trailer
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1;
    const ribs = Math.max(2, Math.floor(trailerW / (14 * s)));
    for (let r = 1; r < ribs; r++) {
      const rx = bLeft + (trailerW * r) / ribs;
      ctx.beginPath();
      ctx.moveTo(rx, chassisY - 26 * s);
      ctx.lineTo(rx, chassisY - 6 * s);
      ctx.stroke();
    }

    // Exhaust stack behind cab
    ctx.strokeStyle = isDark ? '#cbd5e1' : '#475569';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(cabX - 1.5 * s, chassisY - 6 * s);
    ctx.lineTo(cabX - 1.5 * s, chassisY - 27 * s);
    ctx.stroke();

    // Tractor Cab
    const cabGrad = ctx.createLinearGradient(0, chassisY - 24 * s, 0, chassisY - 3 * s);
    cabGrad.addColorStop(0, '#2563eb');
    cabGrad.addColorStop(1, '#1d4ed8');
    ctx.fillStyle = cabGrad;
    ctx.strokeStyle = isDark ? '#93c5fd' : '#1e3a8a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cabX, chassisY - 3 * s);
    ctx.lineTo(cabX, chassisY - 24 * s);
    ctx.lineTo(cabX + cabW * 0.56, chassisY - 24 * s);
    ctx.lineTo(cabX + cabW * 0.72, chassisY - 14 * s);
    ctx.lineTo(fRight, chassisY - 12 * s);
    ctx.lineTo(fRight, chassisY - 3 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tinted windshield
    ctx.fillStyle = isDark ? '#bae6fd' : '#e0f2fe';
    ctx.beginPath();
    ctx.moveTo(cabX + cabW * 0.25, chassisY - 21.5 * s);
    ctx.lineTo(cabX + cabW * 0.54, chassisY - 21.5 * s);
    ctx.lineTo(cabX + cabW * 0.68, chassisY - 14.5 * s);
    ctx.lineTo(cabX + cabW * 0.25, chassisY - 14.5 * s);
    ctx.closePath();
    ctx.fill();

    // Warm glowing headlight + light cone
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(fRight - 2.4 * s, chassisY - 9 * s, 2.8 * s, 3.2 * s);
    const beamGrad = ctx.createLinearGradient(fRight, chassisY - 7 * s, fRight + 16 * s, chassisY - 7 * s);
    beamGrad.addColorStop(0, 'rgba(254, 240, 138, 0.38)');
    beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(fRight + 0.5 * s, chassisY - 9 * s);
    ctx.lineTo(fRight + 16 * s, chassisY - 12 * s);
    ctx.lineTo(fRight + 16 * s, chassisY - 3 * s);
    ctx.lineTo(fRight + 0.5 * s, chassisY - 6 * s);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Draw Spinning Spoked Tires at each exact axle location + compact axle load tags
  for (const ax of opts.axlesPx) {
    const wx = ax.px;
    // Outer tire
    ctx.beginPath();
    ctx.arc(wx, wheelCy, wheelR, 0, Math.PI * 2);
    ctx.fillStyle = '#18181b';
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = isDark ? '#94a3b8' : '#334155';
    ctx.stroke();

    // Inner metallic rim
    ctx.beginPath();
    ctx.arc(wx, wheelCy, wheelR * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = '#cbd5e1';
    ctx.fill();

    // Rotating wheel spokes
    const ang = opts.wheelAngle * dirSign;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.1;
    for (let k = 0; k < 2; k++) {
      const a = ang + (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(wx - Math.cos(a) * wheelR * 0.45, wheelCy - Math.sin(a) * wheelR * 0.45);
      ctx.lineTo(wx + Math.cos(a) * wheelR * 0.45, wheelCy + Math.sin(a) * wheelR * 0.45);
      ctx.stroke();
    }

    if (opts.showAxleLabels && ax.onSpan) {
      drawPillFreeLabel(
        ctx,
        `${fmtVal(ax.load, 0)}${opts.unitForce}`,
        wx,
        chassisY - 35 * s,
        opts.pal.loadColor,
        opts.pal.labelBg,
        `700 ${Math.round(9.5 * s)}px "IBM Plex Mono", monospace`
      );
    }
  }

  ctx.restore();
}

export function renderTrussIldChart(
  canvas: HTMLCanvasElement,
  ild: TrussIldResult,
  opts: TrussIldRenderOptions,
  explicitSize?: { width: number; height: number }
): TrussIldViewportMeta | null {
  const pal = getPalette(opts.forceLightTheme);
  const dpr = explicitSize ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  const cssW = explicitSize ? explicitSize.width : Math.max(300, canvas.clientWidth || 720);
  const cssH = explicitSize ? explicitSize.height : Math.max(230, canvas.clientHeight || 268);

  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  const u = TRUSS_UNITS[opts.unitSystem];

  if (!ild.valid || ild.points.length < 2) {
    ctx.fillStyle = pal.textMuted;
    ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ild.message || 'Select a loaded chord path and response target to plot ILD.', cssW / 2, cssH / 2);
    ctx.restore();
    return null;
  }

  const ml = opts.movingLoad && opts.movingLoad.axles.length > 0 ? opts.movingLoad : null;
  const hasTrace = Boolean(ml && ml.traceCurve && ml.traceCurve.length >= 2);

  const padL = 64;
  const padR = 36;
  const padT = ml ? 64 : 36;
  const padB = 46;
  const plotW = Math.max(120, cssW - padL - padR);
  const plotH = Math.max(80, cssH - padT - padB);

  const xMin = ild.xMin;
  const xMax = ild.xMax;
  const xSpan = Math.max(1e-6, xMax - xMin);

  // Determine vertical scale: if live Moving Vehicle Response trace is active, scale to vehicle response (kN/kip); else unit ILD ordinates
  let yMinVal = 0;
  let yMaxVal = 0;
  if (hasTrace && ml && ml.traceCurve) {
    for (const pt of ml.traceCurve) {
      if (pt.response < yMinVal) yMinVal = pt.response;
      if (pt.response > yMaxVal) yMaxVal = pt.response;
    }
  } else {
    for (const pt of ild.points) {
      if (pt.ordinate < yMinVal) yMinVal = pt.ordinate;
      if (pt.ordinate > yMaxVal) yMaxVal = pt.ordinate;
    }
  }
  const absMax = Math.max(hasTrace ? 1 : 0.25, Math.abs(yMinVal), Math.abs(yMaxVal));
  const yLow = yMinVal < -1e-6 ? yMinVal - absMax * 0.22 : -absMax * 0.14;
  const yHigh = yMaxVal > 1e-6 ? yMaxVal + absMax * 0.24 : absMax * 0.18;
  const ySpan = Math.max(1e-6, yHigh - yLow);

  const toX = (x: number) => padL + ((x - xMin) / xSpan) * plotW;
  const toY = (v: number) => padT + ((yHigh - v) / ySpan) * plotH;
  const zeroY = toY(0);

  // Horizontal grid lines
  const yStep = niceStep(ySpan, 4);
  const gyStart = Math.ceil(yLow / yStep) * yStep;
  ctx.save();
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.font = '500 10.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = pal.textMuted;
  for (let gy = gyStart; gy <= yHigh + 1e-6; gy += yStep) {
    const py = toY(gy);
    ctx.beginPath();
    ctx.moveTo(padL, py);
    ctx.lineTo(cssW - padR, py);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(fmtVal(gy, hasTrace ? 1 : 2), padL - 10, py);
  }
  ctx.restore();

  // Panel vertical dashed guide lines & bottom labels
  ctx.save();
  ctx.strokeStyle = pal.grid;
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.font = '600 10.5px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  for (const pt of ild.points) {
    const px = toX(pt.x);
    ctx.beginPath();
    ctx.moveTo(px, padT);
    ctx.lineTo(px, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = pal.textPrimary;
    ctx.textBaseline = 'top';
    ctx.fillText(pt.jointLabel, px, padT + plotH + 8);
    ctx.fillStyle = pal.textMuted;
    ctx.font = '500 9.5px "IBM Plex Mono", monospace';
    ctx.fillText(`${fmtVal(pt.x, 1)}${u.len}`, px, padT + plotH + 22);
    ctx.font = '600 10.5px "IBM Plex Mono", monospace';
  }
  ctx.restore();

  // Zero baseline
  ctx.save();
  ctx.strokeStyle = pal.axis;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padL, zeroY);
  ctx.lineTo(cssW - padR, zeroY);
  ctx.stroke();
  ctx.restore();

  if (hasTrace && ml && ml.traceCurve) {
    // 1. Draw full-span faint dashed preview silhouette of the moving-load response envelope
    const fullPts = ml.traceCurve.filter((p) => p.x >= xMin - 1e-6 && p.x <= xMax + 1e-6);
    if (fullPts.length >= 2) {
      ctx.save();
      ctx.strokeStyle = pal.textMuted;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      fullPts.forEach((p, i) => {
        const px = toX(p.x);
        const py = toY(p.response);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 2. Build the LIVE progressive shaded response diagram behind the moving 2D vehicle!
    const clampedLead = Math.max(xMin, Math.min(xMax, ml.leadX));
    const builtPts = fullPts.filter((p) =>
      ml.direction === 'ltr' ? p.x <= clampedLead + 1e-6 : p.x >= clampedLead - 1e-6
    );
    // Append exact live head point at clampedLead if vehicle lead axle is on span
    if (ml.leadX >= xMin - 1e-6 && ml.leadX <= xMax + 1e-6) {
      if (ml.direction === 'ltr') {
        builtPts.push({ x: ml.leadX, response: ml.totalResponse });
      } else {
        builtPts.unshift({ x: ml.leadX, response: ml.totalResponse });
      }
    }

    for (let i = 0; i < builtPts.length - 1; i++) {
      const a = builtPts[i];
      const b = builtPts[i + 1];
      const subSegs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      if ((a.response > 0 && b.response < 0) || (a.response < 0 && b.response > 0)) {
        const t = a.response / (a.response - b.response);
        const xz = a.x + t * (b.x - a.x);
        subSegs.push({ x1: a.x, y1: a.response, x2: xz, y2: 0 });
        subSegs.push({ x1: xz, y1: 0, x2: b.x, y2: b.response });
      } else {
        subSegs.push({ x1: a.x, y1: a.response, x2: b.x, y2: b.response });
      }

      for (const seg of subSegs) {
        const avg = (seg.y1 + seg.y2) / 2;
        const isPos = avg >= 0;
        const fill = Math.abs(avg) < 1e-8 ? 'transparent' : isPos ? pal.tensionFill : pal.compressionFill;
        const stroke = Math.abs(avg) < 1e-8 ? pal.zeroForce : isPos ? pal.tension : pal.compression;
        const px1 = toX(seg.x1);
        const py1 = toY(seg.y1);
        const px2 = toX(seg.x2);
        const py2 = toY(seg.y2);

        if (fill !== 'transparent') {
          ctx.save();
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.moveTo(px1, zeroY);
          ctx.lineTo(px1, py1);
          ctx.lineTo(px2, py2);
          ctx.lineTo(px2, zeroY);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px1, py1);
        ctx.lineTo(px2, py2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Draw roadway deck line + 2D Rolling Vehicle along top of chart
    const deckY = padT - 4;
    ctx.save();
    ctx.strokeStyle = pal.axis;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padL, deckY);
    ctx.lineTo(cssW - padR, deckY);
    ctx.stroke();
    ctx.restore();

    draw2DVehicle(ctx, {
      axlesPx: ml.axles.map((a) => ({
        px: toX(a.x),
        load: a.load,
        onSpan: a.onSpan,
      })),
      deckY,
      direction: ml.direction,
      vehicleType: ml.vehicleType || 'hl93',
      wheelAngle: ml.leadX * 1.45,
      unitForce: u.force,
      clipLeft: padL - 10,
      clipRight: cssW - padR + 10,
      pal,
      scale: 0.88,
      showAxleLabels: true,
    });

    // 4. Vertical lead-axle beacon dropping from vehicle front wheel to the live growing curve head
    if (ml.leadX >= xMin - 1e-6 && ml.leadX <= xMax + 1e-6) {
      const headPx = toX(ml.leadX);
      const headPy = toY(ml.totalResponse);
      const headCol =
        Math.abs(ml.totalResponse) < 1e-6
          ? pal.loadColor
          : ml.totalResponse > 0
            ? pal.tension
            : pal.compression;

      ctx.save();
      ctx.strokeStyle = headCol;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(headPx, deckY + 2);
      ctx.lineTo(headPx, headPy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // Glowing beacon dot at current moving-load response
      ctx.beginPath();
      ctx.arc(headPx, headPy, 9, 0, Math.PI * 2);
      ctx.fillStyle = headCol;
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.beginPath();
      ctx.arc(headPx, headPy, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = headCol;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = pal.bg;
      ctx.stroke();

      const align: CanvasTextAlign = headPx > cssW - 150 ? 'right' : headPx < 130 ? 'left' : 'center';
      const tx = align === 'right' ? headPx - 10 : align === 'left' ? headPx + 10 : headPx;
      const ty = ml.totalResponse >= 0 ? Math.max(padT + 14, headPy - 16) : Math.min(padT + plotH - 12, headPy + 16);
      drawPillFreeLabel(
        ctx,
        `${fmtSigned(ml.totalResponse, 2)} ${u.force}`,
        tx,
        ty,
        headCol,
        pal.labelBg,
        '700 11px "IBM Plex Mono", monospace',
        align
      );
      ctx.restore();
    }

    // Header labels
    ctx.save();
    ctx.font = '600 10.5px "Plus Jakarta Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.textMuted;
    ctx.fillText(`Live Response (${u.force})`, 10, 14);
    const dirArrow = ml.direction === 'ltr' ? '→' : '←';
    drawPillFreeLabel(
      ctx,
      `Vehicle ${dirArrow} ${fmtSigned(ml.totalResponse, 2)} ${u.force}`,
      cssW - padR,
      14,
      pal.loadColor,
      pal.labelBg,
      '700 11px "IBM Plex Mono", monospace',
      'right'
    );
    ctx.restore();
  } else {
    // Standard Unit Load ILD Plot
    const pts = ild.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const subSegs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      if ((a.ordinate > 0 && b.ordinate < 0) || (a.ordinate < 0 && b.ordinate > 0)) {
        const t = a.ordinate / (a.ordinate - b.ordinate);
        const xz = a.x + t * (b.x - a.x);
        subSegs.push({ x1: a.x, y1: a.ordinate, x2: xz, y2: 0 });
        subSegs.push({ x1: xz, y1: 0, x2: b.x, y2: b.ordinate });
      } else {
        subSegs.push({ x1: a.x, y1: a.ordinate, x2: b.x, y2: b.ordinate });
      }

      for (const seg of subSegs) {
        const avg = (seg.y1 + seg.y2) / 2;
        const isPos = avg >= 0;
        const fill = Math.abs(avg) < 1e-8 ? 'transparent' : isPos ? pal.tensionFill : pal.compressionFill;
        const stroke = Math.abs(avg) < 1e-8 ? pal.zeroForce : isPos ? pal.tension : pal.compression;

        const px1 = toX(seg.x1);
        const py1 = toY(seg.y1);
        const px2 = toX(seg.x2);
        const py2 = toY(seg.y2);

        if (fill !== 'transparent') {
          ctx.save();
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.moveTo(px1, zeroY);
          ctx.lineTo(px1, py1);
          ctx.lineTo(px2, py2);
          ctx.lineTo(px2, zeroY);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px1, py1);
        ctx.lineTo(px2, py2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Draw panel vertices & exact ordinate value labels
    for (const pt of pts) {
      const px = toX(pt.x);
      const py = toY(pt.ordinate);
      const col =
        Math.abs(pt.ordinate) < 1e-6
          ? pal.zeroForce
          : pt.ordinate > 0
            ? pal.tension
            : pal.compression;

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, 4.4, 0, Math.PI * 2);
      ctx.fillStyle = pal.bg;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = col;
      ctx.stroke();
      ctx.restore();

      const offsetY = pt.ordinate >= 0 ? -13 : 14;
      drawPillFreeLabel(
        ctx,
        fmtSigned(pt.ordinate, 3),
        px,
        Math.max(14, Math.min(padT + plotH - 8, py + offsetY)),
        col,
        pal.labelBg,
        '700 10.5px "IBM Plex Mono", monospace'
      );
    }

    // Legend top-right
    ctx.save();
    ctx.font = '600 10.5px "Plus Jakarta Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = pal.tension;
    ctx.fillText(
      ild.target.kind === 'reaction' ? '+ Upward / Right' : '+ Tension',
      cssW - padR - 110,
      15
    );
    ctx.fillStyle = pal.compression;
    ctx.fillText(
      ild.target.kind === 'reaction' ? '− Downward / Left' : '− Compression',
      cssW - padR,
      15
    );
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.textMuted;
    ctx.fillText(`Ordinate (${ild.unitLabel})`, 10, 15);
    ctx.restore();

    // Interactive Cursor Probe
    if (opts.probeX !== null && Number.isFinite(opts.probeX)) {
      const sample = evaluateTrussIldAtX(ild, opts.probeX);
      if (sample) {
        const px = toX(sample.x);
        const py = toY(sample.ordinate);
        ctx.save();
        ctx.strokeStyle = pal.highlight;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.highlight;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = pal.bg;
        ctx.stroke();

        const tag = `${sample.snappedJoint ? sample.snappedJoint + ' · ' : ''}x=${fmtVal(sample.x, 2)} ${u.len} → ${fmtSigned(sample.ordinate, 3)}`;
        const align: CanvasTextAlign = px > cssW - 180 ? 'right' : px < 140 ? 'left' : 'center';
        const tx = align === 'right' ? px - 10 : align === 'left' ? px + 10 : px;
        drawPillFreeLabel(
          ctx,
          tag,
          tx,
          padT + 10,
          pal.highlight,
          pal.labelBg,
          '700 11px "IBM Plex Mono", monospace',
          align
        );
        ctx.restore();
      }
    }
  }

  ctx.restore();
  return { padL, padR, plotW, xMin, xMax };
}
