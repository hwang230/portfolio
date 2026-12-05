import { GAME_BY_ID, GAMES } from '../data/games';
import { EDUCATION, ENTRIES, ENTRY_BY_ID, Entry, PROFILE, SKILLS } from '../data/resume';
import { resolvePrivatePhotoCommand } from '../private-photos';

export interface TerminalOptions {
  onOpen: (id: string) => void;
  onExit: () => void;
  onUnlockPhotos: (command: string, password: string) => Promise<boolean>;
  onLockPhotos: () => boolean;
}

interface VFile {
  kind: 'file';
  name: string;
  executable?: boolean;
  openId?: string;
  readonly?: boolean;
  content: string;
}

interface VDir {
  kind: 'dir';
  name: string;
  openId?: string;
  readonly?: boolean;
  children: Map<string, VNode>;
}

type VNode = VFile | VDir;

type Policy = 'FCFS' | 'SJF' | 'RR' | 'RR30' | 'AGING';

interface ScriptProg {
  name: string;
  lines: string[];
  numPages: number;
}

interface PCB {
  pid: number;
  program: ScriptProg;
  pc: number;
  jobLength: number;
  age: number;
  pageTable: number[]; // page -> frame index (-1 if not resident)
}

const FRAME_SIZE = 3; // 3 lines per frame (matches shellmemory.h)
const DEFAULT_MAX_FRAMES = 6; // Frame Store Size = 18 lines (6 frames * 3 lines)
const VARSTORE_SIZE = 10;

const NEOFETCH_ART = [
  '  +------------------+   hugh@mcgill-soc',
  '  |  > RV32IM_CORE   |   ----------------',
  '  |  > QNS4_NOC      |   OS: HUGH-OS / mysh v1.4 (PICO-8)',
  `  |  > CHIPLET_GEM5  |   School: ${EDUCATION.school}`,
  '  |  > SYSTOLIC_PE   |   Degree: B. Eng. EE (Minor AI)',
  `  +------------------+   GPA: ${EDUCATION.gpa}`,
  '        |    |           Kernel: FCFS/SJF/RR/AGING + LRU Paging',
  '     +----------+        Location: Montreal, QC',
  `                         GitHub: ${PROFILE.github}`,
];

function formatEntryCard(e: Entry): string {
  const header = [e.title, e.org, e.location, e.dates].filter(Boolean).join(' · ');
  const bullets = e.bullets.map((b) => `  - ${b}`).join('\n');
  return [
    `[${e.fileName}] ${header}`,
    bullets,
    `  Tags: ${e.tags.join(', ')}`,
    `  Run "open ${e.id}" or "./${e.fileName}" to launch interactive simulation.`,
  ].join('\n');
}

function buildVirtualFS(): VDir {
  const mkDir = (name: string, readonly = true, openId?: string): VDir => ({
    kind: 'dir',
    name,
    readonly,
    openId,
    children: new Map(),
  });

  const addNode = (parent: VDir, node: VNode) => {
    parent.children.set(node.name, node);
  };

  const root = mkDir('');
  const home = mkDir('home');
  const hugh = mkDir('hugh', false);
  const expDir = mkDir('experience', true, 'experience');
  const projDir = mkDir('projects', true, 'projects');
  const mlDir = mkDir('ml_lab', true, 'ml-lab');
  const gamesDir = mkDir('games', true, 'games');
  const scriptsDir = mkDir('scripts', false);
  const binDir = mkDir('bin');
  const etcDir = mkDir('etc');

  addNode(root, home);
  addNode(root, binDir);
  addNode(root, etcDir);
  addNode(home, hugh);
  addNode(hugh, expDir);
  addNode(hugh, projDir);
  addNode(hugh, mlDir);
  addNode(hugh, gamesDir);
  addNode(hugh, scriptsDir);

  for (const e of ENTRIES) {
    const targetDir = e.kind === 'ml' ? mlDir : e.kind === 'project' ? projDir : expDir;
    addNode(targetDir, {
      kind: 'file',
      name: e.fileName,
      executable: true,
      openId: e.id,
      readonly: true,
      content: formatEntryCard(e),
    });
  }

  for (const g of GAMES) {
    const ctrls = g.controls.map((c) => `  ${c.key}: ${c.action}`).join('\n');
    addNode(gamesDir, {
      kind: 'file',
      name: g.fileName,
      executable: true,
      openId: g.id,
      readonly: true,
      content: [
        `[${g.fileName}] ${g.title} — ${g.subtitle}`,
        'Controls:',
        ctrls,
        `  Run "open ${g.id}" or "./${g.fileName}" to launch.`,
      ].join('\n'),
    });
  }

  // Sample scripts for testing Hugh's OS project `source` and `exec` + LRU demand paging!
  addNode(scriptsDir, {
    kind: 'file',
    name: 'prog1.txt',
    readonly: false,
    content: [
      'set p1 alpha',
      'echo P1:init',
      'print p1',
      'echo P1:step4',
      'echo P1:step5',
      'echo P1:step6',
      'echo P1:step7_fault',
      'echo P1:done',
    ].join('\n'),
  });

  addNode(scriptsDir, {
    kind: 'file',
    name: 'prog2.txt',
    readonly: false,
    content: [
      'set p2 beta',
      'echo P2:start',
      'print p2',
      'echo P2:mid',
      'echo P2:done',
    ].join('\n'),
  });

  addNode(scriptsDir, {
    kind: 'file',
    name: 'prog3.txt',
    readonly: false,
    content: [
      'echo P3:short1',
      'echo P3:short2',
      'echo P3:done',
    ].join('\n'),
  });

  addNode(hugh, {
    kind: 'file',
    name: 'about.txt',
    openId: 'about',
    readonly: true,
    content: [
      `${PROFILE.name} — ${EDUCATION.degree}`,
      `${EDUCATION.school} (${EDUCATION.location}) | GPA: ${EDUCATION.gpa}`,
      `Term: ${EDUCATION.dates}`,
      '',
      `Awards: ${EDUCATION.awards.join(', ')}`,
      `Coursework: ${EDUCATION.coursework.join(', ')} (${EDUCATION.courseworkNote})`,
      `Programming: ${SKILLS.programming.join(', ')}`,
      `Tools: ${SKILLS.tools.join(', ')}`,
    ].join('\n'),
  });

  addNode(hugh, {
    kind: 'file',
    name: 'contact.txt',
    openId: 'contact',
    readonly: true,
    content: [
      `Email    : ${PROFILE.email}`,
      `LinkedIn : ${PROFILE.linkedinUrl}`,
      `GitHub   : ${PROFILE.githubUrl}`,
    ].join('\n'),
  });

  addNode(hugh, {
    kind: 'file',
    name: 'contact.exe',
    executable: true,
    openId: 'contact',
    readonly: true,
    content: `Executable: launches CONTACT.EXE window (${PROFILE.email})`,
  });

  addNode(hugh, {
    kind: 'file',
    name: 'skills.txt',
    readonly: true,
    content: [
      `Programming : ${SKILLS.programming.join(', ')}`,
      `Tools       : ${SKILLS.tools.join(', ')}`,
    ].join('\n'),
  });

  addNode(hugh, {
    kind: 'file',
    name: '.bashrc',
    readonly: false,
    content: [
      '# ~/.bashrc — HUGH-OS + mysh config',
      'export USER="hugh"',
      'export ARCH="rv32im"',
      "alias ll='ls -la'",
      '# Try: exec scripts/prog1.txt scripts/prog2.txt scripts/prog3.txt RR',
    ].join('\n'),
  });

  addNode(etcDir, {
    kind: 'file',
    name: 'os-release',
    readonly: true,
    content: [
      'NAME="HUGH-OS (mysh kernel)"',
      'VERSION="1.4 (PICO-8 Edition)"',
      'ID=hughos',
      'ARCHITECTURE="rv32im"',
      'SCHEDULERS="FCFS SJF RR RR30 AGING"',
      'PAGING="Demand Paging + LRU (3 lines/frame)"',
    ].join('\n'),
  });

  const bins = [
    'ls', 'cd', 'pwd', 'cat', 'tree', 'open', 'mkdir', 'touch', 'rm', 'cp', 'mv',
    'grep', 'wc', 'head', 'tail', 'find', 'echo', 'set', 'print', 'source', 'exec',
    'memstat', 'my_ls', 'my_cd', 'my_mkdir', 'my_touch', 'uname', 'whoami', 'neofetch', 'clear', 'quit', 'exit',
  ];
  for (const b of bins) {
    addNode(binDir, {
      kind: 'file',
      name: b,
      executable: true,
      readonly: true,
      content: `ELF 32-bit LSB executable, UCB RISC-V, mysh/HUGH-OS builtin (${b})`,
    });
  }

  return root;
}

const HOME_PATH = '/home/hugh';
const COMMAND_NAMES = [
  'help', 'ls', 'll', 'pwd', 'cd', 'cat', 'tree', 'open',
  'mkdir', 'touch', 'rm', 'cp', 'mv', 'grep', 'wc', 'head', 'tail', 'find',
  'echo', 'set', 'print', 'source', 'exec', 'memstat', 'framesize',
  'my_ls', 'my_cd', 'my_mkdir', 'my_touch',
  'env', 'export', 'uname', 'date', 'history', 'whoami', 'neofetch', 'clear', 'quit', 'exit',
];

function isAlphanum(s: string): boolean {
  return /^[a-zA-Z0-9]+$/.test(s);
}

function validPolicy(raw: string): Policy | null {
  const u = raw.toUpperCase();
  if (u === 'FCFS' || u === 'SJF' || u === 'RR' || u === 'RR30' || u === 'AGING') {
    return u;
  }
  return null;
}

export function buildTerminalApp(opts: TerminalOptions): HTMLElement {
  const fsRoot = buildVirtualFS();
  let cwd = HOME_PATH;
  let prevCwd = HOME_PATH;

  // --- Ported `mysh` OS kernel state (from Hugh's C OS project!) ---
  let maxFrames = DEFAULT_MAX_FRAMES;
  let frameStore: string[][] = Array.from({ length: maxFrames }, () => ['', '', '']);
  let frameUsed: boolean[] = Array.from({ length: maxFrames }, () => false);
  let frameOwner: string[] = Array.from({ length: maxFrames }, () => '');
  let frameLastUsed: number[] = Array.from({ length: maxFrames }, () => -1);
  let usageCounter = 0;
  let pidCounter = 1;

  // Shell variable memory (`set` / `print` / `$var` from shellmemory.c) + env
  const shellVars = new Map<string, string>([
    ['USER', 'hugh'],
    ['HOME', HOME_PATH],
    ['ARCH', 'rv32im'],
    ['SHELL', '/bin/mysh'],
  ]);

  const resetFrameStore = (newFrameCount = maxFrames) => {
    maxFrames = Math.max(2, Math.min(20, newFrameCount));
    frameStore = Array.from({ length: maxFrames }, () => ['', '', '']);
    frameUsed = Array.from({ length: maxFrames }, () => false);
    frameOwner = Array.from({ length: maxFrames }, () => '');
    frameLastUsed = Array.from({ length: maxFrames }, () => -1);
    usageCounter = 0;
  };

  const memSetValue = (k: string, v: string) => {
    if (!shellVars.has(k) && shellVars.size >= VARSTORE_SIZE + 10) {
      // gracefully overwrite oldest user entry if full
      const firstKey = shellVars.keys().next().value;
      if (firstKey) shellVars.delete(firstKey);
    }
    shellVars.set(k, v);
  };

  const memGetValue = (k: string): string | null => {
    return shellVars.has(k) ? shellVars.get(k)! : null;
  };

  // --- DOM Setup ---
  const wrap = document.createElement('div');
  wrap.className = 'term-wrap';

  const output = document.createElement('div');
  output.className = 'term-output';

  const inputRow = document.createElement('form');
  inputRow.className = 'term-input-row';

  const prompt = document.createElement('span');
  prompt.className = 'term-prompt';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'term-input';
  input.autocomplete = 'off';
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('autocorrect', 'off');
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Terminal command input');

  inputRow.append(prompt, input);
  wrap.append(output, inputRow);

  const history: string[] = [];
  let histIdx = -1;
  let inputMode: 'command' | 'password' | 'unlocking' = 'command';
  let privateCommand = '';

  const formatPromptPath = (path: string): string => {
    if (path === HOME_PATH) return '~';
    if (path.startsWith(HOME_PATH + '/')) return '~' + path.slice(HOME_PATH.length);
    return path || '/';
  };

  const updatePrompt = () => {
    if (inputMode === 'password') prompt.textContent = 'Photo password:';
    else if (inputMode === 'unlocking') prompt.textContent = 'Unlocking photos…';
    else prompt.textContent = `hugh@soc:${formatPromptPath(cwd)}$`;
  };

  const setInputMode = (mode: typeof inputMode) => {
    inputMode = mode;
    if (mode === 'command') privateCommand = '';
    input.type = mode === 'command' ? 'text' : 'password';
    input.readOnly = mode === 'unlocking';
    input.setAttribute('aria-label', mode === 'command' ? 'Terminal command input' : 'Photo password');
    updatePrompt();
  };
  updatePrompt();

  // Capture buffer for pipes (`|`) and file redirection (`>`, `>>`)
  let activeCapture: Array<{ text: string; cls: string }> | null = null;

  const print = (text: string, cls = '') => {
    if (activeCapture) {
      activeCapture.push({ text, cls });
      return;
    }
    const line = document.createElement('div');
    line.className = 'term-line' + (cls ? ` ${cls}` : '');
    line.textContent = text;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
  };

  // Boot banner straight from Hugh's shell.c!
  print(
    `HUGH-OS / mysh v1.4 — Frame Store Size = ${maxFrames * FRAME_SIZE}; Variable Store Size = ${VARSTORE_SIZE}`,
    'is-info'
  );
  print(
    'Supports UNIX tools (ls, cd, pwd, cat, grep, pipes |, >) + your C OS shell (set, print, source, exec)! Type "help".',
    'is-info'
  );

  // --- Virtual Filesystem Helpers ---
  const normalizePath = (rawPath: string, baseDir = cwd): string => {
    let p = rawPath.trim();
    if (!p || p === '~') return HOME_PATH;
    if (p.startsWith('~/')) {
      p = HOME_PATH + p.slice(1);
    } else if (!p.startsWith('/')) {
      p = (baseDir === '/' ? '' : baseDir) + '/' + p;
    }
    const segs = p.split('/');
    const stack: string[] = [];
    for (const seg of segs) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        stack.pop();
      } else {
        stack.push(seg);
      }
    }
    return '/' + stack.join('/');
  };

  const resolveNode = (
    absPath: string,
    caseInsensitive = true
  ): { node: VNode | null; canonicalPath: string } => {
    if (absPath === '/') return { node: fsRoot, canonicalPath: '/' };
    const segs = absPath.split('/').filter(Boolean);
    let cur: VNode = fsRoot;
    const resolvedSegs: string[] = [];

    for (const seg of segs) {
      if (cur.kind !== 'dir') return { node: null, canonicalPath: absPath };
      let next = cur.children.get(seg);
      if (!next && caseInsensitive) {
        const lower = seg.toLowerCase();
        for (const [k, v] of cur.children) {
          if (k.toLowerCase() === lower) {
            next = v;
            break;
          }
        }
      }
      if (!next) return { node: null, canonicalPath: absPath };
      resolvedSegs.push(next.name);
      cur = next;
    }
    return { node: cur, canonicalPath: '/' + resolvedSegs.join('/') };
  };

  const getParentAndName = (rawPath: string): { parent: VDir | null; name: string; absPath: string } => {
    const abs = normalizePath(rawPath);
    const idx = abs.lastIndexOf('/');
    const parentPath = idx <= 0 ? '/' : abs.slice(0, idx);
    const name = abs.slice(idx + 1);
    const { node } = resolveNode(parentPath, false);
    if (!node || node.kind !== 'dir' || !name) {
      return { parent: null, name, absPath: abs };
    }
    return { parent: node, name, absPath: abs };
  };

  const writeVirtualFile = (rawPath: string, content: string, append: boolean): boolean => {
    const { parent, name } = getParentAndName(rawPath);
    if (!parent) {
      print(`${rawPath}: No such file or directory`, 'is-err');
      return false;
    }
    const existing = parent.children.get(name);
    if (existing) {
      if (existing.kind === 'dir') {
        print(`${rawPath}: Is a directory`, 'is-err');
        return false;
      }
      if (existing.readonly) {
        print(`${rawPath}: Permission denied (read-only system file)`, 'is-err');
        return false;
      }
      existing.content = append
        ? existing.content
          ? existing.content + '\n' + content
          : content
        : content;
      return true;
    }
    if (parent.readonly) {
      print(`${rawPath}: Permission denied (read-only directory)`, 'is-err');
      return false;
    }
    parent.children.set(name, {
      kind: 'file',
      name,
      readonly: false,
      content,
    });
    return true;
  };

  // --- Ported `mysh` Paging + Scheduler Engine (pcb.c, shellmemory.c, scheduler.c, ready_queue.c) ---
  let schedulerStepGuard = 0;

  const findFreeFrame = (): number => {
    for (let i = 0; i < maxFrames; i++) {
      if (!frameUsed[i]) {
        frameUsed[i] = true;
        return i;
      }
    }
    return -1;
  };

  const pickVictimFrame = (): number => {
    let victim = 0;
    let oldest = frameLastUsed[0];
    for (let f = 1; f < maxFrames; f++) {
      if (frameLastUsed[f] < oldest) {
        oldest = frameLastUsed[f];
        victim = f;
      }
    }
    return victim;
  };

  const loadPageIntoFrame = (prog: ScriptProg, pageNum: number, frameNum: number) => {
    const start = pageNum * FRAME_SIZE;
    frameStore[frameNum] = [
      prog.lines[start] ?? '',
      prog.lines[start + 1] ?? '',
      prog.lines[start + 2] ?? '',
    ];
    frameUsed[frameNum] = true;
    frameOwner[frameNum] = `${prog.name}[p${pageNum}]`;
  };

  const invalidateFrameInPCBs = (victim: number, queue: PCB[], current: PCB | null) => {
    for (const p of queue) {
      for (let i = 0; i < p.pageTable.length; i++) {
        if (p.pageTable[i] === victim) p.pageTable[i] = -1;
      }
    }
    if (current) {
      for (let i = 0; i < current.pageTable.length; i++) {
        if (current.pageTable[i] === victim) current.pageTable[i] = -1;
      }
    }
  };

  const allocateFrameWithEviction = (
    prog: ScriptProg,
    pageNum: number,
    queue: PCB[],
    current: PCB | null,
    silentInitial = false
  ): number => {
    const free = findFreeFrame();
    if (free !== -1) {
      if (!silentInitial) {
        print('Page fault!', 'is-info');
      }
      loadPageIntoFrame(prog, pageNum, free);
      frameLastUsed[free] = usageCounter++;
      return free;
    }
    const victim = pickVictimFrame();
    print('Page fault! Victim page contents:', 'is-info');
    for (let i = 0; i < FRAME_SIZE; i++) {
      if (frameStore[victim][i]) {
        print(frameStore[victim][i]);
      }
    }
    print('End of victim page contents.', 'is-info');
    invalidateFrameInPCBs(victim, queue, current);
    loadPageIntoFrame(prog, pageNum, victim);
    frameLastUsed[victim] = usageCounter++;
    return victim;
  };

  const loadScriptProg = (rawPath: string): ScriptProg | null => {
    const { node, canonicalPath } = resolveNode(normalizePath(rawPath));
    if (!node || node.kind !== 'file') return null;
    const lines = node.content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));
    if (lines.length === 0) return null;
    return {
      name: formatPromptPath(canonicalPath),
      lines,
      numPages: Math.ceil(lines.length / FRAME_SIZE),
    };
  };

  const createPCB = (prog: ScriptProg, existingQueue: PCB[]): PCB => {
    const pcb: PCB = {
      pid: pidCounter++,
      program: prog,
      pc: 0,
      jobLength: prog.lines.length,
      age: prog.lines.length,
      pageTable: Array.from({ length: prog.numPages }, () => -1),
    };
    // Preload first 2 pages just like `loadInitialPages` in Hugh's pcb.c!
    if (prog.numPages >= 1) {
      pcb.pageTable[0] = allocateFrameWithEviction(prog, 0, existingQueue, pcb, true);
    }
    if (prog.numPages >= 2) {
      pcb.pageTable[1] = allocateFrameWithEviction(prog, 1, existingQueue, pcb, true);
    }
    return pcb;
  };

  const insertSJF = (queue: PCB[], p: PCB, requeue: boolean) => {
    let idx = 0;
    if (!requeue) {
      // Place AFTER equal-age processes on initial schedule (matches scheduler.c line 67)
      while (idx < queue.length && queue[idx].age <= p.age) idx++;
    } else {
      // Place BEFORE equal-age processes on AGING requeue (matches scheduler.c line 74)
      while (idx < queue.length && queue[idx].age < p.age) idx++;
    }
    queue.splice(idx, 0, p);
  };

  const runMyshScheduler = (progs: ScriptProg[], policy: Policy) => {
    const readyQueue: PCB[] = [];
    for (const prog of progs) {
      const pcb = createPCB(prog, readyQueue);
      if (policy === 'SJF' || policy === 'AGING') {
        insertSJF(readyQueue, pcb, false);
      } else {
        readyQueue.push(pcb);
      }
    }

    const timeSlice =
      policy === 'RR'
        ? 2
        : policy === 'RR30'
        ? 30
        : policy === 'AGING'
        ? 1
        : Number.MAX_SAFE_INTEGER;

    while (readyQueue.length > 0) {
      if (++schedulerStepGuard > 500) {
        print('mysh: instruction step limit (500) reached — halting scheduler', 'is-err');
        break;
      }

      const current = readyQueue.shift()!;
      let steps = timeSlice;
      let faulted = false;

      while (steps > 0 && current.pc < current.jobLength) {
        steps--;
        const page = Math.floor(current.pc / FRAME_SIZE);
        const offset = current.pc % FRAME_SIZE;
        const frame = current.pageTable[page];

        if (frame === -1) {
          // Demand paging miss -> load page (evicting LRU if needed) and yield slice!
          current.pageTable[page] = allocateFrameWithEviction(
            current.program,
            page,
            readyQueue,
            current,
            false
          );
          faulted = true;
          break;
        }

        frameLastUsed[frame] = usageCounter++;
        const instr = frameStore[frame][offset];
        if (instr) {
          executeChainLine(instr);
        }
        current.pc++;
      }

      if (current.pc >= current.jobLength) {
        continue; // PCB finished!
      }

      if (policy === 'AGING' && !faulted) {
        // Decrease age of waiting processes (matches decrease_process_age in scheduler.c)
        for (const waiting of readyQueue) {
          if (waiting.age > 0) waiting.age--;
        }
        insertSJF(readyQueue, current, true);
      } else if (policy === 'SJF' && faulted) {
        insertSJF(readyQueue, current, false);
      } else {
        readyQueue.push(current);
      }
    }
  };

  // --- Tokenizer & Variable Expansion ---
  const tokenizeArgs = (str: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === quote) quote = null;
        else cur += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (/\s/.test(ch)) {
        if (cur.length > 0) {
          out.push(cur);
          cur = '';
        }
      } else {
        cur += ch;
      }
    }
    if (cur.length > 0) out.push(cur);
    return out;
  };

  const expandToken = (tok: string): string => {
    return tok.replace(/\$([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, name: string) => {
      return memGetValue(name) ?? '';
    });
  };

  // --- Single Command Executor ---
  const execSimpleCommand = (rawSegment: string, stdinText: string | null = null) => {
    const trimmed = rawSegment.trim();
    if (!trimmed) return;

    const rawTokens = tokenizeArgs(trimmed);
    if (rawTokens.length === 0) return;

    const rawCmd = rawTokens[0];
    const cmd = rawCmd.toLowerCase();

    // Special handling for `set VAR VALUE...` before generic $var stripping if needed
    if (cmd === 'set') {
      if (rawTokens.length < 3) {
        print('Usage: set VAR STRING', 'is-err');
        return;
      }
      const varName = rawTokens[1];
      const val = rawTokens.slice(2).map(expandToken).join(' ');
      memSetValue(varName, val);
      return;
    }

    // Special handling for `echo $var` (exact `mysh` behavior: single $var prints blank if missing)
    if (cmd === 'echo') {
      const expanded = rawTokens.slice(1).map(expandToken).join(' ');
      print(expanded);
      return;
    }

    const args = rawTokens.slice(1).map(expandToken);

    // Direct path execution (`./riscv_cpu.exe`, `~/projects/os_kernel.exe`)
    if (
      rawCmd.startsWith('./') ||
      rawCmd.startsWith('../') ||
      rawCmd.startsWith('/') ||
      rawCmd.startsWith('~/')
    ) {
      const { node, canonicalPath } = resolveNode(normalizePath(rawCmd));
      if (!node) {
        print(`${rawCmd}: No such file or directory`, 'is-err');
        return;
      }
      if (node.kind === 'dir') {
        prevCwd = cwd;
        cwd = canonicalPath;
        updatePrompt();
        return;
      }
      if (node.openId && node.executable) {
        print(`Launching ${node.name}...`, 'is-info');
        opts.onOpen(node.openId);
        return;
      }
      // If it's a user script, run via `source`!
      const prog = loadScriptProg(rawCmd);
      if (prog) {
        runMyshScheduler([prog], 'RR');
        return;
      }
      print(`${rawCmd}: Permission denied`, 'is-err');
      return;
    }

    if (cmd === 'help') {
      print('UNIX SHELL COMMANDS:', 'is-info');
      print('  pwd, cd [dir|-|..], ls [-la] (ll), tree [dir], find [dir] [pat]');
      print('  cat, head [-n N], tail [-n N], wc, grep [-i] <pat> [file]');
      print('  mkdir, touch, cp <src> <dst>, mv <src> <dst>, rm [-r] <target>');
      print('  echo, env, export K=V, uname -a, date, whoami, neofetch, history');
      print('  Operators: cmd1 ; cmd2  |  cmd1 && cmd2  |  cmd1 | cmd2  |  > / >>');
      print('');
      print('PORTED C OS PROJECT (mysh) COMMANDS:', 'is-info');
      print('  set VAR VAL / print VAR       - shell variable memory ($VAR expansion)');
      print('  my_ls / my_cd / my_mkdir / my_touch - original mysh syscalls');
      print('  source <script>               - demand-paged script execution');
      print('  exec <p1> [p2 p3] <POLICY>    - multiprocess scheduler + LRU paging!');
      print('     Policies: FCFS | SJF | RR | RR30 | AGING');
      print('     Try: exec scripts/prog1.txt scripts/prog2.txt scripts/prog3.txt RR');
      print('  memstat / framesize <2..20>   - inspect Frame Store & Variable Store');
      print('  open <id|file> / clear / quit - launch GUI window / clear / exit');
    } else if (cmd === 'quit' || cmd === 'exit') {
      if (cmd === 'quit') print('Bye!');
      opts.onExit();
    } else if (cmd === 'print') {
      if (args.length !== 1) {
        print('Usage: print VAR', 'is-err');
        return;
      }
      const val = memGetValue(args[0]);
      print(val ?? 'Variable does not exist', val === null ? 'is-err' : '');
    } else if (cmd === 'source') {
      if (args.length !== 1) {
        print('Usage: source <script>', 'is-err');
        return;
      }
      const prog = loadScriptProg(args[0]);
      if (!prog) {
        print('Bad command: File not found', 'is-err');
        return;
      }
      runMyshScheduler([prog], 'RR');
    } else if (cmd === 'exec') {
      // Matches Hugh's interpreter.c: exec prog1 [prog2 prog3] POLICY [#]
      const cleanArgs = args[args.length - 1] === '#' ? args.slice(0, -1) : args;
      if (cleanArgs.length < 2 || cleanArgs.length > 4) {
        print('Usage: exec <prog1> [prog2] [prog3] <FCFS|SJF|RR|RR30|AGING> [#]', 'is-err');
        return;
      }
      const pol = validPolicy(cleanArgs[cleanArgs.length - 1]);
      if (!pol) {
        print('Invalid policy (choose FCFS, SJF, RR, RR30, or AGING)', 'is-err');
        return;
      }
      const progPaths = cleanArgs.slice(0, -1);
      const progs: ScriptProg[] = [];
      for (const p of progPaths) {
        const loaded = loadScriptProg(p);
        if (!loaded) {
          print(`Bad command: File not found (${p})`, 'is-err');
          return;
        }
        progs.push(loaded);
      }
      runMyshScheduler(progs, pol);
    } else if (cmd === 'memstat') {
      print(`=== mysh Frame Store (${maxFrames} frames x ${FRAME_SIZE} lines = ${maxFrames * FRAME_SIZE}) ===`, 'is-info');
      for (let f = 0; f < maxFrames; f++) {
        if (!frameUsed[f]) {
          print(`  Frame[${f}]: [FREE]`);
        } else {
          const preview = frameStore[f].filter(Boolean).join(' ; ');
          print(`  Frame[${f}] (LRU=${frameLastUsed[f]}, ${frameOwner[f]}): ${preview}`);
        }
      }
      print(`=== mysh Variable Store (${shellVars.size} vars) ===`, 'is-info');
      for (const [k, v] of shellVars) {
        print(`  ${k} = "${v}"`);
      }
    } else if (cmd === 'framesize') {
      const n = Number(args[0]);
      if (!Number.isFinite(n) || n < 2 || n > 20) {
        print(`Current frames: ${maxFrames} (${maxFrames * FRAME_SIZE} lines). Usage: framesize <2..20>`, 'is-info');
        return;
      }
      resetFrameStore(Math.floor(n));
      print(`Frame Store reset: ${maxFrames} frames (${maxFrames * FRAME_SIZE} lines).`, 'is-info');
    } else if (cmd === 'my_ls') {
      // Faithful to Hugh's my_ls(): case-insensitive alphabetical one-per-line including . and ..
      const { node } = resolveNode(cwd);
      if (!node || node.kind !== 'dir') return;
      const names = ['.', '..', ...Array.from(node.children.keys())];
      names.sort((a, b) => {
        const ci = a.toLowerCase().localeCompare(b.toLowerCase());
        return ci !== 0 ? ci : a.localeCompare(b);
      });
      for (const n of names) print(n);
    } else if (cmd === 'my_mkdir') {
      const rawArg = rawTokens[1] ?? '';
      let dirName = rawArg;
      if (rawArg.startsWith('$')) {
        const lookedUp = memGetValue(rawArg.slice(1));
        if (lookedUp === null) {
          print('Bad command: my_mkdir', 'is-err');
          return;
        }
        dirName = lookedUp;
      }
      if (!dirName || !isAlphanum(dirName)) {
        print('Bad command: my_mkdir', 'is-err');
        return;
      }
      const { node: curDir } = resolveNode(cwd);
      if (!curDir || curDir.kind !== 'dir' || curDir.readonly || curDir.children.has(dirName)) {
        print('Bad command: my_mkdir', 'is-err');
        return;
      }
      curDir.children.set(dirName, { kind: 'dir', name: dirName, readonly: false, children: new Map() });
    } else if (cmd === 'my_touch') {
      const name = args[0] ?? '';
      if (!name || !isAlphanum(name)) {
        print('Bad command: my_touch', 'is-err');
        return;
      }
      const { node: curDir } = resolveNode(cwd);
      if (!curDir || curDir.kind !== 'dir' || curDir.readonly) {
        print('Bad command: my_touch', 'is-err');
        return;
      }
      if (!curDir.children.has(name)) {
        curDir.children.set(name, { kind: 'file', name, readonly: false, content: '' });
      }
    } else if (cmd === 'my_cd') {
      const name = args[0] ?? '';
      if (!name || !isAlphanum(name)) {
        print('Bad command: my_cd', 'is-err');
        return;
      }
      const { node, canonicalPath } = resolveNode(normalizePath(name));
      if (!node || node.kind !== 'dir') {
        print('Bad command: my_cd', 'is-err');
        return;
      }
      prevCwd = cwd;
      cwd = canonicalPath;
      updatePrompt();
    } else if (cmd === 'pwd') {
      print(cwd);
    } else if (cmd === 'cd') {
      const targetArg = args[0] ?? '~';
      if (args.length > 1) {
        print('cd: too many arguments', 'is-err');
        return;
      }
      if (targetArg === '-') {
        const next = prevCwd;
        prevCwd = cwd;
        cwd = next;
        updatePrompt();
        print(cwd);
        return;
      }
      const { node, canonicalPath } = resolveNode(normalizePath(targetArg));
      if (!node) {
        print(`cd: ${targetArg}: No such file or directory`, 'is-err');
      } else if (node.kind !== 'dir') {
        print(`cd: ${targetArg}: Not a directory`, 'is-err');
      } else {
        prevCwd = cwd;
        cwd = canonicalPath;
        updatePrompt();
      }
    } else if (cmd === 'ls' || cmd === 'll') {
      let showAll = cmd === 'll';
      let showLong = cmd === 'll';
      const paths: string[] = [];

      for (const a of args) {
        if (a.startsWith('-') && a.length > 1) {
          for (const ch of a.slice(1)) {
            if (ch === 'a') showAll = true;
            else if (ch === 'l') showLong = true;
          }
        } else {
          paths.push(a);
        }
      }
      if (paths.length === 0) paths.push('.');

      const formatItem = (node: VNode, displayName?: string): string => {
        const name = displayName ?? node.name;
        const suffix = node.kind === 'dir' ? '/' : node.executable ? '*' : '';
        if (!showLong) return name + suffix;
        const perms =
          node.kind === 'dir'
            ? 'drwxr-xr-x'
            : node.executable
            ? '-rwxr-xr-x'
            : '-rw-r--r--';
        const size =
          node.kind === 'dir'
            ? String(node.children.size * 64).padStart(5)
            : String(node.content.length).padStart(5);
        return `${perms}  hugh  staff  ${size}  ${name}${suffix}`;
      };

      paths.forEach((p, idx) => {
        const { node, canonicalPath } = resolveNode(normalizePath(p));
        if (!node) {
          print(`ls: cannot access '${p}': No such file or directory`, 'is-err');
          return;
        }
        if (paths.length > 1) {
          if (idx > 0) print('');
          print(`${formatPromptPath(canonicalPath)}:`, 'is-info');
        }
        if (node.kind === 'file') {
          print(formatItem(node));
          return;
        }
        const entries: Array<{ name: string; node: VNode }> = [];
        if (showAll) {
          entries.push({ name: '.', node });
          entries.push({ name: '..', node });
        }
        const sorted = Array.from(node.children.values()).sort((a, b) =>
          a.kind !== b.kind ? (a.kind === 'dir' ? -1 : 1) : a.name.localeCompare(b.name)
        );
        for (const child of sorted) {
          if (!showAll && child.name.startsWith('.')) continue;
          entries.push({ name: child.name, node: child });
        }
        if (showLong) {
          for (const e of entries) {
            print(formatItem(e.node, e.name), e.node.kind === 'dir' ? 'is-info' : '');
          }
        } else {
          const row = entries
            .map((e) => e.name + (e.node.kind === 'dir' ? '/' : e.node.executable ? '*' : ''))
            .join('   ');
          if (row) print(row);
        }
      });
    } else if (cmd === 'tree') {
      const target = args[0] ?? '.';
      const { node, canonicalPath } = resolveNode(normalizePath(target));
      if (!node) {
        print(`tree: '${target}': No such file or directory`, 'is-err');
        return;
      }
      print(formatPromptPath(canonicalPath), 'is-info');
      const walk = (dir: VDir, prefix: string) => {
        const kids = Array.from(dir.children.values())
          .filter((n) => !n.name.startsWith('.'))
          .sort((a, b) => (a.kind !== b.kind ? (a.kind === 'dir' ? -1 : 1) : a.name.localeCompare(b.name)));
        kids.forEach((child, i) => {
          const last = i === kids.length - 1;
          const branch = last ? '└── ' : '├── ';
          const suffix = child.kind === 'dir' ? '/' : child.executable ? '*' : '';
          print(prefix + branch + child.name + suffix);
          if (child.kind === 'dir') {
            walk(child, prefix + (last ? '    ' : '│   '));
          }
        });
      };
      if (node.kind === 'dir') walk(node, '');
    } else if (cmd === 'find') {
      const startDir = args[0] && !args[0].startsWith('-') ? args[0] : '.';
      const pattern = (args[1] ?? '').toLowerCase();
      const { node, canonicalPath } = resolveNode(normalizePath(startDir));
      if (!node) {
        print(`find: '${startDir}': No such file or directory`, 'is-err');
        return;
      }
      const walkFind = (n: VNode, curPath: string) => {
        if (!pattern || n.name.toLowerCase().includes(pattern)) {
          print(formatPromptPath(curPath));
        }
        if (n.kind === 'dir') {
          for (const child of n.children.values()) {
            walkFind(child, (curPath === '/' ? '' : curPath) + '/' + child.name);
          }
        }
      };
      walkFind(node, canonicalPath);
    } else if (cmd === 'cat') {
      if (args.length === 0) {
        if (stdinText !== null) {
          for (const l of stdinText.split('\n')) print(l);
        } else {
          print('Usage: cat <file>', 'is-err');
        }
        return;
      }
      for (const a of args) {
        const { node } = resolveNode(normalizePath(a));
        if (!node) {
          print(`cat: ${a}: No such file or directory`, 'is-err');
        } else if (node.kind === 'dir') {
          print(`cat: ${a}: Is a directory`, 'is-err');
        } else {
          for (const line of node.content.split('\n')) print(line);
        }
      }
    } else if (cmd === 'head' || cmd === 'tail') {
      let count = 5;
      const files: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '-n' && args[i + 1]) {
          count = Math.max(1, Number(args[++i]) || 5);
        } else if (/^-\d+$/.test(args[i])) {
          count = Math.max(1, Number(args[i].slice(1)));
        } else {
          files.push(args[i]);
        }
      }
      const getLines = (): string[] | null => {
        if (files.length === 0) return stdinText !== null ? stdinText.split('\n') : null;
        const { node } = resolveNode(normalizePath(files[0]));
        if (!node) {
          print(`${cmd}: ${files[0]}: No such file or directory`, 'is-err');
          return null;
        }
        if (node.kind === 'dir') {
          print(`${cmd}: ${files[0]}: Is a directory`, 'is-err');
          return null;
        }
        return node.content.split('\n');
      };
      const lines = getLines();
      if (!lines) {
        print(`Usage: ${cmd} [-n N] <file>`, 'is-err');
        return;
      }
      const slice = cmd === 'head' ? lines.slice(0, count) : lines.slice(-count);
      for (const l of slice) print(l);
    } else if (cmd === 'wc') {
      const target = args.find((a) => !a.startsWith('-'));
      let content: string | null = stdinText;
      let labelName = '';
      if (target) {
        const { node } = resolveNode(normalizePath(target));
        if (!node) {
          print(`wc: ${target}: No such file or directory`, 'is-err');
          return;
        }
        if (node.kind === 'dir') {
          print(`wc: ${target}: Is a directory`, 'is-err');
          return;
        }
        content = node.content;
        labelName = ` ${target}`;
      }
      if (content === null) {
        print('Usage: wc <file>', 'is-err');
        return;
      }
      const lines = content.length === 0 ? 0 : content.split('\n').length;
      const words = content.trim() ? content.trim().split(/\s+/).length : 0;
      const bytes = content.length;
      print(`  ${String(lines).padStart(4)}  ${String(words).padStart(5)}  ${String(bytes).padStart(6)}${labelName}`);
    } else if (cmd === 'grep') {
      let ignoreCase = false;
      const rest: string[] = [];
      for (const a of args) {
        if (a === '-i') ignoreCase = true;
        else rest.push(a);
      }
      const pat = rest[0];
      if (!pat) {
        print('Usage: grep [-i] <pattern> [file]', 'is-err');
        return;
      }
      const needle = ignoreCase ? pat.toLowerCase() : pat;
      const matchLine = (line: string) =>
        (ignoreCase ? line.toLowerCase() : line).includes(needle);

      if (rest.length === 1 && stdinText !== null) {
        for (const line of stdinText.split('\n')) {
          if (matchLine(line)) print(line);
        }
        return;
      }
      if (rest.length < 2) {
        print('Usage: grep [-i] <pattern> <file>', 'is-err');
        return;
      }
      const multi = rest.length > 2;
      for (const f of rest.slice(1)) {
        const { node } = resolveNode(normalizePath(f));
        if (!node) {
          print(`grep: ${f}: No such file or directory`, 'is-err');
        } else if (node.kind === 'dir') {
          print(`grep: ${f}: Is a directory`, 'is-err');
        } else {
          for (const line of node.content.split('\n')) {
            if (matchLine(line)) {
              print(multi ? `${f}:${line}` : line);
            }
          }
        }
      }
    } else if (cmd === 'cp' || cmd === 'mv') {
      if (args.length !== 2) {
        print(`Usage: ${cmd} <src> <dst>`, 'is-err');
        return;
      }
      const [srcRaw, dstRaw] = args;
      const { node: srcNode } = resolveNode(normalizePath(srcRaw));
      if (!srcNode) {
        print(`${cmd}: cannot stat '${srcRaw}': No such file or directory`, 'is-err');
        return;
      }
      if (srcNode.kind === 'dir') {
        print(`${cmd}: '${srcRaw}' is a directory`, 'is-err');
        return;
      }
      // Check if dst is an existing directory
      const { node: dstExisting } = resolveNode(normalizePath(dstRaw));
      const finalDst =
        dstExisting && dstExisting.kind === 'dir'
          ? (normalizePath(dstRaw) === '/' ? '' : normalizePath(dstRaw)) + '/' + srcNode.name
          : dstRaw;

      if (!writeVirtualFile(finalDst, srcNode.content, false)) return;

      if (cmd === 'mv') {
        if (srcNode.readonly) {
          print(`mv: copied '${srcRaw}', but source is read-only protected`, 'is-info');
        } else {
          const { parent, name } = getParentAndName(srcRaw);
          parent?.children.delete(name);
        }
      }
    } else if (cmd === 'open') {
      const rawTarget = args.join(' ').trim();
      if (!rawTarget) {
        print('Usage: open <file|dir|id>  (e.g. open riscv-cpu, open ./riscv_cpu.exe, open .)', 'is-err');
        return;
      }
      const { node } = resolveNode(normalizePath(rawTarget));
      if (node?.openId) {
        print(`Opening ${node.name || rawTarget}...`, 'is-info');
        opts.onOpen(node.openId);
        return;
      }
      const lower = rawTarget.toLowerCase();
      if (lower === 'about' || lower === 'about.txt') {
        print('Opening ABOUT.TXT...', 'is-info');
        opts.onOpen('about');
      } else if (lower === 'contact' || lower === 'contact.exe' || lower === 'contact.txt') {
        print('Opening CONTACT.EXE...', 'is-info');
        opts.onOpen('contact');
      } else if (lower === 'experience' || lower === 'projects' || lower === 'games') {
        print(`Opening ${lower.toUpperCase()}/...`, 'is-info');
        opts.onOpen(lower);
      } else if (lower === 'ml_lab' || lower === 'ml-lab') {
        print('Opening ML_LAB/...', 'is-info');
        opts.onOpen('ml-lab');
      } else if (GAME_BY_ID[lower]) {
        print(`Launching ${GAME_BY_ID[lower].fileName}...`, 'is-info');
        opts.onOpen(lower);
      } else if (ENTRY_BY_ID[lower]) {
        print(`Launching ${ENTRY_BY_ID[lower].fileName}...`, 'is-info');
        opts.onOpen(lower);
      } else {
        const byFile = ENTRIES.find((e) => e.fileName.toLowerCase() === lower);
        const gameByFile = GAMES.find((g) => g.fileName.toLowerCase() === lower);
        if (gameByFile) {
          print(`Launching ${gameByFile.fileName}...`, 'is-info');
          opts.onOpen(gameByFile.id);
        } else if (byFile) {
          print(`Launching ${byFile.fileName}...`, 'is-info');
          opts.onOpen(byFile.id);
        } else {
          print(`open: unknown target "${rawTarget}". Try "ls" or "tree ~".`, 'is-err');
        }
      }
    } else if (cmd === 'mkdir') {
      if (args.length === 0) {
        print('mkdir: missing operand', 'is-err');
        return;
      }
      for (const a of args.filter((x) => !x.startsWith('-'))) {
        const { parent, name } = getParentAndName(a);
        if (!parent) {
          print(`mkdir: cannot create directory '${a}': No such file or directory`, 'is-err');
        } else if (parent.readonly) {
          print(`mkdir: cannot create directory '${a}': Permission denied (read-only dir)`, 'is-err');
        } else if (parent.children.has(name)) {
          print(`mkdir: cannot create directory '${a}': File exists`, 'is-err');
        } else {
          parent.children.set(name, { kind: 'dir', name, readonly: false, children: new Map() });
        }
      }
    } else if (cmd === 'touch') {
      if (args.length === 0) {
        print('touch: missing file operand', 'is-err');
        return;
      }
      for (const a of args) {
        const { parent, name } = getParentAndName(a);
        if (!parent) {
          print(`touch: cannot touch '${a}': No such file or directory`, 'is-err');
        } else if (!parent.children.has(name)) {
          if (parent.readonly) {
            print(`touch: cannot touch '${a}': Permission denied (read-only dir)`, 'is-err');
          } else {
            parent.children.set(name, { kind: 'file', name, readonly: false, content: '' });
          }
        }
      }
    } else if (cmd === 'rm') {
      let recursive = false;
      const targets: string[] = [];
      for (const a of args) {
        if (a === '-r' || a === '-rf' || a === '-fr' || a === '-f') {
          if (a.includes('r')) recursive = true;
        } else {
          targets.push(a);
        }
      }
      if (targets.length === 0) {
        print('rm: missing operand', 'is-err');
        return;
      }
      for (const t of targets) {
        const { parent, name } = getParentAndName(t);
        const existing = parent?.children.get(name);
        if (!parent || !existing) {
          print(`rm: cannot remove '${t}': No such file or directory`, 'is-err');
        } else if (existing.readonly) {
          print(`rm: cannot remove '${t}': Permission denied (protected system file)`, 'is-err');
        } else if (existing.kind === 'dir' && !recursive) {
          print(`rm: cannot remove '${t}': Is a directory (use -r)`, 'is-err');
        } else {
          parent.children.delete(name);
        }
      }
    } else if (cmd === 'env') {
      for (const [k, v] of shellVars) {
        print(`${k}=${v}`);
      }
    } else if (cmd === 'export') {
      for (const a of args) {
        const eq = a.indexOf('=');
        if (eq > 0) {
          memSetValue(a.slice(0, eq), a.slice(eq + 1));
        }
      }
    } else if (cmd === 'uname') {
      if (args.includes('-a')) {
        print('HUGH-OS soc 1.4.0-mysh-rv32im #1 SMP PREEMPT McGill-EE riscv32 GNU/HUGH-OS');
      } else {
        print('HUGH-OS');
      }
    } else if (cmd === 'date') {
      print(new Date().toString());
    } else if (cmd === 'history') {
      history.forEach((h, i) => print(`  ${String(i + 1).padStart(3)}  ${h}`));
    } else if (cmd === 'whoami') {
      print(`${PROFILE.name} — ${PROFILE.subtitle}`);
      print(`${PROFILE.school} (${PROFILE.location}) | GPA: ${EDUCATION.gpa}`);
      print(`${PROFILE.email} | ${PROFILE.github}`);
    } else if (cmd === 'neofetch') {
      for (const l of NEOFETCH_ART) print(l, 'is-info');
    } else if (cmd === 'clear') {
      output.innerHTML = '';
    } else if (cmd === 'sudo') {
      print('nice try', 'is-err');
    } else {
      print(`Unknown Command: ${rawCmd} (type "help")`, 'is-err');
    }
  };

  // Supports pipes (`cmd1 | cmd2`) and output redirection (`> file`, `>> file`)
  const executePipeline = (pipelineStr: string) => {
    // Check trailing `>> file` or `> file` outside quotes
    let redirectFile: string | null = null;
    let appendMode = false;
    let core = pipelineStr;

    const redirMatch = pipelineStr.match(/^(.*?)(>>|>)\s*([^\s>|;]+)\s*$/);
    if (redirMatch) {
      core = redirMatch[1];
      appendMode = redirMatch[2] === '>>';
      redirectFile = expandToken(redirMatch[3]);
    }

    const stages = core.split('|').map((s) => s.trim()).filter(Boolean);
    if (stages.length === 0) return;

    if (stages.length === 1 && !redirectFile) {
      execSimpleCommand(stages[0], null);
      return;
    }

    let pipedInput: string | null = null;
    let lastCaptured: Array<{ text: string; cls: string }> = [];

    for (let i = 0; i < stages.length; i++) {
      const isLast = i === stages.length - 1;
      if (!isLast || redirectFile) {
        const prevCap = activeCapture;
        const buf: Array<{ text: string; cls: string }> = [];
        activeCapture = buf;
        try {
          execSimpleCommand(stages[i], pipedInput);
        } finally {
          activeCapture = prevCap;
        }
        lastCaptured = buf;
        pipedInput = buf.map((b) => b.text).join('\n');
      } else {
        execSimpleCommand(stages[i], pipedInput);
      }
    }

    if (redirectFile) {
      const errors = lastCaptured.filter((b) => b.cls === 'is-err');
      const normal = lastCaptured.filter((b) => b.cls !== 'is-err');
      for (const e of errors) print(e.text, e.cls);
      writeVirtualFile(redirectFile, normal.map((b) => b.text).join('\n'), appendMode);
    }
  };

  // Supports both `;` chaining (from Hugh's shell.c!) and `&&` chaining
  const executeChainLine = (line: string) => {
    const semiParts = line.split(';');
    for (const sp of semiParts) {
      const andParts = sp.split('&&');
      for (const ap of andParts) {
        if (ap.trim()) executePipeline(ap);
      }
    }
  };

  const runCommand = async (raw: string) => {
    const trimmed = raw.trim();
    if (/^[a-z][a-z0-9_]*$/i.test(trimmed) && !COMMAND_NAMES.includes(trimmed.toLowerCase())) {
      input.readOnly = true;
      const photoCommand = await resolvePrivatePhotoCommand(trimmed).finally(() => {
        input.readOnly = false;
      });
      if (photoCommand) {
        if (!opts.onLockPhotos()) {
          privateCommand = photoCommand;
          setInputMode('password');
        }
        return;
      }
    }
    print(`hugh@soc:${formatPromptPath(cwd)}$ ${trimmed}`, 'is-cmd');
    if (!trimmed) return;

    history.push(trimmed);
    histIdx = history.length;
    schedulerStepGuard = 0;

    executeChainLine(trimmed);
  };

  const handleTabComplete = () => {
    const val = input.value;
    const endsWithSpace = /\s$/.test(val);
    const parts = val.trimStart().split(/\s+/);

    if (parts.length <= 1 && !endsWithSpace) {
      const prefix = parts[0] ?? '';
      if (!prefix.includes('/')) {
        const matches = COMMAND_NAMES.filter((c) => c.startsWith(prefix.toLowerCase()));
        if (matches.length === 1) {
          input.value = matches[0] + ' ';
        } else if (matches.length > 1) {
          print(`hugh@soc:${formatPromptPath(cwd)}$ ${val}`, 'is-cmd');
          print(matches.join('  '));
        }
        return;
      }
    }

    const rawPartial = endsWithSpace ? '' : parts[parts.length - 1] ?? '';
    const slashIdx = rawPartial.lastIndexOf('/');
    const dirPart = slashIdx >= 0 ? rawPartial.slice(0, slashIdx + 1) : '';
    const namePrefix = slashIdx >= 0 ? rawPartial.slice(slashIdx + 1) : rawPartial;

    const searchDirAbs = dirPart ? normalizePath(dirPart) : cwd;
    const { node } = resolveNode(searchDirAbs);
    if (!node || node.kind !== 'dir') return;

    const candidates = Array.from(node.children.values())
      .filter((c) => (namePrefix.startsWith('.') ? true : !c.name.startsWith('.')))
      .filter((c) => c.name.toLowerCase().startsWith(namePrefix.toLowerCase()));

    if (candidates.length === 1) {
      const match = candidates[0];
      const completed = dirPart + match.name + (match.kind === 'dir' ? '/' : ' ');
      const head = endsWithSpace ? val : val.slice(0, val.length - rawPartial.length);
      input.value = head + completed;
    } else if (candidates.length > 1) {
      let shared = candidates[0].name;
      for (const c of candidates.slice(1)) {
        let i = 0;
        while (i < shared.length && i < c.name.length && shared[i].toLowerCase() === c.name[i].toLowerCase()) {
          i++;
        }
        shared = shared.slice(0, i);
      }
      if (shared.length > namePrefix.length) {
        const head = endsWithSpace ? val : val.slice(0, val.length - rawPartial.length);
        input.value = head + dirPart + shared;
      } else {
        print(`hugh@soc:${formatPromptPath(cwd)}$ ${val}`, 'is-cmd');
        print(candidates.map((c) => c.name + (c.kind === 'dir' ? '/' : '')).join('  '));
      }
    }
  };

  inputRow.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (input.readOnly) return;
    const val = input.value;
    input.value = '';
    if (inputMode === 'command') {
      await runCommand(val);
    } else if (inputMode === 'password' && val) {
      setInputMode('unlocking');
      try {
        if (await opts.onUnlockPhotos(privateCommand, val)) {
          setInputMode('command');
        } else {
          setInputMode('password');
          prompt.textContent = 'Incorrect password:';
          input.setAttribute('aria-label', 'Incorrect photo password. Try again');
        }
      } catch {
        setInputMode('password');
        prompt.textContent = 'Unlock failed:';
        input.setAttribute('aria-label', 'Photo unlock failed. Try again');
      }
    }
  });

  input.addEventListener('keydown', (e) => {
    if (inputMode !== 'command') {
      if (e.key === 'Escape' && inputMode === 'password') {
        e.preventDefault();
        e.stopPropagation();
        input.value = '';
        setInputMode('command');
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      handleTabComplete();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      output.innerHTML = '';
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length > 0) {
        histIdx = Math.max(0, histIdx - 1);
        input.value = history[histIdx] ?? '';
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx < history.length - 1) {
        histIdx++;
        input.value = history[histIdx] ?? '';
      } else {
        histIdx = history.length;
        input.value = '';
      }
    }
  });

  wrap.addEventListener('click', () => input.focus());
  window.setTimeout(() => input.focus(), 40);

  return wrap;
}
