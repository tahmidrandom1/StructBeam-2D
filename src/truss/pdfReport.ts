import { generateTrussHandCalc } from './handCalc';
import { renderTrussIldChart, renderTrussSchematic } from './renderer';
import {
  TRUSS_UNITS,
  TrussIldResult,
  TrussPdfOptions,
  TrussSolveResult,
  TrussState,
  UnitSystem,
  fmtSigned,
  fmtVal,
  supportShortLabel,
} from './types';

const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN = 64;
const CONTENT_W = PAGE_W - MARGIN * 2;

function createPageCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  return { canvas, ctx };
}

function drawPageHeader(
  ctx: CanvasRenderingContext2D,
  state: TrussState,
  result: TrussSolveResult,
  unitSystem: UnitSystem,
  pageNum: number
): number {
  const u = TRUSS_UNITS[unitSystem];
  let y = MARGIN;

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 28px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('StructBeam 2D — 2D Truss Analysis Report', MARGIN, y);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.textAlign = 'right';
  const dateStr = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  ctx.fillText(`Page ${pageNum} · ${dateStr} · ${unitSystem} Units`, PAGE_W - MARGIN, y + 8);

  y += 38;
  ctx.fillStyle = '#334155';
  ctx.font = '500 15px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const statusTxt = !result.stable
    ? 'Unstable Mechanism'
    : result.stabilityStatus === 'determinate'
      ? 'Statically Determinate (m + r = 2j)'
      : `Statically Indeterminate (Degree ${result.degreeOfIndeterminacy})`;
  const hingeMeta =
    result.hingeCount > 0
      ? `, ${result.hingeCount} Hinge${result.hingeCount > 1 ? 's' : ''}`
      : '';
  ctx.fillText(
    `${state.presetName}  ·  ${result.jointCount} Joints, ${result.memberCount} Members${hingeMeta}, ${result.reactionCount} Reactions  ·  ${statusTxt}`,
    MARGIN,
    y
  );

  y += 24;
  ctx.fillStyle = '#64748b';
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(
    `Default Material: E = ${fmtVal(state.defaultE, 1)} ${u.e}, A = ${fmtVal(state.defaultA, 1)} ${u.area}  ·  Sign Convention: + Tension (T), − Compression (C)`,
    MARGIN,
    y
  );

  y += 26;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(MARGIN, y);
  ctx.lineTo(PAGE_W - MARGIN, y);
  ctx.stroke();

  return y + 22;
}

function drawSectionHeading(ctx: CanvasRenderingContext2D, title: string, y: number): number {
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 18px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(title, MARGIN, y);
  return y + 28;
}

function drawTableBlock(
  pages: Array<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }>,
  state: TrussState,
  result: TrussSolveResult,
  unitSystem: UnitSystem,
  startY: number,
  title: string,
  headers: string[],
  colWidths: number[],
  rows: Array<{ cells: string[]; colors?: Array<string | null> }>
): number {
  let cur = pages[pages.length - 1];
  let y = startY;
  const rowH = 30;
  const headH = 34;

  const ensureSpace = (needed: number, repeatTitle: boolean) => {
    if (y + needed > PAGE_H - MARGIN - 20) {
      cur = createPageCanvas();
      pages.push(cur);
      y = drawPageHeader(cur.ctx, state, result, unitSystem, pages.length);
      if (repeatTitle) {
        y = drawSectionHeading(cur.ctx, `${title} (cont.)`, y);
        drawHeaderRow();
      }
    }
  };

  const drawHeaderRow = () => {
    const ctx = cur.ctx;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(MARGIN, y, CONTENT_W, headH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(MARGIN, y, CONTENT_W, headH);

    ctx.fillStyle = '#334155';
    ctx.font = '700 12.5px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    let x = MARGIN;
    headers.forEach((h, idx) => {
      ctx.textAlign = idx === 0 ? 'left' : 'right';
      const tx = idx === 0 ? x + 12 : x + colWidths[idx] - 12;
      ctx.fillText(h, tx, y + headH / 2);
      x += colWidths[idx];
    });
    y += headH;
  };

  ensureSpace(28 + headH + rowH * Math.min(3, Math.max(1, rows.length)), false);
  y = drawSectionHeading(cur.ctx, title, y);
  drawHeaderRow();

  if (rows.length === 0) {
    cur.ctx.fillStyle = '#64748b';
    cur.ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
    cur.ctx.textAlign = 'left';
    cur.ctx.textBaseline = 'middle';
    cur.ctx.fillText('No rows available.', MARGIN + 12, y + rowH / 2);
    return y + rowH + 22;
  }

  rows.forEach((row, rIdx) => {
    ensureSpace(rowH, true);
    const ctx = cur.ctx;
    if (rIdx % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(MARGIN, y, CONTENT_W, rowH);
    }
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(MARGIN, y + rowH);
    ctx.lineTo(MARGIN + CONTENT_W, y + rowH);
    ctx.stroke();

    ctx.font = '500 12.5px "IBM Plex Mono", monospace';
    ctx.textBaseline = 'middle';
    let x = MARGIN;
    row.cells.forEach((cell, cIdx) => {
      ctx.fillStyle = (row.colors && row.colors[cIdx]) || '#0f172a';
      ctx.textAlign = cIdx === 0 ? 'left' : 'right';
      const tx = cIdx === 0 ? x + 12 : x + colWidths[cIdx] - 12;
      ctx.fillText(cell, tx, y + rowH / 2);
      x += colWidths[cIdx];
    });
    y += rowH;
  });

  return y + 26;
}

export function buildTrussPdfReportCanvases(
  state: TrussState,
  result: TrussSolveResult,
  ildList: TrussIldResult[],
  unitSystem: UnitSystem,
  pdfOpts: TrussPdfOptions,
  schematicViewOpts: {
    showMemberIds: boolean;
    showForceValues: boolean;
    showReactions: boolean;
    showLoads: boolean;
    showDeformed: boolean;
    deformSlider: number;
  }
): { canvases: HTMLCanvasElement[]; selectedCount: number } {
  const u = TRUSS_UNITS[unitSystem];
  const validIlds = (ildList || []).filter((item) => item && item.valid);
  const firstIld = validIlds[0] || null;

  const selectedCount =
    (pdfOpts.schematic ? 1 : 0) +
    (pdfOpts.reactions ? 1 : 0) +
    (pdfOpts.members ? 1 : 0) +
    (pdfOpts.displacements ? 1 : 0) +
    (pdfOpts.ild ? Math.max(1, validIlds.length) : 0) +
    (pdfOpts.handCalc ? 1 : 0);

  if (selectedCount === 0) {
    return { canvases: [], selectedCount: 0 };
  }

  const pages: Array<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> = [
    createPageCanvas(),
  ];
  let y = drawPageHeader(pages[0].ctx, state, result, unitSystem, 1);

  const ensureSpace = (needed: number) => {
    if (y + needed > PAGE_H - MARGIN - 20) {
      const next = createPageCanvas();
      pages.push(next);
      y = drawPageHeader(next.ctx, state, result, unitSystem, pages.length);
    }
  };

  // 1. Truss Schematic
  if (pdfOpts.schematic) {
    const boxH = 440;
    ensureSpace(boxH + 46);
    const ctx = pages[pages.length - 1].ctx;
    y = drawSectionHeading(ctx, 'Solved 2D Truss Schematic', y);

    const off = document.createElement('canvas');
    renderTrussSchematic(
      off,
      state,
      result,
      {
        unitSystem,
        showJointIds: true,
        showMemberIds: true,
        showForceValues: true,
        showReactions: true,
        showLoads: true,
        showLoadValues: true,
        showGridCoords: true,
        showDeformed: schematicViewOpts.showDeformed,
        deformSlider: schematicViewOpts.deformSlider,
        ildTarget: pdfOpts.ild && validIlds.length === 1 && firstIld ? firstIld.target : null,
        loadedJointIds: pdfOpts.ild && firstIld ? firstIld.loadedJointIds : undefined,
        forceLightTheme: true,
        showLegendOnCanvas: true,
      },
      { width: CONTENT_W, height: boxH }
    );
    ctx.drawImage(off, MARGIN, y, CONTENT_W, boxH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(MARGIN, y, CONTENT_W, boxH);
    y += boxH + 28;
  }

  // 2. Support Reactions Table
  if (pdfOpts.reactions) {
    const colW = [160, 260, 220, 236, 236];
    const rows = result.reactions.map((r) => ({
      cells: [
        r.jointLabel,
        supportShortLabel(r.type),
        `(${fmtVal(r.x, 2)}, ${fmtVal(r.y, 2)})`,
        r.rx !== null ? `${fmtSigned(r.rx, 2)} ${u.force}` : '—',
        r.ry !== null ? `${fmtSigned(r.ry, 2)} ${u.force}` : '—',
      ],
      colors: [null, '#475569', '#64748b', '#059669', '#059669'],
    }));
    y = drawTableBlock(
      pages,
      state,
      result,
      unitSystem,
      y,
      'Support Reactions',
      ['Joint', 'Support Type', `Coords (${u.len})`, `Rx (${u.force})`, `Ry (${u.force})`],
      colW,
      rows
    );
  }

  // 3. Member Axial Forces Table
  if (pdfOpts.members) {
    const colW = [90, 106, 102, 146, 178, 166, 164, 160];
    const rows = result.members.map((m) => {
      const stateColor =
        m.classification === 'T'
          ? '#2563eb'
          : m.classification === 'C'
            ? '#dc2626'
            : '#64748b';
      const stateText =
        m.classification === 'T'
          ? 'Tension (+T)'
          : m.classification === 'C'
            ? 'Compression (-C)'
            : 'Zero-Force (0)';
      return {
        cells: [
          m.label,
          `${m.startLabel}–${m.endLabel}`,
          `${fmtVal(m.length, 2)} ${u.len}`,
          `${fmtSigned(m.axialForce, 2)} ${u.force}`,
          `From ${m.startLabel} to ${m.endLabel}`,
          stateText,
          `${fmtSigned(m.stress, 2)} ${u.stress}`,
          `${fmtSigned(m.elongation, 3)} ${u.disp}`,
        ],
        colors: [null, '#475569', '#475569', stateColor, '#0f172a', stateColor, '#334155', '#334155'],
      };
    });
    y = drawTableBlock(
      pages,
      state,
      result,
      unitSystem,
      y,
      'Member Axial Forces, Stress & Elongation',
      [
        'Member',
        'Joints',
        `Length`,
        `Axial N (${u.force})`,
        'From → To',
        'State',
        `Stress σ (${u.stress})`,
        `ΔL (${u.disp})`,
      ],
      colW,
      rows
    );
  }

  // 4. Nodal Displacements Table
  if (pdfOpts.displacements) {
    const colW = [180, 240, 230, 230, 232];
    const rows = result.displacements.map((d) => ({
      cells: [
        d.jointLabel,
        `(${fmtVal(d.x, 2)}, ${fmtVal(d.y, 2)})`,
        `${fmtSigned(d.ux, 3)} ${u.disp}`,
        `${fmtSigned(d.uy, 3)} ${u.disp}`,
        `${fmtVal(d.uMag, 3)} ${u.disp}`,
      ],
      colors: [null, '#64748b', '#0f172a', '#0f172a', '#059669'],
    }));
    y = drawTableBlock(
      pages,
      state,
      result,
      unitSystem,
      y,
      'Nodal Displacements',
      ['Joint', `Coords (${u.len})`, `ux (${u.disp})`, `uy (${u.disp})`, `|u| (${u.disp})`],
      colW,
      rows
    );
  }

  // 5. Influence Line Diagrams (supports 1 or multiple added ILDs)
  if (pdfOpts.ild && validIlds.length > 0) {
    const multi = validIlds.length > 1;
    const chartH = multi ? 285 : 320;

    validIlds.forEach((ild, idx) => {
      const estimatedTableH = 68 + Math.min(8, ild.points.length) * 30;
      ensureSpace(chartH + (multi ? 130 : Math.min(260, estimatedTableH + 80)));

      const ctx = pages[pages.length - 1].ctx;
      const heading = multi
        ? `Influence Line Diagram (${idx + 1}/${validIlds.length}) — ${ild.targetLabel}`
        : `Influence Line Diagram — ${ild.targetLabel}`;
      y = drawSectionHeading(ctx, heading, y);

      ctx.fillStyle = '#475569';
      ctx.font = '500 13px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const pathNames = ild.points.map((p) => p.jointLabel).join(' → ');
      const peakPos = ild.maxPos
        ? `${fmtSigned(ild.maxPos.ordinate, 3)} at ${ild.maxPos.jointLabel}`
        : 'None';
      const peakNeg = ild.minNeg
        ? `${fmtSigned(ild.minNeg.ordinate, 3)} at ${ild.minNeg.jointLabel}`
        : 'None';
      ctx.fillText(
        `Loaded Path: ${pathNames}   |   Max (+): ${peakPos}   |   Min (−): ${peakNeg}`,
        MARGIN,
        y
      );
      y += 24;

      const offIld = document.createElement('canvas');
      renderTrussIldChart(
        offIld,
        ild,
        { unitSystem, probeX: null, forceLightTheme: true },
        { width: CONTENT_W, height: chartH }
      );
      ctx.drawImage(offIld, MARGIN, y, CONTENT_W, chartH);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(MARGIN, y, CONTENT_W, chartH);
      y += chartH + 18;

      const colW = [220, 260, 316, 316];
      const rows = ild.points.map((pt) => {
        const col =
          Math.abs(pt.ordinate) < 1e-6
            ? '#64748b'
            : pt.ordinate > 0
              ? '#2563eb'
              : '#dc2626';
        const sense =
          Math.abs(pt.ordinate) < 1e-6
            ? 'Zero'
            : ild.target.kind === 'reaction'
              ? pt.ordinate > 0
                ? 'Upward / Right (+)'
                : 'Downward / Left (−)'
              : pt.ordinate > 0
                ? 'Tension (+T)'
                : 'Compression (−C)';
        return {
          cells: [
            pt.jointLabel,
            `${fmtVal(pt.x, 2)} ${u.len}`,
            `${fmtSigned(pt.ordinate, 4)} ${ild.unitLabel}`,
            sense,
          ],
          colors: [null, '#475569', col, col],
        };
      });
      y = drawTableBlock(
        pages,
        state,
        result,
        unitSystem,
        y,
        multi ? `Panel Point Ordinates — ${ild.targetShortLabel}` : 'ILD Panel Point Ordinates',
        ['Panel Joint', `Position x (${u.len})`, `Ordinate (${ild.unitLabel})`, 'Sense'],
        colW,
        rows
      );
    });
  }

  // 6. Step-by-Step Hand Calculation (Method of Joints & Equilibrium)
  if (pdfOpts.handCalc && result.stable) {
    const hc = generateTrussHandCalc(state, result, unitSystem);
    ensureSpace(140);
    let ctx = pages[pages.length - 1].ctx;
    y = drawSectionHeading(ctx, 'Step-by-Step Hand Calculation (Equilibrium & Method of Joints)', y);

    const writeLines = (
      title: string,
      lines: string[],
      accent = '#0f172a'
    ) => {
      const blockH = 26 + lines.length * 20 + 18;
      if (y + blockH > PAGE_H - MARGIN - 20) {
        const next = createPageCanvas();
        pages.push(next);
        y = drawPageHeader(next.ctx, state, result, unitSystem, pages.length);
        ctx = next.ctx;
      }
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(MARGIN, y, CONTENT_W, blockH - 8);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(MARGIN, y, CONTENT_W, blockH - 8);

      ctx.fillStyle = accent;
      ctx.font = '700 13.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(title, MARGIN + 14, y + 10);

      let ly = y + 32;
      ctx.font = '500 12px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#1e293b';
      for (const line of lines) {
        const clipped = line.length > 106 ? line.slice(0, 103) + '...' : line;
        ctx.fillText(clipped, MARGIN + 14, ly);
        ly += 20;
      }
      y += blockH + 4;
    };

    writeLines(
      `1. Determinacy & Stability — ${hc.stabilityTitle}`,
      [hc.stabilityFormula, hc.stabilityExplanation],
      '#1d4ed8'
    );

    if (hc.reactionEquations.length > 0) {
      writeLines('2. Global Support Reactions', hc.reactionEquations, '#047857');
    }

    if (hc.zeroForceMembers.length > 0) {
      writeLines(
        `3. Zero-Force Members Identified (${hc.zeroForceMembers.length})`,
        hc.zeroForceMembers.map((zf) => `${zf.memberLabel} (${zf.pairLabel}) — ${zf.rule}`),
        '#6d28d9'
      );
    }

    hc.jointSteps.forEach((st) => {
      const lines: string[] = [
        ...st.angleLines,
        st.eqFx,
        st.eqFy,
        ...st.solvedMembers.map((sm) => {
          const stateTxt =
            sm.classification === 'T'
              ? 'Tension (+T)'
              : sm.classification === 'C'
                ? 'Compression (-C)'
                : 'Zero-Force (0)';
          return `⇒ ${sm.memberLabel} (${sm.fromTo}) = ${fmtSigned(sm.axialForce, 2)} ${u.force} [${stateTxt}]`;
        }),
      ];
      writeLines(
        `Method of Joints — Step ${st.stepNumber}: Joint ${st.jointLabel} (${fmtVal(st.x, 2)}, ${fmtVal(st.y, 2)}) ${u.len}`,
        lines,
        '#0f172a'
      );
    });
  }

  return { canvases: pages.map((p) => p.canvas), selectedCount };
}
