import './styles.css';
import { GAME_BY_ID } from './data/games';
import { ENTRY_BY_ID } from './data/resume';
import { createDesktop } from './os/desktop';
import { decryptPrivatePhotos, PrivatePhotos, releasePrivatePhotos } from './private-photos';
import { createRoomScene } from './scene/room';

type AppState = 'ROOM' | 'ZOOM_IN' | 'BOOT' | 'DESKTOP' | 'ZOOM_OUT';

function parseHash(): { view: 'room' | 'desktop'; openId: string | null } {
  const h = window.location.hash || '#/';
  if (h === '#' || h === '#/' || h === '') {
    return { view: 'room', openId: null };
  }
  if (h === '#/desktop') {
    return { view: 'desktop', openId: null };
  }
  const m = h.match(/^#\/open\/([a-z0-9-]+)$/i);
  if (m) {
    const id = m[1].toLowerCase();
    if (
      id === 'about' ||
      id === 'contact' ||
      id === 'terminal' ||
      id === 'experience' ||
      id === 'projects' ||
      id === 'ml-lab' ||
      id === 'games' ||
      GAME_BY_ID[id] ||
      ENTRY_BY_ID[id]
    ) {
      return { view: 'desktop', openId: id };
    }
  }
  return { view: 'desktop', openId: null };
}

function setHashQuiet(hash: string): void {
  if (window.location.hash !== hash) {
    window.history.replaceState(null, '', hash);
  }
}

async function bootstrap(): Promise<void> {
  // Wait for both pixel fonts to load before any canvas text renders
  try {
    await Promise.all([
      document.fonts.load('12px "Press Start 2P"'),
      document.fonts.load('20px "VT323"'),
    ]);
  } catch {
    // fallback if fonts API fails
  }

  const appRoot = document.getElementById('app');
  if (!appRoot) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let state: AppState = 'ROOM';
  let privatePhotos: PrivatePhotos | null = null;
  let unlockAttempt = 0;

  const setPrivatePhotos = (photos: PrivatePhotos | null) => {
    if (privatePhotos === photos) return;
    desktop.setWallpaper(photos?.wallpaperUrl ?? null);
    room.setPortrait(photos?.portrait ?? null);
    if (privatePhotos) releasePrivatePhotos(privatePhotos);
    privatePhotos = photos;
  };

  const unlockPhotos = async (command: string, password: string): Promise<boolean> => {
    const attempt = ++unlockAttempt;
    const photos = await decryptPrivatePhotos(command, password);
    if (attempt !== unlockAttempt) {
      if (photos) releasePrivatePhotos(photos);
      throw new Error('Photo unlock canceled.');
    }
    if (!photos) return false;
    setPrivatePhotos(photos);
    return true;
  };

  const lockPhotos = () => {
    const wasUnlocked = privatePhotos !== null;
    unlockAttempt++;
    setPrivatePhotos(null);
    return wasUnlocked;
  };

  const enterDesktop = async (opts: { animate: boolean; openId: string | null; skipBoot: boolean }) => {
    if (state === 'ZOOM_IN' || state === 'BOOT') return;
    if (state === 'DESKTOP') {
      if (opts.openId) desktop.openItem(opts.openId);
      return;
    }

    if (opts.animate) {
      state = 'ZOOM_IN';
      await room.zoomIn();
      room.stop();
      room.setVisible(false);
    } else {
      room.stop();
      room.setVisible(false);
    }

    state = 'BOOT';
    await desktop.show({ runBoot: !opts.skipBoot });
    state = 'DESKTOP';

    if (opts.openId) {
      setHashQuiet(`#/open/${opts.openId}`);
      desktop.openItem(opts.openId);
    } else {
      setHashQuiet('#/desktop');
    }
  };

  const exitToRoom = async (animate: boolean) => {
    if (state === 'ROOM' || state === 'ZOOM_OUT') return;
    state = 'ZOOM_OUT';
    desktop.closeAllWindows();
    desktop.hide();
    room.setVisible(true);
    room.start();
    if (animate) {
      await room.zoomOut();
    }
    state = 'ROOM';
    setHashQuiet('#/');
  };

  const room = createRoomScene({
    container: appRoot,
    reducedMotion,
    onMonitorClick: () => {
      void enterDesktop({ animate: true, openId: null, skipBoot: false });
    },
  });

  const desktop = createDesktop({
    container: appRoot,
    reducedMotion,
    onUnlockPhotos: unlockPhotos,
    onLockPhotos: lockPhotos,
    onExit: () => {
      void exitToRoom(true);
    },
    onRouteChange: (openId) => {
      if (state !== 'DESKTOP') return;
      setHashQuiet(openId ? `#/open/${openId}` : '#/desktop');
    },
  });

  window.addEventListener('pagehide', lockPhotos);

  // Handle initial route
  const initial = parseHash();
  if (initial.view === 'room') {
    room.setVisible(true);
    room.start();
  } else {
    // Deep link (#/desktop or #/open/<id>) skips zoom & boot
    await enterDesktop({
      animate: false,
      openId: initial.openId,
      skipBoot: true,
    });
  }

  window.addEventListener('hashchange', () => {
    const next = parseHash();
    if (next.view === 'room') {
      if (state === 'DESKTOP') void exitToRoom(true);
    } else {
      void enterDesktop({
        animate: false,
        openId: next.openId,
        skipBoot: true,
      });
    }
  });
}

void bootstrap();
