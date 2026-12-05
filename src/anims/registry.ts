import type { AnimFactory } from './types';

export const ANIM_REGISTRY: Record<string, () => Promise<{ default: AnimFactory }>> = {
  'qualcomm-noc': () => import('./qualcomm-noc'),
  'tsmc-fab': () => import('./tsmc-fab'),
  'robot-hospital': () => import('./robot-hospital'),
  'riscv-cpu': () => import('./riscv-cpu'),
  'chiplet-noc': () => import('./chiplet-noc'),
  'hwsw-accel': () => import('./hwsw-accel'),
  systolic: () => import('./systolic'),
  'os-sim': () => import('./os-sim'),
  'ml-vision': () => import('./ml-vision'),
  'ml-nlp': () => import('./ml-nlp'),
  'piano-game': () => import('./piano-game'),
  'basketball-game': () => import('./basketball-game'),
};
