import { EDUCATION, ENTRIES, ENTRY_BY_ID, PROFILE, SKILLS } from '../data/resume';

export interface TerminalOptions {
  onOpen: (id: string) => void;
  onExit: () => void;
}

const NEOFETCH_ART = [
  '  +------------------+   hugh@mcgill-soc',
  '  |  > RV32IM_CORE   |   ----------------',
  `  |  > QNS4_NOC      |   OS: HUGH-OS (PICO-8)`,
  `  |  > CHIPLET_GEM5  |   School: ${EDUCATION.school}`,
  `  |  > SYSTOLIC_PE   |   Degree: B. Eng. EE (Minor AI)`,
  `  +------------------+   GPA: ${EDUCATION.gpa}`,
  '        |    |           ISA: RV32IM',
  '     +----------+        Location: Montreal, QC',
  `                         GitHub: ${PROFILE.github}`,
];

export function buildTerminalApp(opts: TerminalOptions): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'term-wrap';

  const output = document.createElement('div');
  output.className = 'term-output';

  const inputRow = document.createElement('form');
  inputRow.className = 'term-input-row';

  const prompt = document.createElement('span');
  prompt.className = 'term-prompt';
  prompt.textContent = 'hugh@soc:~$';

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

  const print = (text: string, cls = '') => {
    const line = document.createElement('div');
    line.className = 'term-line' + (cls ? ` ${cls}` : '');
    line.textContent = text;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
  };

  print('HUGH-OS Terminal v1.0 — type "help" for available commands.', 'is-info');

  const runCommand = (raw: string) => {
    const trimmed = raw.trim();
    print(`hugh@soc:~$ ${trimmed}`, 'is-cmd');
    if (!trimmed) return;

    history.push(trimmed);
    histIdx = history.length;

    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = parts.slice(1).join(' ');

    if (cmd === 'help') {
      print('Commands:');
      print('  help           - show this help');
      print('  ls             - list runnable demos & files');
      print('  open <id>      - launch an app (e.g. open riscv-cpu)');
      print('  whoami         - print profile summary');
      print('  cat about.txt  - print education, awards & skills');
      print('  neofetch       - show system specs');
      print('  clear          - clear terminal');
      print('  exit           - close terminal window');
    } else if (cmd === 'ls') {
      print('EXPERIENCE & RESEARCH:', 'is-info');
      for (const e of ENTRIES.filter((x) => x.kind !== 'project')) {
        print(`  ${e.id.padEnd(16)} (${e.fileName}) — ${e.org ?? ''}`);
      }
      print('PROJECTS:', 'is-info');
      for (const e of ENTRIES.filter((x) => x.kind === 'project')) {
        print(`  ${e.id.padEnd(16)} (${e.fileName}) — ${e.title}`);
      }
      print('PAGES:', 'is-info');
      print('  about            (ABOUT.TXT)');
      print('  contact          (CONTACT.EXE)');
    } else if (cmd === 'open') {
      const target = arg.trim().toLowerCase();
      if (!target) {
        print('Usage: open <id>  (run "ls" to see valid ids)', 'is-err');
      } else if (target === 'about' || target === 'about.txt') {
        print('Opening ABOUT.TXT...', 'is-info');
        opts.onOpen('about');
      } else if (target === 'contact' || target === 'contact.exe') {
        print('Opening CONTACT.EXE...', 'is-info');
        opts.onOpen('contact');
      } else if (ENTRY_BY_ID[target]) {
        print(`Launching ${ENTRY_BY_ID[target].fileName}...`, 'is-info');
        opts.onOpen(target);
      } else {
        const byFile = ENTRIES.find((e) => e.fileName.toLowerCase() === target);
        if (byFile) {
          print(`Launching ${byFile.fileName}...`, 'is-info');
          opts.onOpen(byFile.id);
        } else {
          print(`open: unknown target "${target}". Try "ls".`, 'is-err');
        }
      }
    } else if (cmd === 'whoami') {
      print(`${PROFILE.name} — ${PROFILE.subtitle}`);
      print(`${PROFILE.school} (${PROFILE.location}) | GPA: ${PROFILE.gpa}`);
      print(`${PROFILE.email} | ${PROFILE.github}`);
    } else if (cmd === 'cat') {
      if (arg.toLowerCase() === 'about.txt' || arg.toLowerCase() === 'about') {
        print(`${EDUCATION.degree}`);
        print(`${EDUCATION.school} — ${EDUCATION.location} | GPA: ${EDUCATION.gpa}`);
        print(`Dates: ${EDUCATION.dates}`);
        print(`Awards: ${EDUCATION.awards.join(', ')}`);
        print(`Coursework: ${EDUCATION.coursework.join(', ')} (${EDUCATION.courseworkNote})`);
        print(`Programming: ${SKILLS.programming.join(', ')}`);
        print(`Tools: ${SKILLS.tools.join(', ')}`);
      } else {
        print(`cat: ${arg || '(missing file)'}: No such file (try "cat about.txt")`, 'is-err');
      }
    } else if (cmd === 'neofetch') {
      for (const l of NEOFETCH_ART) print(l, 'is-info');
    } else if (cmd === 'clear') {
      output.innerHTML = '';
    } else if (cmd === 'exit') {
      opts.onExit();
    } else if (cmd === 'sudo') {
      print('nice try', 'is-err');
    } else {
      print(`command not found: ${cmd} (type "help")`, 'is-err');
    }
  };

  inputRow.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    runCommand(val);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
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
