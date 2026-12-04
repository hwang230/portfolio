export interface ManagedWindow {
  id: string;
  title: string;
  el: HTMLElement;
  body: HTMLElement;
  minimized: boolean;
  maximized: boolean;
  close(): void;
  focus(): void;
  setMinimized(min: boolean): void;
  setMaximized(max: boolean): void;
  toggleMaximized(): void;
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

      let savedRect = { left: 130, top: 18, width: w, height: h };

      if (!isMobile()) {
        const offset = (cascadeIdx % 6) * 26;
        cascadeIdx++;
        const left = Math.max(12, Math.min(130 + offset, Math.max(12, layer.clientWidth - w - 12)));
        const top = Math.max(10, Math.min(18 + offset, Math.max(10, layer.clientHeight - h - 12)));
        savedRect = { left, top, width: w, height: h };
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

      const maxBtn = document.createElement('button');
      maxBtn.type = 'button';
      maxBtn.className = 'os-win-btn is-max';
      maxBtn.title = 'Maximize / Restore';
      maxBtn.setAttribute('aria-label', `Maximize ${opts.title}`);
      maxBtn.textContent = '□';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'os-win-btn is-close';
      closeBtn.title = 'Close';
      closeBtn.setAttribute('aria-label', `Close ${opts.title}`);
      closeBtn.textContent = 'X';

      actions.append(minBtn, maxBtn, closeBtn);
      titlebar.append(titleSpan, actions);

      const body = document.createElement('div');
      body.className = 'os-win-body';
      body.appendChild(opts.content);

      // Resize handles (right edge, bottom edge, bottom-right pixel corner grip)
      const resE = document.createElement('div');
      resE.className = 'os-win-resize os-win-resize-e';
      const resS = document.createElement('div');
      resS.className = 'os-win-resize os-win-resize-s';
      const resSE = document.createElement('div');
      resSE.className = 'os-win-resize os-win-resize-se';
      resSE.title = 'Drag to resize';

      el.append(titlebar, body, resE, resS, resSE);
      layer.appendChild(el);

      const win: ManagedWindow = {
        id: opts.id,
        title: opts.title,
        el,
        body,
        minimized: false,
        maximized: false,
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
        setMaximized: (max: boolean) => {
          if (isMobile() || win.maximized === max) return;
          if (max) {
            savedRect = {
              left: parseFloat(el.style.left) || el.offsetLeft,
              top: parseFloat(el.style.top) || el.offsetTop,
              width: parseFloat(el.style.width) || el.offsetWidth,
              height: parseFloat(el.style.height) || el.offsetHeight,
            };
            win.maximized = true;
            el.classList.add('is-maximized');
            maxBtn.textContent = '❐';
            maxBtn.title = 'Restore window size';
          } else {
            win.maximized = false;
            el.classList.remove('is-maximized');
            el.style.left = `${savedRect.left}px`;
            el.style.top = `${savedRect.top}px`;
            el.style.width = `${savedRect.width}px`;
            el.style.height = `${savedRect.height}px`;
            maxBtn.textContent = '□';
            maxBtn.title = 'Maximize';
          }
          focus(opts.id);
        },
        toggleMaximized: () => {
          win.setMaximized(!win.maximized);
        },
      };

      zCounter++;
      el.style.zIndex = String(zCounter);
      windows.set(opts.id, { win, opts, z: zCounter });
      focusedId = opts.id;
      updateFocusedClasses();

      el.addEventListener('pointerdown', () => {
        if (focusedId !== opts.id) focus(opts.id);
      });

      // Double-click titlebar to maximize / restore
      titlebar.addEventListener('dblclick', (e) => {
        if (isMobile()) return;
        if ((e.target as HTMLElement).closest('button')) return;
        win.toggleMaximized();
      });

      // Pointer drag on titlebar (disabled on mobile or when maximized)
      let dragPointerId: number | null = null;
      let startX = 0;
      let startY = 0;
      let startLeft = 0;
      let startTop = 0;

      titlebar.addEventListener('pointerdown', (e) => {
        if (isMobile() || win.maximized) return;
        if ((e.target as HTMLElement).closest('button')) return;
        dragPointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        startLeft = parseFloat(el.style.left) || el.offsetLeft;
        startTop = parseFloat(el.style.top) || el.offsetTop;
        titlebar.setPointerCapture(e.pointerId);
      });

      titlebar.addEventListener('pointermove', (e) => {
        if (dragPointerId !== e.pointerId || isMobile() || win.maximized) return;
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

      // Pointer resize on right/bottom/corner handles
      const bindResize = (handle: HTMLElement, resizeX: boolean, resizeY: boolean) => {
        let rPid: number | null = null;
        let rx0 = 0;
        let ry0 = 0;
        let rw0 = 0;
        let rh0 = 0;
        let rLeft = 0;
        let rTop = 0;

        handle.addEventListener('pointerdown', (e) => {
          if (isMobile() || win.maximized) return;
          e.stopPropagation();
          focus(opts.id);
          rPid = e.pointerId;
          rx0 = e.clientX;
          ry0 = e.clientY;
          rw0 = el.offsetWidth;
          rh0 = el.offsetHeight;
          rLeft = parseFloat(el.style.left) || el.offsetLeft;
          rTop = parseFloat(el.style.top) || el.offsetTop;
          handle.setPointerCapture(e.pointerId);
        });

        handle.addEventListener('pointermove', (e) => {
          if (rPid !== e.pointerId || isMobile() || win.maximized) return;
          if (resizeX) {
            const availW = Math.max(320, layer.clientWidth - Math.max(0, rLeft) - 4);
            const nextW = Math.max(320, Math.min(availW, rw0 + (e.clientX - rx0)));
            el.style.width = `${nextW}px`;
          }
          if (resizeY) {
            const availH = Math.max(220, layer.clientHeight - Math.max(0, rTop) - 4);
            const nextH = Math.max(220, Math.min(availH, rh0 + (e.clientY - ry0)));
            el.style.height = `${nextH}px`;
          }
        });

        const endResize = (e: PointerEvent) => {
          if (rPid !== e.pointerId) return;
          rPid = null;
          if (handle.hasPointerCapture(e.pointerId)) {
            handle.releasePointerCapture(e.pointerId);
          }
        };
        handle.addEventListener('pointerup', endResize);
        handle.addEventListener('pointercancel', endResize);
      };

      bindResize(resE, true, false);
      bindResize(resS, false, true);
      bindResize(resSE, true, true);

      minBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        win.setMinimized(true);
      });
      maxBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        win.toggleMaximized();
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
