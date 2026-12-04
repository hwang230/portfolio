export interface ManagedWindow {
  id: string;
  title: string;
  el: HTMLElement;
  body: HTMLElement;
  minimized: boolean;
  close(): void;
  focus(): void;
  setMinimized(min: boolean): void;
}

export interface OpenWindowOptions {
  id: string;
  title: string;
  width?: number;
  height?: number;
  content: HTMLElement;
  onFocus?: () => void;
  onMinimizeChange?: (minimized: boolean) => void;
  onClose?: () => void;
}

export interface WindowManager {
  open(opts: OpenWindowOptions): ManagedWindow;
  get(id: string): ManagedWindow | undefined;
  list(): ManagedWindow[];
  getFocusedId(): string | null;
  focus(id: string): void;
  close(id: string): void;
  closeAll(): void;
  destroy(): void;
}

export function createWindowManager(
  layer: HTMLElement,
  onChange: () => void
): WindowManager {
  const windows = new Map<string, { win: ManagedWindow; opts: OpenWindowOptions; z: number }>();
  let zCounter = 30;
  let focusedId: string | null = null;
  let cascadeIdx = 0;

  const isMobile = () => window.innerWidth < 768;

  const updateFocusedClasses = () => {
    for (const [id, rec] of windows) {
      rec.win.el.classList.toggle('is-focused', id === focusedId && !rec.win.minimized);
    }
  };

  const focusTopVisible = () => {
    let bestId: string | null = null;
    let bestZ = -1;
    for (const [id, rec] of windows) {
      if (!rec.win.minimized && rec.z > bestZ) {
        bestZ = rec.z;
        bestId = id;
      }
    }
    focusedId = bestId;
    updateFocusedClasses();
  };

  const focus = (id: string) => {
    const rec = windows.get(id);
    if (!rec) return;
    if (rec.win.minimized) {
      rec.win.setMinimized(false);
    }
    zCounter++;
    rec.z = zCounter;
    rec.win.el.style.zIndex = String(rec.z);
    focusedId = id;
    updateFocusedClasses();
    rec.opts.onFocus?.();
    onChange();
  };

  const close = (id: string) => {
    const rec = windows.get(id);
    if (!rec) return;
    windows.delete(id);
    rec.opts.onClose?.();
    rec.win.el.remove();
    if (focusedId === id) {
      focusTopVisible();
    }
    onChange();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && focusedId) {
      close(focusedId);
    }
  };
  window.addEventListener('keydown', onKeyDown);

  return {
    open(opts: OpenWindowOptions): ManagedWindow {
      const existing = windows.get(opts.id);
      if (existing) {
        focus(opts.id);
        return existing.win;
      }

      const el = document.createElement('section');
      el.className = 'os-window';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', opts.title);

      const maxW = Math.max(320, layer.clientWidth - 24);
      const maxH = Math.max(240, layer.clientHeight - 24);
      const w = Math.min(opts.width ?? 980, maxW);
      const h = Math.min(opts.height ?? 620, maxH);

      if (!isMobile()) {
        const offset = (cascadeIdx % 6) * 26;
        cascadeIdx++;
        const left = Math.max(12, Math.min(130 + offset, Math.max(12, layer.clientWidth - w - 12)));
        const top = Math.max(10, Math.min(18 + offset, Math.max(10, layer.clientHeight - h - 12)));
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
      }

      const titlebar = document.createElement('header');
      titlebar.className = 'os-win-titlebar';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'os-win-title';
      titleSpan.textContent = opts.title;

      const actions = document.createElement('div');
      actions.className = 'os-win-actions';

      const minBtn = document.createElement('button');
      minBtn.type = 'button';
      minBtn.className = 'os-win-btn';
      minBtn.title = 'Minimize';
      minBtn.setAttribute('aria-label', `Minimize ${opts.title}`);
      minBtn.textContent = '_';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'os-win-btn is-close';
      closeBtn.title = 'Close';
      closeBtn.setAttribute('aria-label', `Close ${opts.title}`);
      closeBtn.textContent = 'X';

      actions.append(minBtn, closeBtn);
      titlebar.append(titleSpan, actions);

      const body = document.createElement('div');
      body.className = 'os-win-body';
      body.appendChild(opts.content);

      el.append(titlebar, body);
      layer.appendChild(el);

      const win: ManagedWindow = {
        id: opts.id,
        title: opts.title,
        el,
        body,
        minimized: false,
        close: () => close(opts.id),
        focus: () => focus(opts.id),
        setMinimized: (min: boolean) => {
          if (win.minimized === min) return;
          win.minimized = min;
          el.classList.toggle('is-minimized', min);
          opts.onMinimizeChange?.(min);
          if (min && focusedId === opts.id) {
            focusTopVisible();
          } else if (!min) {
            focus(opts.id);
          }
          onChange();
        },
      };

      zCounter++;
      el.style.zIndex = String(zCounter);
      windows.set(opts.id, { win, opts, z: zCounter });
      focusedId = opts.id;
      updateFocusedClasses();

      // Pointer drag on titlebar (disabled on mobile)
      let dragPointerId: number | null = null;
      let startX = 0;
      let startY = 0;
      let startLeft = 0;
      let startTop = 0;

      el.addEventListener('pointerdown', () => {
        if (focusedId !== opts.id) focus(opts.id);
      });

      titlebar.addEventListener('pointerdown', (e) => {
        if (isMobile()) return;
        if ((e.target as HTMLElement).closest('button')) return;
        dragPointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        startLeft = parseFloat(el.style.left) || el.offsetLeft;
        startTop = parseFloat(el.style.top) || el.offsetTop;
        titlebar.setPointerCapture(e.pointerId);
      });

      titlebar.addEventListener('pointermove', (e) => {
        if (dragPointerId !== e.pointerId || isMobile()) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const maxLeft = Math.max(0, layer.clientWidth - 80);
        const maxTop = Math.max(0, layer.clientHeight - 40);
        const nextL = Math.max(-el.offsetWidth + 80, Math.min(maxLeft, startLeft + dx));
        const nextT = Math.max(0, Math.min(maxTop, startTop + dy));
        el.style.left = `${nextL}px`;
        el.style.top = `${nextT}px`;
      });

      const endDrag = (e: PointerEvent) => {
        if (dragPointerId !== e.pointerId) return;
        dragPointerId = null;
        if (titlebar.hasPointerCapture(e.pointerId)) {
          titlebar.releasePointerCapture(e.pointerId);
        }
      };
      titlebar.addEventListener('pointerup', endDrag);
      titlebar.addEventListener('pointercancel', endDrag);

      minBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        win.setMinimized(true);
      });
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        close(opts.id);
      });

      onChange();
      return win;
    },
    get(id: string) {
      return windows.get(id)?.win;
    },
    list() {
      return Array.from(windows.values()).map((r) => r.win);
    },
    getFocusedId() {
      return focusedId;
    },
    focus,
    close,
    closeAll() {
      for (const id of Array.from(windows.keys())) {
        close(id);
      }
    },
    destroy() {
      window.removeEventListener('keydown', onKeyDown);
      this.closeAll();
    },
  };
}
