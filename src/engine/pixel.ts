export function rect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (rw <= 0 || rh <= 0) return;
  ctx.fillStyle = color;
  ctx.fillRect(rx, ry, rw, rh);
}

export function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string
): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
}

export function outlineRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  if (rw <= 0 || rh <= 0) return;
  ctx.fillStyle = color;
  ctx.fillRect(rx, ry, rw, 1);
  ctx.fillRect(rx, ry + rh - 1, rw, 1);
  ctx.fillRect(rx, ry, 1, rh);
  ctx.fillRect(rx + rw - 1, ry, 1, rh);
}

export function line(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string
): void {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = -Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx + dy;
  ctx.fillStyle = color;
  while (true) {
    ctx.fillRect(ix0, iy0, 1, 1);
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ix0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

export function pixelCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  filled = false
): void {
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ir = Math.round(r);
  if (ir < 0) return;
  ctx.fillStyle = color;
  if (ir === 0) {
    ctx.fillRect(icx, icy, 1, 1);
    return;
  }
  if (filled) {
    for (let dy = -ir; dy <= ir; dy++) {
      const span = Math.floor(Math.sqrt(ir * ir - dy * dy));
      ctx.fillRect(icx - span, icy + dy, span * 2 + 1, 1);
    }
    return;
  }
  let x = ir;
  let y = 0;
  let err = 1 - ir;
  while (x >= y) {
    ctx.fillRect(icx + x, icy + y, 1, 1);
    ctx.fillRect(icx + y, icy + x, 1, 1);
    ctx.fillRect(icx - y, icy + x, 1, 1);
    ctx.fillRect(icx - x, icy + y, 1, 1);
    ctx.fillRect(icx - x, icy - y, 1, 1);
    ctx.fillRect(icx - y, icy - x, 1, 1);
    ctx.fillRect(icx + y, icy - x, 1, 1);
    ctx.fillRect(icx + x, icy - y, 1, 1);
    y++;
    if (err < 0) {
      err += 2 * y + 1;
    } else {
      x--;
      err += 2 * (y - x + 1);
    }
  }
}

export function dither(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  density: 0.25 | 0.5 | 0.75 = 0.5
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  ctx.fillStyle = color;
  for (let py = 0; py < rh; py++) {
    for (let px = 0; px < rw; px++) {
      const gx = rx + px;
      const gy = ry + py;
      let draw = false;
      if (density === 0.5) {
        draw = ((gx + gy) & 1) === 0;
      } else if (density === 0.25) {
        draw = (gx & 1) === 0 && (gy & 1) === 0;
      } else {
        draw = !((gx & 1) === 1 && (gy & 1) === 1);
      }
      if (draw) ctx.fillRect(gx, gy, 1, 1);
    }
  }
}

export function drawStringSprite(
  ctx: CanvasRenderingContext2D,
  rows: readonly string[],
  map: Record<string, string>,
  x: number,
  y: number,
  scale = 1
): void {
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let row = 0; row < rows.length; row++) {
    const str = rows[row];
    for (let col = 0; col < str.length; col++) {
      const ch = str[col];
      const color = map[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(ox + col * scale, oy + row * scale, scale, scale);
    }
  }
}
