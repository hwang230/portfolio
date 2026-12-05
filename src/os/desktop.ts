import { ANIM_REGISTRY } from '../anims/registry';
import type { AnimInstance } from '../anims/types';
import { GAME_BY_ID, GAMES, GameEntry } from '../data/games';
import { ENTRIES, ENTRY_BY_ID, Entry, PROFILE } from '../data/resume';
import { runBootSequence } from './boot';
import { buildAboutPage, buildContactPage } from './pages';
import { buildTerminalApp } from './terminal';
import { createWindowManager, WindowManager } from './windows';

export interface DesktopController {
  show(opts: { runBoot: boolean }): Promise<void>;
  hide(): void;
  openItem(id: string): void;
  closeAllWindows(): void;
  setWallpaper(url: string | null): void;
  destroy(): void;
}

const ICONS_SVG: Record<string, string> = {
  folder: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" class="desktop-icon-glyph"><rect x="1" y="3" width="6" height="2" fill="#FFA300"/><rect x="1" y="5" width="14" height="9" fill="#FFEC27"/><rect x="1" y="5" width="14" height="1" fill="#FFF1E8"/><rect x="1" y="13" width="14" height="1" fill="#AB5236"/><rect x="0" y="3" width="1" height="11" fill="#000"/><rect x="15" y="5" width="1" height="9" fill="#000"/><rect x="1" y="14" width="14" height="1" fill="#000"/></svg>`,
  mlFolder: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" class="desktop-icon-glyph"><rect x="1" y="3" width="6" height="2" fill="#7E2553"/><rect x="1" y="5" width="14" height="9" fill="#29ADFF"/><rect x="1" y="5" width="14" height="1" fill="#FFF1E8"/><rect x="1" y="13" width="14" height="1" fill="#1D2B53"/><rect x="4" y="8" width="2" height="2" fill="#FFEC27"/><rect x="10" y="7" width="2" height="2" fill="#00E436"/><rect x="10" y="10" width="2" height="2" fill="#FF77A8"/><rect x="6" y="8" width="4" height="1" fill="#FFF1E8"/><rect x="6" y="10" width="4" height="1" fill="#FFF1E8"/><rect x="0" y="3" width="1" height="11" fill="#000"/><rect x="15" y="5" width="1" height="9" fill="#000"/><rect x="1" y="14" width="14" height="1" fill="#000"/></svg>`,
  gameFolder: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" class="desktop-icon-glyph"><rect x="1" y="3" width="6" height="2" fill="#008751"/><rect x="1" y="5" width="14" height="9" fill="#00E436"/><rect x="1" y="5" width="14" height="1" fill="#FFF1E8"/><rect x="1" y="13" width="14" height="1" fill="#008751"/><rect x="4" y="8" width="1" height="3" fill="#000"/><rect x="3" y="9" width="3" height="1" fill="#000"/><rect x="10" y="9" width="1" height="1" fill="#FF004D"/><rect x="12" y="8" width="1" height="1" fill="#FFEC27"/><rect x="0" y="3" width="1" height="11" fill="#000"/><rect x="15" y="5" width="1" height="9" fill="#000"/><rect x="1" y="14" width="14" height="1" fill="#000"/></svg>`,
  doc: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" class="desktop-icon-glyph"><rect x="3" y="1" width="8" height="14" fill="#FFF1E8"/><rect x="11" y="3" width="2" height="12" fill="#FFF1E8"/><rect x="10" y="1" width="3" height="3" fill="#C2C3C7"/><rect x="5" y="5" width="6" height="1" fill="#1D2B53"/><rect x="5" y="7" width="6" height="1" fill="#1D2B53"/><rect x="5" y="9" width="5" height="1" fill="#29ADFF"/><rect x="5" y="11" width="4" height="1" fill="#1D2B53"/><rect x="2" y="1" width="1" height="14" fill="#000"/><rect x="13" y="3" width="1" height="12" fill="#000"/><rect x="3" y="15" width="10" height="1" fill="#000"/></svg>`,
  mail: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" class="desktop-icon-glyph"><rect x="1" y="3" width="14" height="10" fill="#29ADFF"/><rect x="2" y="4" width="12" height="8" fill="#FFF1E8"/><rect x="2" y="4" width="2" height="2" fill="#29ADFF"/><rect x="4" y="6" width="2" height="2" fill="#29ADFF"/><rect x="6" y="8" width="4" height="1" fill="#29ADFF"/><rect x="10" y="6" width="2" height="2" fill="#29ADFF"/><rect x="12" y="4" width="2" height="2" fill="#29ADFF"/><rect x="1" y="2" width="14" height="1" fill="#000"/><rect x="1" y="13" width="14" height="1" fill="#000"/></svg>`,
  term: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" class="desktop-icon-glyph"><rect x="1" y="2" width="14" height="12" fill="#000"/><rect x="2" y="3" width="12" height="10" fill="#1D2B53"/><rect x="3" y="4" width="10" height="8" fill="#000"/><rect x="4" y="6" width="1" height="1" fill="#00E436"/><rect x="5" y="7" width="1" height="1" fill="#00E436"/><rect x="4" y="8" width="1" height="1" fill="#00E436"/><rect x="7" y="8" width="3" height="1" fill="#FFEC27"/></svg>`,
  chip: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" width="28" height="28"><rect x="4" y="4" width="8" height="8" fill="#1D2B53"/><rect x="5" y="5" width="6" height="6" fill="#00E436"/><rect x="6" y="6" width="4" height="4" fill="#000"/><rect x="7" y="7" width="2" height="2" fill="#FFEC27"/><rect x="2" y="5" width="2" height="1" fill="#C2C3C7"/><rect x="2" y="8" width="2" height="1" fill="#C2C3C7"/><rect x="2" y="10" width="2" height="1" fill="#C2C3C7"/><rect x="12" y="5" width="2" height="1" fill="#C2C3C7"/><rect x="12" y="8" width="2" height="1" fill="#C2C3C7"/><rect x="12" y="10" width="2" height="1" fill="#C2C3C7"/></svg>`,
};

export function createDesktop(opts: {
  container: HTMLElement;
  reducedMotion: boolean;
  onExit: () => void;
  onRouteChange: (openId: string | null) => void;
  onUnlockPhotos: (command: string, password: string) => Promise<boolean>;
  onLockPhotos: () => boolean;
}): DesktopController {
  const shell = document.createElement('div');
  shell.className = 'os-shell';

  const bezel = document.createElement('div');
  bezel.className = 'os-bezel';

  const desktopArea = document.createElement('div');
  desktopArea.className = 'desktop-area';

  const iconsGrid = document.createElement('div');
  iconsGrid.className = 'desktop-icons';

  const watermark = document.createElement('div');
  watermark.className = 'desktop-watermark';
  watermark.innerHTML = `
    <div class="desktop-watermark-title">HUGH-OS v1.0</div>
    <div class="desktop-watermark-sub">${PROFILE.name} — ${PROFILE.school}</div>
  `;

  const windowsLayer = document.createElement('div');
  windowsLayer.className = 'os-windows-layer';

  desktopArea.append(iconsGrid, watermark, windowsLayer);

  // Taskbar
  const taskbar = document.createElement('footer');
  taskbar.className = 'taskbar';

  const brandBtn = document.createElement('button');
  brandBtn.type = 'button';
  brandBtn.className = 'taskbar-brand';
  brandBtn.textContent = 'HUGH-OS';
  brandBtn.title = 'Open Terminal / Menu';
  brandBtn.addEventListener('click', () => openItem('terminal'));

  const taskbarWins = document.createElement('div');
  taskbarWins.className = 'taskbar-windows';

  const clockEl = document.createElement('div');
  clockEl.className = 'taskbar-clock';

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'taskbar-exit';
  exitBtn.textContent = 'EXIT';
  exitBtn.title = 'Step back from monitor';
  exitBtn.addEventListener('click', () => opts.onExit());

  taskbar.append(brandBtn, taskbarWins, clockEl, exitBtn);

  const crtOverlay = document.createElement('div');
  crtOverlay.className = 'crt-overlay';
  crtOverlay.setAttribute('aria-hidden', 'true');

  bezel.append(desktopArea, taskbar, crtOverlay);
  shell.appendChild(bezel);
  opts.container.appendChild(shell);

  let bootedThisSession = false;
  let suppressRouteSync = false;

  const updateClock = () => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    clockEl.textContent = `${hh}:${mm}`;
  };
  updateClock();
  const clockInterval = window.setInterval(updateClock, 15000);

  const renderTaskbar = () => {
    taskbarWins.innerHTML = '';
    const focused = wm.getFocusedId();
    for (const w of wm.list()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'taskbar-win-btn' +
        (w.minimized ? ' is-minimized' : w.id === focused ? ' is-focused' : '');
      btn.textContent = w.title;
      btn.addEventListener('click', () => {
        if (w.minimized) {
          w.setMinimized(false);
        } else if (wm.getFocusedId() === w.id) {
          w.setMinimized(true);
        } else {
          w.focus();
        }
      });
      taskbarWins.appendChild(btn);
    }

    if (!suppressRouteSync) {
      const topId = wm.getFocusedId();
      if (topId && !topId.startsWith('folder:')) {
        opts.onRouteChange(topId);
      } else {
        opts.onRouteChange(null);
      }
    }
  };

  const wm: WindowManager = createWindowManager(windowsLayer, renderTaskbar);

  // Build desktop icon helper
  const addIcon = (label: string, glyphKey: string, onOpen: () => void) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'desktop-icon';
    btn.innerHTML = `${ICONS_SVG[glyphKey]}<span class="desktop-icon-label">${label}</span>`;
    btn.addEventListener('click', onOpen);
    iconsGrid.appendChild(btn);
  };

  addIcon('EXPERIENCE/', 'folder', () => openFolder('experience'));
  addIcon('PROJECTS/', 'folder', () => openFolder('projects'));
  addIcon('ML_LAB/', 'mlFolder', () => openFolder('ml-lab'));
  addIcon('GAMES/', 'gameFolder', () => openFolder('games'));
  addIcon('ABOUT.TXT', 'doc', () => openItem('about'));
  addIcon('CONTACT.EXE', 'mail', () => openItem('contact'));
  addIcon('TERMINAL', 'term', () => openItem('terminal'));

  function openFolder(kind: 'experience' | 'projects' | 'ml-lab' | 'games'): void {
    const winId = `folder:${kind}`;
    const existing = wm.get(winId);
    if (existing) {
      existing.focus();
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'folder-grid';

    if (kind === 'games') {
      for (const game of GAMES) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'folder-item';
        card.innerHTML = `
          <div class="folder-item-head">
            ${ICONS_SVG.chip}
            <span class="folder-item-file">${game.fileName}</span>
          </div>
          <div class="folder-item-title">${game.title}</div>
          <div class="folder-item-sub">${game.subtitle}</div>
        `;
        card.addEventListener('click', () => openItem(game.id));
        grid.appendChild(card);
      }

      wm.open({
        id: winId,
        title: 'GAMES/',
        width: 680,
        height: 440,
        content: grid,
      });
      return;
    }

    const items =
      kind === 'experience'
        ? ENTRIES.filter((e) => e.kind === 'experience' || e.kind === 'research')
        : kind === 'ml-lab'
        ? ENTRIES.filter((e) => e.kind === 'ml')
        : ENTRIES.filter((e) => e.kind === 'project');

    for (const entry of items) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'folder-item';
      const sub = [entry.org, entry.dates].filter(Boolean).join(' · ');
      card.innerHTML = `
        <div class="folder-item-head">
          ${ICONS_SVG.chip}
          <span class="folder-item-file">${entry.fileName}</span>
        </div>
        <div class="folder-item-title">${entry.title}</div>
        ${sub ? `<div class="folder-item-sub">${sub}</div>` : ''}
      `;
      card.addEventListener('click', () => openItem(entry.id));
      grid.appendChild(card);
    }

    wm.open({
      id: winId,
      title: kind === 'experience' ? 'EXPERIENCE/' : kind === 'ml-lab' ? 'ML_LAB/' : 'PROJECTS/',
      width: 680,
      height: 440,
      content: grid,
    });
  }

  function openEntryWindow(entry: Entry): void {
    const existing = wm.get(entry.id);
    if (existing) {
      existing.focus();
      return;
    }

    const layout = document.createElement('div');
    layout.className = 'entry-layout';

    const stageCol = document.createElement('div');
    stageCol.className = 'entry-stage-col';
    stageCol.innerHTML = `<div style="padding:12px;color:var(--p-yellow);font-family:var(--font-head);font-size:10px;">Loading ${entry.fileName}...</div>`;

    const infoCol = document.createElement('aside');
    infoCol.className = 'entry-info-col';

    const metaParts = [entry.role && entry.role !== entry.title ? entry.role : null, entry.org, entry.location, entry.dates].filter(Boolean);
    const bulletsHtml = entry.bullets.map((b) => `<li>${b}</li>`).join('');
    const tagsHtml = entry.tags.map((t) => `<span class="entry-tag">${t}</span>`).join('');

    infoCol.innerHTML = `
      <h2 class="entry-title">${entry.title}</h2>
      ${metaParts.length ? `<p class="entry-meta">${metaParts.join(' · ')}</p>` : ''}
      <ul class="entry-bullets">${bulletsHtml}</ul>
      <div class="entry-tags">${tagsHtml}</div>
      <div class="entry-hint">TIP: ${entry.hint}</div>
    `;

    layout.append(stageCol, infoCol);

    let anim: AnimInstance | null = null;
    let closed = false;
    let minimized = false;

    const win = wm.open({
      id: entry.id,
      title: entry.fileName,
      width: Math.min(1100, window.innerWidth - 40),
      height: Math.min(680, window.innerHeight - 86),
      content: layout,
      onMinimizeChange(min) {
        minimized = min;
        if (!anim) return;
        if (min) anim.stop();
        else anim.start();
      },
      onClose() {
        closed = true;
        ro.disconnect();
        if (anim) {
          anim.destroy();
          anim = null;
        }
      },
    });

    const syncWide = () => {
      layout.classList.toggle('is-wide', win.el.clientWidth > 900);
    };
    const ro = new ResizeObserver(syncWide);
    ro.observe(win.el);
    syncWide();

    const loader = ANIM_REGISTRY[entry.id];
    if (loader) {
      loader()
        .then((mod) => {
          if (closed) return;
          stageCol.innerHTML = '';
          anim = mod.default(stageCol, { reducedMotion: opts.reducedMotion });
          if (!minimized) anim.start();
        })
        .catch((err) => {
          if (closed) return;
          stageCol.innerHTML = `<div style="color:var(--p-red);padding:12px;">Failed to load simulation: ${String(err)}</div>`;
        });
    }
  }

  function openGameWindow(game: GameEntry): void {
    const existing = wm.get(game.id);
    if (existing) {
      existing.focus();
      return;
    }

    const layout = document.createElement('div');
    layout.className = 'entry-layout is-game';

    const stageCol = document.createElement('div');
    stageCol.className = 'entry-stage-col';
    stageCol.innerHTML = `<div style="padding:12px;color:var(--p-yellow);font-family:var(--font-head);font-size:10px;">Loading ${game.fileName}...</div>`;

    const infoCol = document.createElement('aside');
    infoCol.className = 'entry-info-col';

    const controlsHtml = game.controls
      .map(
        (c) =>
          `<div class="game-ctrl-row"><span class="game-keycap">${c.key}</span><span class="game-keyact">${c.action}</span></div>`
      )
      .join('');
    const highlightsHtml = game.highlights.map((h) => `<li>${h}</li>`).join('');
    const tagsHtml = game.tags.map((t) => `<span class="entry-tag">${t}</span>`).join('');

    infoCol.innerHTML = `
      <h2 class="entry-title">${game.title}</h2>
      <p class="entry-meta">${game.subtitle}</p>
      <div class="game-ctrl-list">${controlsHtml}</div>
      <ul class="entry-bullets">${highlightsHtml}</ul>
      <div class="entry-tags">${tagsHtml}</div>
      <div class="entry-hint">TIP: ${game.hint}</div>
    `;

    layout.append(stageCol, infoCol);

    let anim: AnimInstance | null = null;
    let closed = false;
    let minimized = false;

    const win = wm.open({
      id: game.id,
      title: game.fileName,
      width: Math.min(1140, window.innerWidth - 36),
      height: Math.min(720, window.innerHeight - 78),
      content: layout,
      onMinimizeChange(min) {
        minimized = min;
        if (!anim) return;
        if (min) anim.stop();
        else anim.start();
      },
      onClose() {
        closed = true;
        ro.disconnect();
        if (anim) {
          anim.destroy();
          anim = null;
        }
      },
    });

    const syncWide = () => {
      layout.classList.toggle('is-wide', win.el.clientWidth > 900);
    };
    const ro = new ResizeObserver(syncWide);
    ro.observe(win.el);
    syncWide();

    const loader = ANIM_REGISTRY[game.id];
    if (loader) {
      loader()
        .then((mod) => {
          if (closed) return;
          stageCol.innerHTML = '';
          anim = mod.default(stageCol, { reducedMotion: opts.reducedMotion });
          if (!minimized) anim.start();
        })
        .catch((err) => {
          if (closed) return;
          stageCol.innerHTML = `<div style="color:var(--p-red);padding:12px;">Failed to load game: ${String(err)}</div>`;
        });
    }
  }

  function openItem(id: string): void {
    if (id === 'about') {
      wm.open({
        id: 'about',
        title: 'ABOUT.TXT',
        width: 760,
        height: 580,
        content: buildAboutPage(),
      });
      return;
    }
    if (id === 'contact') {
      wm.open({
        id: 'contact',
        title: 'CONTACT.EXE',
        width: 560,
        height: 400,
        content: buildContactPage(),
      });
      return;
    }
    if (id === 'terminal') {
      wm.open({
        id: 'terminal',
        title: 'TERMINAL',
        width: 860,
        height: 560,
        content: buildTerminalApp({
          onOpen: (target) => openItem(target),
          onExit: () => wm.close('terminal'),
          onUnlockPhotos: async (command, password) => {
            const terminal = wm.get('terminal');
            const unlocked = await opts.onUnlockPhotos(command, password);
            if (unlocked && terminal && wm.get('terminal') === terminal) terminal.setMinimized(true);
            return unlocked;
          },
          onLockPhotos: opts.onLockPhotos,
        }),
      });
      return;
    }
    if (id === 'experience' || id === 'projects' || id === 'ml-lab' || id === 'games') {
      openFolder(id);
      return;
    }
    const game = GAME_BY_ID[id];
    if (game) {
      openGameWindow(game);
      return;
    }
    const entry = ENTRY_BY_ID[id];
    if (entry) {
      openEntryWindow(entry);
    }
  }

  return {
    async show({ runBoot }) {
      shell.classList.add('is-visible');
      const shouldBoot = runBoot && !bootedThisSession && !opts.reducedMotion;
      if (shouldBoot) {
        bootedThisSession = true;
        await runBootSequence(bezel, { skip: false });
      } else if (runBoot) {
        bootedThisSession = true;
      }
    },
    hide() {
      shell.classList.remove('is-visible');
    },
    openItem,
    closeAllWindows() {
      suppressRouteSync = true;
      wm.closeAll();
      suppressRouteSync = false;
    },
    setWallpaper(url) {
      desktopArea.classList.toggle('has-private-wallpaper', url !== null);
      if (url) desktopArea.style.setProperty('--private-wallpaper', `url("${url}")`);
      else desktopArea.style.removeProperty('--private-wallpaper');
    },
    destroy() {
      window.clearInterval(clockInterval);
      wm.destroy();
      shell.remove();
    },
  };
}
