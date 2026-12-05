import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makeControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, line, outlineRect, pixelCircle, px, rect } from '../engine/pixel';

const LOW_W = 384;
const LOW_H = 240;

const KB_X = 12;
const KB_W = 360;
const WHITE_W = 24;
const BLACK_W = 14;
const ROLL_TOP = 18;
const HIT_Y = 131;
const KB_TOP = 134;
const WHITE_H = 91; // 134..224
const BLACK_H = 55; // 134..188
const FALL_TIME = 1.85;
const LEAD_IN = 1.6;
const PERFECT_WIN = 0.095;
const GOOD_WIN = 0.21;
const MAX_VOICES = 16;

type Screen = 'start' | 'play';
type PlayMode = 'free-play' | 'play-along' | 'auto-demo';
type SongId = 'mariage' | 'fur-elise' | 'turca';

interface PianoKeyDef {
  index: number; // 0..24 (C4..C6)
  baseMidi: number; // 60..84
  noteName: string; // e.g. 'C', 'C#'
  baseOctave: number; // 4, 5, 6
  isSharp: boolean;
  keycap: string;
  x: number;
  w: number;
  laneX: number;
  laneW: number;
}

interface SongNote {
  time: number;
  dur: number;
  midi: number;
  hand: 'rh' | 'lh';
  accompanimentOnly?: boolean;
}

interface SongDef {
  id: SongId;
  title: string;
  shortTitle: string;
  subtitle: string;
  notes: SongNote[];
  duration: number;
}

interface RuntimeNote {
  note: SongNote;
  status: 'pending' | 'hit' | 'missed';
  autoTriggered: boolean;
}

interface RisingBar {
  keyIndex: number;
  yBottom: number;
  yTop: number;
  held: boolean;
  isSharp: boolean;
}

interface HitPopup {
  text: string;
  x: number;
  y: number;
  color: string;
  age: number;
}

interface HitSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
}

interface ActiveVoice {
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  keyIndex: number | null;
  sustained: boolean;
  released: boolean;
  startedAt: number;
  stopTimer: number | null;
}

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SHARP_SET = new Set([1, 3, 6, 8, 10]);

const KEYCAPS = [
  'Z', 'S', 'X', 'D', 'C', 'V', 'G', 'B', 'H', 'N', 'J', 'M',
  'Q', '2', 'W', '3', 'E', 'R', '5', 'T', '6', 'Y', '7', 'U', 'I',
] as const;

const PIANO_KEYS: PianoKeyDef[] = (() => {
  const keys: PianoKeyDef[] = [];
  let whiteIdx = 0;
  for (let i = 0; i < 25; i++) {
    const baseMidi = 60 + i;
    const pc = i % 12;
    const baseOctave = 4 + Math.floor(i / 12);
    const isSharp = SHARP_SET.has(pc);
    const noteName = NOTE_NAMES[pc];
    let x: number;
    let w: number;
    let laneX: number;
    let laneW: number;
    if (isSharp) {
      x = KB_X + whiteIdx * WHITE_W - Math.floor(BLACK_W / 2);
      w = BLACK_W;
      laneX = x + 1;
      laneW = BLACK_W - 2;
    } else {
      x = KB_X + whiteIdx * WHITE_W;
      w = WHITE_W;
      laneX = x + 2;
      laneW = WHITE_W - 4;
      whiteIdx++;
    }
    keys.push({
      index: i,
      baseMidi,
      noteName,
      baseOctave,
      isSharp,
      keycap: KEYCAPS[i],
      x,
      w,
      laneX,
      laneW,
    });
  }
  return keys;
})();

const WHITE_KEYS = PIANO_KEYS.filter((k) => !k.isSharp);
const BLACK_KEYS = PIANO_KEYS.filter((k) => k.isSharp);

const KEY_CHAR_TO_INDEX: Record<string, number> = Object.fromEntries(
  PIANO_KEYS.map((k) => [k.keycap.toLowerCase(), k.index])
);

const NOTE_SEMITONE: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

function midi(note: string): number {
  const m = note.match(/^([A-G][#b]?)(-?\d)$/);
  if (!m) return 60;
  return (Number(m[2]) + 1) * 12 + (NOTE_SEMITONE[m[1]] ?? 0);
}

function formatMidiName(m: number): string {
  const pc = ((m % 12) + 12) % 12;
  const oct = Math.floor(m / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

function hitBox(lx: number, ly: number, b: RectBox): boolean {
  return lx >= b.x && lx < b.x + b.w && ly >= b.y && ly < b.y + b.h;
}

class SongBuilder {
  readonly notes: SongNote[] = [];
  private cursor = LEAD_IN;
  private readonly unit: number;

  constructor(unitSec: number) {
    this.unit = unitSec;
  }

  at(offsetUnits: number): number {
    return this.cursor + offsetUnits * this.unit;
  }

  add(
    offsetUnits: number,
    noteName: string,
    durUnits: number,
    hand: 'rh' | 'lh',
    forceAccomp = false
  ): this {
    const m = midi(noteName);
    const outOfRange = m < 60 || m > 84;
    this.notes.push({
      time: this.cursor + offsetUnits * this.unit,
      dur: Math.max(0.08, durUnits * this.unit),
      midi: m,
      hand,
      accompanimentOnly: forceAccomp || outOfRange,
    });
    return this;
  }

  seq(
    items: Array<[string, number]>,
    hand: 'rh' | 'lh',
    forceAccomp = false
  ): this {
    for (const [n, d] of items) {
      this.add(0, n, d, hand, forceAccomp);
      this.cursor += d * this.unit;
    }
    return this;
  }

  advance(units: number): this {
    this.cursor += units * this.unit;
    return this;
  }

  barWithBass(
    melody: Array<[string, number]>,
    bass: Array<[number, string, number]>,
    bassAccomp = true
  ): this {
    for (const [off, n, d] of bass) {
      this.add(off, n, d, 'lh', bassAccomp);
    }
    return this.seq(melody, 'rh', false);
  }

  finish(): { notes: SongNote[]; duration: number } {
    const sorted = [...this.notes].sort((a, b) => a.time - b.time);
    let maxEnd = LEAD_IN + 1;
    for (const n of sorted) {
      if (n.time + n.dur > maxEnd) maxEnd = n.time + n.dur;
    }
    return { notes: sorted, duration: maxEnd };
  }
}

function buildMariage(): SongDef {
  // G minor, ~104 BPM (16th/8th flowing arpeggio: unit = eighth note = 0.288s)
  const b = new SongBuilder(0.288);

  // Intro Gm arpeggio (playable in C4..C6 except G3 bass)
  for (let rep = 0; rep < 2; rep++) {
    b.add(0, 'G3', 4, 'lh', true)
      .seq(
        [
          ['D4', 1],
          ['Bb4', 1],
          ['D4', 1],
          ['G4', 1],
          ['D4', 2],
        ],
        'lh',
        false
      );
  }

  // Phrase 1: D5 D5 D5 C5 Bb4
  b.barWithBass(
    [
      ['D5', 1],
      ['D5', 1],
      ['D5', 1.5],
      ['C5', 0.5],
      ['Bb4', 2],
    ],
    [
      [0, 'G3', 5],
      [1, 'D4', 2],
      [2, 'Bb4', 2],
      [4, 'D4', 2],
    ]
  );

  // Phrase 2: Bb4 G4 Bb4 D5 F5 Eb5 D5 C5
  b.barWithBass(
    [
      ['Bb4', 1],
      ['G4', 1],
      ['Bb4', 1],
      ['D5', 1],
      ['F5', 1],
      ['Eb5', 1],
    ],
    [
      [0, 'C4', 4],
      [1, 'G4', 2],
      [2, 'Eb5', 2],
      [4, 'F3', 4],
      [5, 'C4', 2],
    ]
  );
  b.barWithBass(
    [
      ['D5', 1],
      ['C5', 2],
      ['Bb4', 1],
      ['A4', 2],
    ],
    [
      [0, 'F3', 4],
      [1, 'C4', 2],
      [2, 'A4', 2],
      [4, 'D3', 4],
      [5, 'A3', 2],
    ]
  );

  // Phrase 3: G4 Bb4 D5 G5 F#5 G5
  b.barWithBass(
    [
      ['G4', 1],
      ['Bb4', 1],
      ['D5', 1],
      ['G5', 1.5],
      ['F#5', 0.5],
      ['G5', 2],
    ],
    [
      [0, 'G3', 5],
      [1, 'D4', 2],
      [2, 'Bb4', 2],
      [4, 'D4', 2],
    ]
  );

  // Phrase 4: C5 Eb5 G5 F5 Eb5 D5 -> C5 Bb4 A4
  b.barWithBass(
    [
      ['C5', 1],
      ['Eb5', 1],
      ['G5', 1],
      ['F5', 1],
      ['Eb5', 1],
      ['D5', 1],
    ],
    [
      [0, 'C4', 4],
      [1, 'G4', 2],
      [2, 'Eb5', 2],
      [4, 'F3', 4],
      [5, 'C4', 2],
    ]
  );
  b.barWithBass(
    [
      ['C5', 1],
      ['Bb4', 1],
      ['A4', 2],
      ['D5', 2],
    ],
    [
      [0, 'Bb3', 4],
      [1, 'F4', 2],
      [3, 'D3', 3],
      [4, 'A3', 2],
    ]
  );

  // Repeat iconic opening climb + final cadence on Gm
  b.barWithBass(
    [
      ['D5', 1],
      ['D5', 1],
      ['D5', 1.5],
      ['C5', 0.5],
      ['Bb4', 2],
    ],
    [
      [0, 'G3', 5],
      [1, 'D4', 2],
      [2, 'Bb4', 2],
    ]
  );
  b.barWithBass(
    [
      ['Bb4', 1],
      ['G4', 1],
      ['Bb4', 1],
      ['D5', 1],
      ['F5', 1],
      ['Eb5', 1],
    ],
    [
      [0, 'C4', 4],
      [1, 'G4', 2],
      [3, 'F3', 3],
      [4, 'C4', 2],
    ]
  );
  b.barWithBass(
    [
      ['D5', 1],
      ['C5', 1],
      ['Bb4', 1],
      ['A4', 1],
      ['G4', 4],
    ],
    [
      [0, 'D3', 4],
      [1, 'A3', 2],
      [4, 'G3', 4],
      [4, 'D4', 4],
    ]
  );

  const built = b.finish();
  return {
    id: 'mariage',
    title: "Mariage d'Amour",
    shortTitle: 'MARIAGE',
    subtitle: 'Gm · ~104 BPM',
    notes: built.notes,
    duration: built.duration,
  };
}

function buildFurElise(): SongDef {
  // A minor, ~126 BPM feel (16th-note step = 0.22s -> clear & expressive)
  const b = new SongBuilder(0.22);

  const addSectionA = (secondEnding: boolean) => {
    // E5 D#5 E5 D#5 E5 B4 D5 C5 | A4
    b.seq(
      [
        ['E5', 1],
        ['D#5', 1],
        ['E5', 1],
        ['D#5', 1],
        ['E5', 1],
        ['B4', 1],
        ['D5', 1],
        ['C5', 1],
      ],
      'rh'
    );
    b.barWithBass(
      [
        ['A4', 2],
        ['C4', 1],
        ['E4', 1],
        ['A4', 1],
      ],
      [
        [0, 'A2', 3],
        [1, 'E3', 2],
        [2, 'A3', 2],
      ]
    );
    // B4 | 1st ending: E4 G#4 B4 | C5 E4 ; 2nd ending: E4 C5 B4 | A4
    if (!secondEnding) {
      b.barWithBass(
        [
          ['B4', 2],
          ['E4', 1],
          ['G#4', 1],
          ['B4', 1],
        ],
        [
          [0, 'E2', 3],
          [1, 'E3', 2],
          [2, 'G#3', 2],
        ]
      );
      b.barWithBass(
        [
          ['C5', 2],
          ['E4', 1],
        ],
        [
          [0, 'A2', 3],
          [1, 'E3', 2],
          [2, 'A3', 2],
        ]
      );
    } else {
      b.barWithBass(
        [
          ['B4', 2],
          ['E4', 1],
          ['C5', 1],
          ['B4', 1],
        ],
        [
          [0, 'E2', 3],
          [1, 'E3', 2],
          [2, 'G#3', 2],
        ]
      );
      b.barWithBass(
        [['A4', 3]],
        [
          [0, 'A2', 3],
          [1, 'E3', 2],
          [2, 'A3', 2],
        ]
      );
    }
  };

  // First A phrase
  addSectionA(false);
  // Second A phrase with authentic cadence
  addSectionA(true);

  // B-section: B4 C5 D5 | E5 G4 F5 E5 | D5 F4 E5 D5 | C5 E4 D5 C5 | B4
  b.seq(
    [
      ['B4', 1],
      ['C5', 1],
      ['D5', 1],
    ],
    'rh'
  );
  b.barWithBass(
    [
      ['E5', 3],
      ['G4', 1],
      ['F5', 1],
      ['E5', 1],
    ],
    [
      [0, 'C3', 3],
      [1, 'G3', 2],
      [2, 'C4', 2],
    ]
  );
  b.barWithBass(
    [
      ['D5', 3],
      ['F4', 1],
      ['E5', 1],
      ['D5', 1],
    ],
    [
      [0, 'G2', 3],
      [1, 'G3', 2],
      [2, 'B3', 2],
    ]
  );
  b.barWithBass(
    [
      ['C5', 3],
      ['E4', 1],
      ['D5', 1],
      ['C5', 1],
    ],
    [
      [0, 'A2', 3],
      [1, 'E3', 2],
      [2, 'A3', 2],
    ]
  );
  b.barWithBass(
    [
      ['B4', 3],
      ['E4', 1],
      ['E5', 1],
      ['E4', 1],
    ],
    [
      [0, 'E2', 3],
      [1, 'E3', 2],
      [2, 'G#3', 2],
    ]
  );

  // Final A recap
  b.seq(
    [
      ['E5', 1],
      ['D#5', 1],
      ['E5', 1],
      ['D#5', 1],
      ['E5', 1],
      ['B4', 1],
      ['D5', 1],
      ['C5', 1],
    ],
    'rh'
  );
  b.barWithBass(
    [
      ['A4', 2],
      ['C4', 1],
      ['E4', 1],
      ['A4', 1],
    ],
    [
      [0, 'A2', 3],
      [1, 'E3', 2],
      [2, 'A3', 2],
    ]
  );
  b.barWithBass(
    [
      ['B4', 2],
      ['E4', 1],
      ['C5', 1],
      ['B4', 1],
    ],
    [
      [0, 'E2', 3],
      [1, 'E3', 2],
      [2, 'G#3', 2],
    ]
  );
  b.barWithBass(
    [['A4', 4]],
    [
      [0, 'A2', 4],
      [0, 'E3', 4],
      [0, 'A3', 4],
    ]
  );

  const built = b.finish();
  return {
    id: 'fur-elise',
    title: 'Fur Elise',
    shortTitle: 'FUR ELISE',
    subtitle: 'Am · ~126 BPM',
    notes: built.notes,
    duration: built.duration,
  };
}

function buildTurca(): SongDef {
  // A minor, ~136 BPM (16th-note step = 0.215s -> crisp Turkish March)
  const b = new SongBuilder(0.215);

  const addThemeA = () => {
    // B4 A4 G#4 A4 C5
    b.barWithBass(
      [
        ['B4', 1],
        ['A4', 1],
        ['G#4', 1],
        ['A4', 1],
        ['C5', 2],
      ],
      [
        [4, 'A3', 1],
        [5, 'E4', 1],
      ]
    );
    b.advance(2);

    // D5 C5 B4 C5 E5
    b.barWithBass(
      [
        ['D5', 1],
        ['C5', 1],
        ['B4', 1],
        ['C5', 1],
        ['E5', 2],
      ],
      [
        [4, 'A3', 1],
        [5, 'E4', 1],
      ]
    );
    b.advance(2);

    // F5 E5 D#5 E5 | B5 A5 G#5 A5 | B5 A5 G#5 A5 | C6
    b.barWithBass(
      [
        ['F5', 1],
        ['E5', 1],
        ['D#5', 1],
        ['E5', 1],
        ['B5', 1],
        ['A5', 1],
        ['G#5', 1],
        ['A5', 1],
        ['B5', 1],
        ['A5', 1],
        ['G#5', 1],
        ['A5', 1],
        ['C6', 3],
      ],
      [
        [4, 'A3', 1],
        [5, 'E4', 1],
        [8, 'A3', 1],
        [9, 'E4', 1],
        [12, 'A3', 1],
        [13, 'E4', 1],
      ]
    );
    b.advance(1);

    // A5 C6 | B5 A5 G5 A5 | B5 A5 G5 A5 | B5 A5 G5 F#5 | E5
    b.barWithBass(
      [
        ['A5', 2],
        ['C6', 2],
        ['B5', 1],
        ['A5', 1],
        ['G5', 1],
        ['A5', 1],
        ['B5', 1],
        ['A5', 1],
        ['G5', 1],
        ['A5', 1],
        ['B5', 1],
        ['A5', 1],
        ['G5', 1],
        ['F#5', 1],
        ['E5', 2],
      ],
      [
        [0, 'A3', 1],
        [2, 'E3', 1],
        [4, 'B3', 1],
        [7, 'E3', 1],
        [8, 'B3', 1],
        [11, 'E3', 1],
        [12, 'B3', 1],
        [16, 'E3', 2],
      ]
    );
    b.advance(2);
  };

  addThemeA();

  // C major second strain: E5 F5 G5 G5 | A5 G5 F5 E5 D5 | E5 F5 G5 G5 | A5 G5 F5 E5 D5
  for (let rep = 0; rep < 2; rep++) {
    b.barWithBass(
      [
        ['E5', 2],
        ['F5', 2],
        ['G5', 2],
        ['G5', 2],
        ['A5', 1],
        ['G5', 1],
        ['F5', 1],
        ['E5', 1],
        ['D5', 3],
      ],
      [
        [0, 'C3', 1],
        [2, 'G3', 1],
        [4, 'C3', 1],
        [6, 'G3', 1],
        [8, 'F3', 1],
        [10, 'C3', 1],
        [12, 'G3', 2],
      ]
    );
    b.advance(1);
  }

  // C5 D5 E5 E5 | F5 E5 D5 C5 B4 -> A4 finale!
  b.barWithBass(
    [
      ['C5', 2],
      ['D5', 2],
      ['E5', 2],
      ['E5', 2],
      ['F5', 1],
      ['E5', 1],
      ['D5', 1],
      ['C5', 1],
      ['B4', 3],
    ],
    [
      [0, 'A3', 1],
      [4, 'A3', 1],
      [8, 'D3', 1],
      [12, 'E3', 2],
    ]
  );
  b.advance(1);

  // Final Turkish March tag: B4 A4 G#4 A4 C5 -> D5 C5 B4 C5 E5 -> A5 A4
  b.barWithBass(
    [
      ['B4', 1],
      ['A4', 1],
      ['G#4', 1],
      ['A4', 1],
      ['C5', 2],
      ['D5', 1],
      ['C5', 1],
      ['B4', 1],
      ['C5', 1],
      ['E5', 2],
      ['A5', 2],
      ['A4', 3],
    ],
    [
      [4, 'A3', 1],
      [5, 'E4', 1],
      [10, 'A3', 1],
      [11, 'E4', 1],
      [12, 'A2', 3],
      [12, 'A3', 3],
      [14, 'A3', 3],
    ]
  );

  const built = b.finish();
  return {
    id: 'turca',
    title: 'Rondo Alla Turca',
    shortTitle: 'TURCA',
    subtitle: 'Am · ~136 BPM',
    notes: built.notes,
    duration: built.duration,
  };
}

const SONGS: SongDef[] = [buildMariage(), buildFurElise(), buildTurca()];
const SONG_MAP: Record<SongId, SongDef> = {
  mariage: SONGS[0],
  'fur-elise': SONGS[1],
  turca: SONGS[2],
};

function detectChordLabel(activeMidis: number[]): string {
  if (activeMidis.length === 0) return '';
  const uniqSorted = Array.from(new Set(activeMidis)).sort((a, b) => a - b);
  if (uniqSorted.length <= 2) {
    return uniqSorted.map(formatMidiName).join(' ');
  }
  const pcs = Array.from(new Set(uniqSorted.map((m) => ((m % 12) + 12) % 12)));
  if (pcs.length >= 3) {
    for (const rootPc of pcs) {
      const has = (off: number) => pcs.includes((rootPc + off) % 12);
      const rName = NOTE_NAMES[rootPc];
      if (has(4) && has(7) && has(11)) return `${rName} MAJ7`;
      if (has(4) && has(7) && has(10)) return `${rName}7`;
      if (has(3) && has(7) && has(10)) return `${rName} MIN7`;
      if (has(4) && has(7)) return `${rName} MAJ`;
      if (has(3) && has(7)) return `${rName} MIN`;
      if (has(3) && has(6)) return `${rName} DIM`;
      if (has(5) && has(7)) return `${rName} SUS4`;
    }
  }
  return uniqSorted.slice(0, 4).map(formatMidiName).join(' ');
}

const START_SONG_CARDS: RectBox[] = [
  { x: 14, y: 167, w: 114, h: 26 },
  { x: 135, y: 167, w: 114, h: 26 },
  { x: 256, y: 167, w: 114, h: 26 },
];

const START_MODE_PILLS: Array<{ mode: PlayMode; label: string; box: RectBox }> = [
  { mode: 'free-play', label: 'FREE PLAY', box: { x: 39, y: 197, w: 98, h: 15 } },
  { mode: 'play-along', label: 'PLAY-ALONG', box: { x: 143, y: 197, w: 98, h: 15 } },
  { mode: 'auto-demo', label: 'AUTO DEMO', box: { x: 247, y: 197, w: 98, h: 15 } },
];

const START_PLAY_BTN: RectBox = { x: 102, y: 216, w: 180, h: 19 };
const START_PIANO_HIT: RectBox = { x: 112, y: 50, w: 160, h: 108 };

const HUD_STAGE_BTN: RectBox = { x: 3, y: 2, w: 50, h: 14 };
const HUD_OCT_BTN: RectBox = { x: 310, y: 2, w: 33, h: 14 };
const HUD_PEDAL_BTN: RectBox = { x: 346, y: 2, w: 35, h: 14 };

const FINISH_REPLAY_BTN: RectBox = { x: 112, y: 88, w: 74, h: 16 };
const FINISH_STAGE_BTN: RectBox = { x: 198, y: 88, w: 74, h: 16 };

const factory: AnimFactory = (root, opts) => {
  const initialPlay =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('screen') === 'play';

  let screen: Screen = initialPlay ? 'play' : 'start';
  let mode: PlayMode = 'play-along';
  let songId: SongId = initialPlay ? 'fur-elise' : 'mariage';
  let octaveOffset = 0; // -1, 0, +1
  let soundEnabled = true;
  let sustainHeld = false;
  let animTime = 0;
  let destroyed = false;

  // Song playback & scoring state
  let songTime = initialPlay ? 1.6 : 0;
  let runtimeNotes: RuntimeNote[] = [];
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let perfectCount = 0;
  let goodCount = 0;
  let missCount = 0;
  let songFinished = false;

  // Keyboard / pointer / visual activity
  const kbHeldKeys = new Set<number>();
  let pointerDown = false;
  let pointerKeyIndex: number | null = null;
  const keyFlash = new Float32Array(25);
  const keyMidiSounding = new Map<number, number>(); // keyIndex -> midi pitch
  const autoKeyTimers = new Float32Array(25);
  const risingBars: RisingBar[] = [];
  const popups: HitPopup[] = [];
  const sparks: HitSpark[] = [];

  // Silhouette animation targets
  let targetLeanX = 0;
  let currentLeanX = 0;
  let leftHandLift = 0;
  let rightHandLift = 0;

  // Hover state
  let hoverTarget: string | null = null;

  // Web Audio state
  let audioCtx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  const activeVoices: ActiveVoice[] = [];

  function ensureAudio(): AudioContext | null {
    if (!soundEnabled) return null;
    try {
      if (!audioCtx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return null;
        audioCtx = new AudioCtor();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.55;
        masterGain.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch {
      return null;
    }
  }

  function releaseVoice(v: ActiveVoice, fadeSec: number): void {
    if (v.released) return;
    v.released = true;
    const ctx = audioCtx;
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      v.gain.gain.cancelScheduledValues(now);
      const cur = Math.max(0.0001, v.gain.gain.value);
      v.gain.gain.setValueAtTime(cur, now);
      v.gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      const stopAt = now + fadeSec + 0.02;
      v.osc1.stop(stopAt);
      v.osc2.stop(stopAt);
    } catch {
      // ignore stopped nodes
    }
  }

  function removeVoice(v: ActiveVoice): void {
    if (v.stopTimer !== null) {
      window.clearTimeout(v.stopTimer);
      v.stopTimer = null;
    }
    const idx = activeVoices.indexOf(v);
    if (idx !== -1) activeVoices.splice(idx, 1);
    try {
      v.osc1.disconnect();
      v.osc2.disconnect();
      v.filter.disconnect();
      v.gain.disconnect();
    } catch {
      // ignore disconnect errors
    }
  }

  function stopAllVoices(): void {
    for (const v of [...activeVoices]) {
      releaseVoice(v, 0.02);
      removeVoice(v);
    }
    keyMidiSounding.clear();
  }

  function spawnVoice(
    midiPitch: number,
    keyIndex: number | null,
    isAccomp: boolean,
    autoDuration?: number
  ): void {
    if (!soundEnabled) return;
    const ctx = audioCtx;
    if (!ctx || !masterGain || ctx.state !== 'running') return;
    try {
      while (activeVoices.length >= MAX_VOICES) {
        const oldest = activeVoices.shift();
        if (oldest) {
          releaseVoice(oldest, 0.02);
          removeVoice(oldest);
        }
      }

      const now = ctx.currentTime;
      const freq = 440 * Math.pow(2, (midiPitch - 69) / 12);
      const peak = isAccomp ? 0.085 : 0.16;

      const osc1 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, now);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(freq * 2, now);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.28, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.min(3000, Math.max(1600, freq * 3.8)), now);
      filter.frequency.exponentialRampToValueAtTime(1200, now + 1.4);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.008);
      const decayTime = sustainHeld ? 3.2 : 2.1;
      env.gain.exponentialRampToValueAtTime(0.0015, now + decayTime);

      osc1.connect(filter);
      osc2.connect(harmGain);
      harmGain.connect(filter);
      filter.connect(env);
      env.connect(masterGain);

      osc1.start(now);
      osc2.start(now);

      const voice: ActiveVoice = {
        osc1,
        osc2,
        gain: env,
        filter,
        keyIndex,
        sustained: false,
        released: false,
        startedAt: now,
        stopTimer: null,
      };
      activeVoices.push(voice);

      osc1.onended = () => removeVoice(voice);

      if (autoDuration !== undefined) {
        const holdMs = Math.max(60, Math.round(autoDuration * 1000));
        voice.stopTimer = window.setTimeout(() => {
          voice.stopTimer = null;
          if (sustainHeld) {
            voice.sustained = true;
          } else {
            releaseVoice(voice, 0.16);
          }
        }, holdMs);
      } else {
        // Safety ceiling so held voices never leak indefinitely
        voice.stopTimer = window.setTimeout(() => {
          voice.stopTimer = null;
          releaseVoice(voice, 0.2);
        }, 4200);
      }
    } catch {
      // Web Audio safe fallback
    }
  }

  function releaseKeyVoices(keyIndex: number): void {
    for (const v of activeVoices) {
      if (v.keyIndex === keyIndex && !v.released) {
        if (sustainHeld) {
          v.sustained = true;
        } else {
          releaseVoice(v, 0.14);
        }
      }
    }
  }

  function releaseSustainedVoices(): void {
    for (const v of activeVoices) {
      if (v.sustained && !v.released) {
        releaseVoice(v, 0.18);
      }
    }
  }

  function isKeyPhysicallyDown(keyIndex: number): boolean {
    return kbHeldKeys.has(keyIndex) || pointerKeyIndex === keyIndex;
  }

  function resetSongState(seedTime = 0): void {
    const song = SONG_MAP[songId];
    songTime = seedTime;
    songFinished = false;
    score = 0;
    combo = 0;
    maxCombo = 0;
    perfectCount = 0;
    goodCount = 0;
    missCount = 0;
    popups.length = 0;
    sparks.length = 0;
    risingBars.length = 0;
    autoKeyTimers.fill(0);
    keyFlash.fill(0);
    runtimeNotes = song.notes.map((note) => ({
      note,
      status: note.time < seedTime - GOOD_WIN ? 'missed' : 'pending',
      autoTriggered: note.time <= seedTime,
    }));
  }

  function addHitSparks(keyIndex: number, color: string): void {
    const k = PIANO_KEYS[keyIndex];
    const cx = k.x + k.w / 2;
    keyFlash[keyIndex] = 1;
    if (opts.reducedMotion) return;
    for (let i = 0; i < 4; i++) {
      const ang = -Math.PI * 0.85 + (i / 3) * Math.PI * 0.7;
      const spd = 22 + (i % 2) * 16;
      sparks.push({
        x: cx,
        y: HIT_Y - 1,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        life: 0.35,
      });
    }
  }

  function pushPopup(text: string, keyIndex: number, color: string): void {
    const k = PIANO_KEYS[keyIndex];
    const clampedX = Math.max(34, Math.min(LOW_W - 34, k.x + k.w / 2));
    popups.push({
      text,
      x: clampedX,
      y: HIT_Y - 12,
      color,
      age: 0,
    });
    if (popups.length > 6) popups.shift();
  }

  function updatePianistReaction(keyIndex: number): void {
    const norm = (keyIndex - 12) / 12; // -1..+1
    targetLeanX = norm * 9;
    if (keyIndex < 12) leftHandLift = 1;
    else rightHandLift = 1;
  }

  function judgePlayAlongHit(keyIndex: number): boolean {
    let best: RuntimeNote | null = null;
    let bestAbs = Infinity;
    for (const rn of runtimeNotes) {
      if (rn.status !== 'pending' || rn.note.accompanimentOnly) continue;
      if (rn.note.midi - 60 !== keyIndex) continue;
      const diff = Math.abs(songTime - rn.note.time);
      if (diff <= GOOD_WIN && diff < bestAbs) {
        bestAbs = diff;
        best = rn;
      }
    }
    if (!best) return false;

    best.status = 'hit';
    combo++;
    if (combo > maxCombo) maxCombo = combo;
    if (bestAbs <= PERFECT_WIN) {
      perfectCount++;
      score += 100 + Math.min(100, combo * 5);
      pushPopup('PERFECT', keyIndex, P.yellow);
      addHitSparks(keyIndex, P.lime);
    } else {
      goodCount++;
      score += 50 + Math.min(50, combo * 2);
      pushPopup('GOOD', keyIndex, P.blue);
      addHitSparks(keyIndex, P.blue);
    }
    return true;
  }

  function noteOn(keyIndex: number): void {
    if (keyIndex < 0 || keyIndex >= 25) return;
    ensureAudio();
    const k = PIANO_KEYS[keyIndex];
    const effectiveMidi =
      mode === 'play-along' ? k.baseMidi : k.baseMidi + octaveOffset * 12;

    keyMidiSounding.set(keyIndex, effectiveMidi);
    keyFlash[keyIndex] = 1;
    updatePianistReaction(keyIndex);
    spawnVoice(effectiveMidi, keyIndex, false);

    if (screen === 'play') {
      if (mode === 'free-play') {
        risingBars.push({
          keyIndex,
          yBottom: HIT_Y,
          yTop: HIT_Y - 2,
          held: true,
          isSharp: k.isSharp,
        });
        addHitSparks(keyIndex, k.isSharp ? P.pink : P.lime);
      } else if (mode === 'play-along') {
        const hit = judgePlayAlongHit(keyIndex);
        if (!hit) {
          addHitSparks(keyIndex, k.isSharp ? P.pink : P.blue);
        }
      }
    }
  }

  function noteOff(keyIndex: number): void {
    if (keyIndex < 0 || keyIndex >= 25) return;
    if (isKeyPhysicallyDown(keyIndex)) return;
    keyMidiSounding.delete(keyIndex);
    releaseKeyVoices(keyIndex);
    for (const bar of risingBars) {
      if (bar.keyIndex === keyIndex && bar.held) {
        bar.held = false;
      }
    }
  }

  function releaseAllHeldKeys(): void {
    const held = new Set<number>([...kbHeldKeys]);
    if (pointerKeyIndex !== null) held.add(pointerKeyIndex);
    kbHeldKeys.clear();
    pointerDown = false;
    pointerKeyIndex = null;
    for (const idx of held) {
      noteOff(idx);
    }
    if (sustainHeld) {
      sustainHeld = false;
      releaseSustainedVoices();
    }
  }

  function syncControlsUI(): void {
    controls.setLabel('screen', screen === 'start' ? 'PLAY' : 'STAGE');
    controls.setActive('screen', screen === 'play');
    controls.setValue('mode', mode);
    controls.setValue('song', songId);
    controls.setValue('sound', soundEnabled);
  }

  function enterPlayScreen(): void {
    ensureAudio();
    releaseAllHeldKeys();
    stopAllVoices();
    screen = 'play';
    resetSongState(0);
    syncControlsUI();
    stage.renderNow();
  }

  function enterStartScreen(): void {
    releaseAllHeldKeys();
    stopAllVoices();
    screen = 'start';
    resetSongState(0);
    syncControlsUI();
    stage.renderNow();
  }

  function setMode(nextMode: PlayMode): void {
    if (mode === nextMode) return;
    releaseAllHeldKeys();
    stopAllVoices();
    mode = nextMode;
    resetSongState(0);
    syncControlsUI();
    stage.renderNow();
  }

  function setSong(nextSong: SongId): void {
    if (songId === nextSong) return;
    stopAllVoices();
    songId = nextSong;
    resetSongState(0);
    syncControlsUI();
    stage.renderNow();
  }

  function shiftOctave(delta: number): void {
    const next = Math.max(-1, Math.min(1, octaveOffset + delta));
    if (next === octaveOffset) return;
    octaveOffset = next;
    stage.renderNow();
  }

  function resetCurrent(): void {
    releaseAllHeldKeys();
    stopAllVoices();
    resetSongState(0);
    stage.renderNow();
  }

  // Controls bar
  const controls = makeControls(root, [
    {
      type: 'button',
      id: 'screen',
      label: screen === 'start' ? 'PLAY' : 'STAGE',
      active: screen === 'play',
      onClick: () => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        if (screen === 'start') enterPlayScreen();
        else enterStartScreen();
      },
    },
    {
      type: 'select',
      id: 'mode',
      label: 'MODE',
      options: [
        { value: 'free-play', label: 'Free Play' },
        { value: 'play-along', label: 'Play-Along' },
        { value: 'auto-demo', label: 'Auto Demo' },
      ],
      value: mode,
      onChange: (val) => {
        ensureAudio();
        setMode(val as PlayMode);
      },
    },
    {
      type: 'select',
      id: 'song',
      label: 'SONG',
      options: SONGS.map((s) => ({ value: s.id, label: s.title })),
      value: songId,
      onChange: (val) => {
        ensureAudio();
        setSong(val as SongId);
      },
    },
    {
      type: 'button',
      id: 'oct-down',
      label: 'OCT -',
      onClick: () => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        shiftOctave(-1);
      },
    },
    {
      type: 'button',
      id: 'oct-up',
      label: 'OCT +',
      onClick: () => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        shiftOctave(1);
      },
    },
    {
      type: 'toggle',
      id: 'sound',
      label: 'SOUND',
      value: soundEnabled,
      onChange: (val) => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        soundEnabled = val;
        if (soundEnabled) ensureAudio();
        else stopAllVoices();
        stage.renderNow();
      },
    },
    {
      type: 'button',
      id: 'reset',
      label: 'RESET',
      onClick: () => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        resetCurrent();
      },
    },
  ]);

  // Initialize song state cleanly (seeded at 1.6 if ?screen=play)
  resetSongState(initialPlay ? 1.6 : 0);

  function update(dt: number): void {
    animTime += dt;

    // Smooth decay of flashes, sparks, popups, silhouette lean
    for (let i = 0; i < 25; i++) {
      if (keyFlash[i] > 0) keyFlash[i] = Math.max(0, keyFlash[i] - dt * 3.2);
      if (autoKeyTimers[i] > 0) autoKeyTimers[i] = Math.max(0, autoKeyTimers[i] - dt);
    }

    currentLeanX += (targetLeanX - currentLeanX) * Math.min(1, dt * 8);
    targetLeanX *= Math.max(0, 1 - dt * 1.8);
    leftHandLift = Math.max(0, leftHandLift - dt * 3.5);
    rightHandLift = Math.max(0, rightHandLift - dt * 3.5);

    for (let i = popups.length - 1; i >= 0; i--) {
      popups[i].age += dt;
      popups[i].y -= dt * 18;
      if (popups[i].age > 0.65) popups.splice(i, 1);
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.life -= dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 45 * dt;
      if (sp.life <= 0) sparks.splice(i, 1);
    }

    if (screen !== 'play') return;

    if (mode === 'free-play') {
      const riseSpeed = 72;
      for (let i = risingBars.length - 1; i >= 0; i--) {
        const b = risingBars[i];
        b.yTop -= riseSpeed * dt;
        if (!b.held) {
          b.yBottom -= riseSpeed * dt;
        }
        if (b.yBottom < ROLL_TOP - 4) {
          risingBars.splice(i, 1);
        }
      }
      return;
    }

    const song = SONG_MAP[songId];
    if (songFinished) {
      if (mode === 'auto-demo') {
        resetSongState(0);
      }
      return;
    }

    songTime += dt;

    for (const rn of runtimeNotes) {
      const n = rn.note;
      if (mode === 'play-along') {
        if (!n.accompanimentOnly && rn.status === 'pending' && songTime - n.time > GOOD_WIN) {
          rn.status = 'missed';
          combo = 0;
          missCount++;
          pushPopup('MISS', n.midi - 60, P.red);
        }
        if (n.accompanimentOnly && !rn.autoTriggered && songTime >= n.time) {
          rn.autoTriggered = true;
          spawnVoice(n.midi, null, true, n.dur);
        }
      } else if (mode === 'auto-demo') {
        if (!rn.autoTriggered && songTime >= n.time) {
          rn.autoTriggered = true;
          rn.status = 'hit';
          spawnVoice(n.midi, null, Boolean(n.accompanimentOnly), n.dur);
          if (!n.accompanimentOnly && n.midi >= 60 && n.midi <= 84) {
            const kIdx = n.midi - 60;
            autoKeyTimers[kIdx] = Math.min(0.35, Math.max(0.12, n.dur * 0.9));
            addHitSparks(kIdx, PIANO_KEYS[kIdx].isSharp ? P.yellow : P.lime);
            updatePianistReaction(kIdx);
          }
        }
      }
    }

    if (songTime > song.duration + 0.9) {
      songFinished = true;
    }
  }

  function drawStartScreen(pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D): void {
    const sway = opts.reducedMotion ? 0 : Math.sin(animTime * 1.4);
    const shimmer = opts.reducedMotion ? 0 : Math.sin(animTime * 2.6);

    // 1. Dark backstage backdrop
    rect(pxCtx, 0, 0, LOW_W, LOW_H, P.black);
    for (let x = 56; x < 328; x += 16) {
      rect(pxCtx, x, 14, 1, 114, P.navy);
    }

    // 2. Warm overhead spotlight cone
    for (let y = 14; y < 164; y++) {
      const t = (y - 14) / 150;
      const halfOuter = Math.round(16 + t * 88);
      const halfInner = Math.round(8 + t * 44);
      const cx = 192;
      if ((y & 1) === 0) {
        rect(pxCtx, cx - halfOuter, y, halfOuter * 2, 1, P.navy);
      }
      if (((y + (shimmer > 0 ? 0 : 1)) & 3) === 0) {
        for (let x = cx - halfOuter; x < cx + halfOuter; x += 4) {
          px(pxCtx, x, y, P.orange);
        }
      }
      if ((y & 1) === 1) {
        for (let x = cx - halfInner; x < cx + halfInner; x += 4) {
          px(pxCtx, x, y, P.yellow);
        }
      }
    }

    // 3. Wooden stage floor (y: 124..165)
    rect(pxCtx, 0, 124, LOW_W, 42, P.brown);
    for (let py = 128; py < 165; py += 7) {
      rect(pxCtx, 0, py, LOW_W, 1, P.dgray);
    }
    for (let i = -4; i <= 4; i++) {
      line(pxCtx, 192 + i * 26, 124, 192 + i * 44, 164, P.black);
    }
    // Warm spotlight pool on stage floor
    for (let dy = -12; dy <= 12; dy++) {
      const span = Math.floor(Math.sqrt(1 - (dy * dy) / 156) * 76);
      dither(pxCtx, 192 - span, 145 + dy, span * 2, 1, P.orange, 0.25);
      const inner = Math.floor(span * 0.55);
      dither(pxCtx, 192 - inner, 145 + dy, inner * 2, 1, P.yellow, 0.25);
    }

    // 4. Grand Piano (behind the pianist, centered x=192)
    // Piano legs & pedal lyre
    rect(pxCtx, 122, 120, 7, 29, P.black);
    rect(pxCtx, 123, 120, 2, 29, P.navy);
    rect(pxCtx, 255, 120, 7, 29, P.black);
    rect(pxCtx, 256, 120, 2, 29, P.navy);
    // Pedal lyre
    rect(pxCtx, 187, 122, 10, 24, P.black);
    rect(pxCtx, 189, 124, 1, 20, P.dgray);
    rect(pxCtx, 194, 124, 1, 20, P.dgray);
    // 3 brass pedals
    rect(pxCtx, 187, 146, 2, 3, P.yellow);
    rect(pxCtx, 191, 146, 2, 3, P.orange);
    rect(pxCtx, 195, 146, 2, 3, P.yellow);

    // Soundboard & open grand piano interior
    for (let i = 0; i <= 26; i++) {
      const yTop = 78 - Math.round(i * 0.9);
      const yBot = 86;
      const xPos = 132 + i * 5;
      if (yTop < yBot) {
        rect(pxCtx, xPos, yTop, 5, yBot - yTop, P.brown);
        if ((i & 1) === 0) {
          rect(pxCtx, xPos + 2, yTop + 4, 1, yBot - yTop - 5, P.orange);
        }
      }
    }
    // Harp treble strings glinting inside
    for (let sx = 148; sx <= 246; sx += 6) {
      line(pxCtx, sx, 84, sx + 12, 62, P.yellow);
    }

    // Open black lid (hinged left, propped high right)
    for (let i = 0; i <= 140; i++) {
      const lx = 122 + i;
      const ly = Math.round(78 - i * 0.21);
      rect(pxCtx, lx, ly, 1, 6, P.black);
      px(pxCtx, lx, ly, P.navy);
      px(pxCtx, lx, ly + 1, P.lavender);
    }
    // Brass prop stick
    line(pxCtx, 244, 86, 256, 54, P.orange);
    line(pxCtx, 245, 86, 257, 54, P.yellow);

    // Grand piano main case & curved rim
    rect(pxCtx, 114, 84, 156, 37, P.black);
    rect(pxCtx, 118, 76, 86, 12, P.black);
    rect(pxCtx, 114, 84, 156, 2, P.navy);
    rect(pxCtx, 114, 119, 156, 2, P.navy);
    rect(pxCtx, 115, 86, 3, 33, P.navy);
    rect(pxCtx, 266, 86, 3, 33, P.navy);
    // Red felt keybed trim & mini keyboard visible past pianist shoulders
    rect(pxCtx, 124, 108, 136, 2, P.red);
    rect(pxCtx, 124, 110, 136, 6, P.white);
    for (let kx = 127; kx < 257; kx += 4) {
      if (((kx - 127) / 4) % 7 !== 2 && ((kx - 127) / 4) % 7 !== 6) {
        rect(pxCtx, kx, 110, 2, 3, P.black);
      }
    }

    // Illuminated sheet music stand & twin music pages
    rect(pxCtx, 168, 82, 48, 25, P.black);
    rect(pxCtx, 170, 83, 21, 22, P.white);
    rect(pxCtx, 193, 83, 21, 22, P.peach);
    for (let sy = 87; sy <= 100; sy += 4) {
      rect(pxCtx, 172, sy, 16, 1, P.dgray);
      rect(pxCtx, 195, sy, 16, 1, P.dgray);
    }
    // Warm music-stand lamp
    rect(pxCtx, 184, 78, 16, 3, P.orange);
    rect(pxCtx, 186, 79, 12, 2, P.yellow);
    dither(pxCtx, 174, 81, 36, 5, P.yellow, 0.25);

    // 5. Back of Pianist in Formal Tuxedo Suit (centered x=192)
    const leanX = Math.round(sway * 1.0);
    const px0 = 192 + leanX;

    // Bench & Legs
    rect(pxCtx, 168, 133, 48, 5, P.plum);
    rect(pxCtx, 168, 133, 48, 1, P.pink);
    rect(pxCtx, 170, 138, 44, 3, P.brown);
    rect(pxCtx, 171, 141, 4, 15, P.brown);
    rect(pxCtx, 209, 141, 4, 15, P.brown);
    // Trousers & black dress shoes near pedals
    rect(pxCtx, px0 - 11, 138, 8, 14, P.black);
    rect(pxCtx, px0 + 3, 138, 8, 14, P.black);
    rect(pxCtx, px0 - 12, 151, 9, 4, P.black);
    rect(pxCtx, px0 + 3, 151, 9, 4, P.black);
    px(pxCtx, px0 - 10, 152, P.navy);
    px(pxCtx, px0 + 5, 152, P.navy);

    // Tailored Black Tuxedo Coat & Coat-Tail Vent
    // Main torso & shoulders
    rect(pxCtx, px0 - 19, 100, 38, 9, P.black);
    rect(pxCtx, px0 - 17, 98, 34, 4, P.black);
    rect(pxCtx, px0 - 15, 109, 30, 15, P.black);
    // Tuxedo swallowtails / coat tails with crisp center vent
    rect(pxCtx, px0 - 14, 124, 13, 13, P.black);
    rect(pxCtx, px0 + 1, 124, 13, 13, P.black);
    rect(pxCtx, px0, 122, 1, 15, P.navy); // center coat-tail vent split
    // Navy lapel/shoulder sheen highlights
    rect(pxCtx, px0 - 18, 100, 6, 2, P.navy);
    rect(pxCtx, px0 + 12, 100, 6, 2, P.navy);
    rect(pxCtx, px0 - 14, 102, 2, 18, P.navy);
    rect(pxCtx, px0 + 12, 102, 2, 18, P.navy);
    rect(pxCtx, px0, 101, 1, 21, P.navy); // center back seam

    // Arms & white cuffs & hands hovering over keys
    rect(pxCtx, px0 - 25, 102, 7, 11, P.black);
    rect(pxCtx, px0 + 18, 102, 7, 11, P.black);
    rect(pxCtx, px0 - 25, 102, 2, 9, P.navy);
    rect(pxCtx, px0 + 23, 102, 2, 9, P.navy);
    rect(pxCtx, px0 - 26, 111, 4, 2, P.white); // left cuff
    rect(pxCtx, px0 + 22, 111, 4, 2, P.white); // right cuff
    rect(pxCtx, px0 - 28, 110, 6, 4, P.peach); // left hand
    rect(pxCtx, px0 + 22, 110, 6, 4, P.peach); // right hand

    // Crisp white collar peeking at nape + neck
    rect(pxCtx, px0 - 5, 95, 10, 4, P.peach);
    rect(pxCtx, px0 - 7, 97, 14, 3, P.white);
    px(pxCtx, px0 - 7, 99, P.lgray);
    px(pxCtx, px0 + 6, 99, P.lgray);

    // Back of Head, Neat Dark Hair & Subtle Black Glasses Temple Detail
    pixelCircle(pxCtx, px0, 88, 9, P.black, true);
    // Subtle hair sheen in P.navy
    rect(pxCtx, px0 - 5, 81, 10, 2, P.navy);
    rect(pxCtx, px0 - 7, 83, 3, 2, P.navy);
    rect(pxCtx, px0 + 4, 83, 3, 2, P.navy);
    // Subtle ears & glasses temples at sides of head
    rect(pxCtx, px0 - 10, 88, 2, 3, P.peach);
    rect(pxCtx, px0 + 8, 88, 2, 3, P.peach);
    rect(pxCtx, px0 - 11, 87, 3, 1, P.black); // left glasses temple
    rect(pxCtx, px0 + 8, 87, 3, 1, P.black); // right glasses temple
    px(pxCtx, px0 - 10, 87, P.lgray); // tiny metallic hinge glints
    px(pxCtx, px0 + 9, 87, P.lgray);

    // 6. Left & Right Velvet Stage Curtains (drawn framing the stage)
    const curtainShift = Math.round(sway * 1.2);
    for (let y = 14; y < 165; y++) {
      const pinch = Math.exp(-Math.pow((y - 108) / 24, 2)) * 12;
      const wL = Math.round(52 - pinch + (y > 108 ? (y - 108) * 0.12 : 0) + curtainShift);
      const wR = Math.round(52 - pinch + (y > 108 ? (y - 108) * 0.12 : 0) - curtainShift);
      rect(pxCtx, 0, y, wL, 1, P.plum);
      rect(pxCtx, LOW_W - wR, y, wR, 1, P.plum);
      for (let fx = 6; fx < wL - 3; fx += 10) {
        rect(pxCtx, fx, y, 4, 1, P.red);
        px(pxCtx, fx + 6, y, P.black);
      }
      for (let fx = LOW_W - wR + 4; fx < LOW_W - 4; fx += 10) {
        rect(pxCtx, fx, y, 4, 1, P.red);
        px(pxCtx, fx - 2, y, P.black);
      }
      px(pxCtx, wL - 1, y, P.black);
      px(pxCtx, LOW_W - wR, y, P.black);
    }
    // Golden curtain tiebacks
    rect(pxCtx, 0, 107, 42 + curtainShift, 3, P.orange);
    rect(pxCtx, 0, 108, 40 + curtainShift, 1, P.yellow);
    rect(pxCtx, LOW_W - (42 - curtainShift), 107, 42 - curtainShift, 3, P.orange);
    rect(pxCtx, LOW_W - (40 - curtainShift), 108, 40 - curtainShift, 1, P.yellow);

    // Top theater valance & gold fringe
    rect(pxCtx, 0, 0, LOW_W, 14, P.plum);
    for (let x = 0; x < LOW_W; x += 12) {
      rect(pxCtx, x + 2, 2, 5, 10, P.red);
    }
    rect(pxCtx, 0, 14, LOW_W, 2, P.orange);
    for (let x = 2; x < LOW_W; x += 4) {
      px(pxCtx, x, 15, P.yellow);
    }

    // 7. Start Title Overlay
    rect(pxCtx, 62, 18, 260, 26, P.black);
    outlineRect(pxCtx, 62, 18, 260, 26, P.orange);
    label(hiCtx, 'GRAND PIANO RECITAL', 193, 22, 8, P.black, 'PS2P', 'center', 'top');
    label(hiCtx, 'GRAND PIANO RECITAL', 192, 21, 8, P.yellow, 'PS2P', 'center', 'top');
    label(
      hiCtx,
      'SELECT PIECE & MODE · CLICK PIANO OR ENTER',
      192,
      33,
      7,
      P.peach,
      'VT323',
      'center',
      'top'
    );

    if (hoverTarget === 'piano') {
      outlineRect(pxCtx, 113, 76, 158, 72, P.yellow);
      label(hiCtx, 'CLICK TO SIT & PLAY', 192, 65, 7, P.yellow, 'VT323', 'center', 'top');
    }

    // 8. Clean On-Canvas Start UI Tray (y: 165..239)
    rect(pxCtx, 0, 164, LOW_W, 76, P.black);
    rect(pxCtx, 0, 164, LOW_W, 1, P.orange);

    // Song cards
    for (let i = 0; i < SONGS.length; i++) {
      const s = SONGS[i];
      const box = START_SONG_CARDS[i];
      const isSelected = songId === s.id;
      const isHovered = hoverTarget === `song-${i}`;
      rect(pxCtx, box.x, box.y, box.w, box.h, isSelected ? P.navy : P.black);
      outlineRect(
        pxCtx,
        box.x,
        box.y,
        box.w,
        box.h,
        isSelected ? P.yellow : isHovered ? P.lavender : P.dgray
      );
      if (isSelected) {
        rect(pxCtx, box.x + 2, box.y + 2, 3, box.h - 4, P.yellow);
      }
      label(
        hiCtx,
        `${i + 1}. ${s.title}`,
        box.x + 8,
        box.y + 4,
        7,
        isSelected ? P.yellow : P.white,
        'VT323',
        'left',
        'top'
      );
      label(
        hiCtx,
        s.subtitle,
        box.x + 8,
        box.y + 15,
        6,
        isSelected ? P.peach : P.lgray,
        'VT323',
        'left',
        'top'
      );
    }

    // Mode pills
    for (const pill of START_MODE_PILLS) {
      const isSel = mode === pill.mode;
      const isHov = hoverTarget === `mode-${pill.mode}`;
      rect(
        pxCtx,
        pill.box.x,
        pill.box.y,
        pill.box.w,
        pill.box.h,
        isSel ? P.blue : isHov ? P.navy : P.black
      );
      outlineRect(
        pxCtx,
        pill.box.x,
        pill.box.y,
        pill.box.w,
        pill.box.h,
        isSel ? P.white : isHov ? P.lavender : P.dgray
      );
      label(
        hiCtx,
        pill.label,
        pill.box.x + pill.box.w / 2,
        pill.box.y + 3,
        7,
        isSel ? P.black : P.white,
        'VT323',
        'center',
        'top'
      );
    }

    // Prominent [ SIT DOWN & PLAY ] button
    const playHov = hoverTarget === 'start-play';
    rect(
      pxCtx,
      START_PLAY_BTN.x,
      START_PLAY_BTN.y,
      START_PLAY_BTN.w,
      START_PLAY_BTN.h,
      playHov ? P.yellow : P.lime
    );
    rect(
      pxCtx,
      START_PLAY_BTN.x + 1,
      START_PLAY_BTN.y + START_PLAY_BTN.h - 3,
      START_PLAY_BTN.w - 2,
      2,
      playHov ? P.orange : P.green
    );
    outlineRect(
      pxCtx,
      START_PLAY_BTN.x,
      START_PLAY_BTN.y,
      START_PLAY_BTN.w,
      START_PLAY_BTN.h,
      P.white
    );
    label(
      hiCtx,
      '[ SIT DOWN & PLAY ]',
      START_PLAY_BTN.x + START_PLAY_BTN.w / 2,
      START_PLAY_BTN.y + 6,
      7,
      P.black,
      'PS2P',
      'center',
      'top'
    );
  }

  function drawSilhouetteBehindRoll(pxCtx: CanvasRenderingContext2D): void {
    const idleSway = opts.reducedMotion ? 0 : Math.sin(animTime * 1.1) * 1.2;
    const cx = Math.round(192 + currentLeanX + idleSway);

    // Translucent dark-silhouette pianist drawn via PICO-8 dither
    const drawSilRect = (x: number, y: number, w: number, h: number, hi = false) => {
      dither(pxCtx, x, y, w, h, hi ? P.lavender : P.navy, hi ? 0.25 : 0.5);
    };

    // Head & glasses temples
    for (let dy = -11; dy <= 11; dy++) {
      const span = Math.floor(Math.sqrt(121 - dy * dy));
      drawSilRect(cx - span, 44 + dy, span * 2, 1, dy < -6);
    }
    drawSilRect(cx - 14, 43, 3, 2, true);
    drawSilRect(cx + 11, 43, 3, 2, true);
    // Collar line
    drawSilRect(cx - 9, 57, 18, 4, true);

    // Suit shoulders & torso
    drawSilRect(cx - 32, 62, 64, 16, false);
    drawSilRect(cx - 26, 78, 52, 34, false);
    drawSilRect(cx - 24, 112, 23, 18, false);
    drawSilRect(cx + 1, 112, 23, 18, false); // center coat vent silhouette
    drawSilRect(cx - 31, 62, 10, 3, true);
    drawSilRect(cx + 21, 62, 10, 3, true);

    // Arms shifting subtly with bass / treble strikes
    const lShift = Math.round(leftHandLift * 6);
    const rShift = Math.round(rightHandLift * 6);
    drawSilRect(cx - 46 - lShift, 70 - Math.round(leftHandLift * 4), 14, 34, false);
    drawSilRect(cx + 32 + rShift, 70 - Math.round(rightHandLift * 4), 14, 34, false);
  }

  function drawPlayScreen(pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D): void {
    const song = SONG_MAP[songId];

    // 1. Top HUD (y: 0..17)
    rect(pxCtx, 0, 0, LOW_W, 18, P.black);
    rect(pxCtx, 0, 17, LOW_W, 1, P.navy);

    // [< STAGE] pill
    const stageHov = hoverTarget === 'hud-stage';
    rect(
      pxCtx,
      HUD_STAGE_BTN.x,
      HUD_STAGE_BTN.y,
      HUD_STAGE_BTN.w,
      HUD_STAGE_BTN.h,
      stageHov ? P.lavender : P.navy
    );
    outlineRect(
      pxCtx,
      HUD_STAGE_BTN.x,
      HUD_STAGE_BTN.y,
      HUD_STAGE_BTN.w,
      HUD_STAGE_BTN.h,
      stageHov ? P.white : P.lgray
    );
    label(
      hiCtx,
      '< STAGE',
      HUD_STAGE_BTN.x + HUD_STAGE_BTN.w / 2,
      HUD_STAGE_BTN.y + 3,
      7,
      stageHov ? P.black : P.white,
      'VT323',
      'center',
      'top'
    );

    // Title & active song/mode
    label(hiCtx, 'PIANO', 57, 4, 7, P.yellow, 'VT323', 'left', 'top');
    const modeTag =
      mode === 'free-play'
        ? 'FREE PLAY'
        : mode === 'auto-demo'
        ? `${song.shortTitle}·AUTO`
        : `${song.shortTitle}·PLAY`;
    label(hiCtx, modeTag, 88, 4, 7, P.blue, 'VT323', 'left', 'top');

    // Middle-right metrics or active notes
    if (mode === 'play-along') {
      const judged = perfectCount + goodCount + missCount;
      const acc =
        judged === 0 ? 100 : Math.round(((perfectCount + goodCount * 0.75) / judged) * 100);
      label(hiCtx, `SCR:${score}`, 178, 4, 7, P.white, 'VT323', 'left', 'top');
      label(hiCtx, `x${combo}`, 232, 4, 7, combo > 4 ? P.lime : P.peach, 'VT323', 'left', 'top');
      label(hiCtx, `${acc}%`, 268, 4, 7, acc >= 90 ? P.lime : P.yellow, 'VT323', 'left', 'top');
    } else if (mode === 'auto-demo') {
      const pct = Math.min(100, Math.max(0, Math.round((songTime / song.duration) * 100)));
      label(hiCtx, `DEMO ${pct}%`, 196, 4, 7, P.lime, 'VT323', 'left', 'top');
    } else {
      const activeNames = Array.from(keyMidiSounding.values())
        .slice(0, 4)
        .map(formatMidiName)
        .join(' ');
      label(
        hiCtx,
        activeNames || 'FREE KEYS',
        180,
        4,
        7,
        activeNames ? P.lime : P.lgray,
        'VT323',
        'left',
        'top'
      );
    }

    // OCT badge
    const octStr = octaveOffset === 0 ? 'OCT+0' : octaveOffset > 0 ? 'OCT+1' : 'OCT-1';
    const octHov = hoverTarget === 'hud-oct';
    rect(pxCtx, HUD_OCT_BTN.x, HUD_OCT_BTN.y, HUD_OCT_BTN.w, HUD_OCT_BTN.h, P.navy);
    outlineRect(
      pxCtx,
      HUD_OCT_BTN.x,
      HUD_OCT_BTN.y,
      HUD_OCT_BTN.w,
      HUD_OCT_BTN.h,
      octHov ? P.yellow : P.blue
    );
    label(
      hiCtx,
      octStr,
      HUD_OCT_BTN.x + HUD_OCT_BTN.w / 2,
      HUD_OCT_BTN.y + 3,
      7,
      octaveOffset === 0 ? P.white : P.yellow,
      'VT323',
      'center',
      'top'
    );

    // PEDAL badge
    rect(
      pxCtx,
      HUD_PEDAL_BTN.x,
      HUD_PEDAL_BTN.y,
      HUD_PEDAL_BTN.w,
      HUD_PEDAL_BTN.h,
      sustainHeld ? P.lime : P.black
    );
    outlineRect(
      pxCtx,
      HUD_PEDAL_BTN.x,
      HUD_PEDAL_BTN.y,
      HUD_PEDAL_BTN.w,
      HUD_PEDAL_BTN.h,
      sustainHeld ? P.white : P.dgray
    );
    label(
      hiCtx,
      'PEDAL',
      HUD_PEDAL_BTN.x + HUD_PEDAL_BTN.w / 2,
      HUD_PEDAL_BTN.y + 3,
      7,
      sustainHeld ? P.black : P.lgray,
      'VT323',
      'center',
      'top'
    );

    // 2. Upper Stage & 25-Key Piano Roll (y: 18..133)
    rect(pxCtx, 0, ROLL_TOP, LOW_W, KB_TOP - ROLL_TOP, P.black);
    // Side stage cheeks framing the 360px keyboard
    rect(pxCtx, 0, ROLL_TOP, KB_X, LOW_H - 14 - ROLL_TOP, P.plum);
    rect(pxCtx, KB_X + KB_W, ROLL_TOP, LOW_W - (KB_X + KB_W), LOW_H - 14 - ROLL_TOP, P.plum);
    rect(pxCtx, KB_X - 2, ROLL_TOP, 2, LOW_H - 14 - ROLL_TOP, P.brown);
    rect(pxCtx, KB_X + KB_W, ROLL_TOP, 2, LOW_H - 14 - ROLL_TOP, P.brown);

    // Dark concert vignette using pure PICO-8 dithering
    dither(pxCtx, 48, ROLL_TOP, 288, HIT_Y - ROLL_TOP, P.navy, 0.25);
    dither(pxCtx, 112, ROLL_TOP, 160, HIT_Y - ROLL_TOP, P.navy, 0.25);

    // Translucent dark-silhouette pianist behind the waterfall
    drawSilhouetteBehindRoll(pxCtx);

    // 25 aligned vertical lane guides
    for (let i = 0; i < WHITE_KEYS.length; i++) {
      const wk = WHITE_KEYS[i];
      const isOctaveLine = i === 0 || i === 7 || i === 14;
      if (isOctaveLine) {
        rect(pxCtx, wk.x, ROLL_TOP, 1, HIT_Y - ROLL_TOP, P.navy);
      } else {
        dither(pxCtx, wk.x, ROLL_TOP, 1, HIT_Y - ROLL_TOP, P.navy, 0.5);
      }
    }
    rect(pxCtx, KB_X + KB_W - 1, ROLL_TOP, 1, HIT_Y - ROLL_TOP, P.navy);

    // Subtle darker vertical bands for the 10 sharp lanes
    for (const bk of BLACK_KEYS) {
      dither(pxCtx, bk.x + 2, ROLL_TOP, bk.w - 4, HIT_Y - ROLL_TOP, P.black, 0.5);
    }

    // Active key column illumination
    for (let i = 0; i < 25; i++) {
      const isActive =
        isKeyPhysicallyDown(i) || autoKeyTimers[i] > 0 || keyFlash[i] > 0.25;
      if (!isActive) continue;
      const k = PIANO_KEYS[i];
      dither(
        pxCtx,
        k.laneX,
        ROLL_TOP,
        k.laneW,
        HIT_Y - ROLL_TOP,
        k.isSharp ? P.pink : P.blue,
        0.25
      );
    }

    // Draw notes (rising waterfall in free-play; descending lanes in play-along/auto-demo)
    const spanPx = HIT_Y - ROLL_TOP;
    const drawNoteBlock = (
      x: number,
      w: number,
      yTop: number,
      yBot: number,
      fill: string,
      cap: string
    ) => {
      const cyTop = Math.max(ROLL_TOP, Math.round(yTop));
      const cyBot = Math.min(HIT_Y + 2, Math.round(yBot));
      const h = cyBot - cyTop;
      if (h <= 0) return;
      rect(pxCtx, x, cyTop, w, h, fill);
      outlineRect(pxCtx, x, cyTop, w, h, P.black);
      if (h >= 3) {
        rect(pxCtx, x + 1, cyBot - 2, w - 2, 1, cap);
        rect(pxCtx, x + 1, cyTop + 1, 1, Math.max(1, h - 3), P.white);
      }
    };

    if (mode === 'free-play') {
      // Draw white bars first, then sharp bars on top
      for (const passSharp of [false, true]) {
        for (const b of risingBars) {
          if (b.isSharp !== passSharp) continue;
          const k = PIANO_KEYS[b.keyIndex];
          const fill = passSharp ? P.pink : P.blue;
          const cap = passSharp ? P.yellow : P.lime;
          const cyTop = Math.max(ROLL_TOP, Math.round(b.yTop));
          const cyBot = Math.min(HIT_Y, Math.round(b.yBottom));
          if (cyBot <= cyTop) continue;
          rect(pxCtx, k.laneX, cyTop, k.laneW, cyBot - cyTop, fill);
          outlineRect(pxCtx, k.laneX, cyTop, k.laneW, cyBot - cyTop, P.black);
          rect(pxCtx, k.laneX + 1, cyTop + 1, k.laneW - 2, 2, cap);
        }
      }
    } else {
      // Descending notes: white lanes pass first, sharp lanes pass second
      for (const passSharp of [false, true]) {
        for (const rn of runtimeNotes) {
          const n = rn.note;
          if (n.accompanimentOnly || n.midi < 60 || n.midi > 84) continue;
          if (rn.status === 'hit' && mode === 'play-along') continue;
          const k = PIANO_KEYS[n.midi - 60];
          if (k.isSharp !== passSharp) continue;

          const headY = HIT_Y - ((n.time - songTime) / FALL_TIME) * spanPx;
          const lenPx = Math.max(7, Math.round((n.dur / FALL_TIME) * spanPx));
          const tailY = headY - lenPx;
          if (headY < ROLL_TOP || tailY > HIT_Y + 4) continue;

          let fill: string;
          let cap: string;
          if (rn.status === 'missed') {
            fill = P.dgray;
            cap = P.red;
          } else if (k.isSharp) {
            fill = n.hand === 'rh' ? P.yellow : P.pink;
            cap = P.white;
          } else {
            fill = n.hand === 'rh' ? P.lime : P.blue;
            cap = P.white;
          }
          drawNoteBlock(k.laneX, k.laneW, tailY, headY, fill, cap);
        }
      }
    }

    // Hit-judgment line at y = 131
    rect(pxCtx, KB_X, HIT_Y, KB_W, 1, P.lavender);
    for (let i = 0; i < 25; i++) {
      if (keyFlash[i] > 0.3) {
        const k = PIANO_KEYS[i];
        rect(pxCtx, k.laneX, HIT_Y, k.laneW, 1, P.white);
      }
    }
    // Red felt piano fallboard trim (y: 132..133)
    rect(pxCtx, KB_X, HIT_Y + 1, KB_W, 2, P.plum);
    rect(pxCtx, KB_X, HIT_Y + 2, KB_W, 1, P.red);

    // Hit sparks & judgment popups
    for (const sp of sparks) {
      rect(pxCtx, sp.x, sp.y, 2, 2, sp.color);
    }
    for (const pop of popups) {
      label(hiCtx, pop.text, pop.x, pop.y, 7, P.black, 'VT323', 'center', 'top');
      label(hiCtx, pop.text, pop.x - 1, pop.y - 1, 7, pop.color, 'VT323', 'center', 'top');
    }

    // Play-Along upcoming note cue markers on keys
    const cueKeys = new Set<number>();
    if (mode === 'play-along') {
      for (const rn of runtimeNotes) {
        if (rn.status !== 'pending' || rn.note.accompanimentOnly) continue;
        const dtNote = rn.note.time - songTime;
        if (dtNote >= -GOOD_WIN && dtNote <= 0.28) {
          cueKeys.add(rn.note.midi - 60);
        }
      }
    }

    // 3. Lower 2-Octave Playable Piano (y: 134..224, x: 12..372)
    // White keys first
    for (const wk of WHITE_KEYS) {
      const pressed = isKeyPhysicallyDown(wk.index) || autoKeyTimers[wk.index] > 0;
      const cued = cueKeys.has(wk.index);
      const yOff = pressed ? 2 : 0;
      const faceCol = pressed ? P.lime : cued ? P.peach : P.white;
      const lipCol = pressed ? P.green : P.lgray;

      rect(pxCtx, wk.x, KB_TOP, wk.w, WHITE_H, P.black);
      rect(pxCtx, wk.x + 1, KB_TOP + yOff, wk.w - 2, WHITE_H - 1 - yOff, faceCol);
      rect(pxCtx, wk.x + 1, KB_TOP + WHITE_H - 5, wk.w - 2, 4, lipCol);
      if (pressed) {
        rect(pxCtx, wk.x + 1, KB_TOP, wk.w - 2, 2, P.dgray);
      }
      if (cued && !pressed) {
        rect(pxCtx, wk.x + 8, KB_TOP + 3, 8, 3, P.orange);
      }

      // Keycap & note labels cleanly spaced below black keys (y >= 194)
      const shownOct =
        mode === 'play-along' ? wk.baseOctave : wk.baseOctave + octaveOffset;
      label(
        hiCtx,
        wk.keycap,
        wk.x + wk.w / 2,
        195 + yOff,
        8,
        pressed ? P.black : P.navy,
        'VT323',
        'center',
        'top'
      );
      label(
        hiCtx,
        `${wk.noteName}${shownOct}`,
        wk.x + wk.w / 2,
        209 + yOff,
        6,
        pressed ? P.black : P.dgray,
        'VT323',
        'center',
        'top'
      );
    }

    // Black keys on top
    for (const bk of BLACK_KEYS) {
      const pressed = isKeyPhysicallyDown(bk.index) || autoKeyTimers[bk.index] > 0;
      const cued = cueKeys.has(bk.index);
      const yOff = pressed ? 1 : 0;
      const bodyCol = pressed ? P.pink : cued ? P.plum : P.black;
      const bevelCol = pressed ? P.yellow : P.navy;

      rect(pxCtx, bk.x, KB_TOP, bk.w, BLACK_H, P.black);
      rect(pxCtx, bk.x + 1, KB_TOP + yOff, bk.w - 2, BLACK_H - 2 - yOff, bodyCol);
      rect(pxCtx, bk.x + 2, KB_TOP + 1 + yOff, bk.w - 4, 2, bevelCol);
      rect(
        pxCtx,
        bk.x + 1,
        KB_TOP + BLACK_H - 5,
        bk.w - 2,
        3,
        pressed ? P.red : P.dgray
      );

      label(
        hiCtx,
        bk.keycap,
        bk.x + bk.w / 2,
        162 + yOff,
        7,
        pressed ? P.black : P.white,
        'VT323',
        'center',
        'top'
      );
      label(
        hiCtx,
        bk.noteName,
        bk.x + bk.w / 2,
        173 + yOff,
        6,
        pressed ? P.black : cued ? P.yellow : P.lgray,
        'VT323',
        'center',
        'top'
      );
    }

    // Play-Along Song Completion Overlay
    if (songFinished && mode === 'play-along') {
      const bx = 90;
      const by = 38;
      const bw = 204;
      const bh = 74;
      rect(pxCtx, bx, by, bw, bh, P.black);
      outlineRect(pxCtx, bx, by, bw, bh, P.yellow);
      const judged = perfectCount + goodCount + missCount;
      const acc =
        judged === 0 ? 100 : Math.round(((perfectCount + goodCount * 0.75) / judged) * 100);
      label(hiCtx, 'RECITAL COMPLETE!', 192, by + 6, 7, P.yellow, 'PS2P', 'center', 'top');
      label(
        hiCtx,
        `SCORE: ${score}  MAX COMBO: ${maxCombo}  ACC: ${acc}%`,
        192,
        by + 23,
        7,
        P.white,
        'VT323',
        'center',
        'top'
      );
      label(
        hiCtx,
        `PERFECT ${perfectCount} · GOOD ${goodCount} · MISS ${missCount}`,
        192,
        by + 34,
        7,
        P.lime,
        'VT323',
        'center',
        'top'
      );

      const repHov = hoverTarget === 'finish-replay';
      rect(
        pxCtx,
        FINISH_REPLAY_BTN.x,
        FINISH_REPLAY_BTN.y,
        FINISH_REPLAY_BTN.w,
        FINISH_REPLAY_BTN.h,
        repHov ? P.yellow : P.lime
      );
      outlineRect(
        pxCtx,
        FINISH_REPLAY_BTN.x,
        FINISH_REPLAY_BTN.y,
        FINISH_REPLAY_BTN.w,
        FINISH_REPLAY_BTN.h,
        P.white
      );
      label(
        hiCtx,
        'REPLAY',
        FINISH_REPLAY_BTN.x + FINISH_REPLAY_BTN.w / 2,
        FINISH_REPLAY_BTN.y + 4,
        7,
        P.black,
        'VT323',
        'center',
        'top'
      );

      const stgHov = hoverTarget === 'finish-stage';
      rect(
        pxCtx,
        FINISH_STAGE_BTN.x,
        FINISH_STAGE_BTN.y,
        FINISH_STAGE_BTN.w,
        FINISH_STAGE_BTN.h,
        stgHov ? P.lavender : P.navy
      );
      outlineRect(
        pxCtx,
        FINISH_STAGE_BTN.x,
        FINISH_STAGE_BTN.y,
        FINISH_STAGE_BTN.w,
        FINISH_STAGE_BTN.h,
        P.white
      );
      label(
        hiCtx,
        'STAGE',
        FINISH_STAGE_BTN.x + FINISH_STAGE_BTN.w / 2,
        FINISH_STAGE_BTN.y + 4,
        7,
        stgHov ? P.black : P.white,
        'VT323',
        'center',
        'top'
      );
    }

    // 4. Bottom Status Bar (y: 226..239)
    rect(pxCtx, 0, 226, LOW_W, 14, P.black);
    rect(pxCtx, 0, 226, LOW_W, 1, P.navy);
    label(
      hiCtx,
      'Z..M: Low | Q..I: High | [/]: Oct | SPACE: Sustain',
      8,
      228,
      7,
      P.lgray,
      'VT323',
      'left',
      'top'
    );
    const activeMidis = Array.from(keyMidiSounding.values());
    const chord = detectChordLabel(activeMidis);
    const rightStatus = chord || (sustainHeld ? 'SUSTAIN ON' : song.shortTitle);
    label(
      hiCtx,
      rightStatus,
      LOW_W - 8,
      228,
      7,
      chord ? P.yellow : P.blue,
      'VT323',
      'right',
      'top'
    );
  }

  function draw(pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D): void {
    if (screen === 'start') {
      drawStartScreen(pxCtx, hiCtx);
    } else {
      drawPlayScreen(pxCtx, hiCtx);
    }
  }

  function hitTestPianoKey(lx: number, ly: number): number | null {
    if (lx < KB_X || lx >= KB_X + KB_W || ly < KB_TOP || ly >= KB_TOP + WHITE_H) {
      return null;
    }
    if (ly < KB_TOP + BLACK_H) {
      for (const bk of BLACK_KEYS) {
        if (lx >= bk.x && lx < bk.x + bk.w) return bk.index;
      }
    }
    const whiteIdx = Math.floor((lx - KB_X) / WHITE_W);
    if (whiteIdx >= 0 && whiteIdx < WHITE_KEYS.length) {
      return WHITE_KEYS[whiteIdx].index;
    }
    return null;
  }

  function resolveStartHover(lx: number, ly: number): string | null {
    if (hitBox(lx, ly, START_PLAY_BTN)) return 'start-play';
    for (let i = 0; i < START_SONG_CARDS.length; i++) {
      if (hitBox(lx, ly, START_SONG_CARDS[i])) return `song-${i}`;
    }
    for (const pill of START_MODE_PILLS) {
      if (hitBox(lx, ly, pill.box)) return `mode-${pill.mode}`;
    }
    if (hitBox(lx, ly, START_PIANO_HIT)) return 'piano';
    return null;
  }

  function resolvePlayHover(lx: number, ly: number): string | null {
    if (hitBox(lx, ly, HUD_STAGE_BTN)) return 'hud-stage';
    if (hitBox(lx, ly, HUD_OCT_BTN)) return 'hud-oct';
    if (hitBox(lx, ly, HUD_PEDAL_BTN)) return 'hud-pedal';
    if (songFinished && mode === 'play-along') {
      if (hitBox(lx, ly, FINISH_REPLAY_BTN)) return 'finish-replay';
      if (hitBox(lx, ly, FINISH_STAGE_BTN)) return 'finish-stage';
    }
    const k = hitTestPianoKey(lx, ly);
    if (k !== null) return `key-${k}`;
    return null;
  }

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote: 'Web Audio synth · Z..M / Q..I or click/drag keys · Space = sustain',
    update,
    draw(pxCtx, hiCtx) {
      draw(pxCtx, hiCtx);
    },
    onPointer(evt, lx, ly) {
      if (screen === 'start') {
        if (evt.type === 'move') {
          const next = resolveStartHover(lx, ly);
          if (next !== hoverTarget) {
            hoverTarget = next;
            stage.canvas.style.cursor = next ? 'pointer' : 'default';
          }
        } else if (evt.type === 'leave') {
          hoverTarget = null;
          stage.canvas.style.cursor = 'default';
        } else if (evt.type === 'down' && evt.button === 0) {
          ensureAudio();
          const target = resolveStartHover(lx, ly);
          if (target === 'start-play' || target === 'piano') {
            enterPlayScreen();
          } else if (target && target.startsWith('song-')) {
            const idx = Number(target.slice(5));
            if (SONGS[idx]) setSong(SONGS[idx].id);
          } else if (target && target.startsWith('mode-')) {
            setMode(target.slice(5) as PlayMode);
          }
        }
        return;
      }

      // Play screen pointer handling
      if (evt.type === 'move') {
        const next = resolvePlayHover(lx, ly);
        if (next !== hoverTarget) {
          hoverTarget = next;
          stage.canvas.style.cursor = next ? 'pointer' : 'default';
        }
        if (pointerDown) {
          const hitKey = hitTestPianoKey(lx, ly);
          if (hitKey !== pointerKeyIndex) {
            const prev = pointerKeyIndex;
            pointerKeyIndex = hitKey;
            if (prev !== null) noteOff(prev);
            if (hitKey !== null) noteOn(hitKey);
          }
        }
      } else if (evt.type === 'down' && evt.button === 0) {
        ensureAudio();
        if (hitBox(lx, ly, HUD_STAGE_BTN)) {
          enterStartScreen();
          return;
        }
        if (hitBox(lx, ly, HUD_OCT_BTN)) {
          const nextOct = octaveOffset === 0 ? 1 : octaveOffset === 1 ? -1 : 0;
          octaveOffset = nextOct;
          stage.renderNow();
          return;
        }
        if (hitBox(lx, ly, HUD_PEDAL_BTN)) {
          sustainHeld = !sustainHeld;
          if (!sustainHeld) releaseSustainedVoices();
          stage.renderNow();
          return;
        }
        if (songFinished && mode === 'play-along') {
          if (hitBox(lx, ly, FINISH_REPLAY_BTN)) {
            resetCurrent();
            return;
          }
          if (hitBox(lx, ly, FINISH_STAGE_BTN)) {
            enterStartScreen();
            return;
          }
        }
        const hitKey = hitTestPianoKey(lx, ly);
        if (hitKey !== null) {
          pointerDown = true;
          pointerKeyIndex = hitKey;
          noteOn(hitKey);
        }
      } else if (evt.type === 'up' || evt.type === 'leave') {
        if (evt.type === 'leave') {
          hoverTarget = null;
          stage.canvas.style.cursor = 'default';
        }
        if (pointerDown) {
          pointerDown = false;
          const prev = pointerKeyIndex;
          pointerKeyIndex = null;
          if (prev !== null) noteOff(prev);
        }
      }
    },
  });

  function isInteractiveFocusValid(): boolean {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement
    ) {
      return false;
    }
    const win = root.closest('.os-window');
    if (!win) return true;
    return win.classList.contains('is-focused') && !win.classList.contains('is-minimized');
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Escape') return;
    if (!isInteractiveFocusValid()) return;

    const kLower = e.key.toLowerCase();

    if (e.key === 'Enter') {
      if (screen === 'start') {
        e.preventDefault();
        if (!e.repeat) enterPlayScreen();
      } else if (songFinished && mode === 'play-along') {
        e.preventDefault();
        if (!e.repeat) resetCurrent();
      }
      return;
    }

    if (screen !== 'play') return;

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      ensureAudio();
      sustainHeld = true;
      return;
    }

    if (e.key === '[') {
      e.preventDefault();
      if (!e.repeat) shiftOctave(-1);
      return;
    }

    if (e.key === ']') {
      e.preventDefault();
      if (!e.repeat) shiftOctave(1);
      return;
    }

    const mapped = KEY_CHAR_TO_INDEX[kLower];
    if (mapped !== undefined) {
      e.preventDefault();
      if (e.repeat || kbHeldKeys.has(mapped)) return;
      kbHeldKeys.add(mapped);
      noteOn(mapped);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (destroyed) return;
    if (e.code === 'Space' || e.key === ' ') {
      if (sustainHeld) {
        sustainHeld = false;
        releaseSustainedVoices();
      }
      return;
    }
    const mapped = KEY_CHAR_TO_INDEX[e.key.toLowerCase()];
    if (mapped !== undefined && kbHeldKeys.has(mapped)) {
      kbHeldKeys.delete(mapped);
      noteOff(mapped);
    }
  };

  const onWindowBlur = () => {
    releaseAllHeldKeys();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  if (opts.reducedMotion) {
    stage.renderNow();
  }

  return {
    start() {
      stage.start();
    },
    stop() {
      releaseAllHeldKeys();
      stopAllVoices();
      stage.stop();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      releaseAllHeldKeys();
      stopAllVoices();
      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
        masterGain = null;
      }
      controls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
