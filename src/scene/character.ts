import { P } from '../engine/palette';
import { outlineRect, rect } from '../engine/pixel';

// Change these two constants to customize the oversized hoodie colors!
export const HOODIE_BASE = P.dgray;       // #5F574F
export const HOODIE_HIGHLIGHT = P.lavender; // #83769C

export interface CharacterState {
  time: number;
  idleTimer: number;
  nextIdleAt: number;
  idleMode: 'typing' | 'tilt-left' | 'tilt-right' | 'stretch';
  idleDuration: number;
}

export function createCharacterState(): CharacterState {
  return {
    time: 0,
    idleTimer: 0,
    nextIdleAt: 9.5,
    idleMode: 'typing',
    idleDuration: 0,
  };
}

export function updateCharacter(state: CharacterState, dt: number, reducedMotion: boolean): void {
  if (reducedMotion) return;
  state.time += dt;
  state.idleTimer += dt;

  if (state.idleMode === 'typing') {
    if (state.idleTimer >= state.nextIdleAt) {
      const r = (state.time * 13.7) % 3;
      if (r < 1) {
        state.idleMode = 'tilt-left';
        state.idleDuration = 1.4;
      } else if (r < 2) {
        state.idleMode = 'tilt-right';
        state.idleDuration = 1.4;
      } else {
        state.idleMode = 'stretch';
        state.idleDuration = 1.6;
      }
      state.idleTimer = 0;
    }
  } else if (state.idleTimer >= state.idleDuration) {
    state.idleMode = 'typing';
    state.idleTimer = 0;
    state.nextIdleAt = 8 + ((state.time * 7.3) % 7); // 8-15 seconds
  }
}

/**
 * Draws Hugh from behind in his oversized hoodie and headphones,
 * sitting in a gaming chair typing at the desk.
 * Anchor: cx = horizontal center, deskY = top edge of desk surface.
 * His head sits strictly below deskY - 26 so it never covers the monitor.
 */
export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  cx: number,
  deskY: number,
  state: CharacterState,
  isNight: boolean
): void {
  const x = Math.round(cx);
  const dy = Math.round(deskY);

  // 4-frame typing cycle at ~6 fps
  const frame = Math.floor(state.time * 6) % 4;
  const typing = state.idleMode === 'typing';
  const stretching = state.idleMode === 'stretch';
  const headTilt =
    state.idleMode === 'tilt-left' ? -1 : state.idleMode === 'tilt-right' ? 1 : 0;

  const leftArmBob = typing ? (frame === 0 || frame === 3 ? -1 : 0) : stretching ? -4 : 0;
  const rightArmBob = typing ? (frame === 1 || frame === 2 ? -1 : 0) : stretching ? -4 : 0;
  const bodyBob = typing ? (frame === 1 ? 1 : 0) : stretching ? -1 : 0;

  const rimColor = isNight ? P.blue : HOODIE_HIGHLIGHT;

  // --- 1. HANDS & BUNCHED OVERSIZED SLEEVES REACHING FOR KEYBOARD ---
  // Left sleeve reaching forward onto desk
  const lSleeveX = x - 26;
  const lSleeveY = dy + 2 + leftArmBob;
  rect(ctx, lSleeveX - 1, lSleeveY - 1, 14, 12, P.black);
  rect(ctx, lSleeveX, lSleeveY, 12, 10, HOODIE_BASE);
  rect(ctx, lSleeveX + 1, lSleeveY, 10, 2, rimColor); // top light
  // Bunched fabric creases on oversized sleeve
  rect(ctx, lSleeveX + 3, lSleeveY + 3, 6, 1, P.black);
  rect(ctx, lSleeveX + 2, lSleeveY + 6, 7, 1, P.black);
  rect(ctx, lSleeveX + 4, lSleeveY + 4, 4, 2, HOODIE_HIGHLIGHT);
  // Left hand on keyboard (hidden behind desk lip if typing, raised if stretching)
  if (stretching) {
    rect(ctx, lSleeveX - 2, lSleeveY - 6, 6, 6, P.black);
    rect(ctx, lSleeveX - 1, lSleeveY - 5, 4, 4, P.peach);
  } else {
    rect(ctx, lSleeveX + 2, lSleeveY - 2, 5, 3, P.peach);
  }

  // Right sleeve reaching forward onto desk
  const rSleeveX = x + 14;
  const rSleeveY = dy + 2 + rightArmBob;
  rect(ctx, rSleeveX - 1, rSleeveY - 1, 14, 12, P.black);
  rect(ctx, rSleeveX, rSleeveY, 12, 10, HOODIE_BASE);
  rect(ctx, rSleeveX + 1, rSleeveY, 10, 2, rimColor);
  rect(ctx, rSleeveX + 3, rSleeveY + 3, 6, 1, P.black);
  rect(ctx, rSleeveX + 3, rSleeveY + 6, 7, 1, P.black);
  rect(ctx, rSleeveX + 4, rSleeveY + 4, 4, 2, HOODIE_HIGHLIGHT);
  if (stretching) {
    rect(ctx, rSleeveX + 8, rSleeveY - 6, 6, 6, P.black);
    rect(ctx, rSleeveX + 9, rSleeveY - 5, 4, 4, P.peach);
  } else {
    rect(ctx, rSleeveX + 5, rSleeveY - 2, 5, 3, P.peach);
  }

  // --- 2. GAMING CHAIR BACK (visible framing shoulders & lower base) ---
  // Chair armrests flanking the hoodie
  rect(ctx, x - 30, dy + 16, 6, 18, P.black);
  rect(ctx, x - 29, dy + 17, 4, 16, P.navy);
  rect(ctx, x - 29, dy + 16, 4, 3, P.dgray);
  rect(ctx, x + 24, dy + 16, 6, 18, P.black);
  rect(ctx, x + 25, dy + 17, 4, 16, P.navy);
  rect(ctx, x + 25, dy + 16, 4, 3, P.dgray);

  // Chair lower back / seat + hydraulic stem + caster base
  rect(ctx, x - 23, dy + 31, 46, 8, P.black);
  rect(ctx, x - 22, dy + 32, 44, 6, P.navy);
  rect(ctx, x - 20, dy + 33, 40, 2, P.plum);
  // Hydraulic post
  rect(ctx, x - 3, dy + 39, 6, 11, P.black);
  rect(ctx, x - 2, dy + 39, 4, 10, P.dgray);
  rect(ctx, x - 1, dy + 39, 1, 10, P.lgray);
  // Caster legs
  rect(ctx, x - 18, dy + 49, 36, 3, P.black);
  rect(ctx, x - 17, dy + 50, 34, 1, P.dgray);
  rect(ctx, x - 18, dy + 52, 4, 3, P.black);
  rect(ctx, x - 2, dy + 52, 4, 3, P.black);
  rect(ctx, x + 14, dy + 52, 4, 3, P.black);

  // Gaming chair side wing bolsters behind hoodie shoulders
  rect(ctx, x - 22, dy - 6 + bodyBob, 44, 37, P.black);
  rect(ctx, x - 21, dy - 5 + bodyBob, 42, 35, P.navy);
  // Racing stripes on outer bolsters
  rect(ctx, x - 20, dy - 3 + bodyBob, 3, 28, P.red);
  rect(ctx, x + 17, dy - 3 + bodyBob, 3, 28, P.red);
  rect(ctx, x - 17, dy - 4 + bodyBob, 2, 30, P.plum);
  rect(ctx, x + 15, dy - 4 + bodyBob, 2, 30, P.plum);

  // --- 3. OVERSIZED HOODIE TORSO (draped wide over chair) ---
  const ty = dy - 3 + bodyBob;
  // Outer black silhouette of baggy hoodie
  rect(ctx, x - 21, ty, 42, 32, P.black);
  rect(ctx, x - 23, ty + 3, 46, 25, P.black);
  rect(ctx, x - 19, ty - 2, 38, 4, P.black);

  // Hoodie base fill
  rect(ctx, x - 20, ty + 1, 40, 30, HOODIE_BASE);
  rect(ctx, x - 22, ty + 4, 44, 23, HOODIE_BASE);
  rect(ctx, x - 18, ty - 1, 36, 4, HOODIE_BASE);

  // Shoulder monitor-light highlights
  rect(ctx, x - 17, ty - 1, 34, 2, rimColor);
  rect(ctx, x - 21, ty + 4, 3, 12, HOODIE_HIGHLIGHT);
  rect(ctx, x + 18, ty + 4, 3, 12, HOODIE_HIGHLIGHT);

  // Oversized drapery folds on the back
  rect(ctx, x - 14, ty + 11, 2, 16, P.black);
  rect(ctx, x - 12, ty + 13, 2, 14, HOODIE_HIGHLIGHT);
  rect(ctx, x + 12, ty + 11, 2, 16, P.black);
  rect(ctx, x + 10, ty + 13, 2, 14, HOODIE_HIGHLIGHT);
  rect(ctx, x - 3, ty + 16, 6, 1, P.black);
  rect(ctx, x - 7, ty + 22, 14, 1, P.black);

  // Ribbed bottom hem of hoodie
  rect(ctx, x - 20, ty + 28, 40, 3, P.black);
  for (let rx = x - 19; rx <= x + 18; rx += 3) {
    rect(ctx, rx, ty + 29, 2, 2, HOODIE_HIGHLIGHT);
  }

  // --- 4. HOOD RESTING DOWN ON UPPER BACK + DRAWSTRINGS ---
  // Draped hood shape across upper back
  rect(ctx, x - 13, ty - 2, 26, 12, P.black);
  rect(ctx, x - 11, ty + 8, 22, 4, P.black);
  rect(ctx, x - 12, ty - 1, 24, 10, HOODIE_HIGHLIGHT);
  rect(ctx, x - 10, ty + 1, 20, 8, HOODIE_BASE);
  rect(ctx, x - 9, ty + 7, 18, 3, HOODIE_BASE);
  // Inner hood crease
  rect(ctx, x - 8, ty + 2, 16, 2, P.black);
  rect(ctx, x - 6, ty + 4, 12, 1, rimColor);
  // Subtle hoodie drawstrings peeking near left/right collar edge
  rect(ctx, x - 13, ty + 1, 1, 6, P.white);
  rect(ctx, x + 12, ty + 1, 1, 6, P.white);
  rect(ctx, x - 13, ty + 7, 1, 1, P.lgray);
  rect(ctx, x + 12, ty + 7, 1, 1, P.lgray);

  // --- 5. NECK, HEAD (BLACK HAIR) & OVER-EAR HEADPHONES ---
  const hx = x + headTilt;
  const hy = ty - 20;

  // Neck
  rect(ctx, hx - 4, ty - 5, 8, 5, P.black);
  rect(ctx, hx - 3, ty - 4, 6, 4, P.peach);

  // Head outline + black hair (back of head)
  rect(ctx, hx - 10, hy + 2, 20, 15, P.black);
  rect(ctx, hx - 8, hy, 16, 18, P.black);
  // Hair texture highlights (dark navy sheen from monitor glow)
  rect(ctx, hx - 7, hy + 2, 14, 3, P.navy);
  rect(ctx, hx - 8, hy + 5, 4, 6, P.navy);
  rect(ctx, hx + 4, hy + 5, 4, 6, P.navy);
  rect(ctx, hx - 3, hy + 3, 6, 2, isNight ? P.blue : P.lavender);
  // Hair tufts at nape
  rect(ctx, hx - 6, hy + 15, 2, 2, P.black);
  rect(ctx, hx - 2, hy + 16, 3, 2, P.black);
  rect(ctx, hx + 4, hy + 15, 2, 2, P.black);

  // Over-ear headphones band curving over top of head
  rect(ctx, hx - 10, hy - 1, 20, 3, P.black);
  rect(ctx, hx - 9, hy - 2, 18, 2, P.black);
  rect(ctx, hx - 8, hy - 1, 16, 2, P.lgray);
  rect(ctx, hx - 5, hy - 1, 10, 1, P.white);
  // Band arms down to earcups
  rect(ctx, hx - 11, hy + 1, 2, 6, P.lgray);
  rect(ctx, hx + 9, hy + 1, 2, 6, P.lgray);

  // Left earcup
  outlineRect(ctx, hx - 13, hy + 5, 4, 9, P.black);
  rect(ctx, hx - 12, hy + 6, 2, 7, P.dgray);
  rect(ctx, hx - 12, hy + 8, 2, 3, P.blue);

  // Right earcup
  outlineRect(ctx, hx + 9, hy + 5, 4, 9, P.black);
  rect(ctx, hx + 10, hy + 6, 2, 7, P.dgray);
  rect(ctx, hx + 10, hy + 8, 2, 3, P.blue);
}
