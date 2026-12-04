const BOOT_LINES = [
  'HUGH-BIOS v3.79 (RV32IM / SoC Edition)',
  'McGill Electrical Engineering — Minor in AI',
  'Memory Test : 640K L1 + 16384K L2 OK',
  'Init NoC    : QNS4 / AXI-TLM / Chiplet Mesh ... OK',
  'Init Core   : RV32I/M Out-of-Order Pipeline ... OK',
  'Init Accel  : SystemC MatMul + Systolic PE  ... OK',
  'Mount FS    : /experience /projects /about  ... OK',
  '',
  'Booting HUGH-OS Desktop...',
];

export function runBootSequence(
  parent: HTMLElement,
  opts: { skip?: boolean }
): Promise<void> {
  if (opts.skip) return Promise.resolve();

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'boot-overlay';
    overlay.setAttribute('role', 'status');

    const pre = document.createElement('pre');
    pre.className = 'boot-lines';

    const skipHint = document.createElement('div');
    skipHint.className = 'boot-skip';
    skipHint.textContent = '[ click or press any key to skip ]';

    overlay.append(pre, skipHint);
    parent.appendChild(overlay);

    let done = false;
    let idx = 0;
    const timers: number[] = [];

    const finish = () => {
      if (done) return;
      done = true;
      for (const id of timers) window.clearTimeout(id);
      window.removeEventListener('keydown', finish);
      overlay.removeEventListener('click', finish);
      overlay.remove();
      resolve();
    };

    window.addEventListener('keydown', finish);
    overlay.addEventListener('click', finish);

    const stepMs = 115;
    for (let i = 0; i < BOOT_LINES.length; i++) {
      const tid = window.setTimeout(() => {
        if (done) return;
        idx++;
        pre.textContent = BOOT_LINES.slice(0, idx).join('\n');
      }, i * stepMs);
      timers.push(tid);
    }

    timers.push(window.setTimeout(finish, BOOT_LINES.length * stepMs + 220));
  });
}
