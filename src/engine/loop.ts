export interface LoopHandle {
  start(): void;
  stop(): void;
  isRunning(): boolean;
}

const MAX_DT = 0.05; // 50ms clamp

export function createLoop(tick: (dt: number) => void): LoopHandle {
  let rafId: number | null = null;
  let running = false;
  let lastTime = 0;

  const onFrame = (now: number) => {
    if (!running) return;
    if (document.hidden) {
      lastTime = now;
      rafId = requestAnimationFrame(onFrame);
      return;
    }
    const rawDt = lastTime === 0 ? 1 / 60 : (now - lastTime) / 1000;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0), MAX_DT);
    tick(dt);
    if (running) {
      rafId = requestAnimationFrame(onFrame);
    }
  };

  const onVisibility = () => {
    if (!document.hidden && running) {
      lastTime = performance.now();
    }
  };

  return {
    start() {
      if (running) return;
      running = true;
      lastTime = 0;
      document.addEventListener('visibilitychange', onVisibility);
      rafId = requestAnimationFrame(onFrame);
    },
    stop() {
      if (!running && rafId === null) return;
      running = false;
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    },
    isRunning() {
      return running;
    },
  };
}
