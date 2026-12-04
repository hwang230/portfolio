import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, line, outlineRect, px, rect } from '../engine/pixel';

const LOW_W = 340;
const LOW_H = 220;

type CpuMode = 'inorder' | 'ooo';
type ProgKey = 'dep' | 'indep' | 'mem' | 'branch';
type OpKind = 'ADD' | 'SUB' | 'ADDI' | 'XOR' | 'MUL' | 'LW' | 'SW' | 'BNE';
type CellCode = 'F' | 'D' | 'X' | 'M' | 'W' | '*' | '!';

interface InstrDef {
  op: OpKind;
  rd: string | null;
  rs1: string | null;
  rs2: string | null;
  imm?: number;
  memLine?: number;
  branchTarget?: number;
  shortOps: string;
}

const PROGRAMS: Record<ProgKey, readonly InstrDef[]> = {
  dep: [
    { op: 'LW', rd: 'x2', rs1: 'x1', rs2: null, memLine: 0, shortOps: 'x2,0(x1)' },
    { op: 'ADD', rd: 'x3', rs1: 'x2', rs2: 'x1', shortOps: 'x3,x2,x1' },
    { op: 'SUB', rd: 'x4', rs1: 'x3', rs2: 'x2', shortOps: 'x4,x3,x2' },
    { op: 'MUL', rd: 'x5', rs1: 'x4', rs2: 'x3', shortOps: 'x5,x4,x3' },
    { op: 'XOR', rd: 'x6', rs1: 'x5', rs2: 'x4', shortOps: 'x6,x5,x4' },
    { op: 'ADDI', rd: 'x1', rs1: 'x1', rs2: null, imm: 4, shortOps: 'x1,x1,4' },
    { op: 'SW', rd: null, rs1: 'x1', rs2: 'x6', memLine: 1, shortOps: 'x6,0(x1)' },
    { op: 'ADD', rd: 'x7', rs1: 'x6', rs2: 'x1', shortOps: 'x7,x6,x1' },
  ],
  indep: [
    { op: 'MUL', rd: 'x2', rs1: 'x1', rs2: 'x1', shortOps: 'x2,x1,x1' },
    { op: 'ADD', rd: 'x3', rs1: 'x8', rs2: 'x9', shortOps: 'x3,x8,x9' },
    { op: 'LW', rd: 'x4', rs1: 'x10', rs2: null, memLine: 0, shortOps: 'x4,0(x10)' },
    { op: 'SUB', rd: 'x5', rs1: 'x8', rs2: 'x9', shortOps: 'x5,x8,x9' },
    { op: 'XOR', rd: 'x6', rs1: 'x9', rs2: 'x1', shortOps: 'x6,x9,x1' },
    { op: 'MUL', rd: 'x7', rs1: 'x8', rs2: 'x9', shortOps: 'x7,x8,x9' },
    { op: 'ADDI', rd: 'x10', rs1: 'x10', rs2: null, imm: 4, shortOps: 'x10,+4' },
    { op: 'SW', rd: null, rs1: 'x10', rs2: 'x3', memLine: 2, shortOps: 'x3,4(x10)' },
  ],
  mem: [
    { op: 'LW', rd: 'x2', rs1: 'x1', rs2: null, memLine: 0, shortOps: 'x2,0(x1)' },
    { op: 'LW', rd: 'x3', rs1: 'x1', rs2: null, memLine: 1, shortOps: 'x3,16(x1)' },
    { op: 'ADD', rd: 'x4', rs1: 'x2', rs2: 'x3', shortOps: 'x4,x2,x3' },
    { op: 'SW', rd: null, rs1: 'x1', rs2: 'x4', memLine: 2, shortOps: 'x4,32(x1)' },
    { op: 'LW', rd: 'x5', rs1: 'x1', rs2: null, memLine: 3, shortOps: 'x5,48(x1)' },
    { op: 'SW', rd: null, rs1: 'x1', rs2: 'x5', memLine: 4, shortOps: 'x5,64(x1)' },
    { op: 'LW', rd: 'x6', rs1: 'x1', rs2: null, memLine: 5, shortOps: 'x6,80(x1)' },
    { op: 'XOR', rd: 'x7', rs1: 'x4', rs2: 'x6', shortOps: 'x7,x4,x6' },
  ],
  branch: [
    { op: 'ADDI', rd: 'x2', rs1: 'x2', rs2: null, imm: -1, shortOps: 'x2,x2,-1' },
    { op: 'ADD', rd: 'x3', rs1: 'x3', rs2: 'x2', shortOps: 'x3,x3,x2' },
    { op: 'LW', rd: 'x4', rs1: 'x1', rs2: null, memLine: 0, shortOps: 'x4,0(x1)' },
    { op: 'BNE', rd: null, rs1: 'x2', rs2: 'x0', branchTarget: 0, shortOps: 'x2,x0,L0' },
    { op: 'MUL', rd: 'x5', rs1: 'x3', rs2: 'x4', shortOps: 'x5,x3,x4' },
    { op: 'SW', rd: null, rs1: 'x1', rs2: 'x5', memLine: 1, shortOps: 'x5,0(x1)' },
    { op: 'ADDI', rd: 'x2', rs1: 'x0', rs2: null, imm: 3, shortOps: 'x2,x0,3' },
    { op: 'ADDI', rd: 'x1', rs1: 'x1', rs2: null, imm: 4, shortOps: 'x1,x1,4' },
  ],
};

interface CacheLine {
  valid: boolean;
  tag: number;
  dirty: boolean;
  lastUse: number;
}

interface CachePacket {
  from: 'DRAM' | 'L2' | 'L1D';
  to: 'L2' | 'L1D' | 'L1I' | 'DRAM';
  color: string;
  progress: number;
  speed: number;
  kind: 'refill' | 'wb';
}

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CACHE_BOXES: Record<'L1I' | 'L1D' | 'L2' | 'DRAM', BoxRect> = {
  L1I: { x: 264, y: 42, w: 68, h: 27 },
  L1D: { x: 264, y: 77, w: 68, h: 31 },
  L2: { x: 264, y: 125, w: 68, h: 31 },
  DRAM: { x: 264, y: 173, w: 68, h: 28 },
};

function hitBox(lx: number, ly: number, b: BoxRect): boolean {
  return lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h;
}

interface DynInstr {
  uid: number;
  pc: number;
  asm: InstrDef;
  memLine: number;
  branchTaken: boolean;
  memResolved: boolean;
  hist: Map<number, CellCode>;
}

interface PipeState {
  IF: DynInstr | null;
  ID: DynInstr | null;
  EX: DynInstr | null;
  MEM: DynInstr | null;
  WB: DynInstr | null;
}

interface RobEntry {
  robId: number;
  uid: number;
  asm: InstrDef;
  rdArch: string | null;
  dstPhys: number;
  oldPhys: number;
  state: 'WAIT' | 'EXEC' | 'DONE';
  val: number;
}

interface RsEntry {
  robId: number;
  uid: number;
  asm: InstrDef;
  dstPhys: number;
  src1Phys: number;
  src1Ready: boolean;
  src2Phys: number;
  src2Ready: boolean;
  memLine: number;
}

interface ExecUnitState {
  robId: number;
  uid: number;
  asm: InstrDef;
  dstPhys: number;
  remCycles: number;
  totalCycles: number;
  memLine: number;
  memChecked: boolean;
}

interface CdbBroadcast {
  unit: 'ALU' | 'MUL' | 'LSU';
  phys: number;
  op: OpKind;
  val: number;
  woke: number;
}

const factory: AnimFactory = (root, opts) => {
  let mode: CpuMode = 'inorder';
  let progKey: ProgKey = 'dep';
  let forwarding = true;
  let playing = !opts.reducedMotion;
  let speed = 1;

  let cycle = 0;
  let retired = 0;
  let nextUid = 1;
  let pc = 0;
  let branchCounter = 0;
  let memStride = 0;
  let simAccum = 0;
  let animTime = 0;
  let pulsePhase = 0;

  let hoverCache: 'L1I' | 'L1D' | 'L2' | null = null;

  // Cache hierarchy state
  let l1i: CacheLine[] = [];
  let l1d: CacheLine[] = [];
  let l2: CacheLine[] = [];
  let cacheHits = 0;
  let cacheMisses = 0;
  let l1iStatus = 'IDLE';
  let l1dStatus = 'IDLE';
  let l2Status = 'IDLE';
  let l1iFlash = 0;
  let l1dFlash = 0;
  let l2Flash = 0;
  let l1iFlashColor: string = P.orange;
  let l1dFlashColor: string = P.orange;
  let l2FlashColor: string = P.orange;
  let packets: CachePacket[] = [];

  // In-order state
  let pipe: PipeState = { IF: null, ID: null, EX: null, MEM: null, WB: null };
  let recentInstrs: DynInstr[] = [];
  let dCacheStall = 0;
  let iCacheStall = 0;
  let fwdExToEx: string | null = null;
  let fwdMemToEx: string | null = null;
  let statusLine = 'READY - STEP OR PLAY';
  let statusColor: string = P.lgray;
  let eventPill = 'OK';
  let eventPillColor: string = P.lgray;
  let flushFlash = 0;
  let stallActive = false;

  // Out-of-order state
  const ROB_SIZE = 8;
  let rob: Array<RobEntry | null> = [];
  let robHead = 0;
  let robTail = 0;
  let robCount = 0;
  let rat: Record<string, number> = {};
  let physReady: boolean[] = [];
  let freeList: number[] = [];
  let rsAlu: RsEntry[] = [];
  let rsMul: RsEntry[] = [];
  let rsLsu: RsEntry[] = [];
  let euAlu: ExecUnitState | null = null;
  let euMul: ExecUnitState | null = null;
  let euLsu: ExecUnitState | null = null;
  let cdbEvent: CdbBroadcast | null = null;
  let lastRenameText = 'IDLE';
  let oooICacheStall = 0;
  let commitFlash = 0;

  function makeEmptyLines(n: number): CacheLine[] {
    return Array.from({ length: n }, () => ({ valid: false, tag: -1, dirty: false, lastUse: 0 }));
  }

  function spawnPacket(
    from: CachePacket['from'],
    to: CachePacket['to'],
    color: string,
    kind: CachePacket['kind']
  ): void {
    packets.push({ from, to, color, progress: 0, speed: 1.9, kind });
  }

  function accessL2(tag: number, isWriteback: boolean): boolean {
    const idx = l2.findIndex((l) => l.valid && l.tag === tag);
    if (idx >= 0) {
      l2[idx].lastUse = cycle;
      if (isWriteback) l2[idx].dirty = true;
      l2Status = isWriteback ? 'WB HIT' : 'HIT';
      l2Flash = 0.28;
      l2FlashColor = isWriteback ? P.orange : P.lime;
      return true;
    }
    // L2 miss -> pick victim
    let victim = l2.findIndex((l) => !l.valid);
    if (victim < 0) {
      victim = 0;
      for (let i = 1; i < l2.length; i++) {
        if (l2[i].lastUse < l2[victim].lastUse) victim = i;
      }
      if (l2[victim].dirty) {
        spawnPacket('L2', 'DRAM', P.pink, 'wb');
      }
    }
    l2[victim] = { valid: true, tag, dirty: isWriteback, lastUse: cycle };
    l2Status = isWriteback ? 'WB ALLOC' : 'MISS';
    l2Flash = 0.45;
    l2FlashColor = P.red;
    if (!isWriteback) {
      spawnPacket('DRAM', 'L2', P.blue, 'refill');
    }
    return false;
  }

  function accessL1I(tag: number): number {
    const idx = l1i.findIndex((l) => l.valid && l.tag === tag);
    if (idx >= 0) {
      l1i[idx].lastUse = cycle;
      cacheHits++;
      l1iStatus = 'HIT';
      l1iFlash = 0.2;
      l1iFlashColor = P.lime;
      return 0;
    }
    cacheMisses++;
    let victim = l1i.findIndex((l) => !l.valid);
    if (victim < 0) {
      victim = 0;
      for (let i = 1; i < l1i.length; i++) {
        if (l1i[i].lastUse < l1i[victim].lastUse) victim = i;
      }
    }
    const l2Hit = accessL2(tag + 100, false);
    l1i[victim] = { valid: true, tag, dirty: false, lastUse: cycle };
    l1iStatus = l2Hit ? 'MISS L2' : 'MISS MEM';
    l1iFlash = 0.5;
    l1iFlashColor = P.red;
    spawnPacket('L2', 'L1I', P.yellow, 'refill');
    return l2Hit ? 2 : 3;
  }

  function accessL1D(tag: number, isStore: boolean): number {
    const idx = l1d.findIndex((l) => l.valid && l.tag === tag);
    if (idx >= 0) {
      l1d[idx].lastUse = cycle;
      if (isStore) l1d[idx].dirty = true;
      cacheHits++;
      l1dStatus = isStore ? 'HIT(D)' : 'HIT';
      l1dFlash = 0.25;
      l1dFlashColor = P.lime;
      return 0;
    }
    cacheMisses++;
    let victim = l1d.findIndex((l) => !l.valid);
    if (victim < 0) {
      victim = 0;
      for (let i = 1; i < l1d.length; i++) {
        if (l1d[i].lastUse < l1d[victim].lastUse) victim = i;
      }
      if (l1d[victim].dirty) {
        spawnPacket('L1D', 'L2', P.orange, 'wb');
        accessL2(l1d[victim].tag, true);
      }
    }
    const l2Hit = accessL2(tag, false);
    l1d[victim] = { valid: true, tag, dirty: isStore, lastUse: cycle };
    l1dStatus = l2Hit ? 'MISS L2' : 'MISS MEM';
    l1dFlash = 0.55;
    l1dFlashColor = P.red;
    spawnPacket('L2', 'L1D', P.yellow, 'refill');
    return l2Hit ? 2 : 4;
  }

  function flushCacheLevel(target: 'L1I' | 'L1D' | 'L2' | 'L1_BOTH'): void {
    if (target === 'L1I' || target === 'L1_BOTH') {
      l1i = makeEmptyLines(4);
      l1iStatus = 'FLUSHED';
      l1iFlash = 0.65;
      l1iFlashColor = P.orange;
    }
    if (target === 'L1D' || target === 'L1_BOTH') {
      let hadDirty = false;
      for (const lineItem of l1d) {
        if (lineItem.valid && lineItem.dirty) {
          hadDirty = true;
          accessL2(lineItem.tag, true);
        }
      }
      if (hadDirty) {
        spawnPacket('L1D', 'L2', P.orange, 'wb');
      }
      l1d = makeEmptyLines(4);
      l1dStatus = hadDirty ? 'WB+FLUSH' : 'FLUSHED';
      l1dFlash = 0.65;
      l1dFlashColor = P.orange;
    }
    if (target === 'L2') {
      let hadDirty = false;
      for (const lineItem of l2) {
        if (lineItem.valid && lineItem.dirty) hadDirty = true;
      }
      if (hadDirty) {
        spawnPacket('L2', 'DRAM', P.pink, 'wb');
      }
      l2 = makeEmptyLines(6);
      l2Status = hadDirty ? 'WB+FLUSH' : 'FLUSHED';
      l2Flash = 0.65;
      l2FlashColor = P.orange;
    }
    statusLine =
      target === 'L1_BOTH'
        ? 'FLUSHED L1 I$ + D$ -> NEXT ACCESS MISSES'
        : `FLUSHED ${target} -> FORCING UPCOMING MISSES`;
    statusColor = P.orange;
    eventPill = 'FLUSH$';
    eventPillColor = P.orange;
  }

  function createDynInstr(programIndex: number): DynInstr {
    const prog = PROGRAMS[progKey];
    const asm = prog[programIndex];
    let taken = false;
    if (asm.op === 'BNE') {
      branchCounter++;
      taken = branchCounter % 3 !== 0; // taken 2 of 3 loop iterations
    }
    let lineTag = asm.memLine ?? 0;
    if (progKey === 'mem' && (asm.op === 'LW' || asm.op === 'SW')) {
      lineTag = (lineTag + memStride) % 8;
      if (programIndex === 7) memStride++;
    } else if (asm.op === 'LW' || asm.op === 'SW') {
      lineTag = (lineTag + Math.floor(nextUid / 16)) % 6;
    }
    return {
      uid: nextUid++,
      pc: programIndex,
      asm,
      memLine: lineTag,
      branchTaken: taken,
      memResolved: false,
      hist: new Map(),
    };
  }

  function resetSim(preStep = 0): void {
    cycle = 0;
    retired = 0;
    nextUid = 1;
    pc = 0;
    branchCounter = 0;
    memStride = 0;
    simAccum = 0;
    pulsePhase = 0;

    l1i = makeEmptyLines(4);
    l1d = makeEmptyLines(4);
    l2 = makeEmptyLines(6);
    cacheHits = 0;
    cacheMisses = 0;
    l1iStatus = 'COLD';
    l1dStatus = 'COLD';
    l2Status = 'COLD';
    l1iFlash = 0;
    l1dFlash = 0;
    l2Flash = 0;
    packets = [];

    pipe = { IF: null, ID: null, EX: null, MEM: null, WB: null };
    recentInstrs = [];
    dCacheStall = 0;
    iCacheStall = 0;
    fwdExToEx = null;
    fwdMemToEx = null;
    statusLine = 'READY - CLICK CACHES TO FLUSH';
    statusColor = P.lgray;
    eventPill = 'OK';
    eventPillColor = P.lgray;
    flushFlash = 0;
    stallActive = false;

    // Reset OoO
    rob = Array.from({ length: ROB_SIZE }, () => null);
    robHead = 0;
    robTail = 0;
    robCount = 0;
    rat = {
      x1: 1,
      x2: 2,
      x3: 3,
      x4: 4,
      x5: 5,
      x6: 6,
      x7: 7,
      x8: 8,
      x9: 9,
      x10: 10,
    };
    physReady = Array.from({ length: 18 }, (_, i) => i <= 10);
    freeList = [11, 12, 13, 14, 15, 16, 17];
    rsAlu = [];
    rsMul = [];
    rsLsu = [];
    euAlu = null;
    euMul = null;
    euLsu = null;
    cdbEvent = null;
    lastRenameText = 'READY';
    oooICacheStall = 0;
    commitFlash = 0;

    for (let i = 0; i < preStep; i++) {
      stepCycle();
    }
  }

  function usesReg(instr: DynInstr, reg: string | null): boolean {
    if (!reg || reg === 'x0') return false;
    return instr.asm.rs1 === reg || instr.asm.rs2 === reg;
  }

  function stepInOrder(): void {
    cycle++;
    pulsePhase = 0;
    fwdExToEx = null;
    fwdMemToEx = null;
    stallActive = false;
    eventPill = 'FLOW';
    eventPillColor = P.lime;

    // Retire previous WB entry at clock edge
    if (pipe.WB) {
      retired++;
      pipe.WB = null;
    }

    // Check if MEM is holding an unresolved memory op or stalled on D$
    if (pipe.MEM && (pipe.MEM.asm.op === 'LW' || pipe.MEM.asm.op === 'SW')) {
      if (!pipe.MEM.memResolved) {
        const missCycles = accessL1D(pipe.MEM.memLine, pipe.MEM.asm.op === 'SW');
        pipe.MEM.memResolved = true;
        if (missCycles > 0) {
          dCacheStall = missCycles;
        }
      }
    }

    if (dCacheStall > 0) {
      dCacheStall--;
      stallActive = true;
      statusLine = `L1D MISS -> REFILLING (${dCacheStall + 1} CYC LEFT)`;
      statusColor = P.red;
      eventPill = 'D$MISS';
      eventPillColor = P.red;
      if (pipe.MEM) pipe.MEM.hist.set(cycle, 'M');
      if (pipe.EX) pipe.EX.hist.set(cycle, '*');
      if (pipe.ID) pipe.ID.hist.set(cycle, '*');
      if (pipe.IF) pipe.IF.hist.set(cycle, '*');
      return;
    }

    // Advance MEM -> WB
    pipe.WB = pipe.MEM;
    pipe.MEM = null;

    // Check branch resolution in EX
    if (pipe.EX && pipe.EX.asm.op === 'BNE' && pipe.EX.branchTaken) {
      const targetPc = pipe.EX.asm.branchTarget ?? 0;
      if (pipe.ID) pipe.ID.hist.set(cycle, '!');
      if (pipe.IF) pipe.IF.hist.set(cycle, '!');
      pipe.ID = null;
      pipe.IF = null;
      iCacheStall = 0;
      pipe.MEM = pipe.EX;
      pipe.EX = null;
      pc = targetPc;
      flushFlash = 0.65;
      statusLine = `BNE TAKEN -> FLUSH IF/ID, PC -> L${targetPc}`;
      statusColor = P.red;
      eventPill = 'FLUSH!';
      eventPillColor = P.red;

      if (pipe.WB) pipe.WB.hist.set(cycle, 'W');
      if (pipe.MEM) pipe.MEM.hist.set(cycle, 'M');
      return;
    }

    // Advance EX -> MEM
    pipe.MEM = pipe.EX;
    pipe.EX = null;

    // Hazard detection for ID -> EX against pipe.MEM (prev EX) and pipe.WB (prev MEM)
    let idStalled = false;
    if (pipe.ID) {
      const memRd = pipe.MEM?.asm.rd ?? null;
      const wbRd = pipe.WB?.asm.rd ?? null;
      const depMem = usesReg(pipe.ID, memRd);
      const depWb = usesReg(pipe.ID, wbRd);

      if (forwarding) {
        if (depMem && pipe.MEM?.asm.op === 'LW') {
          idStalled = true;
          stallActive = true;
          statusLine = `LOAD-USE RAW (${memRd}): 1 BUBBLE STALL`;
          statusColor = P.orange;
          eventPill = 'STALL';
          eventPillColor = P.orange;
        } else {
          if (depMem && memRd) {
            fwdExToEx = memRd;
            statusLine = `RAW (${memRd}): FWD EX->EX (0 STALL)`;
            statusColor = P.lime;
            eventPill = 'FWD';
            eventPillColor = P.lime;
          }
          if (depWb && wbRd && wbRd !== memRd) {
            fwdMemToEx = wbRd;
            if (!fwdExToEx) {
              statusLine = `RAW (${wbRd}): FWD MEM->EX (0 STALL)`;
              statusColor = P.yellow;
              eventPill = 'FWD';
              eventPillColor = P.yellow;
            }
          }
        }
      } else {
        if ((depMem && memRd) || (depWb && wbRd)) {
          const hazardReg = depMem && memRd ? memRd : wbRd;
          idStalled = true;
          stallActive = true;
          statusLine = `RAW (${hazardReg}): STALL UNTIL WB (FWD OFF)`;
          statusColor = P.orange;
          eventPill = 'STALL';
          eventPillColor = P.orange;
        }
      }
    }

    if (!idStalled) {
      pipe.EX = pipe.ID;
      pipe.ID = null;

      // Advance IF -> ID if I$ is not stalled
      if (iCacheStall > 0) {
        iCacheStall--;
        stallActive = true;
        statusLine = `L1I MISS -> FETCH REFILL (${iCacheStall + 1} CYC)`;
        statusColor = P.red;
        eventPill = 'I$MISS';
        eventPillColor = P.red;
      } else {
        pipe.ID = pipe.IF;
        pipe.IF = null;
      }

      // Fetch new instruction into IF
      if (!pipe.IF) {
        const prog = PROGRAMS[progKey];
        const instr = createDynInstr(pc);
        const iLine = Math.floor(pc / 2);
        const iMiss = accessL1I(iLine);
        if (iMiss > 0) {
          iCacheStall = iMiss;
          statusLine = `L1I MISS ON PC:${pc * 4} -> FETCHING`;
          statusColor = P.red;
          eventPill = 'I$MISS';
          eventPillColor = P.red;
        }
        pipe.IF = instr;
        recentInstrs.push(instr);
        if (recentInstrs.length > 9) {
          recentInstrs.shift();
        }
        pc = (pc + 1) % prog.length;
      }
    }

    if (!stallActive && !fwdExToEx && !fwdMemToEx && statusColor !== P.red) {
      if (pipe.EX) {
        statusLine = `EXEC #${pipe.EX.uid} ${pipe.EX.asm.op} ${pipe.EX.asm.shortOps}`;
        statusColor = P.lgray;
      } else {
        statusLine = 'FILLING PIPELINE...';
        statusColor = P.lgray;
      }
    }

    // Record diagram cells for this cycle
    if (pipe.WB) pipe.WB.hist.set(cycle, 'W');
    if (pipe.MEM) pipe.MEM.hist.set(cycle, 'M');
    if (pipe.EX) pipe.EX.hist.set(cycle, 'X');
    if (pipe.ID) pipe.ID.hist.set(cycle, idStalled ? '*' : 'D');
    if (pipe.IF) {
      pipe.IF.hist.set(cycle, idStalled || iCacheStall > 0 ? '*' : 'F');
    }
  }

  function stepOoO(): void {
    cycle++;
    pulsePhase = 0;
    cdbEvent = null;
    eventPill = 'OoO';
    eventPillColor = P.blue;

    // 1. In-order ROB commit (up to 2 per cycle)
    let committedThisCycle = 0;
    for (let c = 0; c < 2; c++) {
      if (robCount === 0) break;
      const headEntry = rob[robHead];
      if (!headEntry || headEntry.state !== 'DONE') break;
      if (headEntry.oldPhys > 0) {
        freeList.push(headEntry.oldPhys);
      }
      rob[robHead] = null;
      robHead = (robHead + 1) % ROB_SIZE;
      robCount--;
      retired++;
      committedThisCycle++;
      commitFlash = 0.45;
    }

    // 2. CDB Broadcast from any completed Exec Unit
    const tryBroadcast = (
      unitKind: 'ALU' | 'MUL' | 'LSU',
      unit: ExecUnitState | null
    ): boolean => {
      if (!unit || unit.remCycles > 0) return false;
      const robSlot = rob[unit.robId];
      let woke = 0;
      if (unit.dstPhys > 0) {
        physReady[unit.dstPhys] = true;
        const wakeQueue = (q: RsEntry[]) => {
          for (const e of q) {
            if (e.src1Phys === unit.dstPhys && !e.src1Ready) {
              e.src1Ready = true;
              woke++;
            }
            if (e.src2Phys === unit.dstPhys && !e.src2Ready) {
              e.src2Ready = true;
              woke++;
            }
          }
        };
        wakeQueue(rsAlu);
        wakeQueue(rsMul);
        wakeQueue(rsLsu);
      }
      if (robSlot) {
        robSlot.state = 'DONE';
        robSlot.val = (unit.uid * 13 + cycle) & 0xff;
      }
      cdbEvent = {
        unit: unitKind,
        phys: unit.dstPhys,
        op: unit.asm.op,
        val: (unit.uid * 13 + cycle) & 0xff,
        woke,
      };
      eventPill = 'CDB';
      eventPillColor = P.yellow;
      return true;
    };

    // Prioritize MUL / LSU then ALU for CDB slot (allow up to 2 if both done so throughput stays high)
    let broadcasts = 0;
    if (euMul && euMul.remCycles === 0 && tryBroadcast('MUL', euMul)) {
      euMul = null;
      broadcasts++;
    }
    if (euLsu && euLsu.remCycles === 0 && broadcasts < 2 && tryBroadcast('LSU', euLsu)) {
      euLsu = null;
      broadcasts++;
    }
    if (euAlu && euAlu.remCycles === 0 && broadcasts < 2 && tryBroadcast('ALU', euAlu)) {
      euAlu = null;
    }

    // 3. Advance running Exec Units
    if (euAlu && euAlu.remCycles > 0) euAlu.remCycles--;
    if (euMul && euMul.remCycles > 0) euMul.remCycles--;
    if (euLsu) {
      if (!euLsu.memChecked) {
        const miss = accessL1D(euLsu.memLine, euLsu.asm.op === 'SW');
        euLsu.memChecked = true;
        if (miss > 0) {
          euLsu.remCycles = miss;
          euLsu.totalCycles = miss;
          eventPill = 'D$MISS';
          eventPillColor = P.red;
        }
      }
      if (euLsu.remCycles > 0) euLsu.remCycles--;
    }

    // 4. Out-of-order Issue from Reservation Stations -> Free Exec Units
    const issueFrom = (q: RsEntry[], totalCycles: number): ExecUnitState | null => {
      const idx = q.findIndex((e) => e.src1Ready && e.src2Ready);
      if (idx < 0) return null;
      const [entry] = q.splice(idx, 1);
      const robSlot = rob[entry.robId];
      if (robSlot) robSlot.state = 'EXEC';
      return {
        robId: entry.robId,
        uid: entry.uid,
        asm: entry.asm,
        dstPhys: entry.dstPhys,
        remCycles: totalCycles,
        totalCycles,
        memLine: entry.memLine,
        memChecked: false,
      };
    };

    if (!euAlu) euAlu = issueFrom(rsAlu, 1);
    if (!euMul) euMul = issueFrom(rsMul, 3);
    if (!euLsu) euLsu = issueFrom(rsLsu, 1);

    // 5. Fetch & Rename (2-wide)
    if (oooICacheStall > 0) {
      oooICacheStall--;
      lastRenameText = `I$ MISS (${oooICacheStall + 1})`;
      eventPill = 'I$MISS';
      eventPillColor = P.red;
    } else {
      const prog = PROGRAMS[progKey];
      for (let f = 0; f < 2; f++) {
        if (robCount >= ROB_SIZE) {
          if (f === 0) lastRenameText = 'ROB FULL';
          break;
        }
        const asm = prog[pc];
        const targetQ = asm.op === 'MUL' ? rsMul : asm.op === 'LW' || asm.op === 'SW' ? rsLsu : rsAlu;
        if (targetQ.length >= 3) {
          if (f === 0) lastRenameText = 'RS FULL';
          break;
        }
        const needsPhys = asm.rd !== null && asm.rd !== 'x0';
        if (needsPhys && freeList.length === 0) {
          if (f === 0) lastRenameText = 'NO FREE REG';
          break;
        }

        const iMiss = accessL1I(Math.floor(pc / 2));
        if (iMiss > 0) {
          oooICacheStall = iMiss - 1;
          lastRenameText = 'I$ REFILL';
          eventPill = 'I$MISS';
          eventPillColor = P.red;
          break;
        }

        const dyn = createDynInstr(pc);
        const s1Phys = asm.rs1 && asm.rs1 !== 'x0' ? rat[asm.rs1] ?? 0 : 0;
        const s2Phys = asm.rs2 && asm.rs2 !== 'x0' ? rat[asm.rs2] ?? 0 : 0;
        const s1Ready = s1Phys === 0 || physReady[s1Phys];
        const s2Ready = s2Phys === 0 || physReady[s2Phys];

        let dstPhys = 0;
        let oldPhys = 0;
        if (needsPhys && asm.rd) {
          dstPhys = freeList.shift()!;
          oldPhys = rat[asm.rd] ?? 0;
          rat[asm.rd] = dstPhys;
          physReady[dstPhys] = false;
          lastRenameText = `${asm.op} ${asm.rd}->p${dstPhys}`;
        } else {
          lastRenameText = `${asm.op} ${asm.shortOps}`;
        }

        const robId = robTail;
        rob[robId] = {
          robId,
          uid: dyn.uid,
          asm,
          rdArch: asm.rd,
          dstPhys,
          oldPhys,
          state: 'WAIT',
          val: 0,
        };
        robTail = (robTail + 1) % ROB_SIZE;
        robCount++;

        targetQ.push({
          robId,
          uid: dyn.uid,
          asm,
          dstPhys,
          src1Phys: s1Phys,
          src1Ready: s1Ready,
          src2Phys: s2Phys,
          src2Ready: s2Ready,
          memLine: dyn.memLine,
        });

        if (asm.op === 'BNE' && dyn.branchTaken) {
          pc = asm.branchTarget ?? 0;
          flushFlash = 0.35;
          break;
        } else {
          pc = (pc + 1) % prog.length;
        }
      }
    }

    if (committedThisCycle > 0 && !cdbEvent) {
      eventPill = `RET+${committedThisCycle}`;
      eventPillColor = P.lime;
    }
  }

  function stepCycle(): void {
    if (mode === 'inorder') {
      stepInOrder();
    } else {
      stepOoO();
    }
  }

  function cellColor(code: CellCode): { bg: string; fg: string } {
    switch (code) {
      case 'F':
        return { bg: P.blue, fg: P.black };
      case 'D':
        return { bg: P.lavender, fg: P.white };
      case 'X':
        return { bg: P.orange, fg: P.black };
      case 'M':
        return { bg: P.plum, fg: P.white };
      case 'W':
        return { bg: P.green, fg: P.white };
      case '*':
        return { bg: P.brown, fg: P.yellow };
      case '!':
        return { bg: P.red, fg: P.white };
    }
  }

  function drawCachePanel(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // Outer container
    rect(ctx, 259, 20, 78, 197, P.black);
    outlineRect(ctx, 259, 20, 78, 197, P.lavender);
    rect(ctx, 260, 21, 76, 11, P.navy);
    label(hi, 'CACHE HIER', 298, 23, 7, P.peach, 'VT323', 'center');
    label(hi, 'CLICK=FLUSH', 298, 33, 6, P.lgray, 'VT323', 'center');

    // Bus wires connecting DRAM <-> L2 <-> L1D and L2 <-> L1I
    const cx = 298;
    // DRAM <-> L2
    line(ctx, cx - 2, 156, cx - 2, 173, P.dgray);
    line(ctx, cx + 2, 156, cx + 2, 173, P.dgray);
    // L2 <-> L1D
    line(ctx, cx - 2, 108, cx - 2, 125, P.dgray);
    line(ctx, cx + 2, 108, cx + 2, 125, P.dgray);
    // L2 <-> L1I side channel on right
    line(ctx, 334, 55, 334, 140, P.dgray);
    line(ctx, 332, 55, 334, 55, P.dgray);
    line(ctx, 332, 140, 334, 140, P.dgray);

    // Helper to draw a cache box
    const drawCacheBox = (
      id: 'L1I' | 'L1D' | 'L2',
      title: string,
      lines: CacheLine[],
      status: string,
      flash: number,
      flashCol: string,
      validColor: string
    ) => {
      const b = CACHE_BOXES[id];
      const hovered = hoverCache === id;
      rect(ctx, b.x, b.y, b.w, b.h, flash > 0 ? P.navy : P.black);
      const borderCol = flash > 0 ? flashCol : hovered ? P.yellow : P.blue;
      outlineRect(ctx, b.x, b.y, b.w, b.h, borderCol);
      label(hi, title, b.x + 3, b.y + 2, 7, hovered ? P.yellow : P.white, 'VT323', 'left');
      label(
        hi,
        status,
        b.x + b.w - 3,
        b.y + 2,
        6,
        status.includes('MISS') ? P.red : status.includes('FLUSH') || status.includes('WB') ? P.orange : P.lime,
        'VT323',
        'right'
      );

      // Draw cache line indicator cells
      const n = lines.length;
      const slotW = Math.floor((b.w - 8 - (n - 1) * 2) / n);
      const sy = b.y + b.h - 10;
      for (let i = 0; i < n; i++) {
        const sx = b.x + 4 + i * (slotW + 2);
        const ln = lines[i];
        const col = !ln.valid ? P.dgray : ln.dirty ? P.orange : validColor;
        rect(ctx, sx, sy, slotW, 6, col);
        if (ln.valid && ln.dirty) {
          px(ctx, sx + slotW - 2, sy + 1, P.yellow);
        }
      }
    };

    drawCacheBox('L1I', 'L1 I$', l1i, l1iStatus, l1iFlash, l1iFlashColor, P.blue);
    drawCacheBox('L1D', 'L1 D$', l1d, l1dStatus, l1dFlash, l1dFlashColor, P.lime);
    drawCacheBox('L2', 'L2$', l2, l2Status, l2Flash, l2FlashColor, P.lavender);

    // DRAM Box
    const db = CACHE_BOXES.DRAM;
    rect(ctx, db.x, db.y, db.w, db.h, P.navy);
    outlineRect(ctx, db.x, db.y, db.w, db.h, P.dgray);
    label(hi, 'DRAM', db.x + 4, db.y + 2, 7, P.lgray, 'VT323', 'left');
    label(hi, 'MAIN', db.x + db.w - 3, db.y + 2, 6, P.lavender, 'VT323', 'right');
    for (let chip = 0; chip < 4; chip++) {
      const chx = db.x + 6 + chip * 15;
      rect(ctx, chx, db.y + 13, 11, 10, P.black);
      outlineRect(ctx, chx, db.y + 13, 11, 10, P.dgray);
      px(ctx, chx + 2, db.y + 15, P.green);
      px(ctx, chx + 2, db.y + 24, P.lgray);
      px(ctx, chx + 8, db.y + 24, P.lgray);
    }

    // Animated refill / writeback packets
    for (const pkt of packets) {
      let x = cx;
      let y = 140;
      const p = Math.min(1, Math.max(0, pkt.progress));
      if (pkt.from === 'DRAM' && pkt.to === 'L2') {
        x = cx - 2;
        y = 173 - p * 17;
      } else if (pkt.from === 'L2' && pkt.to === 'DRAM') {
        x = cx + 2;
        y = 156 + p * 17;
      } else if (pkt.from === 'L2' && pkt.to === 'L1D') {
        x = cx - 2;
        y = 125 - p * 17;
      } else if (pkt.from === 'L1D' && pkt.to === 'L2') {
        x = cx + 2;
        y = 108 + p * 17;
      } else if (pkt.from === 'L2' && pkt.to === 'L1I') {
        x = 333;
        y = 140 - p * 85;
      }
      rect(ctx, x - 2, y - 2, 5, 4, pkt.color);
      px(ctx, x, y, P.white);
    }

    // Bottom hit/miss totals
    const total = cacheHits + cacheMisses;
    const rate = total > 0 ? Math.round((cacheHits / total) * 100) : 100;
    label(hi, `H:${cacheHits} M:${cacheMisses} ${rate}%`, 298, 205, 6, P.lgray, 'VT323', 'center');
  }

  function drawInOrder(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    const stages: Array<{
      key: keyof PipeState;
      title: string;
      col: string;
      x: number;
    }> = [
      { key: 'IF', title: 'IF', col: P.blue, x: 6 },
      { key: 'ID', title: 'ID', col: P.lavender, x: 57 },
      { key: 'EX', title: 'EX', col: P.orange, x: 108 },
      { key: 'MEM', title: 'MEM', col: P.plum, x: 159 },
      { key: 'WB', title: 'WB', col: P.green, x: 210 },
    ];
    const boxY = 33;
    const boxW = 43;
    const boxH = 44;

    // Datapath wires between stages
    for (let i = 0; i < 4; i++) {
      const wx0 = stages[i].x + boxW;
      const wx1 = stages[i + 1].x - 1;
      const wy = boxY + 23;
      line(ctx, wx0, wy, wx1, wy, P.dgray);
      line(ctx, wx0, wy + 1, wx1, wy + 1, P.dgray);
      if (!stallActive && flushFlash <= 0) {
        const pxPos = wx0 + Math.floor(pulsePhase * (wx1 - wx0));
        rect(ctx, pxPos, wy - 1, 2, 4, stages[i].col);
      } else if (flushFlash > 0 && i < 2) {
        px(ctx, wx0 + 3, wy, P.red);
        px(ctx, wx0 + 4, wy, P.red);
      }
    }

    // Wire from MEM right side toward L1 D$
    if (pipe.MEM && (pipe.MEM.asm.op === 'LW' || pipe.MEM.asm.op === 'SW')) {
      line(ctx, 202, 77, 202, 86, P.plum);
      line(ctx, 202, 86, 263, 86, P.plum);
      const pulseX = 202 + Math.floor(((animTime * 60) % 60));
      rect(ctx, pulseX, 85, 3, 3, dCacheStall > 0 ? P.red : P.yellow);
    }

    // Forwarding arch EX->EX (top)
    if (fwdExToEx) {
      const xStart = stages[3].x + 12; // MEM input (just came from EX)
      const xEnd = stages[2].x + 21; // EX top
      line(ctx, xStart, boxY, xStart, 28, P.lime);
      line(ctx, xStart, 28, xEnd, 28, P.lime);
      line(ctx, xEnd, 28, xEnd, boxY - 1, P.lime);
      // Arrowhead pointing down into EX
      px(ctx, xEnd - 1, boxY - 2, P.lime);
      px(ctx, xEnd + 1, boxY - 2, P.lime);
      label(hi, `FWD EX->EX (${fwdExToEx})`, 148, 19, 6, P.lime, 'VT323', 'center');
    }

    // Forwarding arch MEM->EX (bottom)
    if (fwdMemToEx) {
      const xStart = stages[4].x + 12; // WB (just came from MEM)
      const xEnd = stages[2].x + 21; // EX bottom
      const yArch = 86;
      line(ctx, xStart, boxY + boxH, xStart, yArch, P.yellow);
      line(ctx, xStart, yArch, xEnd, yArch, P.yellow);
      line(ctx, xEnd, yArch, xEnd, boxY + boxH + 1, P.yellow);
      px(ctx, xEnd - 1, boxY + boxH + 2, P.yellow);
      px(ctx, xEnd + 1, boxY + boxH + 2, P.yellow);
      label(hi, `FWD MEM->EX (${fwdMemToEx})`, 175, 78, 6, P.yellow, 'VT323', 'center');
    }

    // Draw 5 Stage Boxes
    for (const st of stages) {
      const entry = pipe[st.key];
      const isFlushedStage = flushFlash > 0 && (st.key === 'IF' || st.key === 'ID');
      const isMemMiss = st.key === 'MEM' && dCacheStall > 0;
      const isIfMiss = st.key === 'IF' && iCacheStall > 0;
      const isIdStall = st.key === 'ID' && stallActive && !dCacheStall && !iCacheStall;

      rect(ctx, st.x, boxY, boxW, boxH, isFlushedStage ? P.plum : P.black);
      const borderCol = isFlushedStage
        ? P.red
        : isMemMiss || isIfMiss
          ? P.red
          : isIdStall
            ? P.orange
            : entry
              ? st.col
              : P.dgray;
      outlineRect(ctx, st.x, boxY, boxW, boxH, borderCol);

      // Header
      rect(ctx, st.x + 1, boxY + 1, boxW - 2, 10, entry || isFlushedStage ? st.col : P.navy);
      label(hi, st.title, st.x + boxW / 2, boxY + 2, 7, P.white, 'VT323', 'center');

      if (isFlushedStage) {
        label(hi, 'FLUSH!', st.x + boxW / 2, boxY + 17, 7, P.red, 'VT323', 'center');
        label(hi, 'SQUASH', st.x + boxW / 2, boxY + 29, 6, P.peach, 'VT323', 'center');
      } else if (entry) {
        label(
          hi,
          `#${entry.uid} ${entry.asm.op}`,
          st.x + boxW / 2,
          boxY + 14,
          7,
          P.white,
          'VT323',
          'center'
        );
        label(hi, entry.asm.shortOps, st.x + boxW / 2, boxY + 24, 6, P.lgray, 'VT323', 'center');
        let tag = '';
        let tagCol: string = P.lgray;
        if (isMemMiss) {
          tag = `MISS ${dCacheStall + 1}`;
          tagCol = P.red;
        } else if (isIfMiss) {
          tag = `I$ ${iCacheStall + 1}`;
          tagCol = P.red;
        } else if (isIdStall) {
          tag = 'STALL';
          tagCol = P.orange;
        } else if (st.key === 'EX' && entry.asm.op === 'BNE') {
          tag = entry.branchTaken ? 'TAKEN' : 'NT';
          tagCol = entry.branchTaken ? P.red : P.lime;
        } else if (st.key === 'WB' && entry.asm.rd) {
          tag = `WR ${entry.asm.rd}`;
          tagCol = P.lime;
        } else if (st.key === 'MEM' && (entry.asm.op === 'LW' || entry.asm.op === 'SW')) {
          tag = `L${entry.memLine}`;
          tagCol = P.peach;
        }
        if (tag) {
          label(hi, tag, st.x + boxW / 2, boxY + 34, 6, tagCol, 'VT323', 'center');
        }
      } else {
        label(hi, 'BUBBLE', st.x + boxW / 2, boxY + 21, 6, P.dgray, 'VT323', 'center');
      }
    }

    // Status Banner
    rect(ctx, 6, 89, 247, 11, P.navy);
    outlineRect(ctx, 6, 89, 247, 11, P.dgray);
    label(hi, statusLine, 10, 91, 7, statusColor, 'VT323', 'left');

    // Pipeline Diagram Table (cycle x instr)
    const tblX = 6;
    const tblY = 104;
    const tblW = 247;
    const tblH = 113;
    rect(ctx, tblX, tblY, tblW, tblH, P.black);
    outlineRect(ctx, tblX, tblY, tblW, tblH, P.dgray);
    rect(ctx, tblX + 1, tblY + 1, tblW - 2, 11, P.navy);

    label(hi, 'INSTR', tblX + 4, tblY + 2, 7, P.peach, 'VT323', 'left');

    const numCols = 11;
    const colW = 14;
    const gridX = tblX + 91;
    const endCyc = Math.max(numCols, cycle);
    const startCyc = endCyc - numCols + 1;

    for (let c = 0; c < numCols; c++) {
      const cycNum = startCyc + c;
      const cx = gridX + c * colW;
      const isCur = cycNum === cycle && cycle > 0;
      if (isCur) {
        rect(ctx, cx, tblY + 1, colW - 1, 11, P.plum);
      }
      label(
        hi,
        String(cycNum % 100),
        cx + Math.floor(colW / 2),
        tblY + 2,
        6,
        isCur ? P.yellow : P.lgray,
        'VT323',
        'center'
      );
    }

    // Rows: latest 8 instructions
    const visible = recentInstrs.slice(-8);
    for (let r = 0; r < visible.length; r++) {
      const ins = visible[r];
      const ry = tblY + 14 + r * 11;
      if (r % 2 === 1) {
        dither(ctx, tblX + 1, ry, tblW - 2, 10, P.navy, 0.25);
      }
      const txt = `#${ins.uid} ${ins.asm.op} ${ins.asm.shortOps}`;
      const clipped = txt.length > 16 ? txt.slice(0, 16) : txt;
      label(hi, clipped, tblX + 3, ry + 1, 6, P.white, 'VT323', 'left');

      for (let c = 0; c < numCols; c++) {
        const cycNum = startCyc + c;
        const code = ins.hist.get(cycNum);
        const cx = gridX + c * colW;
        if (code) {
          const cols = cellColor(code);
          rect(ctx, cx + 1, ry + 1, colW - 3, 8, cols.bg);
          label(hi, code, cx + Math.floor(colW / 2), ry + 1, 6, cols.fg, 'VT323', 'center');
        } else {
          px(ctx, cx + 6, ry + 5, P.dgray);
        }
      }
    }

    // Legend strip at bottom of table
    const legY = tblY + tblH - 10;
    rect(ctx, tblX + 1, legY - 1, tblW - 2, 10, P.navy);
    const legendItems: Array<[string, string]> = [
      ['F:IF', P.blue],
      ['D:ID', P.lavender],
      ['X:EX', P.orange],
      ['M:MEM', P.plum],
      ['W:WB', P.green],
      ['*:STALL', P.yellow],
      ['!:FLUSH', P.red],
    ];
    let lx = tblX + 4;
    for (const [text, col] of legendItems) {
      label(hi, text, lx, legY, 6, col, 'VT323', 'left');
      lx += text.length * 4 + 8;
    }
  }

  function drawOutOfOrder(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // 1. Top-Left: FETCH / RENAME + RAT
    const fx = 6;
    const fy = 21;
    const fw = 120;
    const fh = 52;
    rect(ctx, fx, fy, fw, fh, P.black);
    outlineRect(ctx, fx, fy, fw, fh, flushFlash > 0 ? P.red : P.blue);
    rect(ctx, fx + 1, fy + 1, fw - 2, 10, P.blue);
    label(hi, 'FETCH / RENAME', fx + 4, fy + 2, 7, P.black, 'VT323', 'left');
    label(hi, `FR:${freeList.length}`, fx + fw - 3, fy + 2, 7, P.navy, 'VT323', 'right');

    label(hi, lastRenameText, fx + 4, fy + 13, 7, P.yellow, 'VT323', 'left');

    // RAT mini-table (x1..x6 shown in 2 rows x 3 cols)
    const ratRegs = ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'];
    for (let i = 0; i < ratRegs.length; i++) {
      const reg = ratRegs[i];
      const pReg = rat[reg] ?? 0;
      const colIdx = i % 3;
      const rowIdx = Math.floor(i / 3);
      const rx = fx + 4 + colIdx * 38;
      const ry = fy + 26 + rowIdx * 12;
      const isRdy = physReady[pReg];
      rect(ctx, rx, ry, 35, 10, P.navy);
      outlineRect(ctx, rx, ry, 35, 10, isRdy ? P.dgray : P.orange);
      label(hi, `${reg}:p${pReg}`, rx + 3, ry + 1, 6, isRdy ? P.white : P.orange, 'VT323', 'left');
    }

    // 2. Top-Right: ROB (Reorder Buffer Ring)
    const rx = 131;
    const ry = 21;
    const rw = 122;
    const rh = 52;
    rect(ctx, rx, ry, rw, rh, P.black);
    outlineRect(ctx, rx, ry, rw, rh, commitFlash > 0 ? P.lime : P.green);
    rect(ctx, rx + 1, ry + 1, rw - 2, 10, P.green);
    label(hi, `ROB (${robCount}/${ROB_SIZE})`, rx + 4, ry + 2, 7, P.white, 'VT323', 'left');
    label(hi, `H:${robHead} T:${robTail}`, rx + rw - 3, ry + 2, 7, P.yellow, 'VT323', 'right');

    // 8 ROB slots in 2 columns x 4 rows
    for (let i = 0; i < ROB_SIZE; i++) {
      const colIdx = Math.floor(i / 4);
      const rowIdx = i % 4;
      const sx = rx + 3 + colIdx * 59;
      const sy = ry + 13 + rowIdx * 9;
      const entry = rob[i];
      const isHead = i === robHead && robCount > 0;
      const isTail = i === robTail;

      const bg = !entry
        ? P.black
        : entry.state === 'DONE'
          ? P.green
          : entry.state === 'EXEC'
            ? P.brown
            : P.navy;
      rect(ctx, sx, sy, 56, 8, bg);
      const bCol = isHead ? P.lime : isTail ? P.yellow : P.dgray;
      outlineRect(ctx, sx, sy, 56, 8, bCol);

      const ptr = isHead ? 'H' : isTail ? 'T' : `${i}`;
      const ptrCol = isHead ? P.lime : isTail ? P.yellow : P.dgray;
      label(hi, ptr, sx + 2, sy, 6, ptrCol, 'VT323', 'left');
      if (entry) {
        const tag = entry.dstPhys > 0 ? `p${entry.dstPhys}` : 'ST';
        const st = entry.state === 'DONE' ? 'OK' : entry.state === 'EXEC' ? 'EX' : 'WT';
        label(hi, `${entry.asm.op.slice(0, 3)} ${tag}`, sx + 11, sy, 6, P.white, 'VT323', 'left');
        label(
          hi,
          st,
          sx + 54,
          sy,
          6,
          entry.state === 'DONE' ? P.yellow : entry.state === 'EXEC' ? P.orange : P.lgray,
          'VT323',
          'right'
        );
      } else {
        label(hi, '---', sx + 20, sy, 6, P.dgray, 'VT323', 'left');
      }
    }

    // 3. Middle Row: 3 Reservation Station Queues (ALU, MUL, LSU)
    const rsDefs: Array<{
      unit: 'ALU' | 'MUL' | 'LSU';
      title: string;
      col: string;
      x: number;
      queue: RsEntry[];
      eu: ExecUnitState | null;
      euName: string;
    }> = [
      { unit: 'ALU', title: 'RS: ALU', col: P.orange, x: 6, queue: rsAlu, eu: euAlu, euName: 'ALU (1c)' },
      { unit: 'MUL', title: 'RS: MUL', col: P.pink, x: 91, queue: rsMul, eu: euMul, euName: 'MUL (3c)' },
      { unit: 'LSU', title: 'RS: LSU', col: P.plum, x: 176, queue: rsLsu, eu: euLsu, euName: 'LSU ($)' },
    ];

    const rsY = 78;
    const rsW = 79;
    const rsH = 60;
    const euY = 148;
    const euH = 38;

    for (const def of rsDefs) {
      // RS Box
      rect(ctx, def.x, rsY, rsW, rsH, P.black);
      outlineRect(ctx, def.x, rsY, rsW, rsH, def.col);
      rect(ctx, def.x + 1, rsY + 1, rsW - 2, 10, def.col);
      label(hi, def.title, def.x + 4, rsY + 2, 7, P.black, 'VT323', 'left');
      label(hi, `${def.queue.length}/3`, def.x + rsW - 3, rsY + 2, 7, P.black, 'VT323', 'right');

      for (let s = 0; s < 3; s++) {
        const sy = rsY + 13 + s * 15;
        const e = def.queue[s];
        rect(ctx, def.x + 3, sy, rsW - 6, 13, e ? P.navy : P.black);
        const ready = e ? e.src1Ready && e.src2Ready : false;
        outlineRect(ctx, def.x + 3, sy, rsW - 6, 13, ready ? P.lime : P.dgray);
        if (e) {
          // Left ready pip
          rect(ctx, def.x + 4, sy + 1, 2, 11, ready ? P.lime : P.red);
          const dstTxt = e.dstPhys > 0 ? `p${e.dstPhys}` : 'MEM';
          label(hi, `${e.asm.op} ${dstTxt}`, def.x + 8, sy + 2, 6, P.white, 'VT323', 'left');
          // Operand readiness dots (s1, s2)
          const d1x = def.x + rsW - 18;
          const d2x = def.x + rsW - 10;
          rect(ctx, d1x, sy + 4, 5, 5, e.src1Ready ? P.lime : P.red);
          rect(ctx, d2x, sy + 4, 5, 5, e.src2Ready ? P.lime : P.red);
        } else {
          label(hi, 'EMPTY', def.x + rsW / 2, sy + 2, 6, P.dgray, 'VT323', 'center');
        }
      }

      // Dispatch wire RS -> Exec Unit
      const cx = def.x + Math.floor(rsW / 2);
      line(ctx, cx, rsY + rsH, cx, euY, def.eu ? def.col : P.dgray);
      if (def.eu) {
        const py = rsY + rsH + Math.floor(pulsePhase * (euY - (rsY + rsH)));
        rect(ctx, cx - 1, py, 3, 3, P.yellow);
      }

      // 4. Execution Unit Box
      rect(ctx, def.x, euY, rsW, euH, def.eu ? P.navy : P.black);
      outlineRect(ctx, def.x, euY, rsW, euH, def.eu ? P.yellow : P.dgray);
      rect(ctx, def.x + 1, euY + 1, rsW - 2, 10, def.eu ? def.col : P.dgray);
      label(hi, def.euName, def.x + 4, euY + 2, 7, P.black, 'VT323', 'left');

      if (def.eu) {
        const dstStr = def.eu.dstPhys > 0 ? `->p${def.eu.dstPhys}` : '->MEM';
        label(
          hi,
          `${def.eu.asm.op} ${dstStr}`,
          def.x + rsW / 2,
          euY + 14,
          7,
          P.white,
          'VT323',
          'center'
        );
        // Progress bar
        const doneRatio =
          def.eu.totalCycles > 0
            ? Math.max(0.15, (def.eu.totalCycles - def.eu.remCycles) / def.eu.totalCycles)
            : 1;
        rect(ctx, def.x + 6, euY + 26, rsW - 12, 6, P.black);
        rect(ctx, def.x + 7, euY + 27, Math.round((rsW - 14) * doneRatio), 4, P.lime);
        outlineRect(ctx, def.x + 6, euY + 26, rsW - 12, 6, P.lgray);
      } else {
        label(hi, 'IDLE', def.x + rsW / 2, euY + 19, 7, P.dgray, 'VT323', 'center');
      }

      // Wire from Exec Unit down to CDB bus
      const broadcasting = cdbEvent !== null && cdbEvent.unit === def.unit;
      line(ctx, cx, euY + euH, cx, 192, broadcasting ? P.yellow : P.dgray);
      if (broadcasting) {
        line(ctx, cx + 1, euY + euH, cx + 1, 192, P.yellow);
      }
    }

    // LSU connection wire to L1 D$
    if (euLsu) {
      line(ctx, 255, euY + 18, 257, euY + 18, P.plum);
      line(ctx, 257, euY + 18, 257, 92, P.plum);
      line(ctx, 257, 92, 263, 92, P.plum);
    }

    // 5. CDB Broadcast Bus (Bottom Strip)
    const cdbY = 192;
    const cdbActive = cdbEvent !== null;
    rect(ctx, 6, cdbY, 249, 25, cdbActive ? P.yellow : P.navy);
    outlineRect(ctx, 6, cdbY, 249, 25, cdbActive ? P.white : P.dgray);
    if (cdbActive && cdbEvent) {
      dither(ctx, 7, cdbY + 1, 247, 23, P.orange, 0.25);
      const tagStr = cdbEvent.phys > 0 ? `p${cdbEvent.phys}` : 'MEM';
      label(
        hi,
        `CDB BROADCAST: ${cdbEvent.op} ${tagStr}=0x${cdbEvent.val.toString(16).toUpperCase().padStart(2, '0')}`,
        12,
        cdbY + 3,
        7,
        P.black,
        'VT323',
        'left'
      );
      label(
        hi,
        `WAKE ${cdbEvent.woke} RS + ROB DONE`,
        12,
        cdbY + 13,
        7,
        P.navy,
        'VT323',
        'left'
      );
      // Animated bright pulse along CDB bar
      const pxPos = 10 + Math.floor(((animTime * 180) % 230));
      rect(ctx, pxPos, cdbY + 1, 10, 2, P.white);
    } else {
      label(hi, 'CDB BROADCAST BUS (IDLE)', 130, cdbY + 8, 7, P.lgray, 'VT323', 'center');
    }
  }

  function drawHud(ctx: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    rect(ctx, 0, 0, LOW_W, 18, P.navy);
    line(ctx, 0, 17, LOW_W - 1, 17, P.lavender);

    const modeBadge = mode === 'inorder' ? 'IN-ORDER' : 'OoO-CORE';
    rect(ctx, 4, 3, 56, 12, mode === 'inorder' ? P.plum : P.green);
    outlineRect(ctx, 4, 3, 56, 12, P.yellow);
    label(hi, modeBadge, 32, 5, 7, P.white, 'VT323', 'center');

    const ipc = cycle > 0 ? (retired / cycle).toFixed(2) : '0.00';
    label(hi, `CYC:${String(cycle).padStart(3, '0')}`, 66, 5, 8, P.white, 'VT323', 'left');
    label(hi, `RET:${String(retired).padStart(3, '0')}`, 114, 5, 8, P.lime, 'VT323', 'left');
    label(hi, `IPC:${ipc}`, 164, 5, 8, P.blue, 'VT323', 'left');

    if (mode === 'inorder') {
      label(
        hi,
        forwarding ? 'FWD:ON' : 'FWD:OFF',
        220,
        5,
        8,
        forwarding ? P.lime : P.orange,
        'VT323',
        'left'
      );
    } else {
      label(hi, `ROB:${robCount}/${ROB_SIZE}`, 220, 5, 8, P.peach, 'VT323', 'left');
    }

    // Event status pill on right
    rect(ctx, 276, 3, 60, 12, P.black);
    outlineRect(ctx, 276, 3, 60, 12, eventPillColor);
    label(hi, eventPill, 306, 5, 7, eventPillColor, 'VT323', 'center');
  }

  // Initial state: if reducedMotion, pre-step 6 cycles so static frame is rich and informative
  resetSim(opts.reducedMotion ? 6 : 1);

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote: 'RV32I/M microarchitecture model · click L1/L2 caches to flush',
    update(dt) {
      animTime += dt;
      l1iFlash = Math.max(0, l1iFlash - dt);
      l1dFlash = Math.max(0, l1dFlash - dt);
      l2Flash = Math.max(0, l2Flash - dt);
      flushFlash = Math.max(0, flushFlash - dt);
      commitFlash = Math.max(0, commitFlash - dt);

      for (let i = packets.length - 1; i >= 0; i--) {
        packets[i].progress += dt * packets[i].speed * Math.max(0.7, speed);
        if (packets[i].progress >= 1) {
          packets.splice(i, 1);
        }
      }

      if (playing) {
        const cycleDur = 0.72 / speed;
        simAccum += dt;
        pulsePhase = Math.min(1, simAccum / cycleDur);
        if (simAccum >= cycleDur) {
          simAccum -= cycleDur;
          stepCycle();
        }
      }
    },
    draw(pxCtx, hiCtx) {
      rect(pxCtx, 0, 0, LOW_W, LOW_H, P.black);
      drawHud(pxCtx, hiCtx);
      if (mode === 'inorder') {
        drawInOrder(pxCtx, hiCtx);
      } else {
        drawOutOfOrder(pxCtx, hiCtx);
      }
      drawCachePanel(pxCtx, hiCtx);
    },
    onPointer(evt, lx, ly) {
      if (evt.type === 'move') {
        if (hitBox(lx, ly, CACHE_BOXES.L1I)) hoverCache = 'L1I';
        else if (hitBox(lx, ly, CACHE_BOXES.L1D)) hoverCache = 'L1D';
        else if (hitBox(lx, ly, CACHE_BOXES.L2)) hoverCache = 'L2';
        else hoverCache = null;
        stage.canvas.style.cursor = hoverCache ? 'pointer' : 'default';
      } else if (evt.type === 'leave') {
        hoverCache = null;
        stage.canvas.style.cursor = 'default';
      } else if (evt.type === 'click') {
        if (hitBox(lx, ly, CACHE_BOXES.L1I)) {
          flushCacheLevel('L1I');
          stage.renderNow();
        } else if (hitBox(lx, ly, CACHE_BOXES.L1D)) {
          flushCacheLevel('L1D');
          stage.renderNow();
        } else if (hitBox(lx, ly, CACHE_BOXES.L2)) {
          flushCacheLevel('L2');
          stage.renderNow();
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
      stepCycle();
      stage.renderNow();
    },
    onReset() {
      resetSim(opts.reducedMotion ? 6 : 1);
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
          { value: 'inorder', label: 'In-Order' },
          { value: 'ooo', label: 'Out-of-Order' },
        ],
        onChange(val) {
          mode = val === 'ooo' ? 'ooo' : 'inorder';
          resetSim(opts.reducedMotion ? 6 : 1);
          stage.renderNow();
        },
      },
      {
        type: 'select',
        id: 'prog',
        label: 'PROG',
        value: progKey,
        options: [
          { value: 'dep', label: 'Dep-Heavy' },
          { value: 'indep', label: 'Independent' },
          { value: 'mem', label: 'Mem-Heavy' },
          { value: 'branch', label: 'Branchy' },
        ],
        onChange(val) {
          if (val === 'dep' || val === 'indep' || val === 'mem' || val === 'branch') {
            progKey = val;
            resetSim(opts.reducedMotion ? 6 : 1);
            stage.renderNow();
          }
        },
      },
      {
        type: 'toggle',
        id: 'fwd',
        label: 'FWD',
        value: forwarding,
        onChange(val) {
          forwarding = val;
          stage.renderNow();
        },
      },
      {
        type: 'button',
        id: 'flush',
        label: 'FLUSH L1',
        onClick() {
          flushCacheLevel('L1_BOTH');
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
