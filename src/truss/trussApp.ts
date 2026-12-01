import {
  buildJointFbdData,
  generateTrussHandCalc,
  renderJointFbdCanvas,
} from './handCalc';
import {
  buildIldTargetOptions,
  computeTrussIld,
  detectBottomChordJointIds,
  detectTopChordJointIds,
  evaluateTrussIldAtX,
  parseIldTarget,
  serializeIldTarget,
} from './ild';
import {
  MOVING_VEHICLE_PRESETS,
  MovingLoadDirection,
  MovingLoadEnvelopeResult,
  MovingLoadEval,
  buildOffsetsFromSpacings,
  computeTrussMovingLoadEnvelope,
  evaluateTrussMovingVehicle,
  getPresetRowsForUnit,
} from './movingLoad';
import { buildTrussPdfReportCanvases } from './pdfReport';
import { TRUSS_PRESET_LIST, convertTrussStateUnits, createTrussPreset } from './presets';
import {
  TrussConnectPreview,
  TrussIldMovingLoadOverlay,
  TrussIldViewportMeta,
  TrussJointHitTarget,
  TrussMemberHitTarget,
  TrussMirrorLinePreview,
  computeTrussCanvasSize,
  renderTrussIldChart,
  renderTrussSchematic,
} from './renderer';
import { solveTruss } from './solver';
import {
  SupportType,
  TRUSS_UNITS,
  TrussHinge,
  TrussIldResult,
  TrussIldTarget,
  TrussJoint,
  TrussPdfOptions,
  TrussSolveResult,
  TrussState,
  UnitSwitchMode,
  UnitSystem,
  cleanNum,
  fmtSigned,
  fmtVal,
  supportShortLabel,
  supportTypeLabel,
} from './types';

type WorkspaceSection = 'model' | 'ild' | 'results';
type ModelingTab = 'members' | 'joints' | 'supports' | 'loads' | 'hinges' | 'material';
type ResultsTab = 'members' | 'reactions' | 'displacements' | 'handcalc' | 'fbd';
type MemberInputMode = 'coords' | 'angle' | 'slope';

function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class TrussModuleController {
  private root: HTMLElement;
  private unitSystem: UnitSystem;
  private state: TrussState;
  private result: TrussSolveResult;
  private ildResult: TrussIldResult | null = null;
  private ildViewport: TrussIldViewportMeta | null = null;

  // Clean single-focus view state
  private activeSection: WorkspaceSection = 'model';
  private activeTab: ModelingTab = 'members';
  private activeResultsTab: ResultsTab = 'members';

  // Custom Member Builder input state (Coordinates | Length & Angle | Slope)
  private memberInputMode: MemberInputMode = 'coords';
  private quickFillTarget: 'start' | 'end' = 'start';
  private memberAdvOpen = false;

  // Clean figure defaults: NO cluttered text values or labels on the truss by default
  private showJointIds = false;
  private showMemberIds = false;
  private showForceValues = false;
  private showReactions = false;
  private showLoads = true; // clean minimal arrows only (no text numbers!)
  private showLoadValues = false;
  private showGridCoords = false;
  private showDeformed = false;
  private deformSlider = 100;
  private displayMenuOpen = false;
  private trussZoom = 1.0;
  private trussFitScreen = false;
  private lastFitZoom = 1.0;

  // Interactive click-to-rename joint & Geometry Helper member selection on figure
  private jointHits: TrussJointHitTarget[] = [];
  private memberHits: TrussMemberHitTarget[] = [];
  private hoveredJointId: number | null = null;
  private hoveredMemberId: number | null = null;
  private renamingJointId: number | null = null;
  private selectedHelperMemberIds: Set<number> = new Set();
  private mirrorModeOpen = false;
  private mirrorAxisType: 'vertical' | 'horizontal' | 'line' = 'vertical';
  private mirrorAxisVal = 0;
  private mirrorP1: { x: number; y: number } | null = null;
  private mirrorP2: { x: number; y: number } | null = null;
  private mirrorPickNext: 1 | 2 = 1;
  private connectMode = false;
  private connectStartJointId: number | null = null;
  private connectCursorPx: { x: number; y: number } | null = null;

  // Offline Saved Trusses (localStorage)
  private readonly savedStorageKey = 'structbeam_saved_trusses_v1';
  private savedTrayOpen = false;
  private renamingSavedId: string | null = null;
  private savedTrusses: Array<{
    id: string;
    name: string;
    savedAt: number;
    unitSystem: UnitSystem;
    state: TrussState;
    loadedJointIds: number[];
    ildPathMode: 'bottom' | 'top' | 'custom';
    ildQueue: TrussIldTarget[];
  }> = [];

  // ILD state (supports adding multiple ILDs for combined PDF export)
  private loadedJointIds: number[] = [];
  private ildTarget: TrussIldTarget | null = null;
  private ildQueue: TrussIldTarget[] = [];
  private ildProbeX: number | null = null;
  private ildPathMode: 'bottom' | 'top' | 'custom' = 'bottom';

  // Undo / Redo snapshot stacks (UX Option 4)
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private lastRecordedStateSig = '';
  private suppressHistoryPush = false;

  // Interactive Joint FBD Inspector (Option 5)
  private selectedFbdJointId: number | null = null;

  // Moving Vehicle Envelope state for Truss ILD (Option 2)
  private movingLoadOpen = false;
  private movingPresetKey = 'hl93';
  private movingAxleRows: Array<{ load: number; spacing: number }> = [];
  private movingDirection: MovingLoadDirection = 'both';
  private movingEnvelope: MovingLoadEnvelopeResult | null = null;
  private movingActiveEval: MovingLoadEval | null = null;
  private movingLeadX: number | null = null;
  private movingPlayDir: 'ltr' | 'rtl' = 'ltr';
  private movingPlaying = false;
  private movingRafId: number | null = null;
  private movingAnimStartTs = 0;
  private movingTraceCurve: Array<{ x: number; response: number }> = [];
  private geomToolsOpen = false;

  // Edit-row state for inventory forms
  private editingJointId: number | null = null;
  private editingMemberId: number | null = null;
  private editingSupportId: number | null = null;
  private editingLoadId: number | null = null;
  private editingHingeId: number | null = null;
  private hingeAddMode: 'joint' | 'split' = 'joint';
  private hingeSplitPosMode: 'ratio' | 'distance' = 'ratio';
  private pendingDeleteHingeId: number | null = null;

  // PDF options
  private pdfOptions: TrussPdfOptions = {
    schematic: true,
    reactions: true,
    members: true,
    displacements: true,
    ild: true,
    handCalc: true,
  };

  constructor(root: HTMLElement) {
    this.root = root;
    const bridge = window.__structBeamBridge;
    this.unitSystem = bridge ? bridge.getUnitSystem() : 'SI';
    this.state = createTrussPreset('custom', this.unitSystem);
    this.loadedJointIds = detectBottomChordJointIds(this.state);
    this.ildTarget = this.pickDefaultIldTarget();
    this.result = solveTruss(this.state, this.unitSystem);
    this.savedTrusses = this.loadSavedTrussesFromStorage();
    this.movingAxleRows = getPresetRowsForUnit(this.movingPresetKey, this.unitSystem);

    this.mountSkeleton();
    this.bindStaticEvents();
    this.bindBridgeEvents();
    this.renderSavedTrussesTray();
    this.syncMemberInputModeUI();
    this.recomputeAndRender();
  }

  private pickDefaultIldTarget(): TrussIldTarget | null {
    const opts = buildIldTargetOptions(this.state);
    if (opts.length === 0) return null;
    const preferred = opts.find(
      (o) =>
        o.group === 'Members' &&
        this.state.members.length >= 2 &&
        o.target.kind === 'member' &&
        o.target.memberId === this.state.members[1].id
    );
    return preferred ? preferred.target : opts[0].target;
  }

  private mountSkeleton(): void {
    const presetOptionsHtml = TRUSS_PRESET_LIST.map(
      (p) => `<option value="${escHtml(p.key)}">${escHtml(p.name)}</option>`
    ).join('');

    const topbarPresetSel = document.getElementById('truss-preset-select') as HTMLSelectElement | null;
    if (topbarPresetSel) {
      topbarPresetSel.innerHTML = presetOptionsHtml;
      topbarPresetSel.value = this.state.presetKey;
    }

    this.root.innerHTML = `
      <!-- Collapsible Offline Saved Trusses Tray (toggled via Project ▾ menu) -->
      <div class="panel truss-saved-tray" id="truss-saved-tray" style="display:none">
        <div class="truss-saved-tray-inner" id="truss-saved-list"></div>
      </div>

      <!-- Stability Alert (only visible when unstable) -->
      <div id="truss-stability-banner" class="alert-banner" role="alert">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;margin-top:1px" aria-hidden="true">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
          <line x1="12" y1="9" x2="12" y2="13"></line>
          <line x1="12" y1="17" x2="12.01" y2="17"></line>
        </svg>
        <div>
          <div class="alert-banner-title">Geometric Instability Detected</div>
          <div class="alert-banner-msg" id="truss-stability-msg"></div>
        </div>
      </div>

      <!-- 2. TOP HERO: CLEAN TRUSS FIGURE -->
      <section class="panel truss-card truss-figure-panel" id="truss-figure-section">
        <!-- View Mode Header -->
        <div class="panel-header truss-figure-header" id="truss-view-header">
          <div class="truss-figure-title-group">
            <h2 class="panel-title" id="truss-figure-title">Custom Truss</h2>
          </div>
          <div class="truss-figure-actions">
            <button type="button" class="btn btn-ghost btn-sm" id="truss-display-toggle-btn" aria-expanded="false">
              <span>Labels &amp; Overlay</span>
              <span aria-hidden="true">&#9662;</span>
            </button>
          </div>
        </div>

        <!-- Collapsible Clean Overlay Controls (hidden by default so UI stays spotless) -->
        <div class="truss-display-drawer" id="truss-display-drawer" style="display:none">
          <div class="truss-view-toggles">
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-joints" /><span>Joint IDs</span></label>
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-ids" /><span>Member IDs</span></label>
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-forces" /><span>Force Values</span></label>
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-load-vals" /><span>Load Values</span></label>
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-reactions" /><span>Reactions</span></label>
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-grid" /><span>Grid Scale</span></label>
            <label class="truss-check-toggle"><input type="checkbox" id="truss-chk-deform" /><span>Deformed Shape</span></label>
          </div>
          <div id="truss-deform-bar" class="truss-deform-inline" style="display:none">
            <label for="truss-deform-slider" class="truss-inline-lbl">Scale</label>
            <input type="range" id="truss-deform-slider" min="15" max="350" step="5" value="100" />
            <span id="truss-deform-mult" class="mono truss-deform-readout">100×</span>
          </div>
        </div>

        <!-- Pinned Legend & Zoom Bar (stays visible while scrolling wide trusses left/right) -->
        <div class="truss-figure-subbar" id="truss-figure-subbar">
          <div class="truss-legend-inline">
            <span class="truss-leg-item"><span class="truss-leg-swatch tens"></span>Tension</span>
            <span class="truss-leg-item"><span class="truss-leg-swatch comp"></span>Compression</span>
            <span class="truss-leg-item"><span class="truss-leg-swatch zero"></span>Zero</span>
            <span class="truss-leg-item" id="truss-leg-hinge" style="display:none"><span class="truss-leg-swatch hinge"></span>Internal Hinge</span>
          </div>
          <div class="truss-zoom-controls">
            <span class="truss-scroll-hint" id="truss-scroll-hint" style="display:none">Scroll &#8596;</span>
            <div class="segmented truss-zoom-seg" role="group" aria-label="Truss zoom">
              <button type="button" class="seg-btn" id="truss-zoom-fit" title="Fit entire truss on one screen without scrolling">Fit</button>
              <button type="button" class="seg-btn" id="truss-zoom-out" title="Zoom out">&minus;</button>
              <button type="button" class="seg-btn" id="truss-zoom-reset" title="Reset to 100% zoom"><span id="truss-zoom-lbl">100%</span></button>
              <button type="button" class="seg-btn" id="truss-zoom-in" title="Zoom in">+</button>
            </div>
          </div>
        </div>

        <!-- Inline Joint Rename Bar (opens when clicking any joint or joint label on the figure) -->
        <div class="truss-joint-rename-bar" id="truss-joint-rename-bar" style="display:none">
          <form class="truss-joint-rename-form" id="truss-joint-rename-form">
            <span class="truss-joint-rename-title">Rename Joint</span>
            <span class="truss-joint-rename-coords mono" id="truss-joint-rename-coords"></span>
            <input type="text" id="truss-joint-rename-inp" class="field-input mono truss-joint-rename-inp" maxlength="10" placeholder="e.g. A, B, J1" required />
            <div class="truss-joint-rename-actions">
              <button type="submit" class="btn btn-primary btn-sm">Save Name</button>
              <button type="button" class="btn btn-ghost btn-sm" id="truss-joint-rename-cancel">Cancel</button>
            </div>
          </form>
        </div>

        <!-- Horizontally Scrollable Spacious Truss Schematic Canvas -->
        <div class="truss-canvas-scroll" id="truss-view-canvas-wrap">
          <canvas id="truss-schematic-canvas" class="truss-canvas-main" title="Click any joint on the figure to rename it"></canvas>
        </div>
      </section>

      <!-- SECTION A: EDIT MODEL -->
      <section class="panel truss-card truss-section-pane active" id="truss-pane-model">
        <div class="truss-tab-bar-shell">
          <div class="truss-tab-bar" role="tablist" aria-label="Truss modeling tabs">
            <button type="button" class="tab-btn active" role="tab" data-truss-tab="members">Members</button>
            <button type="button" class="tab-btn" role="tab" data-truss-tab="joints">Joints</button>
            <button type="button" class="tab-btn" role="tab" data-truss-tab="supports">Supports</button>
            <button type="button" class="tab-btn" role="tab" data-truss-tab="loads">Loads</button>
            <button type="button" class="tab-btn" role="tab" data-truss-tab="hinges">Add Hinge</button>
            <button type="button" class="tab-btn" role="tab" data-truss-tab="material">Material</button>
          </div>
          <div class="truss-undo-group" role="group" aria-label="Edit tools">
            <button type="button" class="btn btn-ghost btn-sm truss-undo-btn truss-connect-btn" id="truss-connect-btn" aria-pressed="false" title="Click one joint then another on the diagram to create a member automatically" style="display:none">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="5" cy="19" r="3"></circle>
                <circle cx="19" cy="5" r="3"></circle>
                <line x1="7.2" y1="16.8" x2="16.8" y2="7.2"></line>
              </svg>
              <span id="truss-connect-lbl">Connect Joints</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm truss-undo-btn" id="truss-tools-toggle-btn" aria-expanded="false" title="Mirror Symmetry & Repeat Panel tools" style="display:none">
              <span>Tools</span>
              <span id="truss-tools-chev" aria-hidden="true">&#9662;</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm truss-undo-btn" id="truss-undo-btn" disabled title="Undo last edit (Ctrl+Z)">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="9 14 4 9 9 4"></polyline>
                <path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>
              </svg>
              <span>Undo</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm truss-undo-btn" id="truss-redo-btn" disabled title="Redo edit (Ctrl+Y)">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="15 14 20 9 15 4"></polyline>
                <path d="M4 20v-7a4 4 0 0 1 4-4h12"></path>
              </svg>
              <span>Redo</span>
            </button>
          </div>
        </div>

        <div class="panel-body">
          <!-- Members Tab (Primary Custom Builder: Coordinates | Length & Angle | Slope) -->
          <div id="truss-tab-members" class="truss-tab-pane active">
            <!-- Guided Empty-State (shown when custom truss is blank) -->
            <div class="truss-empty-guide" id="truss-empty-guide" style="display:none">
              <div class="truss-empty-guide-text">
                <strong>Quick Start</strong>
              </div>
              <div class="truss-empty-guide-actions">
                <button type="button" class="btn btn-ghost btn-sm" id="truss-seed-tri-btn">+ 1-Bay Triangle</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-seed-rect-btn">+ 1-Bay Truss Panel</button>
              </div>
            </div>

            <div class="truss-member-builder-top">
              <div class="segmented truss-member-mode-seg" role="group" aria-label="Member definition mode">
                <button type="button" class="seg-btn active" data-member-mode="coords">Coordinates (x, y)</button>
                <button type="button" class="seg-btn" data-member-mode="angle">Length &amp; Angle</button>
                <button type="button" class="seg-btn" data-member-mode="slope">Slope (Δx, Δy)</button>
              </div>
              <button type="button" class="truss-m-adv-toggle" id="truss-m-adv-toggle" aria-expanded="false">
                Label / Custom E, A &#9662;
              </button>
            </div>

            <form id="truss-member-form">
              <div class="truss-member-coord-grid">
                <div class="field-group">
                  <label class="field-label" for="truss-m-x1">Start x₁ (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" id="truss-m-x1" class="field-input mono" value="0" placeholder="0" required />
                </div>
                <div class="field-group">
                  <label class="field-label" for="truss-m-y1">Start y₁ (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" id="truss-m-y1" class="field-input mono" value="0" placeholder="0" required />
                </div>

                <!-- Mode 1: End Coordinates (x2, y2) -->
                <div class="field-group" data-mode-field="coords">
                  <label class="field-label" for="truss-m-x2">End x₂ (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" id="truss-m-x2" class="field-input mono" placeholder="e.g. 4" />
                </div>
                <div class="field-group" data-mode-field="coords">
                  <label class="field-label" for="truss-m-y2">End y₂ (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" id="truss-m-y2" class="field-input mono" placeholder="e.g. 0" />
                </div>

                <!-- Mode 2: Length & Angle -->
                <div class="field-group" data-mode-field="angle" style="display:none">
                  <label class="field-label" for="truss-m-len">Length L (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" min="0.001" id="truss-m-len" class="field-input mono" placeholder="e.g. 5" />
                </div>
                <div class="field-group" data-mode-field="angle" style="display:none">
                  <label class="field-label" for="truss-m-angle">Angle θ (°)</label>
                  <input type="number" step="any" id="truss-m-angle" class="field-input mono" placeholder="0° right, 90° up" />
                </div>

                <!-- Mode 3: Slope (Run dx, Rise dy) -->
                <div class="field-group" data-mode-field="slope" style="display:none">
                  <label class="field-label" for="truss-m-dx">Run Δx (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" id="truss-m-dx" class="field-input mono" placeholder="e.g. 4" />
                </div>
                <div class="field-group" data-mode-field="slope" style="display:none">
                  <label class="field-label" for="truss-m-dy">Rise Δy (<span class="truss-u-len">m</span>)</label>
                  <input type="number" step="any" id="truss-m-dy" class="field-input mono" placeholder="e.g. 3" />
                </div>

                <div class="truss-form-inline-btns">
                  <button type="submit" class="btn btn-primary btn-sm" id="truss-m-submit">+ Add Member</button>
                  <button type="button" class="btn btn-ghost btn-sm" id="truss-m-cancel" style="display:none">Cancel</button>
                </div>
              </div>

              <!-- Optional Label / Custom E / Custom A -->
              <div class="truss-m-adv-row" id="truss-m-adv-row" style="display:none">
                <div class="field-group">
                  <label class="field-label" for="truss-m-label">Label</label>
                  <input type="text" id="truss-m-label" class="field-input mono" placeholder="Auto (M1, M2...)" maxlength="10" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="truss-m-e">Custom E (<span class="truss-u-e">GPa</span>)</label>
                  <input type="number" step="any" min="0.01" id="truss-m-e" class="field-input mono" placeholder="Default" />
                </div>
                <div class="field-group">
                  <label class="field-label" for="truss-m-a">Custom A (<span class="truss-u-a">mm²</span>)</label>
                  <input type="number" step="any" min="0.01" id="truss-m-a" class="field-input mono" placeholder="Default" />
                </div>
              </div>
            </form>

            <!-- Live calculated endpoint, length, angle & slope preview (only shown when values entered) -->
            <div class="truss-member-preview mono" id="truss-m-live-preview" style="display:none"></div>

            <!-- Quick 1-tap existing joint picker -->
            <div class="truss-quick-joints-bar" id="truss-quick-joints-bar" style="display:none">
              <span class="truss-inline-lbl">Tap joint →</span>
              <div class="segmented truss-quick-fill-seg" role="group" aria-label="Target coordinate to fill">
                <button type="button" class="seg-btn active" data-quick-fill="start">Start</button>
                <button type="button" class="seg-btn" data-quick-fill="end">End</button>
              </div>
              <div class="truss-quick-joints-chips" id="truss-quick-joints-chips"></div>
            </div>

            <!-- Quick Geometry Helpers: Select Members, Repeat Selected & Mirror Symmetry -->
            <div class="truss-geom-helpers" id="truss-geom-helpers" style="display:none">
              <div class="truss-geom-row">
                <span class="truss-inline-lbl">Select Members:</span>
                <span class="truss-sel-count mono" id="truss-sel-count">0 selected</span>
                <button type="button" class="btn btn-ghost btn-sm truss-mini-act-btn" id="truss-sel-all-btn" title="Select all members">All</button>
                <button type="button" class="btn btn-ghost btn-sm truss-mini-act-btn" id="truss-sel-clear-btn" title="Clear member selection">Clear</button>
                <div class="truss-sel-chips" id="truss-sel-chips"></div>
              </div>

              <div class="truss-geom-row">
                <div class="truss-repeat-inline">
                  <label class="truss-inline-lbl" for="truss-repeat-dx">Repeat Δx:</label>
                  <input type="number" step="any" id="truss-repeat-dx" class="field-input mono truss-repeat-inp" placeholder="Auto" />
                  <label class="truss-inline-lbl" for="truss-repeat-dy">Δy:</label>
                  <input type="number" step="any" id="truss-repeat-dy" class="field-input mono truss-repeat-inp" placeholder="0" value="0" />
                  <label class="truss-inline-lbl" for="truss-repeat-copies">&times;</label>
                  <select id="truss-repeat-copies" class="select-control truss-repeat-sel" aria-label="Number of copies">
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                    <option value="5">5</option>
                    <option value="6">6</option>
                    <option value="7">7</option>
                    <option value="8">8</option>
                  </select>
                  <button type="button" class="btn btn-ghost btn-sm truss-helper-btn" id="truss-repeat-btn" title="Repeat only the selected members by (Δx, Δy)">
                    <span>&#8862; Repeat Selected</span>
                  </button>
                </div>

                <button type="button" class="btn btn-ghost btn-sm truss-helper-btn" id="truss-mirror-btn" aria-expanded="false" title="Choose a mirror line to mirror selected members in any direction">
                  <span>&#8644; Mirror Symmetry</span>
                </button>
              </div>

              <!-- Mirror Axis Chooser (shown after clicking Mirror Symmetry) -->
              <div class="truss-mirror-panel" id="truss-mirror-panel" style="display:none">
                <span class="truss-inline-lbl">Mirror:</span>
                <div class="segmented truss-mirror-seg" role="group" aria-label="Mirror axis type">
                  <button type="button" class="seg-btn active" data-mirror-axis="vertical">Vertical (x)</button>
                  <button type="button" class="seg-btn" data-mirror-axis="horizontal">Horizontal (y)</button>
                  <button type="button" class="seg-btn" data-mirror-axis="line">2-Point Line</button>
                </div>

                <div class="truss-mirror-inputs" id="truss-mirror-single-wrap">
                  <label class="truss-inline-lbl mono" id="truss-mirror-val-lbl" for="truss-mirror-val">x =</label>
                  <input type="number" step="any" id="truss-mirror-val" class="field-input mono truss-repeat-inp" value="0" />
                </div>

                <div class="truss-mirror-inputs" id="truss-mirror-line-wrap" style="display:none">
                  <span class="truss-inline-lbl mono">P1:</span>
                  <input type="number" step="any" id="truss-mirror-x1" class="field-input mono truss-mirror-pt-inp" placeholder="x1" />
                  <input type="number" step="any" id="truss-mirror-y1" class="field-input mono truss-mirror-pt-inp" placeholder="y1" />
                  <span class="truss-inline-lbl mono">P2:</span>
                  <input type="number" step="any" id="truss-mirror-x2" class="field-input mono truss-mirror-pt-inp" placeholder="x2" />
                  <input type="number" step="any" id="truss-mirror-y2" class="field-input mono truss-mirror-pt-inp" placeholder="y2" />
                </div>

                <span class="truss-mirror-hint" id="truss-mirror-hint">Tap any joint on diagram to set mirror</span>

                <div class="truss-mirror-actions">
                  <button type="button" class="btn btn-primary btn-sm" id="truss-mirror-apply-btn">Apply Mirror</button>
                  <button type="button" class="btn btn-ghost btn-sm" id="truss-mirror-cancel-btn">Cancel</button>
                </div>
              </div>
            </div>

            <div class="truss-inv-wrap">
              <table class="truss-mini-table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Joints</th>
                    <th class="num">Coordinates (<span class="truss-u-len">m</span>)</th>
                    <th class="num">L (<span class="truss-u-len">m</span>)</th>
                    <th class="num">Actions</th>
                  </tr>
                </thead>
                <tbody id="truss-members-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Joints Tab -->
          <div id="truss-tab-joints" class="truss-tab-pane">
            <form id="truss-joint-form" class="truss-form-inline">
              <div class="field-group">
                <label class="field-label" for="truss-j-label">ID</label>
                <input type="text" id="truss-j-label" class="field-input mono" placeholder="Auto" maxlength="10" />
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-j-x">x (<span class="truss-u-len">m</span>)</label>
                <input type="number" step="any" id="truss-j-x" class="field-input mono" required />
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-j-y">y (<span class="truss-u-len">m</span>)</label>
                <input type="number" step="any" id="truss-j-y" class="field-input mono" required />
              </div>
              <div class="truss-form-inline-btns">
                <button type="submit" class="btn btn-primary btn-sm" id="truss-j-submit">Add Joint</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-j-cancel" style="display:none">Cancel</button>
              </div>
            </form>
            <div class="truss-inv-wrap">
              <table class="truss-mini-table">
                <thead>
                  <tr>
                    <th>Joint</th>
                    <th class="num">x (<span class="truss-u-len">m</span>)</th>
                    <th class="num">y (<span class="truss-u-len">m</span>)</th>
                    <th class="num">Actions</th>
                  </tr>
                </thead>
                <tbody id="truss-joints-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Supports Tab -->
          <div id="truss-tab-supports" class="truss-tab-pane">
            <div class="truss-supports-toolbar">
              <button type="button" class="btn btn-ghost btn-sm" id="truss-auto-support-btn" title="Assign Pin to leftmost bottom joint and Horizontal Roller to rightmost bottom joint">Auto Pin &amp; Roller</button>
            </div>
            <form id="truss-support-form" class="truss-form-inline">
              <div class="field-group">
                <label class="field-label" for="truss-s-joint">Joint</label>
                <select id="truss-s-joint" class="select-control mono"></select>
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-s-type">Support Type</label>
                <select id="truss-s-type" class="select-control">
                  <option value="pin">Pin (Rx, Ry)</option>
                  <option value="roller_h">Horizontal Roller (Ry)</option>
                  <option value="roller_v">Vertical Roller (Rx)</option>
                </select>
              </div>
              <div class="truss-form-inline-btns">
                <button type="submit" class="btn btn-primary btn-sm" id="truss-s-submit">Assign Support</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-s-cancel" style="display:none">Cancel</button>
              </div>
            </form>
            <div class="truss-inv-wrap">
              <table class="truss-mini-table">
                <thead>
                  <tr>
                    <th>Joint</th>
                    <th>Restraint</th>
                    <th class="num">Actions</th>
                  </tr>
                </thead>
                <tbody id="truss-supports-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Loads Tab -->
          <div id="truss-tab-loads" class="truss-tab-pane">
            <form id="truss-load-form" class="truss-form-inline">
              <div class="field-group">
                <label class="field-label" for="truss-l-joint">Joint</label>
                <select id="truss-l-joint" class="select-control mono"></select>
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-l-fx">Fx (<span class="truss-u-force">kN</span>)</label>
                <input type="number" step="any" id="truss-l-fx" class="field-input mono" value="0" />
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-l-fy">Fy (<span class="truss-u-force">kN</span>)</label>
                <input type="number" step="any" id="truss-l-fy" class="field-input mono" value="-50" />
              </div>
              <div class="truss-form-inline-btns">
                <button type="submit" class="btn btn-primary btn-sm" id="truss-l-submit">Add Load</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-l-cancel" style="display:none">Cancel</button>
              </div>
            </form>
            <div class="truss-inv-wrap">
              <table class="truss-mini-table">
                <thead>
                  <tr>
                    <th>Joint</th>
                    <th class="num">Fx</th>
                    <th class="num">Fy</th>
                    <th class="num">Actions</th>
                  </tr>
                </thead>
                <tbody id="truss-loads-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Add Hinge Tab (Internal Hinge at Joint or Split Member) -->
          <div id="truss-tab-hinges" class="truss-tab-pane">
            <div class="truss-hinge-mode-bar">
              <div class="segmented" role="group" aria-label="Hinge insertion mode">
                <button type="button" class="seg-btn active" data-hinge-mode="joint">Assign at Existing Joint</button>
                <button type="button" class="seg-btn" data-hinge-mode="split">Insert Along Member (Split)</button>
              </div>
              <span class="truss-hinge-note">Zero-moment rotational release (∑M = 0) for compound &amp; 3-hinged trusses</span>
            </div>

            <!-- Mode 1: Assign Hinge at Existing Joint -->
            <form id="truss-hinge-joint-form" class="truss-form-inline">
              <div class="field-group">
                <label class="field-label" for="truss-h-joint">Joint</label>
                <select id="truss-h-joint" class="select-control mono"></select>
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-h-label">Hinge Tag</label>
                <input type="text" id="truss-h-label" class="field-input mono" placeholder="Auto (H1, H2...)" maxlength="10" />
              </div>
              <div class="truss-form-inline-btns">
                <button type="submit" class="btn btn-primary btn-sm" id="truss-h-submit">+ Assign Hinge</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-h-cancel" style="display:none">Cancel</button>
              </div>
            </form>

            <!-- Mode 2: Insert Hinge Along a Member (Split Member) -->
            <form id="truss-hinge-split-form" class="truss-hinge-split-form" style="display:none">
              <div class="truss-form-inline">
                <div class="field-group">
                  <label class="field-label" for="truss-h-member">Member to Split</label>
                  <select id="truss-h-member" class="select-control mono"></select>
                </div>
                <div class="field-group">
                  <label class="field-label">Position Input</label>
                  <div class="segmented truss-hinge-pos-seg" role="group" aria-label="Split position input type">
                    <button type="button" class="seg-btn active" data-hinge-pos="ratio">Ratio (0–1)</button>
                    <button type="button" class="seg-btn" data-hinge-pos="distance">Distance (<span class="truss-u-len">m</span>)</button>
                  </div>
                </div>
                <div class="field-group">
                  <label class="field-label" for="truss-h-pos" id="truss-h-pos-lbl">Ratio (0–1)</label>
                  <input type="number" step="any" min="0.001" id="truss-h-pos" class="field-input mono" value="0.5" placeholder="0.5" required />
                </div>
                <div class="field-group">
                  <label class="field-label" for="truss-h-split-label">Hinge Tag</label>
                  <input type="text" id="truss-h-split-label" class="field-input mono" placeholder="Auto (H1)" maxlength="10" />
                </div>
                <div class="truss-form-inline-btns">
                  <button type="submit" class="btn btn-primary btn-sm" id="truss-h-split-submit">Split &amp; Add Hinge</button>
                </div>
              </div>
              <div class="truss-hinge-preview mono" id="truss-h-split-preview" style="display:none"></div>
            </form>

            <!-- Inline Delete Confirmation Bar (offers Merge Members Back vs Keep Joint Only for split/collinear hinges) -->
            <div class="truss-hinge-delete-bar" id="truss-hinge-delete-bar" style="display:none">
              <span class="truss-hinge-delete-msg" id="truss-hinge-delete-msg"></span>
              <div class="truss-hinge-delete-actions">
                <button type="button" class="btn btn-primary btn-sm" id="truss-hinge-del-merge">Merge Members Back</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-hinge-del-keep">Keep Joint Only</button>
                <button type="button" class="btn btn-ghost btn-sm" id="truss-hinge-del-cancel">Cancel</button>
              </div>
            </div>

            <div class="truss-inv-wrap">
              <table class="truss-mini-table">
                <thead>
                  <tr>
                    <th>Hinge</th>
                    <th>Joint</th>
                    <th class="num">Coords (<span class="truss-u-len">m</span>)</th>
                    <th>Type</th>
                    <th class="num">Actions</th>
                  </tr>
                </thead>
                <tbody id="truss-hinges-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Material Tab -->
          <div id="truss-tab-material" class="truss-tab-pane">
            <div class="truss-material-grid">
              <div class="field-group">
                <label class="field-label" for="truss-default-e">
                  <span>Baseline Young's Modulus (E)</span>
                  <span class="field-unit mono" id="truss-unit-e">GPa</span>
                </label>
                <input type="number" step="any" min="0.01" id="truss-default-e" class="field-input mono" />
              </div>
              <div class="field-group">
                <label class="field-label" for="truss-default-a">
                  <span>Baseline Cross-Sectional Area (A)</span>
                  <span class="field-unit mono" id="truss-unit-a">mm²</span>
                </label>
                <input type="number" step="any" min="0.01" id="truss-default-a" class="field-input mono" />
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION B: INFLUENCE LINE DIAGRAM (ILD) -->
      <section class="panel truss-card truss-section-pane" id="truss-pane-ild">
        <div class="panel-header truss-ild-header">
          <div>
            <h2 class="panel-title">Influence Line Diagram</h2>
            <p class="panel-subtitle" id="truss-ild-subtitle" style="display:none"></p>
          </div>
          <div class="truss-ild-target-wrap">
            <label class="truss-inline-lbl" for="truss-ild-target">Response</label>
            <select id="truss-ild-target" class="select-control truss-ild-select"></select>
            <button type="button" class="btn btn-primary btn-sm" id="truss-ild-add-btn" title="Add this ILD to your multi-ILD PDF export list">+ Add ILD</button>
          </div>
        </div>

        <div class="truss-ild-controls">
          <div class="truss-ild-path-row">
            <div class="truss-ild-quick-btns">
              <button type="button" class="btn btn-ghost btn-sm truss-path-btn active" id="truss-path-bottom">Bottom Chord</button>
              <button type="button" class="btn btn-ghost btn-sm truss-path-btn" id="truss-path-top">Top Chord</button>
              <button type="button" class="btn btn-ghost btn-sm" id="truss-path-clear">Clear</button>
            </div>
            <div class="truss-joint-picker" id="truss-joint-picker" aria-label="Select loaded path joints"></div>
          </div>
        </div>

        <div class="truss-canvas-wrap truss-ild-canvas-wrap">
          <canvas id="truss-ild-canvas" class="truss-canvas-ild"></canvas>
        </div>

        <div class="truss-ild-footer">
          <div class="truss-ild-stats" id="truss-ild-stats"></div>
          <div class="truss-ild-probe mono" id="truss-ild-probe"></div>
        </div>

        <!-- Multi-ILD Export Queue -->
        <div class="truss-ild-queue-bar" id="truss-ild-queue-bar">
          <div class="truss-ild-queue-left">
            <span class="truss-inline-lbl">Added ILDs (<span id="truss-ild-queue-count">0</span>)</span>
            <div class="truss-ild-queue-chips" id="truss-ild-queue-chips"></div>
          </div>
          <div class="truss-ild-queue-actions">
            <button type="button" class="btn btn-ghost btn-sm" id="truss-ild-queue-clear" style="display:none">Clear All</button>
            <button type="button" class="btn btn-primary btn-sm" id="truss-ild-export-all-btn">Export ILDs PDF</button>
          </div>
        </div>
      </section>

      <!-- SECTION C: RESULTS (Member Forces | Reactions | Displacements | Step-by-Step | Joint FBD) -->
      <section class="panel truss-card truss-section-pane" id="truss-pane-results">
        <div class="panel-header truss-results-header">
          <div class="truss-results-summary mono" id="truss-results-summary"></div>
          <div class="segmented truss-res-seg" role="group" aria-label="Select results view">
            <button type="button" class="seg-btn active" data-truss-res-tab="members">Member Forces</button>
            <button type="button" class="seg-btn" data-truss-res-tab="reactions">Reactions</button>
            <button type="button" class="seg-btn" data-truss-res-tab="displacements">Displacements</button>
            <button type="button" class="seg-btn" data-truss-res-tab="handcalc">Step-by-Step</button>
            <button type="button" class="seg-btn" data-truss-res-tab="fbd">Joint FBD</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="truss-res-block" data-res-block="members">
            <div class="truss-table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Joints</th>
                    <th class="num">Length (<span class="truss-u-len">m</span>)</th>
                    <th class="num">Axial N (<span class="truss-u-force">kN</span>)</th>
                    <th>From &rarr; To</th>
                    <th>State</th>
                    <th class="num">Stress σ (<span class="truss-u-stress">MPa</span>)</th>
                    <th class="num">ΔL (<span class="truss-u-disp">mm</span>)</th>
                  </tr>
                </thead>
                <tbody id="truss-res-members-tbody"></tbody>
              </table>
            </div>
          </div>

          <div class="truss-res-block" data-res-block="reactions" style="display:none">
            <div class="truss-table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Joint</th>
                    <th>Support</th>
                    <th class="num">Coords (<span class="truss-u-len">m</span>)</th>
                    <th class="num">Rx (<span class="truss-u-force">kN</span>)</th>
                    <th class="num">Ry (<span class="truss-u-force">kN</span>)</th>
                    <th class="num">FBD</th>
                  </tr>
                </thead>
                <tbody id="truss-res-reactions-tbody"></tbody>
              </table>
            </div>
          </div>

          <div class="truss-res-block" data-res-block="displacements" style="display:none">
            <div class="truss-table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Joint</th>
                    <th class="num">Coords (<span class="truss-u-len">m</span>)</th>
                    <th class="num">ux (<span class="truss-u-disp">mm</span>)</th>
                    <th class="num">uy (<span class="truss-u-disp">mm</span>)</th>
                    <th class="num">|u| (<span class="truss-u-disp">mm</span>)</th>
                    <th class="num">FBD</th>
                  </tr>
                </thead>
                <tbody id="truss-res-disp-tbody"></tbody>
              </table>
            </div>
          </div>

          <!-- Step-by-Step Hand Calculation Solver (Exam & Homework Mode) -->
          <div class="truss-res-block" data-res-block="handcalc" style="display:none">
            <div class="truss-hc-top">
              <div class="truss-hc-top-text">
                <strong>Step-by-Step Hand Calculation</strong>
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="truss-hc-export-pdf-btn">Export Steps PDF</button>
            </div>
            <div class="truss-hc-list" id="truss-hc-list"></div>
          </div>

          <!-- Interactive Joint Free-Body Diagram (FBD) Inspector -->
          <div class="truss-res-block" data-res-block="fbd" style="display:none">
            <div class="truss-fbd-picker-row">
              <span class="truss-inline-lbl">Inspect Joint:</span>
              <div class="truss-fbd-chips" id="truss-fbd-chips"></div>
            </div>
            <div class="truss-fbd-grid">
              <div class="truss-fbd-canvas-box">
                <canvas id="truss-fbd-canvas" class="truss-fbd-canvas"></canvas>
              </div>
              <div class="truss-fbd-table-box">
                <div class="truss-table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Vector</th>
                        <th>Dir / State</th>
                        <th class="num">θ (°)</th>
                        <th class="num">cos θ</th>
                        <th class="num">sin θ</th>
                        <th class="num">Fx (<span class="truss-u-force">kN</span>)</th>
                        <th class="num">Fy (<span class="truss-u-force">kN</span>)</th>
                      </tr>
                    </thead>
                    <tbody id="truss-fbd-tbody"></tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  private setActiveSection(sec: WorkspaceSection): void {
    this.activeSection = sec;
    if (sec !== 'ild') this.stopMovingLoadAnim();
    this.root.querySelectorAll<HTMLElement>('.truss-section-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `truss-pane-${sec}`);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-truss-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.trussNav === sec);
    });
    if (sec === 'ild' || (sec === 'results' && this.activeResultsTab === 'fbd')) {
      requestAnimationFrame(() => this.renderCanvases());
    }
  }

  private setActiveResultsTab(tab: ResultsTab): void {
    this.activeResultsTab = tab;
    this.root.querySelectorAll('[data-truss-res-tab]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.trussResTab === tab);
    });
    this.root.querySelectorAll<HTMLElement>('[data-res-block]').forEach((blk) => {
      blk.style.display = blk.dataset.resBlock === tab ? 'block' : 'none';
    });
    if (tab === 'fbd') {
      requestAnimationFrame(() => this.renderJointFbdInspector());
    }
  }

  private inspectJointFbd(jointId: number): void {
    this.selectedFbdJointId = jointId;
    this.setActiveSection('results');
    this.setActiveResultsTab('fbd');
    this.renderJointFbdInspector();
  }

  private setActiveTab(tab: ModelingTab): void {
    this.activeTab = tab;
    this.root.querySelectorAll('[data-truss-tab]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.trussTab === tab);
    });
    this.root.querySelectorAll('.truss-tab-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `truss-tab-${tab}`);
    });
  }

  public startCustomBuild(): void {
    this.loadPreset('custom', false);
    this.setActiveSection('model');
    this.setActiveTab('members');
    this.memberInputMode = 'coords';
    this.syncMemberInputModeUI();
    const x1Inp = this.root.querySelector<HTMLInputElement>('#truss-m-x1');
    const y1Inp = this.root.querySelector<HTMLInputElement>('#truss-m-y1');
    const x2Inp = this.root.querySelector<HTMLInputElement>('#truss-m-x2');
    const y2Inp = this.root.querySelector<HTMLInputElement>('#truss-m-y2');
    if (x1Inp) x1Inp.value = '0';
    if (y1Inp) y1Inp.value = '0';
    if (x2Inp) x2Inp.value = '';
    if (y2Inp) y2Inp.value = '';
    this.updateMemberLivePreview();
    if (x2Inp) x2Inp.focus();
    window.__structBeamBridge?.showToast('Custom Truss ready — add members by (x, y) coordinates');
  }

  private findJointAt(x: number, y: number): TrussJoint | undefined {
    return this.state.joints.find((j) => Math.hypot(j.x - x, j.y - y) <= 1e-4);
  }

  private findOrCreateJoint(x: number, y: number): TrussJoint {
    const existing = this.findJointAt(x, y);
    if (existing) return existing;
    const id = this.state.nextJointId++;
    const created: TrussJoint = {
      id,
      label: `J${id}`,
      x: cleanNum(x, 4),
      y: cleanNum(y, 4),
    };
    this.state.joints.push(created);
    return created;
  }

  private resolveMemberEndpoints(): {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    dx: number;
    dy: number;
    length: number;
    angleDeg: number;
  } | null {
    const x1 = parseFloat((this.root.querySelector('#truss-m-x1') as HTMLInputElement | null)?.value ?? '');
    const y1 = parseFloat((this.root.querySelector('#truss-m-y1') as HTMLInputElement | null)?.value ?? '');
    if (!Number.isFinite(x1) || !Number.isFinite(y1)) return null;

    let x2 = NaN;
    let y2 = NaN;
    if (this.memberInputMode === 'coords') {
      x2 = parseFloat((this.root.querySelector('#truss-m-x2') as HTMLInputElement | null)?.value ?? '');
      y2 = parseFloat((this.root.querySelector('#truss-m-y2') as HTMLInputElement | null)?.value ?? '');
    } else if (this.memberInputMode === 'angle') {
      const len = parseFloat((this.root.querySelector('#truss-m-len') as HTMLInputElement | null)?.value ?? '');
      const deg = parseFloat((this.root.querySelector('#truss-m-angle') as HTMLInputElement | null)?.value ?? '');
      if (!Number.isFinite(len) || !Number.isFinite(deg) || len <= 0) return null;
      const rad = (deg * Math.PI) / 180;
      x2 = cleanNum(x1 + len * Math.cos(rad), 4);
      y2 = cleanNum(y1 + len * Math.sin(rad), 4);
    } else {
      const dxIn = parseFloat((this.root.querySelector('#truss-m-dx') as HTMLInputElement | null)?.value ?? '');
      const dyIn = parseFloat((this.root.querySelector('#truss-m-dy') as HTMLInputElement | null)?.value ?? '');
      if (!Number.isFinite(dxIn) || !Number.isFinite(dyIn)) return null;
      x2 = cleanNum(x1 + dxIn, 4);
      y2 = cleanNum(y1 + dyIn, 4);
    }

    if (!Number.isFinite(x2) || !Number.isFinite(y2)) return null;
    const cx1 = cleanNum(x1, 4);
    const cy1 = cleanNum(y1, 4);
    const cx2 = cleanNum(x2, 4);
    const cy2 = cleanNum(y2, 4);
    const dx = cleanNum(cx2 - cx1, 4);
    const dy = cleanNum(cy2 - cy1, 4);
    const length = Math.hypot(dx, dy);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { x1: cx1, y1: cy1, x2: cx2, y2: cy2, dx, dy, length, angleDeg };
  }

  private syncMemberInputModeUI(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-member-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.memberMode === this.memberInputMode);
    });
    this.root.querySelectorAll<HTMLElement>('[data-mode-field]').forEach((fld) => {
      fld.style.display = fld.dataset.modeField === this.memberInputMode ? '' : 'none';
    });
    this.updateMemberLivePreview();
  }

  private updateMemberLivePreview(): void {
    const el = this.root.querySelector<HTMLElement>('#truss-m-live-preview');
    if (!el) return;
    const u = TRUSS_UNITS[this.unitSystem];
    const resolved = this.resolveMemberEndpoints();
    if (!resolved) {
      el.classList.remove('warn');
      el.style.display = 'none';
      el.textContent = '';
      return;
    }

    el.style.display = '';
    if (resolved.length <= 1e-4) {
      el.classList.add('warn');
      el.textContent = 'Start and End coordinates are identical.';
      return;
    }

    el.classList.remove('warn');
    const j1 = this.findJointAt(resolved.x1, resolved.y1);
    const j2 = this.findJointAt(resolved.x2, resolved.y2);
    const j1Tag = j1 ? j1.label : 'New';
    const j2Tag = j2 ? j2.label : 'New';
    const fmtC = (v: number) => fmtVal(v, 2).replace(/\.00$/, '');
    el.innerHTML = `
      <span><strong>${escHtml(j1Tag)}</strong> (${fmtC(resolved.x1)}, ${fmtC(resolved.y1)}) &rarr; <strong>${escHtml(j2Tag)}</strong> (${fmtC(resolved.x2)}, ${fmtC(resolved.y2)})</span>
      <span>L = <strong>${fmtVal(resolved.length, 2)} ${escHtml(u.len)}</strong> · θ = <strong>${fmtVal(resolved.angleDeg, 1)}°</strong></span>
    `;
  }

  private renderQuickJointChips(): void {
    const bar = this.root.querySelector<HTMLElement>('#truss-quick-joints-bar');
    const chips = this.root.querySelector<HTMLElement>('#truss-quick-joints-chips');
    if (!bar || !chips) return;

    if (this.state.joints.length === 0) {
      bar.style.display = 'none';
      chips.innerHTML = '';
      return;
    }

    bar.style.display = 'flex';
    const sorted = [...this.state.joints].sort((a, b) => a.x - b.x || a.y - b.y);
    const fmtC = (v: number) => fmtVal(v, 2).replace(/\.00$/, '');
    chips.innerHTML = sorted
      .map(
        (j) =>
          `<button type="button" class="truss-quick-joint-chip mono" data-qjoint="${j.id}"><strong>${escHtml(j.label)}</strong><span>(${fmtC(j.x)}, ${fmtC(j.y)})</span></button>`
      )
      .join('');

    chips.querySelectorAll<HTMLButtonElement>('[data-qjoint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const jid = Number(btn.dataset.qjoint);
        const j = this.state.joints.find((item) => item.id === jid);
        if (!j) return;
        if (this.quickFillTarget === 'start') {
          const x1 = this.root.querySelector<HTMLInputElement>('#truss-m-x1');
          const y1 = this.root.querySelector<HTMLInputElement>('#truss-m-y1');
          if (x1) x1.value = String(j.x);
          if (y1) y1.value = String(j.y);
        } else {
          if (this.memberInputMode !== 'coords') {
            this.memberInputMode = 'coords';
            this.syncMemberInputModeUI();
          }
          const x2 = this.root.querySelector<HTMLInputElement>('#truss-m-x2');
          const y2 = this.root.querySelector<HTMLInputElement>('#truss-m-y2');
          if (x2) x2.value = String(j.x);
          if (y2) y2.value = String(j.y);
        }
        this.updateMemberLivePreview();
      });
    });
  }

  private autoAssignPinAndRoller(): void {
    if (this.state.joints.length < 2) {
      window.__structBeamBridge?.showToast('Add at least one member first');
      return;
    }
    const yMin = Math.min(...this.state.joints.map((j) => j.y));
    const yMax = Math.max(...this.state.joints.map((j) => j.y));
    const tol = Math.max(0.15, (yMax - yMin) * 0.08);
    const bottom = this.state.joints
      .filter((j) => j.y <= yMin + tol)
      .sort((a, b) => a.x - b.x || a.y - b.y);

    const left = bottom[0] || this.state.joints[0];
    const right =
      bottom.length >= 2
        ? bottom[bottom.length - 1]
        : [...this.state.joints].sort((a, b) => b.x - a.x)[0];

    if (!left || !right || left.id === right.id) {
      window.__structBeamBridge?.showToast('Need two distinct joints for Pin & Roller');
      return;
    }

    const assign = (jointId: number, type: SupportType) => {
      const existing = this.state.supports.find((s) => s.jointId === jointId);
      if (existing) existing.type = type;
      else this.state.supports.push({ id: this.state.nextSupportId++, jointId, type });
    };
    assign(left.id, 'pin');
    assign(right.id, 'roller_h');
    this.recomputeAndRender();
    window.__structBeamBridge?.showToast(`Assigned Pin (${left.label}) & Roller (${right.label})`);
  }

  private bindStaticEvents(): void {
    // Project dropdown controls (hosted in unified topbar #project-menu-popover)
    const presetSel = document.getElementById('truss-preset-select') as HTMLSelectElement | null;
    if (presetSel) {
      presetSel.value = this.state.presetKey;
      presetSel.addEventListener('change', () => {
        if (presetSel.value === 'custom') {
          this.startCustomBuild();
        } else {
          this.loadPreset(presetSel.value);
        }
      });
    }

    document.getElementById('truss-custom-btn')?.addEventListener('click', () => {
      this.startCustomBuild();
    });

    // Save current truss offline
    document.getElementById('truss-save-btn')?.addEventListener('click', () => {
      this.saveCurrentTruss();
    });

    // Toggle Saved Trusses tray
    document.getElementById('truss-saved-toggle-btn')?.addEventListener('click', () => {
      this.savedTrayOpen = !this.savedTrayOpen;
      this.syncSavedTrayVisibility();
    });

    document.getElementById('truss-reset-btn')?.addEventListener('click', () => {
      const key = this.state.presetKey || 'custom';
      if (key === 'custom') this.startCustomBuild();
      else this.loadPreset(key);
    });

    // Display options drawer toggle (keeps figure super clean!)
    const dispBtn = this.root.querySelector<HTMLButtonElement>('#truss-display-toggle-btn')!;
    const dispDrawer = this.root.querySelector<HTMLElement>('#truss-display-drawer')!;
    dispBtn.addEventListener('click', () => {
      this.displayMenuOpen = !this.displayMenuOpen;
      dispDrawer.style.display = this.displayMenuOpen ? 'flex' : 'none';
      dispBtn.setAttribute('aria-expanded', this.displayMenuOpen ? 'true' : 'false');
    });

    // Zoom controls for the scrollable truss figure (Fit + 20%..200%)
    const setZoom = (next: number) => {
      this.trussFitScreen = false;
      this.trussZoom = Math.max(0.2, Math.min(2.0, Math.round(next * 100) / 100));
      this.syncZoomButtonsUI();
      this.renderCanvases();
    };
    this.root.querySelector('#truss-zoom-fit')!.addEventListener('click', () => {
      this.trussFitScreen = true;
      this.syncZoomButtonsUI();
      this.renderCanvases();
    });
    this.root.querySelector('#truss-zoom-out')!.addEventListener('click', () => {
      const base = this.trussFitScreen ? this.lastFitZoom : this.trussZoom;
      setZoom(base - 0.15);
    });
    this.root.querySelector('#truss-zoom-reset')!.addEventListener('click', () => setZoom(1.0));
    this.root.querySelector('#truss-zoom-in')!.addEventListener('click', () => {
      const base = this.trussFitScreen ? this.lastFitZoom : this.trussZoom;
      setZoom(base + 0.15);
    });

    // Modeling tabs
    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setActiveTab(btn.dataset.trussTab as ModelingTab);
      });
    });

    // Undo / Redo buttons & keyboard shortcuts
    this.root.querySelector('#truss-undo-btn')?.addEventListener('click', () => this.undoTruss());
    this.root.querySelector('#truss-redo-btn')?.addEventListener('click', () => this.redoTruss());
    window.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (window.__structBeamBridge?.getActiveMode() !== 'truss') return;
      const tgt = ev.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT')) {
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
        const key = ev.key.toLowerCase();
        if (key === 'z' && !ev.shiftKey) {
          ev.preventDefault();
          this.undoTruss();
        } else if (key === 'y' || (key === 'z' && ev.shiftKey)) {
          ev.preventDefault();
          this.redoTruss();
        }
      } else if (ev.key === 'Escape' && this.connectMode) {
        if (this.connectStartJointId !== null) {
          this.connectStartJointId = null;
          this.connectCursorPx = null;
        } else {
          this.connectMode = false;
        }
        this.syncGeometryHelpersUI();
        this.renderCanvases();
      }
    });

    // Guided empty-state 1-click starter bays
    this.root.querySelector('#truss-seed-tri-btn')?.addEventListener('click', () => {
      this.seedStarterBay('triangle');
    });
    this.root.querySelector('#truss-seed-rect-btn')?.addEventListener('click', () => {
      this.seedStarterBay('panel');
    });

    // Interactive Connect Joints (Click Joint → Joint to add member instantly)
    this.root.querySelector('#truss-connect-btn')?.addEventListener('click', () => {
      this.connectMode = !this.connectMode;
      this.connectStartJointId = null;
      this.connectCursorPx = null;
      if (this.connectMode) {
        this.mirrorModeOpen = false;
        this.closeJointRenameBar();
        window.__structBeamBridge?.showToast('Connect mode ON — click one joint, then another to create a member');
      }
      this.syncGeometryHelpersUI();
      this.renderCanvases();
    });

    // Quick Geometry Tools toggle (Select Members, Repeat Selected & Mirror Symmetry)
    const toolsToggleBtn = this.root.querySelector<HTMLButtonElement>('#truss-tools-toggle-btn');
    const toolsChev = this.root.querySelector<HTMLElement>('#truss-tools-chev');
    toolsToggleBtn?.addEventListener('click', () => {
      this.geomToolsOpen = !this.geomToolsOpen;
      if (!this.geomToolsOpen) {
        this.mirrorModeOpen = false;
        this.hoveredMemberId = null;
      }
      toolsToggleBtn.setAttribute('aria-expanded', this.geomToolsOpen ? 'true' : 'false');
      if (toolsChev) toolsChev.innerHTML = this.geomToolsOpen ? '&#9652;' : '&#9662;';
      this.syncGeometryHelpersUI();
      this.renderCanvases();
    });

    // Quick Geometry Helpers: Selection, Repeat Selected & Mirror Symmetry with custom Mirror Axis
    this.root.querySelector('#truss-sel-all-btn')?.addEventListener('click', () => {
      this.state.members.forEach((m) => this.selectedHelperMemberIds.add(m.id));
      this.syncGeometryHelpersUI();
      this.renderCanvases();
    });
    this.root.querySelector('#truss-sel-clear-btn')?.addEventListener('click', () => {
      this.selectedHelperMemberIds.clear();
      this.mirrorModeOpen = false;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
    });

    this.root.querySelector('#truss-mirror-btn')?.addEventListener('click', () => {
      this.toggleMirrorAxisPanel();
    });
    this.root.querySelector('#truss-mirror-apply-btn')?.addEventListener('click', () => {
      this.applyMirrorSymmetry();
    });
    this.root.querySelector('#truss-mirror-cancel-btn')?.addEventListener('click', () => {
      this.mirrorModeOpen = false;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-mirror-axis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextType = btn.dataset.mirrorAxis as 'vertical' | 'horizontal' | 'line';
        this.setMirrorAxisType(nextType);
      });
    });

    const mirrorValInp = this.root.querySelector<HTMLInputElement>('#truss-mirror-val');
    mirrorValInp?.addEventListener('input', () => {
      const v = parseFloat(mirrorValInp.value);
      if (Number.isFinite(v)) {
        this.mirrorAxisVal = v;
        this.renderCanvases();
      }
    });

    const syncMirrorLineInputs = () => {
      const x1 = parseFloat(this.root.querySelector<HTMLInputElement>('#truss-mirror-x1')?.value ?? '');
      const y1 = parseFloat(this.root.querySelector<HTMLInputElement>('#truss-mirror-y1')?.value ?? '');
      const x2 = parseFloat(this.root.querySelector<HTMLInputElement>('#truss-mirror-x2')?.value ?? '');
      const y2 = parseFloat(this.root.querySelector<HTMLInputElement>('#truss-mirror-y2')?.value ?? '');
      if (Number.isFinite(x1) && Number.isFinite(y1)) this.mirrorP1 = { x: x1, y: y1 };
      if (Number.isFinite(x2) && Number.isFinite(y2)) this.mirrorP2 = { x: x2, y: y2 };
      this.renderCanvases();
    };
    ['#truss-mirror-x1', '#truss-mirror-y1', '#truss-mirror-x2', '#truss-mirror-y2'].forEach((sel) => {
      this.root.querySelector<HTMLInputElement>(sel)?.addEventListener('input', syncMirrorLineInputs);
    });

    this.root.querySelector('#truss-repeat-btn')?.addEventListener('click', () => {
      this.repeatTrussPanel();
    });

    // Moving Load Envelope (Truss ILD)
    const mlToggleBtn = this.root.querySelector<HTMLButtonElement>('#truss-ml-toggle-btn');
    const mlBody = this.root.querySelector<HTMLElement>('#truss-ml-body');
    const mlChev = this.root.querySelector<HTMLElement>('#truss-ml-chev');
    mlToggleBtn?.addEventListener('click', () => {
      this.movingLoadOpen = !this.movingLoadOpen;
      if (mlBody) mlBody.style.display = this.movingLoadOpen ? 'flex' : 'none';
      mlToggleBtn.setAttribute('aria-expanded', this.movingLoadOpen ? 'true' : 'false');
      if (mlChev) mlChev.innerHTML = this.movingLoadOpen ? '&#9652;' : '&#9662;';
      if (!this.movingLoadOpen) {
        this.stopMovingLoadAnim();
        this.movingActiveEval = null;
        this.renderCanvases();
      } else {
        this.recomputeMovingLoadEnvelope();
        if (this.ildResult && this.ildResult.valid) {
          this.startMovingLoadAnim();
        }
      }
    });

    const mlPresetSel = this.root.querySelector<HTMLSelectElement>('#truss-ml-preset');
    mlPresetSel?.addEventListener('change', () => {
      this.movingPresetKey = mlPresetSel.value;
      this.movingAxleRows = getPresetRowsForUnit(this.movingPresetKey, this.unitSystem);
      this.stopMovingLoadAnim();
      this.renderMovingLoadAxlesList();
      this.recomputeMovingLoadEnvelope();
      if (this.movingLoadOpen && this.ildResult && this.ildResult.valid) {
        this.startMovingLoadAnim();
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-ml-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.movingDirection = btn.dataset.trussMlDir as MovingLoadDirection;
        this.root.querySelectorAll('[data-truss-ml-dir]').forEach((b) => {
          b.classList.toggle('active', (b as HTMLElement).dataset.trussMlDir === this.movingDirection);
        });
        this.stopMovingLoadAnim();
        this.recomputeMovingLoadEnvelope();
      });
    });

    this.root.querySelector('#truss-ml-add-axle')?.addEventListener('click', () => {
      const defLoad = this.unitSystem === 'US' ? 20 : 80;
      const defSpace = this.unitSystem === 'US' ? 12 : 4;
      this.movingAxleRows.push({
        load: defLoad,
        spacing: this.movingAxleRows.length === 0 ? 0 : defSpace,
      });
      this.stopMovingLoadAnim();
      this.renderMovingLoadAxlesList();
      this.recomputeMovingLoadEnvelope();
    });

    this.root.querySelector('#truss-ml-play-btn')?.addEventListener('click', () => {
      if (this.movingPlaying) this.stopMovingLoadAnim();
      else this.startMovingLoadAnim();
    });

    const mlSlider = this.root.querySelector<HTMLInputElement>('#truss-ml-slider');
    mlSlider?.addEventListener('input', () => {
      this.stopMovingLoadAnim();
      const val = parseFloat(mlSlider.value);
      if (Number.isFinite(val)) {
        this.setMovingLoadPosition(val, this.movingPlayDir);
      }
    });

    // Step-by-Step PDF Export
    this.root.querySelector('#truss-hc-export-pdf-btn')?.addEventListener('click', () => {
      this.openPdfPreview({
        schematic: true,
        reactions: false,
        members: false,
        displacements: false,
        ild: false,
        handCalc: true,
      });
    });

    // Results single-table switcher
    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-res-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setActiveResultsTab(btn.dataset.trussResTab as ResultsTab);
      });
    });

    // Baseline material inputs
    const defE = this.root.querySelector<HTMLInputElement>('#truss-default-e')!;
    const defA = this.root.querySelector<HTMLInputElement>('#truss-default-a')!;
    defE.addEventListener('input', () => {
      const v = parseFloat(defE.value);
      if (Number.isFinite(v) && v > 0) {
        this.state.defaultE = v;
        this.recomputeAndRender();
      }
    });
    defA.addEventListener('input', () => {
      const v = parseFloat(defA.value);
      if (Number.isFinite(v) && v > 0) {
        this.state.defaultA = v;
        this.recomputeAndRender();
      }
    });

    // Joint form
    this.root.querySelector<HTMLFormElement>('#truss-joint-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const lblInp = this.root.querySelector<HTMLInputElement>('#truss-j-label')!;
      const xInp = this.root.querySelector<HTMLInputElement>('#truss-j-x')!;
      const yInp = this.root.querySelector<HTMLInputElement>('#truss-j-y')!;
      const x = parseFloat(xInp.value);
      const y = parseFloat(yInp.value);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      if (this.editingJointId !== null) {
        const j = this.state.joints.find((item) => item.id === this.editingJointId);
        if (j) {
          j.label = lblInp.value.trim() || j.label;
          j.x = cleanNum(x, 4);
          j.y = cleanNum(y, 4);
        }
        this.editingJointId = null;
      } else {
        const id = this.state.nextJointId++;
        const label = lblInp.value.trim() || `J${id}`;
        this.state.joints.push({ id, label, x: cleanNum(x, 4), y: cleanNum(y, 4) });
      }
      this.resetJointForm();
      this.recomputeAndRender();
    });
    this.root.querySelector('#truss-j-cancel')!.addEventListener('click', () => {
      this.editingJointId = null;
      this.resetJointForm();
    });

    // Member input mode segmented switcher (Coordinates | Length & Angle | Slope)
    this.root.querySelectorAll<HTMLButtonElement>('[data-member-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.memberInputMode = btn.dataset.memberMode as MemberInputMode;
        this.syncMemberInputModeUI();
      });
    });

    // Quick joint fill target (Start vs End)
    this.root.querySelectorAll<HTMLButtonElement>('[data-quick-fill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.quickFillTarget = (btn.dataset.quickFill as 'start' | 'end') || 'start';
        this.root.querySelectorAll<HTMLButtonElement>('[data-quick-fill]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    // Optional Label / Custom E, A drawer toggle
    const advToggle = this.root.querySelector<HTMLButtonElement>('#truss-m-adv-toggle')!;
    const advRow = this.root.querySelector<HTMLElement>('#truss-m-adv-row')!;
    advToggle.addEventListener('click', () => {
      this.memberAdvOpen = !this.memberAdvOpen;
      advRow.style.display = this.memberAdvOpen ? 'grid' : 'none';
      advToggle.setAttribute('aria-expanded', this.memberAdvOpen ? 'true' : 'false');
    });

    // Live preview updates as user types coordinates, angle, or slope
    ['#truss-m-x1', '#truss-m-y1', '#truss-m-x2', '#truss-m-y2', '#truss-m-len', '#truss-m-angle', '#truss-m-dx', '#truss-m-dy'].forEach(
      (sel) => {
        this.root.querySelector<HTMLInputElement>(sel)?.addEventListener('input', () => {
          this.updateMemberLivePreview();
        });
      }
    );

    // Member form (adds/updates member directly by coordinates, length+angle, or slope)
    this.root.querySelector<HTMLFormElement>('#truss-member-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const resolved = this.resolveMemberEndpoints();
      if (!resolved) {
        window.__structBeamBridge?.showToast('Enter valid start and end values');
        return;
      }
      if (resolved.length <= 1e-4) {
        window.__structBeamBridge?.showToast('Start and End points must be distinct');
        return;
      }

      const lblInp = this.root.querySelector<HTMLInputElement>('#truss-m-label')!;
      const eInp = this.root.querySelector<HTMLInputElement>('#truss-m-e')!;
      const aInp = this.root.querySelector<HTMLInputElement>('#truss-m-a')!;
      const cE = eInp.value.trim() ? parseFloat(eInp.value) : null;
      const cA = aInp.value.trim() ? parseFloat(aInp.value) : null;

      // Check duplicate before creating any orphan joints
      const existingStart = this.findJointAt(resolved.x1, resolved.y1);
      const existingEnd = this.findJointAt(resolved.x2, resolved.y2);
      if (existingStart && existingEnd) {
        const dup = this.state.members.some(
          (m) =>
            m.id !== this.editingMemberId &&
            ((m.startId === existingStart.id && m.endId === existingEnd.id) ||
              (m.startId === existingEnd.id && m.endId === existingStart.id))
        );
        if (dup) {
          window.__structBeamBridge?.showToast('A member already connects those coordinates');
          return;
        }
      }

      const startJoint = this.findOrCreateJoint(resolved.x1, resolved.y1);
      const endJoint = this.findOrCreateJoint(resolved.x2, resolved.y2);
      const wasEditing = this.editingMemberId !== null;

      if (this.editingMemberId !== null) {
        const m = this.state.members.find((item) => item.id === this.editingMemberId);
        if (m) {
          m.startId = startJoint.id;
          m.endId = endJoint.id;
          m.label = lblInp.value.trim() || m.label;
          m.customE = cE && cE > 0 ? cE : null;
          m.customA = cA && cA > 0 ? cA : null;
        }
        this.editingMemberId = null;
      } else {
        const id = this.state.nextMemberId++;
        const label = lblInp.value.trim() || `M${id}`;
        this.state.members.push({
          id,
          label,
          startId: startJoint.id,
          endId: endJoint.id,
          customE: cE && cE > 0 ? cE : null,
          customA: cA && cA > 0 ? cA : null,
        });
      }

      this.resetMemberForm();
      // Auto-chain Start (x1, y1) to the previous End (x2, y2) for fast sequential building
      if (!wasEditing) {
        const x1Inp = this.root.querySelector<HTMLInputElement>('#truss-m-x1');
        const y1Inp = this.root.querySelector<HTMLInputElement>('#truss-m-y1');
        if (x1Inp) x1Inp.value = String(resolved.x2);
        if (y1Inp) y1Inp.value = String(resolved.y2);
        const focusTarget =
          this.memberInputMode === 'coords'
            ? '#truss-m-x2'
            : this.memberInputMode === 'angle'
              ? '#truss-m-len'
              : '#truss-m-dx';
        this.root.querySelector<HTMLInputElement>(focusTarget)?.focus();
      }
      this.recomputeAndRender();
    });
    this.root.querySelector('#truss-m-cancel')!.addEventListener('click', () => {
      this.editingMemberId = null;
      this.resetMemberForm();
    });

    // Auto Pin & Roller helper in Supports tab
    this.root.querySelector('#truss-auto-support-btn')!.addEventListener('click', () => {
      this.autoAssignPinAndRoller();
    });

    // Support form
    this.root.querySelector<HTMLFormElement>('#truss-support-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const jSel = this.root.querySelector<HTMLSelectElement>('#truss-s-joint')!;
      const tSel = this.root.querySelector<HTMLSelectElement>('#truss-s-type')!;
      const jointId = Number(jSel.value);
      const type = tSel.value as SupportType;
      if (!Number.isFinite(jointId)) return;

      if (this.editingSupportId !== null) {
        const s = this.state.supports.find((item) => item.id === this.editingSupportId);
        if (s) {
          s.jointId = jointId;
          s.type = type;
        }
        this.editingSupportId = null;
      } else {
        const existing = this.state.supports.find((item) => item.jointId === jointId);
        if (existing) existing.type = type;
        else this.state.supports.push({ id: this.state.nextSupportId++, jointId, type });
      }
      this.resetSupportForm();
      this.recomputeAndRender();
    });
    this.root.querySelector('#truss-s-cancel')!.addEventListener('click', () => {
      this.editingSupportId = null;
      this.resetSupportForm();
    });

    // Load form
    this.root.querySelector<HTMLFormElement>('#truss-load-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const jSel = this.root.querySelector<HTMLSelectElement>('#truss-l-joint')!;
      const fxInp = this.root.querySelector<HTMLInputElement>('#truss-l-fx')!;
      const fyInp = this.root.querySelector<HTMLInputElement>('#truss-l-fy')!;
      const jointId = Number(jSel.value);
      const fx = parseFloat(fxInp.value || '0');
      const fy = parseFloat(fyInp.value || '0');
      if (!Number.isFinite(jointId) || !Number.isFinite(fx) || !Number.isFinite(fy)) return;
      if (Math.abs(fx) < 1e-9 && Math.abs(fy) < 1e-9) {
        window.__structBeamBridge?.showToast('Enter a non-zero Fx or Fy value');
        return;
      }

      if (this.editingLoadId !== null) {
        const l = this.state.loads.find((item) => item.id === this.editingLoadId);
        if (l) {
          l.jointId = jointId;
          l.fx = cleanNum(fx, 3);
          l.fy = cleanNum(fy, 3);
        }
        this.editingLoadId = null;
      } else {
        this.state.loads.push({
          id: this.state.nextLoadId++,
          jointId,
          fx: cleanNum(fx, 3),
          fy: cleanNum(fy, 3),
        });
      }
      this.resetLoadForm();
      this.recomputeAndRender();
    });
    this.root.querySelector('#truss-l-cancel')!.addEventListener('click', () => {
      this.editingLoadId = null;
      this.resetLoadForm();
    });

    // Add Hinge tab: mode switcher (Assign at Existing Joint | Split Member)
    this.root.querySelectorAll<HTMLButtonElement>('[data-hinge-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.hingeMode === 'split' ? 'split' : 'joint';
        this.hingeAddMode = nextMode;
        if (nextMode === 'split' && this.editingHingeId !== null) {
          this.editingHingeId = null;
          this.resetHingeForm();
        }
        this.syncHingeModeUI();
      });
    });

    // Split-member position input mode (Ratio vs Distance)
    this.root.querySelectorAll<HTMLButtonElement>('[data-hinge-pos]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPos = btn.dataset.hingePos === 'distance' ? 'distance' : 'ratio';
        if (nextPos === this.hingeSplitPosMode) return;
        const posInp = this.root.querySelector<HTMLInputElement>('#truss-h-pos');
        const memSel = this.root.querySelector<HTMLSelectElement>('#truss-h-member');
        const m = this.state.members.find((item) => item.id === Number(memSel?.value));
        const js = m ? this.state.joints.find((j) => j.id === m.startId) : null;
        const je = m ? this.state.joints.find((j) => j.id === m.endId) : null;
        const L = js && je ? Math.hypot(je.x - js.x, je.y - js.y) : 0;
        const curVal = posInp ? parseFloat(posInp.value) : NaN;
        this.hingeSplitPosMode = nextPos;
        if (posInp) {
          if (nextPos === 'distance') {
            const ratio = Number.isFinite(curVal) && curVal > 0 && curVal < 1 ? curVal : 0.5;
            posInp.value = L > 1e-6 ? String(cleanNum(ratio * L, 3)) : '1';
          } else {
            const ratio = Number.isFinite(curVal) && L > 1e-6 && curVal > 0 && curVal < L ? curVal / L : 0.5;
            posInp.value = String(cleanNum(ratio, 3));
          }
        }
        this.syncHingeModeUI();
      });
    });

    this.root.querySelector('#truss-h-member')?.addEventListener('change', () => {
      if (this.hingeSplitPosMode === 'distance') {
        const memSel = this.root.querySelector<HTMLSelectElement>('#truss-h-member');
        const posInp = this.root.querySelector<HTMLInputElement>('#truss-h-pos');
        const m = this.state.members.find((item) => item.id === Number(memSel?.value));
        const js = m ? this.state.joints.find((j) => j.id === m.startId) : null;
        const je = m ? this.state.joints.find((j) => j.id === m.endId) : null;
        if (js && je && posInp) {
          const L = Math.hypot(je.x - js.x, je.y - js.y);
          posInp.value = String(cleanNum(L * 0.5, 3));
        }
      }
      this.updateHingeSplitPreview();
    });
    this.root.querySelector('#truss-h-pos')?.addEventListener('input', () => {
      this.updateHingeSplitPreview();
    });

    this.root.querySelector<HTMLFormElement>('#truss-hinge-joint-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleAssignHingeSubmit();
    });
    this.root.querySelector('#truss-h-cancel')!.addEventListener('click', () => {
      this.editingHingeId = null;
      this.resetHingeForm();
    });
    this.root.querySelector<HTMLFormElement>('#truss-hinge-split-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSplitMemberHingeSubmit();
    });

    // Inline delete-merge choice handlers
    this.root.querySelector('#truss-hinge-del-merge')!.addEventListener('click', () => {
      if (this.pendingDeleteHingeId !== null) {
        this.executeDeleteHinge(this.pendingDeleteHingeId, true);
      }
    });
    this.root.querySelector('#truss-hinge-del-keep')!.addEventListener('click', () => {
      if (this.pendingDeleteHingeId !== null) {
        this.executeDeleteHinge(this.pendingDeleteHingeId, false);
      }
    });
    this.root.querySelector('#truss-hinge-del-cancel')!.addEventListener('click', () => {
      this.pendingDeleteHingeId = null;
      this.syncHingeDeleteBar();
    });

    // Optional overlay toggles (all OFF by default for a clean figure!)
    const bindChk = (sel: string, setter: (v: boolean) => void) => {
      const el = this.root.querySelector<HTMLInputElement>(sel)!;
      el.addEventListener('change', () => {
        setter(el.checked);
        this.renderCanvases();
      });
    };
    bindChk('#truss-chk-joints', (v) => (this.showJointIds = v));
    bindChk('#truss-chk-ids', (v) => (this.showMemberIds = v));
    bindChk('#truss-chk-forces', (v) => (this.showForceValues = v));
    bindChk('#truss-chk-load-vals', (v) => (this.showLoadValues = v));
    bindChk('#truss-chk-reactions', (v) => (this.showReactions = v));
    bindChk('#truss-chk-grid', (v) => (this.showGridCoords = v));

    const deformChk = this.root.querySelector<HTMLInputElement>('#truss-chk-deform')!;
    const deformBar = this.root.querySelector<HTMLElement>('#truss-deform-bar')!;
    const deformSlider = this.root.querySelector<HTMLInputElement>('#truss-deform-slider')!;
    deformChk.addEventListener('change', () => {
      this.showDeformed = deformChk.checked;
      deformBar.style.display = this.showDeformed ? 'flex' : 'none';
      this.renderCanvases();
    });
    deformSlider.addEventListener('input', () => {
      this.deformSlider = Number(deformSlider.value) || 100;
      this.renderCanvases();
    });

    // ILD controls
    const ildSel = this.root.querySelector<HTMLSelectElement>('#truss-ild-target')!;
    ildSel.addEventListener('change', () => {
      const parsed = parseIldTarget(ildSel.value);
      if (parsed) {
        this.ildTarget = parsed;
        this.recomputeIldAndRender();
      }
    });

    // Add active ILD target to multi-ILD export queue
    this.root.querySelector('#truss-ild-add-btn')!.addEventListener('click', () => {
      if (!this.ildTarget) return;
      const key = serializeIldTarget(this.ildTarget);
      if (this.ildQueue.some((t) => serializeIldTarget(t) === key)) {
        window.__structBeamBridge?.showToast('This ILD is already added');
        return;
      }
      this.ildQueue.push({ ...this.ildTarget });
      this.renderIldQueue();
      const shortName = this.ildResult?.targetShortLabel || key;
      window.__structBeamBridge?.showToast(`Added ${shortName} ILD (${this.ildQueue.length} total)`);
    });

    this.root.querySelector('#truss-ild-queue-clear')!.addEventListener('click', () => {
      this.ildQueue = [];
      this.renderIldQueue();
      window.__structBeamBridge?.showToast('Cleared added ILDs');
    });

    this.root.querySelector('#truss-ild-export-all-btn')!.addEventListener('click', () => {
      if (!this.result.stable) {
        window.__structBeamBridge?.showToast('Resolve truss stability before exporting ILDs');
        return;
      }
      this.openPdfPreview({
        schematic: true,
        reactions: false,
        members: false,
        displacements: false,
        ild: true,
      });
    });

    this.root.querySelector('#truss-path-bottom')!.addEventListener('click', () => {
      this.ildPathMode = 'bottom';
      this.loadedJointIds = detectBottomChordJointIds(this.state);
      this.ildProbeX = null;
      this.recomputeIldAndRender();
    });

    this.root.querySelector('#truss-path-top')!.addEventListener('click', () => {
      this.ildPathMode = 'top';
      this.loadedJointIds = detectTopChordJointIds(this.state);
      this.ildProbeX = null;
      this.recomputeIldAndRender();
    });

    this.root.querySelector('#truss-path-clear')!.addEventListener('click', () => {
      this.ildPathMode = 'custom';
      this.loadedJointIds = [];
      this.ildProbeX = null;
      this.recomputeIldAndRender();
    });

    // Interactive ILD canvas mouse + touch cursor probe
    const ildCanvas = this.root.querySelector<HTMLCanvasElement>('#truss-ild-canvas')!;
    const handleProbe = (clientX: number) => {
      if (!this.ildViewport || !this.ildResult || !this.ildResult.valid) return;
      const rect = ildCanvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const { padL, plotW, xMin, xMax } = this.ildViewport;
      const frac = Math.max(0, Math.min(1, (localX - padL) / Math.max(1, plotW)));
      this.ildProbeX = xMin + frac * (xMax - xMin);
      this.renderCanvases();
      this.renderIldProbeText();
    };
    ildCanvas.addEventListener('mousemove', (e) => handleProbe(e.clientX));
    ildCanvas.addEventListener('mouseleave', () => {
      if (this.ildProbeX !== null) {
        this.ildProbeX = null;
        this.renderCanvases();
        this.renderIldProbeText();
      }
    });
    ildCanvas.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length > 0) handleProbe(e.touches[0].clientX);
      },
      { passive: true }
    );
    ildCanvas.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length > 0) handleProbe(e.touches[0].clientX);
      },
      { passive: true }
    );

    // Interactive click-to-rename joint on the Truss Figure canvas
    const schemCanvas = this.root.querySelector<HTMLCanvasElement>('#truss-schematic-canvas')!;
    const findHitJoint = (clientX: number, clientY: number): TrussJointHitTarget | null => {
      if (this.jointHits.length === 0) return null;
      const rect = schemCanvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      let best: TrussJointHitTarget | null = null;
      let bestDist = Infinity;
      for (const hit of this.jointHits) {
        const dNode = Math.hypot(x - hit.cx, y - hit.cy);
        if (dNode <= 18 && dNode < bestDist) {
          best = hit;
          bestDist = dNode;
        }
        if (hit.labelX !== undefined && hit.labelY !== undefined) {
          if (Math.abs(x - hit.labelX) <= 24 && Math.abs(y - hit.labelY) <= 14) {
            const dLbl = Math.hypot(x - hit.labelX, y - hit.labelY);
            if (dLbl < bestDist) {
              best = hit;
              bestDist = dLbl;
            }
          }
        }
      }
      return best;
    };

    const distPointToSeg = (
      px: number,
      py: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ): number => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    };

    const findHitMember = (clientX: number, clientY: number): TrussMemberHitTarget | null => {
      if (this.memberHits.length === 0) return null;
      const rect = schemCanvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      let best: TrussMemberHitTarget | null = null;
      let bestDist = Infinity;
      for (const hit of this.memberHits) {
        const d = distPointToSeg(x, y, hit.x1, hit.y1, hit.x2, hit.y2);
        if (d <= 12 && d < bestDist) {
          best = hit;
          bestDist = d;
        }
      }
      return best;
    };

    schemCanvas.addEventListener('mousemove', (e) => {
      const rect = schemCanvas.getBoundingClientRect();
      const jointHit = findHitJoint(e.clientX, e.clientY);
      const connectActive = this.connectMode && this.activeSection === 'model';
      const toolsInteractive = this.geomToolsOpen && this.activeSection === 'model' && !connectActive;
      const memberHit = toolsInteractive && !jointHit ? findHitMember(e.clientX, e.clientY) : null;

      const nextJointId = jointHit ? jointHit.id : null;
      const nextMemberId = memberHit ? memberHit.id : null;

      if (connectActive) {
        schemCanvas.style.cursor = jointHit ? 'pointer' : 'crosshair';
      } else if (toolsInteractive && this.mirrorModeOpen && jointHit) {
        schemCanvas.style.cursor = 'crosshair';
      } else if (jointHit || memberHit) {
        schemCanvas.style.cursor = 'pointer';
      } else {
        schemCanvas.style.cursor = 'default';
      }

      let needsRender = nextJointId !== this.hoveredJointId || nextMemberId !== this.hoveredMemberId;
      this.hoveredJointId = nextJointId;
      this.hoveredMemberId = nextMemberId;

      if (connectActive && this.connectStartJointId !== null) {
        this.connectCursorPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        needsRender = true;
      }

      if (needsRender) {
        this.renderCanvases();
      }
    });

    schemCanvas.addEventListener('mouseleave', () => {
      schemCanvas.style.cursor = 'default';
      if (this.hoveredJointId !== null || this.hoveredMemberId !== null || this.connectCursorPx !== null) {
        this.hoveredJointId = null;
        this.hoveredMemberId = null;
        this.connectCursorPx = null;
        this.renderCanvases();
      }
    });

    schemCanvas.addEventListener('click', (e) => {
      const jointHit = findHitJoint(e.clientX, e.clientY);
      const connectActive = this.connectMode && this.activeSection === 'model';
      const toolsInteractive = this.geomToolsOpen && this.activeSection === 'model';

      // 0. Interactive Connect Joints mode: click Joint A → Joint B to create member immediately
      if (connectActive) {
        if (!jointHit) {
          if (this.connectStartJointId !== null) {
            this.connectStartJointId = null;
            this.connectCursorPx = null;
            this.syncGeometryHelpersUI();
            this.renderCanvases();
          }
          return;
        }
        this.handleConnectJointClick(jointHit.id);
        return;
      }

      // 1. If Mirror Axis chooser is active and user clicked a joint, snap the mirror to that joint!
      if (toolsInteractive && this.mirrorModeOpen && jointHit) {
        this.pickMirrorJointOnDiagram(jointHit.id);
        return;
      }

      // 2. If Geometry Tools is open and user clicked a member (not a joint), toggle its selection!
      if (toolsInteractive && !jointHit) {
        const memberHit = findHitMember(e.clientX, e.clientY);
        if (memberHit) {
          this.toggleHelperMemberSelection(memberHit.id);
          return;
        }
      }

      // 3. Default: click any joint to rename it
      if (!jointHit) return;
      this.openJointRenameBar(jointHit.id);
    });

    this.root.querySelector<HTMLFormElement>('#truss-joint-rename-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.renamingJointId === null) return;
      const inp = this.root.querySelector<HTMLInputElement>('#truss-joint-rename-inp')!;
      const nextName = inp.value.trim();
      if (!nextName) {
        window.__structBeamBridge?.showToast('Enter a joint name');
        return;
      }
      const joint = this.state.joints.find((j) => j.id === this.renamingJointId);
      if (joint) {
        joint.label = nextName;
        // Ensure Joint IDs are visible so the renamed joint shows immediately on the figure
        if (!this.showJointIds) {
          this.showJointIds = true;
          const chk = this.root.querySelector<HTMLInputElement>('#truss-chk-joints');
          if (chk) chk.checked = true;
        }
        window.__structBeamBridge?.showToast(`Renamed joint to "${nextName}"`);
      }
      this.closeJointRenameBar();
      this.recomputeAndRender();
    });

    this.root.querySelector('#truss-joint-rename-cancel')!.addEventListener('click', () => {
      this.closeJointRenameBar();
    });

    window.addEventListener('resize', () => {
      if (window.__structBeamBridge?.getActiveMode() === 'truss') {
        requestAnimationFrame(() => this.renderCanvases());
      }
    });
  }

  private openJointRenameBar(jointId: number): void {
    const joint = this.state.joints.find((j) => j.id === jointId);
    if (!joint) return;
    this.renamingJointId = jointId;
    const bar = this.root.querySelector<HTMLElement>('#truss-joint-rename-bar');
    const coordsEl = this.root.querySelector<HTMLElement>('#truss-joint-rename-coords');
    const inp = this.root.querySelector<HTMLInputElement>('#truss-joint-rename-inp');
    const u = TRUSS_UNITS[this.unitSystem];
    if (coordsEl) {
      coordsEl.textContent = `(${fmtVal(joint.x, 2)}, ${fmtVal(joint.y, 2)}) ${u.len}`;
    }
    if (bar) bar.style.display = 'flex';
    if (inp) {
      inp.value = joint.label;
      inp.focus();
      inp.select();
    }
  }

  private closeJointRenameBar(): void {
    this.renamingJointId = null;
    const bar = this.root.querySelector<HTMLElement>('#truss-joint-rename-bar');
    if (bar) bar.style.display = 'none';
  }

  private bindBridgeEvents(): void {
    const bridge = window.__structBeamBridge;
    if (!bridge) return;

    bridge.onUnitSystemChange((nextUnit, mode: UnitSwitchMode) => {
      if (nextUnit === this.unitSystem) return;
      const prev = this.unitSystem;
      if (mode !== 'keep') {
        this.state = convertTrussStateUnits(this.state, prev, nextUnit);
      }
      this.unitSystem = nextUnit;
      this.ildProbeX = null;
      this.stopMovingLoadAnim();
      this.movingAxleRows = getPresetRowsForUnit(this.movingPresetKey, this.unitSystem);
      this.renderMovingLoadAxlesList();
      this.recomputeAndRender();
    });

    bridge.onThemeChange(() => {
      this.renderCanvases();
    });

    bridge.onModeChange((mode) => {
      if (mode === 'truss') {
        requestAnimationFrame(() => this.renderCanvases());
      }
    });

    window.addEventListener('structbeam:export-truss-pdf', () => {
      this.openPdfPreview();
    });

    window.addEventListener('structbeam:open-custom-truss', () => {
      this.startCustomBuild();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    window.addEventListener('structbeam:truss-nav', (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail as WorkspaceSection;
      if (detail === 'model' || detail === 'ild' || detail === 'results') {
        this.setActiveSection(detail);
      }
    });
  }

  private collectIldsForExport(): TrussIldResult[] {
    if (!this.result.stable || this.loadedJointIds.length < 2) return [];
    const targets: TrussIldTarget[] =
      this.ildQueue.length > 0
        ? this.ildQueue
        : this.ildTarget
          ? [this.ildTarget]
          : [];
    const results: TrussIldResult[] = [];
    for (const t of targets) {
      const res = computeTrussIld(this.state, this.unitSystem, this.loadedJointIds, t);
      if (res.valid) results.push(res);
    }
    return results;
  }

  public openPdfPreview(initialOptions?: TrussPdfOptions): void {
    const bridge = window.__structBeamBridge;
    if (!bridge) return;
    const startOpts = initialOptions ? { ...initialOptions } : { ...this.pdfOptions };
    bridge.openTrussPdfPreview((opts: TrussPdfOptions) => {
      this.pdfOptions = { ...opts };
      const exportIlds = this.collectIldsForExport();
      const { canvases, selectedCount } = buildTrussPdfReportCanvases(
        this.state,
        this.result,
        exportIlds,
        this.unitSystem,
        this.pdfOptions,
        {
          showMemberIds: true,
          showForceValues: true,
          showReactions: true,
          showLoads: true,
          showDeformed: this.showDeformed,
          deformSlider: this.deformSlider,
        }
      );
      const pageCount = canvases.length;
      const ildNote =
        this.pdfOptions.ild && exportIlds.length > 1 ? ` · ${exportIlds.length} ILDs` : '';
      const modalTitle =
        selectedCount === 0
          ? '2D Truss PDF Report (Select at least 1 section)'
          : `2D Truss Analysis Report (${pageCount} ${pageCount === 1 ? 'Page' : 'Pages'}${ildNote})`;
      return bridge.encodeCanvasesToPdfData(canvases, {
        fileName: 'structbeam-2d-truss-report.pdf',
        filePrefix: 'structbeam-2d-truss-report',
        selectedCount,
        modalTitle,
        shareText: 'StructBeam 2D — 2D Truss Analysis & ILD PDF Report',
      });
    }, startOpts);
  }

  private loadPreset(key: string, notify = true): void {
    this.state = createTrussPreset(key, this.unitSystem);
    if (key === 'three_hinged_arch') {
      this.ildPathMode = 'top';
      this.loadedJointIds = detectTopChordJointIds(this.state);
    } else {
      this.ildPathMode = 'bottom';
      this.loadedJointIds = detectBottomChordJointIds(this.state);
    }
    this.ildTarget = this.pickDefaultIldTarget();
    this.ildQueue = [];
    this.ildProbeX = null;
    this.trussZoom = 1.0;
    this.trussFitScreen = false;
    this.syncZoomButtonsUI();
    this.clearAllEdits();
    const sel = document.getElementById('truss-preset-select') as HTMLSelectElement | null;
    if (sel) sel.value = this.state.presetKey;
    this.recomputeAndRender();
    if (notify) {
      window.__structBeamBridge?.showToast(`Loaded ${this.state.presetName}`);
    }
  }

  private clearAllEdits(): void {
    this.editingJointId = null;
    this.editingMemberId = null;
    this.editingSupportId = null;
    this.editingLoadId = null;
    this.editingHingeId = null;
    this.pendingDeleteHingeId = null;
    this.selectedHelperMemberIds.clear();
    this.mirrorModeOpen = false;
    this.hoveredMemberId = null;
    this.connectStartJointId = null;
    this.connectCursorPx = null;
    this.closeJointRenameBar();
    this.resetJointForm();
    this.resetMemberForm();
    this.resetSupportForm();
    this.resetLoadForm();
    this.resetHingeForm();
    this.syncHingeDeleteBar();
  }

  private resetJointForm(): void {
    const lbl = this.root.querySelector<HTMLInputElement>('#truss-j-label');
    const x = this.root.querySelector<HTMLInputElement>('#truss-j-x');
    const y = this.root.querySelector<HTMLInputElement>('#truss-j-y');
    const sub = this.root.querySelector<HTMLButtonElement>('#truss-j-submit');
    const can = this.root.querySelector<HTMLButtonElement>('#truss-j-cancel');
    if (lbl) lbl.value = '';
    if (x) x.value = '';
    if (y) y.value = '';
    if (sub) sub.textContent = 'Add Joint';
    if (can) can.style.display = 'none';
  }

  private resetMemberForm(): void {
    const x2 = this.root.querySelector<HTMLInputElement>('#truss-m-x2');
    const y2 = this.root.querySelector<HTMLInputElement>('#truss-m-y2');
    const len = this.root.querySelector<HTMLInputElement>('#truss-m-len');
    const ang = this.root.querySelector<HTMLInputElement>('#truss-m-angle');
    const dx = this.root.querySelector<HTMLInputElement>('#truss-m-dx');
    const dy = this.root.querySelector<HTMLInputElement>('#truss-m-dy');
    const lbl = this.root.querySelector<HTMLInputElement>('#truss-m-label');
    const e = this.root.querySelector<HTMLInputElement>('#truss-m-e');
    const a = this.root.querySelector<HTMLInputElement>('#truss-m-a');
    const sub = this.root.querySelector<HTMLButtonElement>('#truss-m-submit');
    const can = this.root.querySelector<HTMLButtonElement>('#truss-m-cancel');
    if (x2) x2.value = '';
    if (y2) y2.value = '';
    if (len) len.value = '';
    if (ang) ang.value = '';
    if (dx) dx.value = '';
    if (dy) dy.value = '';
    if (lbl) lbl.value = '';
    if (e) e.value = '';
    if (a) a.value = '';
    if (sub) sub.textContent = '+ Add Member';
    if (can) can.style.display = 'none';
    this.updateMemberLivePreview();
  }

  private resetSupportForm(): void {
    const sub = this.root.querySelector<HTMLButtonElement>('#truss-s-submit');
    const can = this.root.querySelector<HTMLButtonElement>('#truss-s-cancel');
    if (sub) sub.textContent = 'Assign Support';
    if (can) can.style.display = 'none';
  }

  private resetLoadForm(): void {
    const fx = this.root.querySelector<HTMLInputElement>('#truss-l-fx');
    const fy = this.root.querySelector<HTMLInputElement>('#truss-l-fy');
    const sub = this.root.querySelector<HTMLButtonElement>('#truss-l-submit');
    const can = this.root.querySelector<HTMLButtonElement>('#truss-l-cancel');
    if (fx) fx.value = '0';
    if (fy) fy.value = '-50';
    if (sub) sub.textContent = 'Add Load';
    if (can) can.style.display = 'none';
  }

  private ensureHinges(): TrussHinge[] {
    if (!Array.isArray(this.state.hinges)) {
      this.state.hinges = [];
    }
    if (!Number.isFinite(this.state.nextHingeId) || (this.state.nextHingeId ?? 0) < 1) {
      const maxId = this.state.hinges.reduce((acc, h) => Math.max(acc, h.id), 0);
      this.state.nextHingeId = maxId + 1;
    }
    return this.state.hinges;
  }

  private resetHingeForm(): void {
    const lbl = this.root.querySelector<HTMLInputElement>('#truss-h-label');
    const splitLbl = this.root.querySelector<HTMLInputElement>('#truss-h-split-label');
    const sub = this.root.querySelector<HTMLButtonElement>('#truss-h-submit');
    const can = this.root.querySelector<HTMLButtonElement>('#truss-h-cancel');
    if (lbl) lbl.value = '';
    if (splitLbl) splitLbl.value = '';
    if (sub) sub.textContent = '+ Assign Hinge';
    if (can) can.style.display = 'none';
  }

  private syncHingeModeUI(): void {
    const u = TRUSS_UNITS[this.unitSystem];
    this.root.querySelectorAll<HTMLButtonElement>('[data-hinge-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.hingeMode === this.hingeAddMode);
    });
    const jointForm = this.root.querySelector<HTMLElement>('#truss-hinge-joint-form');
    const splitForm = this.root.querySelector<HTMLElement>('#truss-hinge-split-form');
    if (jointForm) jointForm.style.display = this.hingeAddMode === 'joint' ? '' : 'none';
    if (splitForm) splitForm.style.display = this.hingeAddMode === 'split' ? '' : 'none';

    this.root.querySelectorAll<HTMLButtonElement>('[data-hinge-pos]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.hingePos === this.hingeSplitPosMode);
    });
    const posLbl = this.root.querySelector<HTMLElement>('#truss-h-pos-lbl');
    if (posLbl) {
      posLbl.textContent =
        this.hingeSplitPosMode === 'ratio' ? 'Ratio (0–1)' : `Distance d (${u.len})`;
    }
    this.updateHingeSplitPreview();
  }

  private updateHingeSplitPreview(): void {
    const preview = this.root.querySelector<HTMLElement>('#truss-h-split-preview');
    if (!preview) return;
    if (this.hingeAddMode !== 'split' || this.state.members.length === 0) {
      preview.style.display = 'none';
      return;
    }
    const memSel = this.root.querySelector<HTMLSelectElement>('#truss-h-member');
    const posInp = this.root.querySelector<HTMLInputElement>('#truss-h-pos');
    const m = this.state.members.find((item) => item.id === Number(memSel?.value));
    if (!m) {
      preview.style.display = 'none';
      return;
    }
    const js = this.state.joints.find((j) => j.id === m.startId);
    const je = this.state.joints.find((j) => j.id === m.endId);
    if (!js || !je) {
      preview.style.display = 'none';
      return;
    }
    const u = TRUSS_UNITS[this.unitSystem];
    const L = Math.hypot(je.x - js.x, je.y - js.y);
    const raw = parseFloat(posInp?.value || '');
    const t =
      this.hingeSplitPosMode === 'ratio'
        ? raw
        : L > 1e-6
          ? raw / L
          : NaN;
    if (!Number.isFinite(t) || t <= 1e-4 || t >= 1 - 1e-4) {
      preview.style.display = 'block';
      preview.textContent =
        this.hingeSplitPosMode === 'ratio'
          ? `Enter a ratio strictly between 0 and 1 (L = ${fmtVal(L, 2)} ${u.len})`
          : `Enter a distance d strictly between 0 and ${fmtVal(L, 2)} ${u.len}`;
      return;
    }
    const hx = cleanNum(js.x + t * (je.x - js.x), 3);
    const hy = cleanNum(js.y + t * (je.y - js.y), 3);
    const d1 = cleanNum(t * L, 2);
    const d2 = cleanNum((1 - t) * L, 2);
    preview.style.display = 'block';
    preview.textContent = `New Hinge Joint at (${fmtVal(hx, 2)}, ${fmtVal(hy, 2)}) ${u.len} · Splits ${m.label} (${js.label}–${je.label}) into ${fmtVal(d1, 2)} + ${fmtVal(d2, 2)} ${u.len}`;
  }

  private handleAssignHingeSubmit(): void {
    const hinges = this.ensureHinges();
    const jSel = this.root.querySelector<HTMLSelectElement>('#truss-h-joint');
    const lblInp = this.root.querySelector<HTMLInputElement>('#truss-h-label');
    const jointId = Number(jSel?.value);
    const joint = this.state.joints.find((j) => j.id === jointId);
    if (!joint) {
      window.__structBeamBridge?.showToast('Add or select a joint first');
      return;
    }

    const duplicate = hinges.find(
      (h) => h.jointId === jointId && h.id !== this.editingHingeId
    );
    if (duplicate) {
      window.__structBeamBridge?.showToast(`Joint ${joint.label} already has internal hinge ${duplicate.label}`);
      return;
    }

    const rawLabel = (lblInp?.value || '').trim();
    if (this.editingHingeId !== null) {
      const target = hinges.find((h) => h.id === this.editingHingeId);
      if (target) {
        target.jointId = jointId;
        target.label = rawLabel || target.label || `H${target.id}`;
        window.__structBeamBridge?.showToast(`Updated hinge ${target.label} at ${joint.label}`);
      }
      this.editingHingeId = null;
    } else {
      const id = this.state.nextHingeId!++;
      const label = rawLabel || `H${id}`;
      hinges.push({
        id,
        jointId,
        label,
        mode: 'joint',
        splitSourceMemberLabel: null,
      });
      window.__structBeamBridge?.showToast(`Assigned internal hinge ${label} at joint ${joint.label}`);
    }
    this.pendingDeleteHingeId = null;
    this.resetHingeForm();
    this.recomputeAndRender();
  }

  private handleSplitMemberHingeSubmit(): void {
    const hinges = this.ensureHinges();
    const memSel = this.root.querySelector<HTMLSelectElement>('#truss-h-member');
    const posInp = this.root.querySelector<HTMLInputElement>('#truss-h-pos');
    const lblInp = this.root.querySelector<HTMLInputElement>('#truss-h-split-label');
    const memberId = Number(memSel?.value);
    const mIdx = this.state.members.findIndex((item) => item.id === memberId);
    if (mIdx < 0) {
      window.__structBeamBridge?.showToast('Select a member to split');
      return;
    }
    const orig = this.state.members[mIdx];
    const js = this.state.joints.find((j) => j.id === orig.startId);
    const je = this.state.joints.find((j) => j.id === orig.endId);
    if (!js || !je) return;

    const L = Math.hypot(je.x - js.x, je.y - js.y);
    const rawVal = parseFloat(posInp?.value || '');
    const t =
      this.hingeSplitPosMode === 'ratio'
        ? rawVal
        : L > 1e-6
          ? rawVal / L
          : NaN;

    if (!Number.isFinite(t) || t <= 1e-4 || t >= 1 - 1e-4) {
      const u = TRUSS_UNITS[this.unitSystem];
      window.__structBeamBridge?.showToast(
        this.hingeSplitPosMode === 'ratio'
          ? 'Ratio must be between 0 and 1 (e.g. 0.5)'
          : `Distance must be between 0 and ${fmtVal(L, 2)} ${u.len}`
      );
      return;
    }

    const hx = cleanNum(js.x + t * (je.x - js.x), 4);
    const hy = cleanNum(js.y + t * (je.y - js.y), 4);
    const hingeJoint = this.findOrCreateJoint(hx, hy);

    // Replace original member with two sub-members joined at hingeJoint
    const id1 = this.state.nextMemberId++;
    const id2 = this.state.nextMemberId++;
    const sub1 = {
      id: id1,
      label: `M${id1}`,
      startId: orig.startId,
      endId: hingeJoint.id,
      customE: orig.customE,
      customA: orig.customA,
    };
    const sub2 = {
      id: id2,
      label: `M${id2}`,
      startId: hingeJoint.id,
      endId: orig.endId,
      customE: orig.customE,
      customA: orig.customA,
    };
    this.state.members.splice(mIdx, 1, sub1, sub2);
    if (this.selectedHelperMemberIds.has(orig.id)) {
      this.selectedHelperMemberIds.delete(orig.id);
    }

    const existingHinge = hinges.find((h) => h.jointId === hingeJoint.id);
    const rawLabel = (lblInp?.value || '').trim();
    if (existingHinge) {
      if (rawLabel) existingHinge.label = rawLabel;
      existingHinge.mode = 'split';
      existingHinge.splitSourceMemberLabel = orig.label;
    } else {
      const hid = this.state.nextHingeId!++;
      hinges.push({
        id: hid,
        jointId: hingeJoint.id,
        label: rawLabel || `H${hid}`,
        mode: 'split',
        splitSourceMemberLabel: orig.label,
      });
    }

    this.pendingDeleteHingeId = null;
    this.resetHingeForm();
    this.recomputeAndRender();
    window.__structBeamBridge?.showToast(
      `Split ${orig.label} into ${sub1.label} & ${sub2.label} with internal hinge at ${hingeJoint.label}`
    );
  }

  private findCollinearPairAtJoint(jointId: number): {
    m1Id: number;
    m2Id: number;
    m1Label: string;
    m2Label: string;
    outer1Id: number;
    outer2Id: number;
    customE: number | null;
    customA: number | null;
  } | null {
    const incident = this.state.members.filter(
      (m) => m.startId === jointId || m.endId === jointId
    );
    if (incident.length !== 2) return null;
    const [m1, m2] = incident;
    const outer1Id = m1.startId === jointId ? m1.endId : m1.startId;
    const outer2Id = m2.startId === jointId ? m2.endId : m2.startId;
    if (outer1Id === outer2Id) return null;
    const jc = this.state.joints.find((j) => j.id === jointId);
    const j1 = this.state.joints.find((j) => j.id === outer1Id);
    const j2 = this.state.joints.find((j) => j.id === outer2Id);
    if (!jc || !j1 || !j2) return null;
    const v1x = j1.x - jc.x;
    const v1y = j1.y - jc.y;
    const v2x = j2.x - jc.x;
    const v2y = j2.y - jc.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-6 || l2 < 1e-6) return null;
    const crossNorm = Math.abs(v1x * v2y - v1y * v2x) / (l1 * l2);
    const dotNorm = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (crossNorm < 1e-3 && dotNorm < -0.999) {
      return {
        m1Id: m1.id,
        m2Id: m2.id,
        m1Label: m1.label,
        m2Label: m2.label,
        outer1Id,
        outer2Id,
        customE: m1.customE ?? m2.customE,
        customA: m1.customA ?? m2.customA,
      };
    }
    return null;
  }

  private requestDeleteHinge(hingeId: number): void {
    const hinges = this.ensureHinges();
    const h = hinges.find((item) => item.id === hingeId);
    if (!h) return;
    const pair = this.findCollinearPairAtJoint(h.jointId);
    if (pair) {
      this.pendingDeleteHingeId = hingeId;
      this.syncHingeDeleteBar();
    } else {
      this.executeDeleteHinge(hingeId, false);
    }
  }

  private syncHingeDeleteBar(): void {
    const bar = this.root.querySelector<HTMLElement>('#truss-hinge-delete-bar');
    const msg = this.root.querySelector<HTMLElement>('#truss-hinge-delete-msg');
    if (!bar || !msg) return;
    if (this.pendingDeleteHingeId === null) {
      bar.style.display = 'none';
      return;
    }
    const hinges = this.ensureHinges();
    const h = hinges.find((item) => item.id === this.pendingDeleteHingeId);
    if (!h) {
      this.pendingDeleteHingeId = null;
      bar.style.display = 'none';
      return;
    }
    const j = this.state.joints.find((item) => item.id === h.jointId);
    const pair = this.findCollinearPairAtJoint(h.jointId);
    if (!pair) {
      this.pendingDeleteHingeId = null;
      bar.style.display = 'none';
      return;
    }
    msg.textContent = `Delete hinge ${h.label} at ${j?.label || 'joint'}? Merge collinear segments ${pair.m1Label} & ${pair.m2Label} back into one member, or keep joint ${j?.label || ''}?`;
    bar.style.display = 'flex';
  }

  private executeDeleteHinge(hingeId: number, mergeCollinear: boolean): void {
    const hinges = this.ensureHinges();
    const h = hinges.find((item) => item.id === hingeId);
    if (!h) {
      this.pendingDeleteHingeId = null;
      this.syncHingeDeleteBar();
      return;
    }
    const jointLabel = this.state.joints.find((j) => j.id === h.jointId)?.label || 'joint';
    this.state.hinges = hinges.filter((item) => item.id !== hingeId);
    if (this.editingHingeId === hingeId) {
      this.editingHingeId = null;
      this.resetHingeForm();
    }
    this.pendingDeleteHingeId = null;
    this.syncHingeDeleteBar();

    if (mergeCollinear) {
      const pair = this.findCollinearPairAtJoint(h.jointId);
      if (pair) {
        const alreadyConnected = this.state.members.some(
          (m) =>
            m.id !== pair.m1Id &&
            m.id !== pair.m2Id &&
            ((m.startId === pair.outer1Id && m.endId === pair.outer2Id) ||
              (m.startId === pair.outer2Id && m.endId === pair.outer1Id))
        );
        this.state.members = this.state.members.filter(
          (m) => m.id !== pair.m1Id && m.id !== pair.m2Id
        );
        this.selectedHelperMemberIds.delete(pair.m1Id);
        this.selectedHelperMemberIds.delete(pair.m2Id);
        if (!alreadyConnected) {
          const newId = this.state.nextMemberId++;
          const reuseLabel =
            h.splitSourceMemberLabel &&
            !this.state.members.some((m) => m.label === h.splitSourceMemberLabel)
              ? h.splitSourceMemberLabel
              : `M${newId}`;
          this.state.members.push({
            id: newId,
            label: reuseLabel,
            startId: pair.outer1Id,
            endId: pair.outer2Id,
            customE: pair.customE,
            customA: pair.customA,
          });
        }
        // Remove intermediate joint and any references to it
        this.state.joints = this.state.joints.filter((j) => j.id !== h.jointId);
        this.state.supports = this.state.supports.filter((s) => s.jointId !== h.jointId);
        this.state.loads = this.state.loads.filter((l) => l.jointId !== h.jointId);
        this.loadedJointIds = this.loadedJointIds.filter((jid) => jid !== h.jointId);
        this.recomputeAndRender();
        window.__structBeamBridge?.showToast(
          `Removed hinge ${h.label} and merged ${pair.m1Label} & ${pair.m2Label} back together`
        );
        return;
      }
    }

    this.recomputeAndRender();
    window.__structBeamBridge?.showToast(`Removed hinge ${h.label} (kept joint ${jointLabel})`);
  }

  private syncUnitLabels(): void {
    const u = TRUSS_UNITS[this.unitSystem];
    const setAll = (cls: string, txt: string) => {
      this.root.querySelectorAll(cls).forEach((el) => {
        el.textContent = txt;
      });
    };
    setAll('.truss-u-len', u.len);
    setAll('.truss-u-force', u.force);
    setAll('.truss-u-stress', u.stress);
    setAll('.truss-u-disp', u.disp);
    setAll('.truss-u-e', u.e);
    setAll('.truss-u-a', u.area);
    const eEl = this.root.querySelector('#truss-unit-e');
    const aEl = this.root.querySelector('#truss-unit-a');
    if (eEl) eEl.textContent = u.e;
    if (aEl) aEl.textContent = u.area;

    const defE = this.root.querySelector<HTMLInputElement>('#truss-default-e');
    const defA = this.root.querySelector<HTMLInputElement>('#truss-default-a');
    if (defE && document.activeElement !== defE) defE.value = String(this.state.defaultE);
    if (defA && document.activeElement !== defA) defA.value = String(this.state.defaultA);
    this.syncHingeModeUI();
  }

  private syncJointSelects(): void {
    const u = TRUSS_UNITS[this.unitSystem];
    const jointMap = new Map(this.state.joints.map((j) => [j.id, j]));
    const html = this.state.joints
      .map((j) => `<option value="${j.id}">${escHtml(j.label)} (${fmtVal(j.x, 1)}, ${fmtVal(j.y, 1)})</option>`)
      .join('');
    ['#truss-s-joint', '#truss-l-joint', '#truss-h-joint'].forEach((sel) => {
      const el = this.root.querySelector<HTMLSelectElement>(sel);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = html || '<option value="">No joints</option>';
      if (prev && this.state.joints.some((j) => String(j.id) === prev)) {
        el.value = prev;
      }
    });

    const memSel = this.root.querySelector<HTMLSelectElement>('#truss-h-member');
    if (memSel) {
      const prevM = memSel.value;
      const mHtml = this.state.members
        .map((m) => {
          const js = jointMap.get(m.startId);
          const je = jointMap.get(m.endId);
          const L = js && je ? Math.hypot(je.x - js.x, je.y - js.y) : 0;
          return `<option value="${m.id}">${escHtml(m.label)} (${escHtml(js?.label || '?')}–${escHtml(je?.label || '?')}, L=${fmtVal(L, 2)} ${u.len})</option>`;
        })
        .join('');
      memSel.innerHTML = mHtml || '<option value="">No members</option>';
      if (prevM && this.state.members.some((m) => String(m.id) === prevM)) {
        memSel.value = prevM;
      }
    }

    this.renderQuickJointChips();
    this.updateMemberLivePreview();
    this.updateHingeSplitPreview();
  }

  private renderInventoryTables(): void {
    const u = TRUSS_UNITS[this.unitSystem];
    const jointMap = new Map(this.state.joints.map((j) => [j.id, j]));

    // Joints inventory
    const jBody = this.root.querySelector('#truss-joints-tbody')!;
    jBody.innerHTML =
      this.state.joints.length === 0
        ? `<tr><td colspan="4" class="truss-empty-cell">No joints defined</td></tr>`
        : this.state.joints
            .map(
              (j) => `
        <tr>
          <td class="mono"><strong>${escHtml(j.label)}</strong></td>
          <td class="num mono">${fmtVal(j.x, 2)}</td>
          <td class="num mono">${fmtVal(j.y, 2)}</td>
          <td class="num">
            <button type="button" class="truss-row-btn" data-edit-joint="${j.id}">Edit</button>
            <button type="button" class="truss-row-btn danger" data-del-joint="${j.id}">Del</button>
          </td>
        </tr>`
            )
            .join('');

    jBody.querySelectorAll<HTMLButtonElement>('[data-edit-joint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.editJoint);
        const j = this.state.joints.find((item) => item.id === id);
        if (!j) return;
        this.editingJointId = id;
        (this.root.querySelector('#truss-j-label') as HTMLInputElement).value = j.label;
        (this.root.querySelector('#truss-j-x') as HTMLInputElement).value = String(j.x);
        (this.root.querySelector('#truss-j-y') as HTMLInputElement).value = String(j.y);
        this.root.querySelector('#truss-j-submit')!.textContent = 'Update';
        (this.root.querySelector('#truss-j-cancel') as HTMLElement).style.display = 'inline-flex';
      });
    });

    jBody.querySelectorAll<HTMLButtonElement>('[data-del-joint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delJoint);
        this.state.joints = this.state.joints.filter((j) => j.id !== id);
        this.state.members = this.state.members.filter((m) => m.startId !== id && m.endId !== id);
        this.state.supports = this.state.supports.filter((s) => s.jointId !== id);
        this.state.loads = this.state.loads.filter((l) => l.jointId !== id);
        this.state.hinges = (this.state.hinges || []).filter((h) => h.jointId !== id);
        this.loadedJointIds = this.loadedJointIds.filter((jid) => jid !== id);
        if (this.editingJointId === id) {
          this.editingJointId = null;
          this.resetJointForm();
        }
        if (
          this.editingHingeId !== null &&
          !(this.state.hinges || []).some((h) => h.id === this.editingHingeId)
        ) {
          this.editingHingeId = null;
          this.resetHingeForm();
        }
        if (
          this.pendingDeleteHingeId !== null &&
          !(this.state.hinges || []).some((h) => h.id === this.pendingDeleteHingeId)
        ) {
          this.pendingDeleteHingeId = null;
        }
        this.recomputeAndRender();
      });
    });

    // Members inventory
    const mBody = this.root.querySelector('#truss-members-tbody')!;
    const fmtC = (v: number) => fmtVal(v, 2).replace(/\.00$/, '');
    mBody.innerHTML =
      this.state.members.length === 0
        ? `<tr><td colspan="5" class="truss-empty-cell">No members yet — enter coordinates above to add your first member</td></tr>`
        : this.state.members
            .map((m) => {
              const js = jointMap.get(m.startId);
              const je = jointMap.get(m.endId);
              const coordStr =
                js && je
                  ? `(${fmtC(js.x)},${fmtC(js.y)})→(${fmtC(je.x)},${fmtC(je.y)})`
                  : '—';
              const lenVal = js && je ? fmtVal(Math.hypot(je.x - js.x, je.y - js.y), 2) : '—';
              return `
        <tr>
          <td class="mono"><strong>${escHtml(m.label)}</strong></td>
          <td class="mono">${escHtml(js?.label || '?')}–${escHtml(je?.label || '?')}</td>
          <td class="num mono">${escHtml(coordStr)}</td>
          <td class="num mono">${escHtml(lenVal)}</td>
          <td class="num">
            <button type="button" class="truss-row-btn" data-edit-member="${m.id}">Edit</button>
            <button type="button" class="truss-row-btn danger" data-del-member="${m.id}">Del</button>
          </td>
        </tr>`;
            })
            .join('');

    mBody.querySelectorAll<HTMLButtonElement>('[data-edit-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.editMember);
        const m = this.state.members.find((item) => item.id === id);
        if (!m) return;
        const js = jointMap.get(m.startId);
        const je = jointMap.get(m.endId);
        this.editingMemberId = id;
        this.memberInputMode = 'coords';
        this.syncMemberInputModeUI();
        if (js) {
          (this.root.querySelector('#truss-m-x1') as HTMLInputElement).value = String(js.x);
          (this.root.querySelector('#truss-m-y1') as HTMLInputElement).value = String(js.y);
        }
        if (je) {
          (this.root.querySelector('#truss-m-x2') as HTMLInputElement).value = String(je.x);
          (this.root.querySelector('#truss-m-y2') as HTMLInputElement).value = String(je.y);
        }
        (this.root.querySelector('#truss-m-label') as HTMLInputElement).value = m.label;
        (this.root.querySelector('#truss-m-e') as HTMLInputElement).value =
          m.customE !== null ? String(m.customE) : '';
        (this.root.querySelector('#truss-m-a') as HTMLInputElement).value =
          m.customA !== null ? String(m.customA) : '';
        if (m.customE !== null || m.customA !== null) {
          this.memberAdvOpen = true;
          const advRow = this.root.querySelector<HTMLElement>('#truss-m-adv-row');
          const advToggle = this.root.querySelector<HTMLButtonElement>('#truss-m-adv-toggle');
          if (advRow) advRow.style.display = 'grid';
          if (advToggle) advToggle.setAttribute('aria-expanded', 'true');
        }
        this.root.querySelector('#truss-m-submit')!.textContent = 'Update';
        (this.root.querySelector('#truss-m-cancel') as HTMLElement).style.display = 'inline-flex';
        this.updateMemberLivePreview();
      });
    });

    mBody.querySelectorAll<HTMLButtonElement>('[data-del-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delMember);
        this.state.members = this.state.members.filter((m) => m.id !== id);
        if (this.editingMemberId === id) {
          this.editingMemberId = null;
          this.resetMemberForm();
        }
        this.recomputeAndRender();
      });
    });

    // Supports inventory
    const sBody = this.root.querySelector('#truss-supports-tbody')!;
    sBody.innerHTML =
      this.state.supports.length === 0
        ? `<tr><td colspan="3" class="truss-empty-cell">No supports assigned</td></tr>`
        : this.state.supports
            .map((s) => {
              const j = jointMap.get(s.jointId);
              return `
        <tr>
          <td class="mono"><strong>${escHtml(j?.label || '?')}</strong></td>
          <td>${escHtml(supportTypeLabel(s.type))}</td>
          <td class="num">
            <button type="button" class="truss-row-btn" data-edit-support="${s.id}">Edit</button>
            <button type="button" class="truss-row-btn danger" data-del-support="${s.id}">Del</button>
          </td>
        </tr>`;
            })
            .join('');

    sBody.querySelectorAll<HTMLButtonElement>('[data-edit-support]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.editSupport);
        const s = this.state.supports.find((item) => item.id === id);
        if (!s) return;
        this.editingSupportId = id;
        (this.root.querySelector('#truss-s-joint') as HTMLSelectElement).value = String(s.jointId);
        (this.root.querySelector('#truss-s-type') as HTMLSelectElement).value = s.type;
        this.root.querySelector('#truss-s-submit')!.textContent = 'Update';
        (this.root.querySelector('#truss-s-cancel') as HTMLElement).style.display = 'inline-flex';
      });
    });

    sBody.querySelectorAll<HTMLButtonElement>('[data-del-support]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delSupport);
        this.state.supports = this.state.supports.filter((s) => s.id !== id);
        if (this.editingSupportId === id) {
          this.editingSupportId = null;
          this.resetSupportForm();
        }
        this.recomputeAndRender();
      });
    });

    // Loads inventory
    const lBody = this.root.querySelector('#truss-loads-tbody')!;
    lBody.innerHTML =
      this.state.loads.length === 0
        ? `<tr><td colspan="4" class="truss-empty-cell">No nodal loads applied</td></tr>`
        : this.state.loads
            .map((l) => {
              const j = jointMap.get(l.jointId);
              return `
        <tr>
          <td class="mono"><strong>${escHtml(j?.label || '?')}</strong></td>
          <td class="num mono">${fmtSigned(l.fx, 1)} ${u.force}</td>
          <td class="num mono">${fmtSigned(l.fy, 1)} ${u.force}</td>
          <td class="num">
            <button type="button" class="truss-row-btn" data-edit-load="${l.id}">Edit</button>
            <button type="button" class="truss-row-btn danger" data-del-load="${l.id}">Del</button>
          </td>
        </tr>`;
            })
            .join('');

    lBody.querySelectorAll<HTMLButtonElement>('[data-edit-load]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.editLoad);
        const l = this.state.loads.find((item) => item.id === id);
        if (!l) return;
        this.editingLoadId = id;
        (this.root.querySelector('#truss-l-joint') as HTMLSelectElement).value = String(l.jointId);
        (this.root.querySelector('#truss-l-fx') as HTMLInputElement).value = String(l.fx);
        (this.root.querySelector('#truss-l-fy') as HTMLInputElement).value = String(l.fy);
        this.root.querySelector('#truss-l-submit')!.textContent = 'Update';
        (this.root.querySelector('#truss-l-cancel') as HTMLElement).style.display = 'inline-flex';
      });
    });

    lBody.querySelectorAll<HTMLButtonElement>('[data-del-load]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delLoad);
        this.state.loads = this.state.loads.filter((l) => l.id !== id);
        if (this.editingLoadId === id) {
          this.editingLoadId = null;
          this.resetLoadForm();
        }
        this.recomputeAndRender();
      });
    });

    // Hinges inventory
    const hinges = this.ensureHinges();
    const hBody = this.root.querySelector('#truss-hinges-tbody');
    if (hBody) {
      hBody.innerHTML =
        hinges.length === 0
          ? `<tr><td colspan="5" class="truss-empty-cell">No internal hinges defined — assign one at a joint or split a member above</td></tr>`
          : hinges
              .map((h) => {
                const j = jointMap.get(h.jointId);
                const coords = j ? `(${fmtVal(j.x, 2)}, ${fmtVal(j.y, 2)})` : '—';
                const typeLabel =
                  h.mode === 'split'
                    ? h.splitSourceMemberLabel
                      ? `Split ${h.splitSourceMemberLabel}`
                      : 'Split Member'
                    : 'Joint Hinge';
                return `
        <tr>
          <td class="mono"><strong class="truss-val-hinge">${escHtml(h.label)}</strong></td>
          <td class="mono"><strong>${escHtml(j?.label || '?')}</strong></td>
          <td class="num mono">${escHtml(coords)}</td>
          <td>${escHtml(typeLabel)}</td>
          <td class="num">
            <button type="button" class="truss-row-btn" data-edit-hinge="${h.id}">Edit</button>
            <button type="button" class="truss-row-btn danger" data-del-hinge="${h.id}">Del</button>
          </td>
        </tr>`;
              })
              .join('');

      hBody.querySelectorAll<HTMLButtonElement>('[data-edit-hinge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = Number(btn.dataset.editHinge);
          const h = hinges.find((item) => item.id === id);
          if (!h) return;
          this.editingHingeId = id;
          this.pendingDeleteHingeId = null;
          this.syncHingeDeleteBar();
          this.hingeAddMode = 'joint';
          this.syncHingeModeUI();
          (this.root.querySelector('#truss-h-joint') as HTMLSelectElement).value = String(h.jointId);
          (this.root.querySelector('#truss-h-label') as HTMLInputElement).value = h.label;
          this.root.querySelector('#truss-h-submit')!.textContent = 'Update Hinge';
          (this.root.querySelector('#truss-h-cancel') as HTMLElement).style.display = 'inline-flex';
        });
      });

      hBody.querySelectorAll<HTMLButtonElement>('[data-del-hinge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = Number(btn.dataset.delHinge);
          this.requestDeleteHinge(id);
        });
      });
    }
    this.syncHingeDeleteBar();
  }

  private syncIldControls(): void {
    const validIds = new Set(this.state.joints.map((j) => j.id));
    this.loadedJointIds = this.loadedJointIds.filter((id) => validIds.has(id));
    if (this.ildPathMode === 'bottom') {
      this.loadedJointIds = detectBottomChordJointIds(this.state);
    } else if (this.ildPathMode === 'top') {
      this.loadedJointIds = detectTopChordJointIds(this.state);
    }

    this.root
      .querySelector('#truss-path-bottom')
      ?.classList.toggle('active', this.ildPathMode === 'bottom');
    this.root
      .querySelector('#truss-path-top')
      ?.classList.toggle('active', this.ildPathMode === 'top');

    const options = buildIldTargetOptions(this.state);
    const sel = this.root.querySelector<HTMLSelectElement>('#truss-ild-target')!;
    const currentKey = this.ildTarget ? serializeIldTarget(this.ildTarget) : '';
    const hasCurrent = options.some((o) => o.value === currentKey);
    if (!hasCurrent) {
      this.ildTarget = options.length > 0 ? options[0].target : null;
    }

    const rxnOpts = options.filter((o) => o.group === 'Reactions');
    const memOpts = options.filter((o) => o.group === 'Members');
    let optHtml = '';
    if (rxnOpts.length > 0) {
      optHtml += `<optgroup label="Support Reactions">${rxnOpts
        .map((o) => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`)
        .join('')}</optgroup>`;
    }
    if (memOpts.length > 0) {
      optHtml += `<optgroup label="Truss Members">${memOpts
        .map((o) => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`)
        .join('')}</optgroup>`;
    }
    sel.innerHTML = optHtml || '<option value="">No targets</option>';
    if (this.ildTarget) sel.value = serializeIldTarget(this.ildTarget);

    const picker = this.root.querySelector('#truss-joint-picker')!;
    const sortedJoints = [...this.state.joints].sort((a, b) => a.x - b.x || a.y - b.y);
    picker.innerHTML = sortedJoints
      .map((j) => {
        const selected = this.loadedJointIds.includes(j.id);
        return `<button type="button" class="truss-joint-toggle ${selected ? 'active' : ''}" data-pick-joint="${j.id}">${escHtml(j.label)}</button>`;
      })
      .join('');

    picker.querySelectorAll<HTMLButtonElement>('[data-pick-joint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.pickJoint);
        this.ildPathMode = 'custom';
        if (this.loadedJointIds.includes(id)) {
          this.loadedJointIds = this.loadedJointIds.filter((x) => x !== id);
        } else {
          this.loadedJointIds = [...this.loadedJointIds, id];
          const map = new Map(this.state.joints.map((j) => [j.id, j]));
          this.loadedJointIds.sort((a, b) => (map.get(a)?.x ?? 0) - (map.get(b)?.x ?? 0));
        }
        this.ildProbeX = null;
        this.recomputeIldAndRender();
      });
    });
  }

  private recordUndoSnapshot(): void {
    if (this.suppressHistoryPush) return;
    const snap = JSON.stringify({
      state: this.state,
      loadedJointIds: this.loadedJointIds,
      ildPathMode: this.ildPathMode,
    });
    if (snap === this.lastRecordedStateSig) return;
    if (this.lastRecordedStateSig) {
      this.undoStack.push(this.lastRecordedStateSig);
      if (this.undoStack.length > 40) this.undoStack.shift();
      this.redoStack = [];
    }
    this.lastRecordedStateSig = snap;
    this.syncUndoButtonsUI();
  }

  private syncUndoButtonsUI(): void {
    const undoBtn = this.root.querySelector<HTMLButtonElement>('#truss-undo-btn');
    const redoBtn = this.root.querySelector<HTMLButtonElement>('#truss-redo-btn');
    if (undoBtn) undoBtn.disabled = this.undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = this.redoStack.length === 0;
  }

  private applySnapshotJson(raw: string): void {
    try {
      const parsed = JSON.parse(raw) as {
        state: TrussState;
        loadedJointIds: number[];
        ildPathMode: 'bottom' | 'top' | 'custom';
      };
      this.suppressHistoryPush = true;
      this.state = parsed.state;
      this.ensureHinges();
      this.loadedJointIds = parsed.loadedJointIds || detectBottomChordJointIds(this.state);
      this.ildPathMode = parsed.ildPathMode || 'bottom';
      this.lastRecordedStateSig = raw;
      this.clearAllEdits();
      this.recomputeAndRender();
    } finally {
      this.suppressHistoryPush = false;
      this.syncUndoButtonsUI();
    }
  }

  private undoTruss(): void {
    if (this.undoStack.length === 0) return;
    const prev = this.undoStack.pop()!;
    if (this.lastRecordedStateSig) this.redoStack.push(this.lastRecordedStateSig);
    this.applySnapshotJson(prev);
    window.__structBeamBridge?.showToast('Undid last truss change');
  }

  private redoTruss(): void {
    if (this.redoStack.length === 0) return;
    const next = this.redoStack.pop()!;
    if (this.lastRecordedStateSig) this.undoStack.push(this.lastRecordedStateSig);
    this.applySnapshotJson(next);
    window.__structBeamBridge?.showToast('Redid truss change');
  }

  private seedStarterBay(kind: 'triangle' | 'panel'): void {
    const w = this.unitSystem === 'US' ? 12 : 4;
    const h = this.unitSystem === 'US' ? 10 : 3;
    const P = this.unitSystem === 'US' ? -20 : -50;
    if (kind === 'triangle') {
      const j1 = this.findOrCreateJoint(0, 0);
      const j2 = this.findOrCreateJoint(w, 0);
      const j3 = this.findOrCreateJoint(w / 2, h);
      const pairs: Array<[number, number]> = [
        [j1.id, j2.id],
        [j1.id, j3.id],
        [j2.id, j3.id],
      ];
      for (const [sId, eId] of pairs) {
        const id = this.state.nextMemberId++;
        this.state.members.push({ id, label: `M${id}`, startId: sId, endId: eId, customE: null, customA: null });
      }
      this.state.supports = [
        { id: this.state.nextSupportId++, jointId: j1.id, type: 'pin' },
        { id: this.state.nextSupportId++, jointId: j2.id, type: 'roller_h' },
      ];
      this.state.loads = [{ id: this.state.nextLoadId++, jointId: j3.id, fx: 0, fy: P }];
      window.__structBeamBridge?.showToast('Added 1-Bay Triangle — use Repeat Panel or Mirror Symmetry to expand');
    } else {
      const j1 = this.findOrCreateJoint(0, 0);
      const j2 = this.findOrCreateJoint(w, 0);
      const j3 = this.findOrCreateJoint(0, h);
      const j4 = this.findOrCreateJoint(w, h);
      const pairs: Array<[number, number]> = [
        [j1.id, j2.id],
        [j3.id, j4.id],
        [j1.id, j3.id],
        [j2.id, j4.id],
        [j1.id, j4.id],
      ];
      for (const [sId, eId] of pairs) {
        const id = this.state.nextMemberId++;
        this.state.members.push({ id, label: `M${id}`, startId: sId, endId: eId, customE: null, customA: null });
      }
      this.state.supports = [
        { id: this.state.nextSupportId++, jointId: j1.id, type: 'pin' },
        { id: this.state.nextSupportId++, jointId: j2.id, type: 'roller_h' },
      ];
      this.state.loads = [{ id: this.state.nextLoadId++, jointId: j4.id, fx: 0, fy: P }];
      window.__structBeamBridge?.showToast('Added 1-Bay Panel — click Repeat Panel or Mirror Symmetry to build full span');
    }
    this.loadedJointIds = detectBottomChordJointIds(this.state);
    this.recomputeAndRender();
  }

  private toggleHelperMemberSelection(memberId: number): void {
    if (this.selectedHelperMemberIds.has(memberId)) {
      this.selectedHelperMemberIds.delete(memberId);
    } else {
      this.selectedHelperMemberIds.add(memberId);
    }
    if (this.selectedHelperMemberIds.size === 0) {
      this.mirrorModeOpen = false;
    }
    this.syncGeometryHelpersUI();
    this.renderCanvases();
  }

  private getSelectedHelperMembers() {
    return this.state.members.filter((m) => this.selectedHelperMemberIds.has(m.id));
  }

  private getSelectedHelperJoints(selectedMembers = this.getSelectedHelperMembers()): TrussJoint[] {
    const jIds = new Set<number>();
    for (const m of selectedMembers) {
      jIds.add(m.startId);
      jIds.add(m.endId);
    }
    return this.state.joints.filter((j) => jIds.has(j.id));
  }

  private initMirrorDefaultsForSelection(): void {
    const selJoints = this.getSelectedHelperJoints();
    const refJoints = selJoints.length > 0 ? selJoints : this.state.joints;
    if (refJoints.length === 0) return;
    const xs = refJoints.map((j) => j.x);
    const ys = refJoints.map((j) => j.y);
    const xMax = cleanNum(Math.max(...xs), 4);
    const yMax = cleanNum(Math.max(...ys), 4);
    const yMin = cleanNum(Math.min(...ys), 4);

    if (this.mirrorAxisType === 'vertical') {
      this.mirrorAxisVal = xMax;
    } else if (this.mirrorAxisType === 'horizontal') {
      this.mirrorAxisVal = yMin;
    } else {
      this.mirrorP1 = { x: xMax, y: yMin };
      this.mirrorP2 = { x: xMax, y: Math.abs(yMax - yMin) > 1e-4 ? yMax : cleanNum(yMin + 1, 4) };
      this.mirrorPickNext = 1;
    }
  }

  private handleConnectJointClick(jointId: number): void {
    const jt = this.state.joints.find((j) => j.id === jointId);
    if (!jt) return;

    if (this.connectStartJointId === null) {
      this.connectStartJointId = jointId;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      return;
    }

    if (this.connectStartJointId === jointId) {
      // Clicking the same joint cancels the start selection
      this.connectStartJointId = null;
      this.connectCursorPx = null;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      return;
    }

    const startId = this.connectStartJointId;
    const endId = jointId;
    const js = this.state.joints.find((j) => j.id === startId);
    if (!js) {
      this.connectStartJointId = jointId;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      return;
    }

    const exists = this.state.members.some(
      (m) => (m.startId === startId && m.endId === endId) || (m.startId === endId && m.endId === startId)
    );
    if (exists) {
      this.connectStartJointId = null;
      this.connectCursorPx = null;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      window.__structBeamBridge?.showToast(`Member between ${js.label} and ${jt.label} already exists`);
      return;
    }

    const id = this.state.nextMemberId++;
    const label = `M${id}`;
    this.state.members.push({
      id,
      label,
      startId,
      endId,
      customE: null,
      customA: null,
    });

    this.connectStartJointId = null;
    this.connectCursorPx = null;
    if (this.ildPathMode === 'bottom') this.loadedJointIds = detectBottomChordJointIds(this.state);
    else if (this.ildPathMode === 'top') this.loadedJointIds = detectTopChordJointIds(this.state);

    this.recomputeAndRender();
    window.__structBeamBridge?.showToast(`Added ${label} (${js.label} → ${jt.label})`);
  }

  private toggleMirrorAxisPanel(): void {
    if (this.mirrorModeOpen) {
      this.mirrorModeOpen = false;
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      return;
    }
    if (this.selectedHelperMemberIds.size === 0) {
      window.__structBeamBridge?.showToast('Select the member(s) to mirror first (click on diagram or chips)');
      return;
    }
    this.connectMode = false;
    this.connectStartJointId = null;
    this.connectCursorPx = null;
    this.initMirrorDefaultsForSelection();
    this.mirrorModeOpen = true;
    this.syncGeometryHelpersUI();
    this.renderCanvases();
  }

  private setMirrorAxisType(nextType: 'vertical' | 'horizontal' | 'line'): void {
    this.mirrorAxisType = nextType;
    this.initMirrorDefaultsForSelection();
    this.syncGeometryHelpersUI();
    this.renderCanvases();
  }

  private pickMirrorJointOnDiagram(jointId: number): void {
    const jt = this.state.joints.find((j) => j.id === jointId);
    if (!jt) return;
    const u = TRUSS_UNITS[this.unitSystem];
    if (this.mirrorAxisType === 'vertical') {
      this.mirrorAxisVal = cleanNum(jt.x, 4);
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      window.__structBeamBridge?.showToast(`Mirror axis set to x = ${this.mirrorAxisVal} ${u.len} (${jt.label})`);
    } else if (this.mirrorAxisType === 'horizontal') {
      this.mirrorAxisVal = cleanNum(jt.y, 4);
      this.syncGeometryHelpersUI();
      this.renderCanvases();
      window.__structBeamBridge?.showToast(`Mirror axis set to y = ${this.mirrorAxisVal} ${u.len} (${jt.label})`);
    } else {
      if (this.mirrorPickNext === 1) {
        this.mirrorP1 = { x: cleanNum(jt.x, 4), y: cleanNum(jt.y, 4) };
        this.mirrorPickNext = 2;
        this.syncGeometryHelpersUI();
        this.renderCanvases();
        window.__structBeamBridge?.showToast(`Mirror P1 set to ${jt.label} (${jt.x}, ${jt.y}) — tap 2nd joint for P2`);
      } else {
        if (this.mirrorP1 && Math.hypot(jt.x - this.mirrorP1.x, jt.y - this.mirrorP1.y) < 1e-5) {
          window.__structBeamBridge?.showToast('Pick a different 2nd joint for P2');
          return;
        }
        this.mirrorP2 = { x: cleanNum(jt.x, 4), y: cleanNum(jt.y, 4) };
        this.mirrorPickNext = 1;
        this.syncGeometryHelpersUI();
        this.renderCanvases();
        window.__structBeamBridge?.showToast(`Mirror line set through ${jt.label} (${jt.x}, ${jt.y})`);
      }
    }
  }

  private getMirrorAxisEndpoints(): {
    ax1: number;
    ay1: number;
    ax2: number;
    ay2: number;
    label: string;
    pickPoints: Array<{ x: number; y: number; tag: string }>;
  } | null {
    const u = TRUSS_UNITS[this.unitSystem];
    if (this.mirrorAxisType === 'vertical') {
      const x0 = this.mirrorAxisVal;
      if (!Number.isFinite(x0)) return null;
      return {
        ax1: x0,
        ay1: 0,
        ax2: x0,
        ay2: 1,
        label: `Mirror x = ${cleanNum(x0, 3)} ${u.len}`,
        pickPoints: [],
      };
    }
    if (this.mirrorAxisType === 'horizontal') {
      const y0 = this.mirrorAxisVal;
      if (!Number.isFinite(y0)) return null;
      return {
        ax1: 0,
        ay1: y0,
        ax2: 1,
        ay2: y0,
        label: `Mirror y = ${cleanNum(y0, 3)} ${u.len}`,
        pickPoints: [],
      };
    }
    if (!this.mirrorP1 || !this.mirrorP2) return null;
    if (Math.hypot(this.mirrorP2.x - this.mirrorP1.x, this.mirrorP2.y - this.mirrorP1.y) < 1e-6) {
      return null;
    }
    return {
      ax1: this.mirrorP1.x,
      ay1: this.mirrorP1.y,
      ax2: this.mirrorP2.x,
      ay2: this.mirrorP2.y,
      label: `Mirror (${cleanNum(this.mirrorP1.x, 2)}, ${cleanNum(this.mirrorP1.y, 2)}) → (${cleanNum(this.mirrorP2.x, 2)}, ${cleanNum(this.mirrorP2.y, 2)})`,
      pickPoints: [
        { x: this.mirrorP1.x, y: this.mirrorP1.y, tag: 'P1' },
        { x: this.mirrorP2.x, y: this.mirrorP2.y, tag: 'P2' },
      ],
    };
  }

  private reflectPointAcrossLine(
    x: number,
    y: number,
    ax1: number,
    ay1: number,
    ax2: number,
    ay2: number
  ): { x: number; y: number } {
    const dx = ax2 - ax1;
    const dy = ay2 - ay1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) return { x, y };
    const t = ((x - ax1) * dx + (y - ay1) * dy) / lenSq;
    const fx = ax1 + t * dx;
    const fy = ay1 + t * dy;
    return {
      x: cleanNum(2 * fx - x, 4),
      y: cleanNum(2 * fy - y, 4),
    };
  }

  private buildMirrorPreview(): TrussMirrorLinePreview | null {
    if (!this.geomToolsOpen || !this.mirrorModeOpen || this.activeSection !== 'model') return null;
    const selectedMembers = this.getSelectedHelperMembers();
    if (selectedMembers.length === 0) return null;
    const axis = this.getMirrorAxisEndpoints();
    if (!axis) return null;

    const jointMap = new Map(this.state.joints.map((j) => [j.id, j]));
    const ghostSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (const m of selectedMembers) {
      const js = jointMap.get(m.startId);
      const je = jointMap.get(m.endId);
      if (!js || !je) continue;
      const p1 = this.reflectPointAcrossLine(js.x, js.y, axis.ax1, axis.ay1, axis.ax2, axis.ay2);
      const p2 = this.reflectPointAcrossLine(je.x, je.y, axis.ax1, axis.ay1, axis.ax2, axis.ay2);
      ghostSegments.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
    }

    return {
      axisType: this.mirrorAxisType,
      ax1: axis.ax1,
      ay1: axis.ay1,
      ax2: axis.ax2,
      ay2: axis.ay2,
      axisLabel: axis.label,
      ghostSegments,
      pickPoints: axis.pickPoints,
    };
  }

  private applyMirrorSymmetry(): void {
    const selectedMembers = this.getSelectedHelperMembers();
    if (selectedMembers.length === 0) {
      window.__structBeamBridge?.showToast('Select one or more members first');
      return;
    }
    const axis = this.getMirrorAxisEndpoints();
    if (!axis) {
      window.__structBeamBridge?.showToast('Define a valid mirror line first');
      return;
    }

    const selJoints = this.getSelectedHelperJoints(selectedMembers);
    const mirrorJointMap = new Map<number, number>();
    for (const j of selJoints) {
      const p = this.reflectPointAcrossLine(j.x, j.y, axis.ax1, axis.ay1, axis.ax2, axis.ay2);
      const target = this.findOrCreateJoint(p.x, p.y);
      mirrorJointMap.set(j.id, target.id);
    }

    const hasMemberBetween = (a: number, b: number) =>
      this.state.members.some(
        (m) => (m.startId === a && m.endId === b) || (m.startId === b && m.endId === a)
      );

    let addedMembers = 0;
    for (const m of selectedMembers) {
      const ms = mirrorJointMap.get(m.startId);
      const me = mirrorJointMap.get(m.endId);
      if (!ms || !me || ms === me || hasMemberBetween(ms, me)) continue;
      const id = this.state.nextMemberId++;
      this.state.members.push({
        id,
        label: `M${id}`,
        startId: ms,
        endId: me,
        customE: m.customE,
        customA: m.customA,
      });
      addedMembers++;
    }

    this.mirrorModeOpen = false;
    if (this.ildPathMode === 'bottom') this.loadedJointIds = detectBottomChordJointIds(this.state);
    else if (this.ildPathMode === 'top') this.loadedJointIds = detectTopChordJointIds(this.state);

    this.recomputeAndRender();
    if (addedMembers > 0) {
      window.__structBeamBridge?.showToast(
        `Mirrored ${selectedMembers.length} selected member${selectedMembers.length > 1 ? 's' : ''} (+${addedMembers} new)`
      );
    } else {
      window.__structBeamBridge?.showToast('Mirrored members already exist on that side');
    }
  }

  private repeatTrussPanel(): void {
    const selectedMembers = this.getSelectedHelperMembers();
    if (selectedMembers.length === 0) {
      window.__structBeamBridge?.showToast('Select one or more members on the diagram first to repeat');
      return;
    }
    const selJoints = this.getSelectedHelperJoints(selectedMembers);
    if (selJoints.length < 2) {
      window.__structBeamBridge?.showToast('Selected members need at least 2 joints');
      return;
    }

    const xMin = Math.min(...selJoints.map((j) => j.x));
    const xMax = Math.max(...selJoints.map((j) => j.x));
    const autoDx = cleanNum(xMax - xMin, 4);

    const dxInp = this.root.querySelector<HTMLInputElement>('#truss-repeat-dx');
    const dyInp = this.root.querySelector<HTMLInputElement>('#truss-repeat-dy');
    const copiesSel = this.root.querySelector<HTMLSelectElement>('#truss-repeat-copies');

    const rawDx = dxInp && dxInp.value.trim() !== '' ? parseFloat(dxInp.value) : NaN;
    const rawDy = dyInp && dyInp.value.trim() !== '' ? parseFloat(dyInp.value) : 0;
    const dx = Number.isFinite(rawDx) ? rawDx : autoDx;
    const dy = Number.isFinite(rawDy) ? rawDy : 0;
    const copies = Math.max(1, Math.min(8, parseInt(copiesSel?.value || '1', 10) || 1));

    if (Math.hypot(dx, dy) < 1e-4) {
      window.__structBeamBridge?.showToast('Enter a non-zero offset Δx or Δy to repeat');
      return;
    }

    const hasMemberBetween = (a: number, b: number) =>
      this.state.members.some(
        (m) => (m.startId === a && m.endId === b) || (m.startId === b && m.endId === a)
      );

    let addedMembers = 0;
    for (let c = 1; c <= copies; c++) {
      const shiftX = cleanNum(dx * c, 4);
      const shiftY = cleanNum(dy * c, 4);
      const copyMap = new Map<number, number>();
      for (const j of selJoints) {
        const nj = this.findOrCreateJoint(cleanNum(j.x + shiftX, 4), cleanNum(j.y + shiftY, 4));
        copyMap.set(j.id, nj.id);
      }
      for (const m of selectedMembers) {
        const ns = copyMap.get(m.startId);
        const ne = copyMap.get(m.endId);
        if (!ns || !ne || ns === ne || hasMemberBetween(ns, ne)) continue;
        const id = this.state.nextMemberId++;
        this.state.members.push({
          id,
          label: `M${id}`,
          startId: ns,
          endId: ne,
          customE: m.customE,
          customA: m.customA,
        });
        addedMembers++;
      }
    }

    if (this.ildPathMode === 'bottom') this.loadedJointIds = detectBottomChordJointIds(this.state);
    else if (this.ildPathMode === 'top') this.loadedJointIds = detectTopChordJointIds(this.state);

    this.recomputeAndRender();
    if (addedMembers > 0) {
      window.__structBeamBridge?.showToast(
        `Repeated ${selectedMembers.length} selected member${selectedMembers.length > 1 ? 's' : ''} ×${copies} (+${addedMembers} new)`
      );
    } else {
      window.__structBeamBridge?.showToast('Repeated members already exist at those coordinates');
    }
  }

  private syncGeometryHelpersUI(): void {
    // Prune deleted member IDs from selection
    const validIds = new Set(this.state.members.map((m) => m.id));
    for (const id of [...this.selectedHelperMemberIds]) {
      if (!validIds.has(id)) this.selectedHelperMemberIds.delete(id);
    }
    if (this.selectedHelperMemberIds.size === 0) {
      this.mirrorModeOpen = false;
    }

    const emptyGuide = this.root.querySelector<HTMLElement>('#truss-empty-guide');
    const helpersBar = this.root.querySelector<HTMLElement>('#truss-geom-helpers');
    const toolsBtn = this.root.querySelector<HTMLButtonElement>('#truss-tools-toggle-btn');
    const connectBtn = this.root.querySelector<HTMLButtonElement>('#truss-connect-btn');
    const connectLbl = this.root.querySelector<HTMLElement>('#truss-connect-lbl');
    const dxInp = this.root.querySelector<HTMLInputElement>('#truss-repeat-dx');
    const isEmpty = this.state.joints.length === 0 && this.state.members.length === 0;
    const hasMembers = this.state.members.length > 0;
    const canConnect = this.state.joints.length >= 2;
    if (!canConnect) {
      this.connectMode = false;
      this.connectStartJointId = null;
      this.connectCursorPx = null;
    } else if (
      this.connectStartJointId !== null &&
      !this.state.joints.some((j) => j.id === this.connectStartJointId)
    ) {
      this.connectStartJointId = null;
    }
    if (emptyGuide) emptyGuide.style.display = isEmpty ? 'flex' : 'none';
    if (connectBtn) {
      connectBtn.style.display = canConnect ? 'inline-flex' : 'none';
      connectBtn.classList.toggle('active', this.connectMode);
      connectBtn.setAttribute('aria-pressed', this.connectMode ? 'true' : 'false');
    }
    if (connectLbl) {
      if (!this.connectMode) {
        connectLbl.textContent = 'Connect Joints';
      } else if (this.connectStartJointId !== null) {
        const sj = this.state.joints.find((j) => j.id === this.connectStartJointId);
        connectLbl.textContent = sj ? `From ${sj.label} → Pick Joint` : 'Pick 2nd Joint';
      } else {
        connectLbl.textContent = 'Connecting (Pick Joint)';
      }
    }
    if (toolsBtn) toolsBtn.style.display = hasMembers ? 'inline-flex' : 'none';
    if (helpersBar) helpersBar.style.display = hasMembers && this.geomToolsOpen ? 'flex' : 'none';

    // Update selection counter & clickable member chips
    const countEl = this.root.querySelector<HTMLElement>('#truss-sel-count');
    if (countEl) {
      const n = this.selectedHelperMemberIds.size;
      countEl.textContent = n === 0 ? 'Tap members on diagram' : `${n} selected`;
      countEl.classList.toggle('has-sel', n > 0);
    }

    const chipsEl = this.root.querySelector<HTMLElement>('#truss-sel-chips');
    if (chipsEl && hasMembers && this.geomToolsOpen) {
      chipsEl.innerHTML = this.state.members
        .map((m) => {
          const active = this.selectedHelperMemberIds.has(m.id);
          return `<button type="button" class="truss-sel-chip mono${active ? ' active' : ''}" data-sel-member="${m.id}" title="Toggle ${escHtml(m.label)}">${escHtml(m.label)}</button>`;
        })
        .join('');
      chipsEl.querySelectorAll<HTMLButtonElement>('[data-sel-member]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = parseInt(btn.dataset.selMember || '', 10);
          if (Number.isFinite(id)) this.toggleHelperMemberSelection(id);
        });
      });
    }

    // Auto-hint Δx from SELECTED members' bounding width (fixes whole-truss auto-span issue!)
    const selJoints = this.getSelectedHelperJoints();
    if (dxInp && document.activeElement !== dxInp) {
      const refJoints = selJoints.length >= 2 ? selJoints : this.state.joints;
      if (refJoints.length >= 2) {
        const xs = refJoints.map((j) => j.x);
        const span = cleanNum(Math.max(...xs) - Math.min(...xs), 3);
        dxInp.placeholder = span > 0 ? String(span) : '0';
      }
    }

    // Mirror Axis chooser panel state
    const mirrorBtn = this.root.querySelector<HTMLButtonElement>('#truss-mirror-btn');
    const mirrorPanel = this.root.querySelector<HTMLElement>('#truss-mirror-panel');
    if (mirrorBtn) {
      mirrorBtn.classList.toggle('active', this.mirrorModeOpen);
      mirrorBtn.setAttribute('aria-expanded', this.mirrorModeOpen ? 'true' : 'false');
    }
    if (mirrorPanel) {
      mirrorPanel.style.display = this.mirrorModeOpen ? 'flex' : 'none';
    }
    if (this.mirrorModeOpen) {
      this.root.querySelectorAll<HTMLButtonElement>('[data-mirror-axis]').forEach((b) => {
        b.classList.toggle('active', b.dataset.mirrorAxis === this.mirrorAxisType);
      });
      const singleWrap = this.root.querySelector<HTMLElement>('#truss-mirror-single-wrap');
      const lineWrap = this.root.querySelector<HTMLElement>('#truss-mirror-line-wrap');
      const valLbl = this.root.querySelector<HTMLElement>('#truss-mirror-val-lbl');
      const valInp = this.root.querySelector<HTMLInputElement>('#truss-mirror-val');
      const hintEl = this.root.querySelector<HTMLElement>('#truss-mirror-hint');

      if (singleWrap) singleWrap.style.display = this.mirrorAxisType === 'line' ? 'none' : 'inline-flex';
      if (lineWrap) lineWrap.style.display = this.mirrorAxisType === 'line' ? 'inline-flex' : 'none';
      if (valLbl) valLbl.textContent = this.mirrorAxisType === 'horizontal' ? 'y =' : 'x =';
      if (valInp && document.activeElement !== valInp) {
        valInp.value = String(cleanNum(this.mirrorAxisVal, 4));
      }
      if (this.mirrorAxisType === 'line') {
        const x1El = this.root.querySelector<HTMLInputElement>('#truss-mirror-x1');
        const y1El = this.root.querySelector<HTMLInputElement>('#truss-mirror-y1');
        const x2El = this.root.querySelector<HTMLInputElement>('#truss-mirror-x2');
        const y2El = this.root.querySelector<HTMLInputElement>('#truss-mirror-y2');
        if (this.mirrorP1) {
          if (x1El && document.activeElement !== x1El) x1El.value = String(cleanNum(this.mirrorP1.x, 4));
          if (y1El && document.activeElement !== y1El) y1El.value = String(cleanNum(this.mirrorP1.y, 4));
        }
        if (this.mirrorP2) {
          if (x2El && document.activeElement !== x2El) x2El.value = String(cleanNum(this.mirrorP2.x, 4));
          if (y2El && document.activeElement !== y2El) y2El.value = String(cleanNum(this.mirrorP2.y, 4));
        }
      }
      if (hintEl) {
        if (this.mirrorAxisType === 'vertical') {
          hintEl.textContent = 'Tap any joint on diagram to set x';
        } else if (this.mirrorAxisType === 'horizontal') {
          hintEl.textContent = 'Tap any joint on diagram to set y';
        } else {
          hintEl.textContent =
            this.mirrorPickNext === 1
              ? 'Tap 1st joint on diagram (P1)'
              : 'Tap 2nd joint on diagram (P2)';
        }
      }
    }
  }

  private recomputeAndRender(): void {
    this.recordUndoSnapshot();
    this.syncUnitLabels();
    this.syncJointSelects();
    this.syncGeometryHelpersUI();
    this.renderInventoryTables();
    this.result = solveTruss(this.state, this.unitSystem);
    this.renderHeaderAndSummary();
    this.renderResultsTables();
    this.renderHandCalcSection();
    this.renderJointFbdInspector();
    this.recomputeIldAndRender();
  }

  private recomputeIldAndRender(): void {
    this.syncIldControls();
    if (this.ildTarget && this.result.stable) {
      this.ildResult = computeTrussIld(
        this.state,
        this.unitSystem,
        this.loadedJointIds,
        this.ildTarget
      );
    } else if (this.ildTarget) {
      this.ildResult = {
        valid: false,
        message: this.result.warningMessage || 'Resolve stability issues to generate ILD.',
        target: this.ildTarget,
        targetLabel: '',
        targetShortLabel: '',
        unitLabel: this.unitSystem === 'US' ? 'kip/kip' : 'kN/kN',
        loadedJointIds: this.loadedJointIds,
        points: [],
        xMin: 0,
        xMax: 1,
        maxPos: null,
        minNeg: null,
        maxAbs: null,
      };
    } else {
      this.ildResult = null;
    }

    this.renderIldStats();
    this.renderIldProbeText();
    this.renderIldQueue();
    this.renderMovingLoadAxlesList();
    this.recomputeMovingLoadEnvelope();
    this.renderCanvases();
  }

  private renderIldQueue(): void {
    // Prune any queued targets whose member or support was deleted
    const options = buildIldTargetOptions(this.state);
    const labelByKey = new Map(options.map((o) => [o.value, o.label]));
    this.ildQueue = this.ildQueue.filter((t) => labelByKey.has(serializeIldTarget(t)));

    const countEl = this.root.querySelector('#truss-ild-queue-count');
    const chipsEl = this.root.querySelector('#truss-ild-queue-chips');
    const clearBtn = this.root.querySelector<HTMLButtonElement>('#truss-ild-queue-clear');
    const exportBtn = this.root.querySelector<HTMLButtonElement>('#truss-ild-export-all-btn');
    if (!chipsEl || !countEl) return;

    countEl.textContent = String(this.ildQueue.length);
    if (clearBtn) clearBtn.style.display = this.ildQueue.length > 0 ? '' : 'none';
    if (exportBtn) {
      exportBtn.textContent =
        this.ildQueue.length > 1
          ? `Export All ${this.ildQueue.length} ILDs (PDF)`
          : 'Export ILD PDF';
    }

    if (this.ildQueue.length === 0) {
      chipsEl.innerHTML = `<span class="truss-ild-queue-empty">Click "+ Add ILD" above to collect multiple members or reactions for one PDF</span>`;
      return;
    }

    const activeKey = this.ildTarget ? serializeIldTarget(this.ildTarget) : '';
    chipsEl.innerHTML = this.ildQueue
      .map((t, idx) => {
        const key = serializeIldTarget(t);
        const fullLbl = labelByKey.get(key) || key;
        const shortLbl = fullLbl.replace(/^Member\s+/i, '').replace(/^Reaction\s+/i, '');
        const isCurrent = key === activeKey;
        return `<span class="truss-ild-chip ${isCurrent ? 'active' : ''}">
          <button type="button" class="truss-ild-chip-sel mono" data-queue-select="${idx}" title="${escHtml(fullLbl)}">${escHtml(shortLbl)}</button>
          <button type="button" class="truss-ild-chip-rm" data-queue-remove="${idx}" aria-label="Remove ${escHtml(shortLbl)}">&times;</button>
        </span>`;
      })
      .join('');

    chipsEl.querySelectorAll<HTMLButtonElement>('[data-queue-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.queueSelect);
        const t = this.ildQueue[idx];
        if (!t) return;
        this.ildTarget = { ...t };
        this.ildProbeX = null;
        this.recomputeIldAndRender();
      });
    });

    chipsEl.querySelectorAll<HTMLButtonElement>('[data-queue-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.queueRemove);
        this.ildQueue.splice(idx, 1);
        this.renderIldQueue();
      });
    });
  }

  private renderHeaderAndSummary(): void {
    const r = this.result;
    const u = TRUSS_UNITS[this.unitSystem];
    const titleEl = this.root.querySelector('#truss-figure-title');
    if (titleEl) titleEl.textContent = this.state.presetName || '2D Truss';

    const hingeLeg = this.root.querySelector<HTMLElement>('#truss-leg-hinge');
    if (hingeLeg) {
      hingeLeg.style.display = (this.state.hinges || []).length > 0 ? 'inline-flex' : 'none';
    }

    const banner = this.root.querySelector('#truss-stability-banner')!;
    const msgEl = this.root.querySelector('#truss-stability-msg')!;
    const isBlankCustom = this.state.joints.length === 0 && this.state.members.length === 0;
    if (!r.stable && !isBlankCustom) {
      banner.classList.add('visible');
      msgEl.textContent = r.warningMessage;
    } else {
      banner.classList.remove('visible');
      msgEl.textContent = '';
    }

    const sumEl = this.root.querySelector('#truss-results-summary')!;
    if (isBlankCustom) {
      sumEl.textContent = 'Add members, supports, and loads to solve';
      return;
    }
    if (!r.stable) {
      sumEl.textContent = 'Unstable mechanism';
      return;
    }
    const maxT = r.maxTension ? `+${fmtVal(r.maxTension.axialForce, 1)} ${u.force}` : `0`;
    const maxC = r.maxCompression ? `${fmtVal(r.maxCompression.axialForce, 1)} ${u.force}` : `0`;
    const maxD = r.maxDisplacement ? `${fmtVal(r.maxDisplacement.uMag, 2)} ${u.disp}` : `0`;
    sumEl.innerHTML = `Max T: <strong class="truss-val-tens">${escHtml(maxT)}</strong> · Max C: <strong class="truss-val-comp">${escHtml(maxC)}</strong> · Max |u|: <strong>${escHtml(maxD)}</strong>`;
  }

  private renderIldStats(): void {
    const statsEl = this.root.querySelector('#truss-ild-stats')!;
    const subEl = this.root.querySelector('#truss-ild-subtitle')!;
    const ild = this.ildResult;
    if (!ild || !ild.valid) {
      subEl.textContent = 'Unit downward load moving along loaded joints';
      statsEl.innerHTML = '';
      return;
    }
    subEl.textContent = ild.targetLabel;
    const posStr = ild.maxPos ? `${fmtSigned(ild.maxPos.ordinate, 3)} (${ild.maxPos.jointLabel})` : '0.000';
    const negStr = ild.minNeg ? `${fmtSigned(ild.minNeg.ordinate, 3)} (${ild.minNeg.jointLabel})` : '0.000';
    statsEl.innerHTML = `
      <span>Max (+): <strong class="mono truss-val-tens">${escHtml(posStr)}</strong></span>
      <span class="truss-sep" aria-hidden="true">·</span>
      <span>Min (−): <strong class="mono truss-val-comp">${escHtml(negStr)}</strong></span>
    `;
  }

  private renderIldProbeText(): void {
    const probeEl = this.root.querySelector('#truss-ild-probe')!;
    const ild = this.ildResult;
    const u = TRUSS_UNITS[this.unitSystem];
    if (!ild || !ild.valid) {
      probeEl.textContent = ild?.message || 'Select a target and loaded chord.';
      return;
    }
    if (this.ildProbeX === null) {
      probeEl.textContent = 'Hover chart to probe exact ordinates';
      return;
    }
    const sample = evaluateTrussIldAtX(ild, this.ildProbeX);
    if (!sample) return;
    const tag = sample.snappedJoint ? `${sample.snappedJoint} · ` : '';
    probeEl.textContent = `${tag}x = ${fmtVal(sample.x, 2)} ${u.len} → ${fmtSigned(sample.ordinate, 3)} ${ild.unitLabel}`;
  }

  private renderResultsTables(): void {
    const r = this.result;
    const u = TRUSS_UNITS[this.unitSystem];

    const rxnBody = this.root.querySelector('#truss-res-reactions-tbody')!;
    const memBody = this.root.querySelector('#truss-res-members-tbody')!;
    const dispBody = this.root.querySelector('#truss-res-disp-tbody')!;

    if (!r.stable) {
      rxnBody.innerHTML = `<tr><td colspan="6" class="truss-empty-cell">Resolve stability to view reactions.</td></tr>`;
      memBody.innerHTML = `<tr><td colspan="8" class="truss-empty-cell">Resolve stability to view member forces.</td></tr>`;
      dispBody.innerHTML = `<tr><td colspan="6" class="truss-empty-cell">Resolve stability to view displacements.</td></tr>`;
      return;
    }

    rxnBody.innerHTML = r.reactions
      .map(
        (rx) => `
      <tr>
        <td class="mono"><strong>${escHtml(rx.jointLabel)}</strong></td>
        <td>${escHtml(supportShortLabel(rx.type))}</td>
        <td class="num mono">(${fmtVal(rx.x, 2)}, ${fmtVal(rx.y, 2)})</td>
        <td class="num mono">${rx.rx !== null ? `${fmtSigned(rx.rx, 2)}` : '—'}</td>
        <td class="num mono">${rx.ry !== null ? `${fmtSigned(rx.ry, 2)}` : '—'}</td>
        <td class="num"><button type="button" class="truss-row-btn" data-open-fbd="${rx.jointId}">FBD</button></td>
      </tr>`
      )
      .join('');

    memBody.innerHTML = r.members
      .map((m) => {
        const cls =
          m.classification === 'T'
            ? 'truss-val-tens'
            : m.classification === 'C'
              ? 'truss-val-comp'
              : 'truss-val-zero';
        const stateText =
          m.classification === 'T'
            ? 'Tension (+T)'
            : m.classification === 'C'
              ? 'Compression (−C)'
              : 'Zero-Force (0)';
        return `
      <tr>
        <td class="mono"><strong>${escHtml(m.label)}</strong></td>
        <td class="mono">${escHtml(m.startLabel)}–${escHtml(m.endLabel)}</td>
        <td class="num mono">${fmtVal(m.length, 2)}</td>
        <td class="num mono ${cls}"><strong>${fmtSigned(m.axialForce, 2)}</strong></td>
        <td class="mono">From <strong>${escHtml(m.startLabel)}</strong> to <strong>${escHtml(m.endLabel)}</strong></td>
        <td class="${cls}">${stateText}</td>
        <td class="num mono">${fmtSigned(m.stress, 2)}</td>
        <td class="num mono">${fmtSigned(m.elongation, 3)}</td>
      </tr>`;
      })
      .join('');

    dispBody.innerHTML = r.displacements
      .map(
        (d) => `
      <tr>
        <td class="mono"><strong>${escHtml(d.jointLabel)}</strong></td>
        <td class="num mono">(${fmtVal(d.x, 2)}, ${fmtVal(d.y, 2)})</td>
        <td class="num mono">${fmtSigned(d.ux, 3)}</td>
        <td class="num mono">${fmtSigned(d.uy, 3)}</td>
        <td class="num mono"><strong>${fmtVal(d.uMag, 3)}</strong></td>
        <td class="num"><button type="button" class="truss-row-btn" data-open-fbd="${d.jointId}">FBD</button></td>
      </tr>`
      )
      .join('');

    this.root.querySelectorAll<HTMLButtonElement>('[data-open-fbd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const jId = Number(btn.dataset.openFbd);
        if (Number.isFinite(jId)) this.inspectJointFbd(jId);
      });
    });

    this.root.querySelectorAll('.truss-u-len').forEach((el) => (el.textContent = u.len));
    this.root.querySelectorAll('.truss-u-force').forEach((el) => (el.textContent = u.force));
    this.root.querySelectorAll('.truss-u-stress').forEach((el) => (el.textContent = u.stress));
    this.root.querySelectorAll('.truss-u-disp').forEach((el) => (el.textContent = u.disp));
  }

  private renderHandCalcSection(): void {
    const container = this.root.querySelector<HTMLElement>('#truss-hc-list');
    if (!container) return;
    const u = TRUSS_UNITS[this.unitSystem];
    const hc = generateTrussHandCalc(this.state, this.result, this.unitSystem);

    if (!hc.stable) {
      container.innerHTML = `<div class="truss-hc-card warn">
        <div class="truss-hc-card-head"><strong>${escHtml(hc.stabilityTitle)}</strong><span class="mono">${escHtml(hc.stabilityFormula)}</span></div>
        <p class="truss-hc-desc">${escHtml(hc.stabilityExplanation)}</p>
      </div>`;
      return;
    }

    const cards: string[] = [];

    // 1. Determinacy
    cards.push(`
      <div class="truss-hc-card">
        <div class="truss-hc-card-head">
          <span class="truss-hc-step-badge blue">Step 1</span>
          <strong>${escHtml(hc.stabilityTitle)}</strong>
        </div>
        <div class="truss-hc-eq mono">${escHtml(hc.stabilityFormula)}</div>
        <p class="truss-hc-desc">${escHtml(hc.stabilityExplanation)}</p>
      </div>
    `);

    // 2. Global Support Reactions
    if (hc.reactionEquations.length > 0) {
      cards.push(`
        <div class="truss-hc-card">
          <div class="truss-hc-card-head">
            <span class="truss-hc-step-badge emerald">Step 2</span>
            <strong>Global Support Reactions</strong>
          </div>
          ${hc.reactionEquations.map((eq) => `<div class="truss-hc-eq mono">${escHtml(eq)}</div>`).join('')}
        </div>
      `);
    }

    // 3. Zero-Force Members (if any)
    if (hc.zeroForceMembers.length > 0) {
      cards.push(`
        <div class="truss-hc-card">
          <div class="truss-hc-card-head">
            <span class="truss-hc-step-badge violet">Zero-Force Rules</span>
            <strong>${hc.zeroForceMembers.length} Zero-Force Member${hc.zeroForceMembers.length === 1 ? '' : 's'} Identified by Inspection</strong>
          </div>
          ${hc.zeroForceMembers
            .map(
              (zf) =>
                `<div class="truss-hc-eq mono"><strong>${escHtml(zf.memberLabel)}</strong> (${escHtml(zf.pairLabel)}): ${escHtml(zf.rule)}</div>`
            )
            .join('')}
        </div>
      `);
    }

    // 4. Method of Joints Steps
    hc.jointSteps.forEach((st) => {
      const resultsHtml = st.solvedMembers
        .map((sm) => {
          const cls =
            sm.classification === 'T'
              ? 'truss-val-tens'
              : sm.classification === 'C'
                ? 'truss-val-comp'
                : 'truss-val-zero';
          const lbl =
            sm.classification === 'T'
              ? 'Tension (+T)'
              : sm.classification === 'C'
                ? 'Compression (−C)'
                : 'Zero-Force (0)';
          return `<div class="truss-hc-result-line mono">
            &rArr; <strong>${escHtml(sm.memberLabel)}</strong> (${escHtml(sm.fromTo)}) =
            <strong class="${cls}">${fmtSigned(sm.axialForce, 2)} ${escHtml(u.force)} (${lbl})</strong>
          </div>`;
        })
        .join('');

      cards.push(`
        <div class="truss-hc-card">
          <div class="truss-hc-card-head">
            <span class="truss-hc-step-badge">Joint ${st.stepNumber}</span>
            <strong>Joint ${escHtml(st.jointLabel)} (${fmtVal(st.x, 2)}, ${fmtVal(st.y, 2)}) ${escHtml(u.len)}</strong>
            <button type="button" class="truss-row-btn truss-hc-fbd-btn" data-hc-open-fbd="${st.jointId}">Inspect FBD</button>
          </div>
          ${st.angleLines.map((al) => `<div class="truss-hc-sub mono">${escHtml(al)}</div>`).join('')}
          <div class="truss-hc-eq mono">${escHtml(st.eqFx)}</div>
          <div class="truss-hc-eq mono">${escHtml(st.eqFy)}</div>
          ${resultsHtml}
        </div>
      `);
    });

    if (hc.unsolvedByJointsMembers.length > 0) {
      cards.push(`
        <div class="truss-hc-card">
          <div class="truss-hc-card-head">
            <span class="truss-hc-step-badge amber">Matrix FEM</span>
            <strong>Indeterminate / Compound Members Resolved via Direct Stiffness (${hc.unsolvedByJointsMembers.length})</strong>
          </div>
          <p class="truss-hc-desc">The remaining member(s) require compatibility equations (EA/L) and were solved exactly via the 2D Truss Direct Stiffness Method. Global equilibrium check: ∑Fx = ${fmtSigned(hc.equilibriumResidual.sumFx, 3)}, ∑Fy = ${fmtSigned(hc.equilibriumResidual.sumFy, 3)} ${escHtml(u.force)}.</p>
        </div>
      `);
    }

    container.innerHTML = cards.join('');
    container.querySelectorAll<HTMLButtonElement>('[data-hc-open-fbd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const jId = Number(btn.dataset.hcOpenFbd);
        if (Number.isFinite(jId)) this.inspectJointFbd(jId);
      });
    });
  }

  private renderJointFbdInspector(): void {
    const chipsEl = this.root.querySelector<HTMLElement>('#truss-fbd-chips');
    const tbody = this.root.querySelector<HTMLElement>('#truss-fbd-tbody');
    const canvas = this.root.querySelector<HTMLCanvasElement>('#truss-fbd-canvas');
    if (!chipsEl || !tbody) return;

    if (this.state.joints.length === 0) {
      chipsEl.innerHTML = `<span class="truss-empty-cell">No joints defined yet</span>`;
      tbody.innerHTML = `<tr><td colspan="7" class="truss-empty-cell">Add joints and members to inspect Joint FBD.</td></tr>`;
      if (canvas) renderJointFbdCanvas(canvas, null, this.unitSystem);
      return;
    }

    if (
      this.selectedFbdJointId === null ||
      !this.state.joints.some((j) => j.id === this.selectedFbdJointId)
    ) {
      this.selectedFbdJointId = this.state.joints[0].id;
    }

    chipsEl.innerHTML = this.state.joints
      .map((j) => {
        const active = j.id === this.selectedFbdJointId;
        return `<button type="button" class="truss-joint-chip mono ${active ? 'active' : ''}" data-fbd-joint="${j.id}">${escHtml(j.label)}</button>`;
      })
      .join('');

    chipsEl.querySelectorAll<HTMLButtonElement>('[data-fbd-joint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedFbdJointId = Number(btn.dataset.fbdJoint);
        this.renderJointFbdInspector();
      });
    });

    const fbd = buildJointFbdData(this.state, this.result, this.selectedFbdJointId);
    if (canvas && this.activeSection === 'results' && this.activeResultsTab === 'fbd') {
      renderJointFbdCanvas(canvas, fbd, this.unitSystem);
    }

    if (!fbd) {
      tbody.innerHTML = `<tr><td colspan="7" class="truss-empty-cell">Select a joint above.</td></tr>`;
      return;
    }

    const u = TRUSS_UNITS[this.unitSystem];
    const rows = fbd.vectors.map((v) => {
      let cls = '';
      let stateLbl = v.subLabel;
      if (v.kind === 'member') {
        cls =
          v.classification === 'T'
            ? 'truss-val-tens'
            : v.classification === 'C'
              ? 'truss-val-comp'
              : 'truss-val-zero';
        const st =
          v.classification === 'T'
            ? 'Tension (+T)'
            : v.classification === 'C'
              ? 'Compression (−C)'
              : 'Zero (0)';
        stateLbl = `${v.subLabel} · ${st}`;
      }
      return `
        <tr>
          <td class="mono"><strong>${escHtml(v.label)}</strong></td>
          <td class="${cls}">${escHtml(stateLbl)}</td>
          <td class="num mono">${fmtVal(v.memberAxisDeg, 1)}°</td>
          <td class="num mono">${fmtSigned(v.cosVal, 3)}</td>
          <td class="num mono">${fmtSigned(v.sinVal, 3)}</td>
          <td class="num mono ${cls}">${fmtSigned(v.fx, 2)}</td>
          <td class="num mono ${cls}">${fmtSigned(v.fy, 2)}</td>
        </tr>
      `;
    });

    rows.push(`
      <tr class="truss-fbd-total-row">
        <td colspan="5"><strong>Equilibrium Check (∑Fx, ∑Fy)</strong></td>
        <td class="num mono"><strong>${fmtSigned(fbd.sumFx, 2)} ${escHtml(u.force)}</strong></td>
        <td class="num mono"><strong>${fmtSigned(fbd.sumFy, 2)} ${escHtml(u.force)}</strong></td>
      </tr>
    `);

    tbody.innerHTML = rows.join('');
  }

  private renderMovingLoadAxlesList(): void {
    const listEl = this.root.querySelector<HTMLElement>('#truss-ml-axles-list');
    if (!listEl) return;
    const u = TRUSS_UNITS[this.unitSystem];
    listEl.innerHTML = this.movingAxleRows
      .map(
        (row, idx) => `
      <div class="truss-ml-axle-chip">
        <span class="truss-ml-axle-idx mono">P${idx + 1}</span>
        <input type="number" step="any" min="0.1" class="field-input mono truss-ml-inp" data-ml-load="${idx}" value="${row.load}" aria-label="Axle ${idx + 1} load (${u.force})" />
        <span class="truss-ml-unit">${escHtml(u.force)}</span>
        ${
          idx > 0
            ? `<span class="truss-ml-unit">@</span>
               <input type="number" step="any" min="0.1" class="field-input mono truss-ml-inp" data-ml-space="${idx}" value="${row.spacing}" aria-label="Spacing before axle ${idx + 1} (${u.len})" />
               <span class="truss-ml-unit">${escHtml(u.len)}</span>`
            : `<span class="truss-ml-unit">(Lead)</span>`
        }
        ${
          this.movingAxleRows.length > 1
            ? `<button type="button" class="truss-saved-icon-btn danger" data-ml-del="${idx}" title="Remove axle">&times;</button>`
            : ''
        }
      </div>`
      )
      .join('');

    listEl.querySelectorAll<HTMLInputElement>('[data-ml-load]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const i = Number(inp.dataset.mlLoad);
        const v = parseFloat(inp.value);
        if (Number.isFinite(v) && v > 0 && this.movingAxleRows[i]) {
          this.movingAxleRows[i].load = v;
          this.recomputeMovingLoadEnvelope();
        }
      });
    });

    listEl.querySelectorAll<HTMLInputElement>('[data-ml-space]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const i = Number(inp.dataset.mlSpace);
        const v = parseFloat(inp.value);
        if (Number.isFinite(v) && v >= 0 && this.movingAxleRows[i]) {
          this.movingAxleRows[i].spacing = v;
          this.recomputeMovingLoadEnvelope();
        }
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-ml-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.mlDel);
        if (this.movingAxleRows.length > 1) {
          this.movingAxleRows.splice(i, 1);
          if (this.movingAxleRows[0]) this.movingAxleRows[0].spacing = 0;
          this.renderMovingLoadAxlesList();
          this.recomputeMovingLoadEnvelope();
        }
      });
    });
  }

  private buildMovingTraceCurve(
    dir: 'ltr' | 'rtl'
  ): Array<{ x: number; response: number }> {
    const ild = this.ildResult;
    if (!ild || !ild.valid || ild.points.length < 2) return [];
    const axles = buildOffsetsFromSpacings(this.movingAxleRows);
    if (axles.length === 0) return [];
    const span = Math.max(1e-6, ild.xMax - ild.xMin);
    const xs = new Set<number>();
    const steps = 140;
    for (let i = 0; i <= steps; i++) {
      xs.add(Math.round((ild.xMin + (span * i) / steps) * 1e5) / 1e5);
    }
    for (const pt of ild.points) {
      for (const ax of axles) {
        const lx = dir === 'ltr' ? pt.x + ax.offset : pt.x - ax.offset;
        if (lx >= ild.xMin - 1e-5 && lx <= ild.xMax + 1e-5) {
          xs.add(Math.round(Math.max(ild.xMin, Math.min(ild.xMax, lx)) * 1e5) / 1e5);
        }
      }
    }
    const sorted = Array.from(xs).sort((a, b) => a - b);
    return sorted.map((x) => ({
      x,
      response: evaluateTrussMovingVehicle(ild, axles, x, dir).totalResponse,
    }));
  }

  private recomputeMovingLoadEnvelope(): void {
    const kpiEl = this.root.querySelector<HTMLElement>('#truss-ml-kpis');
    const slider = this.root.querySelector<HTMLInputElement>('#truss-ml-slider');
    const liveEl = this.root.querySelector<HTMLElement>('#truss-ml-live-val');
    const u = TRUSS_UNITS[this.unitSystem];
    const ild = this.ildResult;

    if (!ild || !ild.valid) {
      this.movingEnvelope = null;
      this.movingActiveEval = null;
      this.movingTraceCurve = [];
      if (kpiEl) kpiEl.innerHTML = `<div class="truss-saved-empty">Generate a valid ILD above to simulate moving vehicles.</div>`;
      if (liveEl) liveEl.textContent = '—';
      return;
    }

    const axles = buildOffsetsFromSpacings(this.movingAxleRows);
    this.movingEnvelope = computeTrussMovingLoadEnvelope(ild, axles, this.movingDirection);

    const wb = this.movingEnvelope.wheelbase;
    const minS = ild.xMin;
    const maxS = ild.xMax + wb;
    if (slider) {
      slider.min = String(minS);
      slider.max = String(maxS);
      slider.step = String(Math.max(0.02, (maxS - minS) / 200));
    }

    if (this.movingLoadOpen) {
      if (this.movingEnvelope.maxAbs) {
        this.movingLeadX = this.movingEnvelope.maxAbs.leadX;
        this.movingPlayDir = this.movingEnvelope.maxAbs.direction;
        this.movingActiveEval = this.movingEnvelope.maxAbs;
      } else {
        this.movingLeadX = ild.xMin;
        this.movingPlayDir = this.movingDirection === 'rtl' ? 'rtl' : 'ltr';
        this.movingActiveEval = evaluateTrussMovingVehicle(ild, axles, this.movingLeadX, this.movingPlayDir);
      }
      this.movingTraceCurve = this.buildMovingTraceCurve(this.movingPlayDir);
      if (slider && this.movingLeadX !== null) {
        slider.value = String(this.movingLeadX);
      }
      if (liveEl && this.movingActiveEval) {
        const dirTxt = this.movingActiveEval.direction === 'ltr' ? 'L→R' : 'R←L';
        liveEl.textContent = `${dirTxt} @ x=${fmtVal(this.movingActiveEval.leadX, 2)} ${u.len} ⇒ ${fmtSigned(this.movingActiveEval.totalResponse, 2)} ${u.force}`;
      }
    }

    if (!kpiEl) return;
    const isRxn = ild.target.kind === 'reaction';
    const posLbl = isRxn ? 'Max Positive Reaction' : 'Max Tension (+T)';
    const negLbl = isRxn ? 'Max Negative Reaction' : 'Max Compression (−C)';
    const mp = this.movingEnvelope.maxPos;
    const mn = this.movingEnvelope.minNeg;

    kpiEl.innerHTML = `
      <div class="truss-ml-kpi-card pos">
        <div class="truss-ml-kpi-lbl">${posLbl}</div>
        <div class="truss-ml-kpi-val mono truss-val-tens">${mp ? `${fmtSigned(mp.totalResponse, 2)} ${escHtml(u.force)}` : `0.00 ${escHtml(u.force)}`}</div>
        <div class="truss-ml-kpi-sub">${mp ? `x = ${fmtVal(mp.leadX, 2)} ${escHtml(u.len)} (${mp.direction === 'ltr' ? 'L→R' : 'R←L'})` : 'No positive region'}</div>
        ${mp ? `<button type="button" class="btn btn-ghost btn-sm truss-ml-jump-btn" id="truss-ml-jump-pos">Show Max (+)</button>` : ''}
      </div>
      <div class="truss-ml-kpi-card neg">
        <div class="truss-ml-kpi-lbl">${negLbl}</div>
        <div class="truss-ml-kpi-val mono truss-val-comp">${mn ? `${fmtSigned(mn.totalResponse, 2)} ${escHtml(u.force)}` : `0.00 ${escHtml(u.force)}`}</div>
        <div class="truss-ml-kpi-sub">${mn ? `x = ${fmtVal(mn.leadX, 2)} ${escHtml(u.len)} (${mn.direction === 'ltr' ? 'L→R' : 'R←L'})` : 'No negative region'}</div>
        ${mn ? `<button type="button" class="btn btn-ghost btn-sm truss-ml-jump-btn" id="truss-ml-jump-neg">Show Max (−)</button>` : ''}
      </div>
    `;

    kpiEl.querySelector('#truss-ml-jump-pos')?.addEventListener('click', () => {
      if (mp) {
        this.stopMovingLoadAnim();
        this.setMovingLoadPosition(mp.leadX, mp.direction);
      }
    });
    kpiEl.querySelector('#truss-ml-jump-neg')?.addEventListener('click', () => {
      if (mn) {
        this.stopMovingLoadAnim();
        this.setMovingLoadPosition(mn.leadX, mn.direction);
      }
    });

    this.renderCanvases();
  }

  private setMovingLoadPosition(leadX: number, dir: 'ltr' | 'rtl'): void {
    const ild = this.ildResult;
    if (!ild || !ild.valid) return;
    const u = TRUSS_UNITS[this.unitSystem];
    const axles = buildOffsetsFromSpacings(this.movingAxleRows);
    const dirChanged = dir !== this.movingPlayDir || this.movingTraceCurve.length === 0;
    this.movingLeadX = leadX;
    this.movingPlayDir = dir;
    if (dirChanged) {
      this.movingTraceCurve = this.buildMovingTraceCurve(dir);
    }
    this.movingActiveEval = evaluateTrussMovingVehicle(ild, axles, leadX, dir);
    const slider = this.root.querySelector<HTMLInputElement>('#truss-ml-slider');
    const liveEl = this.root.querySelector<HTMLElement>('#truss-ml-live-val');
    if (slider) slider.value = String(leadX);
    if (liveEl) {
      const dirTxt = dir === 'ltr' ? 'L→R' : 'R←L';
      liveEl.textContent = `${dirTxt} @ x=${fmtVal(leadX, 2)} ${u.len} ⇒ ${fmtSigned(this.movingActiveEval.totalResponse, 2)} ${u.force}`;
    }
    this.renderCanvases();
  }

  private stopMovingLoadAnim(): void {
    this.movingPlaying = false;
    if (this.movingRafId !== null) {
      cancelAnimationFrame(this.movingRafId);
      this.movingRafId = null;
    }
    const lbl = this.root.querySelector<HTMLElement>('#truss-ml-play-lbl');
    if (lbl) lbl.innerHTML = '&#9654; Drive Vehicle';
  }

  private startMovingLoadAnim(): void {
    const ild = this.ildResult;
    if (!ild || !ild.valid) return;
    this.stopMovingLoadAnim();
    this.movingPlaying = true;
    this.movingAnimStartTs = performance.now();
    const dir: 'ltr' | 'rtl' = this.movingDirection === 'rtl' ? 'rtl' : 'ltr';
    const axles = buildOffsetsFromSpacings(this.movingAxleRows);
    const wb = axles.reduce((mx, a) => Math.max(mx, a.offset), 0);
    const startX = dir === 'ltr' ? ild.xMin : ild.xMax;
    const endX = dir === 'ltr' ? ild.xMax + wb : ild.xMin - wb;
    const duration = 4200;
    this.movingTraceCurve = this.buildMovingTraceCurve(dir);
    const lbl = this.root.querySelector<HTMLElement>('#truss-ml-play-lbl');
    if (lbl) lbl.innerHTML = '&#9646;&#9646; Pause';

    const tick = (now: number) => {
      if (!this.movingPlaying || this.activeSection !== 'ild') {
        this.stopMovingLoadAnim();
        return;
      }
      const frac = Math.min(1, (now - this.movingAnimStartTs) / duration);
      const curX = startX + (endX - startX) * frac;
      this.setMovingLoadPosition(curX, dir);
      if (frac < 1) {
        this.movingRafId = requestAnimationFrame(tick);
      } else {
        this.stopMovingLoadAnim();
      }
    };
    this.movingRafId = requestAnimationFrame(tick);
  }

  private syncZoomButtonsUI(): void {
    const fitBtn = this.root.querySelector<HTMLButtonElement>('#truss-zoom-fit');
    const lbl = this.root.querySelector<HTMLElement>('#truss-zoom-lbl');
    if (fitBtn) fitBtn.classList.toggle('active', this.trussFitScreen);
    if (lbl) {
      lbl.textContent = this.trussFitScreen
        ? `${Math.round(this.lastFitZoom * 100)}%`
        : `${Math.round(this.trussZoom * 100)}%`;
    }
  }

  private loadSavedTrussesFromStorage(): typeof this.savedTrusses {
    try {
      const raw = localStorage.getItem(this.savedStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private persistSavedTrusses(): void {
    try {
      localStorage.setItem(this.savedStorageKey, JSON.stringify(this.savedTrusses));
    } catch {
      window.__structBeamBridge?.showToast('Could not write to local storage');
    }
  }

  private syncSavedTrayVisibility(): void {
    const tray = this.root.querySelector<HTMLElement>('#truss-saved-tray');
    const btn = document.getElementById('truss-saved-toggle-btn') as HTMLButtonElement | null;
    const chev = document.getElementById('truss-saved-chev');
    if (tray) tray.style.display = this.savedTrayOpen ? 'block' : 'none';
    if (btn) btn.setAttribute('aria-expanded', this.savedTrayOpen ? 'true' : 'false');
    if (chev) chev.innerHTML = this.savedTrayOpen ? '&#9652;' : '&#9662;';
  }

  private computeTrussSignature(
    st: TrussState,
    unit: UnitSystem,
    loadedJointIds: number[],
    ildQueue: TrussIldTarget[]
  ): string {
    const jMap = new Map(st.joints.map((j) => [j.id, j]));
    const joints = [...st.joints]
      .sort((a, b) => a.x - b.x || a.y - b.y || a.label.localeCompare(b.label))
      .map((j) => [j.label.trim(), cleanNum(j.x, 4), cleanNum(j.y, 4)]);
    const members = st.members
      .map((m) => {
        const js = jMap.get(m.startId);
        const je = jMap.get(m.endId);
        const a = js ? `${cleanNum(js.x, 4)},${cleanNum(js.y, 4)}` : String(m.startId);
        const b = je ? `${cleanNum(je.x, 4)},${cleanNum(je.y, 4)}` : String(m.endId);
        const pair = a <= b ? `${a}|${b}` : `${b}|${a}`;
        return [m.label.trim(), pair, m.customE ?? null, m.customA ?? null];
      })
      .sort((x, y) => String(x[1]).localeCompare(String(y[1])));
    const supports = st.supports
      .map((s) => {
        const j = jMap.get(s.jointId);
        const coord = j ? `${cleanNum(j.x, 4)},${cleanNum(j.y, 4)}` : String(s.jointId);
        return [coord, s.type];
      })
      .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    const loads = st.loads
      .map((l) => {
        const j = jMap.get(l.jointId);
        const coord = j ? `${cleanNum(j.x, 4)},${cleanNum(j.y, 4)}` : String(l.jointId);
        return [coord, cleanNum(l.fx, 3), cleanNum(l.fy, 3)];
      })
      .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    const hinges = (st.hinges || [])
      .map((h) => {
        const j = jMap.get(h.jointId);
        const coord = j ? `${cleanNum(j.x, 4)},${cleanNum(j.y, 4)}` : String(h.jointId);
        return [coord, h.label.trim()];
      })
      .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    const pathCoords = loadedJointIds.map((id) => {
      const j = jMap.get(id);
      return j ? `${cleanNum(j.x, 4)},${cleanNum(j.y, 4)}` : String(id);
    });
    const queueKeys = ildQueue.map((t) => serializeIldTarget(t));
    return JSON.stringify({
      unit,
      defaultE: cleanNum(st.defaultE, 3),
      defaultA: cleanNum(st.defaultA, 3),
      joints,
      members,
      supports,
      loads,
      hinges,
      pathCoords,
      queueKeys,
    });
  }

  private saveCurrentTruss(): void {
    if (this.state.joints.length === 0) {
      window.__structBeamBridge?.showToast('Add members before saving');
      return;
    }

    const currentSig = this.computeTrussSignature(
      this.state,
      this.unitSystem,
      this.loadedJointIds,
      this.ildQueue
    );
    const duplicate = this.savedTrusses.find(
      (rec) =>
        this.computeTrussSignature(
          rec.state,
          rec.unitSystem,
          rec.loadedJointIds || [],
          rec.ildQueue || []
        ) === currentSig
    );
    if (duplicate) {
      this.savedTrayOpen = true;
      this.syncSavedTrayVisibility();
      window.__structBeamBridge?.showToast(`Truss is already saved as "${duplicate.name}"`);
      return;
    }

    const baseName = (this.state.presetName || 'Custom Truss').replace(/\s+#\d+$/, '');
    const nextIdx = this.savedTrusses.length + 1;
    const name = `Truss ${nextIdx} (${baseName})`;
    const snapshot: TrussState = JSON.parse(JSON.stringify(this.state));
    snapshot.presetName = name;

    const record = {
      id: `truss_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      savedAt: Date.now(),
      unitSystem: this.unitSystem,
      state: snapshot,
      loadedJointIds: [...this.loadedJointIds],
      ildPathMode: this.ildPathMode,
      ildQueue: JSON.parse(JSON.stringify(this.ildQueue)) as TrussIldTarget[],
    };

    this.savedTrusses.unshift(record);
    this.persistSavedTrusses();
    this.savedTrayOpen = true;
    this.renamingSavedId = null;
    this.renderSavedTrussesTray();
    this.syncSavedTrayVisibility();
    window.__structBeamBridge?.showToast(`Saved "${name}" offline`);
  }

  private loadSavedTruss(id: string): void {
    const rec = this.savedTrusses.find((item) => item.id === id);
    if (!rec) return;
    let nextState: TrussState = JSON.parse(JSON.stringify(rec.state));
    if (rec.unitSystem !== this.unitSystem) {
      nextState = convertTrussStateUnits(nextState, rec.unitSystem, this.unitSystem);
    }
    nextState.presetName = rec.name;
    this.state = nextState;
    this.ensureHinges();
    this.ildPathMode = rec.ildPathMode || 'bottom';
    this.loadedJointIds =
      rec.loadedJointIds && rec.loadedJointIds.length > 0
        ? [...rec.loadedJointIds]
        : detectBottomChordJointIds(this.state);
    this.ildQueue = Array.isArray(rec.ildQueue) ? JSON.parse(JSON.stringify(rec.ildQueue)) : [];
    this.ildTarget = this.ildQueue[0] ? { ...this.ildQueue[0] } : this.pickDefaultIldTarget();
    this.ildProbeX = null;
    this.trussZoom = 1.0;
    this.trussFitScreen = false;
    this.syncZoomButtonsUI();
    this.clearAllEdits();
    this.recomputeAndRender();
    window.__structBeamBridge?.showToast(`Loaded "${rec.name}"`);
  }

  private renderSavedTrussesTray(): void {
    const countEl = document.getElementById('truss-saved-count');
    const listEl = this.root.querySelector('#truss-saved-list');
    if (countEl) countEl.textContent = String(this.savedTrusses.length);
    if (!listEl) return;

    if (this.savedTrusses.length === 0) {
      listEl.innerHTML = `<span class="truss-saved-empty">No saved trusses yet. Click "Save" to store your truss offline for 1-click loading.</span>`;
      return;
    }

    listEl.innerHTML = this.savedTrusses
      .map((rec) => {
        const hCount = Array.isArray(rec.state.hinges) ? rec.state.hinges.length : 0;
        const meta = `${rec.state.joints.length}J · ${rec.state.members.length}M${hCount > 0 ? ` · ${hCount}H` : ''}`;
        if (this.renamingSavedId === rec.id) {
          return `
            <form class="truss-saved-chip editing" data-rename-form="${escHtml(rec.id)}">
              <input type="text" class="field-input truss-saved-rename-inp" value="${escHtml(rec.name)}" maxlength="48" required />
              <button type="submit" class="truss-saved-icon-btn ok" title="Save name">OK</button>
              <button type="button" class="truss-saved-icon-btn" data-rename-cancel title="Cancel">&times;</button>
            </form>
          `;
        }
        return `
          <div class="truss-saved-chip">
            <button type="button" class="truss-saved-load-btn" data-load-saved="${escHtml(rec.id)}" title="Load ${escHtml(rec.name)}">
              <span class="truss-saved-name">${escHtml(rec.name)}</span>
              <span class="truss-saved-meta mono">${escHtml(meta)}</span>
            </button>
            <button type="button" class="truss-saved-icon-btn" data-rename-saved="${escHtml(rec.id)}" title="Rename">Rename</button>
            <button type="button" class="truss-saved-icon-btn danger" data-del-saved="${escHtml(rec.id)}" title="Delete">&times;</button>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll<HTMLButtonElement>('[data-load-saved]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.loadSaved;
        if (id) this.loadSavedTruss(id);
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-rename-saved]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.renamingSavedId = btn.dataset.renameSaved || null;
        this.renderSavedTrussesTray();
        const inp = listEl.querySelector<HTMLInputElement>('.truss-saved-rename-inp');
        if (inp) {
          inp.focus();
          inp.select();
        }
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-rename-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.renamingSavedId = null;
        this.renderSavedTrussesTray();
      });
    });

    listEl.querySelectorAll<HTMLFormElement>('[data-rename-form]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = form.dataset.renameForm;
        const inp = form.querySelector<HTMLInputElement>('.truss-saved-rename-inp');
        const nextName = inp?.value.trim();
        if (id && nextName) {
          const rec = this.savedTrusses.find((item) => item.id === id);
          if (rec) {
            rec.name = nextName;
            rec.state.presetName = nextName;
            this.persistSavedTrusses();
          }
        }
        this.renamingSavedId = null;
        this.renderSavedTrussesTray();
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-del-saved]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delSaved;
        if (!id) return;
        this.savedTrusses = this.savedTrusses.filter((item) => item.id !== id);
        this.persistSavedTrusses();
        this.renderSavedTrussesTray();
        window.__structBeamBridge?.showToast('Deleted saved truss');
      });
    });
  }

  private renderCanvases(): void {
    const showIldOverlayOnFigure = this.activeSection === 'ild';
    const schemCanvas = this.root.querySelector<HTMLCanvasElement>('#truss-schematic-canvas');
    const scrollWrap = this.root.querySelector<HTMLElement>('#truss-view-canvas-wrap');
    if (schemCanvas && scrollWrap) {
      const labelsActive =
        this.showJointIds || this.showMemberIds || this.showForceValues || this.showReactions;
      const size = computeTrussCanvasSize(this.state, scrollWrap.clientWidth || 720, {
        labelsActive,
        zoomScale: this.trussZoom,
        fitToScreen: this.trussFitScreen,
      });
      this.lastFitZoom = size.fitZoom;
      this.syncZoomButtonsUI();
      schemCanvas.style.width = `${size.width}px`;
      schemCanvas.style.height = `${size.height}px`;

      const hintEl = this.root.querySelector<HTMLElement>('#truss-scroll-hint');
      if (hintEl) hintEl.style.display = size.scrollable ? '' : 'none';

      const mlOverlay: TrussIldMovingLoadOverlay | null =
        showIldOverlayOnFigure && this.movingLoadOpen && this.movingActiveEval
          ? {
              axles: this.movingActiveEval.axles.map((a) => ({
                x: a.x,
                load: a.load,
                ordinate: a.ordinate,
                onSpan: a.onSpan,
              })),
              leadX: this.movingActiveEval.leadX,
              totalResponse: this.movingActiveEval.totalResponse,
              direction: this.movingActiveEval.direction,
              vehicleType: this.movingPresetKey,
              traceCurve: this.movingTraceCurve,
            }
          : null;

      const connectActive = this.connectMode && this.activeSection === 'model';
      const showToolsOverlay = this.geomToolsOpen && this.activeSection === 'model' && !connectActive;
      const connectPreview: TrussConnectPreview | null =
        connectActive && this.connectStartJointId !== null
          ? {
              startJointId: this.connectStartJointId,
              hoverJointId: this.hoveredJointId,
              cursorPx: this.connectCursorPx,
            }
          : null;
      const { deformMultiplier, jointHits, memberHits } = renderTrussSchematic(schemCanvas, this.state, this.result, {
        unitSystem: this.unitSystem,
        showJointIds: this.showJointIds,
        showMemberIds: this.showMemberIds,
        showForceValues: this.showForceValues,
        showReactions: this.showReactions,
        showLoads: this.showLoads,
        showLoadValues: this.showLoadValues,
        showGridCoords: this.showGridCoords,
        showDeformed: this.showDeformed,
        deformSlider: this.deformSlider,
        hoveredJointId: this.hoveredJointId,
        hoveredMemberId: showToolsOverlay ? this.hoveredMemberId : null,
        selectedMemberIds: showToolsOverlay ? this.selectedHelperMemberIds : undefined,
        mirrorPreview: showToolsOverlay ? this.buildMirrorPreview() : null,
        connectPreview,
        ildTarget: showIldOverlayOnFigure ? this.ildTarget : null,
        loadedJointIds: showIldOverlayOnFigure ? this.loadedJointIds : undefined,
        ildProbeX: showIldOverlayOnFigure ? this.ildProbeX : null,
        ildResult: showIldOverlayOnFigure ? this.ildResult : null,
        movingLoad: mlOverlay,
        showLegendOnCanvas: false,
      });
      this.jointHits = jointHits;
      this.memberHits = memberHits;
      const multEl = this.root.querySelector('#truss-deform-mult');
      if (multEl) {
        multEl.textContent =
          deformMultiplier > 0 ? `${Math.round(deformMultiplier)}×` : `${this.deformSlider}%`;
      }
    }

    const ildCanvas = this.root.querySelector<HTMLCanvasElement>('#truss-ild-canvas');
    if (ildCanvas && this.activeSection === 'ild') {
      const mlOverlay: TrussIldMovingLoadOverlay | null =
        this.movingLoadOpen && this.movingActiveEval
          ? {
              axles: this.movingActiveEval.axles.map((a) => ({
                x: a.x,
                load: a.load,
                ordinate: a.ordinate,
                onSpan: a.onSpan,
              })),
              leadX: this.movingActiveEval.leadX,
              totalResponse: this.movingActiveEval.totalResponse,
              direction: this.movingActiveEval.direction,
              vehicleType: this.movingPresetKey,
              traceCurve: this.movingTraceCurve,
            }
          : null;

      if (this.ildResult) {
        this.ildViewport = renderTrussIldChart(ildCanvas, this.ildResult, {
          unitSystem: this.unitSystem,
          probeX: this.ildProbeX,
          movingLoad: mlOverlay,
        });
      } else {
        this.ildViewport = renderTrussIldChart(
          ildCanvas,
          {
            valid: false,
            message: 'Add joints, members, and supports to generate Influence Line Diagrams.',
            target: { kind: 'member', memberId: 1 },
            targetLabel: '',
            targetShortLabel: '',
            unitLabel: this.unitSystem === 'US' ? 'kip/kip' : 'kN/kN',
            loadedJointIds: [],
            points: [],
            xMin: 0,
            xMax: 1,
            maxPos: null,
            minNeg: null,
            maxAbs: null,
          },
          { unitSystem: this.unitSystem, probeX: null }
        );
      }
    }

    if (this.activeSection === 'results' && this.activeResultsTab === 'fbd') {
      const fbdCanvas = this.root.querySelector<HTMLCanvasElement>('#truss-fbd-canvas');
      if (fbdCanvas && this.selectedFbdJointId !== null) {
        const fbd = buildJointFbdData(this.state, this.result, this.selectedFbdJointId);
        renderJointFbdCanvas(fbdCanvas, fbd, this.unitSystem);
      }
    }
  }
}

function bootTrussApp(): void {
  const root = document.getElementById('truss-workspace');
  if (!root) return;
  new TrussModuleController(root);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootTrussApp);
} else {
  bootTrussApp();
}
