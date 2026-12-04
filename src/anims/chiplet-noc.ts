import type { AnimFactory } from './types';
import { createPixelStage, label, type StagePointerEvent } from '../engine/stage';
import { P } from '../engine/palette';
import { dither, line, outlineRect, px as drawPx, rect } from '../engine/pixel';
import { makePlaybackControls } from '../engine/controls';

type Topology = 'chiplet' | 'monolithic';
type TrafficPattern = 'uniform' | 'hotspot' | 'transpose';
type ChipletId = 'cpu' | 'ai' | 'io' | 'hbm0' | 'hbm1';
type ZoomableChiplet = 'cpu' | 'ai' | 'io';

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

interface D2DLinkDef {
  id: string;
  a: ChipletId;
  b: ChipletId;
  points: Point[];
  weight: Record<TrafficPattern, number>;
}

interface PkgFlit {
  linkIdx: number;
  t: number; // 0..1
  dir: 1 | -1;
  color: string;
  speed: number;
}

interface MeshFlit {
  col: number;
  row: number;
  nextCol: number;
  nextRow: number;
  dstCol: number;
  dstRow: number;
  egress?: 'W' | 'E' | 'N' | 'S';
  progress: number;
  color: string;
  age: number;
}

interface CurvePoint {
  rate: number;
  lat: number;
  topo: Topology;
  pattern: TrafficPattern;
}

const LOW_W = 340;
const LOW_H = 210;

// Deterministic fast PRNG for reproducible lively traffic
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function heatColor(load: number): string {
  if (load < 0.35) return P.lime;
  if (load < 0.62) return P.yellow;
  if (load < 0.82) return P.orange;
  return P.red;
}

function hitBox(b: RectBox, x: number, y: number): boolean {
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

function polyLength(pts: Point[]): number {
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    const dy = pts[i + 1].y - pts[i].y;
    total += Math.hypot(dx, dy);
  }
  return total;
}

function samplePoly(pts: Point[], u: number): Point {
  const clamped = Math.max(0, Math.min(1, u));
  const total = polyLength(pts);
  if (total <= 0) return pts[0];
  let target = clamped * total;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= seg || i === pts.length - 2) {
      const f = seg > 0 ? target / seg : 0;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    target -= seg;
  }
  return pts[pts.length - 1];
}

// Analytical hockey-stick latency & saturation model (cycles)
function modelMetrics(topo: Topology, pattern: TrafficPattern, rate: number) {
  const baseLatMap: Record<Topology, Record<TrafficPattern, number>> = {
    chiplet: { uniform: 22, transpose: 25, hotspot: 24 },
    monolithic: { uniform: 13, transpose: 16, hotspot: 14 },
  };
  const satRateMap: Record<Topology, Record<TrafficPattern, number>> = {
    chiplet: { uniform: 0.66, transpose: 0.56, hotspot: 0.44 },
    monolithic: { uniform: 0.82, transpose: 0.70, hotspot: 0.56 },
  };

  const l0 = baseLatMap[topo][pattern];
  const rSat = satRateMap[topo][pattern];
  const util = Math.min(1.45, rate / rSat);
  const gap = Math.max(0.055, rSat - rate * 0.94);
  const queueDelay = (topo === 'chiplet' ? 6.8 : 4.2) * (rate / gap);
  const lat = Math.min(118, l0 + queueDelay);
  const effRate = Math.min(rate, rSat * 0.96) * (rate > rSat ? Math.max(0.76, 1 - (rate - rSat) * 0.45) : 1);
  const bwScale = topo === 'monolithic' ? 420 : 340;
  const bw = Math.round(effRate * bwScale);
  const cong = Math.min(1, Math.max(0.04, Math.pow(Math.min(1, util), 1.45)));

  return { l0, rSat, lat, bw, cong, util };
}

const CHIPLET_BOXES: Record<ChipletId, RectBox> = {
  hbm0: { x: 25, y: 46, w: 30, h: 116 },
  hbm1: { x: 171, y: 46, w: 30, h: 116 },
  cpu: { x: 67, y: 42, w: 46, h: 54 },
  ai: { x: 123, y: 42, w: 38, h: 54 },
  io: { x: 79, y: 116, w: 68, h: 46 },
};

const D2D_LINKS: D2DLinkDef[] = [
  {
    id: 'hbm0-cpu',
    a: 'hbm0',
    b: 'cpu',
    points: [
      { x: 55, y: 69 },
      { x: 67, y: 69 },
    ],
    weight: { uniform: 0.85, hotspot: 1.45, transpose: 0.9 },
  },
  {
    id: 'cpu-ai',
    a: 'cpu',
    b: 'ai',
    points: [
      { x: 113, y: 69 },
      { x: 123, y: 69 },
    ],
    weight: { uniform: 0.95, hotspot: 1.05, transpose: 1.45 },
  },
  {
    id: 'ai-hbm1',
    a: 'ai',
    b: 'hbm1',
    points: [
      { x: 161, y: 69 },
      { x: 171, y: 69 },
    ],
    weight: { uniform: 0.85, hotspot: 0.42, transpose: 0.95 },
  },
  {
    id: 'cpu-io',
    a: 'cpu',
    b: 'io',
    points: [
      { x: 92, y: 96 },
      { x: 92, y: 116 },
    ],
    weight: { uniform: 0.8, hotspot: 0.92, transpose: 1.25 },
  },
  {
    id: 'ai-io',
    a: 'ai',
    b: 'io',
    points: [
      { x: 138, y: 96 },
      { x: 138, y: 116 },
    ],
    weight: { uniform: 0.78, hotspot: 0.95, transpose: 1.2 },
  },
  {
    id: 'hbm0-io',
    a: 'hbm0',
    b: 'io',
    points: [
      { x: 55, y: 139 },
      { x: 79, y: 139 },
    ],
    weight: { uniform: 0.72, hotspot: 1.42, transpose: 0.85 },
  },
  {
    id: 'hbm1-io',
    a: 'hbm1',
    b: 'io',
    points: [
      { x: 171, y: 139 },
      { x: 147, y: 139 },
    ],
    weight: { uniform: 0.72, hotspot: 0.35, transpose: 0.85 },
  },
];

const BACK_BTN_BOX: RectBox = { x: 168, y: 20, w: 51, h: 12 };

const factory: AnimFactory = (root, opts) => {
  let playing = !opts.reducedMotion;
  let speed = 1;
  let topo: Topology = 'chiplet';
  let pattern: TrafficPattern = 'uniform';
  let injRate = 0.4;
  let zoomed: ZoomableChiplet | null = null;
  let hoveredChiplet: ChipletId | null = null;
  let hoveredBack = false;

  let simTime = 0;
  let rng = makeRng(0x5a17c91);

  // Package view state
  let linkLoads: number[] = D2D_LINKS.map(() => 0.25);
  let pkgFlits: PkgFlit[] = [];

  // Monolithic 5x4 mesh state
  const MONO_COLS = 5;
  const MONO_ROWS = 4;
  let monoFlits: MeshFlit[] = [];
  let monoRouterFill: number[] = new Array(MONO_COLS * MONO_ROWS).fill(0);
  let monoHLinkLoad: number[] = new Array((MONO_COLS - 1) * MONO_ROWS).fill(0.2);
  let monoVLinkLoad: number[] = new Array(MONO_COLS * (MONO_ROWS - 1)).fill(0.2);

  // Zoomed chiplet 4x3 mesh state
  const ZOOM_COLS = 4;
  const ZOOM_ROWS = 3;
  let zoomFlits: MeshFlit[] = [];
  let zoomRouterFill: number[] = new Array(ZOOM_COLS * ZOOM_ROWS).fill(0);
  let zoomHLinkLoad: number[] = new Array((ZOOM_COLS - 1) * ZOOM_ROWS).fill(0.2);
  let zoomVLinkLoad: number[] = new Array(ZOOM_COLS * (ZOOM_ROWS - 1)).fill(0.2);
  let zoomInjectFlash: number[] = new Array(ZOOM_COLS * ZOOM_ROWS).fill(0);

  // Telemetry & recorded Latency-vs-Injection curve samples
  let measuredLat = 28;
  let measuredBw = 136;
  let measuredCong = 0.38;
  let sampleAccum = 0;
  let spawnAccum = 0;
  let curvePoints: CurvePoint[] = [];

  function recordPoint(rate: number, lat: number, t: Topology, p: TrafficPattern): void {
    const bucketRate = Math.round(rate * 20) / 20;
    const existing = curvePoints.find(
      (pt) => pt.topo === t && pt.pattern === p && Math.abs(pt.rate - bucketRate) < 0.015
    );
    if (existing) {
      existing.lat = existing.lat * 0.65 + lat * 0.35;
    } else {
      curvePoints.push({ rate: bucketRate, lat, topo: t, pattern: p });
      if (curvePoints.length > 48) {
        curvePoints.shift();
      }
    }
  }

  function seedInitialPoints(): void {
    curvePoints = [];
    // Seed a couple of light baseline measurements for the initial pattern so the plot feels alive immediately
    for (const r of [0.15, 0.4]) {
      const m = modelMetrics('chiplet', pattern, r);
      curvePoints.push({ rate: r, lat: m.lat, topo: 'chiplet', pattern });
    }
  }

  function resetSim(): void {
    simTime = 0;
    rng = makeRng(0x5a17c91);
    pkgFlits = [];
    monoFlits = [];
    zoomFlits = [];
    linkLoads = D2D_LINKS.map(() => 0.22);
    monoRouterFill.fill(0);
    monoHLinkLoad.fill(0.18);
    monoVLinkLoad.fill(0.18);
    zoomRouterFill.fill(0);
    zoomHLinkLoad.fill(0.18);
    zoomVLinkLoad.fill(0.18);
    zoomInjectFlash.fill(0);
    sampleAccum = 0;
    spawnAccum = 0;
    seedInitialPoints();

    // Pre-warm simulation so the initial frame (including reducedMotion) is rich and populated
    for (let i = 0; i < 22; i++) {
      stepSim(0.06);
    }
  }

  function pickMeshDest(
    srcCol: number,
    srcRow: number,
    cols: number,
    rows: number,
    isZoom: boolean
  ): { dstCol: number; dstRow: number; egress?: 'W' | 'E' | 'N' | 'S' } {
    if (pattern === 'hotspot') {
      if (isZoom) {
        if (zoomed === 'cpu' || zoomed === 'io') {
          if (rng() < 0.62) return { dstCol: 0, dstRow: Math.min(rows - 1, 1), egress: 'W' };
        } else if (zoomed === 'ai') {
          if (rng() < 0.58) return { dstCol: 0, dstRow: 1, egress: 'W' };
        }
      } else {
        // Monolithic hotspot targets left memory controller column (col 0)
        if (rng() < 0.6) return { dstCol: 0, dstRow: Math.floor(rng() * rows) };
      }
    } else if (pattern === 'transpose') {
      const dc = Math.min(cols - 1, srcRow);
      const dr = Math.min(rows - 1, srcCol);
      if (dc !== srcCol || dr !== srcRow) {
        const egress = isZoom && rng() < 0.3 ? (dc === cols - 1 ? 'E' : dc === 0 ? 'W' : 'S') : undefined;
        return { dstCol: dc, dstRow: dr, egress };
      }
    }

    // Uniform or off-chip egress in zoomed view
    if (isZoom && rng() < 0.34) {
      const portRoll = rng();
      if (zoomed === 'cpu') {
        if (portRoll < 0.38) return { dstCol: 0, dstRow: 1, egress: 'W' };
        if (portRoll < 0.72) return { dstCol: cols - 1, dstRow: 1, egress: 'E' };
        return { dstCol: 1, dstRow: rows - 1, egress: 'S' };
      }
      if (zoomed === 'ai') {
        if (portRoll < 0.4) return { dstCol: 0, dstRow: 1, egress: 'W' };
        if (portRoll < 0.75) return { dstCol: cols - 1, dstRow: 1, egress: 'E' };
        return { dstCol: 2, dstRow: rows - 1, egress: 'S' };
      }
      // IO die
      if (portRoll < 0.35) return { dstCol: 1, dstRow: 0, egress: 'N' };
      if (portRoll < 0.65) return { dstCol: 2, dstRow: 0, egress: 'N' };
      if (portRoll < 0.82) return { dstCol: 0, dstRow: 1, egress: 'W' };
      return { dstCol: cols - 1, dstRow: 1, egress: 'E' };
    }

    let dc = Math.floor(rng() * cols);
    let dr = Math.floor(rng() * rows);
    if (dc === srcCol && dr === srcRow) {
      dc = (dc + 1) % cols;
    }
    return { dstCol: dc, dstRow: dr };
  }

  function stepMesh(
    flits: MeshFlit[],
    routerFill: number[],
    hLoad: number[],
    vLoad: number[],
    cols: number,
    rows: number,
    dt: number,
    baseCong: number,
    isZoom: boolean
  ): void {
    const flitColors = [P.blue, P.lime, P.pink, P.yellow, P.peach];

    // Spawn new flits proportionally to injection rate
    const spawnCount = injRate * dt * (isZoom ? 16 : 22);
    let spawns = Math.floor(spawnCount);
    if (rng() < spawnCount - spawns) spawns++;

    for (let i = 0; i < spawns; i++) {
      if (flits.length >= (isZoom ? 28 : 42)) break;
      const sc = Math.floor(rng() * cols);
      const sr = Math.floor(rng() * rows);
      const dest = pickMeshDest(sc, sr, cols, rows, isZoom);
      let nc = sc;
      let nr = sr;
      if (dest.dstCol !== sc) {
        nc = sc + (dest.dstCol > sc ? 1 : -1);
      } else if (dest.dstRow !== sr) {
        nr = sr + (dest.dstRow > sr ? 1 : -1);
      }
      flits.push({
        col: sc,
        row: sr,
        nextCol: nc,
        nextRow: nr,
        dstCol: dest.dstCol,
        dstRow: dest.dstRow,
        egress: dest.egress,
        progress: 0,
        color: dest.egress ? P.orange : flitColors[Math.floor(rng() * flitColors.length)],
        age: 0,
      });
      if (isZoom) {
        zoomInjectFlash[sr * cols + sc] = 1;
      }
    }

    // Decay link loads and router fill smoothly
    const decay = Math.exp(-dt * 2.8);
    for (let i = 0; i < hLoad.length; i++) {
      hLoad[i] = hLoad[i] * decay + baseCong * 0.28 * (1 - decay);
    }
    for (let i = 0; i < vLoad.length; i++) {
      vLoad[i] = vLoad[i] * decay + baseCong * 0.25 * (1 - decay);
    }

    const counts = new Array<number>(cols * rows).fill(0);
    const hopSpeed = Math.max(1.2, 3.8 - baseCong * 2.0);

    for (let i = flits.length - 1; i >= 0; i--) {
      const f = flits[i];
      f.age += dt;
      // Add congestion slowdown
      const routerIdx = f.row * cols + f.col;
      const localSlow = 1 / (1 + routerFill[routerIdx] * 0.35);
      f.progress += dt * hopSpeed * localSlow;
      counts[routerIdx]++;

      // Heat up traversed link
      if (f.nextCol !== f.col) {
        const minC = Math.min(f.col, f.nextCol);
        const idx = f.row * (cols - 1) + minC;
        if (idx >= 0 && idx < hLoad.length) {
          hLoad[idx] = Math.min(1, hLoad[idx] + dt * 0.72);
        }
      } else if (f.nextRow !== f.row) {
        const minR = Math.min(f.row, f.nextRow);
        const idx = minR * cols + f.col;
        if (idx >= 0 && idx < vLoad.length) {
          vLoad[idx] = Math.min(1, vLoad[idx] + dt * 0.72);
        }
      }

      if (f.progress >= 1) {
        f.progress = 0;
        f.col = f.nextCol;
        f.row = f.nextRow;

        if (f.col === f.dstCol && f.row === f.dstRow) {
          flits.splice(i, 1);
          continue;
        }
        // XY routing: X first, then Y
        if (f.col !== f.dstCol) {
          f.nextCol = f.col + (f.dstCol > f.col ? 1 : -1);
          f.nextRow = f.row;
        } else {
          f.nextCol = f.col;
          f.nextRow = f.row + (f.dstRow > f.row ? 1 : -1);
        }
      }
    }

    for (let i = 0; i < routerFill.length; i++) {
      const targetFill = Math.min(4, counts[i] + baseCong * 2.2);
      routerFill[i] += (targetFill - routerFill[i]) * Math.min(1, dt * 5);
    }

    if (isZoom) {
      for (let i = 0; i < zoomInjectFlash.length; i++) {
        zoomInjectFlash[i] = Math.max(0, zoomInjectFlash[i] - dt * 3.5);
      }
    }
  }

  function stepSim(dt: number): void {
    simTime += dt;
    const m = modelMetrics(topo, pattern, injRate);

    // Update package D2D link congestion loads smoothly
    for (let i = 0; i < D2D_LINKS.length; i++) {
      const w = D2D_LINKS[i].weight[pattern];
      const wave = 0.04 * Math.sin(simTime * 2.7 + i * 1.4);
      const target = Math.min(1, Math.max(0.05, m.cong * w + wave));
      linkLoads[i] += (target - linkLoads[i]) * Math.min(1, dt * 4.5);
    }

    // Spawn & advance D2D package flits
    spawnAccum += dt * (4 + injRate * 22);
    while (spawnAccum >= 1) {
      spawnAccum -= 1;
      if (pkgFlits.length < 34) {
        // Weighted link selection by traffic pattern
        let totalW = 0;
        for (const l of D2D_LINKS) totalW += l.weight[pattern];
        let r = rng() * totalW;
        let chosen = 0;
        for (let i = 0; i < D2D_LINKS.length; i++) {
          r -= D2D_LINKS[i].weight[pattern];
          if (r <= 0) {
            chosen = i;
            break;
          }
        }
        const dir: 1 | -1 =
          pattern === 'hotspot' && (chosen === 0 || chosen === 5)
            ? rng() < 0.72
              ? -1
              : 1
            : rng() < 0.5
              ? 1
              : -1;
        const colors = [P.blue, P.lime, P.yellow, P.pink, P.peach];
        pkgFlits.push({
          linkIdx: chosen,
          t: dir === 1 ? 0 : 1,
          dir,
          color: colors[Math.floor(rng() * colors.length)],
          speed: 0.7 + rng() * 0.5,
        });
      }
    }

    for (let i = pkgFlits.length - 1; i >= 0; i--) {
      const f = pkgFlits[i];
      const loadSlow = 1 / (1 + linkLoads[f.linkIdx] * 1.35);
      f.t += f.dir * dt * f.speed * 1.75 * loadSlow;
      if (f.t < 0 || f.t > 1) {
        pkgFlits.splice(i, 1);
      }
    }

    // Advance unified monolithic mesh when in monolithic mode
    if (topo === 'monolithic') {
      stepMesh(monoFlits, monoRouterFill, monoHLinkLoad, monoVLinkLoad, MONO_COLS, MONO_ROWS, dt, m.cong, false);
    }

    // Advance zoomed chiplet mesh when zoomed
    if (topo === 'chiplet' && zoomed !== null) {
      stepMesh(zoomFlits, zoomRouterFill, zoomHLinkLoad, zoomVLinkLoad, ZOOM_COLS, ZOOM_ROWS, dt, m.cong, true);
    }

    // Smoothly converge live telemetry with slight realistic cycle jitter
    const jitter = Math.sin(simTime * 5.1) * (0.6 + m.cong * 2.2);
    const targetLat = Math.max(m.l0, m.lat + jitter);
    measuredLat += (targetLat - measuredLat) * Math.min(1, dt * 4.5);
    measuredBw += (m.bw + Math.cos(simTime * 3.8) * 3 - measuredBw) * Math.min(1, dt * 4.5);
    measuredCong += (m.cong - measuredCong) * Math.min(1, dt * 4.5);

    sampleAccum += dt;
    if (sampleAccum >= 0.45) {
      sampleAccum = 0;
      recordPoint(injRate, measuredLat, topo, pattern);
    }
  }

  function drawChipletPackage(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // Organic substrate (2.5D layered dark border + corner C4 solder balls)
    rect(px, 13, 29, 200, 162, P.black);
    outlineRect(px, 12, 28, 202, 164, P.dgray);
    dither(px, 14, 30, 198, 160, P.dgray, 0.25);
    rect(px, 18, 34, 190, 150, P.black);

    // Corner substrate solder pads
    for (const [sx, sy] of [
      [15, 31],
      [208, 31],
      [15, 186],
      [208, 186],
    ]) {
      rect(px, sx, sy, 3, 3, P.brown);
      drawPx(px, sx, sy, P.peach);
    }

    // Silicon interposer (P.navy with fine routing traces + 3D bevel)
    rect(px, 21, 38, 184, 142, P.black); // drop shadow
    rect(px, 19, 36, 184, 142, P.navy);
    outlineRect(px, 19, 36, 184, 142, P.lavender);
    line(px, 20, 37, 201, 37, P.blue);

    // Fine interposer routing traces
    for (let ty = 44; ty <= 172; ty += 8) {
      for (let tx = 24; tx <= 198; tx += 4) {
        drawPx(px, tx, ty, P.dgray);
      }
    }
    for (let tx = 60; tx <= 166; tx += 12) {
      for (let ty = 42; ty <= 170; ty += 6) {
        drawPx(px, tx, ty, P.dgray);
      }
    }

    label(hi, 'SUBSTRATE', 15, 183, 5, P.lgray, 'VT323', 'left');
    label(hi, 'Si INTERPOSER', 200, 169, 5, P.lavender, 'VT323', 'right');

    // Draw D2D links across the interposer (3 parallel lanes + micro-bump dots)
    for (let i = 0; i < D2D_LINKS.length; i++) {
      const def = D2D_LINKS[i];
      const load = linkLoads[i];
      const col = heatColor(load);
      const p0 = def.points[0];
      const p1 = def.points[def.points.length - 1];
      const horiz = Math.abs(p1.x - p0.x) >= Math.abs(p1.y - p0.y);

      // Multi-lane D2D bundle
      for (const offset of [-3, 0, 3]) {
        if (horiz) {
          line(px, p0.x, p0.y + offset, p1.x, p1.y + offset, offset === 0 ? col : P.dgray);
          if (load > 0.55) {
            line(px, p0.x, p0.y + offset, p1.x, p1.y + offset, col);
          }
          // Micro-bump pads at both chiplet boundaries
          drawPx(px, p0.x, p0.y + offset, P.peach);
          drawPx(px, p1.x, p1.y + offset, P.peach);
        } else {
          line(px, p0.x + offset, p0.y, p1.x + offset, p1.y, offset === 0 ? col : P.dgray);
          if (load > 0.55) {
            line(px, p0.x + offset, p0.y, p1.x + offset, p1.y, col);
          }
          drawPx(px, p0.x + offset, p0.y, P.peach);
          drawPx(px, p1.x + offset, p1.y, P.peach);
        }
      }
    }

    // Animated flits traversing D2D links
    for (const f of pkgFlits) {
      const def = D2D_LINKS[f.linkIdx];
      const pt = samplePoly(def.points, f.t);
      const p0 = def.points[0];
      const p1 = def.points[def.points.length - 1];
      const horiz = Math.abs(p1.x - p0.x) >= Math.abs(p1.y - p0.y);
      const laneOff = f.dir === 1 ? -2 : 2;
      const fx = Math.round(pt.x + (horiz ? 0 : laneOff));
      const fy = Math.round(pt.y + (horiz ? laneOff : 0));
      rect(px, fx - 1, fy - 1, 3, 3, f.color);
      drawPx(px, fx, fy, P.white);
    }

    // Draw HBM0 and HBM1 vertical stacks
    for (const id of ['hbm0', 'hbm1'] as const) {
      const b = CHIPLET_BOXES[id];
      const isHot = id === 'hbm0' && pattern === 'hotspot';
      // 3D drop shadow
      rect(px, b.x + 2, b.y + 2, b.w, b.h, P.black);
      // Base stack body
      rect(px, b.x, b.y, b.w, b.h, P.navy);
      outlineRect(px, b.x, b.y, b.w, b.h, isHot ? P.red : P.blue);

      // 4 DRAM memory slices with TSV dots
      const sliceH = 22;
      for (let s = 0; s < 4; s++) {
        const sy = b.y + 22 + s * (sliceH + 1);
        rect(px, b.x + 3, sy, b.w - 6, sliceH - 2, s % 2 === 0 ? P.plum : P.navy);
        outlineRect(px, b.x + 3, sy, b.w - 6, sliceH - 2, isHot ? P.orange : P.lavender);
        // Memory bank stripes
        for (let k = 0; k < 3; k++) {
          rect(px, b.x + 6 + k * 6, sy + 4, 4, sliceH - 10, isHot ? P.red : P.blue);
        }
        // TSV micro-vias
        drawPx(px, b.x + 5, sy + sliceH - 4, P.peach);
        drawPx(px, b.x + b.w - 6, sy + sliceH - 4, P.peach);
      }

      // Header band
      rect(px, b.x + 1, b.y + 1, b.w - 2, 18, isHot ? P.red : P.blue);
      label(hi, id === 'hbm0' ? 'HBM0' : 'HBM1', b.x + b.w / 2, b.y + 3, 5.5, P.black, 'VT323', 'center');
      label(hi, '4-HI', b.x + b.w / 2, b.y + 11, 5, P.white, 'VT323', 'center');
    }

    // Draw CPU CLUSTER (clickable)
    {
      const b = CHIPLET_BOXES.cpu;
      const hov = hoveredChiplet === 'cpu';
      rect(px, b.x + 2, b.y + 2, b.w, b.h, P.black);
      rect(px, b.x, b.y, b.w, b.h, P.navy);
      outlineRect(px, b.x, b.y, b.w, b.h, hov ? P.white : P.lime);
      rect(px, b.x + 1, b.y + 1, b.w - 2, 12, P.green);

      // 2x2 RISC-V cores inside
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 2; c++) {
          const cx = b.x + 5 + c * 19;
          const cy = b.y + 16 + r * 14;
          rect(px, cx, cy, 16, 11, P.black);
          outlineRect(px, cx, cy, 16, 11, P.lime);
          rect(px, cx + 2, cy + 2, 5, 3, P.blue);
          rect(px, cx + 9, cy + 2, 5, 3, P.green);
          rect(px, cx + 2, cy + 7, 12, 2, P.dgray);
        }
      }
      // Shared L2 bar
      rect(px, b.x + 5, b.y + 45, b.w - 10, 5, P.blue);
      label(hi, 'CPU CLST', b.x + b.w / 2, b.y + 3, 5.5, P.white, 'VT323', 'center');
      if (hov) {
        rect(px, b.x + 7, b.y + 24, 32, 9, P.black);
        outlineRect(px, b.x + 7, b.y + 24, 32, 9, P.yellow);
        label(hi, 'ZOOM', b.x + b.w / 2, b.y + 25, 5, P.yellow, 'VT323', 'center');
      }
    }

    // Draw AI ACCEL (clickable)
    {
      const b = CHIPLET_BOXES.ai;
      const hov = hoveredChiplet === 'ai';
      rect(px, b.x + 2, b.y + 2, b.w, b.h, P.black);
      rect(px, b.x, b.y, b.w, b.h, P.plum);
      outlineRect(px, b.x, b.y, b.w, b.h, hov ? P.white : P.pink);
      rect(px, b.x + 1, b.y + 1, b.w - 2, 12, P.red);

      // Systolic PE checkerboard
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const px0 = b.x + 5 + c * 7;
          const py0 = b.y + 16 + r * 8;
          const pulse = ((r + c + Math.floor(simTime * 5)) & 3) === 0;
          rect(px, px0, py0, 5, 6, pulse ? P.orange : P.pink);
        }
      }
      label(hi, 'AI ACC', b.x + b.w / 2, b.y + 3, 5.5, P.white, 'VT323', 'center');
      if (hov) {
        rect(px, b.x + 3, b.y + 24, 32, 9, P.black);
        outlineRect(px, b.x + 3, b.y + 24, 32, 9, P.yellow);
        label(hi, 'ZOOM', b.x + b.w / 2, b.y + 25, 5, P.yellow, 'VT323', 'center');
      }
    }

    // Draw IO DIE (clickable)
    {
      const b = CHIPLET_BOXES.io;
      const hov = hoveredChiplet === 'io';
      rect(px, b.x + 2, b.y + 2, b.w, b.h, P.black);
      rect(px, b.x, b.y, b.w, b.h, P.navy);
      outlineRect(px, b.x, b.y, b.w, b.h, hov ? P.white : P.yellow);
      rect(px, b.x + 1, b.y + 1, b.w - 2, 11, P.brown);

      // Coherence directory + UCIe/PCIe lanes
      rect(px, b.x + 6, b.y + 16, 26, 13, P.black);
      outlineRect(px, b.x + 6, b.y + 16, 26, 13, P.yellow);
      rect(px, b.x + 36, b.y + 16, 26, 13, P.black);
      outlineRect(px, b.x + 36, b.y + 16, 26, 13, P.orange);

      for (let lane = 0; lane < 7; lane++) {
        rect(px, b.x + 7 + lane * 8, b.y + 33, 5, 8, lane % 2 === 0 ? P.peach : P.orange);
      }

      label(hi, 'IO DIE', b.x + b.w / 2, b.y + 2, 5.5, P.white, 'VT323', 'center');
      label(hi, 'DIR', b.x + 19, b.y + 18, 5, P.yellow, 'VT323', 'center');
      label(hi, 'PHY', b.x + 49, b.y + 18, 5, P.orange, 'VT323', 'center');
      if (hov) {
        rect(px, b.x + 18, b.y + 20, 32, 9, P.black);
        outlineRect(px, b.x + 18, b.y + 20, 32, 9, P.yellow);
        label(hi, 'ZOOM', b.x + b.w / 2, b.y + 21, 5, P.yellow, 'VT323', 'center');
      }
    }

    // Footer hint + heat legend inside bottom of viewport
    label(hi, 'CLICK CPU/AI/IO TO ZOOM', 9, 195, 5.5, P.peach, 'VT323', 'left');
    // Tiny heat ramp dots on bottom-right
    const legX = 152;
    rect(px, legX, 197, 5, 5, P.lime);
    rect(px, legX + 7, 197, 5, 5, P.yellow);
    rect(px, legX + 14, 197, 5, 5, P.orange);
    rect(px, legX + 21, 197, 5, 5, P.red);
    label(hi, 'CONG', legX + 29, 195, 5.5, P.lgray, 'VT323', 'left');
  }

  function drawMonolithicDie(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // Organic substrate frame
    rect(px, 12, 28, 202, 164, P.black);
    outlineRect(px, 12, 28, 202, 164, P.dgray);
    dither(px, 14, 30, 198, 160, P.dgray, 0.25);

    // Single unified monolithic silicon die
    const dieX = 22;
    const dieY = 36;
    const dieW = 182;
    const dieH = 148;
    rect(px, dieX + 2, dieY + 2, dieW, dieH, P.black);
    rect(px, dieX, dieY, dieW, dieH, P.navy);
    outlineRect(px, dieX, dieY, dieW, dieH, P.blue);

    // Subtle functional zone tints inside the unified die
    outlineRect(px, dieX + 4, dieY + 4, 86, 68, P.green);
    outlineRect(px, dieX + 92, dieY + 4, 86, 68, P.plum);
    outlineRect(px, dieX + 4, dieY + 74, 174, 68, P.dgray);

    label(hi, 'CPU ZONE', dieX + 7, dieY + 6, 5, P.lime, 'VT323', 'left');
    label(hi, 'AI ZONE', dieX + 175, dieY + 6, 5, P.pink, 'VT323', 'right');
    label(hi, 'UNIFIED IO + MC', dieX + 91, dieY + 132, 5, P.peach, 'VT323', 'center');

    // 5x4 unified 2D on-die mesh coordinates
    const startX = 43;
    const startY = 58;
    const stepX = 35;
    const stepY = 30;
    const nodePos = (c: number, r: number): Point => ({
      x: startX + c * stepX,
      y: startY + r * stepY,
    });

    // Horizontal links
    for (let r = 0; r < MONO_ROWS; r++) {
      for (let c = 0; c < MONO_COLS - 1; c++) {
        const a = nodePos(c, r);
        const b = nodePos(c + 1, r);
        const load = monoHLinkLoad[r * (MONO_COLS - 1) + c];
        const col = heatColor(load);
        line(px, a.x + 6, a.y - 1, b.x - 6, b.y - 1, col);
        line(px, a.x + 6, a.y + 1, b.x - 6, b.y + 1, col);
      }
    }
    // Vertical links
    for (let r = 0; r < MONO_ROWS - 1; r++) {
      for (let c = 0; c < MONO_COLS; c++) {
        const a = nodePos(c, r);
        const b = nodePos(c, r + 1);
        const load = monoVLinkLoad[r * MONO_COLS + c];
        const col = heatColor(load);
        line(px, a.x - 1, a.y + 6, b.x - 1, b.y - 6, col);
        line(px, a.x + 1, a.y + 6, b.x + 1, b.y - 6, col);
      }
    }

    // Routers
    for (let r = 0; r < MONO_ROWS; r++) {
      for (let c = 0; c < MONO_COLS; c++) {
        const p = nodePos(c, r);
        const fill = monoRouterFill[r * MONO_COLS + c];
        const border = c === 0 && pattern === 'hotspot' ? P.red : fill > 2.6 ? P.orange : P.lgray;
        rect(px, p.x - 6, p.y - 6, 12, 12, P.black);
        outlineRect(px, p.x - 6, p.y - 6, 12, 12, border);
        // Tiny buffer bar inside router
        const bars = Math.min(4, Math.ceil(fill));
        for (let k = 0; k < bars; k++) {
          rect(px, p.x - 4 + k * 2, p.y + 2, 1, 2, heatColor((k + 1) / 4));
        }
        drawPx(px, p.x, p.y - 2, P.blue);
      }
    }

    // Moving flits
    for (const f of monoFlits) {
      const a = nodePos(f.col, f.row);
      const b = nodePos(f.nextCol, f.nextRow);
      const fx = Math.round(a.x + (b.x - a.x) * f.progress);
      const fy = Math.round(a.y + (b.y - a.y) * f.progress);
      rect(px, fx - 1, fy - 1, 3, 3, f.color);
      drawPx(px, fx, fy, P.white);
    }

    label(hi, 'NO D2D BOUNDARY · 5x4 MESH', 9, 195, 5.5, P.blue, 'VT323', 'left');
  }

  function drawZoomedMesh(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    const z = zoomed ?? 'cpu';
    const accent = z === 'cpu' ? P.lime : z === 'ai' ? P.pink : P.yellow;
    const nodePrefix = z === 'cpu' ? 'RV' : z === 'ai' ? 'PE' : 'IO';

    // Die enclosure frame
    rect(px, 14, 34, 198, 154, P.navy);
    outlineRect(px, 14, 34, 198, 154, accent);
    dither(px, 16, 36, 194, 150, P.black, 0.25);

    // Clickable on-canvas [< PKG] badge
    rect(px, BACK_BTN_BOX.x, BACK_BTN_BOX.y, BACK_BTN_BOX.w, BACK_BTN_BOX.h, hoveredBack ? P.yellow : P.navy);
    outlineRect(px, BACK_BTN_BOX.x, BACK_BTN_BOX.y, BACK_BTN_BOX.w, BACK_BTN_BOX.h, P.yellow);
    label(
      hi,
      '< PKG',
      BACK_BTN_BOX.x + BACK_BTN_BOX.w / 2,
      BACK_BTN_BOX.y + 2,
      5.5,
      hoveredBack ? P.black : P.yellow,
      'VT323',
      'center'
    );

    const dieTitle =
      z === 'cpu' ? 'CPU CLUSTER · 4x3 MESH' : z === 'ai' ? 'AI ACCEL · 4x3 MESH' : 'IO DIE · 4x3 MESH';
    label(hi, dieTitle, 10, 21, 5.5, accent, 'VT323', 'left');

    // 4x3 Router Mesh geometry
    const startX = 44;
    const startY = 60;
    const stepX = 46;
    const stepY = 46;
    const rPos = (c: number, r: number): Point => ({
      x: startX + c * stepX,
      y: startY + r * stepY,
    });

    // D2D Egress ports at die boundary
    const egressPorts: Array<{ edge: 'W' | 'E' | 'N' | 'S'; x: number; y: number; text: string; linkIdx: number }> =
      z === 'cpu'
        ? [
            { edge: 'W', x: 14, y: startY + stepY, text: 'HBM0', linkIdx: 0 },
            { edge: 'E', x: 212, y: startY + stepY, text: 'AI', linkIdx: 1 },
            { edge: 'S', x: startX + stepX, y: 188, text: 'IO', linkIdx: 3 },
          ]
        : z === 'ai'
          ? [
              { edge: 'W', x: 14, y: startY + stepY, text: 'CPU', linkIdx: 1 },
              { edge: 'E', x: 212, y: startY + stepY, text: 'HBM1', linkIdx: 2 },
              { edge: 'S', x: startX + stepX * 2, y: 188, text: 'IO', linkIdx: 4 },
            ]
          : [
              { edge: 'N', x: startX + stepX, y: 34, text: 'CPU', linkIdx: 3 },
              { edge: 'N', x: startX + stepX * 2, y: 34, text: 'AI', linkIdx: 4 },
              { edge: 'W', x: 14, y: startY + stepY, text: 'HBM0', linkIdx: 5 },
              { edge: 'E', x: 212, y: startY + stepY, text: 'HBM1', linkIdx: 6 },
            ];

    for (const ep of egressPorts) {
      const col = heatColor(linkLoads[ep.linkIdx] ?? 0.3);
      if (ep.edge === 'W') {
        line(px, 14, ep.y, startX - 9, ep.y, col);
        rect(px, 10, ep.y - 4, 6, 9, P.brown);
        outlineRect(px, 10, ep.y - 4, 6, 9, P.peach);
        label(hi, ep.text, 18, ep.y - 11, 5, P.peach, 'VT323', 'left');
      } else if (ep.edge === 'E') {
        line(px, startX + (ZOOM_COLS - 1) * stepX + 9, ep.y, 212, ep.y, col);
        rect(px, 210, ep.y - 4, 6, 9, P.brown);
        outlineRect(px, 210, ep.y - 4, 6, 9, P.peach);
        label(hi, ep.text, 208, ep.y - 11, 5, P.peach, 'VT323', 'right');
      } else if (ep.edge === 'S') {
        line(px, ep.x, startY + (ZOOM_ROWS - 1) * stepY + 9, ep.x, 188, col);
        rect(px, ep.x - 5, 184, 11, 6, P.brown);
        outlineRect(px, ep.x - 5, 184, 11, 6, P.peach);
        label(hi, `D2D:${ep.text}`, ep.x + 9, 181, 5, P.peach, 'VT323', 'left');
      } else if (ep.edge === 'N') {
        line(px, ep.x, 34, ep.x, startY - 9, col);
        rect(px, ep.x - 5, 31, 11, 6, P.brown);
        outlineRect(px, ep.x - 5, 31, 11, 6, P.peach);
        label(hi, ep.text, ep.x + 8, 37, 5, P.peach, 'VT323', 'left');
      }
    }

    // Mesh horizontal links
    for (let r = 0; r < ZOOM_ROWS; r++) {
      for (let c = 0; c < ZOOM_COLS - 1; c++) {
        const a = rPos(c, r);
        const b = rPos(c + 1, r);
        const col = heatColor(zoomHLinkLoad[r * (ZOOM_COLS - 1) + c]);
        line(px, a.x + 9, a.y - 2, b.x - 9, b.y - 2, col);
        line(px, a.x + 9, a.y + 2, b.x - 9, b.y + 2, col);
      }
    }
    // Mesh vertical links
    for (let r = 0; r < ZOOM_ROWS - 1; r++) {
      for (let c = 0; c < ZOOM_COLS; c++) {
        const a = rPos(c, r);
        const b = rPos(c, r + 1);
        const col = heatColor(zoomVLinkLoad[r * ZOOM_COLS + c]);
        line(px, a.x - 2, a.y + 9, b.x - 2, b.y - 9, col);
        line(px, a.x + 2, a.y + 9, b.x + 2, b.y - 9, col);
      }
    }

    // Routers + synthetic NI tiles + live VC buffer bars
    for (let r = 0; r < ZOOM_ROWS; r++) {
      for (let c = 0; c < ZOOM_COLS; c++) {
        const p = rPos(c, r);
        const idx = r * ZOOM_COLS + c;
        const fill = zoomRouterFill[idx];
        const flash = zoomInjectFlash[idx] > 0.25;

        // Router box
        rect(px, p.x - 9, p.y - 9, 18, 18, P.black);
        outlineRect(px, p.x - 9, p.y - 9, 18, 18, fill > 2.8 ? P.red : accent);

        // Crossbar X inside router
        drawPx(px, p.x - 2, p.y - 2, P.dgray);
        drawPx(px, p.x + 2, p.y - 2, P.dgray);
        drawPx(px, p.x, p.y, P.lavender);
        drawPx(px, p.x - 2, p.y + 2, P.dgray);
        drawPx(px, p.x + 2, p.y + 2, P.dgray);

        // Vertical 4-slot VC buffer meter on right inner edge of router
        const slots = Math.min(4, Math.max(0, Math.round(fill)));
        for (let s = 0; s < 4; s++) {
          const sy = p.y + 5 - s * 3;
          const active = s < slots;
          rect(px, p.x + 5, sy, 2, 2, active ? heatColor((s + 1) / 4) : P.navy);
        }

        // Synthetic Initiator / NI corner tile (top-left of each router)
        rect(px, p.x - 14, p.y - 14, 9, 7, flash ? P.yellow : P.dgray);
        outlineRect(px, p.x - 14, p.y - 14, 9, 7, flash ? P.white : P.lgray);
        label(hi, `${nodePrefix}${idx}`, p.x - 1, p.y + 10, 4.5, P.lgray, 'VT323', 'center');
      }
    }

    // Moving XY-routed flits
    for (const f of zoomFlits) {
      const a = rPos(f.col, f.row);
      const b = rPos(f.nextCol, f.nextRow);
      const fx = Math.round(a.x + (b.x - a.x) * f.progress);
      const fy = Math.round(a.y + (b.y - a.y) * f.progress);
      rect(px, fx - 1, fy - 1, 3, 3, f.color);
      drawPx(px, fx, fy, P.white);
    }

    label(hi, 'XY ROUTING · VC BUF · D2D PORTS', 9, 195, 5.5, P.lgray, 'VT323', 'left');
  }

  function drawRightPanel(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // Panel container
    rect(px, 226, 18, 110, 188, P.black);
    outlineRect(px, 226, 18, 110, 188, P.dgray);

    // Plot Title
    label(hi, 'LATENCY vs INJ', 281, 21, 5.5, P.yellow, 'VT323', 'center');

    // Plot area
    const plotX = 244;
    const plotY = 33;
    const plotW = 86;
    const plotH = 74;
    rect(px, plotX, plotY, plotW, plotH, P.navy);
    outlineRect(px, plotX, plotY, plotW, plotH, P.lavender);

    // Subtle grid lines
    for (let g = 1; g <= 3; g++) {
      const gy = plotY + Math.round((plotH * g) / 4);
      for (let gx = plotX + 2; gx < plotX + plotW - 1; gx += 3) {
        drawPx(px, gx, gy, P.dgray);
      }
    }
    for (let g = 1; g <= 3; g++) {
      const gx = plotX + Math.round((plotW * g) / 4);
      for (let gy = plotY + 2; gy < plotY + plotH - 1; gy += 3) {
        drawPx(px, gx, gy, P.dgray);
      }
    }

    const maxLat = 120;
    const toPlot = (r: number, l: number): Point => ({
      x: plotX + 2 + Math.round(Math.max(0, Math.min(1, r)) * (plotW - 4)),
      y: plotY + plotH - 2 - Math.round(Math.max(0, Math.min(1, l / maxLat)) * (plotH - 4)),
    });

    // Faint analytical hockey-stick guide curves (both topologies for comparison!)
    const drawGuide = (t: Topology, col: string, dotted: boolean) => {
      let prev: Point | null = null;
      for (let step = 1; step <= 18; step++) {
        const r = step * 0.05;
        const m = modelMetrics(t, pattern, r);
        const pt = toPlot(r, m.lat);
        if (prev) {
          if (!dotted || step % 2 === 0) {
            line(px, prev.x, prev.y, pt.x, pt.y, col);
          }
        }
        prev = pt;
      }
    };

    // Draw inactive topology faint, active topology crisp
    if (topo === 'chiplet') {
      drawGuide('monolithic', P.dgray, true);
      drawGuide('chiplet', P.plum, false);
    } else {
      drawGuide('chiplet', P.dgray, true);
      drawGuide('monolithic', P.green, false);
    }

    // Plot real recorded measurement dots for the active traffic pattern
    for (const pt of curvePoints) {
      if (pt.pattern !== pattern) continue;
      const p = toPlot(pt.rate, pt.lat);
      const col = pt.topo === 'chiplet' ? P.pink : P.blue;
      rect(px, p.x - 1, p.y - 1, 3, 3, col);
    }

    // Current live operating point crosshair
    const curPt = toPlot(injRate, measuredLat);
    line(px, curPt.x, plotY + 1, curPt.x, plotY + plotH - 2, P.dgray);
    rect(px, curPt.x - 2, curPt.y - 2, 5, 5, P.yellow);
    drawPx(px, curPt.x, curPt.y, P.white);

    // Axis ticks & labels
    label(hi, '120', plotX - 2, plotY - 1, 5, P.lgray, 'VT323', 'right');
    label(hi, '60', plotX - 2, plotY + plotH / 2 - 3, 5, P.lgray, 'VT323', 'right');
    label(hi, '0', plotX - 2, plotY + plotH - 6, 5, P.lgray, 'VT323', 'right');
    label(hi, '0.0', plotX, plotY + plotH + 2, 5, P.lgray, 'VT323', 'left');
    label(hi, 'INJ', plotX + plotW / 2, plotY + plotH + 2, 5, P.lgray, 'VT323', 'center');
    label(hi, '1.0', plotX + plotW, plotY + plotH + 2, 5, P.lgray, 'VT323', 'right');

    // Mini legend below plot
    rect(px, 232, 118, 4, 4, P.pink);
    label(hi, 'CHIP', 238, 116, 5, P.pink, 'VT323', 'left');
    rect(px, 282, 118, 4, 4, P.blue);
    label(hi, 'MONO', 288, 116, 5, P.blue, 'VT323', 'left');

    // Live Metrics Card
    rect(px, 230, 127, 102, 74, P.navy);
    outlineRect(px, 230, 127, 102, 74, P.lavender);

    const latCol = measuredLat > 65 ? P.red : measuredLat > 38 ? P.orange : P.lime;
    label(hi, 'LAT', 235, 131, 5.5, P.lgray, 'VT323', 'left');
    label(hi, `${measuredLat.toFixed(1)}c`, 327, 131, 5.5, latCol, 'VT323', 'right');

    label(hi, 'BW', 235, 144, 5.5, P.lgray, 'VT323', 'left');
    label(hi, `${Math.round(measuredBw)}GB/s`, 327, 144, 5.5, P.blue, 'VT323', 'right');

    const congPct = Math.round(measuredCong * 100);
    label(hi, 'CONG', 235, 157, 5.5, P.lgray, 'VT323', 'left');
    label(hi, `${congPct}%`, 327, 157, 5.5, heatColor(measuredCong), 'VT323', 'right');

    // Segmented congestion bar
    rect(px, 235, 170, 92, 6, P.black);
    outlineRect(px, 235, 170, 92, 6, P.dgray);
    const fillW = Math.round(88 * measuredCong);
    if (fillW > 0) {
      rect(px, 237, 172, fillW, 2, heatColor(measuredCong));
    }

    // Active configuration tag
    const patShort = pattern === 'hotspot' ? 'HOT->HBM0' : pattern === 'transpose' ? 'TRANSPOSE' : 'UNIFORM';
    label(hi, `${topo === 'chiplet' ? 'CHP' : 'MNO'}·${patShort}`, 281, 182, 5, P.peach, 'VT323', 'center');
    label(hi, `INJ ${injRate.toFixed(2)}`, 281, 191, 5, P.yellow, 'VT323', 'center');
  }

  function onPointer(evt: StagePointerEvent, lx: number, ly: number): void {
    if (evt.type === 'leave') {
      hoveredChiplet = null;
      hoveredBack = false;
      stage.canvas.style.cursor = 'default';
      if (!playing) stage.renderNow();
      return;
    }

    if (evt.type === 'move') {
      let prevHov = hoveredChiplet;
      let prevBack = hoveredBack;
      hoveredChiplet = null;
      hoveredBack = false;

      if (topo === 'chiplet' && zoomed !== null) {
        if (hitBox(BACK_BTN_BOX, lx, ly)) {
          hoveredBack = true;
        }
      } else if (topo === 'chiplet' && zoomed === null) {
        for (const id of ['cpu', 'ai', 'io'] as const) {
          if (hitBox(CHIPLET_BOXES[id], lx, ly)) {
            hoveredChiplet = id;
            break;
          }
        }
      }

      stage.canvas.style.cursor = hoveredChiplet || hoveredBack ? 'pointer' : 'default';
      if ((prevHov !== hoveredChiplet || prevBack !== hoveredBack) && !playing) {
        stage.renderNow();
      }
      return;
    }

    if (evt.type === 'click') {
      if (topo === 'chiplet' && zoomed !== null) {
        if (hitBox(BACK_BTN_BOX, lx, ly)) {
          zoomed = null;
          hoveredBack = false;
          controls.setActive('backPkg', false);
          stage.renderNow();
        }
        return;
      }

      if (topo === 'chiplet' && zoomed === null) {
        for (const id of ['cpu', 'ai', 'io'] as const) {
          if (hitBox(CHIPLET_BOXES[id], lx, ly)) {
            zoomed = id;
            hoveredChiplet = null;
            zoomFlits = [];
            zoomRouterFill.fill(0.4);
            // Pre-populate zoomed mesh with a few flits immediately
            for (let i = 0; i < 8; i++) stepSim(0.05);
            controls.setActive('backPkg', true);
            stage.renderNow();
            return;
          }
        }
      }
    }
  }

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote: 'gem5 garnet-style illustrative model',
    onPointer,
    update(dt) {
      if (!playing) return;
      stepSim(dt * speed);
    },
    draw(px, hi) {
      // Background
      rect(px, 0, 0, LOW_W, LOW_H, P.black);

      // Header bar
      rect(px, 0, 0, LOW_W, 16, P.navy);
      line(px, 0, 16, LOW_W - 1, 16, P.dgray);
      const headerTitle =
        topo === 'monolithic'
          ? 'MONOLITHIC RISCV DIE'
          : zoomed
            ? `CHIPLET ZOOM: ${zoomed.toUpperCase()}`
            : '2.5D CHIPLET PACKAGE';
      label(hi, headerTitle, 6, 4, 4.5, P.yellow, 'PS2P', 'left');
      label(hi, 'gem5 NOC', LOW_W - 6, 4, 4.5, P.lavender, 'PS2P', 'right');

      // Left viewport frame
      rect(px, 4, 18, 218, 188, P.black);
      outlineRect(px, 4, 18, 218, 188, P.dgray);

      if (topo === 'monolithic') {
        drawMonolithicDie(px, hi);
      } else if (zoomed !== null) {
        drawZoomedMesh(px, hi);
      } else {
        drawChipletPackage(px, hi);
      }

      drawRightPanel(px, hi);
    },
  });

  const controls = makePlaybackControls({
    root,
    initialPlaying: playing,
    onPlayToggle(p) {
      playing = p;
      if (playing) {
        stage.start();
      } else {
        stage.stop();
        stage.renderNow();
      }
    },
    onStep() {
      stepSim(0.16 * speed);
      stage.renderNow();
    },
    onReset() {
      zoomed = null;
      controls.setActive('backPkg', false);
      resetSim();
      stage.renderNow();
    },
    onSpeedChange(sp) {
      speed = sp;
    },
    extra: [
      {
        type: 'select',
        id: 'topo',
        label: 'TOPO',
        value: topo,
        options: [
          { value: 'chiplet', label: 'CHIPLET' },
          { value: 'monolithic', label: 'MONOLITHIC' },
        ],
        onChange(v) {
          topo = v === 'monolithic' ? 'monolithic' : 'chiplet';
          if (topo === 'monolithic') {
            zoomed = null;
            controls.setActive('backPkg', false);
            monoFlits = [];
            for (let i = 0; i < 10; i++) stepSim(0.05);
          }
          recordPoint(injRate, modelMetrics(topo, pattern, injRate).lat, topo, pattern);
          stage.renderNow();
        },
      },
      {
        type: 'select',
        id: 'pattern',
        label: 'PATTERN',
        value: pattern,
        options: [
          { value: 'uniform', label: 'Uniform' },
          { value: 'hotspot', label: 'Hotspot -> HBM0' },
          { value: 'transpose', label: 'Transpose' },
        ],
        onChange(v) {
          if (v === 'hotspot' || v === 'transpose' || v === 'uniform') {
            pattern = v;
            recordPoint(injRate, modelMetrics(topo, pattern, injRate).lat, topo, pattern);
            stage.renderNow();
          }
        },
      },
      {
        type: 'slider',
        id: 'injRate',
        label: 'INJ',
        min: 0.1,
        max: 0.9,
        step: 0.05,
        value: injRate,
        format: (v) => `${v.toFixed(2)} flit/c`,
        onChange(v) {
          injRate = Math.round(v * 20) / 20;
          const m = modelMetrics(topo, pattern, injRate);
          recordPoint(injRate, m.lat, topo, pattern);
          if (!playing) {
            for (let i = 0; i < 4; i++) stepSim(0.05);
          }
          stage.renderNow();
        },
      },
      {
        type: 'button',
        id: 'backPkg',
        label: 'BACK TO PKG',
        active: false,
        onClick() {
          if (zoomed !== null) {
            zoomed = null;
            controls.setActive('backPkg', false);
            stage.renderNow();
          }
        },
      },
    ],
  });

  resetSim();
  stage.renderNow();

  return {
    start() {
      if (playing) {
        stage.start();
      } else {
        stage.renderNow();
      }
    },
    stop() {
      stage.stop();
    },
    destroy() {
      controls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
