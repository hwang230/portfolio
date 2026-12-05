import type { AnimFactory } from './types';
import { createPixelStage, label, type StagePointerEvent } from '../engine/stage';
import { P } from '../engine/palette';
import { dither, line, outlineRect, pixelCircle, px as drawPx, rect } from '../engine/pixel';
import { makeControls } from '../engine/controls';

const LOW_W = 384;
const LOW_H = 240;
const MATCH_SECONDS = 300;
const FLOOR_Y = 186;
const LEFT_HOOP_X = 30;
const RIGHT_HOOP_X = 354;
const HOOP_Y = 116;
const THREE_DIST = 84;
const PLAYER_GRAVITY = 560;
const BALL_GRAVITY = 520;

type ScreenMode = 'start' | 'play' | 'gameover';
type PlayMode = '1p' | '2p';
type HairStyle = 'curly-glasses' | 'hightop-band' | 'ponytail-band' | 'spiky' | 'robot';

interface CharDef {
  id: string;
  name: string;
  shortName: string;
  num: string;
  skin: string;
  skinShade: string;
  jersey: string;
  trim: string;
  numColor: string;
  hair: string;
  hairHighlight: string;
  bandColor?: string;
  hairStyle: HairStyle;
  spd: number;
  jmp: number;
  sht: number;
  bio: string;
}

const ROSTER: readonly CharDef[] = [
  {
    id: 'hugh',
    name: 'HUGH',
    shortName: 'HUGH',
    num: '23',
    skin: P.peach,
    skinShade: P.orange,
    jersey: P.navy,
    trim: P.blue,
    numColor: P.white,
    hair: P.black,
    hairHighlight: P.dgray,
    hairStyle: 'curly-glasses',
    spd: 8,
    jmp: 8,
    sht: 8,
    bio: 'CURLY HAIR · GLASSES · ALL-AROUND',
  },
  {
    id: 'marcus',
    name: 'MARCUS',
    shortName: 'MARC',
    num: '34',
    skin: P.brown,
    skinShade: P.black,
    jersey: P.red,
    trim: P.orange,
    numColor: P.white,
    hair: P.black,
    hairHighlight: P.dgray,
    bandColor: P.red,
    hairStyle: 'hightop-band',
    spd: 7,
    jmp: 9,
    sht: 7,
    bio: 'HIGH-TOP FADE · SKYWALKER DUNKER',
  },
  {
    id: 'elena',
    name: 'ELENA',
    shortName: 'ELEN',
    num: '11',
    skin: P.peach,
    skinShade: P.orange,
    jersey: P.green,
    trim: P.lime,
    numColor: P.white,
    hair: P.black,
    hairHighlight: P.brown,
    bandColor: P.yellow,
    hairStyle: 'ponytail-band',
    spd: 9,
    jmp: 7,
    sht: 9,
    bio: 'PONYTAIL · SHARPSHOOTER 3PT',
  },
  {
    id: 'alex',
    name: 'ALEX',
    shortName: 'ALEX',
    num: '7',
    skin: P.peach,
    skinShade: P.orange,
    jersey: P.plum,
    trim: P.pink,
    numColor: P.white,
    hair: P.yellow,
    hairHighlight: P.orange,
    hairStyle: 'spiky',
    spd: 9,
    jmp: 8,
    sht: 7,
    bio: 'SPIKY BLOND · SPEEDSTER STEALER',
  },
  {
    id: 'rv32',
    name: 'RV32-BOT',
    shortName: 'RV32',
    num: '32',
    skin: P.lgray,
    skinShade: P.dgray,
    jersey: P.yellow,
    trim: P.navy,
    numColor: P.navy,
    hair: P.lgray,
    hairHighlight: P.lime,
    hairStyle: 'robot',
    spd: 7,
    jmp: 8,
    sht: 9,
    bio: 'LIME VISOR · PRECISION ARC CPU',
  },
];

interface PlayerState {
  idx: 0 | 1;
  char: CharDef;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  stridePhase: number;
  actionTimer: number;
  actionCooldown: number;
  shootAnim: number;
  dunkTimer: number;
  dunkTargetX: number;
  stealImmunity: number;
  jumpBuffer: number;
  pts: number;
  threes: number;
  steals: number;
  blocks: number;
  cpuThink: number;
  cpuDriveBias: number;
  cpuReact: number;
}

interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  mode: 'loose' | 'held' | 'shot' | 'scored';
  owner: 0 | 1 | null;
  shotOwner: 0 | 1;
  shotPoints: 2 | 3;
  shotTimer: number;
  pickupCooldown: [number, number];
  afterScoreTimer: number;
  nextInbounder: 0 | 1;
  wasShot: boolean;
}

interface Callout {
  text: string;
  x: number;
  y: number;
  color: string;
  timer: number;
  maxTimer: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
}

interface HitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const MICRO_GLYPHS: Record<string, readonly string[]> = {
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['011', '100', '100', '100', '011'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  G: ['011', '100', '101', '101', '011'],
  H: ['101', '101', '111', '101', '101'],
  L: ['100', '100', '100', '100', '111'],
  M: ['101', '111', '111', '101', '101'],
  N: ['101', '111', '111', '111', '101'],
  R: ['110', '101', '110', '101', '101'],
  S: ['011', '100', '010', '001', '110'],
  U: ['101', '101', '101', '101', '111'],
  V: ['101', '101', '101', '101', '010'],
  X: ['101', '101', '010', '101', '101'],
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '7': ['111', '001', '010', '010', '010'],
};

const BIG_DIGITS: Record<string, readonly string[]> = {
  '1': ['0110', '1110', '0110', '0110', '0110', '0110', '0110', '1111'],
  '2': ['01110', '11011', '00011', '00110', '01100', '11000', '11000', '11111'],
  '3': ['11110', '00011', '00011', '01110', '00011', '00011', '11011', '01110'],
  '4': ['11011', '11011', '11011', '11111', '00011', '00011', '00011', '00011'],
  '7': ['11111', '11011', '00011', '00110', '00110', '01100', '01100', '01100'],
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function inBox(b: HitBox, x: number, y: number): boolean {
  return x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
}

function drawMicroText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  color: string
): void {
  const chars = text.split('');
  const totalW = chars.length * 3 + Math.max(0, chars.length - 1);
  let ox = Math.round(cx - totalW / 2);
  for (const ch of chars) {
    const g = MICRO_GLYPHS[ch];
    if (g) {
      for (let r = 0; r < g.length; r++) {
        for (let col = 0; col < g[r].length; col++) {
          if (g[r][col] === '1') drawPx(ctx, ox + col, y + r, color);
        }
      }
    }
    ox += 4;
  }
}

function drawBigDigits(
  ctx: CanvasRenderingContext2D,
  numStr: string,
  cx: number,
  y: number,
  color: string,
  shadowColor: string
): void {
  const digits = numStr.split('');
  const widths = digits.map((d) => BIG_DIGITS[d]?.[0].length ?? 4);
  const totalW = widths.reduce((a, b) => a + b, 0) + Math.max(0, digits.length - 1) * 2;
  let ox = Math.round(cx - totalW / 2);
  for (let i = 0; i < digits.length; i++) {
    const g = BIG_DIGITS[digits[i]];
    if (g) {
      for (let r = 0; r < g.length; r++) {
        for (let col = 0; col < g[r].length; col++) {
          if (g[r][col] === '1') {
            drawPx(ctx, ox + col + 1, y + r + 1, shadowColor);
            drawPx(ctx, ox + col, y + r, color);
          }
        }
      }
    }
    ox += widths[i] + 2;
  }
}

function drawBasketball(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  rot: number
): void {
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  pixelCircle(ctx, ix, iy, r, P.orange, true);
  pixelCircle(ctx, ix, iy, r, P.black, false);
  // Subtle lower-right rim shadow & top-left gloss
  for (let dy = 1; dy <= r - 1; dy++) {
    const span = Math.floor(Math.sqrt(r * r - dy * dy));
    if (span >= 2) drawPx(ctx, ix + span - 1, iy + dy, P.brown);
  }
  drawPx(ctx, ix - Math.max(1, Math.floor(r * 0.45)), iy - Math.max(1, Math.floor(r * 0.45)), P.peach);
  // Rotating seam lines
  const sOff = Math.round(Math.sin(rot) * (r * 0.45));
  line(ctx, ix - r + 1, iy, ix + r - 1, iy, P.brown);
  line(ctx, ix + sOff, iy - r + 1, ix - sOff, iy + r - 1, P.brown);
}

/**
 * Shared front-facing character portrait renderer (used on roster cards and top scoreboard).
 */
function drawPortraitHead(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  c: CharDef,
  withShoulders: boolean
): void {
  const ix = Math.round(cx);
  const iy = Math.round(cy);

  if (withShoulders) {
    // Jersey shoulders + collar
    rect(ctx, ix - 8, iy + 6, 16, 6, c.jersey);
    rect(ctx, ix - 6, iy + 6, 12, 2, c.trim);
    rect(ctx, ix - 4, iy + 6, 8, 2, c.skin);
    rect(ctx, ix - 2, iy + 4, 4, 3, c.skinShade);
  }

  if (c.hairStyle === 'robot') {
    // Antenna + metallic chassis head + glowing lime visor
    rect(ctx, ix, iy - 11, 1, 3, P.dgray);
    drawPx(ctx, ix, iy - 12, P.lime);
    rect(ctx, ix - 6, iy - 8, 12, 12, c.skin);
    outlineRect(ctx, ix - 6, iy - 8, 12, 12, P.dgray);
    rect(ctx, ix - 5, iy - 4, 10, 4, P.black);
    rect(ctx, ix - 4, iy - 3, 8, 2, P.lime);
    drawPx(ctx, ix - 3, iy - 3, P.white);
    rect(ctx, ix - 3, iy + 1, 6, 1, P.dgray);
    return;
  }

  // Ears + face oval
  rect(ctx, ix - 6, iy - 2, 1, 3, c.skinShade);
  rect(ctx, ix + 5, iy - 2, 1, 3, c.skinShade);
  rect(ctx, ix - 5, iy - 6, 10, 10, c.skin);
  rect(ctx, ix - 4, iy + 3, 8, 2, c.skin);
  rect(ctx, ix - 3, iy + 4, 6, 1, c.skinShade);

  // Hair styles (front-facing)
  if (c.hairStyle === 'curly-glasses') {
    // Bumpy natural curly dark hair crown & side puffs
    pixelCircle(ctx, ix - 4, iy - 6, 3, c.hair, true);
    pixelCircle(ctx, ix, iy - 8, 3, c.hair, true);
    pixelCircle(ctx, ix + 4, iy - 6, 3, c.hair, true);
    pixelCircle(ctx, ix - 6, iy - 3, 2, c.hair, true);
    pixelCircle(ctx, ix + 6, iy - 3, 2, c.hair, true);
    rect(ctx, ix - 5, iy - 7, 10, 3, c.hair);
    // Curly bangs dipping slightly over forehead
    drawPx(ctx, ix - 3, iy - 4, c.hair);
    drawPx(ctx, ix + 1, iy - 4, c.hair);
    // Curl texture highlights
    rect(ctx, ix - 4, iy - 8, 2, 1, c.hairHighlight);
    rect(ctx, ix + 1, iy - 9, 2, 1, c.hairHighlight);
    drawPx(ctx, ix - 6, iy - 4, c.hairHighlight);
    drawPx(ctx, ix + 5, iy - 4, c.hairHighlight);

    // Black rectangular glasses with tiny white lens glints & dark eyes behind
    rect(ctx, ix - 5, iy - 3, 4, 3, P.black);
    rect(ctx, ix + 1, iy - 3, 4, 3, P.black);
    rect(ctx, ix - 1, iy - 2, 2, 1, P.black); // bridge
    // Lens interior + dark pupils + white glints
    rect(ctx, ix - 4, iy - 2, 2, 1, P.peach);
    rect(ctx, ix + 2, iy - 2, 2, 1, P.peach);
    drawPx(ctx, ix - 3, iy - 2, P.black);
    drawPx(ctx, ix + 2, iy - 2, P.black);
    drawPx(ctx, ix - 4, iy - 2, P.white);
    drawPx(ctx, ix + 3, iy - 2, P.white);
  } else if (c.hairStyle === 'hightop-band') {
    rect(ctx, ix - 5, iy - 11, 10, 5, c.hair);
    rect(ctx, ix - 4, iy - 10, 8, 1, c.hairHighlight);
    rect(ctx, ix - 5, iy - 6, 10, 2, c.bandColor ?? P.red);
    drawPx(ctx, ix - 3, iy - 6, P.white);
    drawPx(ctx, ix - 3, iy - 2, P.black);
    drawPx(ctx, ix + 2, iy - 2, P.black);
  } else if (c.hairStyle === 'ponytail-band') {
    rect(ctx, ix - 5, iy - 8, 10, 3, c.hair);
    rect(ctx, ix - 6, iy - 6, 2, 4, c.hair);
    rect(ctx, ix + 4, iy - 6, 2, 4, c.hair);
    rect(ctx, ix + 5, iy - 7, 3, 5, c.hair); // side ponytail peek
    rect(ctx, ix - 5, iy - 6, 10, 2, c.bandColor ?? P.yellow);
    drawPx(ctx, ix - 3, iy - 2, P.black);
    drawPx(ctx, ix + 2, iy - 2, P.black);
  } else {
    // Spiky yellow hair
    rect(ctx, ix - 5, iy - 8, 10, 3, c.hair);
    line(ctx, ix - 5, iy - 7, ix - 6, iy - 11, c.hair);
    line(ctx, ix - 2, iy - 8, ix - 2, iy - 11, c.hair);
    line(ctx, ix + 1, iy - 8, ix + 2, iy - 11, c.hair);
    line(ctx, ix + 4, iy - 7, ix + 6, iy - 10, c.hair);
    drawPx(ctx, ix - 2, iy - 9, c.hairHighlight);
    drawPx(ctx, ix + 2, iy - 9, c.hairHighlight);
    drawPx(ctx, ix - 3, iy - 2, P.black);
    drawPx(ctx, ix + 2, iy - 2, P.black);
  }

  // Confident mouth
  rect(ctx, ix - 2, iy + 1, 4, 1, c.skinShade);
}

/**
 * Large (~66px tall) back-of-player jersey sprite for the start screen.
 */
function drawPlayerBack(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  c: CharDef,
  idlePhase: number,
  animateBounce: boolean
): void {
  const ix = Math.round(cx);
  const by = Math.round(bottomY);
  const bob = animateBounce ? Math.round(Math.sin(idlePhase * 2.4)) : 0;
  const ballOffset = animateBounce ? Math.round(Math.abs(Math.sin(idlePhase * 4.5)) * 12) : 0;

  // Floor shadow under feet + bouncing ball
  dither(ctx, ix - 15, by - 1, 30, 3, P.black, 0.5);
  dither(ctx, ix + 15, by - 1, 11, 2, P.black, 0.5);

  // Sneakers (y: by-6 .. by)
  rect(ctx, ix - 10, by - 6, 7, 5, c.jersey);
  rect(ctx, ix - 10, by - 5, 7, 1, c.trim);
  rect(ctx, ix - 10, by - 1, 7, 1, P.white);
  rect(ctx, ix + 3, by - 6, 7, 5, c.jersey);
  rect(ctx, ix + 3, by - 5, 7, 1, c.trim);
  rect(ctx, ix + 3, by - 1, 7, 1, P.white);

  // Calves & striped crew socks (y: by-16 .. by-6)
  rect(ctx, ix - 8, by - 16, 4, 6, c.skin);
  rect(ctx, ix - 5, by - 16, 1, 6, c.skinShade);
  rect(ctx, ix + 4, by - 16, 4, 6, c.skin);
  rect(ctx, ix + 7, by - 16, 1, 6, c.skinShade);
  rect(ctx, ix - 8, by - 10, 4, 4, P.white);
  rect(ctx, ix - 8, by - 9, 4, 1, c.trim);
  rect(ctx, ix + 4, by - 10, 4, 4, P.white);
  rect(ctx, ix + 4, by - 9, 4, 1, c.trim);

  // Basketball shorts (y: by-29 .. by-15)
  rect(ctx, ix - 11, by - 29 + bob, 22, 14, c.jersey);
  rect(ctx, ix - 1, by - 19 + bob, 2, 4, P.black); // leg gap
  rect(ctx, ix - 11, by - 29 + bob, 2, 14, c.trim); // side stripe L
  rect(ctx, ix + 9, by - 29 + bob, 2, 14, c.trim); // side stripe R
  rect(ctx, ix - 11, by - 17 + bob, 10, 2, c.trim);
  rect(ctx, ix + 1, by - 17 + bob, 10, 2, c.trim);
  rect(ctx, ix - 11, by - 29 + bob, 22, 2, c.trim); // waistband

  // Arms (left arm relaxed, right arm dribbling basketball)
  rect(ctx, ix - 15, by - 48 + bob, 4, 18, c.skin);
  rect(ctx, ix - 15, by - 48 + bob, 1, 18, c.skinShade);
  rect(ctx, ix + 11, by - 48 + bob, 4, 14, c.skin);
  rect(ctx, ix + 14, by - 48 + bob, 1, 14, c.skinShade);
  // Right forearm reaching down toward dribble
  rect(ctx, ix + 12, by - 35 + bob, 5, 6, c.skin);

  // Sleeveless basketball jersey back (y: by-50 .. by-29)
  rect(ctx, ix - 11, by - 50 + bob, 22, 21, c.jersey);
  // Armhole & shoulder strap trim
  rect(ctx, ix - 11, by - 50 + bob, 3, 9, c.trim);
  rect(ctx, ix + 8, by - 50 + bob, 3, 9, c.trim);
  rect(ctx, ix - 11, by - 42 + bob, 2, 13, c.trim);
  rect(ctx, ix + 9, by - 42 + bob, 2, 13, c.trim);
  // Curved neck trim
  rect(ctx, ix - 5, by - 51 + bob, 10, 3, c.trim);
  rect(ctx, ix - 4, by - 52 + bob, 8, 3, c.skin);
  rect(ctx, ix - 3, by - 53 + bob, 6, 2, c.skinShade);

  // Jersey Nameplate + Large Crisp Number on back
  const nameTag = c.id === 'rv32' ? 'RV32' : c.name;
  drawMicroText(ctx, nameTag, ix, by - 46 + bob, c.numColor);
  drawBigDigits(ctx, c.num, ix, by - 39 + bob, c.numColor, P.black);

  // Head & Back-of-Hair Silhouette (y: by-68 .. by-52)
  const hy = by - 59 + bob;
  if (c.hairStyle === 'robot') {
    rect(ctx, ix, hy - 11, 1, 4, P.dgray);
    drawPx(ctx, ix, hy - 12, P.lime);
    rect(ctx, ix - 7, hy - 7, 14, 14, c.skin);
    outlineRect(ctx, ix - 7, hy - 7, 14, 14, P.dgray);
    rect(ctx, ix - 5, hy - 2, 10, 2, P.black);
    rect(ctx, ix - 4, hy - 1, 8, 1, P.lime);
    rect(ctx, ix - 4, hy + 2, 8, 2, P.dgray);
  } else {
    // Ears
    rect(ctx, ix - 8, hy - 1, 2, 4, c.skin);
    rect(ctx, ix + 6, hy - 1, 2, 4, c.skin);
    // Cranium base
    rect(ctx, ix - 7, hy - 6, 14, 12, c.skinShade);

    if (c.hairStyle === 'curly-glasses') {
      // Black glasses temple arms peeking cleanly on BOTH sides over the ears!
      rect(ctx, ix - 10, hy - 2, 4, 2, P.black);
      rect(ctx, ix + 6, hy - 2, 4, 2, P.black);
      drawPx(ctx, ix - 8, hy - 2, P.white);
      drawPx(ctx, ix + 7, hy - 2, P.white);

      // Lush bumpy natural curly dark hair mass across back & crown
      pixelCircle(ctx, ix - 5, hy - 6, 4, c.hair, true);
      pixelCircle(ctx, ix, hy - 8, 5, c.hair, true);
      pixelCircle(ctx, ix + 5, hy - 6, 4, c.hair, true);
      pixelCircle(ctx, ix - 7, hy - 2, 3, c.hair, true);
      pixelCircle(ctx, ix + 7, hy - 2, 3, c.hair, true);
      pixelCircle(ctx, ix - 4, hy + 2, 3, c.hair, true);
      pixelCircle(ctx, ix + 4, hy + 2, 3, c.hair, true);
      rect(ctx, ix - 6, hy - 7, 12, 10, c.hair);
      // Bumpy curly crown & nape tufts
      drawPx(ctx, ix - 6, hy - 10, c.hair);
      drawPx(ctx, ix + 5, hy - 10, c.hair);
      drawPx(ctx, ix - 4, hy + 5, c.hair);
      drawPx(ctx, ix - 1, hy + 6, c.hair);
      drawPx(ctx, ix + 2, hy + 5, c.hair);
      // Re-draw glasses temple tips cleanly outside the side curls
      rect(ctx, ix - 10, hy - 1, 3, 1, P.black);
      rect(ctx, ix + 7, hy - 1, 3, 1, P.black);
      drawPx(ctx, ix - 8, hy - 1, P.white);
      drawPx(ctx, ix + 7, hy - 1, P.white);

      // Layered curl highlights for unmistakable curly texture
      rect(ctx, ix - 6, hy - 8, 2, 1, c.hairHighlight);
      rect(ctx, ix - 1, hy - 10, 3, 1, c.hairHighlight);
      rect(ctx, ix + 4, hy - 8, 2, 1, c.hairHighlight);
      rect(ctx, ix - 3, hy - 5, 3, 1, c.hairHighlight);
      rect(ctx, ix + 2, hy - 4, 2, 1, c.hairHighlight);
      rect(ctx, ix - 7, hy - 3, 2, 1, c.hairHighlight);
      rect(ctx, ix + 5, hy - 2, 2, 1, c.hairHighlight);
      rect(ctx, ix - 2, hy + 1, 2, 1, c.hairHighlight);
      rect(ctx, ix + 2, hy + 2, 2, 1, c.hairHighlight);
    } else if (c.hairStyle === 'hightop-band') {
      rect(ctx, ix - 7, hy - 13, 14, 9, c.hair);
      rect(ctx, ix - 6, hy - 12, 12, 1, c.hairHighlight);
      rect(ctx, ix - 6, hy - 4, 12, 9, c.hair);
      rect(ctx, ix - 7, hy - 4, 14, 3, c.bandColor ?? P.red);
      rect(ctx, ix + 1, hy - 1, 2, 3, c.bandColor ?? P.red);
    } else if (c.hairStyle === 'ponytail-band') {
      pixelCircle(ctx, ix, hy - 3, 7, c.hair, true);
      rect(ctx, ix - 7, hy - 4, 14, 2, c.bandColor ?? P.yellow);
      rect(ctx, ix - 2, hy - 2, 4, 3, c.bandColor ?? P.yellow);
      // Long ponytail cascading onto jersey upper back
      rect(ctx, ix - 2, hy + 1, 4, 11, c.hair);
      rect(ctx, ix - 1, hy + 3, 1, 8, c.hairHighlight);
    } else {
      // Spiky yellow hair back
      pixelCircle(ctx, ix, hy - 3, 7, c.hair, true);
      line(ctx, ix - 6, hy - 6, ix - 9, hy - 12, c.hair);
      line(ctx, ix - 2, hy - 8, ix - 3, hy - 13, c.hair);
      line(ctx, ix + 2, hy - 8, ix + 3, hy - 13, c.hair);
      line(ctx, ix + 6, hy - 6, ix + 9, hy - 11, c.hair);
      rect(ctx, ix - 4, hy + 2, 8, 3, c.hairHighlight);
    }
  }

  // Basketball bouncing at player's right side
  drawBasketball(ctx, ix + 20, by - 7 - ballOffset, 6, idlePhase * 3);
}

/**
 * On-court ~30px tall side/3-quarter athlete renderer.
 */
function drawPlayerCourt(ctx: CanvasRenderingContext2D, p: PlayerState, hasBall: boolean): void {
  const ix = Math.round(p.x);
  const iy = Math.round(p.y);
  const dir = p.facing;
  const c = p.char;
  const airborne = p.y < FLOOR_Y - 2;
  const stride = Math.abs(p.vx) > 8 && !airborne ? Math.round(Math.sin(p.stridePhase) * 3) : 0;

  // Floor shadow directly below player
  const shadowShrink = clamp(Math.floor((FLOOR_Y - p.y) / 14), 0, 4);
  dither(ctx, ix - (7 - shadowShrink), FLOOR_Y - 1, (7 - shadowShrink) * 2, 2, P.black, 0.5);

  // Legs & sneakers
  const legLx = ix - 3 - stride;
  const legRx = ix + 1 + stride;
  const kneeLift = airborne ? -2 : 0;
  rect(ctx, legLx, iy - 7 + kneeLift, 2, 5, c.skin);
  rect(ctx, legRx, iy - 7 + kneeLift, 2, 5, c.skinShade);
  rect(ctx, legLx, iy - 3 + kneeLift, 3, 2, P.white);
  rect(ctx, legLx + (dir < 0 ? -1 : 0), iy - 2 + kneeLift, 4, 2, c.jersey);
  rect(ctx, legRx, iy - 3 + kneeLift, 3, 2, P.white);
  rect(ctx, legRx + (dir < 0 ? -1 : 0), iy - 2 + kneeLift, 4, 2, c.trim);

  // Shorts
  rect(ctx, ix - 5, iy - 13 + kneeLift, 10, 6, c.jersey);
  rect(ctx, ix - 1, iy - 13 + kneeLift, 2, 6, c.trim);
  rect(ctx, ix - 5, iy - 9 + kneeLift, 10, 1, c.trim);

  // Torso / Jersey
  const lean = p.actionTimer > 0 && !hasBall ? dir * 2 : 0;
  rect(ctx, ix - 6 + lean, iy - 22 + kneeLift, 12, 10, c.jersey);
  rect(ctx, ix - 6 + lean, iy - 22 + kneeLift, 12, 2, c.trim);
  rect(ctx, ix + (dir > 0 ? -5 : 3) + lean, iy - 21 + kneeLift, 2, 8, c.trim);
  // Crisp jersey number
  drawMicroText(ctx, c.num, ix + lean + (dir > 0 ? 1 : -1), iy - 19 + kneeLift, c.numColor);

  // Arms (shooting/rebounding reach vs steal lunge vs dribble)
  if (p.dunkTimer > 0) {
    rect(ctx, ix + dir * 2, iy - 31 + kneeLift, 3, 11, c.skin);
  } else if (p.shootAnim > 0 || (airborne && !hasBall)) {
    // Both arms reaching up for rebound / block / shot release
    rect(ctx, ix - 5, iy - 31 + kneeLift, 2, 10, c.skin);
    rect(ctx, ix + 3, iy - 31 + kneeLift, 2, 10, c.skin);
  } else if (p.actionTimer > 0 && !hasBall) {
    // Steal lunge reach
    rect(ctx, ix + dir * 4 + lean, iy - 20 + kneeLift, 7 * dir, 3, c.skin);
    drawPx(ctx, ix + dir * 11 + lean, iy - 19 + kneeLift, P.yellow);
  } else {
    rect(ctx, ix - 2 + dir * 4, iy - 20 + kneeLift, 3, 7, c.skin);
  }

  // Head + Signature Hair / Glasses / Visor
  const hx = ix + lean;
  const hy = iy - 28 + kneeLift;
  if (c.hairStyle === 'robot') {
    drawPx(ctx, hx, hy - 6, P.lime);
    rect(ctx, hx, hy - 5, 1, 2, P.dgray);
    rect(ctx, hx - 4, hy - 3, 8, 8, c.skin);
    outlineRect(ctx, hx - 4, hy - 3, 8, 8, P.dgray);
    rect(ctx, hx + (dir > 0 ? -1 : -3), hy - 1, 5, 2, P.black);
    rect(ctx, hx + (dir > 0 ? 0 : -2), hy - 1, 3, 1, P.lime);
    return;
  }

  // Face
  rect(ctx, hx - 4, hy - 3, 8, 7, c.skin);
  rect(ctx, hx - 3, hy + 3, 6, 1, c.skinShade);

  if (c.hairStyle === 'curly-glasses') {
    // Natural curly dark hair with bumpy curl silhouette
    pixelCircle(ctx, hx - 3, hy - 4, 2, c.hair, true);
    pixelCircle(ctx, hx, hy - 5, 2, c.hair, true);
    pixelCircle(ctx, hx + 3, hy - 4, 2, c.hair, true);
    pixelCircle(ctx, hx - dir * 4, hy - 1, 2, c.hair, true);
    rect(ctx, hx - 4, hy - 5, 8, 3, c.hair);
    drawPx(ctx, hx - 3, hy - 5, c.hairHighlight);
    drawPx(ctx, hx, hy - 6, c.hairHighlight);
    drawPx(ctx, hx + 2, hy - 5, c.hairHighlight);
    drawPx(ctx, hx - dir * 4, hy - 1, c.hairHighlight);
    // Black rectangular glasses facing direction
    const gx = dir > 0 ? hx : hx - 4;
    rect(ctx, gx, hy - 2, 4, 3, P.black);
    rect(ctx, gx + 1, hy - 1, 2, 1, c.skin);
    drawPx(ctx, gx + (dir > 0 ? 2 : 1), hy - 1, P.black);
    drawPx(ctx, gx + (dir > 0 ? 1 : 2), hy - 2, P.white); // lens glint
    line(ctx, hx - dir * 3, hy - 1, gx, hy - 1, P.black); // temple arm
  } else if (c.hairStyle === 'hightop-band') {
    rect(ctx, hx - 4, hy - 7, 8, 4, c.hair);
    rect(ctx, hx - 3, hy - 7, 6, 1, c.hairHighlight);
    rect(ctx, hx - 4, hy - 3, 8, 2, c.bandColor ?? P.red);
    drawPx(ctx, hx + dir * 2, hy, P.black);
  } else if (c.hairStyle === 'ponytail-band') {
    rect(ctx, hx - 4, hy - 5, 8, 3, c.hair);
    rect(ctx, hx - 4, hy - 3, 8, 1, c.bandColor ?? P.yellow);
    rect(ctx, hx - dir * 6, hy - 3, 3, 5, c.hair); // bouncing ponytail
    drawPx(ctx, hx + dir * 2, hy, P.black);
  } else {
    rect(ctx, hx - 4, hy - 5, 8, 2, c.hair);
    drawPx(ctx, hx - 3, hy - 7, c.hair);
    drawPx(ctx, hx, hy - 8, c.hair);
    drawPx(ctx, hx + 3, hy - 7, c.hair);
    drawPx(ctx, hx + 1, hy - 6, c.hairHighlight);
    drawPx(ctx, hx + dir * 2, hy, P.black);
  }
}

/**
 * Draws a crisp basketball backboard, rim, and animated flexing pixel net.
 */
function drawHoop(
  ctx: CanvasRenderingContext2D,
  isRight: boolean,
  swishTimer: number
): void {
  const boardX = isRight ? 364 : 18;
  const rimStart = isRight ? 347 : 22;
  const rimEnd = isRight ? 363 : 38;
  const rimMid = isRight ? RIGHT_HOOP_X : LEFT_HOOP_X;
  const stanchionX = isRight ? 370 : 8;

  // Stanchion & padded post
  rect(ctx, stanchionX, 106, 6, FLOOR_Y - 106, P.dgray);
  rect(ctx, stanchionX - 1, 158, 8, FLOOR_Y - 158, P.navy);
  rect(ctx, isRight ? 366 : 14, 108, 6, 4, P.dgray);

  // Glass backboard
  dither(ctx, boardX - 1, 88, 4, 36, P.blue, 0.5);
  rect(ctx, boardX, 88, 2, 36, P.white);
  rect(ctx, boardX, 106, 2, 10, P.red);

  // Orange rim (subtle dip on dunk/swish)
  const dip = swishTimer > 0.35 ? 1 : 0;
  rect(ctx, rimStart, HOOP_Y + dip, rimEnd - rimStart, 2, P.orange);
  rect(ctx, rimStart + 1, HOOP_Y + 2 + dip, rimEnd - rimStart - 2, 1, P.red);

  // Flexing pixel net
  const sway = swishTimer > 0 ? Math.round(Math.sin(swishTimer * 28) * 3) : 0;
  const flare = swishTimer > 0 ? Math.round(Math.sin(swishTimer * 14) * 2) : 0;
  for (let row = 0; row < 10; row++) {
    const t = row / 9;
    const ny = HOOP_Y + 3 + row + dip;
    const halfW = Math.round(7 - t * 3 + flare * Math.sin(t * Math.PI));
    const cx = rimMid + Math.round(sway * t);
    const col = row % 2 === 0 ? P.white : P.lgray;
    drawPx(ctx, cx - halfW, ny, col);
    drawPx(ctx, cx + halfW, ny, col);
    if (row % 3 === 0) {
      drawPx(ctx, cx - Math.floor(halfW / 2), ny, col);
      drawPx(ctx, cx + Math.floor(halfW / 2), ny, col);
    }
    if (row === 9) {
      line(ctx, cx - halfW, ny, cx + halfW, ny, P.lgray);
    }
  }
}

const factory: AnimFactory = (root, opts) => {
  const initialPlay = new URLSearchParams(window.location.search).get('screen') === 'play';

  let screen: ScreenMode = initialPlay ? 'play' : 'start';
  let playMode: PlayMode = '1p';
  let p1Idx = 0; // Default P1: Hugh (#23)
  let p2Idx = 1; // Default CPU/P2: Marcus (#34)
  let paused = opts.reducedMotion;
  let animClock = 0;
  let timeLeft = MATCH_SECONDS;
  let overtime = false;
  let crowdHype = 0;
  let screenShake = 0;
  let leftSwish = 0;
  let rightSwish = 0;
  let hoverId: string | null = null;

  let callouts: Callout[] = [];
  let particles: Particle[] = [];

  const keys = new Set<string>();
  const touchState = { left: false, right: false };
  let activeTouchAction: 'left' | 'right' | null = null;

  const makePlayer = (idx: 0 | 1, char: CharDef): PlayerState => ({
    idx,
    char,
    x: idx === 0 ? 148 : 236,
    y: FLOOR_Y,
    vx: 0,
    vy: 0,
    facing: idx === 0 ? 1 : -1,
    stridePhase: 0,
    actionTimer: 0,
    actionCooldown: 0,
    shootAnim: 0,
    dunkTimer: 0,
    dunkTargetX: idx === 0 ? RIGHT_HOOP_X : LEFT_HOOP_X,
    stealImmunity: 0,
    jumpBuffer: 0,
    pts: 0,
    threes: 0,
    steals: 0,
    blocks: 0,
    cpuThink: 0.4,
    cpuDriveBias: 0.5,
    cpuReact: 0,
  });

  const players: [PlayerState, PlayerState] = [
    makePlayer(0, ROSTER[p1Idx]),
    makePlayer(1, ROSTER[p2Idx]),
  ];

  const ball: BallState = {
    x: 192,
    y: 106,
    vx: 0,
    vy: -85,
    rot: 0,
    mode: 'loose',
    owner: null,
    shotOwner: 0,
    shotPoints: 2,
    shotTimer: 0,
    pickupCooldown: [0, 0],
    afterScoreTimer: 0,
    nextInbounder: 1,
    wasShot: false,
  };

  function addCallout(text: string, x: number, y: number, color: string, dur = 1.1): void {
    callouts.push({ text, x, y, color, timer: dur, maxTimer: dur });
    if (callouts.length > 6) callouts.shift();
  }

  function spawnParticles(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (i % 2) * 0.35;
      const spd = 35 + ((i * 23) % 55);
      particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 35,
        color,
        life: 0.38 + (i % 3) * 0.08,
      });
    }
  }

  function setupTipOff(): void {
    players[0].x = 148;
    players[0].y = FLOOR_Y - 12;
    players[0].vx = 18;
    players[0].vy = -110;
    players[0].facing = 1;
    players[1].x = 236;
    players[1].y = FLOOR_Y - 10;
    players[1].vx = -18;
    players[1].vy = -105;
    players[1].facing = -1;

    for (const p of players) {
      p.actionTimer = 0;
      p.actionCooldown = 0;
      p.shootAnim = 0;
      p.dunkTimer = 0;
      p.stealImmunity = 0;
      p.jumpBuffer = 0;
    }

    ball.x = 192;
    ball.y = 104;
    ball.vx = 0;
    ball.vy = -85;
    ball.mode = 'loose';
    ball.owner = null;
    ball.pickupCooldown = [0, 0];
    ball.wasShot = false;
    addCallout('TIP OFF!', 192, 68, P.yellow, 1.3);
  }

  function startMatch(): void {
    screen = 'play';
    timeLeft = MATCH_SECONDS;
    overtime = false;
    crowdHype = 0.5;
    screenShake = 0;
    leftSwish = 0;
    rightSwish = 0;
    callouts = [];
    particles = [];
    for (const p of players) {
      p.pts = 0;
      p.threes = 0;
      p.steals = 0;
      p.blocks = 0;
    }
    players[0].char = ROSTER[p1Idx];
    players[1].char = ROSTER[p2Idx];
    setupTipOff();
    stage.renderNow();
  }

  function giveInbound(toIdx: 0 | 1): void {
    const p = players[toIdx];
    const other = players[1 - toIdx];
    p.x = toIdx === 0 ? 112 : 272;
    p.y = FLOOR_Y;
    p.vx = 0;
    p.vy = 0;
    p.facing = toIdx === 0 ? 1 : -1;
    p.stealImmunity = 0.95;

    other.x = toIdx === 0 ? 226 : 158;
    other.y = FLOOR_Y;
    other.vx = 0;
    other.vy = 0;
    other.facing = toIdx === 0 ? -1 : 1;

    ball.mode = 'held';
    ball.owner = toIdx;
    ball.x = p.x + p.facing * 9;
    ball.y = p.y - 12;
    ball.vx = 0;
    ball.vy = 0;
    ball.wasShot = false;
  }

  function triggerJump(p: PlayerState): void {
    if (p.dunkTimer > 0) return;
    if (p.y >= FLOOR_Y - 1.5) {
      p.y = FLOOR_Y;
      p.vy = -(236 + (p.char.jmp - 7) * 16);
      p.jumpBuffer = 0;
    } else {
      p.jumpBuffer = 0.1;
    }
  }

  function scoreBasket(scorerIdx: 0 | 1, points: 2 | 3, labelText: string): void {
    const scorer = players[scorerIdx];
    scorer.pts += points;
    if (points === 3) scorer.threes++;

    const hoopX = scorerIdx === 0 ? RIGHT_HOOP_X : LEFT_HOOP_X;
    if (scorerIdx === 0) rightSwish = 0.6;
    else leftSwish = 0.6;

    crowdHype = 1.0;
    spawnParticles(hoopX, HOOP_Y + 4, points === 3 ? P.yellow : P.lime, 14);
    addCallout(`${labelText} +${points}`, hoopX - (scorerIdx === 0 ? 24 : -24), 84, P.yellow, 1.3);

    ball.mode = 'scored';
    ball.owner = null;
    ball.x = hoopX;
    ball.y = HOOP_Y + 4;
    ball.vx = 0;
    ball.vy = 68;
    ball.afterScoreTimer = 0.58;
    ball.nextInbounder = scorerIdx === 0 ? 1 : 0;

    if (overtime) {
      screen = 'gameover';
      stage.renderNow();
    }
  }

  function launchShot(p: PlayerState): void {
    const targetHoopX = p.idx === 0 ? RIGHT_HOOP_X : LEFT_HOOP_X;
    const targetHoopY = HOOP_Y - 1;
    const dist = Math.abs(p.x - targetHoopX);
    const airborne = p.y < FLOOR_Y - 10;

    // Close airborne jump triggers automatic SLAM DUNK!
    if (airborne && dist < 44) {
      p.dunkTimer = 0.16;
      p.dunkTargetX = targetHoopX + (p.idx === 0 ? -11 : 11);
      p.facing = p.idx === 0 ? 1 : -1;
      p.vy = Math.min(p.vy, -30);
      return;
    }

    const isThree = p.idx === 0 ? p.x <= RIGHT_HOOP_X - THREE_DIST : p.x >= LEFT_HOOP_X + THREE_DIST;
    const shotPoints: 2 | 3 = isThree ? 3 : 2;
    const startX = p.x + p.facing * 7;
    const startY = p.y - 25;

    // Compute clean parabolic arc under BALL_GRAVITY
    const def = players[1 - p.idx];
    const contested = Math.abs(def.x - p.x) < 26 && def.y < FLOOR_Y - 8;
    let makeProb = dist < 95 ? 0.84 : dist < 165 ? 0.67 : 0.34;
    makeProb += (p.char.sht - 7) * 0.05;
    if (airborne) makeProb += 0.05;
    if (contested) makeProb -= 0.24;
    makeProb = clamp(makeProb, 0.2, 0.94);

    const willMake = Math.random() < makeProb;
    const missDir = Math.random() < 0.5 ? -1 : 1;
    const missSpread = 7 + Math.random() * 5;
    const aimX = targetHoopX + (willMake ? 0 : missDir * missSpread);
    const aimY = targetHoopY + (willMake ? 0 : -4);

    const flightTime = clamp(0.46 + dist / 350, 0.48, 0.96);
    const vx = (aimX - startX) / flightTime;
    const vy = (aimY - startY - 0.5 * BALL_GRAVITY * flightTime * flightTime) / flightTime;

    p.facing = p.idx === 0 ? 1 : -1;
    p.shootAnim = 0.25;
    ball.mode = 'shot';
    ball.owner = null;
    ball.shotOwner = p.idx;
    ball.shotPoints = shotPoints;
    ball.shotTimer = 0;
    ball.x = startX;
    ball.y = startY;
    ball.vx = vx;
    ball.vy = vy;
    ball.wasShot = true;
    ball.pickupCooldown[p.idx] = 0.25;
  }

  function triggerAction(pIdx: 0 | 1): void {
    if (screen !== 'play' || paused) return;
    const p = players[pIdx];
    if (ball.mode === 'held' && ball.owner === pIdx) {
      if (p.dunkTimer <= 0) launchShot(p);
      return;
    }
    // Defense: steal lunge!
    if (p.actionCooldown <= 0) {
      p.actionTimer = 0.24;
      p.actionCooldown = 0.46;
      if (p.y >= FLOOR_Y - 1) p.vx += p.facing * 55;

      const opp = players[1 - pIdx];
      if (
        ball.mode === 'held' &&
        ball.owner === opp.idx &&
        opp.stealImmunity <= 0 &&
        Math.abs(p.x - opp.x) < 23 &&
        Math.abs(p.y - opp.y) < 22
      ) {
        ball.owner = pIdx;
        p.stealImmunity = 0.85;
        p.steals++;
        crowdHype = Math.max(crowdHype, 0.55);
        spawnParticles((p.x + opp.x) / 2, p.y - 16, P.yellow, 8);
        addCallout('STEAL!', p.x, p.y - 38, P.lime, 1.0);
      }
    }
  }

  function updateAI(dt: number): void {
    const cpu = players[1];
    const p1 = players[0];
    const spd = 92 + (cpu.char.spd - 7) * 14;
    let moveDir = 0;

    if (ball.mode === 'loose') {
      const diff = ball.x - cpu.x;
      if (Math.abs(diff) > 5) moveDir = Math.sign(diff);
      // Jump for tip-off or high rebounds
      if (ball.y < 156 && Math.abs(diff) < 34 && cpu.y >= FLOOR_Y - 1 && ball.vy > -110) {
        triggerJump(cpu);
      }
    } else if (ball.mode === 'held' && ball.owner === 1) {
      // CPU offense toward LEFT_HOOP_X (30)
      cpu.cpuThink -= dt;
      const distToHoop = cpu.x - LEFT_HOOP_X;
      const desiredSpot = cpu.cpuDriveBias > 0.45 ? 64 : 126; // Mix drives & 3PT shots
      if (distToHoop > desiredSpot + 10) moveDir = -1;
      else if (distToHoop < desiredSpot - 16) moveDir = 1;

      if (cpu.cpuThink <= 0) {
        if (distToHoop < 155) {
          if (cpu.y >= FLOOR_Y - 1) {
            triggerJump(cpu);
            cpu.cpuThink = 0.22; // Release near jump peak
          } else if (cpu.vy > -70) {
            triggerAction(1);
            cpu.cpuThink = 0.65 + Math.random() * 0.55;
            cpu.cpuDriveBias = Math.random();
          }
        } else {
          cpu.cpuThink = 0.35;
        }
      }
    } else if (ball.mode === 'held' && ball.owner === 0) {
      // CPU defense against P1 (guarding right hoop side)
      const guardX = clamp(p1.x + 22, 48, RIGHT_HOOP_X - 12);
      const diff = guardX - cpu.x;
      if (Math.abs(diff) > 6) moveDir = Math.sign(diff);

      // Jump contest when P1 jumps near CPU
      if (p1.y < FLOOR_Y - 10 && Math.abs(p1.x - cpu.x) < 38) {
        cpu.cpuReact -= dt;
        if (cpu.cpuReact <= 0 && cpu.y >= FLOOR_Y - 1) {
          triggerJump(cpu);
          cpu.cpuReact = 0.35;
        }
      } else {
        cpu.cpuReact = 0.12;
      }

      // Occasional steal attempt
      if (
        p1.stealImmunity <= 0 &&
        Math.abs(p1.x - cpu.x) < 20 &&
        cpu.actionCooldown <= 0 &&
        Math.random() < dt * 2.2
      ) {
        cpu.facing = p1.x >= cpu.x ? 1 : -1;
        triggerAction(1);
      }
    } else if (ball.mode === 'shot') {
      if (ball.shotOwner === 0) {
        const diff = ball.x - cpu.x;
        if (Math.abs(diff) > 6) moveDir = Math.sign(diff);
        if (ball.y < 146 && ball.y > 74 && Math.abs(diff) < 28 && cpu.y >= FLOOR_Y - 1) {
          triggerJump(cpu);
        }
      } else {
        // Track potential offensive rebound
        const diff = LEFT_HOOP_X + 34 - cpu.x;
        if (Math.abs(diff) > 8) moveDir = Math.sign(diff);
      }
    }

    cpu.vx = moveDir * spd;
    if (moveDir !== 0) cpu.facing = moveDir > 0 ? 1 : -1;
    else if (ball.mode === 'held' && ball.owner === 1) cpu.facing = -1;
    else cpu.facing = p1.x >= cpu.x ? 1 : -1;
  }

  function updateBall(dt: number): void {
    ball.pickupCooldown[0] = Math.max(0, ball.pickupCooldown[0] - dt);
    ball.pickupCooldown[1] = Math.max(0, ball.pickupCooldown[1] - dt);

    if (ball.mode === 'held' && ball.owner !== null) {
      const p = players[ball.owner];
      if (p.dunkTimer > 0) {
        ball.x = p.x + p.facing * 5;
        ball.y = p.y - 32;
      } else if (p.y < FLOOR_Y - 4) {
        ball.x = p.x + p.facing * 5;
        ball.y = p.y - 24;
      } else {
        const dribble = Math.abs(Math.sin(animClock * 9.5)) * 7;
        ball.x = p.x + p.facing * 8;
        ball.y = FLOOR_Y - 5 - dribble;
      }
      ball.rot += Math.abs(p.vx) * dt * 0.06;
      return;
    }

    if (ball.mode === 'scored') {
      ball.vy += BALL_GRAVITY * dt;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      if (ball.y >= FLOOR_Y - 5) {
        ball.y = FLOOR_Y - 5;
        ball.vy = -ball.vy * 0.35;
      }
      ball.afterScoreTimer -= dt;
      if (ball.afterScoreTimer <= 0) {
        giveInbound(ball.nextInbounder);
      }
      return;
    }

    // Free projectile motion ('loose' or 'shot')
    ball.vy += BALL_GRAVITY * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.rot += (ball.vx * 0.04 + 2.2) * dt;
    if (ball.mode === 'shot') ball.shotTimer += dt;

    // Walls
    if (ball.x < 8) {
      ball.x = 8;
      ball.vx = Math.abs(ball.vx) * 0.7;
    } else if (ball.x > LOW_W - 8) {
      ball.x = LOW_W - 8;
      ball.vx = -Math.abs(ball.vx) * 0.7;
    }

    // Floor bounce
    if (ball.y >= FLOOR_Y - 5) {
      ball.y = FLOOR_Y - 5;
      if (Math.abs(ball.vy) > 40) {
        ball.vy = -ball.vy * 0.68;
      } else {
        ball.vy = 0;
      }
      ball.vx *= 0.86;
      if (ball.mode === 'shot') {
        ball.mode = 'loose';
      }
    }

    // Backboards (x=19 and x=365, y=88..124)
    if (ball.y >= 88 && ball.y <= 124) {
      if (ball.x <= 24 && ball.vx < 0) {
        ball.x = 24;
        ball.vx = Math.abs(ball.vx) * 0.68;
        if (ball.mode === 'shot') ball.mode = 'loose';
      } else if (ball.x >= 360 && ball.vx > 0) {
        ball.x = 360;
        ball.vx = -Math.abs(ball.vx) * 0.68;
        if (ball.mode === 'shot') ball.mode = 'loose';
      }
    }

    if (ball.mode === 'shot') {
      const targetX = ball.shotOwner === 0 ? RIGHT_HOOP_X : LEFT_HOOP_X;

      // Defender mid-air BLOCK check
      const def = players[1 - ball.shotOwner];
      if (
        ball.shotTimer > 0.08 &&
        (def.y < FLOOR_Y - 6 || def.actionTimer > 0) &&
        Math.abs(ball.x - def.x) < 14 &&
        ball.y >= def.y - 36 &&
        ball.y <= def.y - 6
      ) {
        ball.mode = 'loose';
        ball.vx = -Math.sign(ball.vx || 1) * 105;
        ball.vy = -85;
        def.blocks++;
        crowdHype = Math.max(crowdHype, 0.75);
        spawnParticles(ball.x, ball.y, P.red, 10);
        addCallout('BLOCK!', def.x, def.y - 40, P.red, 1.15);
        return;
      }

      // Descending through target hoop -> SCORE!
      if (ball.vy > 0 && Math.abs(ball.x - targetX) <= 7.5 && Math.abs(ball.y - HOOP_Y) <= 6.5) {
        const msg = ball.shotPoints === 3 ? '3PT SWISH!' : '2PT!';
        scoreBasket(ball.shotOwner, ball.shotPoints, msg);
        return;
      }

      // Rim edge bounce -> live rebound!
      for (const rimEdge of [targetX - 8, targetX + 8]) {
        const dx = ball.x - rimEdge;
        const dy = ball.y - HOOP_Y;
        const d = Math.hypot(dx, dy);
        if (d > 0 && d < 6) {
          const nx = dx / d;
          const ny = dy / d;
          const dot = ball.vx * nx + ball.vy * ny;
          if (dot < 0) {
            ball.vx -= 1.65 * dot * nx;
            ball.vy -= 1.65 * dot * ny;
            ball.mode = 'loose';
            ball.wasShot = true;
          }
        }
      }
    }

    // Loose ball pickup (tip-off / rebound / deflection)
    if (ball.mode === 'loose') {
      for (const p of players) {
        if (ball.pickupCooldown[p.idx] > 0) continue;
        if (
          Math.abs(ball.x - p.x) < 15 &&
          ball.y >= p.y - 36 &&
          ball.y <= p.y + 4
        ) {
          ball.mode = 'held';
          ball.owner = p.idx;
          p.stealImmunity = 0.75;
          if (ball.wasShot && p.y < FLOOR_Y - 5) {
            addCallout('REBOUND!', p.x, p.y - 38, P.blue, 0.95);
          }
          ball.wasShot = false;
          break;
        }
      }
    }
  }

  function updateGameplay(dt: number): void {
    // Match clock
    if (!overtime) {
      timeLeft = Math.max(0, timeLeft - dt);
      if (timeLeft <= 0) {
        if (players[0].pts !== players[1].pts) {
          screen = 'gameover';
          stage.renderNow();
          return;
        }
        overtime = true;
        addCallout('OT! NEXT SCORE WINS!', 192, 66, P.orange, 2.0);
      }
    }

    // P1 input
    const p1 = players[0];
    const p1Spd = 92 + (p1.char.spd - 7) * 14;
    let p1Dir = 0;
    if (playMode === '1p') {
      if (keys.has('KeyA') || keys.has('ArrowLeft') || touchState.left) p1Dir -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight') || touchState.right) p1Dir += 1;
    } else {
      if (keys.has('KeyA') || touchState.left) p1Dir -= 1;
      if (keys.has('KeyD') || touchState.right) p1Dir += 1;
    }
    if (p1.dunkTimer <= 0) {
      p1.vx = p1Dir * p1Spd + (p1.actionTimer > 0.14 ? p1.facing * 35 : 0);
      if (p1Dir !== 0) p1.facing = p1Dir > 0 ? 1 : -1;
    }

    // P2 human or CPU AI
    if (playMode === '2p') {
      const p2 = players[1];
      const p2Spd = 92 + (p2.char.spd - 7) * 14;
      let p2Dir = 0;
      if (keys.has('ArrowLeft')) p2Dir -= 1;
      if (keys.has('ArrowRight')) p2Dir += 1;
      if (p2.dunkTimer <= 0) {
        p2.vx = p2Dir * p2Spd + (p2.actionTimer > 0.14 ? p2.facing * 35 : 0);
        if (p2Dir !== 0) p2.facing = p2Dir > 0 ? 1 : -1;
      }
    } else if (players[1].dunkTimer <= 0) {
      updateAI(dt);
    }

    // Player physics & dunk finishes
    for (const p of players) {
      p.actionTimer = Math.max(0, p.actionTimer - dt);
      p.actionCooldown = Math.max(0, p.actionCooldown - dt);
      p.shootAnim = Math.max(0, p.shootAnim - dt);
      p.stealImmunity = Math.max(0, p.stealImmunity - dt);
      p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);

      if (p.dunkTimer > 0) {
        p.dunkTimer -= dt;
        p.x += (p.dunkTargetX - p.x) * Math.min(1, dt * 15);
        p.y += (HOOP_Y + 26 - p.y) * Math.min(1, dt * 12);

        // Defender can still meet dunker at the rim for a block!
        const def = players[1 - p.idx];
        if (
          def.y < FLOOR_Y - 12 &&
          Math.abs(def.x - p.x) < 18 &&
          Math.abs(def.y - p.y) < 22
        ) {
          p.dunkTimer = 0;
          ball.mode = 'loose';
          ball.owner = null;
          ball.vx = -p.facing * 95;
          ball.vy = -90;
          def.blocks++;
          addCallout('REJECTED!', def.x, def.y - 40, P.red, 1.2);
          spawnParticles(p.x, p.y - 26, P.red, 10);
          continue;
        }

        if (p.dunkTimer <= 0) {
          screenShake = 0.16;
          scoreBasket(p.idx, 2, 'SLAM DUNK!');
        }
        continue;
      }

      p.vy += PLAYER_GRAVITY * dt;
      p.x = clamp(p.x + p.vx * dt, 18, LOW_W - 18);
      p.y += p.vy * dt;

      if (p.y >= FLOOR_Y) {
        p.y = FLOOR_Y;
        p.vy = 0;
        if (p.jumpBuffer > 0) {
          triggerJump(p);
        }
      }
      if (Math.abs(p.vx) > 8 && p.y >= FLOOR_Y - 1) {
        p.stridePhase += dt * 13;
      }
    }

    updateBall(dt);
  }

  function update(dt: number): void {
    animClock += dt;
    crowdHype = Math.max(0, crowdHype - dt * 0.45);
    screenShake = Math.max(0, screenShake - dt);
    leftSwish = Math.max(0, leftSwish - dt);
    rightSwish = Math.max(0, rightSwish - dt);

    for (let i = callouts.length - 1; i >= 0; i--) {
      callouts[i].timer -= dt;
      callouts[i].y -= dt * 14;
      if (callouts[i].timer <= 0) callouts.splice(i, 1);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life -= dt;
      pt.vy += 260 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }

    if (screen === 'play' && !paused) {
      updateGameplay(dt);
    }
  }

  function getStartHitBoxes(): HitBox[] {
    const boxes: HitBox[] = [
      { id: 'p1_prev', x: 168, y: 37, w: 16, h: 14 },
      { id: 'p1_next', x: 354, y: 37, w: 16, h: 14 },
      { id: 'mode_1p', x: 168, y: 149, w: 99, h: 16 },
      { id: 'mode_2p', x: 271, y: 149, w: 99, h: 16 },
      { id: 'p2_prev', x: 204, y: 169, w: 16, h: 15 },
      { id: 'p2_next', x: 354, y: 169, w: 16, h: 15 },
      { id: 'tipoff', x: 168, y: 193, w: 202, h: 34 },
    ];
    for (let i = 0; i < ROSTER.length; i++) {
      boxes.push({ id: `card_${i}`, x: 168 + i * 41, y: 57, w: 38, h: 48 });
    }
    return boxes;
  }

  function getPlayHitBoxes(): HitBox[] {
    return [
      { id: 'touch_left', x: 170, y: 215, w: 28, h: 21 },
      { id: 'touch_right', x: 201, y: 215, w: 28, h: 21 },
      { id: 'touch_jmp', x: 233, y: 215, w: 39, h: 21 },
      { id: 'touch_act', x: 276, y: 215, w: 42, h: 21 },
      { id: 'go_roster', x: 324, y: 215, w: 54, h: 21 },
    ];
  }

  function getGameOverHitBoxes(): HitBox[] {
    return [
      { id: 'rematch', x: 72, y: 180, w: 132, h: 24 },
      { id: 'go_roster', x: 214, y: 180, w: 98, h: 24 },
    ];
  }

  function drawArenaFans(ctx: CanvasRenderingContext2D, yTop: number, yBot: number, xMax: number): void {
    const shirtCols = [P.navy, P.plum, P.dgray, P.blue, P.red, P.yellow];
    for (let row = 0; row < 4; row++) {
      const ry = yTop + row * 12;
      if (ry > yBot) break;
      rect(ctx, 0, ry + 7, xMax, 5, row % 2 === 0 ? P.navy : P.black);
      for (let fx = 6 + (row % 2) * 5; fx < xMax - 6; fx += 11) {
        const bounce =
          crowdHype > 0.1
            ? Math.round(Math.abs(Math.sin(animClock * 11 + fx * 0.4)) * 2 * crowdHype)
            : 0;
        const idx = Math.abs((fx * 7 + row * 13) % shirtCols.length);
        rect(ctx, fx, ry + 3 - bounce, 5, 5, shirtCols[idx]);
        rect(ctx, fx + 1, ry - bounce, 3, 3, idx % 3 === 0 ? P.brown : P.peach);
      }
    }
  }

  function drawStartScreen(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    const sel = ROSTER[p1Idx];
    const opp = ROSTER[p2Idx];

    // Arena ceiling & spotlight cones
    rect(px, 0, 0, LOW_W, LOW_H, P.black);
    rect(px, 0, 0, LOW_W, 28, P.navy);
    rect(px, 0, 27, LOW_W, 1, P.blue);

    // Perspective arena tunnel & hoop behind hero (left side x: 0..160)
    rect(px, 0, 28, 160, 84, P.navy);
    drawArenaFans(px, 56, 102, 160);
    // Warm trapezoidal spotlight cone behind hero & hoop so black curly hair pops cleanly!
    for (let sy = 28; sy < 112; sy++) {
      const t = (sy - 28) / 84;
      const half = Math.round(20 + t * 34);
      dither(px, 88 - half, sy, half * 2, 1, P.lavender, 0.75);
      if (sy >= 36) {
        const inner = Math.round(14 + t * 20);
        dither(px, 88 - inner, sy, inner * 2, 1, P.lgray, 0.5);
      }
    }

    // Arena rafter spotlight cones
    line(px, 16, 28, 68, 112, P.yellow);
    line(px, 152, 28, 106, 112, P.yellow);
    rect(px, 14, 28, 6, 3, P.white);
    rect(px, 148, 28, 6, 3, P.white);

    // Perspective center-court hoop ahead (centered at x=88, y=38..78)
    rect(px, 86, 68, 4, 44, P.dgray); // stanchion
    rect(px, 64, 36, 48, 28, P.blue);
    dither(px, 65, 37, 46, 26, P.white, 0.25);
    outlineRect(px, 64, 36, 48, 28, P.white);
    outlineRect(px, 80, 48, 16, 12, P.red); // shooter square
    rect(px, 80, 60, 16, 2, P.orange); // rim
    for (let nr = 0; nr < 8; nr++) {
      const hw = 7 - Math.floor(nr / 2);
      drawPx(px, 88 - hw, 62 + nr, P.white);
      drawPx(px, 88 + hw, 62 + nr, P.white);
      if (nr % 2 === 1) line(px, 88 - hw, 62 + nr, 88 + hw, 62 + nr, P.lgray);
    }

    // Perspective hardwood floor (y: 112..178)
    rect(px, 0, 112, 160, 66, P.brown);
    for (let y = 116; y < 178; y += 7) {
      line(px, 0, y, 160, y, P.orange);
    }
    // Converging lane lines toward baseline
    line(px, 24, 178, 64, 112, P.white);
    line(px, 152, 178, 112, 112, P.white);
    line(px, 0, 112, 160, 112, P.white);

    // Hero back-of-jersey sprite (~66px tall!) facing the hoop
    drawPlayerBack(px, 84, 153, sel, animClock, !paused);

    // Hero Nameplate plaque
    rect(px, 10, 157, 142, 19, P.navy);
    outlineRect(px, 10, 157, 142, 19, sel.trim);
    label(hi, `P1: ${sel.name} #${sel.num}`, 81, 162, 6, P.yellow, 'PS2P', 'center');

    // Controls Legend Box (bottom-left x: 8..154, y: 180..233)
    rect(px, 8, 180, 146, 53, P.navy);
    outlineRect(px, 8, 180, 146, 53, P.lgray);
    label(hi, 'CONTROLS', 14, 184, 5, P.yellow, 'PS2P');
    label(
      hi,
      '1P: A/D or ←/→ · W/↑ JMP · SPC',
      14,
      194,
      9,
      playMode === '1p' ? P.white : P.lgray,
      'VT323'
    );
    label(
      hi,
      '2P: P1 A/D/W/S · P2 ARROWS+↓',
      14,
      206,
      9,
      playMode === '2p' ? P.white : P.lgray,
      'VT323'
    );
    label(hi, 'ENTER OR CLICK TIP OFF', 14, 219, 9, P.lime, 'VT323');

    // Top Title Banner
    label(hi, 'HOOPS DUEL', 193, 6, 10, P.red, 'PS2P', 'center');
    label(hi, 'HOOPS DUEL', 192, 5, 10, P.yellow, 'PS2P', 'center');
    label(hi, '5:00 ARCADE 1V1 · CHALLENGER SELECT', 192, 17, 9, P.lgray, 'VT323', 'center');

    // Right Roster Panel (x: 162..376, y: 31..233)
    rect(px, 162, 31, 214, 202, P.navy);
    outlineRect(px, 162, 31, 214, 202, P.lgray);
    outlineRect(px, 164, 33, 210, 198, P.blue);

    // P1 [<] Name [>] Picker
    const prevCol = hoverId === 'p1_prev' ? P.yellow : P.blue;
    const nextCol = hoverId === 'p1_next' ? P.yellow : P.blue;
    rect(px, 168, 37, 16, 14, prevCol);
    outlineRect(px, 168, 37, 16, 14, P.white);
    label(hi, '<', 176, 44, 6, P.black, 'PS2P', 'center', 'middle');

    rect(px, 354, 37, 16, 14, nextCol);
    outlineRect(px, 354, 37, 16, 14, P.white);
    label(hi, '>', 362, 44, 6, P.black, 'PS2P', 'center', 'middle');

    label(hi, `${sel.name} #${sel.num}`, 269, 44, 7, P.yellow, 'PS2P', 'center', 'middle');

    // 5 Clickable Front-Facing Portrait Cards
    for (let i = 0; i < ROSTER.length; i++) {
      const c = ROSTER[i];
      const cx = 168 + i * 41;
      const cy = 57;
      const isP1 = i === p1Idx;
      const isP2 = i === p2Idx;
      const isHov = hoverId === `card_${i}`;

      rect(px, cx, cy, 38, 48, P.lavender);
      rect(px, cx, cy + 34, 38, 14, P.black);
      outlineRect(px, cx, cy, 38, 48, isP1 ? P.yellow : isHov ? P.white : P.dgray);
      if (isP1) outlineRect(px, cx + 1, cy + 1, 36, 46, P.orange);

      drawPortraitHead(px, cx + 19, cy + 22, c, true);
      label(hi, c.shortName, cx + 19, cy + 41, 9, isP1 ? P.yellow : P.white, 'VT323', 'center', 'middle');

      if (isP1) {
        rect(px, cx + 1, cy + 1, 11, 7, P.yellow);
        label(hi, 'P1', cx + 2, cy + 1, 7, P.black, 'VT323');
      }
      if (isP2) {
        rect(px, cx + 21, cy + 1, 16, 7, P.red);
        label(hi, playMode === '1p' ? 'CPU' : 'P2', cx + 22, cy + 1, 7, P.white, 'VT323');
      }
    }

    // Selected player bio & Stat Bars (SPD / JMP / SHT)
    label(hi, sel.bio, 269, 108, 9, P.peach, 'VT323', 'center');
    const stats: Array<[string, number, string]> = [
      ['SPD', sel.spd, P.blue],
      ['JMP', sel.jmp, P.lime],
      ['SHT', sel.sht, P.orange],
    ];
    for (let i = 0; i < stats.length; i++) {
      const [sName, val, col] = stats[i];
      const sy = 120 + i * 9;
      label(hi, sName, 170, sy - 1, 9, P.lgray, 'VT323');
      rect(px, 194, sy + 1, 140, 5, P.black);
      outlineRect(px, 194, sy + 1, 140, 5, P.dgray);
      rect(px, 195, sy + 2, Math.round((val / 10) * 138), 3, col);
      label(hi, String(val), 342, sy - 1, 9, P.white, 'VT323');
    }

    // Mode Toggle Pills (1P vs CPU / 2P LOCAL)
    const m1Active = playMode === '1p';
    rect(px, 168, 149, 99, 16, m1Active ? P.lime : P.black);
    outlineRect(px, 168, 149, 99, 16, m1Active ? P.white : hoverId === 'mode_1p' ? P.yellow : P.dgray);
    label(hi, '1P vs CPU', 217, 157, 9, m1Active ? P.black : P.lgray, 'VT323', 'center', 'middle');

    rect(px, 271, 149, 99, 16, !m1Active ? P.lime : P.black);
    outlineRect(px, 271, 149, 99, 16, !m1Active ? P.white : hoverId === 'mode_2p' ? P.yellow : P.dgray);
    label(hi, '2P LOCAL', 320, 157, 9, !m1Active ? P.black : P.lgray, 'VT323', 'center', 'middle');

    // Opponent / P2 Selector Row
    label(hi, playMode === '1p' ? 'CPU:' : 'P2:', 170, 177, 9, P.orange, 'VT323', 'left', 'middle');
    rect(px, 204, 169, 16, 15, hoverId === 'p2_prev' ? P.yellow : P.dgray);
    outlineRect(px, 204, 169, 16, 15, P.white);
    label(hi, '<', 212, 177, 5, P.white, 'PS2P', 'center', 'middle');

    rect(px, 354, 169, 16, 15, hoverId === 'p2_next' ? P.yellow : P.dgray);
    outlineRect(px, 354, 169, 16, 15, P.white);
    label(hi, '>', 362, 177, 5, P.white, 'PS2P', 'center', 'middle');

    label(hi, `${opp.name} #${opp.num}`, 286, 177, 9, P.white, 'VT323', 'center', 'middle');

    // Prominent [ TIP OFF — 5:00 ] Button
    const pulse = !paused && Math.floor(animClock * 3) % 2 === 0;
    const tipBg = hoverId === 'tipoff' ? P.lime : pulse ? P.yellow : P.orange;
    rect(px, 169, 194, 202, 34, P.black); // drop shadow
    rect(px, 168, 193, 202, 34, tipBg);
    rect(px, 168, 193, 202, 4, P.yellow);
    outlineRect(px, 168, 193, 202, 34, P.white);
    label(hi, 'TIP OFF - 5:00', 269, 206, 8, P.black, 'PS2P', 'center', 'middle');
    label(hi, 'CLICK OR PRESS ENTER', 269, 220, 9, P.navy, 'VT323', 'center', 'middle');
  }

  function drawSideCourt(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    // Rafters & Spotlights (y: 25..46)
    rect(px, 0, 25, LOW_W, 22, P.black);
    for (let x = 20; x < LOW_W; x += 64) {
      rect(px, x, 25, 16, 3, P.dgray);
      rect(px, x + 5, 28, 6, 2, P.yellow);
      dither(px, x - 4, 30, 24, 16, P.navy, 0.5);
    }
    // Hanging banners
    rect(px, 86, 27, 28, 15, P.navy);
    outlineRect(px, 86, 27, 28, 15, P.blue);
    rect(px, 154, 27, 76, 15, P.navy);
    outlineRect(px, 154, 27, 76, 15, P.yellow);
    label(hi, 'HOOPS DUEL', 192, 35, 9, P.yellow, 'VT323', 'center', 'middle');
    rect(px, 270, 27, 28, 15, P.plum);
    outlineRect(px, 270, 27, 28, 15, P.yellow);

    // Crowd silhouette stands (y: 46..138)
    rect(px, 0, 46, LOW_W, 92, P.navy);
    drawArenaFans(px, 48, 134, LOW_W);

    // Clean padded courtside wall (y: 138..154) — high contrast behind players' heads!
    rect(px, 0, 138, LOW_W, 16, P.dgray);
    rect(px, 0, 138, LOW_W, 1, P.lgray);
    rect(px, 0, 153, LOW_W, 1, P.white);
    for (let x = 24; x < LOW_W; x += 24) {
      rect(px, x, 139, 1, 14, P.navy);
    }

    // Hardwood court floor (y: 154..211)
    rect(px, 0, 154, LOW_W, 58, P.brown);
    for (let y = 160; y < 211; y += 7) {
      line(px, 0, y, LOW_W, y, P.orange);
    }
    // Paint boxes
    rect(px, 12, 165, 68, 36, P.navy);
    outlineRect(px, 12, 165, 68, 36, P.white);
    rect(px, 304, 165, 68, 36, P.plum);
    outlineRect(px, 304, 165, 68, 36, P.white);

    // Half-court line & elliptical center circle
    line(px, 192, 154, 192, 211, P.white);
    for (let dy = -9; dy <= 9; dy++) {
      const span = Math.round(18 * Math.sqrt(Math.max(0, 1 - (dy / 9) * (dy / 9))));
      dither(px, 192 - span, 184 + dy, span * 2, 1, P.navy, 0.25);
      drawPx(px, 192 - span, 184 + dy, P.white);
      drawPx(px, 192 + span, 184 + dy, P.white);
    }
    line(px, 180, 175, 204, 175, P.white);
    line(px, 180, 193, 204, 193, P.white);

    // 3-Point Arc Ticks on floor (Left arc ~114, Right arc ~270)
    for (let row = 0; row <= 54; row += 2) {
      const fy = 156 + row;
      const curve = Math.round(Math.sin((row / 54) * Math.PI) * 14);
      rect(px, LEFT_HOOP_X + THREE_DIST - 14 + curve, fy, 2, 2, P.white);
      rect(px, RIGHT_HOOP_X - THREE_DIST + 14 - curve, fy, 2, 2, P.white);
    }
    label(hi, '3PT', 112, 157, 8, P.peach, 'VT323', 'center');
    label(hi, '3PT', 272, 157, 8, P.peach, 'VT323', 'center');

    // Hoops
    drawHoop(px, false, leftSwish);
    drawHoop(px, true, rightSwish);
  }

  function drawTopScoreboard(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    rect(px, 0, 0, LOW_W, 24, P.black);
    rect(px, 0, 24, LOW_W, 1, P.dgray);

    // P1 side
    rect(px, 3, 3, 18, 18, P.lavender);
    outlineRect(px, 3, 3, 18, 18, players[0].char.trim);
    drawPortraitHead(px, 12, 13, players[0].char, false);
    label(hi, players[0].char.name, 25, 3, 6, P.blue, 'PS2P');
    label(hi, `P1 #${players[0].char.num}`, 25, 12, 9, P.lgray, 'VT323');
    label(hi, String(players[0].pts), 146, 7, 9, P.yellow, 'PS2P', 'right');

    // Center 05:00 Clock
    rect(px, 153, 2, 78, 20, P.navy);
    outlineRect(px, 153, 2, 78, 20, P.lgray);
    let clockText = 'OT!';
    let clockCol: string = P.orange;
    if (!overtime) {
      const total = Math.ceil(timeLeft);
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      clockText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      if (total <= 15) {
        clockCol = Math.floor(animClock * 4) % 2 === 0 ? P.red : P.white;
      } else if (total <= 60) {
        clockCol = P.yellow;
      } else {
        clockCol = P.white;
      }
    } else if (Math.floor(animClock * 4) % 2 === 0) {
      clockCol = P.yellow;
    }
    label(hi, clockText, 192, 7, 9, clockCol, 'PS2P', 'center');

    // P2 / CPU side
    label(hi, String(players[1].pts), 238, 7, 9, P.orange, 'PS2P', 'left');
    label(hi, players[1].char.name, 359, 3, 6, P.red, 'PS2P', 'right');
    label(
      hi,
      `${playMode === '1p' ? 'CPU' : 'P2'} #${players[1].char.num}`,
      359,
      12,
      9,
      P.lgray,
      'VT323',
      'right'
    );
    rect(px, 363, 3, 18, 18, P.lavender);
    outlineRect(px, 363, 3, 18, 18, players[1].char.trim);
    drawPortraitHead(px, 372, 13, players[1].char, false);
  }

  function drawBottomBar(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    rect(px, 0, 212, LOW_W, 28, P.black);
    rect(px, 0, 212, LOW_W, 1, P.dgray);

    if (playMode === '1p') {
      label(hi, 'MOVE: A/D or ARROWS · JUMP: W/UP', 6, 215, 9, P.white, 'VT323');
      label(hi, 'SHOOT / STEAL / BLOCK: SPACE', 6, 226, 9, P.yellow, 'VT323');
    } else {
      label(hi, 'P1: A/D MOVE · W JUMP · S ACTION', 6, 215, 9, P.blue, 'VT323');
      label(hi, 'P2: ARROWS MOVE · UP JUMP · DOWN ACT', 6, 226, 9, P.orange, 'VT323');
    }

    const buttons: Array<{ id: string; x: number; w: number; txt: string; active: boolean; bg: string }> = [
      { id: 'touch_left', x: 170, w: 28, txt: '<', active: touchState.left, bg: P.navy },
      { id: 'touch_right', x: 201, w: 28, txt: '>', active: touchState.right, bg: P.navy },
      { id: 'touch_jmp', x: 233, w: 39, txt: 'JMP', active: false, bg: P.navy },
      { id: 'touch_act', x: 276, w: 42, txt: 'ACT', active: false, bg: P.green },
      { id: 'go_roster', x: 324, w: 54, txt: 'ROSTER', active: false, bg: P.plum },
    ];
    for (const b of buttons) {
      const fill = b.active || hoverId === b.id ? P.blue : b.bg;
      rect(px, b.x, 215, b.w, 21, fill);
      outlineRect(px, b.x, 215, b.w, 21, hoverId === b.id ? P.yellow : P.lgray);
      label(hi, b.txt, b.x + b.w / 2, 226, 9, P.white, 'VT323', 'center', 'middle');
    }
  }

  function drawGameplay(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    const sx = screenShake > 0 ? Math.round((Math.random() - 0.5) * 3) : 0;
    const sy = screenShake > 0 ? Math.round((Math.random() - 0.5) * 3) : 0;
    if (sx !== 0 || sy !== 0) px.translate(sx, sy);

    drawSideCourt(px, hi);

    // Players
    for (const p of players) {
      drawPlayerCourt(px, p, ball.mode === 'held' && ball.owner === p.idx);
      const tag = p.idx === 0 ? 'P1' : playMode === '1p' ? 'CPU' : 'P2';
      const tagCol = p.idx === 0 ? P.blue : P.orange;
      label(hi, tag, p.x, p.y - 42, 8, tagCol, 'VT323', 'center');
    }

    // Basketball
    drawBasketball(px, ball.x, ball.y, 5, ball.rot);

    // Particles
    for (const pt of particles) {
      rect(px, pt.x, pt.y, 2, 2, pt.color);
    }

    if (sx !== 0 || sy !== 0) px.setTransform(1, 0, 0, 1, 0, 0);

    // Floating event callouts with crisp dark outline for readability over stands
    for (const co of callouts) {
      const cx = clamp(co.x, 44, LOW_W - 44);
      label(hi, co.text, cx - 1, co.y, 6, P.black, 'PS2P', 'center');
      label(hi, co.text, cx + 1, co.y, 6, P.black, 'PS2P', 'center');
      label(hi, co.text, cx, co.y - 1, 6, P.black, 'PS2P', 'center');
      label(hi, co.text, cx, co.y + 1, 6, P.black, 'PS2P', 'center');
      label(hi, co.text, cx, co.y, 6, co.color, 'PS2P', 'center');
    }

    drawTopScoreboard(px, hi);
    drawBottomBar(px, hi);

    if (paused) {
      rect(px, 146, 30, 92, 16, P.black);
      outlineRect(px, 146, 30, 92, 16, P.yellow);
      label(hi, 'PAUSED', 192, 38, 7, P.yellow, 'PS2P', 'center', 'middle');
    }
  }

  function drawGameOver(px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D): void {
    drawSideCourt(px, hi);
    dither(px, 0, 25, LOW_W, 187, P.black, 0.75);
    drawTopScoreboard(px, hi);
    drawBottomBar(px, hi);

    rect(px, 46, 30, 292, 178, P.navy);
    outlineRect(px, 46, 30, 292, 178, P.yellow);
    outlineRect(px, 48, 32, 288, 174, P.blue);

    const p1Win = players[0].pts >= players[1].pts;
    const winnerName = p1Win ? players[0].char.name : playMode === '1p' ? 'CPU' : players[1].char.name;
    label(hi, `${winnerName} WINS!`, 192, 42, 10, P.yellow, 'PS2P', 'center');
    label(
      hi,
      overtime ? 'OVERTIME GOLDEN BUCKET!' : 'FINAL BUZZER · 5:00 COMPLETE',
      192,
      58,
      9,
      P.lime,
      'VT323',
      'center'
    );

    // Score banner
    rect(px, 68, 72, 248, 28, P.black);
    outlineRect(px, 68, 72, 248, 28, P.dgray);
    drawPortraitHead(px, 84, 86, players[0].char, false);
    label(hi, players[0].char.name, 98, 79, 6, P.blue, 'PS2P');
    label(
      hi,
      `${players[0].pts}  -  ${players[1].pts}`,
      192,
      79,
      9,
      P.white,
      'PS2P',
      'center'
    );
    label(hi, players[1].char.name, 286, 79, 6, P.red, 'PS2P', 'right');
    drawPortraitHead(px, 300, 86, players[1].char, false);

    // Box score table
    rect(px, 68, 106, 248, 66, P.black);
    outlineRect(px, 68, 106, 248, 66, P.dgray);
    label(hi, 'PLAYER', 76, 112, 9, P.lgray, 'VT323');
    label(hi, 'PTS', 162, 112, 9, P.yellow, 'VT323', 'center');
    label(hi, '3PT', 202, 112, 9, P.blue, 'VT323', 'center');
    label(hi, 'STL', 242, 112, 9, P.lime, 'VT323', 'center');
    label(hi, 'BLK', 282, 112, 9, P.red, 'VT323', 'center');
    line(px, 74, 124, 310, 124, P.dgray);

    for (let r = 0; r < 2; r++) {
      const p = players[r];
      const ry = 128 + r * 18;
      label(hi, p.char.name, 76, ry, 10, r === 0 ? P.blue : P.orange, 'VT323');
      label(hi, String(p.pts), 162, ry, 10, P.white, 'VT323', 'center');
      label(hi, String(p.threes), 202, ry, 10, P.white, 'VT323', 'center');
      label(hi, String(p.steals), 242, ry, 10, P.white, 'VT323', 'center');
      label(hi, String(p.blocks), 282, ry, 10, P.white, 'VT323', 'center');
    }

    // Rematch / Roster buttons
    rect(px, 72, 180, 132, 24, hoverId === 'rematch' ? P.lime : P.green);
    outlineRect(px, 72, 180, 132, 24, P.white);
    label(hi, 'REMATCH 5:00', 138, 192, 6, P.white, 'PS2P', 'center', 'middle');

    rect(px, 214, 180, 98, 24, hoverId === 'go_roster' ? P.blue : P.navy);
    outlineRect(px, 214, 180, 98, 24, P.white);
    label(hi, 'ROSTER', 263, 192, 6, P.white, 'PS2P', 'center', 'middle');
  }

  function syncControlsFromState(): void {
    controls.setValue('mode', playMode);
    controls.setValue('p1', ROSTER[p1Idx].id);
    controls.setValue('p2', ROSTER[p2Idx].id);
  }

  function goToRoster(): void {
    screen = 'start';
    hoverId = null;
    keys.clear();
    touchState.left = false;
    touchState.right = false;
    activeTouchAction = null;
    stage.renderNow();
  }

  function selectPlayer(slot: 0 | 1, rawIdx: number): void {
    const idx = ((rawIdx % ROSTER.length) + ROSTER.length) % ROSTER.length;
    if (slot === 0) p1Idx = idx;
    else p2Idx = idx;
    players[slot].char = ROSTER[idx];
    syncControlsFromState();
  }

  function handleCanvasAction(id: string): void {
    if (id === 'p1_prev') {
      selectPlayer(0, p1Idx - 1);
    } else if (id === 'p1_next') {
      selectPlayer(0, p1Idx + 1);
    } else if (id === 'p2_prev') {
      selectPlayer(1, p2Idx - 1);
    } else if (id === 'p2_next') {
      selectPlayer(1, p2Idx + 1);
    } else if (id.startsWith('card_')) {
      selectPlayer(0, Number(id.slice(5)));
    } else if (id === 'mode_1p') {
      playMode = '1p';
      syncControlsFromState();
    } else if (id === 'mode_2p') {
      playMode = '2p';
      syncControlsFromState();
    } else if (id === 'tipoff' || id === 'rematch') {
      startMatch();
      return;
    } else if (id === 'go_roster') {
      goToRoster();
      return;
    }
    stage.renderNow();
  }

  function onPointer(evt: StagePointerEvent, lx: number, ly: number): void {
    const boxes =
      screen === 'start'
        ? getStartHitBoxes()
        : screen === 'play'
          ? getPlayHitBoxes()
          : getGameOverHitBoxes();

    if (evt.type === 'leave') {
      hoverId = null;
      touchState.left = false;
      touchState.right = false;
      activeTouchAction = null;
      stage.renderNow();
      return;
    }

    if (evt.type === 'up') {
      if (activeTouchAction === 'left') touchState.left = false;
      if (activeTouchAction === 'right') touchState.right = false;
      activeTouchAction = null;
      return;
    }

    const hit = boxes.find((b) => inBox(b, lx, ly));

    if (evt.type === 'move') {
      const nextHover = hit?.id ?? null;
      if (nextHover !== hoverId) {
        hoverId = nextHover;
        stage.canvas.style.cursor = hoverId ? 'pointer' : 'default';
        if (!stage.isRunning()) stage.renderNow();
      }
      return;
    }

    if (evt.type === 'down') {
      stage.canvas.focus({ preventScroll: true });
      if (!hit) return;
      if (screen === 'play') {
        if (hit.id === 'touch_left') {
          touchState.left = true;
          activeTouchAction = 'left';
        } else if (hit.id === 'touch_right') {
          touchState.right = true;
          activeTouchAction = 'right';
        } else if (hit.id === 'touch_jmp') {
          if (!paused) triggerJump(players[0]);
        } else if (hit.id === 'touch_act') {
          triggerAction(0);
        } else {
          handleCanvasAction(hit.id);
        }
        return;
      }
      handleCanvasAction(hit.id);
    }
  }

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote:
      '5:00 arcade duel · 1P: A/D or Arrows + W/Up Jump + Space Action · 2P supported',
    update,
    draw(px, hi) {
      if (screen === 'start') drawStartScreen(px, hi);
      else if (screen === 'play') drawGameplay(px, hi);
      else drawGameOver(px, hi);
    },
    onPointer,
  });

  const controls = makeControls(root, [
    {
      type: 'button',
      id: 'pause',
      label: paused ? 'RESUME' : 'PAUSE',
      active: !paused,
      onClick: () => {
        paused = !paused;
        controls.setLabel('pause', paused ? 'RESUME' : 'PAUSE');
        controls.setActive('pause', !paused);
        if (paused) {
          stage.stop();
          stage.renderNow();
        } else {
          stage.start();
        }
      },
    },
    {
      type: 'button',
      id: 'reset',
      label: 'RESET 5:00',
      onClick: () => {
        startMatch();
      },
    },
    {
      type: 'button',
      id: 'roster',
      label: 'ROSTER',
      onClick: () => {
        goToRoster();
      },
    },
    {
      type: 'select',
      id: 'mode',
      label: 'MODE',
      options: [
        { value: '1p', label: '1P vs CPU' },
        { value: '2p', label: '2P Local' },
      ],
      value: playMode,
      onChange: (val) => {
        playMode = val === '2p' ? '2p' : '1p';
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'p1',
      label: 'P1',
      options: ROSTER.map((c) => ({ value: c.id, label: `${c.name} #${c.num}` })),
      value: ROSTER[p1Idx].id,
      onChange: (val) => {
        const idx = ROSTER.findIndex((c) => c.id === val);
        if (idx >= 0) {
          p1Idx = idx;
          players[0].char = ROSTER[p1Idx];
          stage.renderNow();
        }
      },
    },
    {
      type: 'select',
      id: 'p2',
      label: 'P2',
      options: ROSTER.map((c) => ({ value: c.id, label: `${c.name} #${c.num}` })),
      value: ROSTER[p2Idx].id,
      onChange: (val) => {
        const idx = ROSTER.findIndex((c) => c.id === val);
        if (idx >= 0) {
          p2Idx = idx;
          players[1].char = ROSTER[p2Idx];
          stage.renderNow();
        }
      },
    },
  ]);

  if (initialPlay) {
    setupTipOff();
  }

  function isKeyboardAllowed(): boolean {
    const win = root.closest('.os-window');
    if (win) {
      if (!win.classList.contains('is-focused') || win.classList.contains('is-minimized')) {
        return false;
      }
    }
    const ae = document.activeElement;
    if (
      ae instanceof HTMLInputElement ||
      ae instanceof HTMLTextAreaElement ||
      ae instanceof HTMLSelectElement
    ) {
      return false;
    }
    return true;
  }

  const GAME_CODES = new Set([
    'Space',
    'Enter',
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
  ]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.code === 'Escape') return;
    if (!isKeyboardAllowed()) return;
    if (!GAME_CODES.has(e.code)) return;

    e.preventDefault();
    const isFresh = !keys.has(e.code);
    keys.add(e.code);

    if (e.code === 'Enter' && isFresh && (screen === 'start' || screen === 'gameover')) {
      startMatch();
      return;
    }

    if (screen === 'start' && isFresh) {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') handleCanvasAction('p1_prev');
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') handleCanvasAction('p1_next');
      return;
    }

    if (screen !== 'play' || paused || !isFresh) return;

    if (playMode === '1p') {
      if (e.code === 'KeyW' || e.code === 'ArrowUp') triggerJump(players[0]);
      else if (e.code === 'Space' || e.code === 'KeyS') triggerAction(0);
    } else {
      if (e.code === 'KeyW') triggerJump(players[0]);
      else if (e.code === 'KeyS' || e.code === 'Space') triggerAction(0);
      else if (e.code === 'ArrowUp') triggerJump(players[1]);
      else if (e.code === 'ArrowDown') triggerAction(1);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
  };

  const onWindowBlur = () => {
    keys.clear();
    touchState.left = false;
    touchState.right = false;
    activeTouchAction = null;
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  return {
    start() {
      if (paused) {
        stage.renderNow();
      } else {
        stage.start();
      }
    },
    stop() {
      stage.stop();
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      controls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
