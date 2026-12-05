export interface GameEntry {
  id: string;
  title: string;
  subtitle: string;
  fileName: string;
  controls: Array<{ key: string; action: string }>;
  highlights: string[];
  tags: string[];
  hint: string;
}

export const GAMES: GameEntry[] = [
  {
    id: 'piano-game',
    title: 'Grand Piano Recital',
    subtitle: 'Web Audio Synth · Free Play & Classical Songs',
    fileName: 'piano_recital.exe',
    controls: [
      { key: 'Z S X D C V G B H N J M', action: 'Lower octave (C4–B4)' },
      { key: 'Q 2 W 3 E R 5 T 6 Y 7 U', action: 'Upper octave (C5–B5)' },
      { key: '[ / ]', action: 'Shift octave down / up' },
      { key: 'Space', action: 'Hold sustain pedal' },
      { key: 'Click / Drag', action: 'Play or glissando keys' },
    ],
    highlights: [
      'Back-of-pianist concert stage start screen in formal black suit.',
      'Play any note across 2 visible octaves (shiftable C3–B6) with polyphonic Web Audio synthesis.',
      'Includes 3 classic arrangements: Mariage d’Amour, Für Elise, and Rondo Alla Turca.',
      'Supports Free Play, Guided Play-Along (falling note lanes), and Auto-Play Demo.',
    ],
    tags: ['Web Audio', '2-Octave Synth', 'Mariage d’Amour', 'Für Elise', 'Rondo Alla Turca'],
    hint: 'Click the piano or press Enter to start, pick Free Play / Play-Along / Auto Demo, and press Z..M or Q..U to play.',
  },
  {
    id: 'basketball-game',
    title: 'Hoops Duel 5:00',
    subtitle: '1v1 / 2P Arcade Jumping Basketball',
    fileName: 'hoops_duel.exe',
    controls: [
      { key: 'A / D  or  LEFT / RIGHT', action: 'Move left / right (1P)' },
      { key: 'W  or  UP', action: 'Jump / rebound / contest (1P)' },
      { key: 'Space', action: 'Shoot / steal / block (1P)' },
      { key: '2P Local P1', action: 'A/D Move · W Jump · S Action' },
      { key: '2P Local P2', action: 'LEFT/RIGHT Move · UP Jump · DOWN Action' },
    ],
    highlights: [
      'Back-of-player jersey start screen with live roster selector.',
      'Default P1: Hugh (#23) — Asian player with natural curly hair and black glasses; 4 more selectable players.',
      '5:00 countdown timer with jump-ball tip-off, steals, mid-air blocks, 2PT/3PT arcs, and dunks.',
      'Play solo vs. CPU AI or challenge a friend in 2P Local mode.',
    ],
    tags: ['5:00 Timer', '1P vs CPU', '2P Local', 'Jump & Steal', 'Roster'],
    hint: 'Choose your jersey on the start page, pick 1P vs CPU or 2P Local, and hit Tip Off to compete for 5 minutes.',
  },
];

export const GAME_BY_ID: Record<string, GameEntry> = Object.fromEntries(
  GAMES.map((g) => [g.id, g])
);
