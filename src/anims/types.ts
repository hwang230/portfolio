export interface AnimInstance {
  start(): void;
  stop(): void;
  destroy(): void;
}

export type AnimFactory = (
  root: HTMLElement,
  opts: { reducedMotion: boolean }
) => AnimInstance;
