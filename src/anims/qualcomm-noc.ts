import type { AnimFactory } from './types';
import { createPixelStage, label, type StagePointerEvent } from '../engine/stage';
import { P } from '../engine/palette';
import { line, outlineRect, px as drawPx, rect } from '../engine/pixel';
import { makePlaybackControls } from '../engine/controls';

type TrafficMode = 'IDLE' | 'STREAM' | 'BURST';
type ChannelType = 'AR' | 'R' | 'AW' | 'B';
type TargetId = 'DDR' | 'LLC' | 'SRAM';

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

interface Initiator {
  id: 'CPU' | 'GPU' | 'NPU' | 'DSP' | 'CAM';
  mode: TrafficMode;
  box: RectBox;
  entryRow: number;
  preferredTarget: TargetId;
  bwVote: number; // GB/s
  measuredBw: number;
  flash: number;
}

interface Target {
  id: TargetId;
  row: number;
  box: RectBox;
  accent: string;
  baseCycles: number;
}

interface NoCPacket {
  id: number;
  channel: ChannelType;
  initIdx: number;
  targetIdx: number;
  path: Point[];
  segIdx: number;
  segT: number;
  startCycles: number;
  routerCol: number;
  routerRow: number;
  isResponse: boolean;
}

interface XlsPulse {
  t: number; // 0..1
  color: string;
  row: number;
}

const LOW_W = 340;
const LOW_H = 215;

const MESH_COLS = 4;
const MESH_ROWS = 3;
const MESH_XS = [88, 126, 164, 202];
const MESH_YS = [34, 76, 118];

const KPI_LATENCY = 48; // cycles threshold

const CLOCK_LEVELS = [
  { level: 'L0', mhz: 200, color: P.green, speedMult: 0.72, cycPerHop: 8, pwrMw: 85 },
  { level: 'L1', mhz: 400, color: P.blue, speedMult: 1.0, cycPerHop: 6, pwrMw: 160 },
  { level: 'L2', mhz: 800, color: P.yellow, speedMult: 1.48, cycPerHop: 5, pwrMw: 310 },
  { level: 'L3', mhz: 1200, color: P.red, speedMult: 2.05, cycPerHop: 4, pwrMw: 520 },
] as const;

const CHANNEL_COLOR: Record<ChannelType, string> = {
  AR: P.blue,
  R: P.lime,
  AW: P.orange,
  B: P.yellow,
};

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hitBox(b: RectBox, x: number, y: number): boolean {
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

function nextMode(m: TrafficMode): TrafficMode {
  if (m === 'IDLE') return 'STREAM';
  if (m === 'STREAM') return 'BURST';
  return 'IDLE';
}

function routerPt(col: number, row: number): Point {
  return { x: MESH_XS[col], y: MESH_YS[row] };
}

const factory: AnimFactory = (root, opts) => {
  let playing = !opts.reducedMotion;
  let speed = 1;
  let loadPct = 50; // 20..100
  let dcvsEnabled = true;
  let showXlsVignette = true;

  let simTime = 0;
  let simCycles = 0;
  let rng = makeRng(0x9a44c01);
  let nextPktId = 1;

  let hoveredInit: number | null = null;
  let hoveredTarget: number | null = null;

  const targets: Target[] = [
    { id: 'DDR', row: 0, box: { x: 224, y: 20, w: 50, h: 28 }, accent: P.pink, baseCycles: 12 },
    { id: 'LLC', row: 1, box: { x: 224, y: 62, w: 50, h: 28 }, accent: P.blue, baseCycles: 6 },
    { id: 'SRAM', row: 2, box: { x: 224, y: 104, w: 50, h: 28 }, accent: P.lime, baseCycles: 3 },
  ];

  function createInitialInitiators(): Initiator[] {
    return [
      {
        id: 'CPU',
        mode: 'STREAM',
        box: { x: 5, y: 20, w: 58, h: 20 },
        entryRow: 0,
        preferredTarget: 'LLC',
        bwVote: 0,
        measuredBw: 0,
        flash: 0,
      },
      {
        id: 'GPU',
        mode: 'STREAM',
        box: { x: 5, y: 43, w: 58, h: 20 },
        entryRow: 0,
        preferredTarget: 'DDR',
        bwVote: 0,
        measuredBw: 0,
        flash: 0,
      },
      {
        id: 'NPU',
        mode: 'BURST',
        box: { x: 5, y: 66, w: 58, h: 20 },
        entryRow: 1,
        preferredTarget: 'DDR',
        bwVote: 0,
        measuredBw: 0,
        flash: 0,
      },
      {
        id: 'DSP',
        mode: 'IDLE',
        box: { x: 5, y: 89, w: 58, h: 20 },
        entryRow: 2,
        preferredTarget: 'SRAM',
        bwVote: 0,
        measuredBw: 0,
        flash: 0,
      },
      {
        id: 'CAM',
        mode: 'STREAM',
        box: { x: 5, y: 112, w: 58, h: 20 },
        entryRow: 2,
        preferredTarget: 'LLC',
        bwVote: 0,
        measuredBw: 0,
        flash: 0,
      },
    ];
  }

  let initiators: Initiator[] = createInitialInitiators();
  let packets: NoCPacket[] = [];
  let routerQueue: number[] = new Array(MESH_COLS * MESH_ROWS).fill(0);
  let activeClockIdx = 1; // L1 default
  let totalVoteBw = 0;

  // Latency histogram (12 bins: 10..94 cycles, 7 cycles per bin)
  const HIST_BINS = 12;
  let histCounts: number[] = new Array(HIST_BINS).fill(0);
  let recentLatencies: number[] = [];
  let avgLatency = 26;
  let p95Latency = 34;
  let kpiPassPct = 96;

  // Excel -> TLM vignette state
  let xlsRowIdx = 0;
  let xlsTimer = 0;
  let xlsPulses: XlsPulse[] = [];
  let tlmFlash = 0;
  let spawnAccum = 0;

  // Build XY route polyline between initiator and target
  function buildForwardPath(initIdx: number, targetIdx: number): Point[] {
    const init = initiators[initIdx];
    const tgt = targets[targetIdx];
    const startY = init.box.y + Math.floor(init.box.h / 2);
    const pts: Point[] = [];
    pts.push({ x: init.box.x + init.box.w, y: startY });
    pts.push({ x: 72, y: startY });
    pts.push({ x: 72, y: MESH_YS[init.entryRow] });
    // XY: move horizontally from col 0 -> col 3, or bend vertically at a column
    const bendCol = Math.min(MESH_COLS - 1, Math.max(0, (initIdx + targetIdx) % 3 + 1));
    for (let c = 0; c <= bendCol; c++) {
      pts.push(routerPt(c, init.entryRow));
    }
    if (tgt.row !== init.entryRow) {
      const step = tgt.row > init.entryRow ? 1 : -1;
      for (let r = init.entryRow + step; r !== tgt.row + step; r += step) {
        pts.push(routerPt(bendCol, r));
      }
    }
    for (let c = bendCol + 1; c < MESH_COLS; c++) {
      pts.push(routerPt(c, tgt.row));
    }
    pts.push({ x: tgt.box.x, y: MESH_YS[tgt.row] });
    return pts;
  }

  // Shortest structural router path (for target hover overlay)
  function buildShortestStructuralNodes(initIdx: number, targetIdx: number): Array<{ col: number; row: number }> {
    const init = initiators[initIdx];
    const tgt = targets[targetIdx];
    const nodes: Array<{ col: number; row: number }> = [];
    // X-first minimal Manhattan path across the 4x3 mesh
    for (let c = 0; c < MESH_COLS; c++) {
      nodes.push({ col: c, row: init.entryRow });
    }
    if (tgt.row !== init.entryRow) {
      const step = tgt.row > init.entryRow ? 1 : -1;
      for (let r = init.entryRow + step; r !== tgt.row + step; r += step) {
        nodes.push({ col: MESH_COLS - 1, row: r });
      }
    }
    return nodes;
  }

  function recordLatency(latCycles: number): void {
    const clamped = Math.max(10, Math.min(93, latCycles));
    const bin = Math.min(HIST_BINS - 1, Math.max(0, Math.floor((clamped - 10) / 7)));
    histCounts[bin] += 1;
    // Gentle aging so histogram responds promptly when user toggles DCVS or load!
    let total = 0;
    for (let i = 0; i < HIST_BINS; i++) total += histCounts[i];
    if (total > 110) {
      for (let i = 0; i < HIST_BINS; i++) {
        histCounts[i] *= 0.88;
      }
    }

    recentLatencies.push(clamped);
    if (recentLatencies.length > 48) recentLatencies.shift();

    let sum = 0;
    let pass = 0;
    for (const v of recentLatencies) {
      sum += v;
      if (v <= KPI_LATENCY) pass++;
    }
    avgLatency = sum / recentLatencies.length;
    const sorted = [...recentLatencies].sort((a, b) => a - b);
    p95Latency = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    kpiPassPct = Math.round((pass / recentLatencies.length) * 100);
  }

  function computeVotesAndClock(): void {
    const loadScale = loadPct / 50; // 0.4 .. 2.0
    let sumVote = 0;
    for (const init of initiators) {
      const base =
        init.mode === 'IDLE'
          ? 0
          : init.mode === 'STREAM'
            ? init.id === 'NPU' || init.id === 'GPU'
              ? 6.5
              : 4.5
            : init.id === 'NPU' || init.id === 'GPU'
              ? 16.0
              : 11.5;
      init.bwVote = base * loadScale;
      sumVote += init.bwVote;
    }
    totalVoteBw = sumVote;

    if (!dcvsEnabled) {
      activeClockIdx = 1; // Locked at L1 when DCVS is OFF
    } else {
      if (totalVoteBw < 10) activeClockIdx = 0;
      else if (totalVoteBw < 24) activeClockIdx = 1;
      else if (totalVoteBw < 42) activeClockIdx = 2;
      else activeClockIdx = 3;
    }
  }

  function spawnTransaction(initIdx: number): void {
    const init = initiators[initIdx];
    if (init.mode === 'IDLE') return;

    // Pick target biased toward preferred target
    let targetIdx = targets.findIndex((t) => t.id === init.preferredTarget);
    if (rng() < 0.35) {
      targetIdx = Math.floor(rng() * targets.length);
    }
    const isWrite = rng() < (init.id === 'CAM' ? 0.65 : init.id === 'NPU' ? 0.42 : 0.38);
    const channel: ChannelType = isWrite ? 'AW' : 'AR';
    const path = buildForwardPath(initIdx, targetIdx);

    packets.push({
      id: nextPktId++,
      channel,
      initIdx,
      targetIdx,
      path,
      segIdx: 0,
      segT: 0,
      startCycles: simCycles,
      routerCol: 0,
      routerRow: init.entryRow,
      isResponse: false,
    });
    init.flash = 1;
  }

  function stepSim(dt: number): void {
    simTime += dt;
    computeVotesAndClock();

    const clk = CLOCK_LEVELS[activeClockIdx];
    // Effective NoC capacity in GB/s at current clock level
    const nocCapacity = [12, 24, 44, 72][activeClockIdx];
    const pressure = totalVoteBw / Math.max(1, nocCapacity);
    const congested = Math.max(0, pressure - 0.85);

    // Advance virtual simulation cycles
    simCycles += dt * 42 * clk.speedMult;

    // Update per-initiator smoothed effective bandwidth bars
    for (const init of initiators) {
      const throttle = pressure > 1.05 ? 1 / Math.pow(pressure, 0.45) : 1;
      const targetBw = init.bwVote * throttle;
      init.measuredBw += (targetBw - init.measuredBw) * Math.min(1, dt * 5);
      init.flash = Math.max(0, init.flash - dt * 4);
    }

    // Spawn packets proportional to initiator votes
    const spawnRate = Math.max(0.5, totalVoteBw * 0.34);
    spawnAccum += dt * spawnRate;
    while (spawnAccum >= 1) {
      spawnAccum -= 1;
      if (packets.length < 44 && totalVoteBw > 0.1) {
        let r = rng() * totalVoteBw;
        let chosen = 0;
        for (let i = 0; i < initiators.length; i++) {
          r -= initiators[i].bwVote;
          if (r <= 0) {
            chosen = i;
            break;
          }
        }
        spawnTransaction(chosen);
      }
    }

    // Advance packets & track router congestion queues
    const rCounts = new Array<number>(MESH_COLS * MESH_ROWS).fill(0);
    // Speed scales visibly with DCVS clock level, slowed down by queueing congestion!
    const pxPerSec = (68 * clk.speedMult) / (1 + congested * 2.15);

    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      const a = p.path[p.segIdx];
      const b = p.path[p.segIdx + 1];
      const segLen = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      p.segT += (pxPerSec * dt) / segLen;

      // Approximate nearest router for queue visualization
      const curX = a.x + (b.x - a.x) * Math.min(1, p.segT);
      const curY = a.y + (b.y - a.y) * Math.min(1, p.segT);
      if (curX >= 74 && curX <= 216) {
        let bestC = 0;
        let bestR = 0;
        let bestD = 1e9;
        for (let c = 0; c < MESH_COLS; c++) {
          for (let r = 0; r < MESH_ROWS; r++) {
            const d = Math.abs(curX - MESH_XS[c]) + Math.abs(curY - MESH_YS[r]);
            if (d < bestD) {
              bestD = d;
              bestC = c;
              bestR = r;
            }
          }
        }
        p.routerCol = bestC;
        p.routerRow = bestR;
        rCounts[bestR * MESH_COLS + bestC]++;
      }

      if (p.segT >= 1) {
        p.segIdx++;
        p.segT = 0;
        if (p.segIdx >= p.path.length - 1) {
          if (!p.isResponse) {
            // Request reached Target -> emit response channel (AR -> R, AW -> B)
            const respChannel: ChannelType = p.channel === 'AR' ? 'R' : 'B';
            const revPath = [...p.path].reverse();
            packets.push({
              id: nextPktId++,
              channel: respChannel,
              initIdx: p.initIdx,
              targetIdx: p.targetIdx,
              path: revPath,
              segIdx: 0,
              segT: 0,
              startCycles: p.startCycles,
              routerCol: MESH_COLS - 1,
              routerRow: targets[p.targetIdx].row,
              isResponse: true,
            });
          } else {
            // Response returned to Initiator -> record realistic end-to-end transaction latency!
            const init = initiators[p.initIdx];
            const tgt = targets[p.targetIdx];
            const hops = MESH_COLS + Math.abs(init.entryRow - tgt.row);
            const structLat = hops * clk.cycPerHop + tgt.baseCycles;
            const queuePenalty = congested > 0 ? congested * congested * 42 + congested * 26 : pressure * 4;
            const jitter = (rng() - 0.5) * 4;
            recordLatency(structLat + queuePenalty + jitter);
          }
          packets.splice(i, 1);
        }
      }
    }

    for (let i = 0; i < routerQueue.length; i++) {
      const targetQ = Math.min(4, rCounts[i] + congested * 2.4);
      routerQueue[i] += (targetQ - routerQueue[i]) * Math.min(1, dt * 5);
    }

    // Excel -> TLM vignette micro-animation
    xlsTimer += dt * (1.2 + loadPct / 80);
    if (xlsTimer >= 0.7) {
      xlsTimer = 0;
      xlsRowIdx = (xlsRowIdx + 1) % 3;
      const rowColors = [P.blue, P.orange, P.blue];
      xlsPulses.push({ t: 0, color: rowColors[xlsRowIdx], row: xlsRowIdx });
    }
    for (let i = xlsPulses.length - 1; i >= 0; i--) {
      xlsPulses[i].t += dt * 2.2;
      if (xlsPulses[i].t >= 1) {
        tlmFlash = 1;
        xlsPulses.splice(i, 1);
      }
    }
    tlmFlash = Math.max(0, tlmFlash - dt * 3.5);
  }

  function resetSim(): void {
    simTime = 0;
    simCycles = 0;
    rng = makeRng(0x9a44c01);
    initiators = createInitialInitiators();
    packets = [];
    routerQueue.fill(0);
    histCounts.fill(0);
    recentLatencies = [];
    xlsPulses = [];
    xlsRowIdx = 0;
    xlsTimer = 0;
    spawnAccum = 0;

    // Pre-warm simulation so initial paused/reducedMotion frame has live packets & histogram
    for (let i = 0; i < 36; i++) {
      stepSim(0.06);
    }
  }

  function drawTopBar(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    rect(px, 0, 0, LOW_W, 16, P.navy);
    line(px, 0, 16, LOW_W - 1, 16, P.dgray);
    label(hi, 'QNS4 SOC NOC', 6, 4, 4.5, P.yellow, 'PS2P', 'left');

    // Compact AXI / QNS4 channel legend
    const legend: Array<{ ch: string; col: string; x: number }> = [
      { ch: 'AR', col: P.blue, x: 184 },
      { ch: 'R', col: P.lime, x: 217 },
      { ch: 'AW/W', col: P.orange, x: 245 },
      { ch: 'B', col: P.yellow, x: 294 },
    ];
    for (const item of legend) {
      rect(px, item.x, 6, 4, 4, item.col);
      label(hi, item.ch, item.x + 6, 3, 5.5, item.col, 'VT323', 'left');
    }
  }

  function drawTopology(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // Determine highlighted structural edges/nodes when hovering a target
    const hlNodes = new Set<string>();
    const hlEdges = new Set<string>();
    let bestHops = 99;
    let bestInitName = 'NPU';

    if (hoveredTarget !== null) {
      const tgt = targets[hoveredTarget];
      const activeIdxs: number[] = [];
      for (let i = 0; i < initiators.length; i++) {
        if (initiators[i].mode !== 'IDLE') activeIdxs.push(i);
      }
      const idxs = activeIdxs.length > 0 ? activeIdxs : [2]; // fallback to NPU if all idle
      for (const idx of idxs) {
        const nodes = buildShortestStructuralNodes(idx, hoveredTarget);
        const hops = nodes.length; // routers traversed
        if (hops < bestHops) {
          bestHops = hops;
          bestInitName = initiators[idx].id;
        }
        for (let k = 0; k < nodes.length; k++) {
          hlNodes.add(`${nodes[k].col},${nodes[k].row}`);
          if (k > 0) {
            const a = nodes[k - 1];
            const b = nodes[k];
            const key =
              a.col < b.col || (a.col === b.col && a.row < b.row)
                ? `${a.col},${a.row}-${b.col},${b.row}`
                : `${b.col},${b.row}-${a.col},${a.row}`;
            hlEdges.add(key);
          }
        }
      }
      // Also highlight target entry wire
      hlNodes.add(`TGT:${tgt.id}`);
    }

    // Draw Initiator -> Mesh wires
    for (let i = 0; i < initiators.length; i++) {
      const init = initiators[i];
      const startY = init.box.y + Math.floor(init.box.h / 2);
      const endY = MESH_YS[init.entryRow];
      const isHl = hoveredTarget !== null && init.mode !== 'IDLE';
      const col = isHl ? P.yellow : init.mode === 'IDLE' ? P.dgray : P.lavender;
      line(px, init.box.x + init.box.w, startY, 72, startY, col);
      line(px, 72, startY, 72, endY, col);
      line(px, 72, endY, MESH_XS[0] - 7, endY, col);
    }

    // Draw Mesh -> Target wires
    for (let t = 0; t < targets.length; t++) {
      const tgt = targets[t];
      const y = MESH_YS[tgt.row];
      const isHl = hoveredTarget === t;
      line(px, MESH_XS[MESH_COLS - 1] + 7, y - 1, tgt.box.x, y - 1, isHl ? P.white : P.lavender);
      line(px, MESH_XS[MESH_COLS - 1] + 7, y + 1, tgt.box.x, y + 1, isHl ? P.yellow : P.dgray);
    }

    // Draw horizontal mesh bus links
    for (let r = 0; r < MESH_ROWS; r++) {
      for (let c = 0; c < MESH_COLS - 1; c++) {
        const key = `${c},${r}-${c + 1},${r}`;
        const isHl = hlEdges.has(key);
        const x0 = MESH_XS[c] + 7;
        const x1 = MESH_XS[c + 1] - 7;
        const y = MESH_YS[r];
        line(px, x0, y - 2, x1, y - 2, isHl ? P.white : P.dgray);
        line(px, x0, y + 2, x1, y + 2, isHl ? P.yellow : P.dgray);
        if (isHl) {
          // Animated marching pixel along highlighted shortest structural path
          const offset = Math.floor(simTime * 28) % Math.max(1, x1 - x0);
          rect(px, x0 + offset, y - 1, 3, 3, P.yellow);
        }
      }
    }

    // Draw vertical mesh bus links
    for (let r = 0; r < MESH_ROWS - 1; r++) {
      for (let c = 0; c < MESH_COLS; c++) {
        const key = `${c},${r}-${c},${r + 1}`;
        const isHl = hlEdges.has(key);
        const x = MESH_XS[c];
        const y0 = MESH_YS[r] + 7;
        const y1 = MESH_YS[r + 1] - 7;
        line(px, x - 2, y0, x - 2, y1, isHl ? P.white : P.dgray);
        line(px, x + 2, y0, x + 2, y1, isHl ? P.yellow : P.dgray);
        if (isHl) {
          const offset = Math.floor(simTime * 28) % Math.max(1, y1 - y0);
          rect(px, x - 1, y0 + offset, 3, 3, P.yellow);
        }
      }
    }

    // Draw 4x3 Router Nodes
    for (let r = 0; r < MESH_ROWS; r++) {
      for (let c = 0; c < MESH_COLS; c++) {
        const cx = MESH_XS[c];
        const cy = MESH_YS[r];
        const q = routerQueue[r * MESH_COLS + c];
        const isHl = hlNodes.has(`${c},${r}`);
        const border = isHl ? P.white : q > 2.6 ? P.red : q > 1.5 ? P.orange : P.lavender;

        rect(px, cx - 7, cy - 7, 14, 14, isHl ? P.navy : P.black);
        outlineRect(px, cx - 7, cy - 7, 14, 14, border);

        // Crossbar motif
        drawPx(px, cx - 3, cy - 3, P.dgray);
        drawPx(px, cx + 3, cy - 3, P.dgray);
        drawPx(px, cx - 3, cy + 3, P.dgray);
        drawPx(px, cx + 3, cy + 3, P.dgray);
        rect(px, cx - 1, cy - 1, 3, 3, isHl ? P.yellow : q > 2.5 ? P.red : P.blue);

        // Router queue dots along bottom interior edge
        const qDots = Math.min(4, Math.round(q));
        for (let k = 0; k < qDots; k++) {
          rect(px, cx - 5 + k * 3, cy + 4, 2, 2, k >= 3 ? P.red : k >= 2 ? P.orange : P.lime);
        }
      }
    }

    // Draw animated QNS4 / AXI packets
    for (const p of packets) {
      const a = p.path[p.segIdx];
      const b = p.path[p.segIdx + 1];
      const px0 = a.x + (b.x - a.x) * p.segT;
      const py0 = a.y + (b.y - a.y) * p.segT;
      // Offset response flits slightly so bidirectional traffic never visually hides each other
      const off = p.isResponse ? 2 : -2;
      const horiz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
      const fx = Math.round(px0 + (horiz ? 0 : off));
      const fy = Math.round(py0 + (horiz ? off : 0));
      rect(px, fx - 1, fy - 1, 3, 3, CHANNEL_COLOR[p.channel]);
      drawPx(px, fx, fy, P.white);
    }

    // Draw Left Column: 5 Clickable Initiators
    for (let i = 0; i < initiators.length; i++) {
      const init = initiators[i];
      const b = init.box;
      const hov = hoveredInit === i;
      const borderCol = hov
        ? P.white
        : init.mode === 'BURST'
          ? P.orange
          : init.mode === 'STREAM'
            ? P.blue
            : P.dgray;

      rect(px, b.x, b.y, b.w, b.h, P.navy);
      outlineRect(px, b.x, b.y, b.w, b.h, borderCol);

      // Tiny TX activity LED
      rect(
        px,
        b.x + 2,
        b.y + 2,
        2,
        2,
        init.mode === 'IDLE' ? P.dgray : init.flash > 0.35 ? P.yellow : P.green
      );

      // Name
      label(
        hi,
        init.id,
        b.x + 6,
        b.y + 5,
        6,
        init.mode === 'IDLE' ? P.lgray : P.white,
        'VT323',
        'left'
      );

      // State pill tag inside box
      const pillX = b.x + 33;
      const pillY = b.y + 4;
      const pillBg = init.mode === 'BURST' ? P.red : init.mode === 'STREAM' ? P.blue : P.dgray;
      const pillFg = init.mode === 'BURST' ? P.yellow : init.mode === 'STREAM' ? P.black : P.lgray;
      const tag = init.mode === 'BURST' ? 'BST' : init.mode === 'STREAM' ? 'STR' : 'IDL';
      rect(px, pillX, pillY, 22, 11, pillBg);
      label(hi, tag, pillX + 11, pillY + 1, 5.5, pillFg, 'VT323', 'center');
    }

    // Draw Right Column: 3 Hoverable Targets (DDR, LLC, SRAM)
    for (let t = 0; t < targets.length; t++) {
      const tgt = targets[t];
      const b = tgt.box;
      const hov = hoveredTarget === t;
      rect(px, b.x, b.y, b.w, b.h, P.navy);
      outlineRect(px, b.x, b.y, b.w, b.h, hov ? P.white : tgt.accent);
      if (hov) {
        outlineRect(px, b.x + 1, b.y + 1, b.w - 2, b.h - 2, P.yellow);
      }

      // Header stripe + memory bank motif
      rect(px, b.x + 2, b.y + 2, b.w - 4, 11, hov ? P.yellow : tgt.accent);
      label(hi, tgt.id, b.x + b.w / 2, b.y + 3, 5.5, P.black, 'VT323', 'center');

      // Decorative bank bars
      for (let k = 0; k < 4; k++) {
        rect(px, b.x + 6 + k * 10, b.y + 16, 7, 8, P.black);
        outlineRect(px, b.x + 6 + k * 10, b.y + 16, 7, 8, tgt.accent);
      }
    }

    // Draw Far-Right DCVS Bandwidth Vote Gauge
    const gx = 280;
    const gy = 20;
    const gw = 55;
    const gh = 112;
    rect(px, gx, gy, gw, gh, P.navy);
    outlineRect(px, gx, gy, gw, gh, dcvsEnabled ? CLOCK_LEVELS[activeClockIdx].color : P.red);

    label(hi, 'DCVS', gx + gw / 2, gy + 2, 5.5, P.yellow, 'VT323', 'center');

    // Vertical gauge well
    const barX = gx + 6;
    const barY = gy + 15;
    const barW = 14;
    const barH = 62;
    rect(px, barX, barY, barW, barH, P.black);
    outlineRect(px, barX, barY, barW, barH, P.dgray);

    // Fill gauge proportionally to totalVoteBw (0..64 GB/s)
    const maxVote = 64;
    const fillRatio = Math.min(1, totalVoteBw / maxVote);
    const fillH = Math.round((barH - 2) * fillRatio);
    const clk = CLOCK_LEVELS[activeClockIdx];
    if (fillH > 0) {
      // Color gradient bands inside vote bar
      for (let dy = 0; dy < fillH; dy++) {
        const frac = dy / (barH - 2);
        const segCol = frac < 0.22 ? P.green : frac < 0.48 ? P.blue : frac < 0.74 ? P.yellow : P.red;
        line(px, barX + 1, barY + barH - 2 - dy, barX + barW - 2, barY + barH - 2 - dy, segCol);
      }
    }

    // Level threshold markers L0..L3
    const levelYs = [barY + barH - 8, barY + barH - 24, barY + barH - 40, barY + 6];
    for (let lv = 0; lv < 4; lv++) {
      const ly = levelYs[lv];
      const isAct = lv === activeClockIdx;
      line(px, barX + barW, ly, barX + barW + 3, ly, isAct ? P.white : P.dgray);
      if (isAct) {
        rect(px, barX + barW + 4, ly - 4, 24, 9, CLOCK_LEVELS[lv].color);
      }
      label(
        hi,
        CLOCK_LEVELS[lv].level,
        barX + barW + 16,
        ly - 4,
        5,
        isAct ? P.black : P.lgray,
        'VT323',
        'center'
      );
    }

    // Active clock status + vote total
    const clkBadgeText = dcvsEnabled ? `CLK:${clk.level}` : `LOCK:L1`;
    label(hi, clkBadgeText, gx + gw / 2, gy + 83, 5.5, dcvsEnabled ? clk.color : P.red, 'VT323', 'center');
    label(hi, `${Math.round(totalVoteBw)}GB/s`, gx + gw / 2, gy + 95, 5.5, P.white, 'VT323', 'center');

    // Dedicated Status / Minimum Structural Latency Banner (y = 135..148)
    rect(px, 5, 135, 330, 13, P.navy);
    outlineRect(px, 5, 135, 330, 13, hoveredTarget !== null ? P.yellow : P.dgray);

    if (hoveredTarget !== null) {
      const tgt = targets[hoveredTarget];
      const cycPerHop = clk.cycPerHop;
      const structTotal = bestHops * cycPerHop + tgt.baseCycles;
      const risk = structTotal > KPI_LATENCY || (!dcvsEnabled && p95Latency > KPI_LATENCY);
      const statusTxt = risk ? 'KPI RISK' : 'KPI OK';
      const banner = `MIN STRUCT ${bestInitName}->${tgt.id}: ${bestHops} hops x ${cycPerHop}c + ${tgt.baseCycles}c = ${structTotal} cyc (${statusTxt})`;
      label(hi, banner, LOW_W / 2, 137, 5.5, risk ? P.orange : P.yellow, 'VT323', 'center');
    } else {
      label(
        hi,
        'CLICK CPU/GPU/NPU/DSP/CAM TO CYCLE · HOVER DDR/LLC/SRAM FOR MIN PATH',
        LOW_W / 2,
        137,
        5.5,
        P.peach,
        'VT323',
        'center'
      );
    }
  }

  function drawBottomTelemetry(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // 1) Left Panel: Live Latency Histogram (x: 5..127, y: 151..211)
    rect(px, 5, 151, 122, 60, P.navy);
    outlineRect(px, 5, 151, 122, 60, P.dgray);

    const p95Col = p95Latency > KPI_LATENCY ? P.red : p95Latency > KPI_LATENCY * 0.8 ? P.yellow : P.lime;
    label(hi, 'LAT HIST', 9, 153, 5.5, P.lgray, 'VT323', 'left');
    label(hi, `P95:${Math.round(p95Latency)}c`, 123, 153, 5.5, p95Col, 'VT323', 'right');

    // Histogram plot area
    const hx = 10;
    const hy = 165;
    const hw = 112;
    const hh = 34;
    rect(px, hx, hy, hw, hh, P.black);
    outlineRect(px, hx, hy, hw, hh, P.dgray);

    let maxBin = 4;
    for (const c of histCounts) {
      if (c > maxBin) maxBin = c;
    }

    const binW = 7;
    const binGap = 2;
    for (let i = 0; i < HIST_BINS; i++) {
      const bx = hx + 2 + i * (binW + binGap);
      const bh = Math.round((histCounts[i] / maxBin) * (hh - 4));
      const binMidLat = 10 + (i + 0.5) * 7;
      const barCol = binMidLat > KPI_LATENCY ? P.red : binMidLat > KPI_LATENCY - 10 ? P.orange : P.blue;
      if (bh > 0) {
        rect(px, bx, hy + hh - 2 - bh, binW, bh, barCol);
      }
    }

    // Red dashed KPI threshold vertical line (at 48 cyc -> ~bin 5.4)
    const kpiX = hx + 2 + Math.round(((KPI_LATENCY - 10) / 7) * (binW + binGap));
    for (let ky = hy + 1; ky < hy + hh - 1; ky += 3) {
      rect(px, kpiX, ky, 1, 2, P.red);
    }
    label(hi, 'KPI', kpiX + 2, hy + 1, 5, P.red, 'VT323', 'left');
    label(hi, '12c', hx, hy + hh + 2, 5, P.lgray, 'VT323', 'left');
    label(hi, '48c', kpiX, hy + hh + 2, 5, P.red, 'VT323', 'center');
    label(hi, '90c', hx + hw, hy + hh + 2, 5, P.lgray, 'VT323', 'right');

    // 2) Middle Panel: Per-Initiator Bandwidth Bars (x: 131..225, y: 151..211)
    rect(px, 131, 151, 94, 60, P.navy);
    outlineRect(px, 131, 151, 94, 60, P.dgray);
    label(hi, 'INITIATOR BW', 178, 153, 5.5, P.lgray, 'VT323', 'center');

    const maxInitBw = 26;
    for (let i = 0; i < initiators.length; i++) {
      const init = initiators[i];
      const ry = 164 + i * 9;
      label(hi, init.id, 135, ry - 1, 5, init.mode === 'IDLE' ? P.dgray : P.white, 'VT323', 'left');
      rect(px, 155, ry + 1, 46, 5, P.black);
      outlineRect(px, 155, ry + 1, 46, 5, P.dgray);
      const bwW = Math.min(44, Math.round((init.measuredBw / maxInitBw) * 44));
      const bwCol = init.mode === 'BURST' ? P.orange : init.mode === 'STREAM' ? P.blue : P.dgray;
      if (bwW > 0) {
        rect(px, 156, ry + 2, bwW, 3, bwCol);
      }
      label(hi, `${Math.round(init.measuredBw)}G`, 222, ry - 1, 5, P.lgray, 'VT323', 'right');
    }

    // 3) Right Panel: Excel -> TLM Stream Vignette OR KPI Summary (x: 229..335, y: 151..211)
    rect(px, 229, 151, 106, 60, P.navy);
    outlineRect(px, 229, 151, 106, 60, P.dgray);

    if (showXlsVignette) {
      label(hi, 'XLS -> TLM GEN', 282, 153, 5.5, P.yellow, 'VT323', 'center');

      // Mini Excel spreadsheet box
      const sx = 233;
      const sy = 165;
      const sw = 52;
      const sh = 41;
      rect(px, sx, sy, sw, sh, P.black);
      outlineRect(px, sx, sy, sw, sh, P.green);
      rect(px, sx + 1, sy + 1, sw - 2, 8, P.green);
      label(hi, 'USECASE.XLS', sx + sw / 2, sy + 1, 4.5, P.white, 'VT323', 'center');

      const rows = ['NPU RD 64B', 'GPU WR 128', 'CPU RD 64B'];
      for (let r = 0; r < 3; r++) {
        const ry = sy + 11 + r * 9;
        const active = r === xlsRowIdx;
        if (active) {
          rect(px, sx + 2, ry, sw - 4, 8, P.navy);
          outlineRect(px, sx + 2, ry, sw - 4, 8, P.yellow);
        }
        label(hi, rows[r], sx + 4, ry, 4.5, active ? P.yellow : P.lgray, 'VT323', 'left');
      }

      // Stream arrow track from XLS -> TLM
      const trackY = 185;
      line(px, 286, trackY, 304, trackY, P.lavender);
      drawPx(px, 302, trackY - 1, P.lavender);
      drawPx(px, 302, trackY + 1, P.lavender);

      for (const pulse of xlsPulses) {
        const pxX = Math.round(286 + pulse.t * 17);
        rect(px, pxX - 1, trackY - 2, 3, 4, pulse.color);
        drawPx(px, pxX, trackY, P.white);
      }

      // TLM Generator block on right
      const tx = 305;
      const ty = 168;
      const tw = 26;
      const th = 35;
      rect(px, tx, ty, tw, th, tlmFlash > 0.35 ? P.blue : P.black);
      outlineRect(px, tx, ty, tw, th, tlmFlash > 0.35 ? P.white : P.blue);
      label(hi, 'TLM', tx + tw / 2, ty + 4, 5.5, tlmFlash > 0.35 ? P.black : P.blue, 'VT323', 'center');
      label(hi, 'GEN', tx + tw / 2, ty + 14, 5, tlmFlash > 0.35 ? P.black : P.lgray, 'VT323', 'center');
      // Activity pulse bar inside TLM box
      rect(px, tx + 4, ty + 26, tw - 8, 4, P.navy);
      rect(px, tx + 4, ty + 26, Math.round((tw - 8) * Math.min(1, totalVoteBw / 55)), 4, P.lime);
    } else {
      const clk = CLOCK_LEVELS[activeClockIdx];
      label(hi, 'KPI SUMMARY', 282, 153, 5.5, P.yellow, 'VT323', 'center');
      label(hi, 'AVG LAT', 235, 166, 5, P.lgray, 'VT323', 'left');
      label(hi, `${avgLatency.toFixed(1)}c`, 330, 166, 5, avgLatency > KPI_LATENCY ? P.red : P.lime, 'VT323', 'right');
      label(hi, 'KPI PASS', 235, 177, 5, P.lgray, 'VT323', 'left');
      label(hi, `${kpiPassPct}%`, 330, 177, 5, kpiPassPct < 85 ? P.red : P.lime, 'VT323', 'right');
      label(hi, 'NOC CLK', 235, 188, 5, P.lgray, 'VT323', 'left');
      label(hi, `${clk.mhz}MHz`, 330, 188, 5, clk.color, 'VT323', 'right');
      label(hi, 'EST PWR', 235, 199, 5, P.lgray, 'VT323', 'left');
      label(hi, `${clk.pwrMw}mW`, 330, 199, 5, P.peach, 'VT323', 'right');
    }
  }

  function onPointer(evt: StagePointerEvent, lx: number, ly: number): void {
    if (evt.type === 'leave') {
      hoveredInit = null;
      hoveredTarget = null;
      stage.canvas.style.cursor = 'default';
      if (!playing) stage.renderNow();
      return;
    }

    if (evt.type === 'move') {
      const prevInit = hoveredInit;
      const prevTarget = hoveredTarget;
      hoveredInit = null;
      hoveredTarget = null;

      for (let i = 0; i < initiators.length; i++) {
        if (hitBox(initiators[i].box, lx, ly)) {
          hoveredInit = i;
          break;
        }
      }
      if (hoveredInit === null) {
        for (let t = 0; t < targets.length; t++) {
          if (hitBox(targets[t].box, lx, ly)) {
            hoveredTarget = t;
            break;
          }
        }
      }

      stage.canvas.style.cursor = hoveredInit !== null ? 'pointer' : hoveredTarget !== null ? 'crosshair' : 'default';
      if ((prevInit !== hoveredInit || prevTarget !== hoveredTarget) && !playing) {
        stage.renderNow();
      }
      return;
    }

    if (evt.type === 'click') {
      for (let i = 0; i < initiators.length; i++) {
        if (hitBox(initiators[i].box, lx, ly)) {
          initiators[i].mode = nextMode(initiators[i].mode);
          computeVotesAndClock();
          if (initiators[i].mode !== 'IDLE') {
            spawnTransaction(i);
          }
          stage.renderNow();
          return;
        }
      }
    }
  }

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote: 'QNS4 / TLM-2.0 illustrative model',
    onPointer,
    update(dt) {
      if (!playing) return;
      stepSim(dt * speed);
    },
    draw(px, hi) {
      rect(px, 0, 0, LOW_W, LOW_H, P.black);
      drawTopBar(px, hi);
      drawTopology(px, hi);
      drawBottomTelemetry(px, hi);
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
      loadPct = 50;
      dcvsEnabled = true;
      showXlsVignette = true;
      controls.setValue('load', loadPct);
      controls.setValue('dcvs', dcvsEnabled);
      controls.setValue('xlsTlm', showXlsVignette);
      resetSim();
      stage.renderNow();
    },
    onSpeedChange(sp) {
      speed = sp;
    },
    extra: [
      {
        type: 'slider',
        id: 'load',
        label: 'LOAD',
        min: 20,
        max: 100,
        step: 10,
        value: loadPct,
        format: (v) => `${v}%`,
        onChange(v) {
          loadPct = v;
          computeVotesAndClock();
          if (!playing) {
            for (let i = 0; i < 4; i++) stepSim(0.05);
          }
          stage.renderNow();
        },
      },
      {
        type: 'toggle',
        id: 'dcvs',
        label: 'DCVS',
        value: dcvsEnabled,
        onChange(v) {
          dcvsEnabled = v;
          computeVotesAndClock();
          if (!playing) {
            for (let i = 0; i < 4; i++) stepSim(0.05);
          }
          stage.renderNow();
        },
      },
      {
        type: 'toggle',
        id: 'xlsTlm',
        label: 'XLS->TLM',
        value: showXlsVignette,
        onChange(v) {
          showXlsVignette = v;
          stage.renderNow();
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
