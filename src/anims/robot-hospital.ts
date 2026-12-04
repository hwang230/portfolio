import { makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, drawStringSprite, line, outlineRect, px, rect } from '../engine/pixel';
import { createPixelStage, label } from '../engine/stage';
import type { AnimFactory, AnimInstance } from './types';

const LOW_W = 340;
const LOW_H = 210;

const COLS = 24;
const ROWS = 15;
const TILE = 10;
const GRID_X = 4;
const GRID_Y = 22;

interface GridPos {
  x: number;
  y: number;
}

interface RoomDef {
  id: string;
  name: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dock: GridPos;
  doors: GridPos[];
  accent: string;
  labelRow: 'top' | 'bottom';
  kind: 'pharmacy' | 'icu' | 'ward' | 'lab' | 'nurse' | 'triage' | 'supply';
}

const ROOMS: readonly RoomDef[] = [
  {
    id: 'pharmacy',
    name: 'PHARMACY',
    x0: 1,
    y0: 1,
    x1: 5,
    y1: 4,
    dock: { x: 3, y: 3 },
    doors: [{ x: 3, y: 5 }],
    accent: P.lime,
    labelRow: 'top',
    kind: 'pharmacy',
  },
  {
    id: 'icu1',
    name: 'ICU-1',
    x0: 7,
    y0: 1,
    x1: 11,
    y1: 4,
    dock: { x: 9, y: 3 },
    doors: [{ x: 9, y: 5 }],
    accent: P.red,
    labelRow: 'top',
    kind: 'icu',
  },
  {
    id: 'warda',
    name: 'WARD-A',
    x0: 13,
    y0: 1,
    x1: 17,
    y1: 4,
    dock: { x: 15, y: 3 },
    doors: [{ x: 15, y: 5 }],
    accent: P.blue,
    labelRow: 'top',
    kind: 'ward',
  },
  {
    id: 'wardb',
    name: 'WARD-B',
    x0: 19,
    y0: 1,
    x1: 22,
    y1: 4,
    dock: { x: 20, y: 3 },
    doors: [{ x: 20, y: 5 }],
    accent: P.blue,
    labelRow: 'top',
    kind: 'ward',
  },
  {
    id: 'lab',
    name: 'LAB',
    x0: 1,
    y0: 10,
    x1: 5,
    y1: 13,
    dock: { x: 3, y: 11 },
    doors: [{ x: 3, y: 9 }],
    accent: P.pink,
    labelRow: 'bottom',
    kind: 'lab',
  },
  {
    id: 'nursestn',
    name: 'NURSE STN',
    x0: 7,
    y0: 10,
    x1: 11,
    y1: 13,
    dock: { x: 9, y: 11 },
    doors: [
      { x: 9, y: 9 },
      { x: 10, y: 9 },
    ],
    accent: P.yellow,
    labelRow: 'bottom',
    kind: 'nurse',
  },
  {
    id: 'triage',
    name: 'TRIAGE',
    x0: 13,
    y0: 10,
    x1: 17,
    y1: 13,
    dock: { x: 15, y: 11 },
    doors: [{ x: 15, y: 9 }],
    accent: P.orange,
    labelRow: 'bottom',
    kind: 'triage',
  },
  {
    id: 'supply',
    name: 'SUPPLY',
    x0: 19,
    y0: 10,
    x1: 22,
    y1: 13,
    dock: { x: 20, y: 11 },
    doors: [{ x: 20, y: 9 }],
    accent: P.peach,
    labelRow: 'bottom',
    kind: 'supply',
  },
];

// 0 = floor, 1 = wall/pillar
function buildBaseGrid(): Uint8Array {
  const grid = new Uint8Array(COLS * ROWS);
  const setWall = (x: number, y: number) => {
    if (x >= 0 && x < COLS && y >= 0 && y < ROWS) {
      grid[y * COLS + x] = 1;
    }
  };
  const clearWall = (x: number, y: number) => {
    if (x >= 0 && x < COLS && y >= 0 && y < ROWS) {
      grid[y * COLS + x] = 0;
    }
  };

  // Outer perimeter walls
  for (let x = 0; x < COLS; x++) {
    setWall(x, 0);
    setWall(x, ROWS - 1);
  }
  for (let y = 0; y < ROWS; y++) {
    setWall(0, y);
    setWall(COLS - 1, y);
  }

  // Horizontal corridor walls (row 5 and row 9)
  for (let x = 1; x < COLS - 1; x++) {
    setWall(x, 5);
    setWall(x, 9);
  }

  // Vertical room dividers
  for (const col of [6, 12, 18]) {
    for (let y = 1; y <= 5; y++) setWall(col, y);
    for (let y = 9; y <= 13; y++) setWall(col, y);
  }

  // Open room doorways
  for (const r of ROOMS) {
    for (const d of r.doors) {
      clearWall(d.x, d.y);
    }
  }

  // Two structural hallway pillars for richer A* routing
  setWall(6, 7);
  setWall(18, 7);

  return grid;
}

const BASE_GRID = buildBaseGrid();

function tileKey(x: number, y: number): number {
  return y * COLS + x;
}

interface AStarResult {
  found: boolean;
  path: GridPos[];
  closedOrder: GridPos[];
  openSnapshot: GridPos[];
  nodesExpanded: number;
}

function runAStar(start: GridPos, goal: GridPos, blocked: Set<number>): AStarResult {
  const startK = tileKey(start.x, start.y);
  const goalK = tileKey(goal.x, goal.y);

  if (startK === goalK) {
    return {
      found: true,
      path: [{ x: start.x, y: start.y }],
      closedOrder: [{ x: start.x, y: start.y }],
      openSnapshot: [],
      nodesExpanded: 1,
    };
  }

  const gScore = new Float32Array(COLS * ROWS);
  const fScore = new Float32Array(COLS * ROWS);
  const cameFrom = new Int16Array(COLS * ROWS);
  const inOpen = new Uint8Array(COLS * ROWS);
  const inClosed = new Uint8Array(COLS * ROWS);

  gScore.fill(1e9);
  fScore.fill(1e9);
  cameFrom.fill(-1);

  const openList: number[] = [startK];
  inOpen[startK] = 1;
  gScore[startK] = 0;
  fScore[startK] = Math.abs(goal.x - start.x) + Math.abs(goal.y - start.y);

  const closedOrder: GridPos[] = [];
  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  let found = false;

  while (openList.length > 0) {
    // Pick lowest fScore node
    let bestIdx = 0;
    let bestF = fScore[openList[0]];
    for (let i = 1; i < openList.length; i++) {
      const f = fScore[openList[i]];
      if (f < bestF) {
        bestF = f;
        bestIdx = i;
      }
    }

    const current = openList[bestIdx];
    openList[bestIdx] = openList[openList.length - 1];
    openList.pop();
    inOpen[current] = 0;

    if (inClosed[current]) continue;
    inClosed[current] = 1;

    const cx = current % COLS;
    const cy = Math.floor(current / COLS);
    closedOrder.push({ x: cx, y: cy });

    if (current === goalK) {
      found = true;
      break;
    }

    const prev = cameFrom[current];
    const prevDx = prev >= 0 ? cx - (prev % COLS) : 0;
    const prevDy = prev >= 0 ? cy - Math.floor(prev / COLS) : 0;

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
      const nk = tileKey(nx, ny);
      if (BASE_GRID[nk] === 1 || inClosed[nk]) continue;
      if (nk !== goalK && blocked.has(nk)) continue;

      const turnPenalty = prev >= 0 && (dx !== prevDx || dy !== prevDy) ? 0.05 : 0;
      const tentativeG = gScore[current] + 1 + turnPenalty;
      if (tentativeG < gScore[nk]) {
        cameFrom[nk] = current;
        gScore[nk] = tentativeG;
        const h = Math.abs(goal.x - nx) + Math.abs(goal.y - ny);
        fScore[nk] = tentativeG + h;
        if (!inOpen[nk]) {
          inOpen[nk] = 1;
          openList.push(nk);
        }
      }
    }
  }

  const openSnapshot: GridPos[] = [];
  for (const ok of openList) {
    openSnapshot.push({ x: ok % COLS, y: Math.floor(ok / COLS) });
  }

  if (!found) {
    return {
      found: false,
      path: [],
      closedOrder,
      openSnapshot,
      nodesExpanded: closedOrder.length,
    };
  }

  const rev: GridPos[] = [];
  let cur = goalK;
  while (cur !== -1) {
    rev.push({ x: cur % COLS, y: Math.floor(cur / COLS) });
    if (cur === startK) break;
    cur = cameFrom[cur];
  }
  rev.reverse();

  return {
    found: true,
    path: rev,
    closedOrder,
    openSnapshot,
    nodesExpanded: closedOrder.length,
  };
}

interface Nurse {
  id: number;
  tx: number;
  ty: number;
  nextTx: number;
  nextTy: number;
  moveT: number;
  speed: number;
  pauseTimer: number;
  dirX: number;
  dirY: number;
  variant: 'blue' | 'pink';
}

interface ExpLogEntry {
  run: number;
  steps: number;
  replans: number;
  ok: boolean;
}

const NURSE_SPRITE_A = [
  '..WW..',
  '.WPPW.',
  '.WKKW.',
  '.WWWW.',
  '.WBBW.',
  '.WWWW.',
  '..K.K.',
] as const;

const NURSE_SPRITE_B = [
  '..WW..',
  '.WPPW.',
  '.WKKW.',
  '.WWWW.',
  '.WBBW.',
  '.WWWW.',
  '.K..K.',
] as const;

const ROBOT_SPRITE = [
  '..LL..',
  '.WWWW.',
  'WKKKKW',
  'WKBBKW',
  'WGGGGW',
  '.WGGW.',
  '.K..K.',
] as const;

const factory: AnimFactory = (root: HTMLElement, opts: { reducedMotion: boolean }): AnimInstance => {
  const initialPlaying = !opts.reducedMotion;

  let playing = initialPlaying;
  let speed = 1;
  let clock = 0;

  let staffCount = 3;
  let showAStar = true;

  // Seeded deterministic-ish PRNG for clean repeatable starts while feeling organic
  let rngState = 1337;
  const rand = (): number => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  // Robot state
  let robotTx = ROOMS[0].dock.x;
  let robotTy = ROOMS[0].dock.y;
  let robotNextTx = robotTx;
  let robotNextTy = robotTy;
  let robotMoveT = 0;
  let robotMoving = false;
  let robotDirX = 0;
  let robotDirY = 1;
  let deliveryPauseTimer = 0;
  let waitRetryTimer = 0;

  let goalRoomIdx = 2; // WARD-A
  let hoveredRoomIdx = -1;

  // A* visualization state
  let plan: AStarResult = {
    found: false,
    path: [],
    closedOrder: [],
    openSnapshot: [],
    nodesExpanded: 0,
  };
  let pathIdx = 0;
  let frontierReveal = 1;
  let replanFlashTimer = 0;
  let replanTile: GridPos | null = null;
  let deliveredFlashTimer = 0;

  // Experiment simulator metrics
  let experimentRuns = 3;
  let deliveries = 3;
  let totalReplans = 2;
  let currentRunSteps = 0;
  let currentRunReplans = 0;
  let expLog: ExpLogEntry[] = [
    { run: 1, steps: 19, replans: 0, ok: true },
    { run: 2, steps: 24, replans: 1, ok: true },
    { run: 3, steps: 16, replans: 1, ok: true },
  ];

  // Corridor spawn positions for up to 6 walking nurses
  const NURSE_SPAWNS: ReadonlyArray<{ x: number; y: number; dx: number; dy: number; v: 'blue' | 'pink' }> = [
    { x: 10, y: 7, dx: 1, dy: 0, v: 'pink' },
    { x: 15, y: 6, dx: -1, dy: 0, v: 'blue' },
    { x: 5, y: 8, dx: 1, dy: 0, v: 'pink' },
    { x: 20, y: 7, dx: -1, dy: 0, v: 'blue' },
    { x: 12, y: 8, dx: 1, dy: 0, v: 'pink' },
    { x: 8, y: 6, dx: -1, dy: 0, v: 'blue' },
  ];

  let nurses: Nurse[] = [];

  const syncNurses = (count: number) => {
    while (nurses.length < count) {
      const idx = nurses.length;
      const sp = NURSE_SPAWNS[idx % NURSE_SPAWNS.length];
      nurses.push({
        id: idx,
        tx: sp.x,
        ty: sp.y,
        nextTx: sp.x,
        nextTy: sp.y,
        moveT: 0,
        speed: 1.55 + (idx % 3) * 0.22,
        pauseTimer: 0.1 * idx,
        dirX: sp.dx,
        dirY: sp.dy,
        variant: sp.v,
      });
    }
    if (nurses.length > count) {
      nurses = nurses.slice(0, count);
    }
  };

  const getNurseBlockedSet = (): Set<number> => {
    const blocked = new Set<number>();
    for (const n of nurses) {
      blocked.add(tileKey(n.tx, n.ty));
      blocked.add(tileKey(n.nextTx, n.nextTy));
    }
    // Never block the robot's current tile
    blocked.delete(tileKey(robotTx, robotTy));
    return blocked;
  };

  const computePlan = (instantReveal = false) => {
    const goal = ROOMS[goalRoomIdx].dock;
    const blocked = getNurseBlockedSet();
    const res = runAStar({ x: robotTx, y: robotTy }, goal, blocked);
    plan = res;
    pathIdx = 0;
    frontierReveal = instantReveal || opts.reducedMotion ? 1 : 0;
  };

  const dispatchToRoom = (roomIdx: number, instantReveal = false) => {
    goalRoomIdx = roomIdx;
    deliveryPauseTimer = 0;
    deliveredFlashTimer = 0;
    currentRunSteps = 0;
    currentRunReplans = 0;
    // Snap cleanly to current logical tile if stationary; if mid-step, finish stepping first or re-plan from nextTx
    if (robotMoving && robotMoveT > 0.5) {
      robotTx = robotNextTx;
      robotTy = robotNextTy;
      robotMoving = false;
      robotMoveT = 0;
    } else if (robotMoving) {
      robotNextTx = robotTx;
      robotNextTy = robotTy;
      robotMoving = false;
      robotMoveT = 0;
    }
    computePlan(instantReveal);
  };

  const pickRandomGoalRoom = () => {
    const candidates: number[] = [];
    for (let i = 0; i < ROOMS.length; i++) {
      if (i !== goalRoomIdx) candidates.push(i);
    }
    const nextIdx = candidates[Math.floor(rand() * candidates.length)] ?? 0;
    dispatchToRoom(nextIdx);
  };

  const isCorridorWalkable = (x: number, y: number): boolean => {
    if (x < 1 || x >= COLS - 1 || y < 5 || y > 9) return false;
    return BASE_GRID[tileKey(x, y)] === 0;
  };

  const updateNurse = (n: Nurse, dt: number) => {
    if (n.pauseTimer > 0) {
      n.pauseTimer = Math.max(0, n.pauseTimer - dt);
      return;
    }

    if (n.tx === n.nextTx && n.ty === n.nextTy) {
      // Choose next tile in corridor (favoring continuing forward, occasionally turning)
      const candidates: Array<{ dx: number; dy: number; weight: number }> = [];
      const dirs: ReadonlyArray<[number, number]> = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];

      for (const [dx, dy] of dirs) {
        const nx = n.tx + dx;
        const ny = n.ty + dy;
        if (!isCorridorWalkable(nx, ny)) continue;
        // Avoid stepping directly on robot's exact occupied tile
        if ((nx === robotTx && ny === robotTy) || (nx === robotNextTx && ny === robotNextTy)) continue;
        // Avoid colliding with another nurse
        let nurseConflict = false;
        for (const other of nurses) {
          if (other.id === n.id) continue;
          if ((other.tx === nx && other.ty === ny) || (other.nextTx === nx && other.nextTy === ny)) {
            nurseConflict = true;
            break;
          }
        }
        if (nurseConflict) continue;

        let weight = 1;
        // Keep nurses mostly in main corridor rows 6..8, less often in doorways (row 5 or 9)
        if (ny === 5 || ny === 9) weight = 0.25;
        if (dx === n.dirX && dy === n.dirY) weight *= 4.0;
        else if (dx === -n.dirX && dy === -n.dirY) weight *= 0.2;
        candidates.push({ dx, dy, weight });
      }

      if (candidates.length === 0) {
        n.pauseTimer = 0.3;
        return;
      }

      let totalW = 0;
      for (const c of candidates) totalW += c.weight;
      let pick = rand() * totalW;
      let chosen = candidates[0];
      for (const c of candidates) {
        pick -= c.weight;
        if (pick <= 0) {
          chosen = c;
          break;
        }
      }

      n.dirX = chosen.dx;
      n.dirY = chosen.dy;
      n.nextTx = n.tx + chosen.dx;
      n.nextTy = n.ty + chosen.dy;
      n.moveT = 0;
    } else {
      n.moveT += dt * n.speed;
      if (n.moveT >= 1) {
        n.tx = n.nextTx;
        n.ty = n.nextTy;
        n.moveT = 0;
        if (rand() < 0.14) {
          n.pauseTimer = 0.25 + rand() * 0.45;
        }
      }
    }
  };

  const triggerReplan = (blockPos: GridPos) => {
    replanFlashTimer = 0.85;
    replanTile = blockPos;
    totalReplans += 1;
    currentRunReplans += 1;
    computePlan(false);
  };

  const stepSimulation = (dt: number) => {
    clock += dt;
    if (frontierReveal < 1) {
      frontierReveal = Math.min(1, frontierReveal + dt * 4.2);
    }
    if (replanFlashTimer > 0) {
      replanFlashTimer = Math.max(0, replanFlashTimer - dt);
    }
    if (deliveredFlashTimer > 0) {
      deliveredFlashTimer = Math.max(0, deliveredFlashTimer - dt);
    }

    // Move walking hospital staff
    for (const n of nurses) {
      updateNurse(n, dt);
    }

    // Delivery celebration pause before auto-dispatching to next room
    if (deliveryPauseTimer > 0) {
      deliveryPauseTimer -= dt;
      if (deliveryPauseTimer <= 0) {
        pickRandomGoalRoom();
      }
      return;
    }

    const blocked = getNurseBlockedSet();

    // If robot has no valid path right now (all corridors momentarily packed), retry periodically
    if (!plan.found || plan.path.length === 0) {
      waitRetryTimer -= dt;
      if (waitRetryTimer <= 0) {
        waitRetryTimer = 0.25;
        computePlan(false);
      }
      return;
    }

    // Check if any nurse stepped onto the upcoming 1..2 path tiles -> dynamic A* REPLAN!
    if (!robotMoving) {
      const lookAheadEnd = Math.min(plan.path.length - 1, pathIdx + 2);
      for (let i = pathIdx + 1; i <= lookAheadEnd; i++) {
        const pt = plan.path[i];
        if (blocked.has(tileKey(pt.x, pt.y))) {
          triggerReplan(pt);
          return;
        }
      }

      // Check if we arrived at goal dock
      const goal = ROOMS[goalRoomIdx].dock;
      if (robotTx === goal.x && robotTy === goal.y) {
        deliveries += 1;
        experimentRuns += 1;
        expLog.push({
          run: experimentRuns,
          steps: Math.max(1, currentRunSteps),
          replans: currentRunReplans,
          ok: true,
        });
        if (expLog.length > 4) {
          expLog = expLog.slice(expLog.length - 4);
        }
        deliveredFlashTimer = 1.05;
        deliveryPauseTimer = 0.95;
        return;
      }

      // Start moving to next tile along path
      if (pathIdx + 1 < plan.path.length) {
        const nextNode = plan.path[pathIdx + 1];
        if (blocked.has(tileKey(nextNode.x, nextNode.y))) {
          triggerReplan(nextNode);
          return;
        }
        robotNextTx = nextNode.x;
        robotNextTy = nextNode.y;
        robotDirX = nextNode.x - robotTx;
        robotDirY = nextNode.y - robotTy;
        robotMoving = true;
        robotMoveT = 0;
      } else {
        // Re-plan if path somehow ended short of goal
        computePlan(false);
      }
    } else {
      // Smooth tile-to-tile glide
      const robotSpeed = 3.7;
      robotMoveT += dt * robotSpeed;
      if (robotMoveT >= 1) {
        robotTx = robotNextTx;
        robotTy = robotNextTy;
        robotMoveT = 0;
        robotMoving = false;
        pathIdx += 1;
        currentRunSteps += 1;
      }
    }
  };

  const resetAll = () => {
    rngState = 1337;
    clock = 0;
    staffCount = 3;
    controls.setValue('staff', staffCount);
    nurses = [];
    syncNurses(staffCount);

    robotTx = ROOMS[0].dock.x;
    robotTy = ROOMS[0].dock.y;
    robotNextTx = robotTx;
    robotNextTy = robotTy;
    robotMoveT = 0;
    robotMoving = false;
    deliveryPauseTimer = 0;
    deliveredFlashTimer = 0;
    replanFlashTimer = 0;
    replanTile = null;

    experimentRuns = 3;
    deliveries = 3;
    totalReplans = 2;
    currentRunSteps = 0;
    currentRunReplans = 0;
    expLog = [
      { run: 1, steps: 19, replans: 0, ok: true },
      { run: 2, steps: 24, replans: 1, ok: true },
      { run: 3, steps: 16, replans: 1, ok: true },
    ];

    goalRoomIdx = 2;
    computePlan(true);
    // Advance slightly when reducedMotion so robot is visibly en route on the hallway
    if (opts.reducedMotion) {
      for (let i = 0; i < 40; i++) stepSimulation(0.05);
    }
    stage.renderNow();
  };

  // --- Drawing helpers ---

  const drawRoomFurniture = (ctx: CanvasRenderingContext2D, r: RoomDef) => {
    const rx = GRID_X + r.x0 * TILE;
    const ry = GRID_Y + r.y0 * TILE;
    const rw = (r.x1 - r.x0 + 1) * TILE;
    const rh = (r.y1 - r.y0 + 1) * TILE;

    // Floor subtle tile fill
    rect(ctx, rx, ry, rw, rh, P.navy);
    dither(ctx, rx, ry, rw, rh, P.black, 0.5);

    // Subtle tile grid dots inside room
    for (let tx = r.x0; tx <= r.x1; tx++) {
      for (let ty = r.y0; ty <= r.y1; ty++) {
        px(ctx, GRID_X + tx * TILE, GRID_Y + ty * TILE, P.dgray);
      }
    }

    const drawBed = (bx: number, by: number, blanket: string) => {
      rect(ctx, bx + 1, by + 1, 8, 13, P.lgray);
      rect(ctx, bx + 2, by + 2, 6, 3, P.white); // pillow
      rect(ctx, bx + 2, by + 6, 6, 7, blanket); // blanket
      outlineRect(ctx, bx + 1, by + 1, 8, 13, P.dgray);
    };

    if (r.kind === 'pharmacy') {
      // Medicine shelves on left & right walls
      rect(ctx, rx + 2, ry + 12, 7, 18, P.dgray);
      px(ctx, rx + 4, ry + 15, P.lime);
      px(ctx, rx + 6, ry + 15, P.blue);
      px(ctx, rx + 4, ry + 20, P.pink);
      px(ctx, rx + 6, ry + 20, P.yellow);
      px(ctx, rx + 4, ry + 25, P.white);
      rect(ctx, rx + rw - 9, ry + 12, 7, 18, P.dgray);
      px(ctx, rx + rw - 6, ry + 16, P.lime);
      px(ctx, rx + rw - 6, ry + 22, P.red);
      // Small pharmacy cross symbol
      rect(ctx, rx + rw - 7, ry + 32, 5, 1, P.lime);
      rect(ctx, rx + rw - 5, ry + 30, 1, 5, P.lime);
    } else if (r.kind === 'icu') {
      drawBed(rx + 1, ry + 13, P.red);
      drawBed(rx + rw - 11, ry + 13, P.plum);
      // Blinking ECG monitor next to left bed
      rect(ctx, rx + 10, ry + 14, 5, 5, P.black);
      outlineRect(ctx, rx + 10, ry + 14, 5, 5, P.dgray);
      const pulse = Math.floor(clock * 5) % 2 === 0;
      px(ctx, rx + 12, ry + 16, pulse ? P.lime : P.green);
      px(ctx, rx + 13, ry + 15, P.lime);
    } else if (r.kind === 'ward') {
      drawBed(rx + 1, ry + 13, P.blue);
      drawBed(rx + rw - 11, ry + 13, P.lavender);
    } else if (r.kind === 'lab') {
      // Lab benches + glowing beakers
      rect(ctx, rx + 2, ry + 4, 8, 20, P.dgray);
      rect(ctx, rx + 4, ry + 7, 3, 4, P.blue);
      rect(ctx, rx + 4, ry + 15, 3, 4, P.lime);
      rect(ctx, rx + rw - 10, ry + 4, 8, 20, P.dgray);
      rect(ctx, rx + rw - 7, ry + 8, 3, 4, P.pink);
      rect(ctx, rx + rw - 7, ry + 16, 3, 4, P.yellow);
    } else if (r.kind === 'nurse') {
      // Nurse station counters & computer screens
      rect(ctx, rx + 2, ry + 6, 8, 18, P.lgray);
      rect(ctx, rx + 4, ry + 9, 4, 5, P.blue);
      rect(ctx, rx + rw - 10, ry + 6, 8, 18, P.lgray);
      rect(ctx, rx + rw - 8, ry + 12, 4, 5, P.yellow);
    } else if (r.kind === 'triage') {
      // Triage desk + stretcher
      rect(ctx, rx + 2, ry + 6, 8, 16, P.orange);
      rect(ctx, rx + 3, ry + 7, 6, 14, P.peach);
      drawBed(rx + rw - 11, ry + 6, P.orange);
    } else if (r.kind === 'supply') {
      // Supply crates
      rect(ctx, rx + 2, ry + 6, 7, 7, P.brown);
      outlineRect(ctx, rx + 2, ry + 6, 7, 7, P.orange);
      rect(ctx, rx + 2, ry + 15, 7, 7, P.brown);
      outlineRect(ctx, rx + 2, ry + 15, 7, 7, P.peach);
      rect(ctx, rx + rw - 9, ry + 8, 7, 12, P.brown);
      outlineRect(ctx, rx + rw - 9, ry + 8, 7, 12, P.orange);
    }

    // Room dock pad marker
    const dx = GRID_X + r.dock.x * TILE;
    const dy = GRID_Y + r.dock.y * TILE;
    outlineRect(ctx, dx + 2, dy + 2, TILE - 4, TILE - 4, r.accent);
    px(ctx, dx + 4, dy + 4, r.accent);
    px(ctx, dx + 5, dy + 5, r.accent);

    // Room title strip band (clean backdrop for crisp hi-res label)
    const stripY = r.labelRow === 'top' ? ry + 1 : ry + rh - 10;
    rect(ctx, rx + 1, stripY, rw - 2, 9, P.black);
  };

  const draw = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const blinkOn = Math.floor(clock * 7) % 2 === 0;
    const goalRoom = ROOMS[goalRoomIdx];

    // --- Header Bar ---
    rect(pxCtx, 0, 0, LOW_W, 17, P.navy);
    rect(pxCtx, 0, 17, LOW_W, 1, P.blue);
    label(hiCtx, 'HOSPITAL AMR // A* NAV', 6, 5, 5, P.white, 'PS2P', 'left', 'top');

    // Header right mission / alert pill
    if (replanFlashTimer > 0) {
      const bg = blinkOn ? P.orange : P.red;
      rect(pxCtx, LOW_W - 102, 3, 96, 11, bg);
      outlineRect(pxCtx, LOW_W - 102, 3, 96, 11, P.yellow);
      label(hiCtx, '! REPLAN A* !', LOW_W - 54, 4, 8, P.black, 'VT323', 'center', 'top');
    } else if (deliveredFlashTimer > 0) {
      rect(pxCtx, LOW_W - 102, 3, 96, 11, P.green);
      outlineRect(pxCtx, LOW_W - 102, 3, 96, 11, P.lime);
      label(hiCtx, `DELIVERED ${goalRoom.name}`, LOW_W - 54, 4, 7, P.white, 'VT323', 'center', 'top');
    } else {
      rect(pxCtx, LOW_W - 102, 3, 96, 11, P.black);
      outlineRect(pxCtx, LOW_W - 102, 3, 96, 11, P.yellow);
      label(hiCtx, `GOAL: ${goalRoom.name}`, LOW_W - 54, 4, 7, P.yellow, 'VT323', 'center', 'top');
    }

    // --- Hospital Floor Base ---
    rect(pxCtx, GRID_X, GRID_Y, COLS * TILE, ROWS * TILE, P.black);

    // Hallway tiled floor (rows 5..9)
    rect(pxCtx, GRID_X + TILE, GRID_Y + 5 * TILE, (COLS - 2) * TILE, 5 * TILE, P.black);
    for (let y = 5; y <= 9; y++) {
      for (let x = 1; x < COLS - 1; x++) {
        if (BASE_GRID[tileKey(x, y)] === 0) {
          const tx = GRID_X + x * TILE;
          const ty = GRID_Y + y * TILE;
          rect(pxCtx, tx, ty, TILE, TILE, ((x + y) & 1) === 0 ? P.black : P.navy);
          dither(pxCtx, tx, ty, TILE, TILE, P.black, 0.5);
        }
      }
    }

    // Draw all 8 hospital rooms + furniture
    for (let i = 0; i < ROOMS.length; i++) {
      const r = ROOMS[i];
      drawRoomFurniture(pxCtx, r);

      const rx = GRID_X + r.x0 * TILE;
      const ry = GRID_Y + r.y0 * TILE;
      const rw = (r.x1 - r.x0 + 1) * TILE;
      const rh = (r.y1 - r.y0 + 1) * TILE;

      // Active goal highlight or hover highlight
      if (i === goalRoomIdx) {
        outlineRect(pxCtx, rx, ry, rw, rh, blinkOn ? P.yellow : P.lime);
      } else if (i === hoveredRoomIdx) {
        outlineRect(pxCtx, rx, ry, rw, rh, P.blue);
      }
    }

    // --- A* Explored Frontier & Open Set Overlay ---
    if (showAStar && plan.closedOrder.length > 0) {
      const visibleCount = Math.max(1, Math.floor(plan.closedOrder.length * frontierReveal));
      for (let i = 0; i < visibleCount; i++) {
        const c = plan.closedOrder[i];
        const tx = GRID_X + c.x * TILE;
        const ty = GRID_Y + c.y * TILE;
        dither(pxCtx, tx + 1, ty + 1, TILE - 2, TILE - 2, P.blue, 0.25);
      }
      if (frontierReveal >= 0.85) {
        for (const o of plan.openSnapshot) {
          const tx = GRID_X + o.x * TILE;
          const ty = GRID_Y + o.y * TILE;
          outlineRect(pxCtx, tx + 2, ty + 2, TILE - 4, TILE - 4, P.lavender);
        }
      }
    }

    // --- Planned Path Breadcrumbs ---
    if (plan.found && plan.path.length > 1) {
      const startI = Math.max(0, pathIdx);
      for (let i = startI; i < plan.path.length - 1; i++) {
        const a = plan.path[i];
        const b = plan.path[i + 1];
        const ax = GRID_X + a.x * TILE + 5;
        const ay = GRID_Y + a.y * TILE + 5;
        const bx = GRID_X + b.x * TILE + 5;
        const by = GRID_Y + b.y * TILE + 5;
        line(pxCtx, ax, ay, bx, by, P.green);
      }
      for (let i = startI + 1; i < plan.path.length; i++) {
        const pt = plan.path[i];
        const cx = GRID_X + pt.x * TILE + 4;
        const cy = GRID_Y + pt.y * TILE + 4;
        const isGoal = i === plan.path.length - 1;
        rect(pxCtx, cx, cy, isGoal ? 3 : 2, isGoal ? 3 : 2, isGoal ? P.lime : P.yellow);
      }
    }

    // --- Walls & Pillars ---
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (BASE_GRID[tileKey(x, y)] === 1) {
          const tx = GRID_X + x * TILE;
          const ty = GRID_Y + y * TILE;
          rect(pxCtx, tx, ty, TILE, TILE, P.dgray);
          rect(pxCtx, tx + 1, ty + 1, TILE - 2, TILE - 3, P.lgray);
          rect(pxCtx, tx + 1, ty + TILE - 2, TILE - 2, 1, P.navy);
        }
      }
    }

    // Door threshold highlights
    for (const r of ROOMS) {
      for (const d of r.doors) {
        const tx = GRID_X + d.x * TILE;
        const ty = GRID_Y + d.y * TILE;
        rect(pxCtx, tx + 2, ty + 4, TILE - 4, 2, P.lavender);
      }
    }

    // --- Replan Alert Marker ---
    if (replanFlashTimer > 0 && replanTile) {
      const bx = GRID_X + replanTile.x * TILE;
      const by = GRID_Y + replanTile.y * TILE;
      outlineRect(pxCtx, bx, by, TILE, TILE, blinkOn ? P.orange : P.red);
      outlineRect(pxCtx, bx - 1, by - 1, TILE + 2, TILE + 2, P.yellow);
    }

    // --- Walking Hospital Nurses / Staff ---
    const nurseStepFrame = Math.floor(clock * 8) % 2 === 0;
    for (const n of nurses) {
      const nx = n.tx + (n.nextTx - n.tx) * n.moveT;
      const ny = n.ty + (n.nextTy - n.ty) * n.moveT;
      const sx = Math.round(GRID_X + nx * TILE + 2);
      const sy = Math.round(GRID_Y + ny * TILE + 1);
      const sprite = nurseStepFrame || (n.tx === n.nextTx && n.ty === n.nextTy) ? NURSE_SPRITE_A : NURSE_SPRITE_B;
      drawStringSprite(
        pxCtx,
        sprite,
        {
          W: P.white,
          P: n.variant === 'pink' ? P.pink : P.blue,
          B: n.variant === 'pink' ? P.red : P.blue,
          K: P.navy,
        },
        sx,
        sy,
        1
      );
    }

    // --- Autonomous Hospital Delivery Robot ---
    const rxTile = robotMoving ? robotTx + (robotNextTx - robotTx) * robotMoveT : robotTx;
    const ryTile = robotMoving ? robotTy + (robotNextTy - robotTy) * robotMoveT : robotTy;
    const rpx = Math.round(GRID_X + rxTile * TILE + 2);
    const rpy = Math.round(GRID_Y + ryTile * TILE + 1);

    const ledCol = replanFlashTimer > 0 ? P.orange : deliveredFlashTimer > 0 ? P.lime : P.blue;
    drawStringSprite(
      pxCtx,
      ROBOT_SPRITE,
      {
        L: ledCol,
        W: P.white,
        K: P.navy,
        B: P.blue,
        G: P.lgray,
      },
      rpx,
      rpy,
      1
    );

    // Carried medical supply box (red cross parcel) when en route
    if (deliveryPauseTimer <= 0) {
      rect(pxCtx, rpx + 1, rpy + 4, 4, 3, P.peach);
      px(pxCtx, rpx + 2, rpy + 5, P.red);
      px(pxCtx, rpx + 3, rpy + 5, P.red);
    }

    // Directional sensor pixel
    const eyeX = rpx + 3 + Math.sign(robotDirX) * 2;
    const eyeY = rpy + 3 + Math.sign(robotDirY);
    px(pxCtx, eyeX, eyeY, P.yellow);

    // Floating REPLAN! or OK! badge near robot
    if (replanFlashTimer > 0) {
      const bx = Math.max(GRID_X + 18, Math.min(GRID_X + COLS * TILE - 22, rpx + 3));
      const by = Math.max(GRID_Y + 4, rpy - 10);
      rect(pxCtx, bx - 17, by, 34, 9, P.orange);
      outlineRect(pxCtx, bx - 17, by, 34, 9, P.black);
      label(hiCtx, 'REPLAN!', bx, by + 1, 7, P.black, 'VT323', 'center', 'top');
    } else if (deliveredFlashTimer > 0) {
      const bx = Math.max(GRID_X + 14, Math.min(GRID_X + COLS * TILE - 14, rpx + 3));
      const by = Math.max(GRID_Y + 4, rpy - 10);
      rect(pxCtx, bx - 11, by, 22, 9, P.lime);
      label(hiCtx, '+OK', bx, by + 1, 7, P.black, 'VT323', 'center', 'top');
    }

    // --- Room Labels (drawn on hi-res overlay cleanly on each room's dark strip) ---
    for (let i = 0; i < ROOMS.length; i++) {
      const r = ROOMS[i];
      const rx = GRID_X + r.x0 * TILE;
      const ry = GRID_Y + r.y0 * TILE;
      const rw = (r.x1 - r.x0 + 1) * TILE;
      const rh = (r.y1 - r.y0 + 1) * TILE;
      const ly = r.labelRow === 'top' ? ry + 2 : ry + rh - 9;
      const col = i === goalRoomIdx ? P.yellow : i === hoveredRoomIdx ? P.blue : P.white;
      label(hiCtx, r.name, rx + rw / 2, ly, 7, col, 'VT323', 'center', 'top');
    }

    // --- Bottom Legend & Click Hint Bar (below hospital grid) ---
    const legY = GRID_Y + ROWS * TILE + 3;
    const legH = LOW_H - legY - 4;
    rect(pxCtx, GRID_X, legY, COLS * TILE, legH, P.navy);
    outlineRect(pxCtx, GRID_X, legY, COLS * TILE, legH, P.dgray);

    // Tiny legend swatches
    rect(pxCtx, GRID_X + 6, legY + 5, 5, 5, P.white);
    px(pxCtx, GRID_X + 8, legY + 6, P.blue);
    label(hiCtx, 'AMR', GRID_X + 14, legY + 3, 7, P.white, 'VT323', 'left', 'top');

    rect(pxCtx, GRID_X + 44, legY + 5, 5, 5, P.white);
    px(pxCtx, GRID_X + 46, legY + 7, P.pink);
    label(hiCtx, 'STAFF', GRID_X + 52, legY + 3, 7, P.pink, 'VT323', 'left', 'top');

    dither(pxCtx, GRID_X + 94, legY + 5, 6, 5, P.blue, 0.5);
    label(hiCtx, 'A* EXP', GRID_X + 103, legY + 3, 7, P.blue, 'VT323', 'left', 'top');

    rect(pxCtx, GRID_X + 148, legY + 6, 7, 2, P.yellow);
    label(hiCtx, 'PATH', GRID_X + 158, legY + 3, 7, P.yellow, 'VT323', 'left', 'top');

    label(hiCtx, 'CLICK ANY ROOM TO DISPATCH ROBOT', GRID_X + (COLS * TILE) / 2, legY + 16, 7, P.lgray, 'VT323', 'center', 'top');

    // --- Right Research Simulator Sidebar ---
    const sbX = 248;
    const sbY = 22;
    const sbW = 88;
    const sbH = 184;
    rect(pxCtx, sbX, sbY, sbW, sbH, P.navy);
    outlineRect(pxCtx, sbX, sbY, sbW, sbH, P.dgray);

    // Header badge: JAVA AI + SIM
    rect(pxCtx, sbX + 3, sbY + 3, sbW - 6, 13, P.black);
    outlineRect(pxCtx, sbX + 3, sbY + 3, sbW - 6, 13, P.blue);
    label(hiCtx, 'JAVA AI + SIM', sbX + sbW / 2, sbY + 5, 7, P.yellow, 'VT323', 'center', 'top');

    // Trial / Data-Log Counter
    const runBoxY = sbY + 19;
    rect(pxCtx, sbX + 3, runBoxY, sbW - 6, 33, P.black);
    outlineRect(pxCtx, sbX + 3, runBoxY, sbW - 6, 33, P.lavender);
    label(hiCtx, 'SIMULATED', sbX + sbW / 2, runBoxY + 2, 6, P.lgray, 'VT323', 'center', 'top');
    label(hiCtx, 'EXPERIMENT RUNS', sbX + sbW / 2, runBoxY + 10, 6, P.lgray, 'VT323', 'center', 'top');
    const runStr = `#${String(experimentRuns).padStart(4, '0')}`;
    label(hiCtx, runStr, sbX + sbW / 2, runBoxY + 20, 7, P.lime, 'PS2P', 'center', 'top');

    // Live Metrics Block
    const metY = runBoxY + 36;
    rect(pxCtx, sbX + 3, metY, sbW - 6, 56, P.black);
    outlineRect(pxCtx, sbX + 3, metY, sbW - 6, 56, P.dgray);

    const drawMetricRow = (rowIdx: number, key: string, val: string, valCol: string) => {
      const y = metY + 4 + rowIdx * 13;
      label(hiCtx, key, sbX + 7, y, 7, P.lgray, 'VT323', 'left', 'top');
      label(hiCtx, val, sbX + sbW - 7, y, 7, valCol, 'VT323', 'right', 'top');
    };

    const remainingPath = plan.found ? Math.max(0, plan.path.length - 1 - pathIdx) : 0;
    drawMetricRow(0, 'DELIVERIES', String(deliveries), P.lime);
    drawMetricRow(1, 'REPLANS', String(totalReplans), totalReplans > 0 ? P.orange : P.lgray);
    drawMetricRow(2, 'PATH LEN', String(remainingPath), P.yellow);
    drawMetricRow(3, 'NODES EXP', String(plan.nodesExpanded), P.blue);

    // Scrolling 4-line CSV-like experiment log
    const logY = metY + 59;
    const logH = sbY + sbH - logY - 3;
    rect(pxCtx, sbX + 3, logY, sbW - 6, logH, P.black);
    outlineRect(pxCtx, sbX + 3, logY, sbW - 6, logH, P.dgray);

    label(hiCtx, 'TRIAL_LOG.CSV', sbX + 6, logY + 2, 6, P.lavender, 'VT323', 'left', 'top');
    line(pxCtx, sbX + 5, logY + 11, sbX + sbW - 6, logY + 11, P.dgray);

    for (let i = 0; i < expLog.length; i++) {
      const e = expLog[i];
      const ly = logY + 14 + i * 12;
      const runTag = String(e.run).padStart(2, '0');
      const lineStr = `r#${runTag} OK ${e.steps}st ${e.replans}rp`;
      const rowCol = i === expLog.length - 1 ? P.lime : e.replans > 0 ? P.peach : P.lgray;
      label(hiCtx, lineStr, sbX + 6, ly, 6, rowCol, 'VT323', 'left', 'top');
    }
  };

  const findRoomAtLowCoords = (lx: number, ly: number): number => {
    const tx = Math.floor((lx - GRID_X) / TILE);
    const ty = Math.floor((ly - GRID_Y) / TILE);
    for (let i = 0; i < ROOMS.length; i++) {
      const r = ROOMS[i];
      if (tx >= r.x0 && tx <= r.x1 && ty >= r.y0 && ty <= r.y1) {
        return i;
      }
    }
    return -1;
  };

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    update: (dt) => {
      if (!playing) return;
      stepSimulation(dt * speed);
    },
    draw,
    illustrativeNote: 'illustrative A* hospital navigation simulator',
    onPointer: (evt, lx, ly) => {
      if (evt.type === 'move') {
        const idx = findRoomAtLowCoords(lx, ly);
        if (idx !== hoveredRoomIdx) {
          hoveredRoomIdx = idx;
          stage.canvas.style.cursor = idx >= 0 ? 'pointer' : 'default';
          if (!playing) stage.renderNow();
        }
      } else if (evt.type === 'leave') {
        if (hoveredRoomIdx !== -1) {
          hoveredRoomIdx = -1;
          stage.canvas.style.cursor = 'default';
          if (!playing) stage.renderNow();
        }
      } else if (evt.type === 'click') {
        const idx = findRoomAtLowCoords(lx, ly);
        if (idx >= 0) {
          dispatchToRoom(idx, !playing);
          stage.renderNow();
        }
      }
    },
  });

  const controls = makePlaybackControls({
    root,
    initialPlaying,
    onPlayToggle: (p) => {
      playing = p;
      if (playing) {
        stage.start();
      } else {
        stage.stop();
        stage.renderNow();
      }
    },
    onStep: () => {
      stepSimulation(0.28);
      stage.renderNow();
    },
    onReset: resetAll,
    onSpeedChange: (sp) => {
      speed = sp;
    },
    extra: [
      {
        type: 'button',
        id: 'randomGoal',
        label: 'RANDOM GOAL',
        onClick: () => {
          pickRandomGoalRoom();
          stage.renderNow();
        },
      },
      {
        type: 'slider',
        id: 'staff',
        label: 'STAFF',
        min: 1,
        max: 6,
        step: 1,
        value: staffCount,
        format: (v) => String(v),
        onChange: (v) => {
          staffCount = v;
          syncNurses(staffCount);
          if (!playing) {
            computePlan(true);
            stage.renderNow();
          }
        },
      },
      {
        type: 'toggle',
        id: 'showAStar',
        label: 'SHOW A*',
        value: showAStar,
        onChange: (v) => {
          showAStar = v;
          stage.renderNow();
        },
      },
    ],
  });

  // Initialize simulation state
  syncNurses(staffCount);
  computePlan(true);
  if (opts.reducedMotion) {
    // Advance slightly so initial static frame shows robot cruising down the hallway with A* path
    for (let i = 0; i < 40; i++) stepSimulation(0.05);
    stage.renderNow();
  }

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
