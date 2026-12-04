import { createLoop, LoopHandle } from '../engine/loop';
import { P } from '../engine/palette';
import { dither, line, outlineRect, pixelCircle, rect } from '../engine/pixel';
import {
  CharacterState,
  createCharacterState,
  drawCharacter,
  updateCharacter,
} from './character';
import { DayPhase, getMontrealPhase, getPhaseOverride, nextPhase, PHASE_CONFIG } from './daynight';

export interface RoomController {
  start(): void;
  stop(): void;
  zoomIn(): Promise<void>;
  zoomOut(): Promise<void>;
  setVisible(visible: boolean): void;
  setPhase(phase: DayPhase): void;
  getPhase(): DayPhase;
  setPortrait(portrait: ImageBitmap | null): void;
  destroy(): void;
}

interface HitBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LayoutMetrics {
  s: number;
  W: number;
  H: number;
  cx: number;
  deskY: number;
  monitor: HitBox;
  screen: HitBox;
  windowBox: HitBox | null;
  shelfX: number | null;
}

const CODE_LINES = [
  'module rv32_ooo_core (',
  '  input  logic clk,',
  '  input  logic rst_n',
  ');',
  '  // RV32I/M + ROB + RS',
  '  wire [31:0] pc_next;',
  '  qns4_noc_tx(AR, R);',
  '  dcvs_vote(bw_req);',
  '  gem5_chiplet_mesh();',
  '  tlm_burst_matmul();',
  '  systolic_pe_mac();',
  '  lru_page_fault();',
];

export function createRoomScene(opts: {
  container: HTMLElement;
  reducedMotion: boolean;
  onMonitorClick: () => void;
}): RoomController {
  const layer = document.createElement('div');
  layer.className = 'room-layer';

  const holder = document.createElement('div');
  holder.className = 'room-canvas-holder';

  const canvas = document.createElement('canvas');
  canvas.className = 'room-canvas';
  holder.appendChild(canvas);

  const monitorBtn = document.createElement('button');
  monitorBtn.type = 'button';
  monitorBtn.className = 'room-monitor-btn';
  monitorBtn.setAttribute('aria-label', 'Open portfolio');
  holder.appendChild(monitorBtn);

  const windowBtn = document.createElement('button');
  windowBtn.type = 'button';
  windowBtn.className = 'room-window-btn';
  windowBtn.setAttribute('aria-label', 'Cycle time-of-day previews and return to live Montréal time');
  holder.appendChild(windowBtn);

  const caption = document.createElement('div');
  caption.className = 'room-caption';
  caption.innerHTML = `
    <div class="room-caption-main">HUGH WANG — Electrical Engineering @ McGill</div>
    <div class="room-caption-sub">[ click the monitor to boot HUGH-OS ]</div>
  `;

  layer.append(holder, caption);
  opts.container.appendChild(layer);

  const offCanvas = document.createElement('canvas');
  const offCtx = offCanvas.getContext('2d')!;
  const visCtx = canvas.getContext('2d')!;
  let portrait: ImageBitmap | null = null;

  let phaseOverride = getPhaseOverride(window.location.search);
  let clockMinute: number | undefined;
  let clockPhase: DayPhase = 'night';
  let time = 0;
  let hoverMonitor = false;
  let hoverWindow = false;
  let zoomed = false;
  const charState: CharacterState = createCharacterState();

  let layout: LayoutMetrics = computeLayout(window.innerWidth, window.innerHeight);

  function computeLayout(vw: number, vh: number): LayoutMetrics {
    const s = Math.max(2, Math.floor(Math.min(vw, vh) / 160));
    const W = Math.ceil(vw / s);
    const H = Math.ceil(vh / s);
    const cx = Math.floor(W / 2);
    const isPortrait = H > W * 1.15;

    // Large monitor at the top center (~44-55% of W)
    const monW = Math.max(96, Math.min(Math.round(W * (isPortrait ? 0.56 : 0.46)), 156));
    const monH = Math.max(54, Math.round(monW * 0.52));
    const monY = Math.round(H * (isPortrait ? 0.11 : 0.08));
    const monX = cx - Math.floor(monW / 2);

    const monitor: HitBox = { x: monX, y: monY, w: monW, h: monH };
    const screen: HitBox = {
      x: monX + 4,
      y: monY + 4,
      w: monW - 8,
      h: monH - 10,
    };

    // Desk band: ~59% of H on landscape; kept close enough on tall portrait so composition stays tight
    const deskY = isPortrait
      ? Math.min(Math.round(H * 0.56), monY + monH + 54)
      : Math.max(monY + monH + 28, Math.round(H * 0.59));

    // Left window only if there is side space
    const leftSpace = monX - 10;
    let windowBox: HitBox | null = null;
    if (leftSpace >= 36) {
      const winW = Math.min(54, leftSpace - 8);
      const winH = Math.min(58, deskY - 20);
      windowBox = {
        x: Math.max(8, monX - winW - 14),
        y: Math.max(12, monY + 2),
        w: winW,
        h: Math.max(36, winH),
      };
    }

    // Right shelf only if there is side space
    const rightSpace = W - (monX + monW) - 10;
    const shelfX = rightSpace >= 42 ? monX + monW + 12 : null;

    return { s, W, H, cx, deskY, monitor, screen, windowBox, shelfX };
  }

  function syncCanvasSize(): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    layout = computeLayout(vw, vh);

    if (offCanvas.width !== layout.W || offCanvas.height !== layout.H) {
      offCanvas.width = layout.W;
      offCanvas.height = layout.H;
    }
    offCtx.imageSmoothingEnabled = false;

    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = `${vw}px`;
    canvas.style.height = `${vh}px`;
    visCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    visCtx.imageSmoothingEnabled = false;

    // Position accessible monitor button directly over monitor hitbox
    const m = layout.monitor;
    monitorBtn.style.left = `${m.x * layout.s}px`;
    monitorBtn.style.top = `${m.y * layout.s}px`;
    monitorBtn.style.width = `${m.w * layout.s}px`;
    monitorBtn.style.height = `${m.h * layout.s}px`;

    if (layout.windowBox) {
      const wb = layout.windowBox;
      windowBtn.style.display = 'block';
      windowBtn.style.left = `${wb.x * layout.s}px`;
      windowBtn.style.top = `${wb.y * layout.s}px`;
      windowBtn.style.width = `${wb.w * layout.s}px`;
      windowBtn.style.height = `${wb.h * layout.s}px`;
    } else {
      windowBtn.style.display = 'none';
    }
  }

  function currentPhase(): DayPhase {
    if (phaseOverride !== null) return phaseOverride;

    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== clockMinute) {
      clockPhase = getMontrealPhase(minute * 60_000);
      clockMinute = minute;
    }
    return clockPhase;
  }

  function drawWindowProp(ctx: CanvasRenderingContext2D, wb: HitBox, phase: DayPhase): void {
    const cfg = PHASE_CONFIG[phase];
    // Window frame
    rect(ctx, wb.x - 2, wb.y - 2, wb.w + 4, wb.h + 4, P.black);
    rect(ctx, wb.x - 1, wb.y - 1, wb.w + 2, wb.h + 2, P.brown);

    // Sky gradient bands
    const midY = wb.y + Math.floor(wb.h * 0.55);
    rect(ctx, wb.x, wb.y, wb.w, wb.h, cfg.skyTop);
    rect(ctx, wb.x, midY, wb.w, wb.y + wb.h - midY, cfg.skyBottom);
    dither(ctx, wb.x, midY - 4, wb.w, 8, cfg.skyBottom, 0.5);

    // Stars
    if (cfg.stars) {
      const starPts: Array<[number, number]> = [
        [0.15, 0.18],
        [0.35, 0.12],
        [0.62, 0.22],
        [0.82, 0.15],
        [0.24, 0.36],
        [0.74, 0.34],
        [0.48, 0.28],
      ];
      for (let i = 0; i < starPts.length; i++) {
        const [rx, ry] = starPts[i];
        const twinkle = opts.reducedMotion ? 1 : Math.sin(time * 2.5 + i * 1.9);
        if (twinkle > -0.3) {
          rect(
            ctx,
            wb.x + Math.floor(rx * wb.w),
            wb.y + Math.floor(ry * wb.h),
            1,
            1,
            i % 2 === 0 ? P.white : P.yellow
          );
        }
      }
    }

    // Celestial body
    if (cfg.celestial === 'moon') {
      pixelCircle(ctx, wb.x + wb.w - 11, wb.y + 11, 5, P.yellow, true);
      pixelCircle(ctx, wb.x + wb.w - 9, wb.y + 10, 4, cfg.skyTop, true);
    } else if (cfg.celestial === 'sun-high') {
      pixelCircle(ctx, wb.x + wb.w - 12, wb.y + 11, 5, P.yellow, true);
    } else if (cfg.celestial === 'sun-low') {
      pixelCircle(ctx, wb.x + Math.floor(wb.w * 0.5), wb.y + wb.h - 12, 6, P.yellow, true);
    } else {
      pixelCircle(ctx, wb.x + Math.floor(wb.w * 0.5), wb.y + wb.h - 10, 6, P.red, true);
      pixelCircle(ctx, wb.x + Math.floor(wb.w * 0.5), wb.y + wb.h - 11, 4, P.yellow, true);
    }

    // Drifting pixel cloud
    const drift = opts.reducedMotion ? 0 : Math.floor((time * 2) % (wb.w + 16)) - 8;
    const cloudX = wb.x + ((drift + wb.w) % wb.w);
    const cloudY = wb.y + Math.floor(wb.h * 0.35);
    const cw = Math.min(12, wb.x + wb.w - cloudX);
    if (cw > 2) {
      rect(ctx, cloudX, cloudY, cw, 3, cfg.cloudColor);
      if (cw > 4) rect(ctx, cloudX + 2, cloudY - 2, cw - 4, 2, cfg.cloudColor);
    }

    // Distant Montreal-style skyline silhouettes
    const baseY = wb.y + wb.h;
    const bldgs = [
      [0, 10, 12],
      [10, 8, 17],
      [18, 9, 10],
      [27, 11, 20],
      [38, 8, 13],
      [46, 10, 15],
    ];
    for (const [bx, bw, bh] of bldgs) {
      if (bx >= wb.w) break;
      const drawW = Math.min(bw, wb.w - bx);
      rect(ctx, wb.x + bx, baseY - bh, drawW, bh, P.black);
      if (phase === 'night' || phase === 'dusk') {
        for (let wy = baseY - bh + 2; wy < baseY - 2; wy += 4) {
          for (let wx = wb.x + bx + 2; wx < wb.x + bx + drawW - 2; wx += 3) {
            if ((wx + wy) % 2 === 0) rect(ctx, wx, wy, 1, 2, P.yellow);
          }
        }
      }
    }

    // Mullions (window crossbars)
    rect(ctx, wb.x + Math.floor(wb.w / 2), wb.y, 2, wb.h, P.brown);
    rect(ctx, wb.x, wb.y + Math.floor(wb.h / 2), wb.w, 2, P.brown);
    // Sill
    rect(ctx, wb.x - 3, wb.y + wb.h + 1, wb.w + 6, 3, P.black);
    rect(ctx, wb.x - 2, wb.y + wb.h + 1, wb.w + 4, 2, P.peach);

    if (hoverWindow) {
      outlineRect(ctx, wb.x - 3, wb.y - 3, wb.w + 6, wb.h + 8, P.blue);
    }
  }

  function drawRightWallProps(ctx: CanvasRenderingContext2D, sx: number): void {
    const { W, deskY, monitor } = layout;
    const availW = W - sx - 8;
    if (availW < 36) return;

    // Wall shelf
    const shelfW = Math.min(52, availW);
    const shelfY = monitor.y + 24;
    rect(ctx, sx, shelfY, shelfW, 3, P.black);
    rect(ctx, sx + 1, shelfY, shelfW - 2, 2, P.brown);
    // Shelf brackets
    rect(ctx, sx + 4, shelfY + 3, 2, 5, P.dgray);
    rect(ctx, sx + shelfW - 6, shelfY + 3, 2, 5, P.dgray);

    // Books on shelf
    const bookColors = [P.red, P.blue, P.green, P.yellow, P.plum];
    let bx = sx + 3;
    for (let i = 0; i < bookColors.length && bx + 4 < sx + shelfW - 20; i++) {
      const bh = 10 + (i % 3) * 2;
      rect(ctx, bx, shelfY - bh, 4, bh, P.black);
      rect(ctx, bx + 1, shelfY - bh + 1, 2, bh - 1, bookColors[i]);
      bx += 4;
    }

    // Tiny oscilloscope on the shelf with live green sine wave
    const oscW = 19;
    const oscH = 13;
    const oscX = sx + shelfW - oscW - 2;
    const oscY = shelfY - oscH;
    rect(ctx, oscX, oscY, oscW, oscH, P.black);
    rect(ctx, oscX + 1, oscY + 1, oscW - 2, oscH - 2, P.lgray);
    rect(ctx, oscX + 2, oscY + 2, 11, 8, P.black);
    // Moving scope wave
    const phaseShift = opts.reducedMotion ? 0 : time * 5;
    for (let dx = 0; dx < 11; dx++) {
      const wy = oscY + 6 + Math.round(Math.sin(dx * 0.8 + phaseShift) * 2.5);
      rect(ctx, oscX + 2 + dx, wy, 1, 1, P.lime);
    }
    // Knobs
    rect(ctx, oscX + 14, oscY + 3, 2, 2, P.dgray);
    rect(ctx, oscX + 14, oscY + 7, 2, 2, P.red);

    // The original RISC-V poster fills this wall space while the portrait is locked.
    const posterY = shelfY + 11;
    const posterH = Math.min(30, deskY - posterY - 8);
    if (portrait || posterH < 20) return;

    const posterW = Math.min(34, shelfW - 6);
    const posterX = sx + 4;
    rect(ctx, posterX, posterY, posterW, posterH, P.black);
    rect(ctx, posterX + 1, posterY + 1, posterW - 2, posterH - 2, P.navy);
    outlineRect(ctx, posterX + 2, posterY + 2, posterW - 4, posterH - 4, P.yellow);
    const chipX = posterX + Math.floor(posterW / 2) - 5;
    const chipY = posterY + 5;
    rect(ctx, chipX, chipY, 10, 10, P.blue);
    rect(ctx, chipX + 2, chipY + 2, 6, 6, P.yellow);
    rect(ctx, chipX + 4, chipY + 4, 2, 2, P.navy);
    for (let pin = 1; pin < 9; pin += 3) {
      rect(ctx, chipX - 2, chipY + pin, 2, 1, P.lgray);
      rect(ctx, chipX + 10, chipY + pin, 2, 1, P.lgray);
    }
    rect(ctx, posterX + 6, posterY + posterH - 6, posterW - 12, 2, P.white);
  }

  function drawWallPortrait(ctx: CanvasRenderingContext2D, image: ImageBitmap): void {
    const { W, deskY, monitor, shelfX } = layout;
    const x = shelfX === null ? monitor.x + monitor.w + 8 : shelfX + 4;
    const y = monitor.y + (shelfX === null ? 10 : 35);
    const aspect = image.width / image.height;
    const w = Math.min(36, W - x - 8, Math.floor((deskY - y - 14) * aspect));
    if (w < 16) return;
    const h = Math.round(w / aspect);

    rect(ctx, x - 3, y - 3, w + 6, h + 6, P.black);
    rect(ctx, x - 2, y - 2, w + 4, h + 4, P.brown);
    rect(ctx, x - 2, y - 2, w + 4, 1, P.peach);
    ctx.drawImage(image, x, y, w, h);
  }

  function drawMonitor(ctx: CanvasRenderingContext2D, phase: DayPhase): void {
    const { monitor: m, screen: sc, cx, deskY } = layout;
    const cfg = PHASE_CONFIG[phase];

    // Monitor stand / articulated arm down to desk
    const armW = 10;
    rect(ctx, cx - Math.floor(armW / 2), m.y + m.h - 1, armW, deskY - (m.y + m.h) + 3, P.black);
    rect(ctx, cx - Math.floor(armW / 2) + 1, m.y + m.h, armW - 2, deskY - (m.y + m.h) + 1, P.dgray);
    rect(ctx, cx - 1, m.y + m.h, 2, deskY - (m.y + m.h), P.lgray);
    // Stand foot on desk
    rect(ctx, cx - 18, deskY - 2, 36, 4, P.black);
    rect(ctx, cx - 17, deskY - 1, 34, 2, P.dgray);

    // Monitor ambient glow halo behind bezel (stronger at night)
    if (cfg.monitorGlowAlpha > 0.05) {
      ctx.save();
      ctx.fillStyle = hoverMonitor
        ? 'rgba(255, 236, 39, 0.28)'
        : `rgba(41, 173, 255, ${cfg.monitorGlowAlpha * 0.45})`;
      ctx.fillRect(m.x - 6, m.y - 6, m.w + 12, m.h + 12);
      ctx.restore();
    }

    // Outer casing (thick retro pixel monitor)
    rect(ctx, m.x - 1, m.y - 1, m.w + 2, m.h + 2, P.black);
    rect(ctx, m.x, m.y, m.w, m.h, P.dgray);
    rect(ctx, m.x + 1, m.y + 1, m.w - 2, 2, P.lgray);
    outlineRect(ctx, m.x, m.y, m.w, m.h, P.black);

    // Hover highlight glow outline
    if (hoverMonitor) {
      outlineRect(ctx, m.x - 2, m.y - 2, m.w + 4, m.h + 4, P.yellow);
      outlineRect(ctx, m.x - 1, m.y - 1, m.w + 2, m.h + 2, P.white);
    }

    // Power LED on bottom right of bezel
    const ledColor = hoverMonitor ? P.yellow : P.lime;
    rect(ctx, m.x + m.w - 8, m.y + m.h - 4, 3, 2, ledColor);
    // Tiny brand badge bottom center
    rect(ctx, cx - 5, m.y + m.h - 4, 10, 2, P.lgray);

    // CRT screen interior
    rect(ctx, sc.x, sc.y, sc.w, sc.h, P.black);
    rect(ctx, sc.x + 1, sc.y + 1, sc.w - 2, sc.h - 2, '#091426');

    // Scrolling green/blue pixel code lines inside screen
    const lineSpacing = 4;
    const usableH = sc.h - 14;
    const numRows = Math.max(3, Math.floor(usableH / lineSpacing));
    const scrollStep = opts.reducedMotion ? 0 : Math.floor(time * 2.2);

    for (let r = 0; r < numRows; r++) {
      const code = CODE_LINES[(r + scrollStep) % CODE_LINES.length];
      const ly = sc.y + 3 + r * lineSpacing;
      const indent = (code.length - code.trimStart().length) * 2;
      const len = Math.min(sc.w - 8 - indent, Math.max(10, code.trim().length * 3));
      const color =
        r % 3 === 0 ? P.lime : r % 3 === 1 ? P.blue : P.lavender;
      // Draw broken syntax-like pixel tokens
      let pxPos = sc.x + 4 + indent;
      const endX = sc.x + 4 + indent + len;
      let tok = 0;
      while (pxPos < endX) {
        const segW = Math.min(endX - pxPos, 4 + ((r * 7 + tok * 5) % 9));
        rect(ctx, pxPos, ly, segW, 2, tok === 0 && r % 4 === 0 ? P.yellow : color);
        pxPos += segW + 2;
        tok++;
      }
    }

    // Prompt bar at bottom of monitor screen
    const promptY = sc.y + sc.h - 10;
    rect(ctx, sc.x + 2, promptY - 1, sc.w - 4, 9, P.navy);
    outlineRect(ctx, sc.x + 2, promptY - 1, sc.w - 4, 9, hoverMonitor ? P.yellow : P.blue);

    // Pixelated "> CLICK ME_" prompt drawn cleanly on low-res buffer or crisp text on hi-res!
    // We draw a blinking cursor rectangle in low-res, and crisp "> CLICK ME" text on visCtx after upscale.
    const blink = opts.reducedMotion ? true : Math.floor(time * 2.4) % 2 === 0;
    if (blink) {
      rect(ctx, sc.x + sc.w - 11, promptY + 2, 4, 4, P.yellow);
    }

    // Subtle CRT scanline stripes on screen
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let sy = sc.y; sy < sc.y + sc.h; sy += 2) {
      ctx.fillRect(sc.x, sy, sc.w, 1);
    }
  }

  function drawDeskProps(ctx: CanvasRenderingContext2D, phase: DayPhase): void {
    const { W, H, cx, deskY } = layout;
    const cfg = PHASE_CONFIG[phase];

    // Desk top plank
    rect(ctx, 0, deskY, W, 8, P.black);
    rect(ctx, 0, deskY + 1, W, 6, P.brown);
    rect(ctx, 0, deskY + 1, W, 2, P.orange); // warm wood edge highlight
    // Under-desk shadow apron
    rect(ctx, 0, deskY + 8, W, H - (deskY + 8), '#120f1e');
    // Desk legs at edges
    const legL = Math.max(6, cx - 84);
    const legR = Math.min(W - 12, cx + 78);
    rect(ctx, legL, deskY + 8, 6, H - deskY, P.black);
    rect(ctx, legL + 1, deskY + 8, 4, H - deskY, P.dgray);
    rect(ctx, legR, deskY + 8, 6, H - deskY, P.black);
    rect(ctx, legR + 1, deskY + 8, 4, H - deskY, P.dgray);

    // Under-desk PC Tower on the right if space allows
    if (W >= 180) {
      const pcX = Math.min(W - 34, cx + 44);
      const pcY = deskY + 14;
      const pcH = Math.min(44, H - pcY - 12);
      if (pcH >= 24) {
        rect(ctx, pcX, pcY, 22, pcH, P.black);
        rect(ctx, pcX + 1, pcY + 1, 20, pcH - 2, P.navy);
        rect(ctx, pcX + 3, pcY + 3, 16, 4, P.dgray);
        // Blinking HDD/power LEDs
        rect(ctx, pcX + 4, pcY + 10, 2, 2, P.blue);
        const hddOn = opts.reducedMotion ? true : Math.floor(time * 7) % 3 !== 0;
        rect(ctx, pcX + 8, pcY + 10, 2, 2, hddOn ? P.lime : P.green);
        // Mesh vents
        for (let vy = pcY + 16; vy < pcY + pcH - 5; vy += 3) {
          rect(ctx, pcX + 4, vy, 14, 1, P.black);
        }
      }
    }

    // Keyboard centered on desk
    const kbX = cx - 22;
    const kbY = deskY + 1;
    rect(ctx, kbX, kbY, 44, 5, P.black);
    rect(ctx, kbX + 1, kbY + 1, 42, 3, P.dgray);
    for (let kx = kbX + 2; kx < kbX + 41; kx += 3) {
      rect(ctx, kx, kbY + 1, 2, 1, P.lgray);
      rect(ctx, kx, kbY + 3, 2, 1, P.lgray);
    }

    // Coffee mug with rising pixel steam (left of keyboard)
    const mugX = cx - 44;
    const mugY = deskY - 7;
    if (mugX > 8) {
      rect(ctx, mugX, mugY, 9, 9, P.black);
      rect(ctx, mugX + 1, mugY + 1, 7, 7, P.white);
      rect(ctx, mugX + 2, mugY + 1, 5, 2, P.brown); // coffee top
      rect(ctx, mugX + 8, mugY + 2, 3, 5, P.black);
      rect(ctx, mugX + 8, mugY + 3, 2, 3, P.white);
      rect(ctx, mugX + 8, mugY + 4, 1, 1, P.brown);
      // Rising steam puffs
      const st = opts.reducedMotion ? 0 : Math.floor(time * 4) % 6;
      rect(ctx, mugX + 2 + (st % 2), mugY - 2 - (st % 3), 1, 2, P.lgray);
      rect(ctx, mugX + 5 - (st % 2), mugY - 4 - ((st + 1) % 3), 1, 2, P.white);
    }

    // Rubber duck (yellow pixel duck beside monitor)
    const duckX = cx - 60;
    const duckY = deskY - 7;
    if (duckX > 6) {
      rect(ctx, duckX + 1, duckY + 2, 7, 6, P.black);
      rect(ctx, duckX + 2, duckY + 3, 5, 4, P.yellow);
      rect(ctx, duckX + 4, duckY, 4, 4, P.black);
      rect(ctx, duckX + 5, duckY + 1, 2, 2, P.yellow);
      rect(ctx, duckX + 8, duckY + 2, 2, 1, P.orange); // beak
      rect(ctx, duckX + 6, duckY + 1, 1, 1, P.black); // eye
    }

    // FPGA / Dev board with blinking LEDs (right of keyboard)
    const fpgaX = cx + 30;
    const fpgaY = deskY - 3;
    if (fpgaX + 22 < W - 4) {
      rect(ctx, fpgaX, fpgaY, 20, 6, P.black);
      rect(ctx, fpgaX + 1, fpgaY + 1, 18, 4, P.green);
      rect(ctx, fpgaX + 7, fpgaY + 1, 6, 4, P.black); // FPGA chip package
      rect(ctx, fpgaX + 8, fpgaY + 2, 4, 2, P.dgray);
      // Blinking status LEDs
      const ledTick = opts.reducedMotion ? 1 : Math.floor(time * 5);
      rect(ctx, fpgaX + 2, fpgaY + 2, 1, 1, ledTick % 2 === 0 ? P.lime : P.green);
      rect(ctx, fpgaX + 4, fpgaY + 2, 1, 1, ledTick % 3 === 0 ? P.red : P.plum);
      rect(ctx, fpgaX + 15, fpgaY + 2, 1, 1, ledTick % 4 === 0 ? P.yellow : P.orange);
      rect(ctx, fpgaX + 17, fpgaY + 2, 1, 1, P.blue);
    }

    // Book stack ("H&P" Computer Architecture textbook) on far right of desk
    const bookX = cx + 54;
    const bookY = deskY - 12;
    if (bookX + 22 < W - 4) {
      // Bottom book
      rect(ctx, bookX, bookY + 7, 22, 6, P.black);
      rect(ctx, bookX + 1, bookY + 8, 20, 4, P.navy);
      rect(ctx, bookX + 2, bookY + 9, 18, 2, P.blue);
      // Top book ("H&P")
      rect(ctx, bookX + 2, bookY + 1, 19, 6, P.black);
      rect(ctx, bookX + 3, bookY + 2, 17, 4, P.plum);
      rect(ctx, bookX + 4, bookY + 3, 15, 2, P.white);
      // Tiny H&P pixels on spine
      rect(ctx, bookX + 6, bookY + 3, 1, 2, P.red);
      rect(ctx, bookX + 9, bookY + 3, 1, 2, P.red);
      rect(ctx, bookX + 12, bookY + 3, 2, 1, P.red);
    }

    // Small desk lamp on far left if room (boosts warm glow at night)
    const lampX = cx - 80;
    if (lampX > 4) {
      rect(ctx, lampX, deskY - 2, 10, 3, P.black);
      rect(ctx, lampX + 1, deskY - 1, 8, 1, P.dgray);
      line(ctx, lampX + 4, deskY - 2, lampX + 2, deskY - 16, P.lgray);
      line(ctx, lampX + 2, deskY - 16, lampX + 10, deskY - 20, P.lgray);
      rect(ctx, lampX + 7, deskY - 22, 9, 5, P.black);
      rect(ctx, lampX + 8, deskY - 21, 7, 3, P.orange);
      rect(ctx, lampX + 9, deskY - 18, 5, 2, P.yellow);
      if (cfg.lampGlowAlpha > 0.1) {
        ctx.save();
        ctx.fillStyle = `rgba(255, 236, 39, ${cfg.lampGlowAlpha * 0.28})`;
        ctx.beginPath();
        ctx.moveTo(lampX + 8, deskY - 16);
        ctx.lineTo(lampX + 16, deskY - 16);
        ctx.lineTo(lampX + 28, deskY + 2);
        ctx.lineTo(lampX - 2, deskY + 2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  function render(): void {
    const { W, H, s, cx, deskY, windowBox, shelfX, screen } = layout;
    const phase = currentPhase();
    const cfg = PHASE_CONFIG[phase];

    offCtx.imageSmoothingEnabled = false;

    // Wall background with subtle pixel paneling
    rect(offCtx, 0, 0, W, deskY, '#232038');
    // Subtle vertical wallpaper stripes
    for (let wx = 0; wx < W; wx += 12) {
      rect(offCtx, wx, 0, 1, deskY, '#1D2B53');
    }
    // Wainscoting / wall trim above desk
    rect(offCtx, 0, deskY - 16, W, 2, P.black);
    rect(offCtx, 0, deskY - 14, W, 14, P.navy);

    // Floor below desk if portrait leaves room
    rect(offCtx, 0, deskY + 8, W, H - deskY - 8, '#161224');
    // Floor rug under chair
    const rugY = deskY + 46;
    if (rugY + 12 < H) {
      const rugW = Math.min(W - 24, 110);
      const rugH = Math.min(28, H - rugY - 10);
      rect(offCtx, cx - Math.floor(rugW / 2), rugY, rugW, rugH, P.plum);
      outlineRect(offCtx, cx - Math.floor(rugW / 2) + 2, rugY + 2, rugW - 4, rugH - 4, P.orange);
    }

    // Window (left) and shelf and portrait (right)
    if (windowBox) drawWindowProp(offCtx, windowBox, phase);
    if (shelfX !== null) drawRightWallProps(offCtx, shelfX);
    if (portrait) drawWallPortrait(offCtx, portrait);

    // Day/night room atmosphere tint over wall before glowing monitor & desk lamp
    offCtx.fillStyle = cfg.roomOverlay;
    offCtx.fillRect(0, 0, W, H);

    // Monitor (top center)
    drawMonitor(offCtx, phase);

    // Desk & desktop props
    drawDeskProps(offCtx, phase);

    // Hoodie guy from behind sitting at desk
    drawCharacter(offCtx, cx, deskY, charState, phase === 'night' || phase === 'dusk');

    // Upscale low-res scene onto display canvas with crisp nearest-neighbor scaling
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    visCtx.imageSmoothingEnabled = false;
    visCtx.clearRect(0, 0, vw, vh);
    visCtx.drawImage(offCanvas, 0, 0, W, H, 0, 0, W * s, H * s);

    // Crisp hi-res overlay text inside monitor prompt bar & window time badge
    const promptY = (screen.y + screen.h - 10) * s;
    const promptX = (screen.x + 5) * s;
    const fontSize = Math.max(8, Math.round(5.5 * s));
    visCtx.font = `${fontSize}px "Press Start 2P", monospace`;
    visCtx.textAlign = 'left';
    visCtx.textBaseline = 'middle';
    visCtx.fillStyle = hoverMonitor ? P.yellow : P.lime;
    visCtx.fillText('> CLICK ME', promptX, promptY + 4 * s);

    // Tiny time-of-day tag on window sill when hovering window
    if (windowBox && hoverWindow) {
      const bSize = Math.max(12, Math.round(7 * s));
      visCtx.font = `${bSize}px "VT323", monospace`;
      visCtx.textAlign = 'center';
      visCtx.textBaseline = 'bottom';
      visCtx.fillStyle = P.yellow;
      visCtx.fillText(
        `${cfg.label} (${phaseOverride === null ? 'live' : 'preview'})`,
        (windowBox.x + windowBox.w / 2) * s,
        (windowBox.y - 4) * s
      );
    }
  }

  const loop: LoopHandle = createLoop((dt) => {
    time += dt;
    updateCharacter(charState, dt, opts.reducedMotion);
    render();
  });

  // Event listeners
  const onResize = () => {
    syncCanvasSize();
    if (!zoomed) {
      holder.style.transition = 'none';
      holder.style.transform = 'none';
    }
    render();
  };

  const onMonitorEnter = () => {
    hoverMonitor = true;
    render();
  };
  const onMonitorLeave = () => {
    hoverMonitor = false;
    render();
  };
  const onMonitorActivate = () => {
    opts.onMonitorClick();
  };

  const onWindowEnter = () => {
    hoverWindow = true;
    render();
  };
  const onWindowLeave = () => {
    hoverWindow = false;
    render();
  };
  const onWindowClick = () => {
    if (phaseOverride === null) {
      phaseOverride = 'dawn';
    } else {
      phaseOverride = phaseOverride === 'night' ? null : nextPhase(phaseOverride);
    }
    render();
  };

  window.addEventListener('resize', onResize);
  monitorBtn.addEventListener('pointerenter', onMonitorEnter);
  monitorBtn.addEventListener('pointerleave', onMonitorLeave);
  monitorBtn.addEventListener('click', onMonitorActivate);
  windowBtn.addEventListener('pointerenter', onWindowEnter);
  windowBtn.addEventListener('pointerleave', onWindowLeave);
  windowBtn.addEventListener('click', onWindowClick);

  syncCanvasSize();
  render();

  function computeZoomTransform(): string {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sc = layout.screen;
    const sx = sc.x * layout.s;
    const sy = sc.y * layout.s;
    const sw = sc.w * layout.s;
    const sh = sc.h * layout.s;
    const scale = Math.max(vw / sw, vh / sh) * 1.06;
    const tx = vw / 2 - (sx + sw / 2) * scale;
    const ty = vh / 2 - (sy + sh / 2) * scale;
    return `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${scale.toFixed(3)})`;
  }

  return {
    start() {
      syncCanvasSize();
      render();
      loop.start();
    },
    stop() {
      loop.stop();
    },
    async zoomIn() {
      zoomed = true;
      caption.style.opacity = '0';
      if (opts.reducedMotion) {
        holder.style.transition = 'none';
        holder.style.transform = computeZoomTransform();
        return;
      }
      holder.style.transition = 'transform 800ms cubic-bezier(0.45, 0, 0.25, 1)';
      // force reflow
      void holder.offsetWidth;
      holder.style.transform = computeZoomTransform();
      await new Promise((r) => window.setTimeout(r, 780));
    },
    async zoomOut() {
      zoomed = false;
      layer.classList.remove('is-hidden');
      if (opts.reducedMotion) {
        holder.style.transition = 'none';
        holder.style.transform = 'none';
        caption.style.opacity = '1';
        return;
      }
      holder.style.transition = 'none';
      holder.style.transform = computeZoomTransform();
      void holder.offsetWidth;
      holder.style.transition = 'transform 700ms cubic-bezier(0.25, 0.8, 0.25, 1)';
      holder.style.transform = 'none';
      await new Promise((r) => window.setTimeout(r, 700));
      caption.style.opacity = '1';
    },
    setVisible(visible: boolean) {
      layer.classList.toggle('is-hidden', !visible);
      if (visible) {
        caption.style.opacity = zoomed ? '0' : '1';
      }
    },
    setPhase(p: DayPhase) {
      phaseOverride = p;
      render();
    },
    getPhase() {
      return currentPhase();
    },
    setPortrait(image) {
      portrait = image;
      render();
    },
    destroy() {
      loop.stop();
      window.removeEventListener('resize', onResize);
      monitorBtn.removeEventListener('pointerenter', onMonitorEnter);
      monitorBtn.removeEventListener('pointerleave', onMonitorLeave);
      monitorBtn.removeEventListener('click', onMonitorActivate);
      windowBtn.removeEventListener('pointerenter', onWindowEnter);
      windowBtn.removeEventListener('pointerleave', onWindowLeave);
      windowBtn.removeEventListener('click', onWindowClick);
      layer.remove();
    },
  };
}
