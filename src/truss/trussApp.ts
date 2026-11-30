import {
  buildIldTargetOptions,
  computeTrussIld,
  detectBottomChordJointIds,
  detectTopChordJointIds,
  evaluateTrussIldAtX,
  parseIldTarget,
  serializeIldTarget,
} from './ild';
import { buildTrussPdfReportCanvases } from './pdfReport';
import { TRUSS_PRESET_LIST, convertTrussStateUnits, createTrussPreset } from './presets';
import {
  TrussIldViewportMeta,
  TrussJointHitTarget,
  computeTrussCanvasSize,
  renderTrussIldChart,
  renderTrussSchematic,
} from './renderer';
import { solveTruss } from './solver';
import {
  SupportType,
  TRUSS_UNITS,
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
type ModelingTab = 'members' | 'joints' | 'supports' | 'loads' | 'material';
type ResultsTab = 'members' | 'reactions' | 'displacements';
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

  // Interactive click-to-rename joint on figure
  private jointHits: TrussJointHitTarget[] = [];
  private hoveredJointId: number | null = null;
  private renamingJointId: number | null = null;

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

  // Edit-row state for inventory forms
  private editingJointId: number | null = null;
  private editingMemberId: number | null = null;
  private editingSupportId: number | null = null;
  private editingLoadId: number | null = null;

  // PDF options
  private pdfOptions: TrussPdfOptions = {
    schematic: true,
    reactions: true,
    members: true,
    displacements: true,
    ild: true,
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

    this.root.innerHTML = `
      <!-- 1. COMPACT TOP PRESET BAR -->
      <div class="truss-topbar-strip panel">
        <div class="truss-strip-left">
          <div class="truss-preset-group">
            <label class="truss-inline-lbl" for="truss-preset-select">Preset</label>
            <select id="truss-preset-select" class="select-control truss-preset-select" aria-label="Load Truss Preset">
              ${presetOptionsHtml}
            </select>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="truss-custom-btn" title="Start a blank custom truss built by coordinates">New Custom</button>
        </div>
        <div class="truss-strip-right">
          <button type="button" class="btn btn-primary btn-sm" id="truss-save-btn" title="Save current truss offline">Save</button>
          <button type="button" class="btn btn-ghost btn-sm" id="truss-saved-toggle-btn" aria-expanded="false" title="Open saved trusses">
            <span>Saved (<span id="truss-saved-count">0</span>)</span>
            <span id="truss-saved-chev" aria-hidden="true">&#9662;</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="truss-reset-btn" title="Reset active truss">Reset</button>
        </div>
      </div>

      <!-- Collapsible Offline Saved Trusses Tray -->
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

      <!-- 3. CLEAN SINGLE-FOCUS SECTION SWITCHER -->
      <div class="truss-section-bar" role="tablist" aria-label="Truss workspace sections">
        <div class="segmented truss-section-seg">
          <button type="button" class="seg-btn active" role="tab" data-truss-section="model">Edit Model</button>
          <button type="button" class="seg-btn" role="tab" data-truss-section="ild">Influence Line (ILD)</button>
          <button type="button" class="seg-btn" role="tab" data-truss-section="results">Results</button>
        </div>
      </div>

      <!-- SECTION A: EDIT MODEL -->
      <section class="panel truss-card truss-section-pane active" id="truss-pane-model">
        <div class="truss-tab-bar" role="tablist" aria-label="Truss modeling tabs">
          <button type="button" class="tab-btn active" role="tab" data-truss-tab="members">Members</button>
          <button type="button" class="tab-btn" role="tab" data-truss-tab="joints">Joints</button>
          <button type="button" class="tab-btn" role="tab" data-truss-tab="supports">Supports</button>
          <button type="button" class="tab-btn" role="tab" data-truss-tab="loads">Loads</button>
          <button type="button" class="tab-btn" role="tab" data-truss-tab="material">Material</button>
        </div>

        <div class="panel-body">
          <!-- Members Tab (Primary Custom Builder: Coordinates | Length & Angle | Slope) -->
          <div id="truss-tab-members" class="truss-tab-pane active">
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

            <!-- Live calculated endpoint, length, angle & slope preview -->
            <div class="truss-member-preview mono" id="truss-m-live-preview">
              Enter End (x₂, y₂) — matching joints connect automatically.
            </div>

            <!-- Quick 1-tap existing joint picker -->
            <div class="truss-quick-joints-bar" id="truss-quick-joints-bar" style="display:none">
              <span class="truss-inline-lbl">Tap joint →</span>
              <div class="segmented truss-quick-fill-seg" role="group" aria-label="Target coordinate to fill">
                <button type="button" class="seg-btn active" data-quick-fill="start">Start</button>
                <button type="button" class="seg-btn" data-quick-fill="end">End</button>
              </div>
              <div class="truss-quick-joints-chips" id="truss-quick-joints-chips"></div>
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
            <p class="panel-subtitle" id="truss-ild-subtitle">Unit downward load moving along loaded joints</p>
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
          <div class="truss-ild-probe mono" id="truss-ild-probe">Hover chart to inspect ordinates</div>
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

      <!-- SECTION C: RESULTS (Single crisp table at a time) -->
      <section class="panel truss-card truss-section-pane" id="truss-pane-results">
        <div class="panel-header truss-results-header">
          <div class="truss-results-summary mono" id="truss-results-summary"></div>
          <div class="segmented" role="group" aria-label="Select results table">
            <button type="button" class="seg-btn active" data-truss-res-tab="members">Member Forces</button>
            <button type="button" class="seg-btn" data-truss-res-tab="reactions">Reactions</button>
            <button type="button" class="seg-btn" data-truss-res-tab="displacements">Displacements</button>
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
                  </tr>
                </thead>
                <tbody id="truss-res-disp-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  private setActiveSection(sec: WorkspaceSection): void {
    this.activeSection = sec;
    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-section]').forEach((b) => {
      b.classList.toggle('active', b.dataset.trussSection === sec);
    });
    this.root.querySelectorAll<HTMLElement>('.truss-section-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `truss-pane-${sec}`);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-truss-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.trussNav === sec);
    });
    if (sec === 'ild') {
      requestAnimationFrame(() => this.renderCanvases());
    }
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
      if (this.memberInputMode === 'coords') {
        el.textContent = 'Enter End (x₂, y₂) — matching joints connect automatically.';
      } else if (this.memberInputMode === 'angle') {
        el.textContent = 'Enter Length L and Angle θ° (0° = right, 90° = up, −90° = down).';
      } else {
        el.textContent = 'Enter horizontal Run Δx and vertical Rise Δy from Start (x₁, y₁).';
      }
      return;
    }

    if (resolved.length <= 1e-4) {
      el.classList.add('warn');
      el.textContent = 'Start and End coordinates are identical (zero-length member).';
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
      <span>L = <strong>${fmtVal(resolved.length, 2)} ${escHtml(u.len)}</strong> · θ = <strong>${fmtVal(resolved.angleDeg, 1)}°</strong> · Δ(${fmtSigned(resolved.dx, 2).replace(/\.00$/, '')}, ${fmtSigned(resolved.dy, 2).replace(/\.00$/, '')})</span>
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
    // Preset dropdown
    const presetSel = this.root.querySelector<HTMLSelectElement>('#truss-preset-select')!;
    presetSel.value = this.state.presetKey;
    presetSel.addEventListener('change', () => {
      if (presetSel.value === 'custom') {
        this.startCustomBuild();
      } else {
        this.loadPreset(presetSel.value);
      }
    });

    this.root.querySelector('#truss-custom-btn')!.addEventListener('click', () => {
      this.startCustomBuild();
    });

    // Save current truss offline
    this.root.querySelector('#truss-save-btn')!.addEventListener('click', () => {
      this.saveCurrentTruss();
    });

    // Toggle Saved Trusses tray
    const savedToggleBtn = this.root.querySelector<HTMLButtonElement>('#truss-saved-toggle-btn')!;
    savedToggleBtn.addEventListener('click', () => {
      this.savedTrayOpen = !this.savedTrayOpen;
      this.syncSavedTrayVisibility();
    });

    this.root.querySelector('#truss-reset-btn')!.addEventListener('click', () => {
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

    // Main section tabs (Edit Model | Influence Line | Results)
    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setActiveSection(btn.dataset.trussSection as WorkspaceSection);
      });
    });

    // Modeling tabs
    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setActiveTab(btn.dataset.trussTab as ModelingTab);
      });
    });

    // Results single-table switcher
    this.root.querySelectorAll<HTMLButtonElement>('[data-truss-res-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.trussResTab as ResultsTab;
        this.activeResultsTab = tab;
        this.root.querySelectorAll('[data-truss-res-tab]').forEach((b) => {
          b.classList.toggle('active', (b as HTMLElement).dataset.trussResTab === tab);
        });
        this.root.querySelectorAll<HTMLElement>('[data-res-block]').forEach((blk) => {
          blk.style.display = blk.dataset.resBlock === tab ? 'block' : 'none';
        });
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

    schemCanvas.addEventListener('mousemove', (e) => {
      const hit = findHitJoint(e.clientX, e.clientY);
      const nextId = hit ? hit.id : null;
      schemCanvas.style.cursor = hit ? 'pointer' : 'default';
      if (nextId !== this.hoveredJointId) {
        this.hoveredJointId = nextId;
        this.renderCanvases();
      }
    });

    schemCanvas.addEventListener('mouseleave', () => {
      schemCanvas.style.cursor = 'default';
      if (this.hoveredJointId !== null) {
        this.hoveredJointId = null;
        this.renderCanvases();
      }
    });

    schemCanvas.addEventListener('click', (e) => {
      const hit = findHitJoint(e.clientX, e.clientY);
      if (!hit) return;
      this.openJointRenameBar(hit.id);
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
    this.ildPathMode = 'bottom';
    this.loadedJointIds = detectBottomChordJointIds(this.state);
    this.ildTarget = this.pickDefaultIldTarget();
    this.ildQueue = [];
    this.ildProbeX = null;
    this.trussZoom = 1.0;
    this.trussFitScreen = false;
    this.syncZoomButtonsUI();
    this.clearAllEdits();
    const sel = this.root.querySelector<HTMLSelectElement>('#truss-preset-select');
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
    this.closeJointRenameBar();
    this.resetJointForm();
    this.resetMemberForm();
    this.resetSupportForm();
    this.resetLoadForm();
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
  }

  private syncJointSelects(): void {
    const html = this.state.joints
      .map((j) => `<option value="${j.id}">${escHtml(j.label)} (${fmtVal(j.x, 1)}, ${fmtVal(j.y, 1)})</option>`)
      .join('');
    ['#truss-s-joint', '#truss-l-joint'].forEach((sel) => {
      const el = this.root.querySelector<HTMLSelectElement>(sel);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = html || '<option value="">No joints</option>';
      if (prev && this.state.joints.some((j) => String(j.id) === prev)) {
        el.value = prev;
      }
    });
    this.renderQuickJointChips();
    this.updateMemberLivePreview();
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
        this.loadedJointIds = this.loadedJointIds.filter((jid) => jid !== id);
        if (this.editingJointId === id) {
          this.editingJointId = null;
          this.resetJointForm();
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

  private recomputeAndRender(): void {
    this.syncUnitLabels();
    this.syncJointSelects();
    this.renderInventoryTables();
    this.result = solveTruss(this.state, this.unitSystem);
    this.renderHeaderAndSummary();
    this.renderResultsTables();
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
      rxnBody.innerHTML = `<tr><td colspan="5" class="truss-empty-cell">Resolve stability to view reactions.</td></tr>`;
      memBody.innerHTML = `<tr><td colspan="8" class="truss-empty-cell">Resolve stability to view member forces.</td></tr>`;
      dispBody.innerHTML = `<tr><td colspan="5" class="truss-empty-cell">Resolve stability to view displacements.</td></tr>`;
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
      </tr>`
      )
      .join('');

    this.root.querySelectorAll('.truss-u-len').forEach((el) => (el.textContent = u.len));
    this.root.querySelectorAll('.truss-u-force').forEach((el) => (el.textContent = u.force));
    this.root.querySelectorAll('.truss-u-stress').forEach((el) => (el.textContent = u.stress));
    this.root.querySelectorAll('.truss-u-disp').forEach((el) => (el.textContent = u.disp));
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
    const btn = this.root.querySelector<HTMLButtonElement>('#truss-saved-toggle-btn');
    const chev = this.root.querySelector<HTMLElement>('#truss-saved-chev');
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
    const countEl = this.root.querySelector('#truss-saved-count');
    const listEl = this.root.querySelector('#truss-saved-list');
    if (countEl) countEl.textContent = String(this.savedTrusses.length);
    if (!listEl) return;

    if (this.savedTrusses.length === 0) {
      listEl.innerHTML = `<span class="truss-saved-empty">No saved trusses yet. Click "Save" to store your truss offline for 1-click loading.</span>`;
      return;
    }

    listEl.innerHTML = this.savedTrusses
      .map((rec) => {
        const meta = `${rec.state.joints.length}J · ${rec.state.members.length}M`;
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

      const { deformMultiplier, jointHits } = renderTrussSchematic(schemCanvas, this.state, this.result, {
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
        ildTarget: showIldOverlayOnFigure ? this.ildTarget : null,
        loadedJointIds: showIldOverlayOnFigure ? this.loadedJointIds : undefined,
        ildProbeX: showIldOverlayOnFigure ? this.ildProbeX : null,
        ildResult: showIldOverlayOnFigure ? this.ildResult : null,
        showLegendOnCanvas: false,
      });
      this.jointHits = jointHits;
      const multEl = this.root.querySelector('#truss-deform-mult');
      if (multEl) {
        multEl.textContent =
          deformMultiplier > 0 ? `${Math.round(deformMultiplier)}×` : `${this.deformSlider}%`;
      }
    }

    const ildCanvas = this.root.querySelector<HTMLCanvasElement>('#truss-ild-canvas');
    if (ildCanvas && this.activeSection === 'ild') {
      if (this.ildResult) {
        this.ildViewport = renderTrussIldChart(ildCanvas, this.ildResult, {
          unitSystem: this.unitSystem,
          probeX: this.ildProbeX,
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
