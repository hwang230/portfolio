import { makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, line, outlineRect, px, rect } from '../engine/pixel';
import { createPixelStage, label } from '../engine/stage';
import type { AnimFactory, AnimInstance } from './types';

interface StageDef {
  id: number;
  shortName: string;
  fullName: string;
  yTop: number;
  yBot: number;
  isBeol: boolean;
}

const STAGES: readonly StageDef[] = [
  { id: 0, shortName: '0 Si SUB', fullName: 'Si Substrate', yTop: 176, yBot: 202, isBeol: false },
  { id: 1, shortName: '1 OD+STI', fullName: 'OD / Active + STI', yTop: 160, yBot: 176, isBeol: false },
  { id: 2, shortName: '2 GATE', fullName: 'Gate Stack (HKMG)', yTop: 144, yBot: 160, isBeol: false },
  { id: 3, shortName: '3 M0/CO', fullName: 'Contacts (M0/CO)', yTop: 128, yBot: 144, isBeol: false },
  { id: 4, shortName: '4 BEOL M1', fullName: 'BEOL M1 + Via0', yTop: 111, yBot: 128, isBeol: true },
  { id: 5, shortName: '5 BEOL M2', fullName: 'BEOL M2 + Via1', yTop: 94, yBot: 111, isBeol: true },
  { id: 6, shortName: '6 BEOL M3', fullName: 'BEOL M3 + Via2', yTop: 77, yBot: 94, isBeol: true },
  { id: 7, shortName: '7 BEOL M4', fullName: 'BEOL M4 + Via3', yTop: 60, yBot: 77, isBeol: true },
  { id: 8, shortName: '8 M5+PASS', fullName: 'BEOL M5 + Passiv.', yTop: 38, yBot: 60, isBeol: true },
];

const LOW_W = 340;
const LOW_H = 210;

// Cross-section viewport bounds
const VP_X = 6;
const VP_Y = 20;
const VP_W = 228;
const VP_H = 186;
const WAFER_X0 = 14;
const WAFER_X1 = 226;
const WAFER_W = WAFER_X1 - WAFER_X0;
const WAFER_CX = Math.floor((WAFER_X0 + WAFER_X1) / 2);

const DRC_THRESHOLD = 68;

interface MetalLine {
  x: number;
  w: number;
  viaX: number;
  viaW: number;
}

function computeBeolGeometry(layerIdx: number, muPush: number): {
  lines: MetalLine[];
  pitchPx: number;
  spacePx: number;
} {
  // layerIdx: 0=M1, 1=M2, 2=M3, 3=M4, 4=M5
  const scale = muPush / 100;
  const basePitch = [24, 27, 30, 34, 40][layerIdx] ?? 26;
  const baseWidth = [11, 13, 15, 17, 21][layerIdx] ?? 12;
  // Width scales slightly slower than pitch so spacing shrinks aggressively under Mu Rule Push
  const pitch = Math.max(10, basePitch * scale);
  const lineW = Math.max(6, Math.round(baseWidth * (0.68 + 0.32 * scale)));
  const viaW = Math.max(3, Math.round(lineW * 0.42));

  const count = Math.max(3, Math.floor((WAFER_W - 16) / pitch));
  const totalSpan = (count - 1) * pitch + lineW;
  const startX = WAFER_CX - totalSpan / 2 + (layerIdx % 2 === 1 ? pitch * 0.22 : 0);

  const lines: MetalLine[] = [];
  for (let i = 0; i < count; i++) {
    const x = Math.round(startX + i * pitch);
    if (x < WAFER_X0 + 4 || x + lineW > WAFER_X1 - 4) continue;
    const viaX = Math.round(x + (lineW - viaW) / 2);
    lines.push({ x, w: lineW, viaX, viaW });
  }
  const spacePx = pitch - lineW;
  return { lines, pitchPx: pitch, spacePx };
}

function getProcessPhase(progress: number): 'DEPOSIT' | 'ETCH' | 'CMP' | 'READY' {
  if (progress >= 0.99) return 'READY';
  if (progress < 0.4) return 'DEPOSIT';
  if (progress < 0.72) return 'ETCH';
  return 'CMP';
}

const factory: AnimFactory = (root: HTMLElement, opts: { reducedMotion: boolean }): AnimInstance => {
  const initialPlaying = !opts.reducedMotion;

  let playing = initialPlaying;
  let speed = 1;
  let currentStep = opts.reducedMotion ? 8 : 1;
  let phaseProgress = opts.reducedMotion ? 1 : 0;
  let holdTimer = 0;
  let clock = 0;

  let muPush = 80;
  let temLens = false;
  let warpageView = false;
  let tempC = 250;

  // Pointer for TEM magnifier
  let pointerX = WAFER_CX;
  let pointerY = 104;
  let pointerActive = false;

  // Smoothly animated warpage in micrometers
  const calcTargetWarpage = (): number => {
    // Neutral Cu/ILD film stress temperature ~190 C
    // Below 190 C: tensile film -> concave upward bow (+um)
    // Above 190 C: compressive film -> convex downward bow (-um)
    const metalDensityBoost = 1 + ((100 - muPush) / 100) * 0.35;
    return Math.round((190 - tempC) * 0.96 * metalDensityBoost);
  };
  let displayWarpUm = calcTargetWarpage();

  const isDrcRisk = (): boolean => muPush < DRC_THRESHOLD && currentStep >= 4;

  const advanceStep = (instantComplete: boolean) => {
    currentStep = (currentStep + 1) % STAGES.length;
    if (currentStep === 0) {
      phaseProgress = 1;
      holdTimer = 0;
    } else {
      phaseProgress = instantComplete ? 1 : 0;
      holdTimer = 0;
    }
  };

  const resetAll = () => {
    currentStep = opts.reducedMotion ? 8 : 1;
    phaseProgress = opts.reducedMotion ? 1 : 0;
    holdTimer = 0;
    clock = 0;
    muPush = 80;
    tempC = 250;
    displayWarpUm = calcTargetWarpage();
    controls.setValue('muPush', muPush);
    controls.setValue('tempC', tempC);
    stage.renderNow();
  };

  const update = (dt: number) => {
    const sDt = dt * speed;
    clock += sDt;

    // Smooth thermal warpage convergence
    const targetWarp = calcTargetWarpage();
    const diff = targetWarp - displayWarpUm;
    if (Math.abs(diff) < 0.25) {
      displayWarpUm = targetWarp;
    } else {
      displayWarpUm += diff * Math.min(1, dt * 6);
    }

    if (!playing || warpageView) return;

    if (currentStep === 0) {
      holdTimer += sDt;
      if (holdTimer >= 0.7) {
        currentStep = 1;
        phaseProgress = 0;
        holdTimer = 0;
      }
      return;
    }

    if (phaseProgress < 1) {
      // ~2.3 seconds per process step at 1x
      phaseProgress = Math.min(1, phaseProgress + sDt * 0.43);
    } else {
      holdTimer += sDt;
      const pauseDuration = currentStep === STAGES.length - 1 ? 2.4 : 0.65;
      if (holdTimer >= pauseDuration) {
        holdTimer = 0;
        if (currentStep === STAGES.length - 1) {
          currentStep = 0;
          phaseProgress = 1;
        } else {
          currentStep += 1;
          phaseProgress = 0;
        }
      }
    }
  };

  // --- Drawing helpers for wafer cross-section ---

  const drawSubstrate = (ctx: CanvasRenderingContext2D) => {
    const st = STAGES[0];
    rect(ctx, WAFER_X0, st.yTop, WAFER_W, st.yBot - st.yTop, P.dgray);
    dither(ctx, WAFER_X0 + 1, st.yTop + 2, WAFER_W - 2, st.yBot - st.yTop - 3, P.navy, 0.25);
    rect(ctx, WAFER_X0, st.yTop, WAFER_W, 1, P.lgray);
    // Subtle crystalline lattice ticks
    for (let x = WAFER_X0 + 8; x < WAFER_X1 - 6; x += 14) {
      px(ctx, x, st.yTop + 10, P.lavender);
      px(ctx, x + 7, st.yTop + 18, P.lgray);
    }
  };

  const drawOdSti = (ctx: CanvasRenderingContext2D, prog: number) => {
    const st = STAGES[1];
    const h = st.yBot - st.yTop;
    const buildFrac = Math.min(1, prog / 0.4);
    const curH = Math.max(1, Math.round(h * buildFrac));
    const yStart = st.yBot - curH;

    // STI oxide trench background
    rect(ctx, WAFER_X0, yStart, WAFER_W, curH, P.navy);
    dither(ctx, WAFER_X0, yStart, WAFER_W, curH, P.blue, 0.25);

    // Active OD silicon islands
    const etchDone = prog >= 0.4 ? Math.min(1, (prog - 0.4) / 0.32) : 0.4;
    const islandXs = [26, 62, 102, 144, 184];
    const islandW = 24;
    for (const ix of islandXs) {
      const ih = Math.round(curH * (0.5 + 0.5 * etchDone));
      const iy = st.yBot - ih;
      rect(ctx, ix, iy, islandW, ih, P.lgray);
      rect(ctx, ix + 1, iy, islandW - 2, 2, P.peach); // doped source/drain diffusion
      rect(ctx, ix, iy, 1, ih, P.dgray);
      rect(ctx, ix + islandW - 1, iy, 1, ih, P.dgray);
    }

    if (prog >= 0.85) {
      rect(ctx, WAFER_X0, st.yTop, WAFER_W, 1, P.lavender);
    }
  };

  const drawGateStack = (ctx: CanvasRenderingContext2D, prog: number) => {
    const st = STAGES[2];
    const h = st.yBot - st.yTop;
    const depFrac = Math.min(1, prog / 0.4);
    const curH = Math.max(1, Math.round(h * depFrac));
    const yStart = st.yBot - curH;

    // PMD dielectric
    rect(ctx, WAFER_X0, yStart, WAFER_W, curH, P.navy);
    dither(ctx, WAFER_X0, yStart, WAFER_W, curH, P.dgray, 0.25);

    // HKMG gates centered over active islands
    const islandCenters = [38, 74, 114, 156, 196];
    const etched = prog >= 0.42;
    for (const gx of islandCenters) {
      const gw = etched ? 8 : 14;
      const gh = Math.max(2, curH - 2);
      const gy = st.yBot - gh;
      // Spacers
      if (etched) {
        rect(ctx, gx - 6, gy + 1, 2, gh - 1, P.lgray);
        rect(ctx, gx + 4, gy + 1, 2, gh - 1, P.lgray);
      }
      // High-K oxide base
      rect(ctx, gx - Math.floor(gw / 2), st.yBot - 2, gw, 2, P.yellow);
      // Metal gate body
      rect(ctx, gx - Math.floor(gw / 2), gy, gw, Math.max(1, gh - 2), P.plum);
      rect(ctx, gx - Math.floor(gw / 2) + 1, gy + 1, Math.max(1, gw - 2), 2, P.pink);
      // Silicide cap
      if (prog >= 0.72) {
        rect(ctx, gx - Math.floor(gw / 2), gy, gw, 2, P.lavender);
      }
    }
  };

  const drawContacts = (ctx: CanvasRenderingContext2D, prog: number) => {
    const st = STAGES[3];
    const h = st.yBot - st.yTop;
    const depFrac = Math.min(1, prog / 0.4);
    const curH = Math.max(1, Math.round(h * depFrac));
    const yStart = st.yBot - curH;

    // ILD0 dielectric
    rect(ctx, WAFER_X0, yStart, WAFER_W, curH, P.navy);
    dither(ctx, WAFER_X0, yStart, WAFER_W, curH, P.plum, 0.25);

    // Tungsten M0/CO plugs landing on OD and gates
    if (prog >= 0.35) {
      const etchDepth = prog < 0.72 ? (prog - 0.35) / 0.37 : 1;
      const plugH = Math.max(2, Math.round(h * etchDepth));
      const plugXs = [30, 38, 46, 66, 74, 82, 106, 114, 122, 148, 156, 164, 188, 196, 204];
      for (const cx of plugXs) {
        const py = st.yTop + (h - plugH);
        rect(ctx, cx - 2, py, 4, plugH, P.dgray);
        rect(ctx, cx - 1, py, 2, plugH, P.lgray);
        if (prog >= 0.75) {
          px(ctx, cx - 1, st.yTop, P.white);
          px(ctx, cx, st.yTop, P.white);
        }
      }
    }
  };

  const drawBeolLayer = (ctx: CanvasRenderingContext2D, stageIdx: number, prog: number, blinkOn: boolean) => {
    const st = STAGES[stageIdx];
    const layerIdx = stageIdx - 4; // 0..4 for M1..M5
    const isTop = stageIdx === 8;
    const passH = isTop ? 6 : 0;
    const metalYTop = st.yTop + passH;
    const viaH = 5;
    const metalH = st.yBot - metalYTop - viaH;
    const totalBeolH = st.yBot - metalYTop;

    const depFrac = Math.min(1, prog / 0.4);
    const curH = Math.max(1, Math.round(totalBeolH * depFrac));
    const yStart = st.yBot - curH;

    // Inter-layer dielectric (ILD)
    rect(ctx, WAFER_X0, yStart, WAFER_W, curH, P.navy);
    dither(
      ctx,
      WAFER_X0,
      yStart,
      WAFER_W,
      curH,
      layerIdx % 2 === 0 ? P.dgray : P.lavender,
      0.25
    );
    // Etch-stop liner at bottom of ILD
    rect(ctx, WAFER_X0, st.yBot - 1, WAFER_W, 1, P.lavender);

    const { lines } = computeBeolGeometry(layerIdx, muPush);
    const drcHot = muPush < DRC_THRESHOLD;

    // Dual-damascene Cu fill visible after etch begins
    if (prog >= 0.36) {
      const fillFrac = prog < 0.72 ? (prog - 0.36) / 0.36 : 1;
      const cmpSweep = prog >= 0.72 && prog < 0.96 ? (prog - 0.72) / 0.24 : prog >= 0.96 ? 1 : 0;
      const sweepX = WAFER_X0 + Math.round(WAFER_W * cmpSweep);

      // Overburden Cu cap before CMP sweeps past it
      if (prog >= 0.62 && prog < 0.96) {
        const obStart = Math.max(WAFER_X0, sweepX);
        if (obStart < WAFER_X1) {
          rect(ctx, obStart, metalYTop - 2, WAFER_X1 - obStart, 3, P.orange);
          rect(ctx, obStart, metalYTop - 2, WAFER_X1 - obStart, 1, P.yellow);
        }
      }

      for (let i = 0; i < lines.length; i++) {
        const m = lines[i];
        // Via plug
        const vh = Math.max(1, Math.round(viaH * fillFrac));
        rect(ctx, m.viaX, st.yBot - vh, m.viaW, vh, P.brown);
        if (m.viaW >= 3) {
          rect(ctx, m.viaX + 1, st.yBot - vh, m.viaW - 2, vh, P.orange);
        }

        // Metal trench
        const mh = Math.max(2, Math.round(metalH * fillFrac));
        const my = metalYTop + (metalH - mh);
        // Barrier liner (TaN)
        rect(ctx, m.x, my, m.w, mh, P.brown);
        // Copper fill
        if (m.w > 2 && mh > 2) {
          rect(ctx, m.x + 1, my, m.w - 2, mh - 1, P.orange);
          // Specular copper top highlight
          rect(ctx, m.x + 1, my, m.w - 2, 1, P.yellow);
          // Subtle grain dither
          if (mh > 4) {
            dither(ctx, m.x + 1, my + 2, m.w - 2, mh - 3, P.peach, 0.25);
          }
        }

        // Highlight risky tight DRC spacing between neighboring lines & via enclosure
        if (drcHot && prog >= 0.72) {
          if (i < lines.length - 1) {
            const next = lines[i + 1];
            const gapX = m.x + m.w;
            const gapW = next.x - gapX;
            if (gapW > 0 && gapW <= 7) {
              if (blinkOn) {
                rect(ctx, gapX, metalYTop + 1, gapW, metalH - 2, P.red);
                px(ctx, gapX + Math.floor(gapW / 2), metalYTop - 1, P.yellow);
              } else {
                dither(ctx, gapX, metalYTop + 1, gapW, metalH - 2, P.red, 0.5);
              }
            }
          }
          // Via enclosure corner risk indicator
          if (blinkOn && m.w - m.viaW <= 5) {
            px(ctx, m.viaX - 1, st.yBot - viaH, P.red);
            px(ctx, m.viaX + m.viaW, st.yBot - viaH, P.red);
          }
        }
      }
    }

    // Top SiN/oxide passivation cap on Stage 8
    if (isTop && prog >= 0.88) {
      const pFrac = Math.min(1, (prog - 0.88) / 0.12);
      const ph = Math.max(1, Math.round(passH * pFrac));
      const py = metalYTop - ph;
      rect(ctx, WAFER_X0, py, WAFER_W, ph, P.green);
      dither(ctx, WAFER_X0, py, WAFER_W, ph, P.blue, 0.5);
      rect(ctx, WAFER_X0, py, WAFER_W, 1, P.lime);
    }
  };

  const drawProcessOverlay = (ctx: CanvasRenderingContext2D, st: StageDef, prog: number) => {
    const phase = getProcessPhase(prog);
    if (phase === 'READY') return;

    const surfaceY = st.yTop;
    const showerY = VP_Y + 4;

    if (phase === 'DEPOSIT') {
      // Showerhead emitter bar
      rect(ctx, WAFER_X0 + 6, showerY, WAFER_W - 12, 4, P.dgray);
      rect(ctx, WAFER_X0 + 8, showerY + 3, WAFER_W - 16, 1, P.lgray);
      // Falling deposition precursor pixels
      const t = clock * 48;
      for (let i = 0; i < 28; i++) {
        const seed = (i * 37) % (WAFER_W - 16);
        const x = WAFER_X0 + 8 + seed;
        const span = Math.max(8, surfaceY - (showerY + 5));
        const y = showerY + 5 + Math.floor((t + i * 19) % span);
        const col = st.isBeol ? (i % 3 === 0 ? P.yellow : P.orange) : i % 2 === 0 ? P.blue : P.white;
        px(ctx, x, y, col);
        if (y + 1 < surfaceY) px(ctx, x, y + 1, P.lavender);
      }
    } else if (phase === 'ETCH') {
      // Plasma glow bar at top
      rect(ctx, WAFER_X0 + 4, showerY, WAFER_W - 8, 5, P.plum);
      dither(ctx, WAFER_X0 + 4, showerY, WAFER_W - 8, 5, P.pink, 0.5);
      // Vertical ion etch beams
      const pulse = Math.floor(clock * 14);
      for (let i = 0; i < 12; i++) {
        const bx = WAFER_X0 + 12 + i * 17 + ((pulse + i) % 3) - 1;
        if (bx >= WAFER_X1 - 4) continue;
        const col = (i + pulse) % 2 === 0 ? P.pink : P.blue;
        line(ctx, bx, showerY + 5, bx, surfaceY + 4, col);
        // Ion impact spark at etch front
        px(ctx, bx, surfaceY + 4, P.white);
        px(ctx, bx - 1, surfaceY + 3, P.yellow);
        px(ctx, bx + 1, surfaceY + 3, P.yellow);
      }
    } else if (phase === 'CMP') {
      // Sweeping CMP planarization roller/pad across top surface
      const t = Math.min(1, (prog - 0.72) / 0.24);
      const padW = 30;
      const headX = WAFER_X0 + Math.round((WAFER_W - padW) * t);
      const headY = surfaceY - 11;

      // Support gantry rail
      rect(ctx, WAFER_X0, headY - 4, WAFER_W, 2, P.dgray);
      // CMP carrier spindle
      rect(ctx, headX + 12, headY - 4, 6, 6, P.lgray);
      // CMP polishing head
      rect(ctx, headX, headY + 2, padW, 7, P.dgray);
      outlineRect(ctx, headX, headY + 2, padW, 7, P.white);
      // Rotating slurry pad grooves
      const grooveOff = Math.floor(clock * 24) % 4;
      for (let gx = headX + 2 + grooveOff; gx < headX + padW - 2; gx += 4) {
        rect(ctx, gx, headY + 8, 2, 2, P.blue);
      }
      // Slurry spray droplets trailing behind head
      for (let s = 0; s < 5; s++) {
        const sx = headX - 2 - ((Math.floor(clock * 30) + s * 5) % 14);
        const sy = surfaceY - 1 - (s % 3);
        if (sx >= WAFER_X0) px(ctx, sx, sy, s % 2 === 0 ? P.blue : P.white);
      }
    }
  };

  // --- TEM Magnifier Lens (2x grayscale magnification with atomic lattice & reticle) ---
  const drawTemLens = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const r = 28;
    const cx = Math.max(VP_X + r + 3, Math.min(VP_X + VP_W - r - 3, Math.round(pointerX)));
    const cy = Math.max(VP_Y + r + 3, Math.min(VP_Y + VP_H - r - 3, Math.round(pointerY)));

    const sampleR = Math.ceil(r / 2) + 2;
    const sx0 = Math.max(0, cx - sampleR);
    const sy0 = Math.max(0, cy - sampleR);
    const sw = Math.min(LOW_W - sx0, sampleR * 2 + 1);
    const sh = Math.min(LOW_H - sy0, sampleR * 2 + 1);
    const img = pxCtx.getImageData(sx0, sy0, sw, sh);
    const data = img.data;

    // Render 2x zoomed TEM grayscale inside circular aperture
    for (let dy = -r; dy <= r; dy++) {
      const distSqBase = dy * dy;
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + distSqBase > r * r) continue;
        const srcX = Math.max(0, Math.min(sw - 1, Math.round(cx + dx * 0.5) - sx0));
        const srcY = Math.max(0, Math.min(sh - 1, Math.round(cy + dy * 0.5) - sy0));
        const idx = (srcY * sw + srcX) * 4;
        const cr = data[idx];
        const cg = data[idx + 1];
        const cb = data[idx + 2];

        // Bright-field TEM contrast: dense metals (orange/brown/red/yellow) absorb electrons -> darker,
        // dielectrics (navy/blue) -> lighter gray, plus crisp atomic-lattice dither
        const isCu = cr > 160 && cg > 70 && cb < 100;
        const isBarrier = cr > 130 && cg < 110 && cb < 80;
        const isDrc = cr > 220 && cg < 40 && cb < 100;
        const luma = 0.299 * cr + 0.587 * cg + 0.114 * cb;

        const gx = cx + dx;
        const gy = cy + dy;
        const lattice = ((gx + gy) & 1) === 0;
        const fineGrid = (gx & 1) === 0 && (gy & 1) === 0;

        let outColor: string;
        if (isDrc) {
          // Highlight DRC defect even inside TEM as stark bright/dark void contrast
          outColor = lattice ? P.white : P.black;
        } else if (isBarrier) {
          outColor = P.black;
        } else if (isCu) {
          // Copper grain with atomic-lattice contrast
          outColor = fineGrid ? P.lgray : lattice ? P.dgray : P.black;
        } else if (luma < 45) {
          // Dark background or ILD -> light bright-field TEM silicon/oxide
          outColor = fineGrid ? P.white : P.lgray;
        } else if (luma < 120) {
          outColor = lattice ? P.lgray : P.dgray;
        } else {
          outColor = fineGrid ? P.dgray : P.lgray;
        }

        pxCtx.fillStyle = outColor;
        pxCtx.fillRect(gx, gy, 1, 1);
      }
    }

    // TEM crosshair reticle (dashed)
    for (let i = -r + 5; i <= r - 5; i += 3) {
      if (Math.abs(i) < 4) continue;
      px(pxCtx, cx + i, cy, P.black);
      px(pxCtx, cx, cy + i, P.black);
      if ((i & 1) === 0) {
        px(pxCtx, cx + i, cy - 1, P.white);
        px(pxCtx, cx + 1, cy + i, P.white);
      }
    }
    // Center reticle box
    outlineRect(pxCtx, cx - 3, cy - 3, 7, 7, P.white);

    // 10nm scale bar inside bottom of TEM lens
    rect(pxCtx, cx - 10, cy + r - 10, 20, 4, P.black);
    rect(pxCtx, cx - 8, cy + r - 8, 16, 1, P.white);
    px(pxCtx, cx - 8, cy + r - 9, P.white);
    px(pxCtx, cx + 7, cy + r - 9, P.white);

    // Double circular lens bezel
    for (let dy = -r - 2; dy <= r + 2; dy++) {
      for (let dx = -r - 2; dx <= r + 2; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r && d2 <= (r + 1) * (r + 1)) {
          px(pxCtx, cx + dx, cy + dy, P.white);
        } else if (d2 > (r + 1) * (r + 1) && d2 <= (r + 2.3) * (r + 2.3)) {
          px(pxCtx, cx + dx, cy + dy, P.dgray);
        }
      }
    }

    // Crisp TEM readout tag above or below lens
    const tagY = cy - r - 11 >= VP_Y + 2 ? cy - r - 11 : cy + r + 4;
    rect(pxCtx, cx - 26, tagY, 52, 9, P.black);
    outlineRect(pxCtx, cx - 26, tagY, 52, 9, P.lgray);
    const cdNm = Math.round(14 * (muPush / 100));
    label(hiCtx, `TEM CD:${cdNm}nm`, cx, tagY + 1, 7, P.white, 'VT323', 'center', 'top');
    label(hiCtx, '10nm', cx, cy + r - 17, 6, P.black, 'VT323', 'center', 'top');
  };

  // --- Warpage View (300mm wafer bow vs temperature) ---
  const drawWarpageView = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    // Inspection chamber frame
    rect(pxCtx, 6, 20, LOW_W - 12, LOW_H - 25, P.black);
    outlineRect(pxCtx, 6, 20, LOW_W - 12, LOW_H - 25, P.dgray);

    // Subtle measurement grid inside chamber
    for (let gy = 40; gy <= 150; gy += 22) {
      for (let gx = 16; gx <= LOW_W - 16; gx += 6) {
        px(pxCtx, gx, gy, P.navy);
      }
    }

    const datumY = 104;
    const x0 = 36;
    const x1 = 304;
    const span = x1 - x0;
    const midX = Math.round((x0 + x1) / 2);

    // Reference flat datum line (dashed)
    for (let x = x0 - 12; x <= x1 + 12; x += 4) {
      rect(pxCtx, x, datumY, 2, 1, P.lavender);
    }
    label(hiCtx, '0um DATUM', x0 - 12, datumY - 10, 7, P.lavender, 'VT323', 'left', 'top');

    // Chuck support pins below wafer
    const pinXs = [104, 236];
    for (const pxPos of pinXs) {
      rect(pxCtx, pxPos - 3, 144, 7, 16, P.dgray);
      rect(pxCtx, pxPos - 1, 140, 3, 4, P.lgray);
      rect(pxCtx, pxPos - 8, 158, 17, 3, P.navy);
    }

    // Parabolic bow deflection:
    // displayWarpUm > 0 => smiley (edges UP, center DOWN)
    // displayWarpUm < 0 => frowny (edges DOWN, center UP)
    const maxBowPx = 30;
    const bowPx = Math.max(-maxBowPx, Math.min(maxBowPx, (displayWarpUm / 210) * maxBowPx));

    const yAt = (x: number): number => {
      const u = ((x - midX) / (span / 2)); // -1 .. +1
      // u^2 - 0.5: at edges = +0.5, at center = -0.5
      // When bowPx > 0 (smiley), edges move UP (smaller y) and center moves DOWN (larger y)
      return datumY - bowPx * (u * u - 0.5);
    };

    // Laser metrology measurement beams from top sensor bar
    rect(pxCtx, x0 + 20, 26, span - 40, 5, P.navy);
    outlineRect(pxCtx, x0 + 20, 26, span - 40, 5, P.dgray);
    const beamXs = [x0 + 18, midX, x1 - 18];
    for (const bx of beamXs) {
      const wy = Math.round(yAt(bx)) - 5;
      rect(pxCtx, bx - 1, 31, 3, 2, P.red);
      for (let by = 34; by < wy; by += 3) {
        px(pxCtx, bx, by, P.pink);
      }
      px(pxCtx, bx, wy, P.yellow);
    }
    label(hiCtx, 'OPTICAL BOW METROLOGY (300mm WAFER)', midX, 34, 7, P.lgray, 'VT323', 'center', 'top');

    // Render curved 300mm wafer profile (Si substrate + BEOL film stack)
    for (let x = x0; x <= x1; x++) {
      const cy = Math.round(yAt(x));
      // Si substrate (6px thick)
      rect(pxCtx, x, cy, 1, 6, P.dgray);
      px(pxCtx, x, cy + 5, P.navy);
      if ((x & 3) === 0) px(pxCtx, x, cy + 3, P.lgray);
      // BEOL film stack on top (4px thick)
      px(pxCtx, x, cy - 1, P.blue); // ILD
      px(pxCtx, x, cy - 2, P.orange); // Cu metal
      px(pxCtx, x, cy - 3, P.orange);
      px(pxCtx, x, cy - 4, (x & 1) === 0 ? P.yellow : P.peach); // Top specular
    }

    // Center & edge deflection caliper arrows
    const centerY = Math.round(yAt(midX));
    const edgeY = Math.round(yAt(x1));
    if (Math.abs(bowPx) > 2) {
      // Caliper at right edge
      const calX = x1 + 8;
      line(pxCtx, calX, datumY, calX, edgeY, P.yellow);
      rect(pxCtx, calX - 2, datumY, 5, 1, P.yellow);
      rect(pxCtx, calX - 2, edgeY, 5, 1, P.yellow);
      // Center line marker
      line(pxCtx, midX, datumY, midX, centerY, P.lime);
    }

    // Animated thermal stress arrows above the BEOL film
    const stressShift = Math.floor(clock * 14) % 6;
    if (displayWarpUm > 15) {
      // Tensile film stress: arrows pulling INWARD toward center ->  <-
      const col = P.blue;
      const ly = Math.round(yAt(midX - 58)) - 13;
      const ry = Math.round(yAt(midX + 58)) - 13;
      line(pxCtx, midX - 78 + stressShift, ly, midX - 42 + stressShift, ly, col);
      px(pxCtx, midX - 44 + stressShift, ly - 1, col);
      px(pxCtx, midX - 44 + stressShift, ly + 1, col);

      line(pxCtx, midX + 78 - stressShift, ry, midX + 42 - stressShift, ry, col);
      px(pxCtx, midX + 44 - stressShift, ry - 1, col);
      px(pxCtx, midX + 44 - stressShift, ry + 1, col);
      label(hiCtx, 'TENSILE FILM (SMILEY)', midX, 50, 8, P.blue, 'VT323', 'center', 'top');
    } else if (displayWarpUm < -15) {
      // Compressive film stress: arrows pushing OUTWARD <-  ->
      const col = P.orange;
      const ly = Math.round(yAt(midX - 58)) - 13;
      const ry = Math.round(yAt(midX + 58)) - 13;
      line(pxCtx, midX - 42 - stressShift, ly, midX - 78 - stressShift, ly, col);
      px(pxCtx, midX - 76 - stressShift, ly - 1, col);
      px(pxCtx, midX - 76 - stressShift, ly + 1, col);

      line(pxCtx, midX + 42 + stressShift, ry, midX + 78 + stressShift, ry, col);
      px(pxCtx, midX + 76 + stressShift, ry - 1, col);
      px(pxCtx, midX + 76 + stressShift, ry + 1, col);
      label(hiCtx, 'COMPRESSIVE FILM (FROWNY)', midX, 50, 8, P.orange, 'VT323', 'center', 'top');
    } else {
      label(hiCtx, 'NEAR-FLAT ZERO-STRESS', midX, 50, 8, P.lime, 'VT323', 'center', 'top');
    }

    // Bottom telemetry readout bar
    const panelY = 165;
    rect(pxCtx, 12, panelY, LOW_W - 24, 34, P.navy);
    outlineRect(pxCtx, 12, panelY, LOW_W - 24, 34, P.lavender);

    const roundedWarp = Math.round(displayWarpUm);
    const sign = roundedWarp > 0 ? '+' : '';
    const isWarn = Math.abs(roundedWarp) > 120;
    const statusCol = isWarn ? P.red : P.lime;

    label(hiCtx, `WARPAGE: ${sign}${roundedWarp} um`, 20, panelY + 4, 11, isWarn ? P.red : P.yellow, 'VT323', 'left', 'top');
    label(hiCtx, `TEMP: ${tempC}C  PITCH: ${muPush}%`, 20, panelY + 19, 7, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, 'CTE Cu:17 / Si:2.6 ppm/K', 142, panelY + 19, 7, P.lavender, 'VT323', 'left', 'top');

    // PASS / WARN integrity status badge on right
    const badgeX = 258;
    const badgeY = panelY + 6;
    rect(pxCtx, badgeX, badgeY, 62, 22, P.black);
    outlineRect(pxCtx, badgeX, badgeY, 62, 22, statusCol);
    label(hiCtx, isWarn ? 'WARN' : 'PASS', badgeX + 31, badgeY + 4, 7, statusCol, 'PS2P', 'center', 'top');
    label(hiCtx, isWarn ? '>120um' : 'OK', badgeX + 31, badgeY + 13, 7, P.lgray, 'VT323', 'center', 'top');
  };

  // --- Main draw ---
  const draw = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const blinkOn = Math.floor(clock * 6) % 2 === 0;
    const drcRisk = isDrcRisk();

    // Top header bar
    rect(pxCtx, 0, 0, LOW_W, 17, P.navy);
    rect(pxCtx, 0, 17, LOW_W, 1, P.lavender);

    const headerTitle = warpageView ? 'TSMC FAB // WAFER WARPAGE' : 'TSMC FAB // OD-BEOL STACK';
    label(hiCtx, headerTitle, 6, 5, 5, P.white, 'PS2P', 'left', 'top');

    if (warpageView) {
      const isWarn = Math.abs(Math.round(displayWarpUm)) > 120;
      const badgeCol = isWarn ? P.red : P.lime;
      rect(pxCtx, LOW_W - 64, 3, 58, 11, P.black);
      outlineRect(pxCtx, LOW_W - 64, 3, 58, 11, badgeCol);
      label(hiCtx, isWarn ? 'BOW WARN' : 'BOW PASS', LOW_W - 35, 5, 7, badgeCol, 'VT323', 'center', 'top');
      drawWarpageView(pxCtx, hiCtx);
      return;
    }

    // Header right status badge in cross-section mode
    const phase = getProcessPhase(phaseProgress);
    if (drcRisk) {
      const bg = blinkOn ? P.red : P.plum;
      rect(pxCtx, LOW_W - 76, 3, 70, 11, bg);
      outlineRect(pxCtx, LOW_W - 76, 3, 70, 11, P.yellow);
      label(hiCtx, 'DRC RISK!', LOW_W - 41, 5, 7, P.white, 'VT323', 'center', 'top');
    } else {
      rect(pxCtx, LOW_W - 76, 3, 70, 11, P.black);
      outlineRect(pxCtx, LOW_W - 76, 3, 70, 11, P.blue);
      label(hiCtx, `PROC: ${phase}`, LOW_W - 41, 5, 7, P.yellow, 'VT323', 'center', 'top');
    }

    // Cross-section viewport frame
    rect(pxCtx, VP_X, VP_Y, VP_W, VP_H, P.black);
    outlineRect(pxCtx, VP_X, VP_Y, VP_W, VP_H, P.dgray);

    // Subtle cleanroom chamber background grid
    for (let y = VP_Y + 14; y < VP_Y + VP_H - 26; y += 16) {
      for (let x = VP_X + 8; x < VP_X + VP_W - 8; x += 8) {
        px(pxCtx, x, y, P.navy);
      }
    }

    // Draw all completed layers + current layer in progress
    drawSubstrate(pxCtx);
    if (currentStep >= 1) drawOdSti(pxCtx, currentStep > 1 ? 1 : phaseProgress);
    if (currentStep >= 2) drawGateStack(pxCtx, currentStep > 2 ? 1 : phaseProgress);
    if (currentStep >= 3) drawContacts(pxCtx, currentStep > 3 ? 1 : phaseProgress);
    for (let s = 4; s <= 8; s++) {
      if (currentStep >= s) {
        drawBeolLayer(pxCtx, s, currentStep > s ? 1 : phaseProgress, blinkOn);
      }
    }

    // Active process sub-animation (DEPOSIT / ETCH / CMP)
    if (currentStep >= 1 && phaseProgress < 0.99) {
      drawProcessOverlay(pxCtx, STAGES[currentStep], phaseProgress);
    }

    // Wafer side cleave borders
    line(pxCtx, WAFER_X0, STAGES[currentStep].yTop, WAFER_X0, STAGES[0].yBot, P.dgray);
    line(pxCtx, WAFER_X1, STAGES[currentStep].yTop, WAFER_X1, STAGES[0].yBot, P.dgray);

    // Active step label inside viewport bottom-left or top-left
    const activeStage = STAGES[currentStep];
    rect(pxCtx, VP_X + 3, VP_Y + 2, 134, 11, P.black);
    label(hiCtx, `STEP ${currentStep}/8: ${activeStage.fullName}`, VP_X + 6, VP_Y + 3, 7, P.white, 'VT323', 'left', 'top');

    // DRC RISK alert badge inside viewport when triggered
    if (drcRisk) {
      const alertX = VP_X + VP_W - 72;
      const alertY = VP_Y + 2;
      rect(pxCtx, alertX, alertY, 69, 11, blinkOn ? P.red : P.black);
      outlineRect(pxCtx, alertX, alertY, 69, 11, P.red);
      label(hiCtx, '! MU DRC RISK', alertX + 34, alertY + 2, 7, blinkOn ? P.white : P.red, 'VT323', 'center', 'top');
    }

    // TEM Magnifier Lens overlay
    if (temLens) {
      drawTemLens(pxCtx, hiCtx);
    } else if (pointerActive && pointerX >= VP_X && pointerX <= VP_X + VP_W) {
      // Subtle hint when hovering without TEM enabled
      label(hiCtx, 'ENABLE TEM LENS TO INSPECT', VP_X + VP_W - 4, VP_Y + VP_H - 10, 6, P.dgray, 'VT323', 'right', 'top');
    }

    // --- Right Sidebar: Layer Stack Checklist + Pitch & DRC Status ---
    const sbX = 238;
    const sbY = 20;
    const sbW = 96;
    const sbH = 186;
    rect(pxCtx, sbX, sbY, sbW, sbH, P.navy);
    outlineRect(pxCtx, sbX, sbY, sbW, sbH, P.dgray);

    rect(pxCtx, sbX + 1, sbY + 1, sbW - 2, 12, P.black);
    label(hiCtx, 'LAYER STACK', sbX + sbW / 2, sbY + 3, 7, P.blue, 'VT323', 'center', 'top');

    // Stack rows top-down (8 down to 0) matching cross-section orientation
    const listStartY = sbY + 16;
    const rowH = 12;
    for (let i = 0; i < STAGES.length; i++) {
      const stageIdx = STAGES.length - 1 - i;
      const st = STAGES[stageIdx];
      const ry = listStartY + i * rowH;
      const isCurrent = stageIdx === currentStep;
      const isDone = stageIdx < currentStep || (isCurrent && phaseProgress >= 0.99);

      if (isCurrent) {
        rect(pxCtx, sbX + 3, ry, sbW - 6, rowH - 1, P.plum);
        outlineRect(pxCtx, sbX + 3, ry, sbW - 6, rowH - 1, P.pink);
      }

      // Status dot
      const dotCol = isCurrent ? P.yellow : isDone ? P.lime : P.dgray;
      rect(pxCtx, sbX + 6, ry + 3, 4, 4, dotCol);

      const textCol = isCurrent ? P.white : isDone ? P.lgray : P.dgray;
      label(hiCtx, st.shortName, sbX + 14, ry + 1, 7, textCol, 'VT323', 'left', 'top');
    }

    // Bottom Pitch & DRC telemetry box
    const telY = listStartY + STAGES.length * rowH + 5;
    rect(pxCtx, sbX + 3, telY, sbW - 6, sbY + sbH - telY - 3, P.black);
    outlineRect(pxCtx, sbX + 3, telY, sbW - 6, sbY + sbH - telY - 3, drcRisk ? P.red : P.lavender);

    const pitchNm = Math.round(28 * (muPush / 100));
    label(hiCtx, `PITCH: ${muPush}%`, sbX + 7, telY + 3, 8, P.white, 'VT323', 'left', 'top');
    label(hiCtx, `M1: ${pitchNm}nm`, sbX + 7, telY + 14, 8, P.blue, 'VT323', 'left', 'top');

    const drcLabel = drcRisk ? 'DRC: RISK!' : 'DRC: PASS';
    const drcCol = drcRisk ? (blinkOn ? P.red : P.orange) : P.lime;
    label(hiCtx, drcLabel, sbX + 7, telY + 26, 8, drcCol, 'VT323', 'left', 'top');

    if (temLens) {
      label(hiCtx, 'TEM: ACTIVE', sbX + 7, telY + 37, 7, P.yellow, 'VT323', 'left', 'top');
    } else {
      label(hiCtx, `OP: ${phase}`, sbX + 7, telY + 37, 7, P.lgray, 'VT323', 'left', 'top');
    }
  };

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    update,
    draw,
    illustrativeNote: 'illustrative OD-BEOL & warpage model',
    onPointer: (evt, lx, ly) => {
      if (evt.type === 'move' || evt.type === 'down') {
        pointerX = lx;
        pointerY = ly;
        pointerActive = true;
        if (!playing || temLens) {
          stage.renderNow();
        }
      } else if (evt.type === 'leave') {
        pointerActive = false;
        if (!playing) stage.renderNow();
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
      if (warpageView) {
        tempC = tempC >= 450 ? 25 : Math.min(450, tempC + 50);
        controls.setValue('tempC', tempC);
        displayWarpUm = calcTargetWarpage();
        stage.renderNow();
        return;
      }
      if (phaseProgress < 0.99) {
        phaseProgress = Math.min(1, phaseProgress + 0.34);
      } else {
        advanceStep(false);
        phaseProgress = 0.34;
      }
      stage.renderNow();
    },
    onReset: resetAll,
    onSpeedChange: (sp) => {
      speed = sp;
    },
    extra: [
      {
        type: 'button',
        id: 'nextStep',
        label: 'NEXT STEP',
        onClick: () => {
          advanceStep(!playing);
          stage.renderNow();
        },
      },
      {
        type: 'slider',
        id: 'muPush',
        label: 'Mu Rule Push',
        min: 55,
        max: 100,
        step: 1,
        value: muPush,
        format: (v) => `${v}%`,
        onChange: (v) => {
          muPush = v;
          if (!playing) {
            displayWarpUm = calcTargetWarpage();
            stage.renderNow();
          }
        },
      },
      {
        type: 'toggle',
        id: 'temLens',
        label: 'TEM LENS',
        value: temLens,
        onChange: (v) => {
          temLens = v;
          stage.renderNow();
        },
      },
      {
        type: 'toggle',
        id: 'warpage',
        label: 'WARPAGE',
        value: warpageView,
        onChange: (v) => {
          warpageView = v;
          if (!playing) {
            displayWarpUm = calcTargetWarpage();
          }
          stage.renderNow();
        },
      },
      {
        type: 'slider',
        id: 'tempC',
        label: 'TEMP',
        min: 25,
        max: 450,
        step: 5,
        value: tempC,
        format: (v) => `${v}C`,
        onChange: (v) => {
          tempC = v;
          if (!playing) {
            displayWarpUm = calcTargetWarpage();
            stage.renderNow();
          }
        },
      },
    ],
  });

  if (opts.reducedMotion) {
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
