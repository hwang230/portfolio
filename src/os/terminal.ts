import { EDUCATION, ENTRIES, ENTRY_BY_ID, Entry, PROFILE, SKILLS } from '../data/resume';

export interface TerminalOptions {
  onOpen: (id: string) => void;
  onExit: () => void;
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

const NEOFETCH_ART = [
  '  +------------------+   hugh@mcgill-soc',
  '  |  > RV32IM_CORE   |   ----------------',
  '  |  > QNS4_NOC      |   OS: HUGH-OS 1.0 (PICO-8)',
  `  |  > CHIPLET_GEM5  |   School: ${EDUCATION.school}`,
  '  |  > SYSTOLIC_PE   |   Degree: B. Eng. EE (Minor AI)',
  `  +------------------+   GPA: ${EDUCATION.gpa}`,
  '        |    |           ISA: RV32IM',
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
  const binDir = mkDir('bin');
  const etcDir = mkDir('etc');

  addNode(root, home);
  addNode(root, binDir);
  addNode(root, etcDir);
  addNode(home, hugh);
  addNode(hugh, expDir);
  addNode(hugh, projDir);

  for (const e of ENTRIES) {
    const targetDir = e.kind === 'project' ? projDir : expDir;
    addNode(targetDir, {
      kind: 'file',
      name: e.fileName,
      executable: true,
      openId: e.id,
      readonly: true,
      content: formatEntryCard(e),
    });
  }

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
    readonly: true,
    content: [
      '# ~/.bashrc — HUGH-OS shell config',
      'export USER="hugh"',
      'export ARCH="rv32im"',
      "alias ll='ls -la'",
    ].join('\n'),
  });

  addNode(etcDir, {
    kind: 'file',
    name: 'os-release',
    readonly: true,
    content: [
      'NAME="HUGH-OS"',
      'VERSION="1.0 (PICO-8 Edition)"',
      'ID=hughos',
      'ARCHITECTURE="rv32im"',
    ].join('\n'),
  });

  for (const b of ['ls', 'cd', 'pwd', 'cat', 'tree', 'open', 'mkdir', 'touch', 'rm', 'echo', 'uname', 'whoami', 'neofetch', 'clear', 'exit']) {
    addNode(binDir, {
      kind: 'file',
      name: b,
      executable: true,
      readonly: true,
      content: `ELF 32-bit LSB executable, UCB RISC-V, Hugh-OS builtin (${b})`,
    });
  }

  return root;
}

const HOME_PATH = '/home/hugh';
const COMMAND_NAMES = [
  'help',
  'ls',
  'll',
  'pwd',
  'cd',
  'cat',
  'tree',
  'open',
  'mkdir',
  'touch',
  'rm',
  'echo',
  'uname',
  'date',
  'history',
  'whoami',
  'neofetch',
  'clear',
  'exit',
];

export function buildTerminalApp(opts: TerminalOptions): HTMLElement {
  const fsRoot = buildVirtualFS();
  let cwd = HOME_PATH;
  let prevCwd = HOME_PATH;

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
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Terminal command input');

  inputRow.append(prompt, input);
  wrap.append(output, inputRow);

  const history: string[] = [];
  let histIdx = -1;

  const formatPromptPath = (path: string): string => {
    if (path === HOME_PATH) return '~';
    if (path.startsWith(HOME_PATH + '/')) return '~' + path.slice(HOME_PATH.length);
    return path || '/';
  };

  const updatePrompt = () => {
    prompt.textContent = `hugh@soc:${formatPromptPath(cwd)}$`;
  };
  updatePrompt();

  const print = (text: string, cls = '') => {
    const line = document.createElement('div');
    line.className = 'term-line' + (cls ? ` ${cls}` : '');
    line.textContent = text;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
  };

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

  print('HUGH-OS Shell v1.1 — supports ls, pwd, cd, cat, tree, open, Tab completion. Type "help".', 'is-info');

  const execSingle = (cmdline: string) => {
    const trimmed = cmdline.trim();
    if (!trimmed) return;

    const tokens = trimmed.split(/\s+/);
    const rawCmd = tokens[0];
    const cmd = rawCmd.toLowerCase();
    const args = tokens.slice(1);

    // Direct path execution, e.g. ./riscv_cpu.exe or ~/projects/riscv_cpu.exe
    if (rawCmd.startsWith('./') || rawCmd.startsWith('../') || rawCmd.startsWith('/') || rawCmd.startsWith('~/')) {
      const { node } = resolveNode(normalizePath(rawCmd));
      if (!node) {
        print(`${rawCmd}: No such file or directory`, 'is-err');
        return;
      }
      if (node.kind === 'dir') {
        prevCwd = cwd;
        const { canonicalPath } = resolveNode(normalizePath(rawCmd));
        cwd = canonicalPath;
        updatePrompt();
        return;
      }
      if (!node.executable) {
        print(`${rawCmd}: Permission denied (not executable; try "cat ${rawCmd}")`, 'is-err');
        return;
      }
      if (node.openId) {
        print(`Launching ${node.name}...`, 'is-info');
        opts.onOpen(node.openId);
      } else {
        print(node.content);
      }
      return;
    }

    if (cmd === 'help') {
      print('Shell commands:');
      print('  pwd                - print current working directory');
      print('  cd [dir|-|~|..]    - change directory (e.g. cd projects, cd ..)');
      print('  ls [-la] [path]    - list directory contents (alias: ll)');
      print('  tree [path]        - display directory tree');
      print('  cat <file>         - view file contents (e.g. cat about.txt)');
      print('  open <file|id|dir> - open simulation/window (or run ./file.exe)');
      print('  mkdir / touch / rm - create or remove session files/folders');
      print('  whoami / neofetch  - profile & system specs');
      print('  history / clear    - command history / clear screen (Ctrl+L)');
      print('  exit               - close terminal window');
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
      const destAbs = normalizePath(targetArg);
      const { node, canonicalPath } = resolveNode(destAbs);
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
        const sorted = Array.from(node.children.values()).sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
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
    } else if (cmd === 'cat') {
      if (args.length === 0) {
        print('Usage: cat <file>', 'is-err');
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
    } else if (cmd === 'open') {
      const rawTarget = args.join(' ').trim();
      if (!rawTarget) {
        print('Usage: open <file|dir|id>  (e.g. open riscv-cpu, open ./riscv_cpu.exe, open .)', 'is-err');
        return;
      }
      // 1. Check virtual path relative to cwd first
      const { node } = resolveNode(normalizePath(rawTarget));
      if (node?.openId) {
        print(`Opening ${node.name || rawTarget}...`, 'is-info');
        opts.onOpen(node.openId);
        return;
      }
      // 2. Fallback to entry id / filename / page name from anywhere
      const lower = rawTarget.toLowerCase();
      if (lower === 'about' || lower === 'about.txt') {
        print('Opening ABOUT.TXT...', 'is-info');
        opts.onOpen('about');
      } else if (lower === 'contact' || lower === 'contact.exe' || lower === 'contact.txt') {
        print('Opening CONTACT.EXE...', 'is-info');
        opts.onOpen('contact');
      } else if (lower === 'experience' || lower === 'projects') {
        print(`Opening ${lower.toUpperCase()}/...`, 'is-info');
        opts.onOpen(lower);
      } else if (ENTRY_BY_ID[lower]) {
        print(`Launching ${ENTRY_BY_ID[lower].fileName}...`, 'is-info');
        opts.onOpen(lower);
      } else {
        const byFile = ENTRIES.find((e) => e.fileName.toLowerCase() === lower);
        if (byFile) {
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
      for (const a of args) {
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
        if (a === '-r' || a === '-rf' || a === '-fr') recursive = true;
        else targets.push(a);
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
    } else if (cmd === 'echo') {
      print(args.join(' '));
    } else if (cmd === 'uname') {
      if (args.includes('-a')) {
        print('HUGH-OS soc 1.0.0-rv32im #1 SMP PREEMPT McGill-EE riscv32 GNU/HUGH-OS');
      } else {
        print('HUGH-OS');
      }
    } else if (cmd === 'date') {
      print(new Date().toString());
    } else if (cmd === 'history') {
      history.forEach((h, i) => print(`  ${String(i + 1).padStart(3)}  ${h}`));
    } else if (cmd === 'whoami') {
      print(`${PROFILE.name} — ${PROFILE.subtitle}`);
      print(`${PROFILE.school} (${PROFILE.location}) | GPA: ${PROFILE.gpa}`);
      print(`${PROFILE.email} | ${PROFILE.github}`);
    } else if (cmd === 'neofetch') {
      for (const l of NEOFETCH_ART) print(l, 'is-info');
    } else if (cmd === 'clear') {
      output.innerHTML = '';
    } else if (cmd === 'exit') {
      opts.onExit();
    } else if (cmd === 'sudo') {
      print('nice try', 'is-err');
    } else {
      print(`command not found: ${rawCmd} (type "help")`, 'is-err');
    }
  };

  const runCommand = (raw: string) => {
    const trimmed = raw.trim();
    print(`hugh@soc:${formatPromptPath(cwd)}$ ${trimmed}`, 'is-cmd');
    if (!trimmed) return;

    history.push(trimmed);
    histIdx = history.length;

    // Support basic "cmd1 && cmd2" chaining
    const segments = trimmed.split('&&');
    for (const seg of segments) {
      execSingle(seg);
    }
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
      // Complete longest shared prefix if any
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

  inputRow.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    runCommand(val);
  });

  input.addEventListener('keydown', (e) => {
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
