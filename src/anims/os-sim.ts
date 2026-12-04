import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, line, outlineRect, pixelCircle, px, rect } from '../engine/pixel';

const LOW_W = 340;
const LOW_H = 220;

type OsTab = 'sched' | 'paging';
type SchedPolicy = 'FCFS' | 'SJF' | 'RR' | 'AGING';

interface Proc {
  id: number;
  name: string;
  color: string;
  arrival: number;
  burst: number;
  remaining: number;
  basePrio: number;
  effPrio: number;
  ageCounter: number;
  promotedFlash: number;
  waitTicks: number;
  finishTick: number | null;
  state: 'FUTURE' | 'READY' | 'RUNNING' | 'DONE';
}

interface GanttSlot {
  tick: number;
  procId: number | null; // null = IDLE
  name: string;
  color: string;
  switched: boolean;
}

interface FrameSlot {
  frameId: number;
  vpn: number | null;
  lastUsed: number;
  dirty: boolean;
}

interface PageTableEntry {
  vpn: number;
  valid: boolean;
  frameId: number | null;
  dirty: boolean;
  lastUsed: number;
}

interface TabRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const TAB_RECTS: Record<OsTab, TabRect> = {
  sched: { x: 4, y: 2, w: 80, h: 15 },
  paging: { x: 88, y: 2, w: 94, h: 15 },
};

const PROC_COLORS: readonly string[] = [
  P.blue,
  P.lime,
  P.orange,
  P.pink,
  P.yellow,
  P.peach,
  P.lavender,
  P.red,
];

const DEFAULT_REF_SEQ: readonly number[] = [
  7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2, 0, 1, 7, 0, 1,
];

function hitRect(lx: number, ly: number, r: TabRect): boolean {
  return lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h;
}

const factory: AnimFactory = (root, opts) => {
  let activeTab: OsTab = 'sched';
  let playing = !opts.reducedMotion;
  let speed = 1;
  let animTime = 0;
  let simAccum = 0;
  let hoverTab: OsTab | null = null;

  // ==========================
  // TAB A: SCHEDULER STATE
  // ==========================
  let policy: SchedPolicy = 'RR';
  let quantum = 2;
  let schedTick = 0;
  let nextProcId = 5;
  let procs: Proc[] = [];
  let readyQueue: number[] = []; // proc IDs
  let runningId: number | null = null;
  let quantumLeft = 0;
  let gantt: GanttSlot[] = [];
  let cpuEvent = 'READY';
  let cpuEventColor: string = P.lgray;
  let allDoneIdleTicks = 0;
  let tickPhase = 0;

  // ==========================
  // TAB B: PAGING (LRU) STATE
  // ==========================
  let frameCount = 4;
  let refSeq: number[] = [...DEFAULT_REF_SEQ];
  let refIdx = -1; // index of most recently processed ref (-1 = not started)
  let refOutcomes: Array<'HIT' | 'FAULT' | null> = [];
  let frames: FrameSlot[] = [];
  let pageTable: PageTableEntry[] = [];
  let pagingHits = 0;
  let pagingFaults = 0;
  let accessClock = 0;
  let lastOutcome: 'HIT' | 'FAULT' | 'READY' = 'READY';
  let lastEventLine = 'READY - PRESS STEP, PLAY, OR NEXT REF';
  let lastEventColor: string = P.lgray;
  let highlightFrame: number | null = null;
  let highlightKind: 'HIT' | 'EVICT' | 'LOAD' | null = null;
  let highlightTimer = 0;
  let diskPulse = 0; // 0..1 animation from disk -> highlightFrame
  let seqSeed = 1;

  function makeInitialProcs(): Proc[] {
    const defs: Array<{ arrival: number; burst: number; prio: number }> = [
      { arrival: 0, burst: 6, prio: 2 },
      { arrival: 0, burst: 3, prio: 4 },
      { arrival: 1, burst: 4, prio: 1 },
      { arrival: 2, burst: 3, prio: 3 },
    ];
    return defs.map((d, i) => ({
      id: i + 1,
      name: `P${i + 1}`,
      color: PROC_COLORS[i % PROC_COLORS.length],
      arrival: d.arrival,
      burst: d.burst,
      remaining: d.burst,
      basePrio: d.prio,
      effPrio: d.prio,
      ageCounter: 0,
      promotedFlash: 0,
      waitTicks: 0,
      finishTick: null,
      state: 'FUTURE',
    }));
  }

  function getProc(id: number | null): Proc | undefined {
    if (id === null) return undefined;
    return procs.find((p) => p.id === id);
  }

  function enqueueArrivals(atTick: number): void {
    for (const p of procs) {
      if (p.state === 'FUTURE' && p.arrival <= atTick) {
        p.state = 'READY';
        readyQueue.push(p.id);
      }
    }
  }

  function pickNextFromReady(): number | null {
    if (readyQueue.length === 0) return null;
    if (policy === 'FCFS' || policy === 'RR') {
      return readyQueue.shift() ?? null;
    }
    if (policy === 'SJF') {
      let bestIdx = 0;
      for (let i = 1; i < readyQueue.length; i++) {
        const cur = getProc(readyQueue[i])!;
        const best = getProc(readyQueue[bestIdx])!;
        if (
          cur.remaining < best.remaining ||
          (cur.remaining === best.remaining && cur.arrival < best.arrival)
        ) {
          bestIdx = i;
        }
      }
      const [chosen] = readyQueue.splice(bestIdx, 1);
      return chosen;
    }
    // AGING: highest effPrio (tie break: longest waitTicks, then FIFO)
    let bestIdx = 0;
    for (let i = 1; i < readyQueue.length; i++) {
      const cur = getProc(readyQueue[i])!;
      const best = getProc(readyQueue[bestIdx])!;
      if (
        cur.effPrio > best.effPrio ||
        (cur.effPrio === best.effPrio && cur.waitTicks > best.waitTicks)
      ) {
        bestIdx = i;
      }
    }
    const [chosen] = readyQueue.splice(bestIdx, 1);
    return chosen;
  }

  function resetScheduler(preStep = 0): void {
    schedTick = 0;
    nextProcId = 5;
    procs = makeInitialProcs();
    readyQueue = [];
    runningId = null;
    quantumLeft = quantum;
    gantt = [];
    cpuEvent = 'READY';
    cpuEventColor = P.lgray;
    allDoneIdleTicks = 0;
    tickPhase = 0;
    enqueueArrivals(0);

    for (let i = 0; i < preStep; i++) {
      stepScheduler();
    }
  }

  function addProcess(): void {
    const id = nextProcId++;
    const bursts = [4, 2, 5, 3, 6];
    const prios = [1, 3, 2, 4, 1];
    const b = bursts[(id - 5) % bursts.length];
    const pr = prios[(id - 5) % prios.length];
    const proc: Proc = {
      id,
      name: `P${id}`,
      color: PROC_COLORS[(id - 1) % PROC_COLORS.length],
      arrival: schedTick,
      burst: b,
      remaining: b,
      basePrio: pr,
      effPrio: pr,
      ageCounter: 0,
      promotedFlash: 0,
      waitTicks: 0,
      finishTick: null,
      state: 'READY',
    };
    procs.push(proc);
    readyQueue.push(proc.id);
    allDoneIdleTicks = 0;
    cpuEvent = `SPAWN ${proc.name} (B:${b} PR:${pr})`;
    cpuEventColor = proc.color;
  }

  function stepScheduler(): void {
    tickPhase = 0;
    enqueueArrivals(schedTick);

    const prevRunId = runningId;
    let running = getProc(runningId);

    // Preemption check for AGING if a waiting process has strictly higher effPrio
    if (policy === 'AGING' && running && readyQueue.length > 0) {
      let topReady: Proc | undefined;
      for (const rid of readyQueue) {
        const rp = getProc(rid);
        if (rp && (!topReady || rp.effPrio > topReady.effPrio)) {
          topReady = rp;
        }
      }
      if (topReady && topReady.effPrio > running.effPrio) {
        running.state = 'READY';
        readyQueue.push(running.id);
        runningId = null;
        running = undefined;
        cpuEvent = `PREEMPT -> ${topReady.name} (AGED)`;
        cpuEventColor = P.yellow;
      }
    }

    // Dispatch if CPU is idle
    if (!running) {
      const nextId = pickNextFromReady();
      if (nextId !== null) {
        runningId = nextId;
        running = getProc(runningId);
        if (running) {
          running.state = 'RUNNING';
          quantumLeft = quantum;
          if (!cpuEvent.startsWith('PREEMPT')) {
            cpuEvent = `DISPATCH ${running.name}`;
            cpuEventColor = running.color;
          }
        }
      }
    }

    // Wait-tick & Aging update for processes currently waiting in readyQueue
    for (const rid of readyQueue) {
      const rp = getProc(rid);
      if (!rp) continue;
      rp.waitTicks++;
      if (policy === 'AGING') {
        rp.ageCounter++;
        if (rp.ageCounter >= 2 && rp.effPrio < 9) {
          rp.ageCounter = 0;
          rp.effPrio++;
          rp.promotedFlash = 0.7;
        }
      }
    }

    // Execute 1 tick
    if (running) {
      allDoneIdleTicks = 0;
      const switched = prevRunId !== running.id && gantt.length > 0;
      gantt.push({
        tick: schedTick,
        procId: running.id,
        name: running.name,
        color: running.color,
        switched,
      });

      running.remaining--;
      quantumLeft--;
      schedTick++;
      enqueueArrivals(schedTick);

      if (running.remaining <= 0) {
        running.state = 'DONE';
        running.finishTick = schedTick;
        cpuEvent = `DONE ${running.name}!`;
        cpuEventColor = P.lime;
        runningId = null;
      } else if (policy === 'RR' && quantumLeft <= 0) {
        running.state = 'READY';
        readyQueue.push(running.id);
        cpuEvent = `Q=0 PREEMPT ${running.name}`;
        cpuEventColor = P.orange;
        runningId = null;
      } else {
        cpuEvent = `EXEC ${running.name} (REM ${running.remaining})`;
        cpuEventColor = running.color;
      }
    } else {
      // Idle tick
      const anyPending = procs.some((p) => p.state !== 'DONE');
      gantt.push({
        tick: schedTick,
        procId: null,
        name: '-',
        color: P.dgray,
        switched: false,
      });
      schedTick++;
      enqueueArrivals(schedTick);

      if (!anyPending) {
        allDoneIdleTicks++;
        const left = Math.max(0, 6 - allDoneIdleTicks);
        cpuEvent = playing ? `ALL DONE (LOOP ${left})` : 'ALL DONE (+ADD PROC)';
        cpuEventColor = P.lime;
        if (playing && allDoneIdleTicks >= 6) {
          resetScheduler(0);
        }
      } else {
        cpuEvent = 'CPU IDLE';
        cpuEventColor = P.dgray;
      }
    }
  }

  // ==========================
  // PAGING SIMULATION
  // ==========================
  function generateNewSeq(): number[] {
    seqSeed++;
    let s = (seqSeed * 9301 + 49297) % 233280;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
    const out: number[] = [];
    let workingBase = Math.floor(rand() * 5);
    for (let i = 0; i < 20; i++) {
      if (i % 6 === 0) workingBase = (workingBase + 2 + Math.floor(rand() * 3)) % 8;
      if (rand() < 0.72) {
        out.push((workingBase + Math.floor(rand() * 3)) % 8);
      } else {
        out.push(Math.floor(rand() * 8));
      }
    }
    return out;
  }

  function resetPaging(preStep = 0): void {
    refIdx = -1;
    refOutcomes = refSeq.map(() => null);
    frames = Array.from({ length: frameCount }, (_, i) => ({
      frameId: i,
      vpn: null,
      lastUsed: -1,
      dirty: false,
    }));
    pageTable = Array.from({ length: 8 }, (_, vpn) => ({
      vpn,
      valid: false,
      frameId: null,
      dirty: false,
      lastUsed: -1,
    }));
    pagingHits = 0;
    pagingFaults = 0;
    accessClock = 0;
    lastOutcome = 'READY';
    lastEventLine = 'READY - PRESS STEP, PLAY, OR NEXT REF';
    lastEventColor = P.lgray;
    highlightFrame = null;
    highlightKind = null;
    highlightTimer = 0;
    diskPulse = 0;

    for (let i = 0; i < preStep; i++) {
      stepPaging();
    }
  }

  function stepPaging(): void {
    if (refIdx >= refSeq.length - 1) {
      // Loop cleanly on next step
      resetPaging(0);
    }
    refIdx++;
    accessClock++;
    const vpn = refSeq[refIdx];
    const isWrite = refIdx % 4 === 2; // occasional write to show dirty bit
    const pte = pageTable[vpn];

    if (pte.valid && pte.frameId !== null) {
      // PAGE HIT
      pagingHits++;
      refOutcomes[refIdx] = 'HIT';
      lastOutcome = 'HIT';
      const f = frames[pte.frameId];
      f.lastUsed = accessClock;
      if (isWrite) {
        f.dirty = true;
        pte.dirty = true;
      }
      pte.lastUsed = accessClock;
      highlightFrame = f.frameId;
      highlightKind = 'HIT';
      highlightTimer = 0.75;
      diskPulse = 0;
      lastEventLine = `HIT  VPN ${vpn} -> FRAME F${f.frameId} (MARKED MRU)`;
      lastEventColor = P.lime;
    } else {
      // PAGE FAULT
      pagingFaults++;
      refOutcomes[refIdx] = 'FAULT';
      lastOutcome = 'FAULT';

      // Find free frame or LRU victim
      let targetIdx = frames.findIndex((f) => f.vpn === null);
      if (targetIdx >= 0) {
        const f = frames[targetIdx];
        f.vpn = vpn;
        f.lastUsed = accessClock;
        f.dirty = isWrite;
        pte.valid = true;
        pte.frameId = f.frameId;
        pte.dirty = isWrite;
        pte.lastUsed = accessClock;

        highlightFrame = f.frameId;
        highlightKind = 'LOAD';
        highlightTimer = 0.85;
        diskPulse = 0.01;
        lastEventLine = `FAULT VPN ${vpn} -> LOAD FREE FRAME F${f.frameId}`;
        lastEventColor = P.orange;
      } else {
        // LRU replacement: smallest lastUsed
        targetIdx = 0;
        for (let i = 1; i < frames.length; i++) {
          if (frames[i].lastUsed < frames[targetIdx].lastUsed) {
            targetIdx = i;
          }
        }
        const victimFrame = frames[targetIdx];
        const evictedVpn = victimFrame.vpn!;
        const oldPte = pageTable[evictedVpn];
        oldPte.valid = false;
        oldPte.frameId = null;
        oldPte.dirty = false;

        victimFrame.vpn = vpn;
        victimFrame.lastUsed = accessClock;
        victimFrame.dirty = isWrite;

        pte.valid = true;
        pte.frameId = victimFrame.frameId;
        pte.dirty = isWrite;
        pte.lastUsed = accessClock;

        highlightFrame = victimFrame.frameId;
        highlightKind = 'EVICT';
        highlightTimer = 0.95;
        diskPulse = 0.01;
        lastEventLine = `FAULT VPN ${vpn} -> EVICT VPN ${evictedVpn} (LRU) -> F${victimFrame.frameId}`;
        lastEventColor = P.red;
      }
    }
  }

  function findLruFrameId(): number | null {
    let best: FrameSlot | null = null;
    for (const f of frames) {
      if (f.vpn === null) return null; // still has free frames
      if (!best || f.lastUsed < best.lastUsed) best = f;
    }
    return best ? best.frameId : null;
  }

  // ==========================
  // DRAWING: HEADER BAR
  // ==========================
  function drawHeader(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    rect(ctx, 0, 0, LOW_W, 18, P.navy);
    line(ctx, 0, 17, LOW_W - 1, 17, P.lavender);

    const drawTab = (tab: OsTab, title: string, activeBg: string) => {
      const r = TAB_RECTS[tab];
      const isAct = activeTab === tab;
      const isHov = hoverTab === tab;
      rect(ctx, r.x, r.y, r.w, r.h, isAct ? activeBg : P.black);
      outlineRect(ctx, r.x, r.y, r.w, r.h, isAct ? P.yellow : isHov ? P.white : P.dgray);
      if (isAct) {
        line(ctx, r.x + 1, r.y + r.h - 1, r.x + r.w - 2, r.y + r.h - 1, activeBg);
      }
      label(
        hi,
        title,
        r.x + r.w / 2,
        r.y + 3,
        7,
        isAct ? P.white : isHov ? P.yellow : P.lgray,
        'VT323',
        'center'
      );
    };

    drawTab('sched', 'SCHEDULER', P.green);
    drawTab('paging', 'PAGING (LRU)', P.blue);

    if (activeTab === 'sched') {
      const badge = policy === 'RR' ? `POLICY: RR (Q=${quantum})` : `POLICY: ${policy}`;
      label(hi, badge, 334, 4, 8, P.yellow, 'VT323', 'right');
    } else {
      label(hi, `FRAMES: ${frameCount}  REPL: LRU`, 334, 4, 8, P.peach, 'VT323', 'right');
    }
  }

  // ==========================
  // DRAWING: TAB A (SCHEDULER)
  // ==========================
  function drawScheduler(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // 1. READY QUEUE (top-left)
    const qx = 4;
    const qy = 21;
    const qw = 212;
    const qh = 78;
    rect(ctx, qx, qy, qw, qh, P.black);
    outlineRect(ctx, qx, qy, qw, qh, P.lavender);
    rect(ctx, qx + 1, qy + 1, qw - 2, 10, P.navy);
    label(hi, `READY QUEUE (${readyQueue.length})`, qx + 4, qy + 2, 7, P.white, 'VT323', 'left');
    label(
      hi,
      policy === 'AGING' ? 'PRIO CLIMBS^' : 'REM / WAIT',
      qx + qw - 4,
      qy + 2,
      6,
      policy === 'AGING' ? P.yellow : P.lgray,
      'VT323',
      'right'
    );

    const maxCards = 5;
    const cardW = 39;
    const cardH = 61;
    for (let i = 0; i < Math.min(maxCards, readyQueue.length); i++) {
      const proc = getProc(readyQueue[i]);
      if (!proc) continue;
      const cx = qx + 4 + i * (cardW + 2);
      const cy = qy + 14;
      rect(ctx, cx, cy, cardW, cardH, P.navy);
      outlineRect(ctx, cx, cy, cardW, cardH, proc.promotedFlash > 0 ? P.yellow : proc.color);

      // Badge header
      rect(ctx, cx + 1, cy + 1, cardW - 2, 11, proc.color);
      label(hi, proc.name, cx + cardW / 2, cy + 2, 7, P.black, 'VT323', 'center');

      // Remaining burst bar
      label(hi, `B:${proc.remaining}/${proc.burst}`, cx + cardW / 2, cy + 14, 6, P.white, 'VT323', 'center');
      const barW = cardW - 8;
      rect(ctx, cx + 4, cy + 23, barW, 5, P.black);
      const fillW = Math.max(2, Math.round((proc.remaining / proc.burst) * (barW - 2)));
      rect(ctx, cx + 5, cy + 24, fillW, 3, proc.color);

      // Priority / Aging bar
      const agedDelta = proc.effPrio - proc.basePrio;
      const prioTxt =
        policy === 'AGING' && agedDelta > 0 ? `P:${proc.effPrio}^` : `PR:${proc.effPrio}`;
      label(
        hi,
        prioTxt,
        cx + cardW / 2,
        cy + 31,
        6,
        agedDelta > 0 ? P.yellow : P.lgray,
        'VT323',
        'center'
      );

      // Priority meter bar (rises & shifts yellow/red as priority ages!)
      rect(ctx, cx + 4, cy + 40, barW, 6, P.black);
      const pFill = Math.max(2, Math.round((Math.min(9, proc.effPrio) / 9) * (barW - 2)));
      const pCol =
        policy === 'AGING' && agedDelta > 0
          ? proc.effPrio >= 6
            ? P.red
            : P.yellow
          : P.lavender;
      rect(ctx, cx + 5, cy + 41, pFill, 4, pCol);
      outlineRect(ctx, cx + 4, cy + 40, barW, 6, agedDelta > 0 ? P.yellow : P.dgray);

      // Wait counter
      label(hi, `W:${proc.waitTicks}t`, cx + cardW / 2, cy + 49, 6, P.peach, 'VT323', 'center');
    }

    if (readyQueue.length === 0) {
      label(hi, 'QUEUE EMPTY', qx + qw / 2, qy + 40, 7, P.dgray, 'VT323', 'center');
    } else if (readyQueue.length > maxCards) {
      label(
        hi,
        `+${readyQueue.length - maxCards}`,
        qx + qw - 6,
        qy + qh - 10,
        6,
        P.yellow,
        'VT323',
        'right'
      );
    }

    // 2. CPU CORE (top-right)
    const cx = 220;
    const cy = 21;
    const cw = 116;
    const ch = 78;
    const running = getProc(runningId);
    rect(ctx, cx, cy, cw, ch, P.black);
    outlineRect(ctx, cx, cy, cw, ch, running ? P.lime : P.dgray);
    rect(ctx, cx + 1, cy + 1, cw - 2, 10, running ? P.green : P.navy);
    label(hi, 'CPU CORE 0', cx + 4, cy + 2, 7, P.white, 'VT323', 'left');
    // Heartbeat LED
    const ledOn = running && Math.floor(animTime * 6) % 2 === 0;
    rect(ctx, cx + cw - 9, cy + 4, 4, 4, ledOn ? P.yellow : running ? P.lime : P.dgray);

    // Executing process chip
    const chipX = cx + 8;
    const chipY = cy + 15;
    const chipW = cw - 16;
    const chipH = 26;
    if (running) {
      rect(ctx, chipX, chipY, chipW, chipH, P.navy);
      outlineRect(ctx, chipX, chipY, chipW, chipH, running.color);
      // Animated execution scan pulse bar
      const scanW = Math.max(4, Math.round(tickPhase * (chipW - 4)));
      rect(ctx, chipX + 2, chipY + chipH - 5, scanW, 3, running.color);
      label(
        hi,
        `RUN: ${running.name}`,
        chipX + 6,
        chipY + 3,
        8,
        running.color,
        'VT323',
        'left'
      );
      label(
        hi,
        `REM ${running.remaining}/${running.burst}`,
        chipX + chipW - 5,
        chipY + 4,
        7,
        P.white,
        'VT323',
        'right'
      );
      label(
        hi,
        `PRIO ${running.effPrio}`,
        chipX + 6,
        chipY + 13,
        6,
        P.lgray,
        'VT323',
        'left'
      );
    } else {
      dither(ctx, chipX, chipY, chipW, chipH, P.navy, 0.25);
      outlineRect(ctx, chipX, chipY, chipW, chipH, P.dgray);
      label(hi, 'IDLE', chipX + chipW / 2, chipY + 8, 8, P.dgray, 'VT323', 'center');
    }

    // Quantum countdown pips (RR) or Policy info
    const qRowY = cy + 46;
    if (policy === 'RR') {
      label(hi, 'Q-PIPS:', cx + 7, qRowY, 6, P.lgray, 'VT323', 'left');
      for (let q = 0; q < quantum; q++) {
        const pxX = cx + 44 + q * 11;
        const active = running !== undefined && q < quantumLeft;
        rect(ctx, pxX, qRowY + 1, 8, 7, active ? P.yellow : P.dgray);
        outlineRect(ctx, pxX, qRowY + 1, 8, 7, active ? P.white : P.black);
      }
    } else {
      const modeDesc =
        policy === 'FCFS'
          ? 'FIFO NON-PREEMPT'
          : policy === 'SJF'
            ? 'SHORTEST BURST'
            : 'PREEMPT + AGE+1/2t';
      label(hi, modeDesc, cx + cw / 2, qRowY + 1, 6, P.peach, 'VT323', 'center');
    }

    // Event micro-banner
    rect(ctx, cx + 4, cy + 61, cw - 8, 12, P.navy);
    label(hi, cpuEvent, cx + cw / 2, cy + 63, 6, cpuEventColor, 'VT323', 'center');

    // 3. GANTT CHART TIMELINE (middle)
    const gx = 4;
    const gy = 103;
    const gw = 332;
    const gh = 74;
    rect(ctx, gx, gy, gw, gh, P.black);
    outlineRect(ctx, gx, gy, gw, gh, P.dgray);
    rect(ctx, gx + 1, gy + 1, gw - 2, 10, P.navy);

    const maxVisTicks = 26;
    const slotW = 12;
    const startIdx = Math.max(0, gantt.length - maxVisTicks);
    const visSlots = gantt.slice(startIdx);
    const firstTick = visSlots.length > 0 ? visSlots[0].tick : 0;
    const lastTick = visSlots.length > 0 ? visSlots[visSlots.length - 1].tick + 1 : 0;

    label(hi, 'GANTT TIMELINE', gx + 4, gy + 2, 7, P.peach, 'VT323', 'left');
    label(
      hi,
      `TICKS ${firstTick}..${lastTick}`,
      gx + gw - 4,
      gy + 2,
      7,
      P.lgray,
      'VT323',
      'right'
    );

    const trackX = gx + 10;
    const trackY = gy + 20;
    const trackH = 34;
    rect(ctx, trackX, trackY, maxVisTicks * slotW, trackH, P.black);
    outlineRect(ctx, trackX, trackY, maxVisTicks * slotW, trackH, P.dgray);

    // Draw contiguous runs cleanly
    let idx = 0;
    while (idx < visSlots.length) {
      const slot = visSlots[idx];
      let end = idx + 1;
      while (end < visSlots.length && visSlots[end].procId === slot.procId) {
        end++;
      }
      const rx = trackX + idx * slotW;
      const rw = (end - idx) * slotW;

      if (slot.procId !== null) {
        rect(ctx, rx + 1, trackY + 2, rw - 1, trackH - 4, slot.color);
        // Subtle tick grid ticks inside run
        for (let k = 1; k < end - idx; k++) {
          line(ctx, rx + k * slotW, trackY + 2, rx + k * slotW, trackY + 6, P.black);
          line(ctx, rx + k * slotW, trackY + trackH - 6, rx + k * slotW, trackY + trackH - 3, P.black);
        }
        // Preempt/switch notch on left
        if (slot.switched) {
          line(ctx, rx, trackY - 3, rx, trackY + 1, P.yellow);
        }
        label(hi, slot.name, rx + rw / 2, trackY + 12, 8, P.black, 'VT323', 'center');
      } else {
        dither(ctx, rx + 1, trackY + 2, rw - 1, trackH - 4, P.dgray, 0.5);
        label(hi, '-', rx + rw / 2, trackY + 12, 7, P.lgray, 'VT323', 'center');
      }
      idx = end;
    }

    // Current tick caret
    const curX = trackX + visSlots.length * slotW;
    line(ctx, curX, trackY - 4, curX, trackY + trackH + 3, P.white);
    px(ctx, curX - 1, trackY - 5, P.yellow);
    px(ctx, curX + 1, trackY - 5, P.yellow);

    // Tick ruler below Gantt bar
    const rulerY = trackY + trackH + 5;
    for (let i = 0; i <= maxVisTicks; i += 2) {
      const tx = trackX + i * slotW;
      line(ctx, tx, trackY + trackH, tx, trackY + trackH + 3, P.lgray);
      const tickNum = firstTick + i;
      label(hi, String(tickNum), tx, rulerY, 6, P.lgray, 'VT323', 'center');
    }

    // 4. BOTTOM STATS STRIP
    const sy = 181;
    const sh = 35;
    const doneProcs = procs.filter((p) => p.state === 'DONE' && p.finishTick !== null);
    const totalWaitDone = doneProcs.reduce(
      (acc, p) => acc + ((p.finishTick! - p.arrival) - p.burst),
      0
    );
    const totalTurnDone = doneProcs.reduce((acc, p) => acc + (p.finishTick! - p.arrival), 0);

    const arrivedProcs = procs.filter((p) => p.state !== 'FUTURE');
    const liveAvgWait =
      arrivedProcs.length > 0
        ? arrivedProcs.reduce((a, p) => a + p.waitTicks, 0) / arrivedProcs.length
        : 0;

    const avgWaitStr =
      doneProcs.length > 0
        ? `${(totalWaitDone / doneProcs.length).toFixed(1)}t`
        : `${liveAvgWait.toFixed(1)}t*`;
    const avgTurnStr =
      doneProcs.length > 0 ? `${(totalTurnDone / doneProcs.length).toFixed(1)}t` : '--';

    const stats: Array<{ title: string; val: string; col: string }> = [
      { title: 'TICK', val: String(schedTick), col: P.white },
      { title: 'COMPLETED', val: `${doneProcs.length}/${procs.length}`, col: P.lime },
      { title: 'AVG WAIT', val: avgWaitStr, col: P.yellow },
      { title: 'AVG TURNAROUND', val: avgTurnStr, col: P.blue },
    ];

    const cardWidth = 80;
    for (let i = 0; i < stats.length; i++) {
      const sx = 4 + i * (cardWidth + 4);
      rect(ctx, sx, sy, cardWidth, sh, P.navy);
      outlineRect(ctx, sx, sy, cardWidth, sh, P.dgray);
      label(hi, stats[i].title, sx + cardWidth / 2, sy + 4, 6, P.lgray, 'VT323', 'center');
      label(hi, stats[i].val, sx + cardWidth / 2, sy + 16, 10, stats[i].col, 'VT323', 'center');
    }
  }

  // ==========================
  // DRAWING: TAB B (PAGING LRU)
  // ==========================
  function drawPaging(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // 1. TOP STRIP: PAGE REFERENCE STRING
    const rx = 4;
    const ry = 21;
    const rw = 332;
    const rh = 33;
    rect(ctx, rx, ry, rw, rh, P.black);
    outlineRect(ctx, rx, ry, rw, rh, P.lavender);
    label(hi, 'REF STRING', rx + 5, ry + 2, 6, P.peach, 'VT323', 'left');

    // HIT / FAULT badge on top-right of strip
    const badgeCol =
      lastOutcome === 'HIT' ? P.lime : lastOutcome === 'FAULT' ? P.red : P.dgray;
    const badgeFg = lastOutcome === 'HIT' ? P.black : P.white;
    rect(ctx, rx + rw - 46, ry + 2, 42, 10, badgeCol);
    label(hi, lastOutcome, rx + rw - 25, ry + 3, 7, badgeFg, 'VT323', 'center');

    // Reference tape (show 16 slots centered/scrolled cleanly)
    const maxSlots = 16;
    const cellW = 19;
    const winStart = Math.max(0, Math.min(refSeq.length - maxSlots, Math.max(0, refIdx - 7)));
    for (let i = 0; i < Math.min(maxSlots, refSeq.length - winStart); i++) {
      const seqPos = winStart + i;
      const cx = rx + 6 + i * (cellW + 1);
      const cy = ry + 15;
      const isCur = seqPos === refIdx;
      const outcome = refOutcomes[seqPos];
      const bg = isCur
        ? P.yellow
        : outcome === 'HIT'
          ? P.green
          : outcome === 'FAULT'
            ? P.plum
            : P.navy;
      rect(ctx, cx, cy, cellW, 14, bg);
      outlineRect(ctx, cx, cy, cellW, 14, isCur ? P.white : P.dgray);
      if (isCur) {
        // Pointer triangle above current ref
        px(ctx, cx + 9, cy - 2, P.yellow);
        rect(ctx, cx + 8, cy - 3, 3, 1, P.yellow);
      }
      label(
        hi,
        String(refSeq[seqPos]),
        cx + Math.floor(cellW / 2),
        cy + 2,
        8,
        isCur ? P.black : P.white,
        'VT323',
        'center'
      );
    }

    // 2. LEFT: PAGE TABLE (VPN 0..7)
    const ptx = 4;
    const pty = 58;
    const ptw = 112;
    const pth = 119;
    rect(ctx, ptx, pty, ptw, pth, P.black);
    outlineRect(ctx, ptx, pty, ptw, pth, P.blue);
    rect(ctx, ptx + 1, pty + 1, ptw - 2, 10, P.blue);
    label(hi, 'PAGE TABLE (0-7)', ptx + ptw / 2, pty + 2, 7, P.black, 'VT323', 'center');

    // Columns
    label(hi, 'VPN', ptx + 5, pty + 13, 6, P.lgray, 'VT323', 'left');
    label(hi, 'V', ptx + 32, pty + 13, 6, P.lgray, 'VT323', 'center');
    label(hi, 'FRM', ptx + 56, pty + 13, 6, P.lgray, 'VT323', 'center');
    label(hi, 'D', ptx + 78, pty + 13, 6, P.lgray, 'VT323', 'center');
    label(hi, 'USE', ptx + 99, pty + 13, 6, P.lgray, 'VT323', 'center');
    line(ctx, ptx + 2, pty + 21, ptx + ptw - 3, pty + 21, P.dgray);

    const curVpn = refIdx >= 0 ? refSeq[refIdx] : -1;
    const lruFrameId = findLruFrameId();
    for (let v = 0; v < 8; v++) {
      const pte = pageTable[v];
      const rowY = pty + 23 + v * 11;
      const isCurRow = v === curVpn;
      const isLruVpn = pte.valid && pte.frameId !== null && pte.frameId === lruFrameId;

      if (isCurRow) {
        rect(ctx, ptx + 2, rowY, ptw - 4, 10, P.navy);
        outlineRect(ctx, ptx + 2, rowY, ptw - 4, 10, lastOutcome === 'HIT' ? P.lime : P.yellow);
      } else if (v % 2 === 1) {
        dither(ctx, ptx + 2, rowY, ptw - 4, 10, P.navy, 0.25);
      }

      label(hi, `V${v}`, ptx + 5, rowY + 1, 6, isCurRow ? P.yellow : P.white, 'VT323', 'left');
      label(hi, pte.valid ? '1' : '0', ptx + 32, rowY + 1, 6, pte.valid ? P.lime : P.dgray, 'VT323', 'center');
      label(
        hi,
        pte.valid && pte.frameId !== null ? `F${pte.frameId}` : '--',
        ptx + 56,
        rowY + 1,
        6,
        pte.valid ? P.blue : P.dgray,
        'VT323',
        'center'
      );
      label(
        hi,
        pte.valid && pte.dirty ? 'D' : '-',
        ptx + 78,
        rowY + 1,
        6,
        pte.valid && pte.dirty ? P.orange : P.dgray,
        'VT323',
        'center'
      );
      const ageTxt = !pte.valid
        ? '--'
        : isLruVpn
          ? 'LRU'
          : `t${pte.lastUsed}`;
      label(
        hi,
        ageTxt,
        ptx + 99,
        rowY + 1,
        6,
        isLruVpn ? P.orange : pte.valid ? P.lgray : P.dgray,
        'VT323',
        'center'
      );
    }

    // 3. CENTER: PHYSICAL RAM FRAMES
    const fx = 120;
    const fy = 58;
    const fw = 126;
    const fh = 119;
    rect(ctx, fx, fy, fw, fh, P.black);
    outlineRect(ctx, fx, fy, fw, fh, P.green);
    rect(ctx, fx + 1, fy + 1, fw - 2, 10, P.green);
    label(hi, `RAM FRAMES (${frameCount})`, fx + fw / 2, fy + 2, 7, P.white, 'VT323', 'center');

    // Compute rank of recency among occupied frames for visual age bar
    const occupied = frames
      .filter((f) => f.vpn !== null)
      .slice()
      .sort((a, b) => a.lastUsed - b.lastUsed); // oldest = 0, newest = len-1

    const availH = fh - 16;
    const slotGap = 2;
    const slotH = Math.min(22, Math.floor((availH - (frameCount - 1) * slotGap) / frameCount));
    const totalStackH = frameCount * slotH + (frameCount - 1) * slotGap;
    const stackTopY = fy + 13 + Math.floor((availH - totalStackH) / 2);

    let targetFrameCenterY = fy + 40;

    for (let i = 0; i < frameCount; i++) {
      const f = frames[i];
      const sy = stackTopY + i * (slotH + slotGap);
      const isHi = highlightFrame === f.frameId && highlightTimer > 0;
      const isLru = f.frameId === lruFrameId && f.vpn !== null;

      if (f.frameId === highlightFrame) {
        targetFrameCenterY = sy + Math.floor(slotH / 2);
      }

      const bg =
        isHi && highlightKind === 'EVICT'
          ? P.plum
          : isHi && highlightKind === 'HIT'
            ? P.green
            : f.vpn !== null
              ? P.navy
              : P.black;
      rect(ctx, fx + 5, sy, fw - 10, slotH, bg);
      const borderCol = isHi
        ? highlightKind === 'EVICT'
          ? P.red
          : highlightKind === 'LOAD'
            ? P.orange
            : P.lime
        : isLru
          ? P.orange
          : f.vpn !== null
            ? P.blue
            : P.dgray;
      outlineRect(ctx, fx + 5, sy, fw - 10, slotH, borderCol);

      // Frame label + VPN content
      label(hi, `F${f.frameId}`, fx + 9, sy + 2, 7, P.lgray, 'VT323', 'left');
      if (f.vpn !== null) {
        label(
          hi,
          `VPN ${f.vpn}`,
          fx + 27,
          sy + 2,
          7,
          P.white,
          'VT323',
          'left'
        );

        // Recency bar (full lime = MRU, short red/orange = LRU)
        const rank = occupied.findIndex((o) => o.frameId === f.frameId);
        const ratio = occupied.length <= 1 ? 1 : (rank + 1) / occupied.length;
        const barX = fx + 62;
        const barW = 36;
        const barY = sy + Math.floor(slotH / 2) - 2;
        rect(ctx, barX, barY, barW, 5, P.black);
        const fillW = Math.max(4, Math.round(ratio * (barW - 2)));
        const barCol =
          ratio <= 0.34 ? P.red : ratio <= 0.67 ? P.yellow : P.lime;
        rect(ctx, barX + 1, barY + 1, fillW, 3, barCol);

        // Right tag: EVICT / HIT / LRU / MRU
        const tag =
          isHi && highlightKind === 'EVICT'
            ? 'EVICT'
            : isHi && highlightKind === 'HIT'
              ? 'HIT!'
              : isHi && highlightKind === 'LOAD'
                ? 'LOAD'
                : isLru
                  ? 'LRU'
                  : rank === occupied.length - 1
                    ? 'MRU'
                    : '';
        const tagCol =
          tag === 'EVICT'
            ? P.red
            : tag === 'HIT!'
              ? P.yellow
              : tag === 'LOAD' || tag === 'LRU'
                ? P.orange
                : P.lime;
        if (tag) {
          label(hi, tag, fx + fw - 8, sy + 2, 6, tagCol, 'VT323', 'right');
        }
      } else {
        label(hi, 'FREE FRAME', fx + 34, sy + 2, 7, P.dgray, 'VT323', 'left');
      }
    }

    // 4. RIGHT: DISK / SWAP + STATS
    const dx = 252;
    const dy = 58;
    const dw = 84;
    const dh = 52;
    const diskActive = diskPulse > 0 && diskPulse < 1;
    rect(ctx, dx, dy, dw, dh, P.black);
    outlineRect(ctx, dx, dy, dw, dh, diskActive ? P.orange : P.dgray);
    rect(ctx, dx + 1, dy + 1, dw - 2, 10, diskActive ? P.brown : P.navy);
    label(hi, 'SWAP / DISK', dx + dw / 2, dy + 2, 7, diskActive ? P.yellow : P.lgray, 'VT323', 'center');

    // Pixel disk platter sprite
    const pcx = dx + 22;
    const pcy = dy + 30;
    pixelCircle(ctx, pcx, pcy, 12, P.navy, true);
    pixelCircle(ctx, pcx, pcy, 12, diskActive ? P.orange : P.lgray, false);
    pixelCircle(ctx, pcx, pcy, 7, P.dgray, false);
    pixelCircle(ctx, pcx, pcy, 3, diskActive ? P.yellow : P.white, true);
    // Spinning read/write arm
    const angle = diskActive ? animTime * 14 : animTime * 1.2;
    const ax = pcx + Math.round(Math.cos(angle) * 9);
    const ay = pcy + Math.round(Math.sin(angle) * 9);
    line(ctx, pcx, pcy, ax, ay, diskActive ? P.red : P.blue);

    label(
      hi,
      diskActive ? 'PAGE IN' : 'STANDBY',
      dx + 40,
      dy + 21,
      6,
      diskActive ? P.orange : P.dgray,
      'VT323',
      'left'
    );
    label(
      hi,
      diskActive && curVpn >= 0 ? `VPN ${curVpn}` : '8 PAGES',
      dx + 40,
      dy + 31,
      7,
      diskActive ? P.yellow : P.lgray,
      'VT323',
      'left'
    );

    // Animated DISK -> FRAME demand-paging transfer pulse
    if (diskActive) {
      const startX = dx;
      const startY = dy + 30;
      const endX = fx + fw - 4;
      const endY = targetFrameCenterY;
      const midX = 249;
      line(ctx, startX, startY, midX, startY, P.orange);
      line(ctx, midX, startY, midX, endY, P.orange);
      line(ctx, midX, endY, endX, endY, P.orange);

      // Moving packet along the 3-segment L-path
      let pxX = startX;
      let pxY = startY;
      if (diskPulse < 0.25) {
        const t = diskPulse / 0.25;
        pxX = startX + (midX - startX) * t;
        pxY = startY;
      } else if (diskPulse < 0.75) {
        const t = (diskPulse - 0.25) / 0.5;
        pxX = midX;
        pxY = startY + (endY - startY) * t;
      } else {
        const t = (diskPulse - 0.75) / 0.25;
        pxX = midX + (endX - midX) * t;
        pxY = endY;
      }
      rect(ctx, pxX - 2, pxY - 2, 5, 5, P.yellow);
      px(ctx, pxX, pxY, P.white);
    }

    // Paging stats box (bottom-right)
    const stY = 114;
    const stH = 63;
    rect(ctx, dx, stY, dw, stH, P.navy);
    outlineRect(ctx, dx, stY, dw, stH, P.dgray);
    label(hi, 'HITS:', dx + 5, stY + 5, 7, P.lgray, 'VT323', 'left');
    label(hi, String(pagingHits), dx + dw - 6, stY + 5, 8, P.lime, 'VT323', 'right');
    label(hi, 'FAULTS:', dx + 5, stY + 19, 7, P.lgray, 'VT323', 'left');
    label(hi, String(pagingFaults), dx + dw - 6, stY + 19, 8, P.red, 'VT323', 'right');

    const totalAcc = pagingHits + pagingFaults;
    const hitPct = totalAcc > 0 ? Math.round((pagingHits / totalAcc) * 100) : 0;
    label(hi, 'HIT RATE', dx + 5, stY + 34, 6, P.lgray, 'VT323', 'left');
    label(hi, `${hitPct}%`, dx + dw - 6, stY + 33, 8, P.yellow, 'VT323', 'right');

    // Hit rate progress bar
    rect(ctx, dx + 5, stY + 48, dw - 10, 8, P.black);
    const hrFill = Math.round(((dw - 12) * hitPct) / 100);
    if (hrFill > 0) {
      rect(ctx, dx + 6, stY + 49, hrFill, 6, P.lime);
    }
    outlineRect(ctx, dx + 5, stY + 48, dw - 10, 8, P.lgray);

    // 5. BOTTOM EVENT LOG STRIP
    const ex = 4;
    const ey = 181;
    const ew = 332;
    const eh = 35;
    rect(ctx, ex, ey, ew, eh, P.navy);
    outlineRect(ctx, ex, ey, ew, eh, P.dgray);
    label(hi, lastEventLine, ex + 8, ey + 6, 8, lastEventColor, 'VT323', 'left');
    const stepStr =
      refIdx >= 0 ? `STEP ${refIdx + 1}/${refSeq.length}` : `STEP 0/${refSeq.length}`;
    label(
      hi,
      `${stepStr}  ·  LRU EVICTS OLDEST LAST-USED FRAME ON FAULT`,
      ex + 8,
      ey + 20,
      6,
      P.lgray,
      'VT323',
      'left'
    );
  }

  // Initialize both tabs (if reducedMotion, pre-step so static frames are immediately informative)
  resetScheduler(opts.reducedMotion ? 7 : 0);
  resetPaging(opts.reducedMotion ? 8 : 0);

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote: 'C OS kernel model · click tabs above to switch Scheduler / Paging',
    update(dt) {
      animTime += dt;

      for (const p of procs) {
        if (p.promotedFlash > 0) p.promotedFlash = Math.max(0, p.promotedFlash - dt);
      }

      if (highlightTimer > 0) {
        highlightTimer = Math.max(0, highlightTimer - dt);
      }
      if (diskPulse > 0 && diskPulse < 1) {
        diskPulse = Math.min(1, diskPulse + dt * 2.2 * Math.max(0.8, speed));
        if (diskPulse >= 1) diskPulse = 0;
      }

      if (playing) {
        const tickDur = activeTab === 'sched' ? 0.65 / speed : 0.85 / speed;
        simAccum += dt;
        tickPhase = Math.min(1, simAccum / tickDur);
        if (simAccum >= tickDur) {
          simAccum -= tickDur;
          if (activeTab === 'sched') {
            stepScheduler();
          } else {
            stepPaging();
          }
        }
      }
    },
    draw(pxCtx, hiCtx) {
      rect(pxCtx, 0, 0, LOW_W, LOW_H, P.black);
      drawHeader(pxCtx, hiCtx);
      if (activeTab === 'sched') {
        drawScheduler(pxCtx, hiCtx);
      } else {
        drawPaging(pxCtx, hiCtx);
      }
    },
    onPointer(evt, lx, ly) {
      if (evt.type === 'move') {
        if (hitRect(lx, ly, TAB_RECTS.sched)) hoverTab = 'sched';
        else if (hitRect(lx, ly, TAB_RECTS.paging)) hoverTab = 'paging';
        else hoverTab = null;
        stage.canvas.style.cursor = hoverTab ? 'pointer' : 'default';
      } else if (evt.type === 'leave') {
        hoverTab = null;
        stage.canvas.style.cursor = 'default';
      } else if (evt.type === 'click') {
        if (hitRect(lx, ly, TAB_RECTS.sched) && activeTab !== 'sched') {
          switchTab('sched');
        } else if (hitRect(lx, ly, TAB_RECTS.paging) && activeTab !== 'paging') {
          switchTab('paging');
        }
      }
    },
  });

  const controls = makePlaybackControls({
    root,
    initialPlaying: playing,
    onPlayToggle(p) {
      playing = p;
    },
    onStep() {
      if (activeTab === 'sched') {
        stepScheduler();
      } else {
        stepPaging();
      }
      stage.renderNow();
    },
    onReset() {
      if (activeTab === 'sched') {
        resetScheduler(opts.reducedMotion ? 7 : 0);
      } else {
        resetPaging(opts.reducedMotion ? 8 : 0);
      }
      stage.renderNow();
    },
    onSpeedChange(sp) {
      speed = sp;
    },
    extra: [
      {
        type: 'select',
        id: 'tab',
        label: 'TAB',
        value: activeTab,
        options: [
          { value: 'sched', label: 'Scheduler' },
          { value: 'paging', label: 'Paging (LRU)' },
        ],
        onChange(val) {
          switchTab(val === 'paging' ? 'paging' : 'sched');
        },
      },
      // Scheduler controls (children indices 5, 6, 7)
      {
        type: 'select',
        id: 'policy',
        label: 'POLICY',
        value: policy,
        options: [
          { value: 'FCFS', label: 'FCFS' },
          { value: 'SJF', label: 'SJF' },
          { value: 'RR', label: 'RR' },
          { value: 'AGING', label: 'AGING' },
        ],
        onChange(val) {
          if (val === 'FCFS' || val === 'SJF' || val === 'RR' || val === 'AGING') {
            policy = val;
            resetScheduler(opts.reducedMotion ? 7 : 0);
            stage.renderNow();
          }
        },
      },
      {
        type: 'slider',
        id: 'quantum',
        label: 'Q',
        min: 1,
        max: 6,
        value: quantum,
        onChange(val) {
          quantum = Math.max(1, Math.min(6, Math.round(val)));
          if (policy === 'RR') {
            quantumLeft = Math.min(quantumLeft, quantum);
          }
          stage.renderNow();
        },
      },
      {
        type: 'button',
        id: 'addProc',
        label: 'ADD PROC',
        onClick() {
          addProcess();
          stage.renderNow();
        },
      },
      // Paging controls (children indices 8, 9, 10)
      {
        type: 'slider',
        id: 'frames',
        label: 'FRAMES',
        min: 2,
        max: 6,
        value: frameCount,
        onChange(val) {
          frameCount = Math.max(2, Math.min(6, Math.round(val)));
          resetPaging(opts.reducedMotion ? 8 : 0);
          stage.renderNow();
        },
      },
      {
        type: 'button',
        id: 'nextRef',
        label: 'NEXT REF',
        onClick() {
          if (playing) {
            playing = false;
            controls.setPlaying(false);
          }
          stepPaging();
          stage.renderNow();
        },
      },
      {
        type: 'button',
        id: 'newSeq',
        label: 'NEW SEQ',
        onClick() {
          refSeq = generateNewSeq();
          resetPaging(opts.reducedMotion ? 6 : 0);
          stage.renderNow();
        },
      },
    ],
  });

  function syncControlVisibility(): void {
    const kids = controls.el.children;
    const isSched = activeTab === 'sched';
    for (let i = 5; i <= 7; i++) {
      const el = kids[i] as HTMLElement | undefined;
      if (el) el.style.display = isSched ? '' : 'none';
    }
    for (let i = 8; i <= 10; i++) {
      const el = kids[i] as HTMLElement | undefined;
      if (el) el.style.display = isSched ? 'none' : '';
    }
  }

  function switchTab(next: OsTab): void {
    activeTab = next;
    simAccum = 0;
    controls.setValue('tab', activeTab);
    syncControlVisibility();
    stage.renderNow();
  }

  syncControlVisibility();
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
