import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makeControls, makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { line, outlineRect, px, rect } from '../engine/pixel';

type Dataflow = 'ws' | 'os';
type ViewMode = 'array' | 'dse';
type DseWorkloadId = 'light' | 'medium' | 'heavy';
type DsePlotMetric = 'energy' | 'area' | 'util';

interface GemmSpec {
  id: string;
  M: number;
  N: number;
  K: number;
}

const GEMM_PRESETS: readonly GemmSpec[] = [
  { id: '16x16x16', M: 16, N: 16, K: 16 },
  { id: '32x32x32', M: 32, N: 32, K: 32 },
  { id: '64x32x64', M: 64, N: 32, K: 64 },
  { id: '64x64x64', M: 64, N: 64, K: 64 },
];

interface WaveSlice {
  stall: boolean;
  seqIdx: number; // valid step index for coloring/accumulating
}

interface ModelMetrics {
  latencyCycles: number;
  totalEnergyPJ: number;
  dramEnergyPJ: number;
  glbEnergyPJ: number;
  peEnergyPJ: number;
  dramFrac: number;
  glbFrac: number;
  peFrac: number;
  utilPct: number;
  memBound: boolean;
  reqBw: number;
}

function computeModel(
  arrayN: number,
  dataflow: Dataflow,
  gemm: GemmSpec,
  bw: number
): ModelMetrics {
  const { M, N: Ng, K } = gemm;
  const totalMacs = M * Ng * K;
  const tilesM = Math.ceil(M / arrayN);
  const tilesN = Math.ceil(Ng / arrayN);
  const tilesK = Math.ceil(K / arrayN);

  // Ideal compute cycles including systolic array fill/drain latency
  const fillDrain = 2 * arrayN - 1;
  const idealCycles =
    dataflow === 'ws'
      ? tilesN * tilesK * (M + fillDrain)
      : tilesM * tilesN * (K + fillDrain);

  // Required memory bandwidth (bytes/cycle) to keep array fed without stall bubbles
  const reqBw = dataflow === 'ws' ? arrayN : Math.min(10, Math.ceil(arrayN * 1.15));
  const effBwRatio = Math.min(1, bw / Math.max(1, reqBw));
  const memBound = bw < reqBw;

  const latencyCycles = Math.ceil(idealCycles / effBwRatio);
  const peakMacs = latencyCycles * arrayN * arrayN;
  const utilPct = Math.min(99.9, (totalMacs / Math.max(1, peakMacs)) * 100);

  // Transparent toy Accelergy-style energy model (unit energies in pJ)
  const E_MAC = 0.5;
  const E_PE_REG = 0.35;
  const E_GLB = 6.0;
  const E_DRAM = 200.0;

  const peFactor = dataflow === 'ws' ? 2.2 : 1.75;
  const peEnergyPJ = totalMacs * (E_MAC + peFactor * E_PE_REG);

  const glbActReads = totalMacs / arrayN;
  const glbWgtReads =
    dataflow === 'ws'
      ? K * Ng * Math.max(1, tilesM * 0.45)
      : totalMacs / arrayN;
  const glbPsumTraffic =
    dataflow === 'ws'
      ? (totalMacs / arrayN) * (tilesK > 1 ? 0.85 : 0.35)
      : M * Ng;
  const glbEnergyPJ = (glbActReads + glbWgtReads + glbPsumTraffic) * E_GLB;

  const spatialReuseFactor = 1.0 + 2.4 / Math.sqrt(arrayN);
  const flowDramBias =
    dataflow === 'ws'
      ? 1.0 + (tilesK > 4 ? 0.12 : 0)
      : 1.0 + (tilesM > 4 ? 0.08 : 0.04);
  const dramBytes = (M * K + K * Ng + M * Ng) * spatialReuseFactor * flowDramBias;
  const dramEnergyPJ = dramBytes * E_DRAM;

  const totalEnergyPJ = peEnergyPJ + glbEnergyPJ + dramEnergyPJ;
  const dramFrac = dramEnergyPJ / totalEnergyPJ;
  const glbFrac = glbEnergyPJ / totalEnergyPJ;
  const peFrac = peEnergyPJ / totalEnergyPJ;

  return {
    latencyCycles,
    totalEnergyPJ,
    dramEnergyPJ,
    glbEnergyPJ,
    peEnergyPJ,
    dramFrac,
    glbFrac,
    peFrac,
    utilPct,
    memBound,
    reqBw,
  };
}

function formatEnergyPJ(pj: number): string {
  if (pj >= 1e9) return `${(pj / 1e9).toFixed(1)}G pJ`;
  if (pj >= 1e6) return `${(pj / 1e6).toFixed(1)}M pJ`;
  if (pj >= 1e3) return `${(pj / 1e3).toFixed(0)}k pJ`;
  return `${Math.round(pj)} pJ`;
}

function formatCycles(c: number): string {
  if (c >= 1e6) return `${(c / 1e6).toFixed(1)}M`;
  if (c >= 1e4) return `${(c / 1e3).toFixed(0)}k`;
  if (c >= 1e3) return `${(c / 1e3).toFixed(1)}k`;
  return String(Math.round(c));
}

function formatMicroJ(uj: number): string {
  if (uj >= 1000) return `${(uj / 1000).toFixed(2)}mJ`;
  if (uj >= 10) return `${uj.toFixed(1)}uJ`;
  return `${uj.toFixed(2)}uJ`;
}

// ============================================================================
// ECSE 541 DSE / PARETO ANALYTIC TOY MODEL (pure functions)
// ============================================================================

const DSE_PES = [8, 16, 32, 64] as const;
const DSE_BWS = [32, 64, 128, 256] as const;
const DSE_GLBS = [2, 4] as const;

interface DseWorkloadSpec {
  id: DseWorkloadId;
  shortLabel: string;
  label: string;
  M: number;
  K: number;
  N: number;
}

const DSE_WORKLOADS: Record<DseWorkloadId, DseWorkloadSpec> = {
  light: { id: 'light', shortLabel: 'LIGHT', label: 'Light (64x16x64)', M: 64, K: 16, N: 64 },
  medium: { id: 'medium', shortLabel: 'MED', label: 'Medium (512x256x512)', M: 512, K: 256, N: 512 },
  heavy: { id: 'heavy', shortLabel: 'HEAVY', label: 'Heavy (2048x1024x2048)', M: 2048, K: 1024, N: 2048 },
};

interface DsePoint {
  idx: number;
  pe: number;
  bw: number;
  glbMB: number;
  flow: Dataflow;
  latency: number;
  energyUJ: number;
  areaMM2: number;
  utilPct: number;
  // Deterministic SCALE-Sim cross-validation variant
  scaleSimLatency: number;
  scaleSimEnergyUJ: number;
  scaleSimAreaMM2: number;
  scaleSimUtilPct: number;
}

function deterministicJitter(pe: number, bw: number, glbMB: number): number {
  const h = ((pe * 73 + bw * 31 + glbMB * 19) % 17) - 8; // -8..+8
  return (h / 8) * 0.035; // +/- 3.5%
}

function evaluateDsePoint(
  wlId: DseWorkloadId,
  pe: number,
  bw: number,
  glbMB: number,
  flow: Dataflow,
  idx: number
): DsePoint {
  const { M, K, N } = DSE_WORKLOADS[wlId];
  const macs = M * K * N;
  const uSpatial = Math.min(1, M / pe) * Math.min(1, N / pe);
  // Tile fill/drain amortization: small K (light) caps peak PE utilization around 50-75%
  const kAmort = K / (K + 0.30 * pe + 3.0);
  const computeCyc = macs / (pe * pe * uSpatial * kAmort) + 2 * pe;

  const elemBytes = 2; // FP16/BF16
  const footprintBytes = elemBytes * (M * K + K * N + M * N);
  const glbBytes = glbMB * 1024 * 1024;
  // Small GLB refetch penalty: 2MB vs 4MB causes negligible latency delta (<5%) while adding area
  const refetch = Math.min(1.25, 1 + Math.max(0, footprintBytes / glbBytes - 1) * 0.012);
  const wlScale = wlId === 'heavy' ? 5.2 : wlId === 'medium' ? 2.8 : 0.72;
  const tileStream = Math.pow(pe / 16, 0.72) * wlScale;
  const dramBytes = footprintBytes * Math.max(1, tileStream) * refetch;
  const memCyc = dramBytes / bw; // 1 GHz -> GB/s == bytes/cycle

  const latency = Math.max(computeCyc, memCyc);
  const utilPct = Math.min(96.0, (macs / (pe * pe * latency)) * 100);
  const areaMM2 = pe * pe * 0.004 + glbMB * 1.2;

  // Energy (uJ): dominated by PE dimension & latency; WS slightly lower than OS (~4%),
  // with a gentle wire/clock-tree term so the Pareto front forms a clear multi-point curve.
  const flowFactor = flow === 'os' ? 1.045 : 1.0;
  const reuseFactor = 0.24 + 1.35 / Math.sqrt(pe) + pe * 0.0065;
  const dynPJ = macs * reuseFactor * flowFactor + footprintBytes * refetch * (flow === 'os' ? 42 : 40);
  const staticPJ = (0.35 * areaMM2 + 0.6) * latency * 10;
  const energyUJ = (dynPJ + staticPJ) / 1e6;

  // SCALE-Sim cross-validation variant: ~1.12x latency + deterministic +/-3.5% jitter
  const j = deterministicJitter(pe, bw, glbMB);
  const scaleSimLatency = latency * 1.12 * (1 + j);
  const scaleSimEnergyUJ = energyUJ * (1.03 + j * 0.5);
  const scaleSimAreaMM2 = areaMM2 * (1 + j * 0.25);
  const scaleSimUtilPct = Math.min(96.0, Math.max(1.0, utilPct * (0.97 - j * 0.4)));

  return {
    idx,
    pe,
    bw,
    glbMB,
    flow,
    latency,
    energyUJ,
    areaMM2,
    utilPct,
    scaleSimLatency,
    scaleSimEnergyUJ,
    scaleSimAreaMM2,
    scaleSimUtilPct,
  };
}

function buildDseSpace(
  wlId: DseWorkloadId,
  flow: Dataflow,
  selectedGlb: number
): DsePoint[] {
  // Order selected GLB first (indices 0..15) so the 4x4 heatmap sweeps cleanly first,
  // then the alternate GLB (indices 16..31) completes the full 32-config Pareto design space.
  const glbOrder = selectedGlb === 4 ? [4, 2] : [2, 4];
  const pts: DsePoint[] = [];
  let idx = 0;
  for (const glb of glbOrder) {
    for (const pe of DSE_PES) {
      for (const bw of DSE_BWS) {
        pts.push(evaluateDsePoint(wlId, pe, bw, glb, flow, idx++));
      }
    }
  }
  return pts;
}

function getMetricY(pt: DsePoint, plot: DsePlotMetric, useScaleSim = false): number {
  if (useScaleSim) {
    if (plot === 'energy') return pt.scaleSimEnergyUJ;
    if (plot === 'area') return pt.scaleSimAreaMM2;
    return pt.scaleSimUtilPct;
  }
  if (plot === 'energy') return pt.energyUJ;
  if (plot === 'area') return pt.areaMM2;
  return pt.utilPct;
}

function computeParetoFront(
  points: DsePoint[],
  plot: DsePlotMetric,
  useScaleSim = false
): Set<number> {
  const maximizeY = plot === 'util';
  const paretoIds = new Set<number>();

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const ax = useScaleSim ? a.scaleSimLatency : a.latency;
    const ay = getMetricY(a, plot, useScaleSim);
    let dominated = false;

    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      const b = points[j];
      const bx = useScaleSim ? b.scaleSimLatency : b.latency;
      const by = getMetricY(b, plot, useScaleSim);

      const xLeq = bx <= ax * (1 + 1e-9);
      const xLt = bx < ax * (1 - 1e-9);
      const yBetterOrEq = maximizeY ? by >= ay - 1e-9 : by <= ay + 1e-9;
      const yStrictlyBetter = maximizeY ? by > ay + 1e-9 : by < ay - 1e-9;

      if (xLeq && yBetterOrEq && (xLt || yStrictlyBetter)) {
        dominated = true;
        break;
      }
      // Tie-breaker for identical (lat, Y): prefer smaller area / lower index
      if (!xLt && !yStrictlyBetter && Math.abs(bx - ax) <= ax * 1e-9 && Math.abs(by - ay) <= 1e-6) {
        if (b.areaMM2 < a.areaMM2 - 1e-9 || (Math.abs(b.areaMM2 - a.areaMM2) <= 1e-9 && b.idx < a.idx)) {
          dominated = true;
          break;
        }
      }
    }
    if (!dominated) {
      paretoIds.add(a.idx);
    }
  }
  return paretoIds;
}

function latencyRampColor(t: number): string {
  // t in [0, 1]: 0 = fastest (lime), 1 = slowest (red)
  if (t <= 0.22) return P.lime;
  if (t <= 0.45) return P.green;
  if (t <= 0.68) return P.yellow;
  if (t <= 0.86) return P.orange;
  return P.red;
}

function utilColor(utilPct: number): string {
  if (utilPct >= 82) return P.yellow;
  if (utilPct >= 55) return P.lime;
  if (utilPct >= 28) return P.blue;
  return P.lavender;
}

const factory: AnimFactory = (root, opts) => {
  const lowW = 340;
  const lowH = 215;

  // Check ?view=dse override
  let viewMode: ViewMode = 'array';
  try {
    const qView = new URLSearchParams(window.location.search).get('view')?.toLowerCase();
    if (qView === 'dse') viewMode = 'dse';
  } catch {
    // ignore URL errors
  }

  // --- ARRAY VIEW STATE ---
  let arrayN = 4;
  let dataflow: Dataflow = 'ws';
  let gemmIdx = 1; // 32x32x32
  let bw = 7;

  let playing = !opts.reducedMotion;
  let speed = 1;
  let cycle = 0;
  let sliceOffset = 0;
  let frac = 0;
  let elapsed = 0;

  let bwCredit = 0;
  let validSeq = 0;
  let slices: WaveSlice[] = [];
  let outColFill: number[] = [];
  let peAccum: number[][] = [];
  let hoverPE: { r: number; c: number } | null = null;

  // --- DSE / PARETO VIEW STATE ---
  let dseWorkload: DseWorkloadId = 'medium';
  let dseFlow: Dataflow = 'ws';
  let dseGlb = 2;
  let dsePlot: DsePlotMetric = 'energy';
  let dseCrossCheck = false;

  let dsePoints: DsePoint[] = buildDseSpace(dseWorkload, dseFlow, dseGlb);
  let dseSwept = opts.reducedMotion ? dsePoints.length : 22;
  let dseSweepAccum = 0;
  let dseHoldTimer = 0;
  let dseHoverIdx: number | null = null;

  // Header tab hitboxes
  const TAB_ARRAY = { x: 4, y: 3, w: 46, h: 13 };
  const TAB_DSE = { x: 53, y: 3, w: 74, h: 13 };

  // DSE layout geometry constants
  const HM_X = 32;
  const HM_Y = 34;
  const HM_CELL = 24;
  const HM_GAP = 2;

  const PLOT_X = 166;
  const PLOT_Y = 34;
  const PLOT_W = 164;
  const PLOT_H = 140;

  const getGemm = (): GemmSpec => GEMM_PRESETS[gemmIdx] ?? GEMM_PRESETS[1];
  const getKVis = (): number => Math.max(4, Math.min(8, Math.round(getGemm().K / 4)));

  const resetArraySim = () => {
    cycle = 0;
    sliceOffset = 0;
    frac = 0;
    bwCredit = 0;
    validSeq = 0;
    slices = [];
    outColFill = Array.from({ length: arrayN }, () => 0);
    peAccum = Array.from({ length: arrayN }, () =>
      Array.from({ length: arrayN }, () => 0)
    );
  };

  const resetDseSweep = (fullStatic = false) => {
    dsePoints = buildDseSpace(dseWorkload, dseFlow, dseGlb);
    dseSwept = fullStatic ? dsePoints.length : 1;
    dseSweepAccum = 0;
    dseHoldTimer = 0;
    dseHoverIdx = null;
  };

  const getSliceAt = (tIdx: number): WaveSlice | null => {
    const localIdx = tIdx - sliceOffset;
    if (localIdx < 0 || localIdx >= slices.length) return null;
    return slices[localIdx];
  };

  const advanceCycle = () => {
    const metrics = computeModel(arrayN, dataflow, getGemm(), bw);
    bwCredit += bw;
    let isStall = false;
    if (bwCredit >= metrics.reqBw) {
      bwCredit -= metrics.reqBw;
    } else {
      isStall = true;
    }

    const slice: WaveSlice = {
      stall: isStall,
      seqIdx: isStall ? -1 : validSeq++,
    };
    slices.push(slice);

    const kVis = getKVis();
    for (let r = 0; r < arrayN; r++) {
      for (let c = 0; c < arrayN; c++) {
        const sIdx = cycle - r - c;
        const sl = getSliceAt(sIdx);
        if (!sl || sl.stall) continue;
        if (dataflow === 'ws') {
          if (r === arrayN - 1) {
            outColFill[c] = (outColFill[c] + 1) % (kVis + 1);
          }
        } else {
          peAccum[r][c] += 1;
          if (peAccum[r][c] > kVis) {
            peAccum[r][c] = 1;
            outColFill[c] = (outColFill[c] + 1) % (kVis + 1);
          } else if (peAccum[r][c] === kVis) {
            outColFill[c] = Math.min(kVis, outColFill[c] + 1);
          }
        }
      }
    }

    cycle += 1;
    if (slices.length > 2000) {
      const trim = 1000;
      slices.splice(0, trim);
      sliceOffset += trim;
    }
  };

  resetArraySim();
  if (opts.reducedMotion) {
    const seedCycles = arrayN + 3;
    for (let i = 0; i < seedCycles; i++) {
      advanceCycle();
    }
    frac = 0.35;
  }

  const getGridLayout = () => {
    const boxX = 56;
    const boxY = 44;
    const boxSpan = 128;
    const gap = arrayN <= 3 ? 5 : arrayN === 4 ? 4 : arrayN <= 6 ? 3 : 2;
    const cell = Math.min(28, Math.floor((boxSpan - (arrayN - 1) * gap) / arrayN));
    const actualSpan = arrayN * cell + (arrayN - 1) * gap;
    const gx0 = boxX + Math.floor((boxSpan - actualSpan) / 2);
    const gy0 = boxY + Math.floor((boxSpan - actualSpan) / 2);
    return { gx0, gy0, cell, gap, actualSpan };
  };

  const getPlotBounds = () => {
    let minLogX = Infinity;
    let maxLogX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of dsePoints) {
      const lx1 = Math.log10(Math.max(1, pt.latency));
      const lx2 = Math.log10(Math.max(1, pt.scaleSimLatency));
      minLogX = Math.min(minLogX, lx1, lx2);
      maxLogX = Math.max(maxLogX, lx1, lx2);
      const y1 = getMetricY(pt, dsePlot, false);
      const y2 = getMetricY(pt, dsePlot, true);
      minY = Math.min(minY, y1, y2);
      maxY = Math.max(maxY, y1, y2);
    }
    if (dsePlot === 'util') {
      minY = 0;
      maxY = 100;
    } else {
      const padY = Math.max(0.05, (maxY - minY) * 0.12);
      minY = Math.max(0, minY - padY);
      maxY = maxY + padY;
    }
    const padX = Math.max(0.08, (maxLogX - minLogX) * 0.08);
    minLogX -= padX;
    maxLogX += padX;
    return { minLogX, maxLogX, minY, maxY };
  };

  const projectPoint = (
    lat: number,
    yVal: number,
    bounds: ReturnType<typeof getPlotBounds>
  ): { x: number; y: number } => {
    const lx = Math.log10(Math.max(1, lat));
    const tx = (lx - bounds.minLogX) / Math.max(1e-6, bounds.maxLogX - bounds.minLogX);
    const ty = (yVal - bounds.minY) / Math.max(1e-6, bounds.maxY - bounds.minY);
    const x = Math.round(PLOT_X + 5 + Math.max(0, Math.min(1, tx)) * (PLOT_W - 10));
    const y = Math.round(PLOT_Y + PLOT_H - 5 - Math.max(0, Math.min(1, ty)) * (PLOT_H - 10));
    return { x, y };
  };

  const drawStallTile = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number
  ) => {
    rect(ctx, x, y, w, h, P.brown);
    for (let py = 1; py < h - 1; py++) {
      for (let pxOff = 1; pxOff < w - 1; pxOff++) {
        const stripe = (pxOff + py) % 4;
        if (stripe === 0 || stripe === 1) {
          px(ctx, x + pxOff, y + py, stripe === 0 ? P.orange : P.red);
        }
      }
    }
    outlineRect(ctx, x, y, w, h, P.orange);
  };

  const drawToken = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    color: string,
    stall: boolean
  ) => {
    const half = Math.floor(size / 2);
    const x = Math.round(cx) - half;
    const y = Math.round(cy) - half;
    if (stall) {
      rect(ctx, x, y, size, size, P.red);
      px(ctx, x, y, P.orange);
      px(ctx, x + size - 1, y + size - 1, P.orange);
    } else {
      rect(ctx, x, y, size, size, color);
      if (size >= 3) {
        px(ctx, x, y, P.white);
      }
    }
  };

  const drawHeaderTabs = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    rect(pxCtx, 2, 2, lowW - 4, 15, P.navy);

    // [ARRAY] tab
    const arrActive = viewMode === 'array';
    rect(pxCtx, TAB_ARRAY.x, TAB_ARRAY.y, TAB_ARRAY.w, TAB_ARRAY.h, arrActive ? P.blue : P.black);
    outlineRect(pxCtx, TAB_ARRAY.x, TAB_ARRAY.y, TAB_ARRAY.w, TAB_ARRAY.h, arrActive ? P.white : P.dgray);
    label(
      hiCtx,
      'ARRAY',
      TAB_ARRAY.x + TAB_ARRAY.w / 2,
      TAB_ARRAY.y + 4,
      4.5,
      arrActive ? P.black : P.lgray,
      'PS2P',
      'center',
      'top'
    );

    // [DSE/PARETO] tab
    const dseActive = viewMode === 'dse';
    rect(pxCtx, TAB_DSE.x, TAB_DSE.y, TAB_DSE.w, TAB_DSE.h, dseActive ? P.yellow : P.black);
    outlineRect(pxCtx, TAB_DSE.x, TAB_DSE.y, TAB_DSE.w, TAB_DSE.h, dseActive ? P.white : P.dgray);
    label(
      hiCtx,
      'DSE/PARETO',
      TAB_DSE.x + TAB_DSE.w / 2,
      TAB_DSE.y + 4,
      4.5,
      dseActive ? P.black : P.lgray,
      'PS2P',
      'center',
      'top'
    );
  };

  const drawArrayView = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const gemm = getGemm();
    const metrics = computeModel(arrayN, dataflow, gemm, bw);
    const { gx0, gy0, cell, gap, actualSpan } = getGridLayout();
    const kVis = getKVis();

    // Dataflow badge in header
    const badgeColor = dataflow === 'ws' ? P.plum : P.pink;
    const badgeTextColor = dataflow === 'ws' ? P.yellow : P.black;
    rect(pxCtx, 134, 4, 22, 11, badgeColor);
    label(
      hiCtx,
      dataflow === 'ws' ? 'WS' : 'OS',
      145,
      6,
      5,
      badgeTextColor,
      'PS2P',
      'center',
      'top'
    );

    // GEMM & cycle readout
    label(
      hiCtx,
      `GEMM ${gemm.M}x${gemm.N}x${gemm.K}  CYC ${String(cycle).padStart(4, '0')}`,
      334,
      4,
      9,
      P.peach,
      'VT323',
      'right',
      'top'
    );

    // Panel divider
    line(pxCtx, 205, 17, 205, lowH - 2, P.navy);

    // --- LEFT PANEL: SYSTOLIC ARRAY ---
    label(hiCtx, 'ACT A', 8, 20, 8, P.blue, 'VT323', 'left', 'top');
    if (metrics.memBound) {
      const blink = Math.floor(elapsed * 4) % 2 === 0;
      rect(pxCtx, 6, 30, 44, 10, blink ? P.red : P.brown);
      outlineRect(pxCtx, 6, 30, 44, 10, P.orange);
      label(hiCtx, 'BW STALL', 28, 31, 7, P.white, 'VT323', 'center', 'top');
    } else {
      label(hiCtx, `${arrayN}x${arrayN} PE`, 8, 30, 8, P.lgray, 'VT323', 'left', 'top');
    }

    const gridCenterX = gx0 + Math.floor(actualSpan / 2);
    if (hoverPE) {
      const hIdx = cycle - 1 - hoverPE.r - hoverPE.c;
      const hsl = getSliceAt(hIdx);
      const hState = !hsl ? 'IDLE' : hsl.stall ? 'STALL' : 'MAC';
      label(
        hiCtx,
        `PE(${hoverPE.r},${hoverPE.c}) ${hState}`,
        gridCenterX,
        20,
        8,
        P.yellow,
        'VT323',
        'center',
        'top'
      );
    } else {
      label(
        hiCtx,
        dataflow === 'ws' ? 'PSUM IN (0)' : 'WEIGHTS B (SKEWED)',
        gridCenterX,
        20,
        8,
        dataflow === 'ws' ? P.lime : P.pink,
        'VT323',
        'center',
        'top'
      );
    }

    // Left activation feeder wires & skewed incoming queue
    for (let r = 0; r < arrayN; r++) {
      const cy = gy0 + r * (cell + gap) + Math.floor(cell / 2);
      line(pxCtx, 8, cy, gx0 - 1, cy, P.dgray);
      for (let q = 0; q < 3; q++) {
        const futureIdx = cycle - 1 - r + q;
        const sl = getSliceAt(futureIdx);
        if (!sl) continue;
        const xPos = gx0 - 6 - q * 14 + Math.round(frac * 10);
        if (xPos >= 8 && xPos <= gx0 - 2) {
          drawToken(pxCtx, xPos, cy, cell >= 18 ? 4 : 3, P.blue, sl.stall);
        }
      }
    }

    // Top feeder wires & skewed tokens
    for (let c = 0; c < arrayN; c++) {
      const cx = gx0 + c * (cell + gap) + Math.floor(cell / 2);
      line(pxCtx, cx, 31, cx, gy0 - 1, P.dgray);
      const topIdx = cycle - 1 - c;
      const sl = getSliceAt(topIdx);
      if (sl) {
        const yPos = 32 + Math.round(frac * Math.max(4, gy0 - 34));
        drawToken(
          pxCtx,
          cx,
          yPos,
          cell >= 18 ? 4 : 3,
          dataflow === 'ws' ? P.lime : P.pink,
          sl.stall
        );
      }
    }

    // Internal interconnects between PEs
    for (let r = 0; r < arrayN; r++) {
      const cy = gy0 + r * (cell + gap) + Math.floor(cell / 2);
      for (let c = 0; c < arrayN - 1; c++) {
        const x1 = gx0 + c * (cell + gap) + cell;
        line(pxCtx, x1, cy, x1 + gap - 1, cy, P.dgray);
      }
    }
    for (let c = 0; c < arrayN; c++) {
      const cx = gx0 + c * (cell + gap) + Math.floor(cell / 2);
      for (let r = 0; r < arrayN - 1; r++) {
        const y1 = gy0 + r * (cell + gap) + cell;
        line(pxCtx, cx, y1, cx, y1 + gap - 1, P.dgray);
      }
      const botY = gy0 + (arrayN - 1) * (cell + gap) + cell;
      line(pxCtx, cx, botY, cx, 177, P.dgray);
    }

    // PE Grid
    const pulsePhase = Math.max(0, 1 - frac * 2.2);
    const osRamp = [P.navy, P.plum, P.brown, P.orange, P.yellow, P.lime];

    for (let r = 0; r < arrayN; r++) {
      for (let c = 0; c < arrayN; c++) {
        const x = gx0 + c * (cell + gap);
        const y = gy0 + r * (cell + gap);
        const sIdx = cycle - 1 - r - c;
        const sl = getSliceAt(sIdx);
        const isHovered = hoverPE?.r === r && hoverPE?.c === c;

        if (sl && sl.stall) {
          drawStallTile(pxCtx, x, y, cell, cell);
          if (cell >= 22) {
            label(hiCtx, 'STL', x + cell / 2, y + cell / 2 - 4, 7, P.white, 'VT323', 'center', 'top');
          }
        } else {
          const active = Boolean(sl && !sl.stall);
          rect(pxCtx, x, y, cell, cell, P.navy);

          const inset = cell >= 20 ? 4 : cell >= 16 ? 3 : 2;
          const innerW = Math.max(2, cell - inset * 2);
          if (dataflow === 'ws') {
            const wCol = (r + c) % 2 === 0 ? P.plum : P.pink;
            rect(pxCtx, x + inset, y + inset, innerW, innerW, active && pulsePhase > 0.5 ? P.yellow : wCol);
            if (active && pulsePhase > 0.25 && innerW >= 6) {
              rect(pxCtx, x + inset + 2, y + inset + 2, innerW - 4, innerW - 4, P.white);
            }
          } else {
            const acc = peAccum[r]?.[c] ?? 0;
            const level = Math.min(osRamp.length - 1, Math.floor((acc / kVis) * (osRamp.length - 1)));
            const coreColor = active && pulsePhase > 0.55 ? P.white : osRamp[level];
            rect(pxCtx, x + inset, y + inset, innerW, innerW, coreColor);
            if (cell >= 16 && acc > 0) {
              const bwFill = Math.max(1, Math.round((acc / kVis) * (cell - 4)));
              rect(pxCtx, x + 2, y + cell - 3, bwFill, 1, P.lime);
            }
          }

          let borderCol: string = P.lavender;
          if (isHovered) {
            borderCol = P.white;
          } else if (active) {
            borderCol = pulsePhase > 0.45 ? P.white : P.yellow;
          }
          outlineRect(pxCtx, x, y, cell, cell, borderCol);

          if (cell >= 24) {
            const txt = dataflow === 'ws' ? `W${r}${c}` : `C${r}${c}`;
            label(
              hiCtx,
              txt,
              x + cell / 2,
              y + cell / 2 - 4,
              7,
              active && pulsePhase > 0.5 ? P.black : P.white,
              'VT323',
              'center',
              'top'
            );
          }
        }
      }
    }

    // Animated streaming tokens
    const tokSize = cell >= 18 ? 4 : 3;
    for (let r = 0; r < arrayN; r++) {
      for (let c = 0; c < arrayN; c++) {
        const sIdx = cycle - 1 - r - c;
        const sl = getSliceAt(sIdx);
        if (!sl) continue;

        const x = gx0 + c * (cell + gap);
        const y = gy0 + r * (cell + gap);
        const cy = y + Math.floor(cell / 2);
        const cx = x + Math.floor(cell / 2);

        if (c < arrayN - 1) {
          const tx = x + cell - 1 + frac * (gap + 3);
          drawToken(pxCtx, tx, cy, tokSize, P.blue, sl.stall);
        }
        const vCol = dataflow === 'ws' ? P.lime : P.pink;
        if (r < arrayN - 1) {
          const ty = y + cell - 1 + frac * (gap + 3);
          drawToken(pxCtx, cx, ty, tokSize, vCol, sl.stall);
        } else if (dataflow === 'ws' && !sl.stall) {
          const botY = y + cell;
          const ty = botY + frac * Math.max(2, 177 - botY);
          drawToken(pxCtx, cx, ty, tokSize, P.lime, false);
        }
      }
    }

    // Output Buffer
    label(hiCtx, 'OUT BUF', 8, 180, 8, P.lime, 'VT323', 'left', 'top');
    rect(pxCtx, gx0 - 2, 177, actualSpan + 4, 16, P.black);
    outlineRect(pxCtx, gx0 - 2, 177, actualSpan + 4, 16, P.green);
    for (let c = 0; c < arrayN; c++) {
      const sx = gx0 + c * (cell + gap);
      rect(pxCtx, sx, 179, cell, 12, P.navy);
      const fillRatio = (outColFill[c] ?? 0) / kVis;
      const fillH = Math.round(fillRatio * 10);
      if (fillH > 0) {
        rect(pxCtx, sx + 1, 190 - fillH, Math.max(1, cell - 2), fillH, fillRatio > 0.75 ? P.yellow : P.lime);
      }
      outlineRect(pxCtx, sx, 179, cell, 12, P.green);
    }

    // Legend strip
    const legendY = 200;
    const items: Array<[string, string, number]> = [
      [P.blue, 'ACT', 8],
      [P.pink, 'WGT', 44],
      [P.lime, dataflow === 'ws' ? 'PSUM' : 'OUT', 80],
      [P.yellow, 'MAC', 124],
      [P.orange, 'STALL', 160],
    ];
    for (const [col, txt, lx] of items) {
      rect(pxCtx, lx, legendY + 2, 4, 4, col);
      label(hiCtx, txt, lx + 6, legendY, 8, P.lgray, 'VT323', 'left', 'top');
    }

    // --- RIGHT PANEL: MEMORY HIERARCHY & ACCELERGY MODEL ---
    label(hiCtx, 'MEM HIERARCHY', 211, 20, 8, P.lgray, 'VT323', 'left', 'top');

    rect(pxCtx, 212, 31, 120, 15, P.black);
    outlineRect(pxCtx, 212, 31, 120, 15, P.red);
    label(hiCtx, 'DRAM', 216, 34, 8, P.red, 'VT323', 'left', 'top');
    label(hiCtx, '200pJ/B', 328, 34, 8, P.lgray, 'VT323', 'right', 'top');

    const dramLanes = [252, 272, 292];
    const dramActiveCount = metrics.dramFrac > 0.55 ? 3 : metrics.dramFrac > 0.35 ? 2 : 1;
    for (let i = 0; i < dramLanes.length; i++) {
      const lx = dramLanes[i];
      line(pxCtx, lx, 46, lx, 55, i < dramActiveCount ? P.brown : P.navy);
      if (i < dramActiveCount) {
        const dirDown = i % 2 === 0;
        const phase = (elapsed * (1.6 + bw * 0.15) + i * 0.37) % 1;
        const py = dirDown ? 47 + Math.floor(phase * 7) : 53 - Math.floor(phase * 7);
        rect(pxCtx, lx - 1, py, 3, 2, metrics.memBound ? P.orange : P.red);
      }
    }

    rect(pxCtx, 212, 55, 120, 15, P.black);
    outlineRect(pxCtx, 212, 55, 120, 15, P.orange);
    label(hiCtx, 'GLB BUF', 216, 58, 8, P.orange, 'VT323', 'left', 'top');
    label(hiCtx, '6pJ/B', 328, 58, 8, P.lgray, 'VT323', 'right', 'top');

    const glbLanes = [236, 254, 272, 290, 308];
    const glbActiveCount = Math.min(5, Math.max(2, Math.ceil(arrayN * 0.7)));
    for (let i = 0; i < glbLanes.length; i++) {
      const lx = glbLanes[i];
      line(pxCtx, lx, 70, lx, 79, i < glbActiveCount ? P.dgray : P.navy);
      if (i < glbActiveCount) {
        const phase = (elapsed * (2.2 + arrayN * 0.25) + i * 0.23) % 1;
        const py = i % 2 === 0 ? 71 + Math.floor(phase * 7) : 77 - Math.floor(phase * 7);
        const pktCol = i % 3 === 0 ? P.blue : i % 3 === 1 ? P.pink : P.lime;
        rect(pxCtx, lx - 1, py, 3, 2, pktCol);
      }
    }

    rect(pxCtx, 212, 79, 120, 15, P.black);
    outlineRect(pxCtx, 212, 79, 120, 15, P.lime);
    label(hiCtx, 'PE REGS', 216, 82, 8, P.lime, 'VT323', 'left', 'top');
    label(hiCtx, '0.5pJ', 328, 82, 8, P.lgray, 'VT323', 'right', 'top');

    label(hiCtx, 'ENERGY BREAKDOWN', 211, 99, 8, P.lgray, 'VT323', 'left', 'top');
    const barX = 212;
    const barY = 110;
    const barW = 120;
    const barH = 11;
    const innerBarW = barW - 2;
    let wDram = Math.max(2, Math.round(metrics.dramFrac * innerBarW));
    let wGlb = Math.max(2, Math.round(metrics.glbFrac * innerBarW));
    let wPe = innerBarW - wDram - wGlb;
    if (wPe < 2) {
      const deficit = 2 - wPe;
      if (wDram >= wGlb) wDram = Math.max(2, wDram - deficit);
      else wGlb = Math.max(2, wGlb - deficit);
      wPe = Math.max(1, innerBarW - wDram - wGlb);
    }

    rect(pxCtx, barX + 1, barY + 1, wDram, barH - 2, P.red);
    rect(pxCtx, barX + 1 + wDram, barY + 1, wGlb, barH - 2, P.orange);
    rect(pxCtx, barX + 1 + wDram + wGlb, barY + 1, wPe, barH - 2, P.lime);
    outlineRect(pxCtx, barX, barY, barW, barH, P.lgray);

    const dramPct = Math.round(metrics.dramFrac * 100);
    const glbPct = Math.round(metrics.glbFrac * 100);
    const pePct = Math.max(0, 100 - dramPct - glbPct);

    rect(pxCtx, 212, 127, 4, 4, P.red);
    label(hiCtx, `D:${dramPct}%`, 218, 125, 8, P.white, 'VT323', 'left', 'top');
    rect(pxCtx, 254, 127, 4, 4, P.orange);
    label(hiCtx, `G:${glbPct}%`, 260, 125, 8, P.white, 'VT323', 'left', 'top');
    rect(pxCtx, 296, 127, 4, 4, P.lime);
    label(hiCtx, `P:${pePct}%`, 302, 125, 8, P.white, 'VT323', 'left', 'top');

    rect(pxCtx, 211, 139, 122, 70, P.navy);
    outlineRect(pxCtx, 211, 139, 122, 70, P.lavender);

    label(hiCtx, 'LATENCY', 216, 143, 8, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, `${formatCycles(metrics.latencyCycles)} cyc`, 328, 143, 8, P.white, 'VT323', 'right', 'top');

    label(hiCtx, 'ENERGY', 216, 156, 8, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, formatEnergyPJ(metrics.totalEnergyPJ), 328, 156, 8, P.yellow, 'VT323', 'right', 'top');

    const utilCol =
      metrics.utilPct >= 70 ? P.lime : metrics.utilPct >= 40 ? P.orange : P.red;
    label(hiCtx, 'UTIL', 216, 169, 8, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, `${metrics.utilPct.toFixed(1)}%`, 328, 169, 8, utilCol, 'VT323', 'right', 'top');

    label(hiCtx, 'REGIME', 216, 182, 8, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, metrics.memBound ? 'MEM-BOUND' : 'COMPUTE', 328, 182, 8, metrics.memBound ? P.red : P.lime, 'VT323', 'right', 'top');

    rect(pxCtx, 216, 197, 112, 7, P.black);
    const uFill = Math.max(1, Math.round((metrics.utilPct / 100) * 110));
    rect(pxCtx, 217, 198, uFill, 5, utilCol);
    outlineRect(pxCtx, 216, 197, 112, 7, P.dgray);
  };

  const drawDseView = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const wl = DSE_WORKLOADS[dseWorkload];
    const visiblePts = dsePoints.slice(0, dseSwept);
    const paretoSet = computeParetoFront(visiblePts, dsePlot, false);
    const scaleSimPareto = dseCrossCheck
      ? computeParetoFront(visiblePts, dsePlot, true)
      : new Set<number>();

    // Header right summary
    label(
      hiCtx,
      `${wl.shortLabel} ${wl.M}x${wl.K}x${wl.N}  ${dseFlow.toUpperCase()}  ${dseSwept}/${dsePoints.length}`,
      334,
      4,
      9,
      P.peach,
      'VT323',
      'right',
      'top'
    );

    // Panel vertical divider
    line(pxCtx, 139, 17, 139, 200, P.navy);
    // Footer divider
    line(pxCtx, 2, 201, lowW - 3, 201, P.navy);

    // --- LEFT PANEL: 4x4 LATENCY HEATMAP (for selected GLB: indices 0..15) ---
    label(hiCtx, 'LATENCY MAP', 6, 20, 8, P.yellow, 'VT323', 'left', 'top');
    label(hiCtx, `${dseGlb}MB GLB`, 134, 20, 8, P.blue, 'VT323', 'right', 'top');

    const hmPts = dsePoints.slice(0, 16);
    let minHmLog = Infinity;
    let maxHmLog = -Infinity;
    for (const p of hmPts) {
      const v = Math.log10(Math.max(1, p.latency));
      if (v < minHmLog) minHmLog = v;
      if (v > maxHmLog) maxHmLog = v;
    }

    const activeIdx = Math.min(dsePoints.length - 1, Math.max(0, dseSwept - 1));

    for (let r = 0; r < DSE_PES.length; r++) {
      const cy = HM_Y + r * (HM_CELL + HM_GAP);
      label(hiCtx, `${DSE_PES[r]}x`, HM_X - 3, cy + 7, 8, P.lgray, 'VT323', 'right', 'top');

      for (let c = 0; c < DSE_BWS.length; c++) {
        const ptIdx = r * 4 + c;
        const pt = dsePoints[ptIdx];
        const cx = HM_X + c * (HM_CELL + HM_GAP);
        const visited = ptIdx < dseSwept;
        const isPareto = visited && paretoSet.has(pt.idx);
        const isHovered = dseHoverIdx === pt.idx;
        const isCursor = ptIdx === activeIdx && dseSwept < dsePoints.length;

        if (!visited) {
          rect(pxCtx, cx, cy, HM_CELL, HM_CELL, P.navy);
          outlineRect(pxCtx, cx, cy, HM_CELL, HM_CELL, P.dgray);
        } else {
          const norm =
            (Math.log10(Math.max(1, pt.latency)) - minHmLog) /
            Math.max(1e-6, maxHmLog - minHmLog);
          const fillCol = latencyRampColor(norm);
          rect(pxCtx, cx, cy, HM_CELL, HM_CELL, fillCol);

          const textDark = fillCol === P.lime || fillCol === P.yellow || fillCol === P.orange;
          label(
            hiCtx,
            formatCycles(pt.latency),
            cx + HM_CELL / 2,
            cy + 8,
            7,
            textDark ? P.black : P.white,
            'VT323',
            'center',
            'top'
          );

          // Tiny Pareto marker pip in top-right corner of cell
          if (isPareto) {
            rect(pxCtx, cx + HM_CELL - 5, cy + 1, 4, 4, P.red);
            px(pxCtx, cx + HM_CELL - 4, cy + 2, P.white);
          }

          const border = isHovered ? P.white : isCursor ? P.white : isPareto ? P.red : P.black;
          outlineRect(pxCtx, cx, cy, HM_CELL, HM_CELL, border);
        }
      }
    }

    // Column BW labels
    for (let c = 0; c < DSE_BWS.length; c++) {
      const cx = HM_X + c * (HM_CELL + HM_GAP) + HM_CELL / 2;
      label(hiCtx, String(DSE_BWS[c]), cx, HM_Y + 4 * (HM_CELL + HM_GAP) + 1, 8, P.lgray, 'VT323', 'center', 'top');
    }
    label(hiCtx, 'BW (GB/s)', HM_X + 51, HM_Y + 4 * (HM_CELL + HM_GAP) + 10, 7, P.lavender, 'VT323', 'center', 'top');

    // --- BOTTOM-LEFT INSPECTOR CARD (hovered or active config) ---
    const inspectIdx =
      dseHoverIdx !== null && dseHoverIdx < dseSwept
        ? dseHoverIdx
        : Math.max(0, Math.min(dsePoints.length - 1, dseSwept - 1));
    const insp = dsePoints[inspectIdx];
    const inspPareto = paretoSet.has(insp.idx);

    rect(pxCtx, 5, 160, 130, 38, P.navy);
    outlineRect(pxCtx, 5, 160, 130, 38, dseHoverIdx !== null ? P.yellow : P.lavender);

    label(
      hiCtx,
      `PE ${insp.pe}x${insp.pe} ${insp.bw}GB/s ${insp.glbMB}M ${insp.flow.toUpperCase()}`,
      8,
      163,
      7.5,
      P.yellow,
      'VT323',
      'left',
      'top'
    );
    label(
      hiCtx,
      `LAT ${formatCycles(insp.latency)}  UTIL ${insp.utilPct.toFixed(0)}%`,
      8,
      174,
      7.5,
      P.white,
      'VT323',
      'left',
      'top'
    );
    label(
      hiCtx,
      `E ${formatMicroJ(insp.energyUJ)} A ${insp.areaMM2.toFixed(1)}mm2`,
      8,
      185,
      7.5,
      P.peach,
      'VT323',
      'left',
      'top'
    );
    label(
      hiCtx,
      inspPareto ? 'PARETO*' : 'DOM',
      132,
      185,
      7.5,
      inspPareto ? P.lime : P.lgray,
      'VT323',
      'right',
      'top'
    );

    // --- RIGHT PANEL: PARETO SCATTER PLOT ---
    const yTitle =
      dsePlot === 'energy' ? 'ENERGY' : dsePlot === 'area' ? 'AREA' : 'UTIL %';
    label(hiCtx, `PARETO: LAT vs ${yTitle}`, 144, 20, 8, P.yellow, 'VT323', 'left', 'top');

    // Legend in top-right of scatter panel
    if (dseCrossCheck) {
      rect(pxCtx, 250, 23, 3, 3, P.lime);
      label(hiCtx, 'TL', 255, 20, 7.5, P.lgray, 'VT323', 'left', 'top');
      outlineRect(pxCtx, 272, 23, 4, 4, P.white);
      label(hiCtx, 'SCALE-SIM', 278, 20, 7.5, P.white, 'VT323', 'left', 'top');
    } else {
      // Compact util ramp + Pareto front legend
      rect(pxCtx, 255, 23, 4, 4, P.blue);
      rect(pxCtx, 260, 23, 4, 4, P.lime);
      rect(pxCtx, 265, 23, 4, 4, P.yellow);
      label(hiCtx, 'UTIL', 271, 20, 7.5, P.lgray, 'VT323', 'left', 'top');
      line(pxCtx, 297, 25, 305, 25, P.red);
      label(hiCtx, 'FRONT', 307, 20, 7.5, P.red, 'VT323', 'left', 'top');
    }

    // Plot box & gridlines
    rect(pxCtx, PLOT_X, PLOT_Y, PLOT_W, PLOT_H, P.black);
    outlineRect(pxCtx, PLOT_X, PLOT_Y, PLOT_W, PLOT_H, P.lgray);

    for (let g = 1; g <= 3; g++) {
      const gx = PLOT_X + Math.round((PLOT_W * g) / 4);
      const gy = PLOT_Y + Math.round((PLOT_H * g) / 4);
      for (let yy = PLOT_Y + 2; yy < PLOT_Y + PLOT_H - 2; yy += 3) {
        px(pxCtx, gx, yy, P.navy);
      }
      for (let xx = PLOT_X + 2; xx < PLOT_X + PLOT_W - 2; xx += 3) {
        px(pxCtx, xx, gy, P.navy);
      }
    }

    const bounds = getPlotBounds();

    // Y-axis tick labels
    const fmtY = (v: number): string => {
      if (dsePlot === 'util') return `${Math.round(v)}%`;
      if (dsePlot === 'area') return `${v.toFixed(0)}`;
      if (v >= 1000) return `${(v / 1000).toFixed(1)}m`;
      if (v >= 10) return `${v.toFixed(0)}`;
      return v.toFixed(1);
    };
    label(hiCtx, fmtY(bounds.maxY), PLOT_X - 3, PLOT_Y, 7, P.lgray, 'VT323', 'right', 'top');
    label(
      hiCtx,
      fmtY((bounds.minY + bounds.maxY) / 2),
      PLOT_X - 3,
      PLOT_Y + PLOT_H / 2 - 4,
      7,
      P.lgray,
      'VT323',
      'right',
      'top'
    );
    label(hiCtx, fmtY(bounds.minY), PLOT_X - 3, PLOT_Y + PLOT_H - 8, 7, P.lgray, 'VT323', 'right', 'top');

    // X-axis tick labels (log latency)
    const xMinVal = Math.pow(10, bounds.minLogX);
    const xMidVal = Math.pow(10, (bounds.minLogX + bounds.maxLogX) / 2);
    const xMaxVal = Math.pow(10, bounds.maxLogX);
    label(hiCtx, formatCycles(xMinVal), PLOT_X + 2, PLOT_Y + PLOT_H + 2, 7, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, formatCycles(xMidVal), PLOT_X + PLOT_W / 2, PLOT_Y + PLOT_H + 2, 7, P.lgray, 'VT323', 'center', 'top');
    label(hiCtx, formatCycles(xMaxVal), PLOT_X + PLOT_W - 2, PLOT_Y + PLOT_H + 2, 7, P.lgray, 'VT323', 'right', 'top');
    label(hiCtx, 'LATENCY (LOG CYC) ->', PLOT_X + PLOT_W / 2, PLOT_Y + PLOT_H + 12, 7.5, P.lavender, 'VT323', 'center', 'top');

    // Draw SCALE-Sim stepped front & hollow points if X-CHECK is ON
    if (dseCrossCheck) {
      const ssFront = visiblePts
        .filter((p) => scaleSimPareto.has(p.idx))
        .sort((a, b) => a.scaleSimLatency - b.scaleSimLatency);
      for (let i = 0; i < ssFront.length - 1; i++) {
        const p1 = projectPoint(ssFront[i].scaleSimLatency, getMetricY(ssFront[i], dsePlot, true), bounds);
        const p2 = projectPoint(ssFront[i + 1].scaleSimLatency, getMetricY(ssFront[i + 1], dsePlot, true), bounds);
        // Subtle pink stepped line for SCALE-Sim cross-check front
        line(pxCtx, p1.x, p1.y, p2.x, p1.y, P.plum);
        line(pxCtx, p2.x, p1.y, p2.x, p2.y, P.plum);
      }
      for (const pt of visiblePts) {
        const pos = projectPoint(pt.scaleSimLatency, getMetricY(pt, dsePlot, true), bounds);
        outlineRect(pxCtx, pos.x - 1, pos.y - 1, 3, 3, scaleSimPareto.has(pt.idx) ? P.pink : P.white);
      }
    }

    // Draw Timeloop+Accelergy Pareto front red stepped line
    const frontPts = visiblePts
      .filter((p) => paretoSet.has(p.idx))
      .sort((a, b) => a.latency - b.latency);
    for (let i = 0; i < frontPts.length - 1; i++) {
      const p1 = projectPoint(frontPts[i].latency, getMetricY(frontPts[i], dsePlot, false), bounds);
      const p2 = projectPoint(frontPts[i + 1].latency, getMetricY(frontPts[i + 1], dsePlot, false), bounds);
      line(pxCtx, p1.x, p1.y, p2.x, p1.y, P.red);
      line(pxCtx, p2.x, p1.y, p2.x, p2.y, P.red);
    }

    // Draw Timeloop+Accelergy 3x3 scatter points colored by utilization
    for (const pt of visiblePts) {
      const pos = projectPoint(pt.latency, getMetricY(pt, dsePlot, false), bounds);
      const isP = paretoSet.has(pt.idx);
      const isH = dseHoverIdx === pt.idx;
      const isNewest = pt.idx === dseSwept - 1 && dseSwept < dsePoints.length;

      rect(pxCtx, pos.x - 1, pos.y - 1, 3, 3, utilColor(pt.utilPct));
      if (isP) {
        outlineRect(pxCtx, pos.x - 2, pos.y - 2, 5, 5, P.red);
      }
      if (isH || isNewest) {
        outlineRect(pxCtx, pos.x - 3, pos.y - 3, 7, 7, P.white);
      }
    }

    // Footer line
    label(
      hiCtx,
      'TIMELOOP -> latency/util · ACCELERGY -> energy/area · SCALE-SIM -> cross-check',
      lowW / 2,
      203,
      7.5,
      P.lgray,
      'VT323',
      'center',
      'top'
    );
  };

  let syncBars: () => void = () => {};

  const setViewMode = (mode: ViewMode) => {
    if (viewMode === mode) return;
    viewMode = mode;
    hoverPE = null;
    dseHoverIdx = null;
    syncBars();
    stage.renderNow();
  };

  const stage = createPixelStage({
    root,
    lowW,
    lowH,
    illustrativeNote: 'illustrative model',
    update(dt) {
      if (!playing) return;
      elapsed += dt * speed;
      if (viewMode === 'array') {
        const cyclesPerSec = 2.4;
        frac += dt * speed * cyclesPerSec;
        while (frac >= 1) {
          frac -= 1;
          advanceCycle();
        }
      } else {
        if (dseSwept < dsePoints.length) {
          dseSweepAccum += dt * speed * 6.0; // ~6 configs/sec * speed
          while (dseSweepAccum >= 1 && dseSwept < dsePoints.length) {
            dseSweepAccum -= 1;
            dseSwept += 1;
          }
        } else {
          dseHoldTimer += dt * speed;
          if (dseHoldTimer >= 3.0) {
            dseHoldTimer = 0;
            dseSwept = 1;
            dseSweepAccum = 0;
          }
        }
      }
    },
    onPointer(evt, lx, ly) {
      // Handle header tab clicks in either view
      if (evt.type === 'down') {
        if (
          lx >= TAB_ARRAY.x &&
          lx <= TAB_ARRAY.x + TAB_ARRAY.w &&
          ly >= TAB_ARRAY.y &&
          ly <= TAB_ARRAY.y + TAB_ARRAY.h
        ) {
          setViewMode('array');
          return;
        }
        if (
          lx >= TAB_DSE.x &&
          lx <= TAB_DSE.x + TAB_DSE.w &&
          ly >= TAB_DSE.y &&
          ly <= TAB_DSE.y + TAB_DSE.h
        ) {
          setViewMode('dse');
          return;
        }
      }

      if (evt.type === 'leave') {
        hoverPE = null;
        dseHoverIdx = null;
        if (!playing) stage.renderNow();
        return;
      }

      if (viewMode === 'array') {
        if (evt.type === 'move' || evt.type === 'down') {
          const { gx0, gy0, cell, gap } = getGridLayout();
          let found: { r: number; c: number } | null = null;
          for (let r = 0; r < arrayN; r++) {
            for (let c = 0; c < arrayN; c++) {
              const x = gx0 + c * (cell + gap);
              const y = gy0 + r * (cell + gap);
              if (lx >= x && lx < x + cell && ly >= y && ly < y + cell) {
                found = { r, c };
                break;
              }
            }
            if (found) break;
          }
          if (found?.r !== hoverPE?.r || found?.c !== hoverPE?.c) {
            hoverPE = found;
            if (!playing) stage.renderNow();
          }
        }
      } else if (evt.type === 'move' || evt.type === 'down') {
        // Check 4x4 heatmap hover first
        let foundIdx: number | null = null;
        for (let r = 0; r < DSE_PES.length; r++) {
          for (let c = 0; c < DSE_BWS.length; c++) {
            const cx = HM_X + c * (HM_CELL + HM_GAP);
            const cy = HM_Y + r * (HM_CELL + HM_GAP);
            if (lx >= cx && lx < cx + HM_CELL && ly >= cy && ly < cy + HM_CELL) {
              const candidate = r * 4 + c;
              if (candidate < dseSwept) foundIdx = candidate;
            }
          }
        }
        // Check scatter plot nearest point within 7px radius
        if (
          foundIdx === null &&
          lx >= PLOT_X &&
          lx <= PLOT_X + PLOT_W &&
          ly >= PLOT_Y &&
          ly <= PLOT_Y + PLOT_H
        ) {
          const bounds = getPlotBounds();
          let bestD2 = 49; // 7px radius
          for (let i = 0; i < dseSwept; i++) {
            const pt = dsePoints[i];
            const pos = projectPoint(pt.latency, getMetricY(pt, dsePlot, false), bounds);
            const dx = lx - pos.x;
            const dy = ly - pos.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < bestD2) {
              bestD2 = d2;
              foundIdx = pt.idx;
            }
          }
        }
        if (foundIdx !== dseHoverIdx) {
          dseHoverIdx = foundIdx;
          if (!playing) stage.renderNow();
        }
      }
    },
    draw(pxCtx, hiCtx) {
      rect(pxCtx, 0, 0, lowW, lowH, P.black);
      outlineRect(pxCtx, 1, 1, lowW - 2, lowH - 2, P.navy);
      drawHeaderTabs(pxCtx, hiCtx);

      if (viewMode === 'array') {
        drawArrayView(pxCtx, hiCtx);
      } else {
        drawDseView(pxCtx, hiCtx);
      }
    },
  });

  // Shared playback bar + VIEW selector
  const playbackControls = makePlaybackControls({
    root,
    initialPlaying: playing,
    onPlayToggle(p) {
      playing = p;
    },
    onStep() {
      playing = false;
      if (viewMode === 'array') {
        frac = 0.25;
        advanceCycle();
      } else {
        dseSwept = dseSwept < dsePoints.length ? dseSwept + 1 : 1;
        dseHoldTimer = 0;
      }
      stage.renderNow();
    },
    onReset() {
      if (viewMode === 'array') {
        resetArraySim();
      } else {
        resetDseSweep(false);
      }
      stage.renderNow();
    },
    onSpeedChange(sp) {
      speed = sp;
    },
    extra: [
      {
        type: 'select',
        id: 'view',
        label: 'VIEW',
        value: viewMode,
        options: [
          { value: 'array', label: 'ARRAY' },
          { value: 'dse', label: 'DSE / PARETO' },
        ],
        onChange(v) {
          setViewMode(v === 'dse' ? 'dse' : 'array');
        },
      },
    ],
  });

  // Array-specific control bar
  const arrayControls = makeControls(root, [
    {
      type: 'slider',
      id: 'arrayN',
      label: 'N',
      min: 2,
      max: 8,
      step: 1,
      value: arrayN,
      format: (v) => `${v}x${v}`,
      onChange(v) {
        arrayN = v;
        hoverPE = null;
        resetArraySim();
        if (!playing) {
          for (let i = 0; i < arrayN + 2; i++) advanceCycle();
          frac = 0.3;
        }
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'dataflow',
      label: 'FLOW',
      value: dataflow,
      options: [
        { value: 'ws', label: 'Weight-Stationary' },
        { value: 'os', label: 'Output-Stationary' },
      ],
      onChange(v) {
        dataflow = v === 'os' ? 'os' : 'ws';
        resetArraySim();
        if (!playing) {
          for (let i = 0; i < arrayN + 2; i++) advanceCycle();
          frac = 0.3;
        }
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'gemm',
      label: 'GEMM',
      value: GEMM_PRESETS[gemmIdx].id,
      options: GEMM_PRESETS.map((g) => ({ value: g.id, label: g.id })),
      onChange(v) {
        const idx = GEMM_PRESETS.findIndex((g) => g.id === v);
        if (idx >= 0) {
          gemmIdx = idx;
          stage.renderNow();
        }
      },
    },
    {
      type: 'slider',
      id: 'bw',
      label: 'BW',
      min: 1,
      max: 10,
      step: 1,
      value: bw,
      format: (v) => `${v} B/c`,
      onChange(v) {
        bw = v;
        if (!playing) {
          resetArraySim();
          for (let i = 0; i < arrayN + 3; i++) advanceCycle();
          frac = 0.3;
        }
        stage.renderNow();
      },
    },
  ]);

  // DSE / Pareto-specific control bar
  const dseControls = makeControls(root, [
    {
      type: 'select',
      id: 'dseWorkload',
      label: 'WORKLOAD',
      value: dseWorkload,
      options: [
        { value: 'light', label: 'Light 64x16x64' },
        { value: 'medium', label: 'Med 512x256x512' },
        { value: 'heavy', label: 'Heavy 2048x1024x2048' },
      ],
      onChange(v) {
        dseWorkload = v === 'light' || v === 'heavy' ? v : 'medium';
        resetDseSweep(opts.reducedMotion || !playing);
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'dseFlow',
      label: 'FLOW',
      value: dseFlow,
      options: [
        { value: 'ws', label: 'WS' },
        { value: 'os', label: 'OS' },
      ],
      onChange(v) {
        dseFlow = v === 'os' ? 'os' : 'ws';
        resetDseSweep(opts.reducedMotion || !playing);
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'dseGlb',
      label: 'GLB',
      value: String(dseGlb),
      options: DSE_GLBS.map((g) => ({ value: String(g), label: `${g}MB` })),
      onChange(v) {
        dseGlb = v === '4' ? 4 : 2;
        resetDseSweep(opts.reducedMotion || !playing);
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'dsePlot',
      label: 'PLOT',
      value: dsePlot,
      options: [
        { value: 'energy', label: 'Energy' },
        { value: 'area', label: 'Area' },
        { value: 'util', label: 'Utilization' },
      ],
      onChange(v) {
        dsePlot = v === 'area' || v === 'util' ? v : 'energy';
        stage.renderNow();
      },
    },
    {
      type: 'toggle',
      id: 'dseCrossCheck',
      label: 'X-CHECK SCALE-Sim',
      value: dseCrossCheck,
      onChange(v) {
        dseCrossCheck = v;
        stage.renderNow();
      },
    },
  ]);

  syncBars = () => {
    playbackControls.setValue('view', viewMode);
    arrayControls.el.style.display = viewMode === 'array' ? '' : 'none';
    dseControls.el.style.display = viewMode === 'dse' ? '' : 'none';
  };
  syncBars();

  if (opts.reducedMotion) {
    stage.renderNow();
  }

  return {
    start() {
      stage.start();
    },
    stop() {
      stage.stop();
    },
    destroy() {
      playbackControls.destroy();
      arrayControls.destroy();
      dseControls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
