import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makeControls, makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, line, outlineRect, pixelCircle, px, rect } from '../engine/pixel';

type ViewMode = 'arch' | 'exp';
type ArchModel = 'bert' | 'lstm' | 'mhlstm';
type TaskLevel = 'l1' | 'l2';
type CaseKind = 'correct' | 'wrong';
type ExpStudy = 'main' | 'scale' | 'curves';

interface BertSample {
  trueLabel: string;
  predLabel: string;
  conf: string;
  correct: boolean;
  tokens: readonly string[];
  weights: readonly number[];
  subwordPairs: ReadonlyArray<readonly [number, number]>;
  secondaryArcs: ReadonlyArray<readonly [number, number]>;
  note: string;
  lstmTokens: readonly string[];
  lstmIndices: readonly string[];
  lstmRetention: readonly number[];
  lstmPred: string;
  lstmCorrect: boolean;
  lstmNote: string;
}

const SAMPLES: Record<`${TaskLevel}_${CaseKind}`, BertSample> = {
  l1_correct: {
    trueLabel: 'CS (Coarse L1)',
    predLabel: 'CS',
    conf: '96%',
    correct: true,
    tokens: ['[CLS]', 'ethernet', 'traffic', 'local', '##ization', 'in', 'data', 'system', '[SEP]'],
    weights: [0.05, 0.38, 0.15, 0.13, 0.11, 0.01, 0.07, 0.08, 0.02],
    subwordPairs: [[3, 4]],
    secondaryArcs: [
      [1, 2],
      [3, 4],
      [1, 7],
    ],
    note: 'Sec 5.2: [CLS] spikes on "ethernet"(38%) + "local"+"##ization"(24%); "in"=1%.',
    lstmTokens: ['ethernet', 'traffic', 'localiz.', '...210t...', 'in', 'data', 'system'],
    lstmIndices: ['t=1', 't=2', 't=3', 't=4..347', 't=348', 't=349', 't=350'],
    lstmRetention: [1.0, 0.83, 0.68, 0.31, 0.18, 0.15, 0.12],
    lstmPred: 'CS (81%)',
    lstmCorrect: true,
    lstmNote: 't=1 "ethernet" fades to 12% by t=350; tail "data system" keeps L1 CS.',
  },
  l1_wrong: {
    trueLabel: 'ECE (Coarse L1)',
    predLabel: 'CS / Optics',
    conf: '44%',
    correct: false,
    tokens: ['[CLS]', 'light', 'exposure', 'camera', 'intensity', 'of', 'sensor', '[SEP]'],
    weights: [0.08, 0.19, 0.15, 0.2, 0.21, 0.02, 0.12, 0.03],
    subwordPairs: [],
    secondaryArcs: [
      [1, 4],
      [2, 3],
      [3, 6],
    ],
    note: 'Sec 5.2: Flat bars on "intensity"(21%), "camera"(20%), "light"(19%) -> confusion.',
    lstmTokens: ['light', 'exposure', 'camera', '...240t...', 'intensity', 'of', 'sensor'],
    lstmIndices: ['t=1', 't=2', 't=3', 't=4..347', 't=348', 't=349', 't=350'],
    lstmRetention: [1.0, 0.81, 0.64, 0.28, 0.16, 0.13, 0.1],
    lstmPred: 'CS (41%)',
    lstmCorrect: false,
    lstmNote: 'Generic optical terms span ECE & CS; static 100d GloVe lacks context.',
  },
  l2_correct: {
    trueLabel: 'CS: Comp. Vision',
    predLabel: 'CS: Comp. Vision',
    conf: '94%',
    correct: true,
    tokens: ['[CLS]', 'computer', 'vision', 'image', 'texture', 'color', '##ation', '[SEP]'],
    weights: [0.04, 0.1, 0.36, 0.14, 0.15, 0.1, 0.09, 0.02],
    subwordPairs: [[5, 6]],
    secondaryArcs: [
      [1, 2],
      [5, 6],
      [2, 4],
    ],
    note: 'Sec 5.2: [CLS] spikes on "vision"(36%) + subword "color"+"##ation"(19%).',
    lstmTokens: ['computer', 'vision', 'image', '...260t...', 'texture', 'color', 'model'],
    lstmIndices: ['t=1', 't=2', 't=3', 't=4..347', 't=348', 't=349', 't=350'],
    lstmRetention: [1.0, 0.84, 0.69, 0.3, 0.19, 0.15, 0.12],
    lstmPred: 'CS: Comp. Vision (78%)',
    lstmCorrect: true,
    lstmNote: 'Early "computer vision" fades over 350t; BERT (+5.14% L2) attends globally.',
  },
  l2_wrong: {
    trueLabel: 'CS: Image Proc.',
    predLabel: 'Medical / Bio',
    conf: '68%',
    correct: false,
    tokens: ['[CLS]', 'image', '##ry', 'of', 'cancer', 'cells', 'vaccine', '[SEP]'],
    weights: [0.04, 0.08, 0.05, 0.01, 0.24, 0.29, 0.27, 0.02],
    subwordPairs: [[1, 2]],
    secondaryArcs: [
      [1, 2],
      [4, 5],
      [5, 6],
    ],
    note: 'Sec 5.2: Heavy attn on "cells"(29%), "vaccine"(27%), "cancer"(24%) -> Medical/Bio!',
    lstmTokens: ['imagery', 'method', 'of', '...270t...', 'cancer', 'cells', 'vaccine'],
    lstmIndices: ['t=1', 't=2', 't=3', 't=4..347', 't=348', 't=349', 't=350'],
    lstmRetention: [1.0, 0.79, 0.61, 0.24, 0.14, 0.11, 0.09],
    lstmPred: 'Medical / Bio (74%)',
    lstmCorrect: false,
    lstmNote: 't=1 "imagery" decays to 9%; tail "cancer cells vaccine" overwrites h_350!',
  },
};

interface BarGroupSpec {
  groupLabel: string;
  subLabel: string;
  l1: number;
  l2: number;
  l1Color: string;
  l2Color: string;
  l1Delta?: string;
  l2Delta?: string;
  l1Detail: string;
  l2Detail: string;
  variance?: 'noisy' | 'balanced' | 'smooth';
}

const MAIN_GROUPS: readonly BarGroupSpec[] = [
  {
    groupLabel: 'Multi-Head LSTM',
    subLabel: 'Joint L1+L2',
    l1: 86.97,
    l2: 77.49,
    l1Color: P.lavender,
    l2Color: P.brown,
    l1Delta: '-3.72%',
    l2Delta: '-3.84%',
    l1Detail: 'Multi-Head LSTM L1: 86.97% (-3.72% vs single LSTM) — shared h=128 gradient conflict.',
    l2Detail: 'Multi-Head LSTM L2: 77.49% (-3.84% vs single LSTM) — coarse L1 loss blurs 33 subfields.',
  },
  {
    groupLabel: 'Baseline LSTM',
    subLabel: '100d GloVe 30/50ep',
    l1: 90.69,
    l2: 81.33,
    l1Color: P.blue,
    l2Color: P.orange,
    l1Detail: 'Baseline GloVe LSTM L1 (7 domains): 90.69% test acc after 30 epochs (Dropout 0.25).',
    l2Detail: 'Baseline GloVe LSTM L2 (33 subfields): 81.33% test acc after 50 epochs (350-tok sequential).',
  },
  {
    groupLabel: 'Fine-Tuned BERT',
    subLabel: 'WordPiece 5ep',
    l1: 92.77,
    l2: 86.47,
    l1Color: P.lime,
    l2Color: P.yellow,
    l1Delta: '+2.08%',
    l2Delta: '+5.14%',
    l1Detail: 'Fine-Tuned BERT L1: 92.77% (+2.08% over LSTM) in only 5 epochs (val 92.69%).',
    l2Detail: 'Fine-Tuned BERT L2: 86.47% (+5.14% largest gain on 33-class fine-grained L2, val 87.68%)!',
  },
];

const SCALE_GROUPS: readonly BarGroupSpec[] = [
  {
    groupLabel: 'WOS-5736',
    subLabel: '11 L2 · Noisier',
    l1: 94.16,
    l2: 85.19,
    l1Color: P.lime,
    l2Color: P.yellow,
    variance: 'noisy',
    l1Detail: 'Table 3 WOS-5736 L1: 94.16% — highest accuracy on smallest split, noisier epoch updates.',
    l2Detail: 'Table 3 WOS-5736 L2 (11 subfields): 85.19% — smaller label space, higher val variance.',
  },
  {
    groupLabel: 'WOS-11967',
    subLabel: '33 L2 · Balanced',
    l1: 90.69,
    l2: 81.33,
    l1Color: P.blue,
    l2Color: P.orange,
    variance: 'balanced',
    l1Detail: 'Table 3 WOS-11967 L1 (7 domains): 90.69% — primary balanced benchmark across models.',
    l2Detail: 'Table 3 WOS-11967 L2 (33 subfields): 81.33% — balanced trade-off of data size & granularity.',
  },
  {
    groupLabel: 'WOS-46985',
    subLabel: '134 L2 · 25ep Cap',
    l1: 88.76,
    l2: 73.85,
    l1Color: P.lavender,
    l2Color: P.pink,
    variance: 'smooth',
    l1Detail: 'Table 3 WOS-46985 L1: 88.76% — smoother optimization curves, 25-epoch compute cap.',
    l2Detail: 'Table 3 WOS-46985 L2 (134 subfields): 73.85% — much harder 134-way label space + 25ep cap.',
  },
];

// Realistic Report 4 validation convergence trajectories matching reported peaks:
// BERT (5 ep): val 92.69% L1 / 87.68% L2 (test 92.77% / 86.47%)
const BERT_L1_CURVE = [84.4, 89.9, 91.8, 92.4, 92.69] as const;
const BERT_L2_CURVE = [76.2, 83.4, 86.1, 87.2, 87.68] as const;

// LSTM L1 (30 ep -> 90.69%) & L2 (50 ep -> 81.33%) sampled at 11 checkpoints (ep 1, 5, 10..50)
const LSTM_EPOCHS = [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50] as const;
const LSTM_L1_CURVE = [58.5, 73.8, 82.9, 86.8, 89.0, 90.1, 90.69, 90.65, 90.68, 90.66, 90.69] as const;
const LSTM_L2_CURVE = [44.0, 60.4, 69.8, 74.5, 77.3, 79.0, 80.1, 80.7, 81.05, 81.22, 81.33] as const;

interface HitBox {
  x: number;
  y: number;
  w: number;
  h: number;
  id: number;
}

function drawQuadArc(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  color: string,
  thick = false
): void {
  const steps = Math.max(12, Math.round(Math.abs(x1 - x0) * 0.45));
  let prevX = Math.round(x0);
  let prevY = Math.round(y0);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const nx = Math.round(inv * inv * x0 + 2 * inv * t * cx + t * t * x1);
    const ny = Math.round(inv * inv * y0 + 2 * inv * t * cy + t * t * y1);
    line(ctx, prevX, prevY, nx, ny, color);
    if (thick) {
      line(ctx, prevX, prevY - 1, nx, ny - 1, color);
    }
    prevX = nx;
    prevY = ny;
  }
}

function sampleQuadArc(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
): [number, number] {
  const inv = 1 - t;
  return [
    Math.round(inv * inv * x0 + 2 * inv * t * cx + t * t * x1),
    Math.round(inv * inv * y0 + 2 * inv * t * cy + t * t * y1),
  ];
}

function drawArrowH(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y: number,
  color: string
): void {
  line(ctx, x0, y, x1, y, color);
  const dir = x1 >= x0 ? -1 : 1;
  px(ctx, x1 + dir, y - 1, color);
  px(ctx, x1 + dir, y + 1, color);
  px(ctx, x1 + dir * 2, y - 2, color);
  px(ctx, x1 + dir * 2, y + 2, color);
}

const factory: AnimFactory = (root, opts) => {
  const LOW_W = 340;
  const LOW_H = 220;

  const searchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  let view: ViewMode = searchParams?.get('view') === 'exp' ? 'exp' : 'arch';
  let archModel: ArchModel = 'bert';
  let task: TaskLevel = 'l2';
  let caseKind: CaseKind = 'correct';
  let expStudy: ExpStudy = 'main';

  let playing = !opts.reducedMotion;
  let speed = 1;

  // Animation timers & interactive states
  let animTime = opts.reducedMotion ? 3.2 : 1.6;
  let bertReveal = 1;
  let lstmCursor = opts.reducedMotion ? 6.35 : 0;
  let expReveal = 1;
  let curveProgress = 1;

  let hoverTab: 'none' | 'arch' | 'exp' = 'none';
  let hoverToken = -1;
  let hoverBar = -1;
  let hoverEpoch = -1;

  const TAB_ARCH = { x: 174, y: 3, w: 80, h: 14 };
  const TAB_EXP = { x: 257, y: 3, w: 79, h: 14 };

  let tokenHits: HitBox[] = [];
  let barHits: HitBox[] = [];
  let epochHits: HitBox[] = [];

  const getSample = (): BertSample => SAMPLES[`${task}_${caseKind}`];

  const resetForStaticIfPaused = () => {
    if (!playing) {
      bertReveal = 1;
      lstmCursor = 6.35;
      expReveal = 1;
      curveProgress = 1;
      animTime = 3.2;
    }
  };

  const resetAnim = () => {
    hoverToken = -1;
    hoverBar = -1;
    hoverEpoch = -1;
    if (playing) {
      animTime = 0;
      bertReveal = 0.05;
      lstmCursor = 0;
      expReveal = 0.05;
      curveProgress = 0.04;
    } else {
      resetForStaticIfPaused();
    }
  };

  const stepOnce = () => {
    animTime += 0.55;
    if (view === 'arch') {
      if (archModel === 'bert') {
        bertReveal = 1;
        const n = getSample().tokens.length;
        hoverToken = hoverToken < 0 ? 1 : (hoverToken + 1) % n;
      } else if (archModel === 'lstm') {
        const nextIdx = (Math.floor(lstmCursor) + 1) % 7;
        lstmCursor = nextIdx + 0.55;
      } else {
        animTime += 0.35;
      }
    } else {
      expReveal = 1;
      if (expStudy === 'curves') {
        curveProgress = curveProgress >= 1 ? 0.2 : Math.min(1, curveProgress + 0.2);
      } else {
        hoverBar = (hoverBar + 1) % 6;
      }
    }
    stage.renderNow();
  };

  const update = (dt: number) => {
    if (!playing) return;
    const sDt = dt * speed;
    animTime += sDt;
    bertReveal = Math.min(1, bertReveal + sDt * 1.35);
    lstmCursor = (lstmCursor + sDt * 1.45) % 7.6;
    expReveal = Math.min(1, expReveal + sDt * 1.4);
    curveProgress = (curveProgress + sDt * 0.22) % 1.25;
  };

  const drawHeader = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    outlineRect(pxCtx, 1, 1, LOW_W - 2, LOW_H - 2, P.dgray);
    rect(pxCtx, 2, 2, LOW_W - 4, 16, P.navy);
    line(pxCtx, 2, 18, LOW_W - 3, 18, P.dgray);

    label(hiCtx, 'COMP 551 · WOS NLP', 6, 5, 8, P.peach, 'VT323', 'left', 'top');

    // Clickable Tab 1: [ARCH / ATTN]
    const archAct = view === 'arch';
    const archBg = archAct ? P.blue : hoverTab === 'arch' ? P.plum : P.black;
    rect(pxCtx, TAB_ARCH.x, TAB_ARCH.y, TAB_ARCH.w, TAB_ARCH.h, archBg);
    outlineRect(
      pxCtx,
      TAB_ARCH.x,
      TAB_ARCH.y,
      TAB_ARCH.w,
      TAB_ARCH.h,
      archAct ? P.white : hoverTab === 'arch' ? P.yellow : P.dgray
    );
    if (archAct) rect(pxCtx, TAB_ARCH.x + 2, TAB_ARCH.y + TAB_ARCH.h - 2, TAB_ARCH.w - 4, 1, P.yellow);
    label(
      hiCtx,
      '[ARCH / ATTN]',
      TAB_ARCH.x + TAB_ARCH.w / 2,
      TAB_ARCH.y + 3,
      8,
      archAct ? P.black : P.lgray,
      'VT323',
      'center',
      'top'
    );

    // Clickable Tab 2: [EXPERIMENTS]
    const expAct = view === 'exp';
    const expBg = expAct ? P.lime : hoverTab === 'exp' ? P.plum : P.black;
    rect(pxCtx, TAB_EXP.x, TAB_EXP.y, TAB_EXP.w, TAB_EXP.h, expBg);
    outlineRect(
      pxCtx,
      TAB_EXP.x,
      TAB_EXP.y,
      TAB_EXP.w,
      TAB_EXP.h,
      expAct ? P.white : hoverTab === 'exp' ? P.yellow : P.dgray
    );
    if (expAct) rect(pxCtx, TAB_EXP.x + 2, TAB_EXP.y + TAB_EXP.h - 2, TAB_EXP.w - 4, 1, P.yellow);
    label(
      hiCtx,
      '[EXPERIMENTS]',
      TAB_EXP.x + TAB_EXP.w / 2,
      TAB_EXP.y + 3,
      8,
      expAct ? P.black : P.lgray,
      'VT323',
      'center',
      'top'
    );
  };

  const drawArchBert = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const sample = getSample();
    const toks = sample.tokens;
    const n = toks.length;
    tokenHits = [];

    // Subheader
    label(
      hiCtx,
      'BERT-BASE (12L x 12H, 256 WordPiece) · L12 H0',
      6,
      21,
      8,
      P.yellow,
      'VT323',
      'left',
      'top'
    );
    label(
      hiCtx,
      task === 'l1' ? 'TASK: L1 (7 DOMAINS)' : 'TASK: L2 (33 SUBFIELDS)',
      334,
      21,
      8,
      P.blue,
      'VT323',
      'right',
      'top'
    );

    // Main Token + Self-Attention Panel
    rect(pxCtx, 4, 33, 332, 114, P.black);
    outlineRect(pxCtx, 4, 33, 332, 114, P.navy);

    const cueText = sample.correct ? 'DOMAIN KEYWORD SPIKE' : 'FLAT / CONFUSED CUES';
    const cueCol = sample.correct ? P.lime : P.red;
    label(hiCtx, '[CLS] BI-DIR SELF-ATTENTION', 8, 35, 7, P.lavender, 'VT323', 'left', 'top');
    label(hiCtx, cueText, 332, 35, 7, cueCol, 'VT323', 'right', 'top');

    // Compute token slot geometry
    const areaX = 8;
    const areaW = 324;
    const gap = 2;
    const slotW = Math.floor((areaW - gap * (n - 1)) / n);
    const totalUsedW = slotW * n + gap * (n - 1);
    const startX = areaX + Math.floor((areaW - totalUsedW) / 2);

    const centers: number[] = [];
    const boxes: Array<{ x: number; w: number }> = [];
    for (let i = 0; i < n; i++) {
      const bx = startX + i * (slotW + gap);
      boxes.push({ x: bx, w: slotW });
      centers.push(bx + Math.floor(slotW / 2));
      tokenHits.push({ x: bx, y: 84, w: slotW, h: 60, id: i });
    }

    const arcBaseY = 83;

    // Secondary bidirectional context arcs (subword & keyword pairs)
    for (const [a, b] of sample.secondaryArcs) {
      if (a >= n || b >= n) continue;
      const x0 = centers[a];
      const x1 = centers[b];
      const midX = (x0 + x1) / 2;
      const dist = Math.abs(x1 - x0);
      const peakY = arcBaseY - Math.min(26, 10 + dist * 0.14);
      const isSub = sample.subwordPairs.some((p) => p[0] === a && p[1] === b);
      drawQuadArc(pxCtx, x0, arcBaseY, midX, peakY, x1, arcBaseY, isSub ? P.plum : P.navy, false);
    }

    // Primary [CLS] -> token self-attention arcs (Layer 12, Head 0)
    const clsX = centers[0];
    for (let i = 1; i < n; i++) {
      const w = sample.weights[i];
      const tx = centers[i];
      const midX = (clsX + tx) / 2;
      const spanRatio = i / (n - 1);
      const peakY = Math.round(arcBaseY - (13 + spanRatio * 24));
      const isHov = hoverToken === i;
      const isSpike = w >= 0.22;
      const isSub = sample.subwordPairs.some((p) => p[0] === i || p[1] === i);

      let arcCol: string = P.dgray;
      if (isHov) {
        arcCol = P.white;
      } else if (w <= 0.03) {
        arcCol = P.navy;
      } else if (isSpike) {
        arcCol = sample.correct ? P.yellow : P.red;
      } else if (isSub) {
        arcCol = P.pink;
      } else if (w >= 0.12) {
        arcCol = P.blue;
      }

      if (w > 0.02 || isHov) {
        drawQuadArc(pxCtx, clsX, arcBaseY, midX, peakY, tx, arcBaseY, arcCol, isSpike || isHov);
      }

      // Bidirectional animated attention pulses along significant arcs
      if (w >= 0.08 || isHov) {
        const fwdT = (animTime * (0.45 + w * 0.9) + i * 0.17) % 1;
        const [fx, fy] = sampleQuadArc(clsX, arcBaseY, midX, peakY, tx, arcBaseY, fwdT);
        rect(pxCtx, fx - 1, fy - 1, 2, 2, isSpike ? P.lime : P.white);

        const revT = 1 - ((animTime * (0.4 + w * 0.85) + i * 0.31) % 1);
        const [rx, ry] = sampleQuadArc(clsX, arcBaseY, midX, peakY, tx, arcBaseY, revT);
        px(pxCtx, rx, ry, sample.correct ? P.yellow : P.orange);
      }
    }

    // WordPiece subword bridges between adjacent split pieces
    for (const [a, b] of sample.subwordPairs) {
      if (a < n && b < n) {
        const linkX = boxes[a].x + boxes[a].w;
        rect(pxCtx, linkX, 90, gap + 1, 3, P.pink);
      }
    }

    // Token Strip Boxes + [CLS] Attention Weight Bars
    const barBaselineY = 132;
    line(pxCtx, 8, barBaselineY, 332, barBaselineY, P.dgray);

    for (let i = 0; i < n; i++) {
      const { x: bx, w: bw } = boxes[i];
      const cx = centers[i];
      const tok = toks[i];
      const w = sample.weights[i];
      const isSpecial = tok === '[CLS]' || tok === '[SEP]';
      const isSub = sample.subwordPairs.some((p) => p[0] === i || p[1] === i);
      const isSpike = w >= 0.22;
      const isHov = hoverToken === i;

      let fillCol: string = P.black;
      let borderCol: string = P.blue;
      let txtCol: string = P.white;

      if (isHov) {
        fillCol = P.blue;
        borderCol = P.white;
        txtCol = P.black;
      } else if (tok === '[CLS]') {
        fillCol = P.navy;
        borderCol = P.yellow;
        txtCol = P.yellow;
      } else if (isSpecial) {
        fillCol = P.navy;
        borderCol = P.dgray;
        txtCol = P.lgray;
      } else if (isSpike) {
        fillCol = sample.correct ? P.green : P.brown;
        borderCol = sample.correct ? P.lime : P.red;
        txtCol = P.white;
      } else if (isSub) {
        fillCol = P.plum;
        borderCol = P.pink;
        txtCol = P.peach;
      } else if (w <= 0.03) {
        fillCol = P.black;
        borderCol = P.dgray;
        txtCol = P.dgray;
      }

      rect(pxCtx, bx, 84, bw, 15, fillCol);
      outlineRect(pxCtx, bx, 84, bw, 15, borderCol);
      label(hiCtx, tok, cx, 87, 7, txtCol, 'VT323', 'center', 'top');

      // Attention weight bar growing upward from barBaselineY
      const meterW = Math.max(8, bw - 10);
      const meterX = cx - Math.floor(meterW / 2);
      const maxBarH = 27;
      const barH = Math.max(
        1,
        Math.min(maxBarH, Math.round((w / 0.4) * maxBarH * bertReveal))
      );

      let barCol: string = P.blue;
      if (w <= 0.03) barCol = P.dgray;
      else if (isSpike) barCol = sample.correct ? P.yellow : P.red;
      else if (isSub) barCol = P.pink;

      rect(pxCtx, meterX, barBaselineY - maxBarH, meterW, maxBarH, P.navy);
      rect(pxCtx, meterX, barBaselineY - barH, meterW, barH, barCol);
      if (isSpike && barH >= 3) {
        rect(pxCtx, meterX, barBaselineY - barH, meterW, 2, sample.correct ? P.lime : P.orange);
      }
      if (isHov) {
        outlineRect(pxCtx, meterX - 1, barBaselineY - maxBarH - 1, meterW + 2, maxBarH + 2, P.white);
      }

      const pctStr = `${Math.round(w * 100)}%`;
      const pctCol = isHov
        ? P.white
        : isSpike
          ? sample.correct
            ? P.yellow
            : P.red
          : w <= 0.03
            ? P.dgray
            : P.lgray;
      label(hiCtx, pctStr, cx, 134, 7, pctCol, 'VT323', 'center', 'top');
    }

    // Bottom Architecture Pipeline + Prediction Strip
    rect(pxCtx, 4, 150, 332, 66, P.black);
    outlineRect(pxCtx, 4, 150, 332, 66, P.dgray);

    // 4 Pipeline Stages
    // 1. WordPiece + Pos (256t)
    rect(pxCtx, 8, 154, 66, 28, P.navy);
    outlineRect(pxCtx, 8, 154, 66, 28, P.blue);
    label(hiCtx, 'WordPiece', 41, 156, 7, P.white, 'VT323', 'center', 'top');
    label(hiCtx, '256t · 768d', 41, 166, 7, P.blue, 'VT323', 'center', 'top');

    drawArrowH(pxCtx, 75, 83, 168, P.lgray);

    // 2. 12L x 12H Transformer
    rect(pxCtx, 85, 154, 82, 28, P.navy);
    outlineRect(pxCtx, 85, 154, 82, 28, P.yellow);
    label(hiCtx, '12L x 12H Enc', 126, 156, 7, P.yellow, 'VT323', 'center', 'top');
    // Mini animated 12-head pixel indicator
    const activeHead = Math.floor(animTime * 5) % 12;
    for (let h = 0; h < 12; h++) {
      const hx = 93 + h * 5;
      const col = h === 0 ? P.lime : h === activeHead ? P.yellow : P.blue;
      rect(pxCtx, hx, 174, 4, 4, col);
    }

    drawArrowH(pxCtx, 168, 176, 168, P.lgray);

    // 3. [CLS] Pooler
    rect(pxCtx, 178, 154, 62, 28, P.navy);
    outlineRect(pxCtx, 178, 154, 62, 28, P.lime);
    label(hiCtx, '[CLS] Pooler', 209, 156, 7, P.lime, 'VT323', 'center', 'top');
    label(hiCtx, 'tanh(768d)', 209, 166, 7, P.peach, 'VT323', 'center', 'top');

    drawArrowH(pxCtx, 241, 249, 168, P.lgray);

    // 4. Softmax Classifier (7 or 33)
    const numCls = task === 'l1' ? 7 : 33;
    rect(pxCtx, 251, 154, 81, 28, P.navy);
    outlineRect(pxCtx, 251, 154, 81, 28, sample.correct ? P.lime : P.red);
    label(hiCtx, `Softmax (${numCls})`, 291, 156, 7, P.white, 'VT323', 'center', 'top');
    // Mini probability distribution bars inside Softmax box
    const probs = sample.correct ? [0.1, 0.92, 0.14, 0.08, 0.12, 0.06, 0.09] : [0.42, 0.48, 0.68, 0.35, 0.18, 0.22, 0.15];
    for (let k = 0; k < 7; k++) {
      const ph = Math.max(1, Math.round(probs[k] * 10));
      const pCol =
        sample.correct && k === 1
          ? P.lime
          : !sample.correct && k === 2
            ? P.red
            : P.blue;
      rect(pxCtx, 264 + k * 8, 179 - ph, 5, ph, pCol);
    }

    // Bottom prediction & takeaway lines
    const predTag = `TRUE: ${sample.trueLabel}  ->  PRED: ${sample.predLabel} (${sample.conf})`;
    label(
      hiCtx,
      predTag,
      8,
      187,
      8,
      sample.correct ? P.lime : P.red,
      'VT323',
      'left',
      'top'
    );

    if (hoverToken >= 0 && hoverToken < n) {
      const ht = toks[hoverToken];
      const hw = Math.round(sample.weights[hoverToken] * 100);
      const role =
        hoverToken === 0
          ? 'Aggregate sequence representation fed to Pooler'
          : sample.subwordPairs.some((p) => p[0] === hoverToken || p[1] === hoverToken)
            ? 'WordPiece subword stem/suffix pair attended jointly'
            : sample.weights[hoverToken] >= 0.22
              ? sample.correct
                ? 'High-weight domain keyword driving correct class'
                : 'Confusing cross-domain lexical cue pulling prediction'
              : sample.weights[hoverToken] <= 0.03
                ? 'Stopword / boundary token ignored by Layer 12 Head 0'
                : 'Supporting contextual cue in scientific abstract';
      label(
        hiCtx,
        `Token "${ht}" = ${hw}% [CLS] attn · ${role}`,
        8,
        201,
        7,
        P.yellow,
        'VT323',
        'left',
        'top'
      );
    } else {
      label(hiCtx, sample.note, 8, 201, 7, P.lgray, 'VT323', 'left', 'top');
    }
  };

  const drawArchLstm = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const sample = getSample();
    const toks = sample.lstmTokens;
    const idxs = sample.lstmIndices;
    const ret = sample.lstmRetention;
    const n = toks.length;
    tokenHits = [];

    const activeCell = Math.min(n - 1, Math.floor(lstmCursor));

    label(
      hiCtx,
      'UNIDIRECTIONAL LSTM (100d GloVe · 10k Vocab · 350 Tok)',
      6,
      21,
      8,
      P.blue,
      'VT323',
      'left',
      'top'
    );
    label(
      hiCtx,
      `UNROLL: ${idxs[activeCell]}`,
      334,
      21,
      8,
      P.yellow,
      'VT323',
      'right',
      'top'
    );

    rect(pxCtx, 4, 33, 332, 114, P.black);
    outlineRect(pxCtx, 4, 33, 332, 114, P.navy);

    label(
      hiCtx,
      'SEQUENTIAL LEFT-TO-RIGHT UNROLLING (EARLY CONTEXT FADES)',
      8,
      35,
      7,
      P.lavender,
      'VT323',
      'left',
      'top'
    );
    label(hiCtx, 'h=128 GATES', 332, 35, 7, P.orange, 'VT323', 'right', 'top');

    const areaX = 8;
    const areaW = 324;
    const gap = 4;
    const slotW = Math.floor((areaW - gap * (n - 1)) / n);
    const startX = areaX + Math.floor((areaW - (slotW * n + gap * (n - 1))) / 2);

    for (let i = 0; i < n; i++) {
      const bx = startX + i * (slotW + gap);
      const cx = bx + Math.floor(slotW / 2);
      const isReached = i <= activeCell;
      const isCurrent = i === activeCell;
      const isBridge = i === 3;
      const isHov = hoverToken === i;

      tokenHits.push({ x: bx, y: 46, w: slotW, h: 98, id: i });

      // Token index tag
      label(
        hiCtx,
        idxs[i],
        cx,
        44,
        7,
        isCurrent ? P.yellow : isReached ? P.lgray : P.dgray,
        'VT323',
        'center',
        'top'
      );

      // Token box
      rect(
        pxCtx,
        bx,
        54,
        slotW,
        13,
        isHov ? P.blue : isBridge ? P.black : isCurrent ? P.plum : P.navy
      );
      outlineRect(
        pxCtx,
        bx,
        54,
        slotW,
        13,
        isHov ? P.white : isCurrent ? P.yellow : isReached ? P.blue : P.dgray
      );
      label(
        hiCtx,
        toks[i],
        cx,
        56,
        7,
        isHov ? P.black : isBridge ? P.lavender : isReached ? P.white : P.dgray,
        'VT323',
        'center',
        'top'
      );

      // 100d GloVe static vector pips -> cell input
      for (let p = 0; p < 4; p++) {
        px(
          pxCtx,
          cx - 3 + p * 2,
          69,
          isReached ? (p % 2 === 0 ? P.blue : P.peach) : P.dgray
        );
      }
      line(pxCtx, cx, 71, cx, 75, isReached ? P.blue : P.dgray);

      // LSTM Cell Box (c_t highway + sigmoid/tanh gates + h_t output)
      const cellY = 76;
      const cellH = 30;
      if (isBridge) {
        rect(pxCtx, bx, cellY, slotW, cellH, P.black);
        dither(pxCtx, bx + 1, cellY + 1, slotW - 2, cellH - 2, P.navy, 0.25);
        outlineRect(pxCtx, bx, cellY, slotW, cellH, P.dgray);
        label(hiCtx, '344x', cx, cellY + 9, 7, P.lavender, 'VT323', 'center', 'top');
      } else {
        rect(pxCtx, bx, cellY, slotW, cellH, isCurrent ? P.navy : P.black);
        outlineRect(
          pxCtx,
          bx,
          cellY,
          slotW,
          cellH,
          isCurrent ? P.lime : isReached ? P.green : P.dgray
        );

        // Cell state c_t line across top of cell
        line(pxCtx, bx + 2, cellY + 6, bx + slotW - 3, cellY + 6, isReached ? P.yellow : P.dgray);
        // Forget (x) & Input (+) gate junctions
        rect(pxCtx, bx + 8, cellY + 5, 3, 3, isReached ? P.red : P.dgray);
        rect(pxCtx, bx + slotW - 12, cellY + 5, 3, 3, isReached ? P.lime : P.dgray);

        // 4 gate pips: f(sig), i(sig), g(tanh), o(sig)
        const gateCols = [P.orange, P.yellow, P.pink, P.blue];
        for (let g = 0; g < 4; g++) {
          const gx = bx + 5 + g * 9;
          rect(
            pxCtx,
            gx,
            cellY + 14,
            6,
            6,
            isCurrent ? gateCols[g] : isReached ? P.navy : P.black
          );
          outlineRect(
            pxCtx,
            gx,
            cellY + 14,
            6,
            6,
            isReached ? gateCols[g] : P.dgray
          );
        }

        // h_t output line near bottom
        line(pxCtx, bx + 3, cellY + 25, bx + slotW - 3, cellY + 25, isReached ? P.lime : P.dgray);
      }

      // Horizontal recurrent arrows c_t and h_t to next cell
      if (i < n - 1) {
        const nx = bx + slotW;
        const passReached = i < activeCell;
        line(pxCtx, nx, cellY + 6, nx + gap, cellY + 6, passReached ? P.yellow : P.dgray);
        drawArrowH(pxCtx, nx, nx + gap, cellY + 25, passReached ? P.lime : P.dgray);
      }

      // Early-token memory retention bar (signal of t=1 surviving in h_t)
      const rVal = ret[i];
      const rBarMaxW = slotW - 6;
      const rBarW = isReached ? Math.max(2, Math.round(rVal * rBarMaxW)) : 0;
      const rCol =
        rVal >= 0.65 ? P.lime : rVal >= 0.3 ? P.yellow : rVal >= 0.15 ? P.orange : P.red;
      rect(pxCtx, bx + 3, 120, rBarMaxW, 6, P.navy);
      if (rBarW > 0) {
        rect(pxCtx, bx + 3, 120, rBarW, 6, rCol);
      }
      label(
        hiCtx,
        isReached ? `${Math.round(rVal * 100)}%` : '--',
        cx,
        128,
        7,
        isReached ? rCol : P.dgray,
        'VT323',
        'center',
        'top'
      );
    }

    label(
      hiCtx,
      't=1 SIGNAL RETAINED IN h_t:',
      8,
      110,
      7,
      P.peach,
      'VT323',
      'left',
      'top'
    );

    // Bottom LSTM Pipeline Strip
    rect(pxCtx, 4, 150, 332, 66, P.black);
    outlineRect(pxCtx, 4, 150, 332, 66, P.dgray);

    // 1. 100d GloVe
    rect(pxCtx, 8, 154, 70, 28, P.navy);
    outlineRect(pxCtx, 8, 154, 70, 28, P.blue);
    label(hiCtx, '100d GloVe', 43, 156, 7, P.white, 'VT323', 'center', 'top');
    label(hiCtx, '10k Voc · 350t', 43, 166, 7, P.blue, 'VT323', 'center', 'top');

    drawArrowH(pxCtx, 79, 87, 168, P.lgray);

    // 2. 1-Layer LSTM(128)
    rect(pxCtx, 89, 154, 80, 28, P.navy);
    outlineRect(pxCtx, 89, 154, 80, 28, P.lime);
    label(hiCtx, '1L LSTM(128)', 129, 156, 7, P.lime, 'VT323', 'center', 'top');
    label(hiCtx, 'Final h_350', 129, 166, 7, P.yellow, 'VT323', 'center', 'top');

    drawArrowH(pxCtx, 170, 178, 168, P.lgray);

    // 3. Dropout(0.25)
    rect(pxCtx, 180, 154, 68, 28, P.navy);
    outlineRect(pxCtx, 180, 154, 68, 28, P.pink);
    label(hiCtx, 'Dropout 0.25', 214, 156, 7, P.pink, 'VT323', 'center', 'top');
    const dropSeed = Math.floor(animTime * 2.5);
    for (let d = 0; d < 8; d++) {
      const dropped = (d + dropSeed) % 4 === 0;
      rect(pxCtx, 191 + d * 6, 173, 4, 4, dropped ? P.dgray : P.lime);
    }

    drawArrowH(pxCtx, 249, 257, 168, P.lgray);

    // 4. Xavier FC
    const numCls = task === 'l1' ? 7 : 33;
    rect(pxCtx, 259, 154, 73, 28, P.navy);
    outlineRect(pxCtx, 259, 154, 73, 28, sample.lstmCorrect ? P.lime : P.red);
    label(hiCtx, `Xavier FC(${numCls})`, 295, 156, 7, P.white, 'VT323', 'center', 'top');
    label(
      hiCtx,
      task === 'l1' ? '90.69% (30ep)' : '81.33% (50ep)',
      295,
      166,
      7,
      P.orange,
      'VT323',
      'center',
      'top'
    );

    label(
      hiCtx,
      `TRUE: ${sample.trueLabel}  ->  LSTM PRED: ${sample.lstmPred}`,
      8,
      187,
      8,
      sample.lstmCorrect ? P.lime : P.red,
      'VT323',
      'left',
      'top'
    );
    if (hoverToken >= 0 && hoverToken < n) {
      label(
        hiCtx,
        `Step ${idxs[hoverToken]} "${toks[hoverToken]}": ${Math.round(ret[hoverToken] * 100)}% of t=1 memory still preserved in h_t.`,
        8,
        201,
        7,
        P.yellow,
        'VT323',
        'left',
        'top'
      );
    } else {
      label(hiCtx, sample.lstmNote, 8, 201, 7, P.lgray, 'VT323', 'left', 'top');
    }
  };

  const drawArchMultiHead = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const sample = getSample();
    tokenHits = [];

    label(
      hiCtx,
      'MULTI-HEAD JOINT LSTM · SHARED h=128 -> L1(7) + L2(33)',
      6,
      21,
      8,
      P.orange,
      'VT323',
      'left',
      'top'
    );
    label(hiCtx, 'LOSS = L_L1 + L_L2', 334, 21, 8, P.pink, 'VT323', 'right', 'top');

    // Main Architecture & Gradient Collision Panel
    rect(pxCtx, 4, 33, 332, 114, P.black);
    outlineRect(pxCtx, 4, 33, 332, 114, P.navy);

    // Compact Abstract Input Strip along top
    rect(pxCtx, 8, 37, 324, 14, P.navy);
    outlineRect(pxCtx, 8, 37, 324, 14, P.dgray);
    const snippet = sample.lstmTokens.filter((_, idx) => idx !== 3).join(' · ');
    label(
      hiCtx,
      `WOS INPUT (350t): ${snippet}`,
      12,
      39,
      7,
      P.peach,
      'VT323',
      'left',
      'top'
    );

    // Left: Shared GloVe + 1L LSTM(128) Encoder Box
    const encX = 8;
    const encY = 56;
    const encW = 148;
    const encH = 86;
    rect(pxCtx, encX, encY, encW, encH, P.navy);
    outlineRect(pxCtx, encX, encY, encW, encH, P.yellow);
    label(hiCtx, 'SHARED GloVe + LSTM(128)', encX + 6, encY + 3, 7, P.white, 'VT323', 'left', 'top');

    // 16x4 = 64 pixel cells representing shared 128-d hidden vector under opposing gradients
    const wave = (animTime * 2.2) % 1;
    const gridX = encX + 10;
    const gridY = encY + 18;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 16; c++) {
        const cx = gridX + c * 8;
        const cy = gridY + r * 9;
        // Blue L1 wave enters top-right; Orange L2 wave enters bottom-right; center clashes!
        const distFromRight = (15 - c) / 15;
        const l1Reach = distFromRight <= wave * 1.15 && r <= 2;
        const l2Reach = distFromRight <= wave * 1.15 && r >= 1;
        let cellCol: string = P.black;
        if (l1Reach && l2Reach && (r === 1 || r === 2)) {
          cellCol = (c + r + Math.floor(animTime * 8)) % 2 === 0 ? P.red : P.yellow;
        } else if (l1Reach) {
          cellCol = P.blue;
        } else if (l2Reach) {
          cellCol = P.orange;
        } else {
          cellCol = P.dgray;
        }
        rect(pxCtx, cx, cy, 6, 7, cellCol);
      }
    }

    // Spark indicator inside shared encoder
    const sparkX = encX + 74;
    const sparkY = encY + 36;
    pixelCircle(pxCtx, sparkX, sparkY, 4 + (Math.floor(animTime * 6) % 2), P.red, false);
    label(
      hiCtx,
      'GRAD CONFLICT (cos < 0)',
      encX + encW / 2,
      encY + 58,
      7,
      P.red,
      'VT323',
      'center',
      'top'
    );
    label(
      hiCtx,
      'Coarse vs Fine tug-of-war!',
      encX + encW / 2,
      encY + 70,
      7,
      P.yellow,
      'VT323',
      'center',
      'top'
    );

    // Center Fork & Opposing Forward / Backward Gradient Channels
    const forkX = 158;
    const headX = 218;

    // Upper channel -> Head L1 (7 Coarse)
    // Forward h_T
    drawArrowH(pxCtx, forkX, headX - 2, 68, P.lgray);
    // Backward grad L1 (P.blue moving left into Shared Encoder)
    drawArrowH(pxCtx, headX - 2, forkX + 2, 80, P.blue);
    const p1X = Math.round(headX - 4 - ((animTime * 42) % (headX - forkX - 6)));
    rect(pxCtx, p1X, 79, 4, 3, P.white);
    rect(pxCtx, p1X + 2, 79, 3, 3, P.blue);
    label(hiCtx, '<- grad L1', (forkX + headX) / 2, 84, 7, P.blue, 'VT323', 'center', 'top');

    // Lower channel -> Head L2 (33 Fine)
    // Forward h_T
    drawArrowH(pxCtx, forkX, headX - 2, 114, P.lgray);
    // Backward grad L2 (P.orange moving left into Shared Encoder)
    drawArrowH(pxCtx, headX - 2, forkX + 2, 126, P.orange);
    const p2X = Math.round(headX - 4 - ((animTime * 42 + 18) % (headX - forkX - 6)));
    rect(pxCtx, p2X, 125, 4, 3, P.yellow);
    rect(pxCtx, p2X + 2, 125, 3, 3, P.orange);
    label(hiCtx, '<- grad L2', (forkX + headX) / 2, 130, 7, P.orange, 'VT323', 'center', 'top');

    // Right Upper Box: Head L1 (7 Coarse Domains)
    rect(pxCtx, headX, 55, 114, 41, P.navy);
    outlineRect(pxCtx, headX, 55, 114, 41, P.blue);
    label(hiCtx, 'HEAD L1: FC(7)', headX + 5, 58, 7, P.blue, 'VT323', 'left', 'top');
    label(hiCtx, '86.97%', headX + 109, 58, 7, P.red, 'VT323', 'right', 'top');
    label(hiCtx, 'Merge subfields -> 7 dom.', headX + 5, 69, 7, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, 'Drop: -3.72% vs 1-Head', headX + 5, 81, 7, P.peach, 'VT323', 'left', 'top');

    // Right Lower Box: Head L2 (33 Fine Subfields)
    rect(pxCtx, headX, 102, 114, 41, P.navy);
    outlineRect(pxCtx, headX, 102, 114, 41, P.orange);
    label(hiCtx, 'HEAD L2: FC(33)', headX + 5, 105, 7, P.orange, 'VT323', 'left', 'top');
    label(hiCtx, '77.49%', headX + 109, 105, 7, P.red, 'VT323', 'right', 'top');
    label(hiCtx, 'Split 33 fine subfields', headX + 5, 116, 7, P.lgray, 'VT323', 'left', 'top');
    label(hiCtx, 'Drop: -3.84% vs 1-Head', headX + 5, 128, 7, P.peach, 'VT323', 'left', 'top');

    // Bottom Comparison Strip (Single-Head vs Joint Multi-Head)
    rect(pxCtx, 4, 150, 332, 66, P.black);
    outlineRect(pxCtx, 4, 150, 332, 66, P.dgray);

    label(
      hiCtx,
      'WHY JOINT MULTI-HEAD HURT ACCURACY (WOS-11967):',
      8,
      153,
      7,
      P.yellow,
      'VT323',
      'left',
      'top'
    );

    // Mini horizontal accuracy comparison bars
    // L1 row
    label(hiCtx, 'L1 (7):  90.69% -> 86.97%', 8, 166, 7, P.blue, 'VT323', 'left', 'top');
    rect(pxCtx, 150, 167, 130, 4, P.navy);
    rect(pxCtx, 150, 167, Math.round(0.9069 * 130), 2, P.lime);
    rect(pxCtx, 150, 170, Math.round(0.8697 * 130), 2, P.red);
    label(hiCtx, '-3.72%', 330, 165, 7, P.red, 'VT323', 'right', 'top');

    // L2 row
    label(hiCtx, 'L2 (33): 81.33% -> 77.49%', 8, 178, 7, P.orange, 'VT323', 'left', 'top');
    rect(pxCtx, 150, 179, 130, 4, P.navy);
    rect(pxCtx, 150, 179, Math.round(0.8133 * 130), 2, P.lime);
    rect(pxCtx, 150, 182, Math.round(0.7749 * 130), 2, P.red);
    label(hiCtx, '-3.84%', 330, 177, 7, P.red, 'VT323', 'right', 'top');

    label(
      hiCtx,
      'L1 pulls h_128 toward coarse invariance while L2 demands 33-way fine specificity.',
      8,
      191,
      7,
      P.white,
      'VT323',
      'left',
      'top'
    );
    label(
      hiCtx,
      'Unweighted L1+L2 gradients + 128-d bottleneck degrade both heads.',
      8,
      202,
      7,
      P.lgray,
      'VT323',
      'left',
      'top'
    );
  };

  const drawGroupedBarStudy = (
    pxCtx: CanvasRenderingContext2D,
    hiCtx: CanvasRenderingContext2D,
    title: string,
    groups: readonly BarGroupSpec[],
    defaultSummary1: string,
    defaultSummary2: string
  ) => {
    barHits = [];
    epochHits = [];

    label(hiCtx, title, 6, 21, 8, P.yellow, 'VT323', 'left', 'top');

    // Legend top-right
    rect(pxCtx, 250, 23, 6, 6, P.blue);
    label(hiCtx, 'L1', 258, 21, 8, P.lgray, 'VT323', 'left', 'top');
    rect(pxCtx, 282, 23, 6, 6, P.orange);
    label(hiCtx, 'L2', 290, 21, 8, P.lgray, 'VT323', 'left', 'top');

    // Chart area
    const plotLeft = 36;
    const plotRight = 332;
    const plotTop = 54;
    const plotBottom = 152;
    const plotH = plotBottom - plotTop; // 98px
    const minAcc = 65;
    const maxAcc = 100;

    rect(pxCtx, 4, 33, 332, 145, P.black);
    outlineRect(pxCtx, 4, 33, 332, 145, P.navy);

    // Y-axis ticks & gridlines
    const ticks = [65, 75, 85, 95];
    for (const tk of ticks) {
      const ty = Math.round(plotBottom - ((tk - minAcc) / (maxAcc - minAcc)) * plotH);
      for (let gx = plotLeft; gx < plotRight; gx += 3) {
        px(pxCtx, gx, ty, P.navy);
      }
      label(hiCtx, `${tk}%`, plotLeft - 3, ty - 4, 7, P.dgray, 'VT323', 'right', 'top');
    }
    line(pxCtx, plotLeft, plotTop - 8, plotLeft, plotBottom, P.dgray);
    line(pxCtx, plotLeft, plotBottom, plotRight, plotBottom, P.lgray);

    const groupSpan = Math.floor((plotRight - plotLeft) / groups.length); // 98px
    const barW = 26;

    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      const gCenter = plotLeft + Math.floor(groupSpan * (g + 0.5));

      const b1X = gCenter - barW - 4;
      const b2X = gCenter + 4;

      const h1 = Math.max(
        2,
        Math.round(((grp.l1 - minAcc) / (maxAcc - minAcc)) * plotH * expReveal)
      );
      const h2 = Math.max(
        2,
        Math.round(((grp.l2 - minAcc) / (maxAcc - minAcc)) * plotH * expReveal)
      );

      const b1Top = plotBottom - h1;
      const b2Top = plotBottom - h2;

      const idx1 = g * 2;
      const idx2 = g * 2 + 1;
      const hov1 = hoverBar === idx1;
      const hov2 = hoverBar === idx2;

      barHits.push({ x: b1X - 2, y: plotTop - 14, w: barW + 4, h: plotH + 18, id: idx1 });
      barHits.push({ x: b2X - 2, y: plotTop - 14, w: barW + 4, h: plotH + 18, id: idx2 });

      // L1 Bar
      rect(pxCtx, b1X, b1Top, barW, h1, grp.l1Color);
      dither(pxCtx, b1X + 2, b1Top + 3, barW - 4, Math.max(0, h1 - 4), P.navy, 0.25);
      outlineRect(pxCtx, b1X, b1Top, barW, h1, hov1 ? P.white : grp.l1Color);
      rect(pxCtx, b1X + 1, b1Top, barW - 2, 2, P.white);

      // L2 Bar
      rect(pxCtx, b2X, b2Top, barW, h2, grp.l2Color);
      dither(pxCtx, b2X + 2, b2Top + 3, barW - 4, Math.max(0, h2 - 4), P.navy, 0.25);
      outlineRect(pxCtx, b2X, b2Top, barW, h2, hov2 ? P.white : grp.l2Color);
      rect(pxCtx, b2X + 1, b2Top, barW - 2, 2, P.white);

      // Value labels above bars
      label(
        hiCtx,
        `${grp.l1.toFixed(2)}%`,
        b1X + barW / 2,
        b1Top - 10,
        7,
        hov1 ? P.white : grp.l1Color,
        'VT323',
        'center',
        'top'
      );
      label(
        hiCtx,
        `${grp.l2.toFixed(2)}%`,
        b2X + barW / 2,
        b2Top - 10,
        7,
        hov2 ? P.white : grp.l2Color,
        'VT323',
        'center',
        'top'
      );

      // Delta badges (for Main Study)
      if (grp.l1Delta && expReveal > 0.75) {
        const isPos = grp.l1Delta.startsWith('+');
        label(
          hiCtx,
          grp.l1Delta,
          b1X + barW / 2,
          b1Top - 19,
          7,
          isPos ? P.lime : P.red,
          'VT323',
          'center',
          'top'
        );
      }
      if (grp.l2Delta && expReveal > 0.75) {
        const isPos = grp.l2Delta.startsWith('+');
        label(
          hiCtx,
          grp.l2Delta,
          b2X + barW / 2,
          b2Top - 19,
          7,
          isPos ? P.yellow : P.red,
          'VT323',
          'center',
          'top'
        );
      }

      // Variance mini sparkwave for Scale study
      if (grp.variance) {
        const waveY = 41;
        const waveX0 = gCenter - 18;
        for (let wx = 0; wx < 36; wx++) {
          const amp = grp.variance === 'noisy' ? 3 : grp.variance === 'balanced' ? 1.5 : 0.6;
          const freq = grp.variance === 'noisy' ? 0.9 : 0.4;
          const wy = Math.round(waveY + Math.sin(wx * freq + animTime * 3) * amp);
          px(
            pxCtx,
            waveX0 + wx,
            wy,
            grp.variance === 'noisy' ? P.yellow : grp.variance === 'balanced' ? P.blue : P.lime
          );
        }
      }

      // X-axis labels
      label(hiCtx, grp.groupLabel, gCenter, 155, 7, P.white, 'VT323', 'center', 'top');
      label(hiCtx, grp.subLabel, gCenter, 165, 7, P.lavender, 'VT323', 'center', 'top');
    }

    // Bottom Inspector Strip
    rect(pxCtx, 4, 180, 332, 36, P.black);
    outlineRect(pxCtx, 4, 180, 332, 36, P.dgray);

    if (hoverBar >= 0 && hoverBar < groups.length * 2) {
      const grp = groups[Math.floor(hoverBar / 2)];
      const isL1 = hoverBar % 2 === 0;
      label(
        hiCtx,
        isL1 ? grp.l1Detail : grp.l2Detail,
        8,
        184,
        7,
        P.yellow,
        'VT323',
        'left',
        'top'
      );
      label(
        hiCtx,
        'Hover other bars to compare exact Report 4 L1/L2 test accuracy.',
        8,
        198,
        7,
        P.lgray,
        'VT323',
        'left',
        'top'
      );
    } else {
      label(hiCtx, defaultSummary1, 8, 184, 7, P.lime, 'VT323', 'left', 'top');
      label(hiCtx, defaultSummary2, 8, 198, 7, P.lgray, 'VT323', 'left', 'top');
    }
  };

  const drawCurvesStudy = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    barHits = [];
    epochHits = [];

    label(
      hiCtx,
      'CONVERGENCE · BERT (5 EP) vs GloVe LSTM (30-50 EP)',
      6,
      21,
      8,
      P.yellow,
      'VT323',
      'left',
      'top'
    );

    const prog = Math.min(1, curveProgress);
    const curMaxEp = Math.max(1, Math.round(prog * 50));

    // Left Panel: 1..50 Epoch Overlay
    const lLeft = 32;
    const lRight = 212;
    const lTop = 48;
    const lBot = 152;
    const lW = lRight - lLeft;
    const lH = lBot - lTop;
    const minY = 40;
    const maxY = 96;

    rect(pxCtx, 4, 33, 214, 145, P.black);
    outlineRect(pxCtx, 4, 33, 214, 145, P.navy);
    label(hiCtx, 'EPOCHS 1..50 (FULL WALL)', 8, 35, 7, P.lavender, 'VT323', 'left', 'top');

    for (const tk of [50, 70, 90]) {
      const ty = Math.round(lBot - ((tk - minY) / (maxY - minY)) * lH);
      for (let gx = lLeft; gx < lRight; gx += 3) px(pxCtx, gx, ty, P.navy);
      label(hiCtx, `${tk}%`, lLeft - 3, ty - 4, 7, P.dgray, 'VT323', 'right', 'top');
    }
    line(pxCtx, lLeft, lTop, lLeft, lBot, P.dgray);
    line(pxCtx, lLeft, lBot, lRight, lBot, P.lgray);

    const mapLX = (ep: number) => lLeft + Math.round(((ep - 1) / 49) * lW);
    const mapLY = (acc: number) => Math.round(lBot - ((acc - minY) / (maxY - minY)) * lH);

    // Draw LSTM L1 (stops at 30ep) & LSTM L2 (50ep)
    for (let i = 0; i < LSTM_EPOCHS.length - 1; i++) {
      const e0 = LSTM_EPOCHS[i];
      const e1 = LSTM_EPOCHS[i + 1];
      if (e0 > curMaxEp) break;
      const x0 = mapLX(e0);
      const x1 = mapLX(Math.min(e1, curMaxEp));

      if (e0 < 30) {
        line(pxCtx, x0, mapLY(LSTM_L1_CURVE[i]), x1, mapLY(LSTM_L1_CURVE[i + 1]), P.blue);
      }
      line(pxCtx, x0, mapLY(LSTM_L2_CURVE[i]), x1, mapLY(LSTM_L2_CURVE[i + 1]), P.orange);
    }

    // Register LSTM checkpoint hover boxes
    for (let i = 0; i < LSTM_EPOCHS.length; i++) {
      const ep = LSTM_EPOCHS[i];
      if (ep > curMaxEp) break;
      const cx = mapLX(ep);
      if (ep <= 30) {
        const cy1 = mapLY(LSTM_L1_CURVE[i]);
        rect(pxCtx, cx - 1, cy1 - 1, 3, 3, P.blue);
      }
      const cy2 = mapLY(LSTM_L2_CURVE[i]);
      rect(pxCtx, cx - 1, cy2 - 1, 3, 3, P.orange);
      epochHits.push({ x: cx - 5, y: lTop, w: 10, h: lH + 8, id: 100 + i });
    }

    // Draw BERT 1..5 steep rocket on Left Chart
    const bertVisEp = Math.min(5, curMaxEp);
    for (let e = 1; e < bertVisEp; e++) {
      line(
        pxCtx,
        mapLX(e),
        mapLY(BERT_L1_CURVE[e - 1]),
        mapLX(e + 1),
        mapLY(BERT_L1_CURVE[e]),
        P.lime
      );
      line(
        pxCtx,
        mapLX(e),
        mapLY(BERT_L2_CURVE[e - 1]),
        mapLX(e + 1),
        mapLY(BERT_L2_CURVE[e]),
        P.yellow
      );
    }
    rect(pxCtx, mapLX(bertVisEp) - 1, mapLY(BERT_L1_CURVE[bertVisEp - 1]) - 1, 3, 3, P.lime);
    rect(pxCtx, mapLX(bertVisEp) - 1, mapLY(BERT_L2_CURVE[bertVisEp - 1]) - 1, 3, 3, P.yellow);

    // X-axis ticks on Left Chart
    for (const epTk of [1, 15, 30, 50]) {
      label(hiCtx, `${epTk}ep`, mapLX(epTk), 155, 7, P.lgray, 'VT323', 'center', 'top');
    }
    // Compact Legend inside Left Chart bottom-right
    rect(pxCtx, 138, 115, 72, 33, P.black);
    outlineRect(pxCtx, 138, 115, 72, 33, P.navy);
    label(hiCtx, 'BERT L1/L2', 142, 117, 7, P.lime, 'VT323', 'left', 'top');
    label(hiCtx, 'LSTM L1(30e)', 142, 127, 7, P.blue, 'VT323', 'left', 'top');
    label(hiCtx, 'LSTM L2(50e)', 142, 137, 7, P.orange, 'VT323', 'left', 'top');

    // Right Panel: BERT 1..5 Epoch Zoom Box
    const rBoxX = 222;
    const rLeft = 246;
    const rRight = 328;
    const rTop = 48;
    const rBot = 152;
    const rW = rRight - rLeft;
    const rH = rBot - rTop;
    const rMinY = 74;
    const rMaxY = 95;

    rect(pxCtx, rBoxX, 33, 114, 145, P.black);
    outlineRect(pxCtx, rBoxX, 33, 114, 145, P.lime);
    label(hiCtx, 'BERT 1..5 EP ZOOM', rBoxX + 5, 35, 7, P.lime, 'VT323', 'left', 'top');

    for (const rTk of [75, 85, 93]) {
      const ry = Math.round(rBot - ((rTk - rMinY) / (rMaxY - rMinY)) * rH);
      for (let gx = rLeft; gx < rRight; gx += 3) px(pxCtx, gx, ry, P.navy);
      label(hiCtx, `${rTk}`, rLeft - 2, ry - 4, 7, P.dgray, 'VT323', 'right', 'top');
    }
    line(pxCtx, rLeft, rTop, rLeft, rBot, P.dgray);
    line(pxCtx, rLeft, rBot, rRight, rBot, P.lgray);

    const mapRX = (ep: number) => rLeft + Math.round(((ep - 1) / 4) * rW);
    const mapRY = (acc: number) => Math.round(rBot - ((acc - rMinY) / (rMaxY - rMinY)) * rH);

    const zoomEp = Math.max(1, Math.min(5, Math.ceil(prog * 5)));
    for (let e = 1; e < zoomEp; e++) {
      line(
        pxCtx,
        mapRX(e),
        mapRY(BERT_L1_CURVE[e - 1]),
        mapRX(e + 1),
        mapRY(BERT_L1_CURVE[e]),
        P.lime
      );
      line(
        pxCtx,
        mapRX(e),
        mapRY(BERT_L2_CURVE[e - 1]),
        mapRX(e + 1),
        mapRY(BERT_L2_CURVE[e]),
        P.yellow
      );
    }

    for (let e = 1; e <= zoomEp; e++) {
      const rx = mapRX(e);
      const ry1 = mapRY(BERT_L1_CURVE[e - 1]);
      const ry2 = mapRY(BERT_L2_CURVE[e - 1]);
      const isHov = hoverEpoch === e;
      rect(pxCtx, rx - 2, ry1 - 2, 4, 4, isHov ? P.white : P.lime);
      rect(pxCtx, rx - 2, ry2 - 2, 4, 4, isHov ? P.white : P.yellow);
      label(hiCtx, `${e}`, rx, 155, 7, isHov ? P.white : P.lgray, 'VT323', 'center', 'top');
      epochHits.push({ x: rx - 7, y: rTop, w: 14, h: rH + 10, id: e });
    }
    label(hiCtx, '92.69% L1', rRight - 2, 47, 7, P.lime, 'VT323', 'right', 'top');
    label(hiCtx, '87.68% L2', rRight - 2, 91, 7, P.yellow, 'VT323', 'right', 'top');
    label(hiCtx, 'BERT EPOCH', (rLeft + rRight) / 2, 165, 7, P.peach, 'VT323', 'center', 'top');

    // Bottom Inspector Strip
    rect(pxCtx, 4, 180, 332, 36, P.black);
    outlineRect(pxCtx, 4, 180, 332, 36, P.dgray);

    if (hoverEpoch >= 1 && hoverEpoch <= 5) {
      const eIdx = hoverEpoch - 1;
      label(
        hiCtx,
        `BERT Epoch ${hoverEpoch}/5 · Val L1: ${BERT_L1_CURVE[eIdx].toFixed(2)}% | Val L2: ${BERT_L2_CURVE[eIdx].toFixed(2)}%`,
        8,
        184,
        7,
        P.yellow,
        'VT323',
        'left',
        'top'
      );
      label(
        hiCtx,
        'Pretrained bidirectional weights converge in 5 epochs (Test: 92.77% L1 / 86.47% L2).',
        8,
        198,
        7,
        P.lgray,
        'VT323',
        'left',
        'top'
      );
    } else if (hoverEpoch >= 100) {
      const idx = hoverEpoch - 100;
      const ep = LSTM_EPOCHS[idx];
      const l1Str = ep <= 30 ? `${LSTM_L1_CURVE[idx].toFixed(2)}%` : '90.69% (stopped @30ep)';
      label(
        hiCtx,
        `GloVe LSTM Epoch ${ep} · L1: ${l1Str} | L2: ${LSTM_L2_CURVE[idx].toFixed(2)}%`,
        8,
        184,
        7,
        P.blue,
        'VT323',
        'left',
        'top'
      );
      label(
        hiCtx,
        'Random Xavier FC + recurrent gates require 30-50 epochs and still lag BERT by -5.14% on L2.',
        8,
        198,
        7,
        P.lgray,
        'VT323',
        'left',
        'top'
      );
    } else {
      label(
        hiCtx,
        'BERT converges in 5 epochs (val 92.69% L1 / 87.68% L2) vs LSTM 30-50 epochs!',
        8,
        184,
        7,
        P.lime,
        'VT323',
        'left',
        'top'
      );
      label(
        hiCtx,
        'Hover epoch points on either chart to inspect validation/test progression.',
        8,
        198,
        7,
        P.lgray,
        'VT323',
        'left',
        'top'
      );
    }
  };

  const draw = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    drawHeader(pxCtx, hiCtx);

    if (view === 'arch') {
      if (archModel === 'bert') {
        drawArchBert(pxCtx, hiCtx);
      } else if (archModel === 'lstm') {
        drawArchLstm(pxCtx, hiCtx);
      } else {
        drawArchMultiHead(pxCtx, hiCtx);
      }
    } else {
      if (expStudy === 'main') {
        drawGroupedBarStudy(
          pxCtx,
          hiCtx,
          'WOS-11967 TEST ACC · MULTI-HEAD vs LSTM vs BERT',
          MAIN_GROUPS,
          'BERT hits 92.77% L1 (+2.08%) & 86.47% L2 (+5.14% on 33-class L2) in 5 epochs!',
          'Multi-Head LSTM drops to 86.97% L1 / 77.49% L2; hover bars for exact details.'
        );
      } else if (expStudy === 'scale') {
        drawGroupedBarStudy(
          pxCtx,
          hiCtx,
          'TABLE 3 · DATASET SCALE (WOS-5736 / 11967 / 46985)',
          SCALE_GROUPS,
          'WOS-5736 peaks at 94.16%/85.19% (11 L2, noisier); WOS-46985 smooths out (73.85%, 134 L2).',
          'Hover bars to compare label cardinality (11 / 33 / 134) & 25-ep compute cap.'
        );
      } else {
        drawCurvesStudy(pxCtx, hiCtx);
      }
    }
  };

  const hitRect = (lx: number, ly: number, r: { x: number; y: number; w: number; h: number }) =>
    lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h;

  const setView = (next: ViewMode) => {
    if (view === next) return;
    view = next;
    hoverToken = -1;
    hoverBar = -1;
    hoverEpoch = -1;
    playbackControls.setValue('view', next);
    archControls.el.style.display = next === 'arch' ? '' : 'none';
    expControls.el.style.display = next === 'exp' ? '' : 'none';
    if (playing) {
      expReveal = 0.12;
      curveProgress = 0.08;
    } else {
      resetForStaticIfPaused();
    }
    stage.renderNow();
  };

  const stage = createPixelStage({
    root,
    lowW: LOW_W,
    lowH: LOW_H,
    illustrativeNote: 'COMP 551 Report 4 · Web of Science (WOS) L1/L2 text classification',
    update,
    draw,
    onPointer(evt, lx, ly) {
      if (evt.type === 'leave') {
        hoverTab = 'none';
        hoverToken = -1;
        hoverBar = -1;
        hoverEpoch = -1;
        stage.canvas.style.cursor = 'default';
        if (!playing) stage.renderNow();
        return;
      }

      const overArchTab = hitRect(lx, ly, TAB_ARCH);
      const overExpTab = hitRect(lx, ly, TAB_EXP);
      hoverTab = overArchTab ? 'arch' : overExpTab ? 'exp' : 'none';

      if (evt.type === 'click' || evt.type === 'down') {
        if (overArchTab) {
          setView('arch');
          return;
        }
        if (overExpTab) {
          setView('exp');
          return;
        }
      }

      let foundTok = -1;
      let foundBar = -1;
      let foundEp = -1;

      if (view === 'arch') {
        for (const h of tokenHits) {
          if (hitRect(lx, ly, h)) {
            foundTok = h.id;
            break;
          }
        }
      } else if (expStudy === 'curves') {
        for (const h of epochHits) {
          if (hitRect(lx, ly, h)) {
            foundEp = h.id;
            break;
          }
        }
      } else {
        for (const h of barHits) {
          if (hitRect(lx, ly, h)) {
            foundBar = h.id;
            break;
          }
        }
      }

      const changed =
        foundTok !== hoverToken || foundBar !== hoverBar || foundEp !== hoverEpoch;
      hoverToken = foundTok;
      hoverBar = foundBar;
      hoverEpoch = foundEp;

      const interactive =
        overArchTab || overExpTab || foundTok >= 0 || foundBar >= 0 || foundEp >= 0;
      stage.canvas.style.cursor = interactive ? 'pointer' : 'default';

      if (changed && !playing) {
        stage.renderNow();
      }
    },
  });

  const playbackControls = makePlaybackControls({
    root,
    initialPlaying: playing,
    onPlayToggle(p) {
      playing = p;
      if (!playing) {
        stage.renderNow();
      }
    },
    onStep: stepOnce,
    onReset() {
      resetAnim();
      stage.renderNow();
    },
    onSpeedChange(sp) {
      speed = sp;
    },
    extra: [
      {
        type: 'select',
        id: 'view',
        label: 'VIEW',
        value: view,
        options: [
          { value: 'arch', label: 'Arch / Attention' },
          { value: 'exp', label: 'Experiments' },
        ],
        onChange(v) {
          setView(v === 'exp' ? 'exp' : 'arch');
        },
      },
    ],
  });

  const archControls = makeControls(root, [
    {
      type: 'select',
      id: 'model',
      label: 'MODEL',
      value: archModel,
      options: [
        { value: 'bert', label: 'Fine-Tuned BERT' },
        { value: 'lstm', label: 'GloVe Unidirectional LSTM' },
        { value: 'mhlstm', label: 'Multi-Head Joint L1+L2 LSTM' },
      ],
      onChange(v) {
        archModel = v === 'lstm' ? 'lstm' : v === 'mhlstm' ? 'mhlstm' : 'bert';
        resetAnim();
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'task',
      label: 'TASK',
      value: task,
      options: [
        { value: 'l1', label: 'L1: 7 Coarse Domains' },
        { value: 'l2', label: 'L2: 33 Fine Subfields' },
      ],
      onChange(v) {
        task = v === 'l1' ? 'l1' : 'l2';
        resetAnim();
        stage.renderNow();
      },
    },
    {
      type: 'select',
      id: 'case',
      label: 'CASE',
      value: caseKind,
      options: [
        { value: 'correct', label: 'Correct Prediction — Domain Keyword Spike' },
        { value: 'wrong', label: 'Misclassified — Flat / Confused Lexical Cues' },
      ],
      onChange(v) {
        caseKind = v === 'wrong' ? 'wrong' : 'correct';
        resetAnim();
        stage.renderNow();
      },
    },
  ]);

  const expControls = makeControls(root, [
    {
      type: 'select',
      id: 'study',
      label: 'STUDY',
      value: expStudy,
      options: [
        { value: 'main', label: 'WOS-11967: LSTM vs Multi-Head vs BERT' },
        { value: 'scale', label: 'Dataset Scale: WOS-5736 / 11967 / 46985' },
        { value: 'curves', label: 'Training Convergence: LSTM 50ep vs BERT 5ep' },
      ],
      onChange(v) {
        expStudy = v === 'scale' ? 'scale' : v === 'curves' ? 'curves' : 'main';
        resetAnim();
        stage.renderNow();
      },
    },
  ]);

  archControls.el.style.display = view === 'arch' ? '' : 'none';
  expControls.el.style.display = view === 'exp' ? '' : 'none';

  if (opts.reducedMotion) {
    stage.renderNow();
  }

  return {
    start() {
      stage.start();
    },
    stop() {
      stage.stop();
    },
    destroy() {
      playbackControls.destroy();
      archControls.destroy();
      expControls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
