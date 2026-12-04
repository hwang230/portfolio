export type ControlSpec =
  | {
      type: 'button';
      id?: string;
      label: string;
      active?: boolean;
      onClick: () => void;
    }
  | {
      type: 'toggle';
      id?: string;
      label: string;
      value: boolean;
      onChange: (value: boolean) => void;
    }
  | {
      type: 'slider';
      id?: string;
      label: string;
      min: number;
      max: number;
      step?: number;
      value: number;
      format?: (v: number) => string;
      onChange: (value: number) => void;
    }
  | {
      type: 'select';
      id?: string;
      label: string;
      options: Array<{ value: string; label: string }>;
      value: string;
      onChange: (value: string) => void;
    };

export interface ControlsHandle {
  el: HTMLElement;
  setLabel(id: string, text: string): void;
  setActive(id: string, active: boolean): void;
  setValue(id: string, value: string | number | boolean): void;
  destroy(): void;
}

export function makeControls(root: HTMLElement, specs: ControlSpec[]): ControlsHandle {
  const bar = document.createElement('div');
  bar.className = 'pixel-controls';

  const refs = new Map<
    string,
    {
      spec: ControlSpec;
      btn?: HTMLButtonElement;
      input?: HTMLInputElement;
      select?: HTMLSelectElement;
      valSpan?: HTMLSpanElement;
    }
  >();

  for (const spec of specs) {
    if (spec.type === 'button') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-btn' + (spec.active ? ' is-active' : '');
      btn.textContent = spec.label;
      btn.addEventListener('click', spec.onClick);
      bar.appendChild(btn);
      if (spec.id) refs.set(spec.id, { spec, btn });
    } else if (spec.type === 'toggle') {
      let current = spec.value;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-btn px-toggle' + (current ? ' is-active' : '');
      btn.setAttribute('aria-pressed', String(current));
      btn.textContent = `${spec.label}: ${current ? 'ON' : 'OFF'}`;
      btn.addEventListener('click', () => {
        current = !current;
        btn.classList.toggle('is-active', current);
        btn.setAttribute('aria-pressed', String(current));
        btn.textContent = `${spec.label}: ${current ? 'ON' : 'OFF'}`;
        spec.onChange(current);
      });
      bar.appendChild(btn);
      if (spec.id) refs.set(spec.id, { spec, btn });
    } else if (spec.type === 'slider') {
      const wrap = document.createElement('label');
      wrap.className = 'px-slider-wrap';
      const lbl = document.createElement('span');
      lbl.className = 'px-ctrl-label';
      lbl.textContent = spec.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'px-slider';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step ?? 1);
      input.value = String(spec.value);
      const valSpan = document.createElement('span');
      valSpan.className = 'px-slider-val';
      const fmt = spec.format ?? ((v: number) => String(v));
      valSpan.textContent = fmt(spec.value);
      input.addEventListener('input', () => {
        const v = Number(input.value);
        valSpan.textContent = fmt(v);
        spec.onChange(v);
      });
      wrap.append(lbl, input, valSpan);
      bar.appendChild(wrap);
      if (spec.id) refs.set(spec.id, { spec, input, valSpan });
    } else if (spec.type === 'select') {
      const wrap = document.createElement('label');
      wrap.className = 'px-select-wrap';
      const lbl = document.createElement('span');
      lbl.className = 'px-ctrl-label';
      lbl.textContent = spec.label;
      const select = document.createElement('select');
      select.className = 'px-select';
      for (const opt of spec.options) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (opt.value === spec.value) o.selected = true;
        select.appendChild(o);
      }
      select.addEventListener('change', () => {
        spec.onChange(select.value);
      });
      wrap.append(lbl, select);
      bar.appendChild(wrap);
      if (spec.id) refs.set(spec.id, { spec, select });
    }
  }

  root.appendChild(bar);

  return {
    el: bar,
    setLabel(id, text) {
      const r = refs.get(id);
      if (r?.btn) r.btn.textContent = text;
    },
    setActive(id, active) {
      const r = refs.get(id);
      if (r?.btn) {
        r.btn.classList.toggle('is-active', active);
        r.btn.setAttribute('aria-pressed', String(active));
      }
    },
    setValue(id, value) {
      const r = refs.get(id);
      if (!r) return;
      if (r.spec.type === 'toggle' && r.btn && typeof value === 'boolean') {
        r.btn.classList.toggle('is-active', value);
        r.btn.setAttribute('aria-pressed', String(value));
        r.btn.textContent = `${r.spec.label}: ${value ? 'ON' : 'OFF'}`;
      } else if (r.spec.type === 'slider' && r.input && r.valSpan) {
        const num = Number(value);
        r.input.value = String(num);
        const fmt = r.spec.format ?? ((v: number) => String(v));
        r.valSpan.textContent = fmt(num);
      } else if (r.spec.type === 'select' && r.select) {
        r.select.value = String(value);
      }
    },
    destroy() {
      bar.remove();
      refs.clear();
    },
  };
}

export interface PlaybackControlsOpts {
  root: HTMLElement;
  initialPlaying?: boolean;
  onPlayToggle: (playing: boolean) => void;
  onStep: () => void;
  onReset: () => void;
  onSpeedChange: (speed: number) => void;
  extra?: ControlSpec[];
}

export function makePlaybackControls(opts: PlaybackControlsOpts): ControlsHandle & {
  setPlaying(playing: boolean): void;
} {
  let playing = opts.initialPlaying ?? true;
  let speedIdx = 1; // 0: 0.5x, 1: 1x, 2: 2x
  const speeds = [0.5, 1, 2];

  const specs: ControlSpec[] = [
    {
      type: 'button',
      id: '__play',
      label: playing ? 'PAUSE' : 'PLAY',
      active: playing,
      onClick: () => {
        playing = !playing;
        handle.setLabel('__play', playing ? 'PAUSE' : 'PLAY');
        handle.setActive('__play', playing);
        opts.onPlayToggle(playing);
      },
    },
    {
      type: 'button',
      id: '__step',
      label: 'STEP',
      onClick: () => {
        if (playing) {
          playing = false;
          handle.setLabel('__play', 'PLAY');
          handle.setActive('__play', false);
          opts.onPlayToggle(false);
        }
        opts.onStep();
      },
    },
    {
      type: 'button',
      id: '__reset',
      label: 'RESET',
      onClick: () => {
        opts.onReset();
      },
    },
    {
      type: 'button',
      id: '__speed',
      label: '1x',
      onClick: () => {
        speedIdx = (speedIdx + 1) % speeds.length;
        const sp = speeds[speedIdx];
        handle.setLabel('__speed', `${sp}x`);
        opts.onSpeedChange(sp);
      },
    },
    ...(opts.extra ?? []),
  ];

  const handle = makeControls(opts.root, specs);
  return {
    ...handle,
    setPlaying(p: boolean) {
      playing = p;
      handle.setLabel('__play', playing ? 'PAUSE' : 'PLAY');
      handle.setActive('__play', playing);
    },
  };
}
