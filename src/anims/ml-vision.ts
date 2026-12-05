import type { AnimFactory } from './types';
import { createPixelStage, label } from '../engine/stage';
import { makeControls, makePlaybackControls } from '../engine/controls';
import { P } from '../engine/palette';
import { dither, line, outlineRect, pixelCircle, px, rect } from '../engine/pixel';

type ViewTab = 'arch' | 'exp';
type ArchModel = 'mlp' | 'cnn' | 'resnet';
type StudyId = 'models' | 'mlp_ablation' | 'curves' | 'transfer';

interface GarmentSample {
  name: string;
  classIdx: number;
  shortTag: string;
  grid: number[][]; // 28x28 grayscale values 0..4
}

interface BarStudyRow {
  label: string;
  trainAcc: number | null;
  testAcc: number;
  secPerEpoch: string;
  color: string;
  takeaway: string;
}

interface MlpAblationRow {
  group: 'DEPTH' | 'ACTIV' | 'REG/DATA';
  label: string;
  trainAcc: number;
  testAcc: number;
  delta: string;
  secPerEpoch: string;
  color: string;
  curveKind: 'd0' | 'd1' | 'base' | 'tanh' | 'leaky' | 'l1' | 'l2' | 'unnorm' | 'aug';
  takeaway: string;
}

const CLASS_NAMES: readonly string[] = [
  'TSHIRT',
  'TROUSR',
  'PULLOV',
  'DRESS',
  'COAT',
  'SANDAL',
  'SHIRT',
  'SNEAKR',
  'BAG',
  'BOOT',
];

function makeGarments(): GarmentSample[] {
  const empty28 = (): number[][] => Array.from({ length: 28 }, () => Array(28).fill(0));

  // 0: T-SHIRT (class 0)
  const tshirt = empty28();
  for (let r = 4; r <= 24; r++) {
    for (let c = 3; c <= 24; c++) {
      // Sleeves at top (r 5..11)
      const inSleeve = r >= 5 && r <= 11 && ((c >= 3 && c <= 8) || (c >= 19 && c <= 24));
      const inTorso = r >= 5 && r <= 24 && c >= 8 && c <= 19;
      const inNeck = r >= 4 && r <= 7 && c >= 11 && c <= 16 && (r - 4) * (r - 4) + (c - 13.5) * (c - 13.5) < 9;
      if ((inSleeve || inTorso) && !inNeck) {
        const edge = c === 8 || c === 19 || r === 24 || r === 5;
        const fold = (c === 11 || c === 16) && r > 10 && r < 22;
        tshirt[r][c] = edge ? 2 : fold ? 3 : 4;
      }
    }
  }

  // 1: TROUSER (class 1)
  const trouser = empty28();
  for (let r = 3; r <= 25; r++) {
    for (let c = 7; c <= 20; c++) {
      const waist = r >= 3 && r <= 8 && c >= 8 && c <= 19;
      const leftLeg = r >= 8 && c >= 7 && c <= 12;
      const rightLeg = r >= 8 && c >= 15 && c <= 20;
      if (waist || leftLeg || rightLeg) {
        const belt = r === 4;
        const seam = c === 10 || c === 17;
        trouser[r][c] = belt ? 2 : seam ? 4 : 3;
      }
    }
  }

  // 2: SNEAKER (class 7)
  const sneaker = empty28();
  for (let r = 8; r <= 21; r++) {
    for (let c = 3; c <= 25; c++) {
      const sole = r >= 19 && r <= 21 && c >= 3 && c <= 25;
      const heel = r >= 10 && r <= 19 && c >= 18 && c <= 24;
      const vamp = r >= 14 && r <= 19 && c >= 4 && c <= 18 && r >= 20 - Math.floor((c - 3) * 0.45);
      const tongue = r >= 9 && r <= 14 && c >= 14 && c <= 18;
      if (sole) {
        sneaker[r][c] = r === 20 ? 4 : 3;
      } else if (heel || vamp || tongue) {
        const stripe = (c - r === 3 || c - r === 5) && r >= 13 && r <= 18;
        sneaker[r][c] = stripe ? 4 : 2;
      }
    }
  }

  // 3: BAG (class 8)
  const bag = empty28();
  for (let r = 4; r <= 24; r++) {
    for (let c = 5; c <= 22; c++) {
      const handle =
        r >= 4 &&
        r <= 10 &&
        c >= 10 &&
        c <= 17 &&
        (c === 10 || c === 17 || r === 4 || (r === 5 && (c === 11 || c === 16)));
      const body = r >= 10 && r <= 24 && c >= 5 && c <= 22;
      if (handle) {
        bag[r][c] = 3;
      } else if (body) {
        const flap = r === 14 && c >= 6 && c <= 21;
        const clasp = r >= 14 && r <= 16 && c >= 13 && c <= 14;
        const border = r === 10 || r === 24 || c === 5 || c === 22;
        bag[r][c] = clasp ? 4 : flap || border ? 2 : 3;
      }
    }
  }

  return [
    { name: 'T-SHIRT', classIdx: 0, shortTag: '#0 T-SHIRT', grid: tshirt },
    { name: 'TROUSER', classIdx: 1, shortTag: '#1 TROUSER', grid: trouser },
    { name: 'SNEAKER', classIdx: 7, shortTag: '#7 SNEAKER', grid: sneaker },
    { name: 'BAG', classIdx: 8, shortTag: '#8 BAG', grid: bag },
  ];
}

const GARMENTS = makeGarments();

const GRAY_RAMP: readonly string[] = [P.black, P.navy, P.dgray, P.lgray, P.white];

const MODEL_STUDY_ROWS: readonly BarStudyRow[] = [
  {
    label: 'MLP (Norm)',
    trainAcc: 94.77,
    testAcc: 88.48,
    secPerEpoch: '6.8s/ep',
    color: P.blue,
    takeaway: 'Scratch NumPy 2-hidden MLP: 31x faster/epoch than ResNet, flattens 2D spatial layout.',
  },
  {
    label: 'CNN (Norm)',
    trainAcc: 99.05,
    testAcc: 92.12,
    secPerEpoch: '100.7s/ep',
    color: P.orange,
    takeaway: '2-Conv + FC(256) gains +3.64% over MLP via local kernels, but overfits (6.93% gap).',
  },
  {
    label: 'CNN + Aug',
    trainAcc: 88.37,
    testAcc: 91.67,
    secPerEpoch: '107.6s/ep',
    color: P.lavender,
    takeaway: 'Shift/flip/cutout closes overfitting completely (Test > Train), slightly conservative.',
  },
  {
    label: 'CNN + Dropout',
    trainAcc: 93.87,
    testAcc: 93.08,
    secPerEpoch: '95.7s/ep',
    color: P.lime,
    takeaway: 'Dropout on FC(256) cuts train-test gap from 6.93% to 0.79% and boosts test to 93.08%.',
  },
  {
    label: 'ResNet18 Frz',
    trainAcc: null,
    testAcc: 70.85,
    secPerEpoch: '195.0s/ep',
    color: P.red,
    takeaway: 'Frozen ImageNet RGB filters mismatch 28x28 grayscale garments -> severe underfitting.',
  },
  {
    label: 'DenseNet121',
    trainAcc: 91.27,
    testAcc: 93.1,
    secPerEpoch: 'Full FT',
    color: P.pink,
    takeaway: 'Full fine-tuning DenseNet-121 achieves strong feature reuse (93.10% test accuracy).',
  },
  {
    label: 'ResNet18 FT',
    trainAcc: 94.55,
    testAcc: 94.64,
    secPerEpoch: 'Adam FT',
    color: P.yellow,
    takeaway: 'Best Report 3 result: Full fine-tuned ResNet-18 w/ Adam hits 94.64% (SGD+Mom: 91.42%).',
  },
];

const MLP_ABLATION_ROWS: readonly MlpAblationRow[] = [
  {
    group: 'DEPTH',
    label: '0 Hid (Lin)',
    trainAcc: 86.12,
    testAcc: 84.4,
    delta: '-4.08%',
    secPerEpoch: '2.1s/ep',
    color: P.dgray,
    curveKind: 'd0',
    takeaway: '0 hidden layers (softmax regression): linear boundaries cap accuracy at 84.40%.',
  },
  {
    group: 'DEPTH',
    label: '1 Hid (128)',
    trainAcc: 91.85,
    testAcc: 87.89,
    delta: '+3.49%',
    secPerEpoch: '4.4s/ep',
    color: P.blue,
    curveKind: 'd1',
    takeaway: 'Adding 1st hidden layer yields the largest jump (+3.49% over 0-hidden linear model).',
  },
  {
    group: 'DEPTH',
    label: '2 Hid (Base)',
    trainAcc: 94.77,
    testAcc: 88.48,
    delta: '+0.59%',
    secPerEpoch: '6.8s/ep',
    color: P.lime,
    curveKind: 'base',
    takeaway: '2nd hidden layer adds +0.59% (88.48%) with diminishing returns as capacity saturates.',
  },
  {
    group: 'ACTIV',
    label: 'Tanh (2-Hid)',
    trainAcc: 94.1,
    testAcc: 88.87,
    delta: '+0.39%',
    secPerEpoch: '7.1s/ep',
    color: P.lavender,
    curveKind: 'tanh',
    takeaway: 'Zero-centered Tanh outperforms standard ReLU by +0.39% on normalized pixel inputs.',
  },
  {
    group: 'ACTIV',
    label: 'Leaky-ReLU',
    trainAcc: 95.02,
    testAcc: 89.46,
    delta: '+0.98%',
    secPerEpoch: '6.9s/ep',
    color: P.yellow,
    curveKind: 'leaky',
    takeaway: 'Best MLP variant (89.46%): non-zero negative slope prevents dead ReLU units.',
  },
  {
    group: 'REG/DATA',
    label: 'L1 Penalty',
    trainAcc: 91.3,
    testAcc: 88.74,
    delta: '+0.26%',
    secPerEpoch: '7.2s/ep',
    color: P.orange,
    curveKind: 'l1',
    takeaway: 'Sparse L1 improves test to 88.74%, exhibiting a transient stability dip near epoch 50.',
  },
  {
    group: 'REG/DATA',
    label: 'L2 Decay',
    trainAcc: 91.64,
    testAcc: 88.77,
    delta: '+0.29%',
    secPerEpoch: '7.0s/ep',
    color: P.peach,
    curveKind: 'l2',
    takeaway: 'Smooth L2 weight decay curbs weight norm growth and reaches 88.77% without dips.',
  },
  {
    group: 'REG/DATA',
    label: 'Unnorm 0..255',
    trainAcc: 89.15,
    testAcc: 86.3,
    delta: '-2.18%',
    secPerEpoch: '6.8s/ep',
    color: P.pink,
    curveKind: 'unnorm',
    takeaway: 'Raw [0,255] pixels cause large initial gradients & step overshoot (-2.18% test drop).',
  },
  {
    group: 'REG/DATA',
    label: 'Strong Aug',
    trainAcc: 82.4,
    testAcc: 81.72,
    delta: '-6.76%',
    secPerEpoch: '8.4s/ep',
    color: P.red,
    curveKind: 'aug',
    takeaway: 'Heavy spatial shifts break index-aligned MLP weights (drops to 81.72% without convs).',
  },
];

const TRANSFER_ROWS: readonly BarStudyRow[] = [
  {
    label: 'ResNet18 Frozen',
    trainAcc: 72.1,
    testAcc: 70.85,
    secPerEpoch: '195.0s/ep',
    color: P.red,
    takeaway: 'Only 2-layer FC head trained: ImageNet RGB textures fail on 1-ch 28x28 silhouettes.',
  },
  {
    label: 'ResNet18 SGD+M',
    trainAcc: 92.8,
    testAcc: 91.42,
    secPerEpoch: '208.0s/ep',
    color: P.orange,
    takeaway: 'Full fine-tune with SGD+Momentum adapts conv filters (91.42%), slower than Adam.',
  },
  {
    label: 'CNN + Dropout',
    trainAcc: 93.87,
    testAcc: 93.08,
    secPerEpoch: '95.7s/ep',
    color: P.lime,
    takeaway: 'Custom 2-Conv CNN matches DenseNet accuracy at less than half the epoch time.',
  },
  {
    label: 'DenseNet121 FT',
    trainAcc: 91.27,
    testAcc: 93.1,
    secPerEpoch: 'Full FT',
    color: P.pink,
    takeaway: 'Dense concatenation aids gradient flow & generalization (93.10% test accuracy).',
  },
  {
    label: 'ResNet18 Adam',
    trainAcc: 94.55,
    testAcc: 94.64,
    secPerEpoch: 'Adam FT',
    color: P.yellow,
    takeaway: 'Adaptive Adam + residual skip highways unlock 94.64% (+23.79% over frozen backbone).',
  },
];

function evalMlpCurve(kind: MlpAblationRow['curveKind'], frac: number): number {
  const base = 62 + 26.48 * (1 - Math.exp(-5.2 * frac));
  switch (kind) {
    case 'd0':
      return 60 + 24.4 * (1 - Math.exp(-6.5 * frac));
    case 'd1':
      return 61 + 26.89 * (1 - Math.exp(-5.6 * frac));
    case 'base':
      return base;
    case 'tanh':
      return 63 + 25.87 * (1 - Math.exp(-5.5 * frac));
    case 'leaky':
      return 63.5 + 25.96 * (1 - Math.exp(-5.8 * frac));
    case 'l1': {
      const dip = 6.2 * Math.exp(-Math.pow((frac - 0.5) / 0.065, 2));
      return 62 + 26.74 * (1 - Math.exp(-5.3 * frac)) - dip;
    }
    case 'l2':
      return 62.2 + 26.55 * (1 - Math.exp(-5.4 * frac));
    case 'unnorm': {
      const osc = Math.sin(frac * 34) * 3.2 * Math.exp(-1.8 * frac);
      return 56 + 30.3 * (1 - Math.exp(-4.0 * frac)) + osc;
    }
    case 'aug':
      return 55 + 26.72 * (1 - Math.exp(-3.6 * frac));
  }
}

function drawPadlock(
  pxCtx: CanvasRenderingContext2D,
  x: number,
  y: number,
  locked: boolean
): void {
  const col = locked ? P.blue : P.lime;
  // Shackle
  outlineRect(pxCtx, x + 1, y, 5, 4, col);
  if (!locked) {
    px(pxCtx, x + 5, y + 2, P.black);
    px(pxCtx, x + 5, y + 3, P.black);
  }
  // Body
  rect(pxCtx, x, y + 3, 7, 5, col);
  px(pxCtx, x + 3, y + 5, P.black);
}

const factory: AnimFactory = (root, opts) => {
  const initialQueryView =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'exp'
      ? 'exp'
      : 'arch';

  let view: ViewTab = initialQueryView;
  let model: ArchModel = 'cnn';
  let sampleIdx = 0;
  let dropout = true;
  let augment = false;
  let fineTune = true;

  let study: StudyId = 'models';
  let hoveredBar = -1;
  let selectedBar = 6; // Default highlight ResNet18 FT in models
  let hoverEpochFrac: number | null = null;

  let playing = !opts.reducedMotion;
  let speed = 1;
  let simTime = opts.reducedMotion ? 4.4 : 2.2;

  const syncControlBars = () => {
    archControls.el.style.display = view === 'arch' ? 'flex' : 'none';
    expControls.el.style.display = view === 'exp' ? 'flex' : 'none';
  };

  const setView = (next: ViewTab) => {
    if (view === next) return;
    view = next;
    hoveredBar = -1;
    hoverEpochFrac = null;
    if (view === 'exp') {
      selectedBar = study === 'models' ? 6 : study === 'mlp_ablation' ? 4 : 4;
    }
    playbackControls.setValue('view', view);
    syncControlBars();
    stage.renderNow();
  };

  const getArchStats = (): {
    cfg: string;
    train: string;
    test: string;
    time: string;
    accent: string;
  } => {
    if (model === 'mlp') {
      if (augment) {
        return {
          cfg: 'MLP + STRONG AUG',
          train: '82.40%',
          test: '81.72%',
          time: '8.4s/ep',
          accent: P.orange,
        };
      }
      if (dropout) {
        return {
          cfg: 'MLP (LEAKY+REG)',
          train: '91.64%',
          test: '89.46%',
          time: '6.9s/ep',
          accent: P.lime,
        };
      }
      return {
        cfg: 'MLP 2-HID (NORM)',
        train: '94.77%',
        test: '88.48%',
        time: '6.8s/ep',
        accent: P.blue,
      };
    }
    if (model === 'cnn') {
      if (dropout && augment) {
        return {
          cfg: 'CNN + DROP + AUG',
          train: '90.42%',
          test: '92.85%',
          time: '104.2s/ep',
          accent: P.lime,
        };
      }
      if (dropout) {
        return {
          cfg: 'CNN + DROPOUT',
          train: '93.87%',
          test: '93.08%',
          time: '95.7s/ep',
          accent: P.lime,
        };
      }
      if (augment) {
        return {
          cfg: 'CNN + AUGMENT',
          train: '88.37%',
          test: '91.67%',
          time: '107.6s/ep',
          accent: P.yellow,
        };
      }
      return {
        cfg: 'CNN BASE (OVERFIT)',
        train: '99.05%',
        test: '92.12%',
        time: '100.7s/ep',
        accent: P.orange,
      };
    }
    // ResNet-18
    if (!fineTune) {
      return {
        cfg: 'RESNET-18 FROZEN',
        train: 'N/A',
        test: '70.85%',
        time: '195.0s/ep',
        accent: P.blue,
      };
    }
    return {
      cfg: 'RESNET-18 FT ADAM',
      train: '94.55%',
      test: '94.64%',
      time: 'Full FT',
      accent: P.lime,
    };
  };

  const getSoftmaxProbs = (targetCls: number): number[] => {
    const probs = Array(10).fill(0.01);
    const frozenResnet = model === 'resnet' && !fineTune;
    if (frozenResnet) {
      // Confused predictions on 28x28 silhouette when RGB backbone is frozen
      for (let i = 0; i < 10; i++) {
        probs[i] = 0.04 + 0.03 * Math.sin(simTime * 1.7 + i * 1.3);
      }
      probs[targetCls] = 0.34;
      probs[(targetCls + 2) % 10] = 0.24;
      probs[(targetCls + 6) % 10] = 0.17;
    } else {
      const peak =
        model === 'resnet'
          ? 0.94
          : model === 'cnn'
            ? dropout
              ? 0.91
              : 0.86
            : augment
              ? 0.74
              : 0.83;
      probs[targetCls] = peak;
      const runnerUp = targetCls === 0 ? 6 : targetCls === 7 ? 9 : (targetCls + 2) % 10;
      probs[runnerUp] = (1 - peak) * 0.58;
      const third = (targetCls + 4) % 10;
      probs[third] = (1 - peak) * 0.24;
    }
    return probs;
  };

  const drawTopTabs = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    rect(pxCtx, 0, 0, 340, 18, P.navy);
    line(pxCtx, 0, 18, 339, 18, P.dgray);
    label(hiCtx, 'COMP 551 · FASHION-MNIST', 6, 4, 8, P.white, 'VT323', 'left', 'top');

    // [ARCH] tab: x 204..256, y 2..15
    const archActive = view === 'arch';
    rect(pxCtx, 204, 2, 52, 14, archActive ? P.lime : P.black);
    outlineRect(pxCtx, 204, 2, 52, 14, archActive ? P.white : P.dgray);
    label(
      hiCtx,
      '[ARCH]',
      230,
      4,
      7,
      archActive ? P.black : P.lgray,
      'VT323',
      'center',
      'top'
    );

    // [EXPERIMENTS] tab: x 259..336, y 2..15
    const expActive = view === 'exp';
    rect(pxCtx, 259, 2, 77, 14, expActive ? P.yellow : P.black);
    outlineRect(pxCtx, 259, 2, 77, 14, expActive ? P.white : P.dgray);
    label(
      hiCtx,
      '[EXPERIMENTS]',
      297,
      4,
      7,
      expActive ? P.black : P.lgray,
      'VT323',
      'center',
      'top'
    );
  };

  const drawArchView = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const sample = GARMENTS[sampleIdx];
    const stepTick = Math.floor(simTime * 5);

    // === LEFT: 28x28 INPUT PREVIEW (x: 4..73, y: 21..188) ===
    rect(pxCtx, 4, 21, 70, 168, P.black);
    outlineRect(pxCtx, 4, 21, 70, 168, P.dgray);
    label(hiCtx, 'INPUT 28x28', 39, 24, 7, P.lgray, 'VT323', 'center', 'top');

    // Garment frame at x: 11, y: 35, size: 56x56 (2x per garment pixel)
    const gx0 = 11;
    const gy0 = 35;
    rect(pxCtx, gx0 - 1, gy0 - 1, 58, 58, P.black);
    outlineRect(pxCtx, gx0 - 1, gy0 - 1, 58, 58, augment ? P.orange : P.blue);

    const augPhase = Math.floor(simTime * 1.6);
    const flipX = augment && augPhase % 2 === 1;
    const shiftC = augment ? ((augPhase % 3) - 1) * 2 : 0;
    const shiftR = augment ? (((augPhase >> 1) % 3) - 1) * 2 : 0;
    const eraseR = 9 + ((augPhase * 3) % 9);
    const eraseC = 7 + ((augPhase * 5) % 10);

    for (let r = 0; r < 28; r++) {
      for (let c = 0; c < 28; c++) {
        const sr = r - shiftR;
        const sc = (flipX ? 27 - c : c) - shiftC;
        let v = 0;
        if (sr >= 0 && sr < 28 && sc >= 0 && sc < 28) {
          v = sample.grid[sr][sc];
        }
        if (augment && r >= eraseR && r < eraseR + 6 && c >= eraseC && c < eraseC + 6) {
          v = 0;
        }
        if (v > 0) {
          rect(pxCtx, gx0 + c * 2, gy0 + r * 2, 2, 2, GRAY_RAMP[v]);
        }
      }
    }

    if (augment) {
      outlineRect(pxCtx, gx0 + eraseC * 2, gy0 + eraseR * 2, 12, 12, P.orange);
    }

    // Labels under 28x28 box
    label(hiCtx, sample.shortTag, 39, 95, 7, P.yellow, 'VT323', 'center', 'top');
    label(hiCtx, '[CLICK TO CYCLE]', 39, 105, 6, P.lavender, 'VT323', 'center', 'top');

    // Preprocess badges
    rect(pxCtx, 9, 118, 60, 12, P.navy);
    outlineRect(pxCtx, 9, 118, 60, 12, P.lime);
    label(hiCtx, 'NORM [0,1]', 39, 120, 6, P.lime, 'VT323', 'center', 'top');

    rect(pxCtx, 9, 134, 60, 12, P.navy);
    outlineRect(pxCtx, 9, 134, 60, 12, augment ? P.orange : P.dgray);
    label(
      hiCtx,
      augment ? 'AUG: FLIP/CUT' : 'AUG: OFF',
      39,
      136,
      6,
      augment ? P.orange : P.dgray,
      'VT323',
      'center',
      'top'
    );

    const chText = model === 'resnet' ? '3CH REPEAT' : model === 'cnn' ? '1x28x28' : 'FLAT 784D';
    rect(pxCtx, 9, 150, 60, 12, P.navy);
    outlineRect(pxCtx, 9, 150, 60, 12, P.blue);
    label(hiCtx, chText, 39, 152, 6, P.blue, 'VT323', 'center', 'top');

    label(hiCtx, `SAMPLE ${sampleIdx + 1}/4`, 39, 169, 6, P.lgray, 'VT323', 'center', 'top');

    // === CENTER: MODEL ARCHITECTURE (x: 76..253, y: 21..188) ===
    rect(pxCtx, 76, 21, 178, 168, P.black);
    outlineRect(pxCtx, 76, 21, 178, 168, P.dgray);

    if (model === 'mlp') {
      label(hiCtx, 'SCRATCH NUMPY 2-HID MLP', 165, 24, 7, P.blue, 'VT323', 'center', 'top');

      // Scan row highlight on 28x28 input
      const scanRow = stepTick % 28;
      outlineRect(pxCtx, gx0, gy0 + scanRow * 2, 56, 3, P.yellow);
      line(pxCtx, gx0 + 56, gy0 + scanRow * 2 + 1, 86, 40 + Math.floor((scanRow / 28) * 124), P.yellow);

      // 784x1 Flattened 1D Strip (x: 86..95, y: 40..164)
      outlineRect(pxCtx, 85, 39, 11, 127, P.blue);
      for (let i = 0; i < 62; i++) {
        const rr = Math.floor((i / 62) * 28);
        const cc = (i * 7) % 28;
        const val = sample.grid[rr][cc];
        const col = i === Math.floor((scanRow / 28) * 62) ? P.yellow : GRAY_RAMP[val];
        rect(pxCtx, 86, 40 + i * 2, 9, 2, col);
      }
      label(hiCtx, '784', 90, 168, 6, P.lgray, 'VT323', 'center', 'top');

      // Hidden 1 (9 nodes at cx=142) & Hidden 2 (7 nodes at cx=198)
      const h1Y: number[] = [];
      for (let i = 0; i < 9; i++) h1Y.push(45 + i * 14);
      const h2Y: number[] = [];
      for (let i = 0; i < 7; i++) h2Y.push(55 + i * 15);

      const pulsePhase = (simTime * 1.4) % 1;

      // Dense W1 lines
      for (let i = 0; i < h1Y.length; i++) {
        const srcY = 46 + i * 14;
        const active = (i + stepTick) % 3 === 0;
        line(pxCtx, 96, srcY, 138, h1Y[i], active ? P.blue : P.navy);
        line(pxCtx, 96, 160 - i * 13, 138, h1Y[i], P.navy);
        if (active) {
          const pxX = 96 + Math.round(pulsePhase * 42);
          const pxY = Math.round(srcY + (h1Y[i] - srcY) * pulsePhase);
          rect(pxCtx, pxX, pxY, 2, 2, P.white);
        }
      }

      // Dense W2 lines
      for (let i = 0; i < h1Y.length; i++) {
        const dropped1 = dropout && (i * 5 + Math.floor(simTime * 2.5)) % 4 === 0;
        if (dropped1) continue;
        for (let j = 0; j < h2Y.length; j++) {
          if ((i + j) % 2 === 0) {
            const hi = (i + j + stepTick) % 5 === 0;
            line(pxCtx, 146, h1Y[i], 194, h2Y[j], hi ? P.lime : P.navy);
          }
        }
      }

      // Dense W3 lines into Softmax panel
      for (let j = 0; j < h2Y.length; j++) {
        const targetBarY = 42 + sample.classIdx * 14;
        line(pxCtx, 202, h2Y[j], 252, targetBarY, j % 2 === 0 ? P.lime : P.navy);
      }

      // Draw H1 nodes
      for (let i = 0; i < h1Y.length; i++) {
        const dropped = dropout && (i * 5 + Math.floor(simTime * 2.5)) % 4 === 0;
        pixelCircle(pxCtx, 142, h1Y[i], 3, dropped ? P.dgray : P.blue, true);
        pixelCircle(pxCtx, 142, h1Y[i], 3, dropped ? P.red : P.white, false);
      }
      label(hiCtx, 'H1:256', 142, 168, 6, P.blue, 'VT323', 'center', 'top');

      // Draw H2 nodes
      for (let j = 0; j < h2Y.length; j++) {
        pixelCircle(pxCtx, 198, h2Y[j], 3, P.lime, true);
        pixelCircle(pxCtx, 198, h2Y[j], 3, P.white, false);
      }
      label(hiCtx, 'H2:128', 198, 168, 6, P.lime, 'VT323', 'center', 'top');

      // Leaky-ReLU / ReLU badge top-right of center
      rect(pxCtx, 208, 36, 40, 18, P.navy);
      outlineRect(pxCtx, 208, 36, 40, 18, P.yellow);
      line(pxCtx, 212, 50, 226, 48, dropout ? P.yellow : P.dgray);
      line(pxCtx, 226, 48, 242, 39, P.lime);
      label(hiCtx, dropout ? 'L-ReLU' : 'ReLU', 228, 56, 6, P.yellow, 'VT323', 'center', 'top');

      // Backward gradient pulse bar along bottom of MLP box
      const gradX = 244 - Math.round(((simTime * 65) % 150));
      line(pxCtx, 94, 181, 244, 181, P.plum);
      rect(pxCtx, gradX, 179, 6, 4, P.pink);
      label(hiCtx, '<- BACKPROP dL/dW', 168, 177, 6, P.pink, 'VT323', 'center', 'top');
    } else if (model === 'cnn') {
      label(
        hiCtx,
        dropout ? '2-CONV CNN + FC DROPOUT' : '2-CONV CNN (NO DROPOUT)',
        165,
        24,
        7,
        dropout ? P.lime : P.orange,
        'VT323',
        'center',
        'top'
      );

      // Sliding 3x3 kernel over 28x28 input (step across 12x12 coarse grid)
      const kIdx = Math.floor(simTime * 9) % 64;
      const kr = (Math.floor(kIdx / 8) * 3) + 2;
      const kc = ((kIdx % 8) * 3) + 2;
      const kx = gx0 + kc * 2;
      const ky = gy0 + kr * 2;
      outlineRect(pxCtx, kx, ky, 6, 6, P.yellow);
      // Rays from 3x3 window to Conv1 stack
      line(pxCtx, kx + 6, ky, 84, 46 + (kr % 12), P.yellow);
      line(pxCtx, kx + 6, ky + 5, 84, 52 + (kr % 12), P.yellow);

      // Conv1 (32ch): 4 cascaded edge maps (22x22 px each)
      for (let m = 3; m >= 0; m--) {
        const mx = 84 + m * 4;
        const my = 42 + m * 22;
        rect(pxCtx, mx, my, 24, 24, P.navy);
        outlineRect(pxCtx, mx, my, 24, 24, m === 0 ? P.blue : P.lavender);
        // Mini garment edge filter activation
        for (let r = 0; r < 20; r += 2) {
          for (let c = 0; c < 20; c += 2) {
            const gr = Math.min(27, Math.floor((r / 20) * 28));
            const gc = Math.min(27, Math.floor((c / 20) * 28));
            const v0 = sample.grid[gr][gc];
            const v1 = sample.grid[Math.min(27, gr + (m % 2))][Math.min(27, gc + ((m + 1) % 2))];
            const edge = Math.abs(v0 - v1);
            if (edge > 0) {
              rect(
                pxCtx,
                mx + 2 + c,
                my + 2 + r,
                2,
                2,
                edge >= 2 ? P.blue : P.lavender
              );
            }
          }
        }
        if (m === 0) {
          rect(pxCtx, mx + 2 + Math.floor((kc / 28) * 18), my + 2 + Math.floor((kr / 28) * 18), 3, 3, P.yellow);
        }
      }
      label(hiCtx, 'CONV1', 98, 156, 6, P.blue, 'VT323', 'center', 'top');
      label(hiCtx, '32ch 3x3', 98, 165, 6, P.lgray, 'VT323', 'center', 'top');

      // Pool arrow + 2x2 MaxPool box
      line(pxCtx, 121, 96, 136, 96, P.lgray);
      rect(pxCtx, 125, 80, 14, 32, P.navy);
      outlineRect(pxCtx, 125, 80, 14, 32, P.peach);
      label(hiCtx, 'MAX', 132, 86, 6, P.peach, 'VT323', 'center', 'top');
      label(hiCtx, '2x2', 132, 96, 6, P.peach, 'VT323', 'center', 'top');

      // Conv2 (64ch): 5 cascaded part maps (16x16 px each)
      for (let m = 4; m >= 0; m--) {
        const mx = 145 + m * 3;
        const my = 44 + m * 19;
        rect(pxCtx, mx, my, 18, 18, P.navy);
        outlineRect(pxCtx, mx, my, 18, 18, m === 0 ? P.lime : P.green);
        for (let r = 0; r < 12; r += 2) {
          for (let c = 0; c < 12; c += 2) {
            const gr = Math.min(27, Math.floor((r / 12) * 28));
            const gc = Math.min(27, Math.floor((c / 12) * 28));
            if (sample.grid[gr][gc] >= 2 && (r + c + m) % 4 !== 0) {
              rect(pxCtx, mx + 3 + c, my + 3 + r, 2, 2, m === 0 ? P.lime : P.green);
            }
          }
        }
      }
      label(hiCtx, 'CONV2', 160, 156, 6, P.lime, 'VT323', 'center', 'top');
      label(hiCtx, '64ch+POOL', 160, 165, 6, P.lgray, 'VT323', 'center', 'top');

      // FC(256) column at cx = 212 (10 hidden unit nodes, y: 40..148)
      const dropSeed = Math.floor(simTime * 3.2);
      const targetBarY = 42 + sample.classIdx * 14;
      for (let i = 0; i < 10; i++) {
        const ny = 40 + i * 12;
        const isDropped = dropout && ((i * 7 + dropSeed * 3) % 5 < 2);

        // Input connection from Conv2
        line(pxCtx, 176, 60 + i * 8, 207, ny, isDropped ? P.dgray : P.navy);

        if (isDropped) {
          pixelCircle(pxCtx, 212, ny, 4, P.dgray, true);
          pixelCircle(pxCtx, 212, ny, 4, P.red, false);
          line(pxCtx, 209, ny - 3, 215, ny + 3, P.red);
          line(pxCtx, 209, ny + 3, 215, ny - 3, P.red);
        } else {
          const pulse = (i + stepTick) % 3 === 0;
          pixelCircle(pxCtx, 212, ny, 4, pulse ? P.lime : P.green, true);
          pixelCircle(pxCtx, 212, ny, 4, P.white, false);
          line(pxCtx, 217, ny, 252, targetBarY, pulse ? P.lime : P.navy);
        }
      }
      label(hiCtx, 'FC(256)', 212, 160, 6, dropout ? P.lime : P.orange, 'VT323', 'center', 'top');
      label(
        hiCtx,
        dropout ? 'DROP ON' : 'OVERFIT!',
        212,
        169,
        6,
        dropout ? P.red : P.orange,
        'VT323',
        'center',
        'top'
      );
    } else {
      // ResNet-18 Pretrained Backbone + 2-FC Head
      label(
        hiCtx,
        fineTune ? 'RESNET-18 FULL FINE-TUNE' : 'RESNET-18 FROZEN BACKBONE',
        165,
        24,
        7,
        fineTune ? P.lime : P.blue,
        'VT323',
        'center',
        'top'
      );

      // Status banner at y: 36..49
      rect(pxCtx, 82, 36, 166, 13, P.navy);
      outlineRect(pxCtx, 82, 36, 166, 13, fineTune ? P.lime : P.blue);
      label(
        hiCtx,
        fineTune ? 'ALL LAYERS ADAPT -> 94.64%' : '[FROZEN RGB] MISMATCH -> 70.85%',
        165,
        38,
        6,
        fineTune ? P.yellow : P.blue,
        'VT323',
        'center',
        'top'
      );

      const stages = [
        { name: 'S1', ch: '64', x: 82 },
        { name: 'S2', ch: '128', x: 116 },
        { name: 'S3', ch: '256', x: 150 },
        { name: 'S4', ch: '512', x: 184 },
      ];

      for (let i = 0; i < stages.length; i++) {
        const st = stages[i];
        const blockBg = fineTune ? P.navy : P.black;
        const blockBorder = fineTune ? P.lime : P.blue;

        // Curved residual skip arc x + F(x) above each stage (y: 55..74)
        const arcCol = fineTune ? P.yellow : P.dgray;
        line(pxCtx, st.x + 2, 74, st.x + 2, 58, arcCol);
        line(pxCtx, st.x + 2, 58, st.x + 25, 58, arcCol);
        line(pxCtx, st.x + 25, 58, st.x + 25, 74, arcCol);

        // Stage block (w: 26, h: 52, y: 74..126)
        rect(pxCtx, st.x, 74, 26, 52, blockBg);
        if (!fineTune) {
          dither(pxCtx, st.x + 1, 75, 24, 50, P.navy, 0.25);
        }
        outlineRect(pxCtx, st.x, 74, 26, 52, blockBorder);

        drawPadlock(pxCtx, st.x + 9, 78, !fineTune);
        label(hiCtx, st.name, st.x + 13, 91, 7, fineTune ? P.white : P.blue, 'VT323', 'center', 'top');
        label(hiCtx, st.ch, st.x + 13, 102, 6, P.lgray, 'VT323', 'center', 'top');

        // Residual '+' junction at stage exit
        pixelCircle(pxCtx, st.x + 28, 99, 3, fineTune ? P.lime : P.dgray, true);
        if (i < stages.length - 1) {
          line(pxCtx, st.x + 31, 99, stages[i + 1].x, 99, fineTune ? P.lime : P.dgray);
        }
      }

      label(hiCtx, 'x + F(x) SKIP CONNECTIONS', 148, 131, 6, fineTune ? P.yellow : P.dgray, 'VT323', 'center', 'top');

      // 2-Layer FC Head (x: 220..248, y: 70..130) — always trainable
      rect(pxCtx, 220, 70, 28, 60, P.navy);
      outlineRect(pxCtx, 220, 70, 28, 60, P.yellow);
      line(pxCtx, 212, 99, 220, 99, P.yellow);
      label(hiCtx, '2-FC', 234, 82, 7, P.yellow, 'VT323', 'center', 'top');
      label(hiCtx, 'HEAD', 234, 93, 7, P.yellow, 'VT323', 'center', 'top');
      label(hiCtx, 'ADAM', 234, 108, 6, P.lime, 'VT323', 'center', 'top');

      // Backward gradient visualization (y: 146..178)
      if (fineTune) {
        line(pxCtx, 84, 155, 244, 155, P.green);
        for (let p = 0; p < 3; p++) {
          const gx = 244 - Math.round(((simTime * 70 + p * 53) % 158));
          rect(pxCtx, gx, 153, 7, 5, P.yellow);
          // Also pulse along skip arcs!
          const arcStage = Math.min(3, Math.floor(((gx - 84) / 160) * 4));
          if (arcStage >= 0 && arcStage < 4) {
            rect(pxCtx, stages[arcStage].x + 11, 57, 5, 3, P.lime);
          }
        }
        label(hiCtx, '<- GRADIENTS ADAPT ALL CONV BLOCKS', 165, 164, 6, P.lime, 'VT323', 'center', 'top');
      } else {
        // Gradient stops at red wall at x=216!
        line(pxCtx, 217, 155, 244, 155, P.yellow);
        rect(pxCtx, 214, 147, 3, 17, P.red);
        line(pxCtx, 84, 155, 212, 155, P.dgray);
        label(hiCtx, 'STOP! BACKBONE GRAD = 0', 150, 164, 6, P.red, 'VT323', 'center', 'top');
      }
    }

    // === RIGHT: 10-CLASS SOFTMAX BARS (x: 256..336, y: 21..188) ===
    rect(pxCtx, 256, 21, 80, 168, P.black);
    outlineRect(pxCtx, 256, 21, 80, 168, P.dgray);
    label(hiCtx, '10-CLS SOFTMAX', 296, 24, 7, P.lgray, 'VT323', 'center', 'top');

    const probs = getSoftmaxProbs(sample.classIdx);
    const frozen = model === 'resnet' && !fineTune;

    for (let c = 0; c < 10; c++) {
      const ry = 38 + c * 14;
      const isTarget = c === sample.classIdx;
      const nameCol = isTarget ? (frozen ? P.orange : P.lime) : P.lgray;
      label(hiCtx, CLASS_NAMES[c], 259, ry, 6, nameCol, 'VT323', 'left', 'top');

      const trackX = 292;
      const trackW = 40;
      rect(pxCtx, trackX, ry + 1, trackW, 7, P.navy);
      const fillW = Math.max(1, Math.min(trackW, Math.round(probs[c] * trackW)));
      const barCol = isTarget ? (frozen ? P.orange : P.lime) : frozen && probs[c] > 0.14 ? P.red : P.blue;
      rect(pxCtx, trackX, ry + 1, fillW, 7, barCol);
      if (isTarget) {
        outlineRect(pxCtx, trackX - 1, ry, trackW + 2, 9, P.white);
      }
    }

    // === BOTTOM STRIP: LIVE TELEMETRY (x: 4..336, y: 191..217) ===
    const stats = getArchStats();
    rect(pxCtx, 4, 191, 332, 26, P.navy);
    outlineRect(pxCtx, 4, 191, 332, 26, stats.accent);

    label(hiCtx, stats.cfg, 10, 195, 7, stats.accent, 'VT323', 'left', 'top');
    label(hiCtx, `TRAIN ${stats.train}`, 142, 195, 7, P.white, 'VT323', 'left', 'top');
    label(hiCtx, `TEST ${stats.test}`, 222, 195, 7, P.yellow, 'VT323', 'left', 'top');
    label(hiCtx, stats.time, 330, 195, 7, P.peach, 'VT323', 'right', 'top');

    const noteLine =
      model === 'resnet' && !fineTune
        ? 'RGB ImageNet conv filters locked -> poor 1-ch garment features'
        : model === 'cnn' && !dropout && !augment
          ? '99.05% train vs 92.12% test -> toggle DROPOUT to close 6.93% gap!'
          : 'Click 28x28 garment or toggle controls to inspect Report 3 runs';
    label(hiCtx, noteLine, 10, 206, 6, P.lgray, 'VT323', 'left', 'top');
  };

  const drawBottomTakeaway = (
    pxCtx: CanvasRenderingContext2D,
    hiCtx: CanvasRenderingContext2D,
    header: string,
    metrics: string,
    body: string,
    accent: string
  ) => {
    rect(pxCtx, 4, 178, 332, 39, P.navy);
    outlineRect(pxCtx, 4, 178, 332, 39, accent);
    label(hiCtx, header, 10, 182, 7, accent, 'VT323', 'left', 'top');
    label(hiCtx, metrics, 330, 182, 7, P.white, 'VT323', 'right', 'top');
    label(hiCtx, body, 10, 196, 6, P.lgray, 'VT323', 'left', 'top');
  };

  const drawExpView = (pxCtx: CanvasRenderingContext2D, hiCtx: CanvasRenderingContext2D) => {
    const reveal = opts.reducedMotion ? 1 : Math.min(1, 0.35 + simTime * 0.45);

    if (study === 'models') {
      label(
        hiCtx,
        'STUDY 1 · MODEL & REGULARIZATION',
        8,
        22,
        7,
        P.yellow,
        'VT323',
        'left',
        'top'
      );
      // Legend right
      rect(pxCtx, 232, 23, 6, 4, P.blue);
      label(hiCtx, 'TRAIN', 240, 22, 6, P.lgray, 'VT323', 'left', 'top');
      rect(pxCtx, 272, 23, 6, 4, P.lime);
      label(hiCtx, 'TEST', 280, 22, 6, P.lgray, 'VT323', 'left', 'top');
      label(hiCtx, 'TIME', 332, 22, 6, P.peach, 'VT323', 'right', 'top');

      const activeIdx = hoveredBar >= 0 && hoveredBar < MODEL_STUDY_ROWS.length ? hoveredBar : selectedBar;
      const trackX = 82;
      const trackW = 166; // maps 65%..100%

      for (let i = 0; i < MODEL_STUDY_ROWS.length; i++) {
        const row = MODEL_STUDY_ROWS[i];
        const ry = 35 + i * 20;
        const isSel = i === activeIdx;

        if (isSel) {
          rect(pxCtx, 4, ry - 2, 332, 18, P.navy);
          outlineRect(pxCtx, 4, ry - 2, 332, 18, P.white);
        }

        label(hiCtx, row.label, 8, ry + 2, 7, isSel ? P.yellow : P.white, 'VT323', 'left', 'top');

        rect(pxCtx, trackX, ry, trackW, 13, P.black);
        outlineRect(pxCtx, trackX, ry, trackW, 13, P.dgray);

        const testW = Math.round(((row.testAcc - 65) / 35) * trackW * reveal);
        if (row.trainAcc !== null) {
          const trainW = Math.round(((row.trainAcc - 65) / 35) * trackW * reveal);
          // Overfit gap highlight if train > test + 3%
          if (row.trainAcc - row.testAcc > 3) {
            dither(pxCtx, trackX + testW, ry + 1, Math.max(0, trainW - testW), 11, P.red, 0.25);
          }
          rect(pxCtx, trackX + 1, ry + 2, Math.max(2, trainW - 1), 4, P.blue);
        }
        rect(pxCtx, trackX + 1, ry + 7, Math.max(2, testW - 1), 5, row.color);

        label(
          hiCtx,
          `${row.testAcc.toFixed(2)}%`,
          286,
          ry + 2,
          7,
          row.color,
          'VT323',
          'right',
          'top'
        );
        label(hiCtx, row.secPerEpoch, 333, ry + 2, 6, P.peach, 'VT323', 'right', 'top');
      }

      const sel = MODEL_STUDY_ROWS[Math.min(MODEL_STUDY_ROWS.length - 1, Math.max(0, activeIdx))];
      drawBottomTakeaway(
        pxCtx,
        hiCtx,
        sel.label,
        `TRAIN ${sel.trainAcc !== null ? sel.trainAcc.toFixed(2) + '%' : 'N/A'} · TEST ${sel.testAcc.toFixed(2)}% · ${sel.secPerEpoch}`,
        sel.takeaway,
        sel.color
      );
    } else if (study === 'mlp_ablation') {
      // Left: 9 MLP Ablation Bars (x: 4..206), Right: Epoch 1..100 Curve Preview (x: 210..336)
      label(hiCtx, 'STUDY 2 · MLP DEPTH, ACTIV & NORM', 8, 22, 7, P.yellow, 'VT323', 'left', 'top');

      const activeIdx =
        hoveredBar >= 0 && hoveredBar < MLP_ABLATION_ROWS.length
          ? hoveredBar
          : Math.min(MLP_ABLATION_ROWS.length - 1, selectedBar);

      const barX = 76;
      const barW = 86; // maps 78%..92%

      for (let i = 0; i < MLP_ABLATION_ROWS.length; i++) {
        const r = MLP_ABLATION_ROWS[i];
        const ry = 35 + i * 15;
        const isSel = i === activeIdx;

        if (isSel) {
          rect(pxCtx, 4, ry - 1, 202, 13, P.navy);
          outlineRect(pxCtx, 4, ry - 1, 202, 13, P.white);
        }

        const grpCol = r.group === 'DEPTH' ? P.blue : r.group === 'ACTIV' ? P.lime : P.orange;
        rect(pxCtx, 6, ry + 2, 3, 7, grpCol);
        label(hiCtx, r.label, 12, ry + 1, 6, isSel ? P.yellow : P.white, 'VT323', 'left', 'top');

        rect(pxCtx, barX, ry + 2, barW, 7, P.black);
        const w = Math.max(2, Math.round(((r.testAcc - 78) / 14) * barW * reveal));
        rect(pxCtx, barX, ry + 2, Math.min(barW, w), 7, r.color);

        label(hiCtx, `${r.testAcc.toFixed(2)}%`, 203, ry + 1, 6, r.color, 'VT323', 'right', 'top');
      }

      // Right panel: Epoch Curve Preview (x: 210..336, y: 22..172)
      const sel = MLP_ABLATION_ROWS[activeIdx];
      rect(pxCtx, 210, 22, 126, 150, P.black);
      outlineRect(pxCtx, 210, 22, 126, 150, P.dgray);
      label(hiCtx, 'EPOCH 1..100 CURVE', 273, 25, 6, P.lgray, 'VT323', 'center', 'top');

      const px0 = 224;
      const py0 = 40;
      const pw = 104;
      const ph = 104;
      outlineRect(pxCtx, px0, py0, pw, ph, P.navy);
      line(pxCtx, px0, py0 + ph, px0 + pw, py0 + ph, P.lgray);
      line(pxCtx, px0, py0, px0, py0 + ph, P.lgray);

      // Reference Base 2-Hid dashed line
      for (let x = 0; x < pw; x += 3) {
        const v = evalMlpCurve('base', x / pw);
        const yy = py0 + ph - Math.round(((v - 54) / 38) * ph);
        px(pxCtx, px0 + x, yy, P.dgray);
      }

      // Selected variant curve animated up to playhead
      const maxX = opts.reducedMotion ? pw - 1 : Math.max(12, Math.floor((((simTime * 0.28) % 1.15) / 1.0) * pw));
      const drawTo = Math.min(pw - 1, maxX);
      let prevX = px0;
      let prevY = py0 + ph - Math.round(((evalMlpCurve(sel.curveKind, 0) - 54) / 38) * ph);
      for (let x = 1; x <= drawTo; x++) {
        const v = evalMlpCurve(sel.curveKind, x / pw);
        const yy = Math.max(py0 + 1, Math.min(py0 + ph - 1, py0 + ph - Math.round(((v - 54) / 38) * ph)));
        line(pxCtx, prevX, prevY, px0 + x, yy, sel.color);
        prevX = px0 + x;
        prevY = yy;
      }
      pixelCircle(pxCtx, prevX, prevY, 2, P.white, true);

      if (sel.curveKind === 'l1') {
        label(hiCtx, 'EP-50 DIP!', px0 + 52, py0 + 58, 6, P.orange, 'VT323', 'center', 'top');
      } else if (sel.curveKind === 'unnorm') {
        label(hiCtx, 'OVERSHOOT!', px0 + 52, py0 + 12, 6, P.pink, 'VT323', 'center', 'top');
      }

      label(hiCtx, '90%', px0 - 2, py0 + 4, 6, P.lgray, 'VT323', 'right', 'top');
      label(hiCtx, '55%', px0 - 2, py0 + ph - 7, 6, P.lgray, 'VT323', 'right', 'top');
      label(hiCtx, `VS BASE: ${sel.delta}`, 273, 152, 7, sel.color, 'VT323', 'center', 'top');

      drawBottomTakeaway(
        pxCtx,
        hiCtx,
        `${sel.group} · ${sel.label}`,
        `TRN ${sel.trainAcc.toFixed(2)}% · TST ${sel.testAcc.toFixed(2)}% (${sel.delta}) · ${sel.secPerEpoch}`,
        sel.takeaway,
        sel.color
      );
    } else if (study === 'curves') {
      label(
        hiCtx,
        'STUDY 3 · CNN OVERFIT VS GENERALIZATION',
        8,
        22,
        7,
        P.yellow,
        'VT323',
        'left',
        'top'
      );

      const gx = 32;
      const gy = 38;
      const gw = 196;
      const gh = 124;

      rect(pxCtx, gx, gy, gw, gh, P.black);
      outlineRect(pxCtx, gx, gy, gw, gh, P.dgray);

      // Horizontal grid lines for 80%, 90%, 100%
      for (const pct of [80, 90, 100]) {
        const yy = gy + gh - Math.round(((pct - 75) / 26) * gh);
        for (let x = gx + 2; x < gx + gw; x += 4) px(pxCtx, x, yy, P.navy);
        label(hiCtx, `${pct}%`, gx - 3, yy - 3, 6, P.lgray, 'VT323', 'right', 'top');
      }
      label(hiCtx, 'EP 1', gx, gy + gh + 3, 6, P.lgray, 'VT323', 'left', 'top');
      label(hiCtx, 'EP 25', gx + Math.floor(gw / 2), gy + gh + 3, 6, P.lgray, 'VT323', 'center', 'top');
      label(hiCtx, 'EP 50', gx + gw, gy + gh + 3, 6, P.lgray, 'VT323', 'right', 'top');

      const cnnTrain = (f: number) => 77 + 22.05 * (1 - Math.exp(-5.4 * f));
      const cnnTest = (f: number) => 76.5 + 15.62 * (1 - Math.exp(-6.2 * f));
      const dropTrain = (f: number) => 75.5 + 18.37 * (1 - Math.exp(-4.5 * f));
      const dropTest = (f: number) => 76.0 + 17.08 * (1 - Math.exp(-5.0 * f));
      const augTest = (f: number) => 74.5 + 17.17 * (1 - Math.exp(-4.2 * f));

      const mapY = (acc: number) =>
        Math.max(gy + 2, Math.min(gy + gh - 2, gy + gh - Math.round(((acc - 75) / 26) * gh)));

      const animFrac =
        hoverEpochFrac !== null
          ? hoverEpochFrac
          : opts.reducedMotion
            ? 1
            : Math.min(1, ((simTime * 0.22) % 1.25));
      const endX = Math.max(4, Math.round(animFrac * (gw - 2)));

      // Shade overfit gap between CNN Train (99.05%) and CNN Test (92.12%)
      for (let dx = 4; dx <= endX; dx += 2) {
        const f = dx / (gw - 2);
        const yTr = mapY(cnnTrain(f));
        const yTe = mapY(cnnTest(f));
        if (yTe > yTr + 2) {
          dither(pxCtx, gx + dx, yTr + 1, 2, yTe - yTr - 1, P.red, 0.25);
        }
      }

      const plotCurve = (fn: (f: number) => number, col: string) => {
        let pxPrev = gx + 1;
        let pyPrev = mapY(fn(0));
        for (let dx = 2; dx <= endX; dx += 2) {
          const f = dx / (gw - 2);
          const pyCur = mapY(fn(f));
          line(pxCtx, pxPrev, pyPrev, gx + dx, pyCur, col);
          pxPrev = gx + dx;
          pyPrev = pyCur;
        }
        pixelCircle(pxCtx, pxPrev, pyPrev, 2, col, true);
      };

      plotCurve(cnnTrain, P.pink);
      plotCurve(cnnTest, P.orange);
      plotCurve(dropTrain, P.blue);
      plotCurve(dropTest, P.lime);
      plotCurve(augTest, P.yellow);

      // Playhead line
      line(pxCtx, gx + endX, gy + 1, gx + endX, gy + gh - 1, P.white);

      // Right legend & live readout at playhead (x: 234..336, y: 38..168)
      const epNum = Math.max(1, Math.round(animFrac * 50));
      rect(pxCtx, 234, 38, 102, 126, P.navy);
      outlineRect(pxCtx, 234, 38, 102, 126, P.dgray);
      label(hiCtx, `EPOCH ${epNum}/50`, 285, 42, 7, P.white, 'VT323', 'center', 'top');

      const items = [
        { name: 'CNN Trn', val: cnnTrain(animFrac), col: P.pink },
        { name: 'CNN Tst', val: cnnTest(animFrac), col: P.orange },
        { name: 'Drop Trn', val: dropTrain(animFrac), col: P.blue },
        { name: 'Drop Tst', val: dropTest(animFrac), col: P.lime },
        { name: 'Aug Tst', val: augTest(animFrac), col: P.yellow },
      ];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const ly = 56 + i * 16;
        rect(pxCtx, 238, ly + 2, 5, 5, it.col);
        label(hiCtx, it.name, 246, ly, 6, P.lgray, 'VT323', 'left', 'top');
        label(hiCtx, `${it.val.toFixed(1)}%`, 332, ly, 7, it.col, 'VT323', 'right', 'top');
      }

      const gapNow = Math.max(0, cnnTrain(animFrac) - cnnTest(animFrac));
      label(hiCtx, `CNN GAP: ${gapNow.toFixed(2)}%`, 285, 142, 7, P.red, 'VT323', 'center', 'top');
      label(
        hiCtx,
        `DROP GAP: ${Math.abs(dropTrain(animFrac) - dropTest(animFrac)).toFixed(2)}%`,
        285,
        153,
        6,
        P.lime,
        'VT323',
        'center',
        'top'
      );

      drawBottomTakeaway(
        pxCtx,
        hiCtx,
        'OVERFITTING VS GENERALIZATION',
        'CNN GAP 6.93% -> DROPOUT GAP 0.79% (93.08% TEST)',
        'Hover plot to scrub epochs: base CNN memorizes 99.05% train; Dropout & Aug keep gap <1%.',
        P.lime
      );
    } else {
      // Study 4: Transfer Learning & Compute Trade-off
      label(hiCtx, 'STUDY 4 · TRANSFER LEARNING & RUNTIME', 8, 22, 7, P.yellow, 'VT323', 'left', 'top');

      const activeIdx =
        hoveredBar >= 0 && hoveredBar < TRANSFER_ROWS.length
          ? hoveredBar
          : Math.min(TRANSFER_ROWS.length - 1, selectedBar);

      for (let i = 0; i < TRANSFER_ROWS.length; i++) {
        const r = TRANSFER_ROWS[i];
        const ry = 38 + i * 26;
        const isSel = i === activeIdx;

        if (isSel) {
          rect(pxCtx, 4, ry - 2, 204, 23, P.navy);
          outlineRect(pxCtx, 4, ry - 2, 204, 23, P.white);
        }

        label(hiCtx, r.label, 8, ry, 7, isSel ? P.yellow : P.white, 'VT323', 'left', 'top');
        label(hiCtx, `${r.testAcc.toFixed(2)}%`, 204, ry, 7, r.color, 'VT323', 'right', 'top');

        rect(pxCtx, 8, ry + 11, 196, 6, P.black);
        const w = Math.max(3, Math.round(((r.testAcc - 65) / 32) * 196 * reveal));
        rect(pxCtx, 8, ry + 11, w, 6, r.color);
      }

      // Right: Accuracy vs Epoch Time Scatter (x: 214..336, y: 24..168)
      rect(pxCtx, 214, 24, 122, 144, P.black);
      outlineRect(pxCtx, 214, 24, 122, 144, P.dgray);
      label(hiCtx, 'ACC VS TIME (s/ep)', 275, 27, 6, P.lgray, 'VT323', 'center', 'top');

      const sx0 = 226;
      const sy0 = 40;
      const sw = 100;
      const sh = 108;
      line(pxCtx, sx0, sy0 + sh, sx0 + sw, sy0 + sh, P.lgray);
      line(pxCtx, sx0, sy0, sx0, sy0 + sh, P.lgray);

      const pts: ReadonlyArray<{
        tag: string;
        sec: number;
        acc: number;
        col: string;
        dx: number;
        dy: number;
        align: CanvasTextAlign;
      }> = [
        { tag: 'MLP', sec: 6.8, acc: 88.48, col: P.blue, dx: 5, dy: -3, align: 'left' },
        { tag: 'CNN', sec: 100.7, acc: 92.12, col: P.orange, dx: 5, dy: 2, align: 'left' },
        { tag: 'CNN+D', sec: 95.7, acc: 93.08, col: P.lime, dx: 0, dy: -10, align: 'center' },
        { tag: 'CNN+A', sec: 107.6, acc: 91.67, col: P.lavender, dx: 5, dy: 4, align: 'left' },
        { tag: 'RN18 Frz', sec: 195.0, acc: 70.85, col: P.red, dx: -5, dy: -3, align: 'right' },
      ];
      for (const p of pts) {
        const pxX = sx0 + Math.round((p.sec / 215) * sw);
        const pxY = sy0 + sh - Math.round(((p.acc - 68) / 30) * sh);
        pixelCircle(pxCtx, pxX, pxY, 3, p.col, true);
        label(hiCtx, p.tag, pxX + p.dx, pxY + p.dy, 6, p.col, 'VT323', p.align, 'top');
      }
      label(hiCtx, '0s', sx0, sy0 + sh + 3, 6, P.lgray, 'VT323', 'left', 'top');
      label(hiCtx, '215s/ep', sx0 + sw, sy0 + sh + 3, 6, P.lgray, 'VT323', 'right', 'top');

      const sel = TRANSFER_ROWS[activeIdx];
      drawBottomTakeaway(
        pxCtx,
        hiCtx,
        sel.label,
        `TRAIN ${sel.trainAcc !== null ? sel.trainAcc.toFixed(2) + '%' : 'N/A'} · TEST ${sel.testAcc.toFixed(2)}% · ${sel.secPerEpoch}`,
        sel.takeaway,
        sel.color
      );
    }
  };

  const stage = createPixelStage({
    root,
    lowW: 340,
    lowH: 220,
    illustrativeNote: 'COMP 551 Report 3 · FashionMNIST architecture & experimental results',
    update(dt) {
      if (!playing) return;
      simTime += dt * speed;
    },
    draw(pxCtx, hiCtx) {
      drawTopTabs(pxCtx, hiCtx);
      if (view === 'arch') {
        drawArchView(pxCtx, hiCtx);
      } else {
        drawExpView(pxCtx, hiCtx);
      }
    },
    onPointer(evt, lx, ly) {
      if (evt.type === 'leave') {
        if (hoveredBar !== -1 || hoverEpochFrac !== null) {
          hoveredBar = -1;
          hoverEpochFrac = null;
          stage.renderNow();
        }
        return;
      }

      // Clickable top canvas tabs
      if (evt.type === 'click' && ly >= 1 && ly <= 17) {
        if (lx >= 202 && lx <= 257) {
          setView('arch');
          return;
        }
        if (lx >= 258 && lx <= 338) {
          setView('exp');
          return;
        }
      }

      if (view === 'arch') {
        // Click 28x28 input box or left card to cycle FashionMNIST sample
        if (evt.type === 'click' && lx >= 6 && lx <= 72 && ly >= 26 && ly <= 116) {
          sampleIdx = (sampleIdx + 1) % GARMENTS.length;
          stage.renderNow();
        }
        return;
      }

      // Experiments hover & click interactions
      if (study === 'models') {
        let idx = -1;
        if (ly >= 33 && ly < 35 + MODEL_STUDY_ROWS.length * 20) {
          idx = Math.floor((ly - 33) / 20);
        }
        if (idx !== hoveredBar) {
          hoveredBar = idx;
          if (idx >= 0) selectedBar = idx;
          stage.renderNow();
        }
      } else if (study === 'mlp_ablation') {
        let idx = -1;
        if (lx <= 208 && ly >= 34 && ly < 35 + MLP_ABLATION_ROWS.length * 15) {
          idx = Math.floor((ly - 34) / 15);
        }
        if (idx !== hoveredBar) {
          hoveredBar = idx;
          if (idx >= 0) selectedBar = idx;
          stage.renderNow();
        }
      } else if (study === 'curves') {
        if (lx >= 32 && lx <= 228 && ly >= 38 && ly <= 162) {
          hoverEpochFrac = Math.max(0.02, Math.min(1, (lx - 32) / 196));
          stage.renderNow();
        } else if (hoverEpochFrac !== null) {
          hoverEpochFrac = null;
          stage.renderNow();
        }
      } else if (study === 'transfer') {
        let idx = -1;
        if (lx <= 210 && ly >= 36 && ly < 38 + TRANSFER_ROWS.length * 26) {
          idx = Math.floor((ly - 36) / 26);
        }
        if (idx !== hoveredBar) {
          hoveredBar = idx;
          if (idx >= 0) selectedBar = idx;
          stage.renderNow();
        }
      }
    },
  });

  const playbackControls = makePlaybackControls({
    root,
    initialPlaying: playing,
    onPlayToggle(p) {
      playing = p;
    },
    onStep() {
      playing = false;
      simTime += 0.35;
      stage.renderNow();
    },
    onReset() {
      simTime = opts.reducedMotion ? 4.4 : 0;
      hoverEpochFrac = null;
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
          { value: 'arch', label: 'ARCH' },
          { value: 'exp', label: 'EXPERIMENTS' },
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
      value: model,
      options: [
        { value: 'mlp', label: 'Scratch NumPy MLP' },
        { value: 'cnn', label: 'PyTorch 2-Layer CNN' },
        { value: 'resnet', label: 'Pretrained ResNet-18' },
      ],
      onChange(v) {
        model = v === 'mlp' ? 'mlp' : v === 'resnet' ? 'resnet' : 'cnn';
        stage.renderNow();
      },
    },
    {
      type: 'button',
      id: 'sample',
      label: 'SAMPLE',
      onClick() {
        sampleIdx = (sampleIdx + 1) % GARMENTS.length;
        stage.renderNow();
      },
    },
    {
      type: 'toggle',
      id: 'dropout',
      label: 'DROPOUT',
      value: dropout,
      onChange(v) {
        dropout = v;
        stage.renderNow();
      },
    },
    {
      type: 'toggle',
      id: 'augment',
      label: 'AUGMENT',
      value: augment,
      onChange(v) {
        augment = v;
        stage.renderNow();
      },
    },
    {
      type: 'toggle',
      id: 'finetune',
      label: 'FINE-TUNE',
      value: fineTune,
      onChange(v) {
        fineTune = v;
        stage.renderNow();
      },
    },
  ]);

  const expControls = makeControls(root, [
    {
      type: 'select',
      id: 'study',
      label: 'STUDY',
      value: study,
      options: [
        { value: 'models', label: 'Model & Regularization Comparison' },
        { value: 'mlp_ablation', label: 'MLP Depth, Activation & Norm' },
        { value: 'curves', label: 'Overfitting vs Generalization Curves' },
        { value: 'transfer', label: 'Transfer Learning & Speed Trade-off' },
      ],
      onChange(v) {
        study =
          v === 'mlp_ablation'
            ? 'mlp_ablation'
            : v === 'curves'
              ? 'curves'
              : v === 'transfer'
                ? 'transfer'
                : 'models';
        hoveredBar = -1;
        hoverEpochFrac = null;
        selectedBar = study === 'models' ? 6 : study === 'mlp_ablation' ? 4 : 4;
        if (!opts.reducedMotion) simTime = 0;
        stage.renderNow();
      },
    },
  ]);

  syncControlBars();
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
      expControls.destroy();
      archControls.destroy();
      playbackControls.destroy();
      stage.destroy();
    },
  };
};

export default factory;
