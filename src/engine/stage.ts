import { createLoop, LoopHandle } from './loop';
import { P } from './palette';

export interface StagePointerEvent {
  type: 'down' | 'move' | 'up' | 'leave' | 'click';
  originalEvent: PointerEvent | MouseEvent;
  button: number;
}

export interface StageOptions {
  root: HTMLElement;
  lowW?: number;
  lowH?: number;
  update: (dt: number) => void;
  draw: (px: CanvasRenderingContext2D, hi: CanvasRenderingContext2D, s: number) => void;
  onPointer?: (evt: StagePointerEvent, lx: number, ly: number) => void;
  illustrativeNote?: string;
}

export interface PixelStage {
  start(): void;
  stop(): void;
  destroy(): void;
  renderNow(): void;
  canvas: HTMLCanvasElement;
  lowW: number;
  lowH: number;
  getScale(): number;
  isRunning(): boolean;
}

interface HiCanvasCtx extends CanvasRenderingContext2D {
  __pixelScale?: number;
}

export function label(
  hi: CanvasRenderingContext2D,
  text: string,
  lx: number,
  ly: number,
  sizeLowPx: number,
  color: string,
  font: 'VT323' | 'PS2P' = 'VT323',
  align: CanvasTextAlign = 'left',
  baseline: CanvasTextBaseline = 'top'
): void {
  const s = (hi as HiCanvasCtx).__pixelScale ?? 2;
  const pxSize =
    font === 'PS2P'
      ? Math.max(7, Math.round(sizeLowPx * s))
      : Math.max(11, Math.round(sizeLowPx * s));
  const family = font === 'PS2P' ? '"Press Start 2P", monospace' : '"VT323", monospace';
  hi.font = `${pxSize}px ${family}`;
  hi.fillStyle = color;
  hi.textAlign = align;
  hi.textBaseline = baseline;
  hi.fillText(text, Math.round(lx * s), Math.round(ly * s));
}

export function createPixelStage(opts: StageOptions): PixelStage {
  const lowW = opts.lowW ?? 320;
  const lowH = opts.lowH ?? 200;

  const wrap = document.createElement('div');
  wrap.className = 'pixel-stage-wrap';

  const canvas = document.createElement('canvas');
  canvas.className = 'pixel-stage-canvas';
  canvas.tabIndex = 0;
  wrap.appendChild(canvas);

  const noteText = opts.illustrativeNote ?? 'illustrative model';
  if (noteText) {
    const note = document.createElement('div');
    note.className = 'stage-illustrative-note';
    note.textContent = noteText;
    wrap.appendChild(note);
  }

  opts.root.appendChild(wrap);

  const lowCanvas = document.createElement('canvas');
  lowCanvas.width = lowW;
  lowCanvas.height = lowH;
  const pxCtx = lowCanvas.getContext('2d')!;
  pxCtx.imageSmoothingEnabled = false;

  const hiCanvas = document.createElement('canvas');
  const hiCtx = hiCanvas.getContext('2d') as HiCanvasCtx;
  hiCtx.imageSmoothingEnabled = false;

  const visCtx = canvas.getContext('2d')!;
  visCtx.imageSmoothingEnabled = false;

  let scale = 2;
  let dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  let destroyed = false;

  const resize = () => {
    if (destroyed) return;
    const availW = Math.max(lowW, Math.floor(wrap.clientWidth || opts.root.clientWidth || lowW * 2));
    scale = Math.max(1, Math.floor(availW / lowW));
    dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));

    const cssW = lowW * scale;
    const cssH = lowH * scale;
    const backW = Math.round(cssW * dpr);
    const backH = Math.round(cssH * dpr);

    if (canvas.width !== backW || canvas.height !== backH) {
      canvas.width = backW;
      canvas.height = backH;
    }
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    if (hiCanvas.width !== backW || hiCanvas.height !== backH) {
      hiCanvas.width = backW;
      hiCanvas.height = backH;
    }

    pxCtx.imageSmoothingEnabled = false;
    hiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hiCtx.imageSmoothingEnabled = false;
    hiCtx.__pixelScale = scale;

    visCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    visCtx.imageSmoothingEnabled = false;
  };

  const renderNow = () => {
    if (destroyed) return;
    const cssW = lowW * scale;
    const cssH = lowH * scale;

    pxCtx.imageSmoothingEnabled = false;
    pxCtx.fillStyle = P.black;
    pxCtx.fillRect(0, 0, lowW, lowH);

    hiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hiCtx.clearRect(0, 0, cssW, cssH);
    hiCtx.imageSmoothingEnabled = false;
    hiCtx.__pixelScale = scale;

    opts.draw(pxCtx, hiCtx, scale);

    visCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    visCtx.imageSmoothingEnabled = false;
    visCtx.clearRect(0, 0, cssW, cssH);
    visCtx.drawImage(lowCanvas, 0, 0, lowW, lowH, 0, 0, cssW, cssH);
    visCtx.drawImage(hiCanvas, 0, 0, hiCanvas.width, hiCanvas.height, 0, 0, cssW, cssH);
  };

  const loop: LoopHandle = createLoop((dt) => {
    opts.update(dt);
    renderNow();
  });

  const ro = new ResizeObserver(() => {
    resize();
    renderNow();
  });
  ro.observe(wrap);
  resize();

  const mapPointer = (e: PointerEvent | MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return [0, 0];
    const lx = ((e.clientX - r.left) / r.width) * lowW;
    const ly = ((e.clientY - r.top) / r.height) * lowH;
    return [lx, ly];
  };

  const listeners: Array<[string, EventListener]> = [];
  if (opts.onPointer) {
    const cb = opts.onPointer;
    const bind = (domType: string, type: StagePointerEvent['type']) => {
      const fn = (e: Event) => {
        const pe = e as PointerEvent;
        const [lx, ly] = mapPointer(pe);
        cb({ type, originalEvent: pe, button: pe.button ?? 0 }, lx, ly);
      };
      canvas.addEventListener(domType, fn);
      listeners.push([domType, fn]);
    };
    bind('pointerdown', 'down');
    bind('pointermove', 'move');
    bind('pointerup', 'up');
    bind('pointerleave', 'leave');
    bind('click', 'click');
  }

  return {
    start() {
      if (destroyed) return;
      resize();
      renderNow();
      loop.start();
    },
    stop() {
      loop.stop();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      loop.stop();
      ro.disconnect();
      for (const [ev, fn] of listeners) {
        canvas.removeEventListener(ev, fn);
      }
      wrap.remove();
    },
    renderNow,
    canvas,
    lowW,
    lowH,
    getScale() {
      return scale;
    },
    isRunning() {
      return loop.isRunning();
    },
  };
}
