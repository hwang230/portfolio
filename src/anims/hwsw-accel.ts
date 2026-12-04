import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { line, outlineRect, pixelCircle, px, rect } from '../engine/pixel';

type RunMode = 'accel' | 'sw';
type BusGrant = 'NONE' | 'CPU' | 'ACC';
type BusRoute = 'NONE' | 'CPU_TO_ACC' | 'ACC_TO_CPU' | 'RAM_TO_ACC' | 'ACC_TO_RAM' | 'RAM_TO_CPU' | 'CPU_TO_RAM';
type RegKey = 'CTRL' | 'STAT' | 'SRC_A' | 'SRC_B' | 'DST_C';

interface SimEvent {
  startCycle: number;
  duration: number;
  kind:
    | 'MMIO_WR'
    | 'MMIO_POLL'
    | 'BURST_RD_A'
    | 'BURST_RD_B'
    | 'ACC_MAC'
    | 'BURST_WR_C'
    | 'ACC_DONE'
    | 'SW_RD_A'
    | 'SW_RD_B'
    | 'SW_MAC'
    | 'SW_WR_C'
    | 'COMPLETE';
  label: string;
  grant: BusGrant;
  route: BusRoute;
  cpuLine: number;
  beats: number;
  reg?: RegKey;
  regVal?: string;
  indices?: number[]; // matrix cell indices affected
}

interface Schedule {
  events: SimEvent[];
  totalCycles: number;
}

function buildAccelSchedule(matN: number, burstLen: number): Schedule {
  const elems = matN * matN;
  const macs = matN * matN * matN;
  const events: SimEvent[] = [];
  let c = 0;

  const push = (ev: Omit<SimEvent, 'startCycle'>) => {
    events.push({ ...ev, startCycle: c });
    c += ev.duration;
  };

  // 1. CPU writes MMIO configuration registers
  push({
    duration: 3,
    kind: 'MMIO_WR',
    label: 'MMIO SRC_A',
    grant: 'CPU',
    route: 'CPU_TO_ACC',
    cpuLine: 0,
    beats: 1,
    reg: 'SRC_A',
    regVal: '0x100',
  });
  push({
    duration: 3,
    kind: 'MMIO_WR',
    label: 'MMIO SRC_B',
    grant: 'CPU',
    route: 'CPU_TO_ACC',
    cpuLine: 1,
    beats: 1,
    reg: 'SRC_B',
    regVal: '0x200',
  });
  push({
    duration: 3,
    kind: 'MMIO_WR',
    label: 'MMIO DST_C',
    grant: 'CPU',
    route: 'CPU_TO_ACC',
    cpuLine: 2,
    beats: 1,
    reg: 'DST_C',
    regVal: '0x300',
  });
  push({
    duration: 3,
    kind: 'MMIO_WR',
    label: 'MMIO CTRL=1',
    grant: 'CPU',
    route: 'CPU_TO_ACC',
    cpuLine: 3,
    beats: 1,
    reg: 'CTRL',
    regVal: 'START',
  });

  // 2. Accelerator Burst Read A
  const busOverhead = 3; // TLM arb + addr + turnaround
  for (let off = 0; off < elems; off += burstLen) {
    const count = Math.min(burstLen, elems - off);
    const idxs: number[] = [];
    for (let k = 0; k < count; k++) idxs.push(off + k);
    push({
      duration: busOverhead + count,
      kind: 'BURST_RD_A',
      label: `BURST RD x${count}`,
      grant: 'ACC',
      route: 'RAM_TO_ACC',
      cpuLine: 4,
      beats: count,
      indices: idxs,
    });
  }

  // Round-Robin turn: CPU polls STATUS while accel waits 1 turn
  push({
    duration: 2,
    kind: 'MMIO_POLL',
    label: 'POLL STAT',
    grant: 'CPU',
    route: 'ACC_TO_CPU',
    cpuLine: 4,
    beats: 1,
    reg: 'STAT',
    regVal: 'BUSY',
  });

  // 3. Accelerator Burst Read B
  for (let off = 0; off < elems; off += burstLen) {
    const count = Math.min(burstLen, elems - off);
    const idxs: number[] = [];
    for (let k = 0; k < count; k++) idxs.push(off + k);
    push({
      duration: busOverhead + count,
      kind: 'BURST_RD_B',
      label: `BURST RD x${count}`,
      grant: 'ACC',
      route: 'RAM_TO_ACC',
      cpuLine: 4,
      beats: count,
      indices: idxs,
    });
  }

  // 4. Parallel 4x MAC compute inside Accelerator
  const macCycles = Math.ceil(macs / 4) + 2;
  push({
    duration: macCycles,
    kind: 'ACC_MAC',
    label: 'ACCEL MAC',
    grant: 'NONE',
    route: 'NONE',
    cpuLine: 4,
    beats: 0,
  });

  // 5. Accelerator Burst Write C
  for (let off = 0; off < elems; off += burstLen) {
    const count = Math.min(burstLen, elems - off);
    const idxs: number[] = [];
    for (let k = 0; k < count; k++) idxs.push(off + k);
    push({
      duration: busOverhead + count,
      kind: 'BURST_WR_C',
      label: `BURST WR x${count}`,
      grant: 'ACC',
      route: 'ACC_TO_RAM',
      cpuLine: 4,
      beats: count,
      indices: idxs,
    });
  }

  // 6. Accelerator sets STAT=DONE, CPU reads DONE
  push({
    duration: 1,
    kind: 'ACC_DONE',
    label: 'STAT=DONE',
    grant: 'NONE',
    route: 'NONE',
    cpuLine: 4,
    beats: 0,
    reg: 'STAT',
    regVal: 'DONE',
  });
  push({
    duration: 2,
    kind: 'MMIO_POLL',
    label: 'RD STAT=1',
    grant: 'CPU',
    route: 'ACC_TO_CPU',
    cpuLine: 4,
    beats: 1,
    reg: 'STAT',
    regVal: 'DONE',
  });

  return { events, totalCycles: c };
}

function buildSwSchedule(matN: number): Schedule {
  const events: SimEvent[] = [];
  let c = 0;

  const push = (ev: Omit<SimEvent, 'startCycle'>) => {
    events.push({ ...ev, startCycle: c });
    c += ev.duration;
  };

  for (let i = 0; i < matN; i++) {
    for (let j = 0; j < matN; j++) {
      const cIdx = i * matN + j;
      for (let k = 0; k < matN; k++) {
        const aIdx = i * matN + k;
        const bIdx = k * matN + j;
        push({
          duration: 3,
          kind: 'SW_RD_A',
          label: 'SW LD A',
          grant: 'CPU',
          route: 'RAM_TO_CPU',
          cpuLine: 2,
          beats: 1,
          indices: [aIdx],
        });
        push({
          duration: 3,
          kind: 'SW_RD_B',
          label: 'SW LD B',
          grant: 'CPU',
          route: 'RAM_TO_CPU',
          cpuLine: 3,
          beats: 1,
          indices: [bIdx],
        });
        push({
          duration: 2,
          kind: 'SW_MAC',
          label: 'CPU MAC',
          grant: 'NONE',
          route: 'NONE',
          cpuLine: 4,
          beats: 0,
          indices: [cIdx],
        });
      }
      push({
        duration: 3,
        kind: 'SW_WR_C',
        label: 'SW ST C',
        grant: 'CPU',
        route: 'CPU_TO_RAM',
        cpuLine: 4,
        beats: 1,
        indices: [cIdx],
      });
    }
  }

  return { events, totalCycles: c };
}

function samplePolyline(
  pts: ReadonlyArray<[number, number]>,
  t: number
): [number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen <= 0) return pts[0];
  let dist = clamped * totalLen;
  for (let i = 0; i < segLens.length; i++) {
    if (dist <= segLens[i] || i === segLens.length - 1) {
      const u = segLens[i] > 0 ? dist / segLens[i] : 0;
      return [
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u,
      ];
    }
    dist -= segLens[i];
  }
  return pts[pts.length - 1];
}

const factory: AnimFactory = (root, opts) => {
  const lowW = 340;
  const lowH = 215;

  let mode: RunMode = 'accel';
  let burstLen = 4;
  let matN = 3;

  let playing = !opts.reducedMotion;
  let speed = 1;
  let cycle = 0;
  let subCycle = 0;
  let holdTimer = 0;
  let arbAngle = -Math.PI / 2; // points up (CPU) or down (ACC)
  let arbTargetAngle = -Math.PI / 2;

  let accelSched = buildAccelSchedule(matN, burstLen);
  let swSched = buildSwSchedule(matN);

  const HOLD_CYCLES = 10;

  // Derived visual state per cycle
  const regFlash: Record<RegKey, number> = {
    CTRL: 0,
    STAT: 0,
    SRC_A: 0,
    SRC_B: 0,
    DST_C: 0,
  };
  let lastFlashedEventIdx = -1;

  const rebuildSchedules = () => {
    accelSched = buildAccelSchedule(matN, burstLen);
    swSched = buildSwSchedule(matN);
  };

  const resetSim = () => {
    cycle = 0;
    subCycle = 0;
    holdTimer = 0;
    lastFlashedEventIdx = -1;
    regFlash.CTRL = 0;
    regFlash.STAT = 0;
    regFlash.SRC_A = 0;
    regFlash.SRC_B = 0;
    regFlash.DST_C = 0;
    arbAngle = -Math.PI / 2;
    arbTargetAngle = -Math.PI / 2;
  };

  const getActiveSchedule = (): Schedule => (mode === 'accel' ? accelSched : swSched);

  const findEventAt = (sched: Schedule, cyc: number): { ev: SimEvent | null; idx: number } => {
    for (let i = 0; i < sched.events.length; i++) {
      const ev = sched.events[i];
      if (cyc >= ev.startCycle && cyc < ev.startCycle + ev.duration) {
        return { ev, idx: i };
      }
    }
    return { ev: null, idx: -1 };
  };

  const triggerEventSideEffects = (sched: Schedule, cyc: number) => {
    const { ev, idx } = findEventAt(sched, cyc);
    if (ev && idx !== lastFlashedEventIdx) {
      lastFlashedEventIdx = idx;
      if (ev.reg) {
        regFlash[ev.reg] = 1.0;
      }
      if (ev.kind === 'MMIO_WR' && ev.reg === 'CTRL') {
        regFlash.STAT = 0.8;
      }
    }
    if (ev) {
      if (ev.grant === 'CPU') arbTargetAngle = -Math.PI / 2;
      else if (ev.grant === 'ACC') arbTargetAngle = Math.PI / 2;
    }
  };

  const stepOneCycle = () => {
    const sched = getActiveSchedule();
    if (cycle < sched.totalCycles) {
      cycle += 1;
      triggerEventSideEffects(sched, Math.min(cycle, sched.totalCycles - 1));
    } else {
      holdTimer += 1;
      if (holdTimer >= HOLD_CYCLES) {
        resetSim();
      }
    }
    // Decay flashes slightly on discrete step
    (Object.keys(regFlash) as RegKey[]).forEach((k) => {
      regFlash[k] = Math.max(0, regFlash[k] - 0.18);
    });
  };

  resetSim();
  if (opts.reducedMotion) {
    // Seed mid-burst frame for informative initial static view
    const seedTarget = Math.min(accelSched.totalCycles - 1, 15);
    for (let i = 0; i < seedTarget; i++) {
      stepOneCycle();
    }
    subCycle = 0.45;
    arbAngle = arbTargetAngle;
  }

  const getRoutePoints = (route: BusRoute): Array<[number, number]> => {
    const cpuTapX = 78;
    const accTapX = 102;
    const ramTapX = 250;
    const topY = 92;
    const busY = 109;
    const botY = 126;

    switch (route) {
      case 'CPU_TO_ACC':
        return [
          [cpuTapX, topY],
          [cpuTapX, busY],
          [accTapX, busY],
          [accTapX, botY],
        ];
      case 'ACC_TO_CPU':
        return [
          [accTapX, botY],
          [accTapX, busY],
          [cpuTapX, busY],
          [cpuTapX, topY],
        ];
      case 'RAM_TO_ACC':
        return [
          [ramTapX, topY],
          [ramTapX, busY],
          [accTapX, busY],
          [accTapX, botY],
        ];
      case 'ACC_TO_RAM':
        return [
          [accTapX, botY],
          [accTapX, busY],
          [ramTapX, busY],
          [ramTapX, topY],
        ];
      case 'RAM_TO_CPU':
        return [
          [ramTapX, topY],
          [ramTapX, busY],
          [cpuTapX, busY],
          [cpuTapX, topY],
        ];
      case 'CPU_TO_RAM':
        return [
          [cpuTapX, topY],
          [cpuTapX, busY],
          [ramTapX, busY],
          [ramTapX, topY],
        ];
      default:
        return [];
    }
  };

  const computeSnapshotState = (sched: Schedule, cyc: number) => {
    const elems = matN * matN;
    const aRead = new Set<number>();
    const bRead = new Set<number>();
    const cComputing = new Set<number>();
    const cWritten = new Set<number>();
    const aActive = new Set<number>();
    const bActive = new Set<number>();
    const cActive = new Set<number>();

    const regs: Record<RegKey, string> = {
      CTRL: '0x000',
      STAT: 'IDLE',
      SRC_A: '0x000',
      SRC_B: '0x000',
      DST_C: '0x000',
    };

    let dmaFillA = 0;
    let dmaFillB = 0;
    let outFifoFill = 0;
    let macActive = false;

    for (const ev of sched.events) {
      const done = cyc >= ev.startCycle + ev.duration;
      const active = cyc >= ev.startCycle && cyc < ev.startCycle + ev.duration;
      const evProg = active ? (cyc - ev.startCycle + subCycle) / ev.duration : done ? 1 : 0;

      if (done || active) {
        if (ev.kind === 'MMIO_WR' && ev.reg && ev.regVal) {
          if (done || evProg > 0.5) {
            regs[ev.reg] = ev.regVal;
            if (ev.reg === 'CTRL') regs.STAT = 'BUSY';
          }
        } else if (ev.kind === 'ACC_DONE') {
          regs.STAT = 'DONE';
          regs.CTRL = '0x000';
        } else if (ev.kind === 'BURST_RD_A' && ev.indices) {
          const countNow = done
            ? ev.indices.length
            : Math.min(ev.indices.length, Math.floor(evProg * ev.indices.length) + 1);
          for (let i = 0; i < countNow; i++) aRead.add(ev.indices[i]);
          if (active) {
            for (const idx of ev.indices) aActive.add(idx);
          }
          dmaFillA = Math.min(elems, aRead.size);
        } else if (ev.kind === 'BURST_RD_B' && ev.indices) {
          const countNow = done
            ? ev.indices.length
            : Math.min(ev.indices.length, Math.floor(evProg * ev.indices.length) + 1);
          for (let i = 0; i < countNow; i++) bRead.add(ev.indices[i]);
          if (active) {
            for (const idx of ev.indices) bActive.add(idx);
          }
          dmaFillB = Math.min(elems, bRead.size);
        } else if (ev.kind === 'ACC_MAC') {
          if (active) {
            macActive = true;
            const computed = Math.min(elems, Math.ceil(evProg * elems));
            for (let i = 0; i < computed; i++) cComputing.add(i);
            outFifoFill = computed;
          } else if (done) {
            outFifoFill = elems;
            for (let i = 0; i < elems; i++) cComputing.add(i);
          }
        } else if (ev.kind === 'BURST_WR_C' && ev.indices) {
          const countNow = done
            ? ev.indices.length
            : Math.min(ev.indices.length, Math.floor(evProg * ev.indices.length) + 1);
          for (let i = 0; i < countNow; i++) {
            cWritten.add(ev.indices[i]);
            cComputing.delete(ev.indices[i]);
          }
          if (active) {
            for (const idx of ev.indices) cActive.add(idx);
          }
          outFifoFill = Math.max(0, elems - cWritten.size);
        } else if (ev.kind === 'SW_RD_A' && ev.indices) {
          for (const idx of ev.indices) {
            aRead.add(idx);
            if (active) aActive.add(idx);
          }
        } else if (ev.kind === 'SW_RD_B' && ev.indices) {
          for (const idx of ev.indices) {
            bRead.add(idx);
            if (active) bActive.add(idx);
          }
        } else if (ev.kind === 'SW_MAC' && ev.indices) {
          if (active) {
            for (const idx of ev.indices) cComputing.add(idx);
          }
        } else if (ev.kind === 'SW_WR_C' && ev.indices) {
          if (done || evProg > 0.5) {
            for (const idx of ev.indices) {
              cWritten.add(idx);
              cComputing.delete(idx);
            }
          }
          if (active) {
            for (const idx of ev.indices) cActive.add(idx);
          }
        }
      }
    }

    return {
      aRead,
      bRead,
      aActive,
      bActive,
      cComputing,
      cWritten,
      cActive,
      regs,
      dmaFillA,
      dmaFillB,
      outFifoFill,
      macActive,
    };
  };

  const stage = createPixelStage({
    root,
    lowW,
    lowH,
    illustrativeNote: 'illustrative SystemC/TLM bus model',
    update(dt) {
      // Smoothly decay register flashes and rotate arbiter token even when paused/stepping
      (Object.keys(regFlash) as RegKey[]).forEach((k) => {
        if (regFlash[k] > 0) regFlash[k] = Math.max(0, regFlash[k] - dt * 1.8);
      });

      // Smooth arbiter pointer interpolation
      let diff = arbTargetAngle - arbAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      arbAngle += diff * Math.min(1, dt * 14);

      if (!playing) return;

      const cyclesPerSec = 7.0;
      subCycle += dt * speed * cyclesPerSec;
      while (subCycle >= 1) {
        subCycle -= 1;
        stepOneCycle();
      }
    },
    draw(pxCtx, hiCtx) {
      const sched = getActiveSchedule();
      const clampedCyc = Math.min(cycle, sched.totalCycles);
      const isFinished = cycle >= sched.totalCycles;
      const { ev } = findEventAt(sched, Math.min(cycle, sched.totalCycles - 1));
      const activeEv = isFinished ? null : ev;
      const snap = computeSnapshotState(sched, clampedCyc);
      const elems = matN * matN;

      // Outer background & frame
      rect(pxCtx, 0, 0, lowW, lowH, P.black);
      outlineRect(pxCtx, 1, 1, lowW - 2, lowH - 2, P.navy);

      // --- TOP HEADER BAR ---
      rect(pxCtx, 2, 2, lowW - 4, 15, P.navy);
      label(hiCtx, 'SYSTEMC / TLM ACCEL', 6, 6, 5, P.white, 'PS2P', 'left', 'top');

      rect(pxCtx, 110, 4, 52, 11, mode === 'accel' ? P.green : P.brown);
      label(
        hiCtx,
        mode === 'accel' ? 'ACCEL' : 'SW-ONLY',
        136,
        6,
        5,
        mode === 'accel' ? P.white : P.yellow,
        'PS2P',
        'center',
        'top'
      );

      label(
        hiCtx,
        `${matN}x${matN}  B:${burstLen}  CYC:${String(clampedCyc).padStart(3, '0')}`,
        334,
        4,
        9,
        P.peach,
        'VT323',
        'right',
        'top'
      );

      // --- TOP-LEFT: CPU (SOFTWARE) ---
      const cpuHasBus = activeEv?.grant === 'CPU';
      rect(pxCtx, 6, 20, 152, 72, P.navy);
      outlineRect(pxCtx, 6, 20, 152, 72, cpuHasBus ? P.yellow : P.blue);
      rect(pxCtx, 7, 21, 150, 11, P.black);
      label(hiCtx, 'CPU (SOFTWARE)', 10, 22, 8, P.blue, 'VT323', 'left', 'top');

      const cpuStatus = isFinished
        ? 'DONE'
        : !activeEv
          ? 'IDLE'
          : activeEv.kind === 'MMIO_WR'
            ? 'MMIO WR'
            : activeEv.kind === 'MMIO_POLL'
              ? 'POLL'
              : activeEv.kind === 'SW_RD_A' || activeEv.kind === 'SW_RD_B'
                ? 'LOAD'
                : activeEv.kind === 'SW_MAC'
                  ? 'MAC'
                  : activeEv.kind === 'SW_WR_C'
                    ? 'STORE'
                    : 'WAIT';
      label(
        hiCtx,
        cpuStatus,
        154,
        22,
        8,
        isFinished ? P.lime : cpuHasBus ? P.yellow : P.lgray,
        'VT323',
        'right',
        'top'
      );

      const cpuCodeLines =
        mode === 'accel'
          ? [
              'mmio_wr(SRC_A, 0x100);',
              'mmio_wr(SRC_B, 0x200);',
              'mmio_wr(DST_C, 0x300);',
              'mmio_wr(CTRL,  START);',
              'while(!poll(STATUS));',
            ]
          : [
              `for(i=0; i<${matN}; i++)`,
              ` for(j=0; j<${matN}; j++)`,
              '  a = ld(A[i][k]);',
              '  b = ld(B[k][j]);',
              '  C[i][j] += a * b;',
            ];

      const activeCpuLine = isFinished ? -1 : activeEv ? activeEv.cpuLine : -1;
      for (let i = 0; i < cpuCodeLines.length; i++) {
        const ly = 34 + i * 11;
        const isCur = i === activeCpuLine;
        if (isCur) {
          rect(pxCtx, 9, ly - 1, 146, 10, P.yellow);
        }
        const prefix = isCur ? '>' : ' ';
        label(
          hiCtx,
          prefix + cpuCodeLines[i],
          11,
          ly,
          8,
          isCur ? P.black : isFinished ? P.lime : P.lgray,
          'VT323',
          'left',
          'top'
        );
      }

      // --- TOP-RIGHT: SHARED MEMORY (RAM) ---
      const ramBusyRd =
        activeEv?.route === 'RAM_TO_ACC' || activeEv?.route === 'RAM_TO_CPU';
      const ramBusyWr =
        activeEv?.route === 'ACC_TO_RAM' || activeEv?.route === 'CPU_TO_RAM';
      const ramBorder = ramBusyWr ? P.lime : ramBusyRd ? P.blue : P.lavender;

      rect(pxCtx, 166, 20, 168, 72, P.black);
      outlineRect(pxCtx, 166, 20, 168, 72, ramBorder);
      rect(pxCtx, 167, 21, 166, 11, P.navy);
      label(hiCtx, 'SHARED RAM', 170, 22, 8, P.white, 'VT323', 'left', 'top');
      label(
        hiCtx,
        `C: ${snap.cWritten.size}/${elems}`,
        330,
        22,
        8,
        snap.cWritten.size === elems ? P.lime : P.peach,
        'VT323',
        'right',
        'top'
      );

      // Draw Matrix A, B, C pixel grids inside RAM
      const matGap = matN === 4 ? 1 : 2;
      const matCell = matN === 2 ? 15 : matN === 3 ? 10 : 8;
      const matSpan = matN * matCell + (matN - 1) * matGap;

      const drawMatrix = (
        title: string,
        addr: string,
        titleCol: string,
        boxCenterX: number,
        kind: 'A' | 'B' | 'C'
      ) => {
        label(hiCtx, title, boxCenterX, 33, 8, titleCol, 'VT323', 'center', 'top');
        const x0 = boxCenterX - Math.floor(matSpan / 2);
        const y0 = 44 + Math.floor((36 - matSpan) / 2);

        for (let r = 0; r < matN; r++) {
          for (let col = 0; col < matN; col++) {
            const idx = r * matN + col;
            const cx = x0 + col * (matCell + matGap);
            const cy = y0 + r * (matCell + matGap);

            let fill: string = P.navy;
            let border: string = P.dgray;
            let specular = false;

            if (kind === 'A') {
              if (snap.aActive.has(idx)) {
                fill = P.yellow;
                border = P.white;
                specular = true;
              } else if (snap.aRead.has(idx)) {
                fill = P.blue;
                border = P.white;
              } else {
                fill = P.navy;
                border = P.blue;
              }
            } else if (kind === 'B') {
              if (snap.bActive.has(idx)) {
                fill = P.yellow;
                border = P.white;
                specular = true;
              } else if (snap.bRead.has(idx)) {
                fill = P.pink;
                border = P.white;
              } else {
                fill = P.plum;
                border = P.pink;
              }
            } else {
              if (snap.cActive.has(idx)) {
                fill = P.yellow;
                border = P.white;
                specular = true;
              } else if (snap.cWritten.has(idx)) {
                fill = P.lime;
                border = P.green;
                specular = true;
              } else if (snap.cComputing.has(idx)) {
                fill = P.orange;
                border = P.yellow;
              } else {
                fill = P.navy;
                border = P.dgray;
              }
            }

            rect(pxCtx, cx, cy, matCell, matCell, fill);
            outlineRect(pxCtx, cx, cy, matCell, matCell, border);
            if (specular && matCell >= 6) {
              px(pxCtx, cx + 1, cy + 1, P.white);
            }
          }
        }
        label(hiCtx, addr, boxCenterX, 81, 7, P.dgray, 'VT323', 'center', 'top');
      };

      drawMatrix('MAT A', '0x100', P.blue, 196, 'A');
      drawMatrix('MAT B', '0x200', P.pink, 250, 'B');
      drawMatrix('MAT C', '0x300', P.lime, 304, 'C');

      // --- CENTER SPINE: TLM SHARED BUS & ROUND-ROBIN ARBITER ---
      const busActive = Boolean(activeEv && activeEv.route !== 'NONE');
      const busAccent = !activeEv
        ? P.dgray
        : activeEv.kind === 'MMIO_WR' || activeEv.kind === 'MMIO_POLL'
          ? P.yellow
          : activeEv.kind === 'BURST_WR_C' || activeEv.kind === 'SW_WR_C'
            ? P.lime
            : activeEv.kind === 'BURST_RD_B' || activeEv.kind === 'SW_RD_B'
              ? P.pink
              : P.blue;

      // Vertical taps connecting CPU, RAM, ACCEL to horizontal bus at y=109
      rect(pxCtx, 76, 92, 4, 15, cpuHasBus ? P.yellow : P.dgray);
      rect(pxCtx, 248, 92, 4, 15, ramBusyRd || ramBusyWr ? busAccent : P.dgray);
      rect(
        pxCtx,
        100,
        112,
        4,
        14,
        mode === 'accel' && (activeEv?.grant === 'ACC' || activeEv?.route === 'CPU_TO_ACC' || activeEv?.route === 'ACC_TO_CPU')
          ? busAccent
          : P.dgray
      );

      // Horizontal TLM Bus spine
      rect(pxCtx, 10, 106, 320, 6, P.navy);
      outlineRect(pxCtx, 10, 106, 320, 6, busActive ? busAccent : P.dgray);
      if (busActive) {
        line(pxCtx, 12, 109, 328, 109, busAccent);
      }

      label(hiCtx, 'TLM SHARED BUS', 10, 96, 8, P.lgray, 'VT323', 'left', 'top');
      label(
        hiCtx,
        isFinished ? 'COMPLETE' : activeEv ? activeEv.label : 'IDLE',
        330,
        96,
        8,
        isFinished ? P.lime : busActive ? busAccent : P.dgray,
        'VT323',
        'right',
        'top'
      );

      // Animated Bus Burst Beats traveling along the TLM route
      if (activeEv && activeEv.route !== 'NONE' && activeEv.beats > 0) {
        const pts = getRoutePoints(activeEv.route);
        const evProg = Math.min(
          1,
          Math.max(0, (cycle - activeEv.startCycle + subCycle) / activeEv.duration)
        );
        const visibleBeats = Math.min(activeEv.beats, 10);
        const beatSpacing = visibleBeats > 6 ? 0.045 : 0.065;
        const beatW = visibleBeats > 6 ? 3 : 4;

        for (let b = 0; b < visibleBeats; b++) {
          const bt = evProg * (1 + (visibleBeats - 1) * beatSpacing) - b * beatSpacing;
          if (bt < 0 || bt > 1) continue;
          const [bx, by] = samplePolyline(pts, bt);
          const rx = Math.round(bx) - Math.floor(beatW / 2);
          const ry = Math.round(by) - 2;
          rect(pxCtx, rx, ry, beatW, 4, busAccent);
          px(pxCtx, rx, ry, P.white);
        }
      }

      // Round-Robin Arbiter (ARB) sitting on top of the bus spine
      const arbX = 136;
      const arbY = 96;
      const arbW = 76;
      const arbH = 25;
      rect(pxCtx, arbX, arbY, arbW, arbH, P.black);
      outlineRect(pxCtx, arbX, arbY, arbW, arbH, busActive ? P.yellow : P.orange);

      label(hiCtx, 'ARB (RR)', arbX + 4, arbY + 2, 8, P.orange, 'VT323', 'left', 'top');
      const gnt = activeEv?.grant ?? 'NONE';
      const gntText = gnt === 'CPU' ? 'GNT:CPU' : gnt === 'ACC' ? 'GNT:ACC' : 'GNT:---';
      const gntCol = gnt === 'CPU' ? P.blue : gnt === 'ACC' ? P.lime : P.dgray;
      label(hiCtx, gntText, arbX + 4, arbY + 13, 8, gntCol, 'VT323', 'left', 'top');

      // Rotating Round-Robin token indicator inside ARB
      const wheelCx = arbX + 61;
      const wheelCy = arbY + 12;
      pixelCircle(pxCtx, wheelCx, wheelCy, 7, P.dgray, false);
      // CPU port marker (top) & ACC port marker (bottom)
      rect(pxCtx, wheelCx - 1, wheelCy - 8, 3, 2, gnt === 'CPU' ? P.blue : P.navy);
      rect(pxCtx, wheelCx - 1, wheelCy + 7, 3, 2, gnt === 'ACC' ? P.lime : P.navy);
      const tx = wheelCx + Math.round(Math.cos(arbAngle) * 5);
      const ty = wheelCy + Math.round(Math.sin(arbAngle) * 5);
      line(pxCtx, wheelCx, wheelCy, tx, ty, P.orange);
      rect(pxCtx, tx - 1, ty - 1, 3, 3, P.yellow);

      // --- BOTTOM-LEFT: MATMUL ACCELERATOR + MMIO REGISTERS ---
      const accEnabled = mode === 'accel';
      const accActive =
        accEnabled &&
        Boolean(
          activeEv &&
            (activeEv.grant === 'ACC' ||
              activeEv.kind === 'ACC_MAC' ||
              activeEv.kind === 'MMIO_WR' ||
              activeEv.kind === 'ACC_DONE')
        );

      rect(pxCtx, 6, 126, 196, 83, P.black);
      outlineRect(
        pxCtx,
        6,
        126,
        196,
        83,
        !accEnabled ? P.dgray : accActive ? P.lime : P.green
      );
      rect(pxCtx, 7, 127, 194, 11, P.navy);
      label(
        hiCtx,
        'MATMUL ACCEL',
        10,
        128,
        8,
        accEnabled ? P.lime : P.dgray,
        'VT323',
        'left',
        'top'
      );

      const accStateStr = !accEnabled
        ? 'BYPASSED'
        : isFinished
          ? 'DONE'
          : !activeEv
            ? 'IDLE'
            : activeEv.kind === 'MMIO_WR'
              ? 'CFG'
              : activeEv.kind === 'BURST_RD_A'
                ? 'DMA RD A'
                : activeEv.kind === 'BURST_RD_B'
                  ? 'DMA RD B'
                  : activeEv.kind === 'ACC_MAC'
                    ? '4x MAC'
                    : activeEv.kind === 'BURST_WR_C'
                      ? 'DMA WR C'
                      : 'READY';
      label(
        hiCtx,
        accStateStr,
        198,
        128,
        8,
        !accEnabled ? P.dgray : snap.macActive ? P.yellow : P.peach,
        'VT323',
        'right',
        'top'
      );

      // MMIO Register Bank (5 visible registers)
      const regOrder: readonly RegKey[] = ['CTRL', 'STAT', 'SRC_A', 'SRC_B', 'DST_C'];
      for (let i = 0; i < regOrder.length; i++) {
        const key = regOrder[i];
        const ry = 141 + i * 13;
        const flash = accEnabled ? regFlash[key] : 0;
        const val = accEnabled ? snap.regs[key] : '---';

        const isDoneStat = accEnabled && key === 'STAT' && val === 'DONE';
        const bg =
          flash > 0.25
            ? isDoneStat
              ? P.lime
              : P.yellow
            : isDoneStat
              ? P.green
              : P.navy;
        const border =
          flash > 0.25
            ? P.white
            : !accEnabled
              ? P.dgray
              : isDoneStat
                ? P.lime
                : P.lavender;
        const textCol = flash > 0.25 ? P.black : accEnabled ? P.white : P.dgray;
        const nameCol = flash > 0.25 ? P.black : accEnabled ? P.lgray : P.dgray;

        rect(pxCtx, 10, ry, 102, 11, bg);
        outlineRect(pxCtx, 10, ry, 102, 11, border);
        label(hiCtx, key, 14, ry + 1, 8, nameCol, 'VT323', 'left', 'top');
        label(hiCtx, val, 108, ry + 1, 8, textCol, 'VT323', 'right', 'top');
      }

      // Internal Accelerator Datapath (DMA FIFO -> 4x MAC -> OUT FIFO)
      const dpX = 118;
      const dpW = 79;

      // DMA Input FIFO
      rect(pxCtx, dpX, 141, dpW, 16, P.navy);
      outlineRect(pxCtx, dpX, 141, dpW, 16, accEnabled ? P.blue : P.dgray);
      label(hiCtx, 'DMA FIFO', dpX + 3, 142, 7, accEnabled ? P.lgray : P.dgray, 'VT323', 'left', 'top');
      if (accEnabled) {
        const halfW = Math.floor((dpW - 8) / 2);
        const aFill = Math.round((snap.dmaFillA / elems) * halfW);
        const bFill = Math.round((snap.dmaFillB / elems) * halfW);
        rect(pxCtx, dpX + 3, 151, halfW, 4, P.black);
        if (aFill > 0) rect(pxCtx, dpX + 3, 151, aFill, 4, P.blue);
        rect(pxCtx, dpX + 5 + halfW, 151, halfW, 4, P.black);
        if (bFill > 0) rect(pxCtx, dpX + 5 + halfW, 151, bFill, 4, P.pink);
      }

      // 4x MAC Array
      rect(pxCtx, dpX, 161, dpW, 24, P.navy);
      outlineRect(
        pxCtx,
        dpX,
        161,
        dpW,
        24,
        !accEnabled ? P.dgray : snap.macActive ? P.yellow : P.green
      );
      label(
        hiCtx,
        '4x MAC UNIT',
        dpX + dpW / 2,
        162,
        7,
        !accEnabled ? P.dgray : snap.macActive ? P.yellow : P.lgray,
        'VT323',
        'center',
        'top'
      );

      for (let m = 0; m < 4; m++) {
        const mx = dpX + 5 + m * 18;
        const my = 172;
        const pulse = snap.macActive && ((cycle + m) % 2 === 0 || subCycle < 0.5);
        const mFill = !accEnabled
          ? P.black
          : pulse
            ? P.yellow
            : snap.macActive
              ? P.orange
              : P.black;
        const mBorder = !accEnabled ? P.dgray : pulse ? P.white : P.lime;
        rect(pxCtx, mx, my, 14, 10, mFill);
        outlineRect(pxCtx, mx, my, 14, 10, mBorder);
        if (accEnabled && pulse) {
          px(pxCtx, mx + 6, my + 4, P.white);
          px(pxCtx, mx + 7, my + 4, P.white);
        }
      }

      // Output FIFO
      rect(pxCtx, dpX, 189, dpW, 15, P.navy);
      outlineRect(pxCtx, dpX, 189, dpW, 15, accEnabled ? P.lime : P.dgray);
      label(hiCtx, 'OUT FIFO', dpX + 3, 190, 7, accEnabled ? P.lgray : P.dgray, 'VT323', 'left', 'top');
      if (accEnabled) {
        const outW = dpW - 6;
        const oFill = Math.round((snap.outFifoFill / elems) * outW);
        rect(pxCtx, dpX + 3, 198, outW, 4, P.black);
        if (oFill > 0) rect(pxCtx, dpX + 3, 198, oFill, 4, P.lime);
      }

      // --- BOTTOM-RIGHT: CYCLE COMPARISON HUD ---
      rect(pxCtx, 208, 126, 126, 83, P.navy);
      outlineRect(pxCtx, 208, 126, 126, 83, P.lavender);

      label(hiCtx, 'CYCLE', 212, 129, 8, P.lgray, 'VT323', 'left', 'top');
      label(
        hiCtx,
        `${clampedCyc}/${sched.totalCycles}`,
        330,
        129,
        8,
        P.white,
        'VT323',
        'right',
        'top'
      );

      label(hiCtx, 'OP', 212, 141, 8, P.lgray, 'VT323', 'left', 'top');
      label(
        hiCtx,
        isFinished ? 'DONE' : activeEv ? activeEv.label : 'IDLE',
        330,
        141,
        8,
        isFinished ? P.lime : P.yellow,
        'VT323',
        'right',
        'top'
      );

      line(pxCtx, 211, 153, 331, 153, P.dgray);

      // Side-by-side cycle comparison bars (ACCEL vs SW-ONLY)
      label(hiCtx, 'ACCEL vs SW-ONLY', 212, 156, 8, P.peach, 'VT323', 'left', 'top');

      const maxCyc = Math.max(accelSched.totalCycles, swSched.totalCycles, 1);
      const barTrackX = 234;
      const barTrackW = 64;

      // ACCEL Bar
      const accBarW = Math.max(3, Math.round((accelSched.totalCycles / maxCyc) * barTrackW));
      label(hiCtx, 'ACC', 212, 167, 8, P.lime, 'VT323', 'left', 'top');
      rect(pxCtx, barTrackX, 168, barTrackW, 7, P.black);
      rect(pxCtx, barTrackX, 168, accBarW, 7, P.lime);
      if (mode === 'accel') {
        const progX = barTrackX + Math.round((clampedCyc / maxCyc) * barTrackW);
        rect(pxCtx, Math.min(barTrackX + accBarW - 1, progX), 167, 2, 9, P.white);
      }
      label(
        hiCtx,
        `${accelSched.totalCycles}c`,
        331,
        167,
        8,
        P.lime,
        'VT323',
        'right',
        'top'
      );

      // SW-ONLY Bar
      const swBarW = Math.max(3, Math.round((swSched.totalCycles / maxCyc) * barTrackW));
      label(hiCtx, 'SW', 212, 180, 8, P.orange, 'VT323', 'left', 'top');
      rect(pxCtx, barTrackX, 181, barTrackW, 7, P.black);
      rect(pxCtx, barTrackX, 181, swBarW, 7, P.orange);
      if (mode === 'sw') {
        const progX = barTrackX + Math.round((clampedCyc / maxCyc) * barTrackW);
        rect(pxCtx, Math.min(barTrackX + swBarW - 1, progX), 180, 2, 9, P.white);
      }
      label(
        hiCtx,
        `${swSched.totalCycles}c`,
        331,
        180,
        8,
        P.orange,
        'VT323',
        'right',
        'top'
      );

      // Speedup readout
      const speedup = swSched.totalCycles / Math.max(1, accelSched.totalCycles);
      label(hiCtx, 'SPEEDUP', 212, 195, 8, P.lgray, 'VT323', 'left', 'top');
      label(
        hiCtx,
        `${speedup.toFixed(1)}x FASTER`,
        331,
        195,
        8,
        P.yellow,
        'VT323',
        'right',
        'top'
      );
    },
  });

  const controls = makePlaybackControls({
    root,
    initialPlaying: playing,
    onPlayToggle(p) {
      playing = p;
    },
    onStep() {
      playing = false;
      subCycle = 0.45;
      stepOneCycle();
      arbAngle = arbTargetAngle;
      stage.renderNow();
    },
    onReset() {
      resetSim();
      stage.renderNow();
    },
    onSpeedChange(sp) {
      speed = sp;
    },
    extra: [
      {
        type: 'select',
        id: 'mode',
        label: 'MODE',
        value: mode,
        options: [
          { value: 'accel', label: 'ACCEL (HW)' },
          { value: 'sw', label: 'SW-ONLY (CPU)' },
        ],
        onChange(v) {
          mode = v === 'sw' ? 'sw' : 'accel';
          resetSim();
          if (!playing) {
            const sched = getActiveSchedule();
            const target = Math.min(sched.totalCycles - 1, mode === 'accel' ? 15 : 18);
            for (let i = 0; i < target; i++) stepOneCycle();
            subCycle = 0.45;
            arbAngle = arbTargetAngle;
          }
          stage.renderNow();
        },
      },
      {
        type: 'select',
        id: 'burst',
        label: 'BURST',
        value: String(burstLen),
        options: [
          { value: '1', label: '1 beat' },
          { value: '4', label: '4 beats' },
          { value: '8', label: '8 beats' },
          { value: '16', label: '16 beats' },
        ],
        onChange(v) {
          burstLen = Number(v) || 4;
          rebuildSchedules();
          resetSim();
          if (!playing) {
            const sched = getActiveSchedule();
            const target = Math.min(sched.totalCycles - 1, 15);
            for (let i = 0; i < target; i++) stepOneCycle();
            subCycle = 0.45;
            arbAngle = arbTargetAngle;
          }
          stage.renderNow();
        },
      },
      {
        type: 'select',
        id: 'matSize',
        label: 'MAT',
        value: String(matN),
        options: [
          { value: '2', label: '2x2' },
          { value: '3', label: '3x3' },
          { value: '4', label: '4x4' },
        ],
        onChange(v) {
          matN = Number(v) || 3;
          rebuildSchedules();
          resetSim();
          if (!playing) {
            const sched = getActiveSchedule();
            const target = Math.min(sched.totalCycles - 1, 15);
            for (let i = 0; i < target; i++) stepOneCycle();
            subCycle = 0.45;
            arbAngle = arbTargetAngle;
          }
          stage.renderNow();
        },
      },
    ],
  });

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
      controls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
