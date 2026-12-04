export interface Entry {
  id: string;
  kind: 'experience' | 'research' | 'project';
  title: string;
  org?: string;
  role?: string;
  location?: string;
  dates?: string;
  bullets: string[];
  tags: string[];
  hint: string;
  fileName: string;
}

export const PROFILE = {
  name: 'Hugh Wang',
  subtitle: 'B. Eng. Electrical Engineering, Minor in Artificial Intelligence',
  school: 'McGill University',
  location: 'Montreal, QC',
  gpa: '3.79/4.00',
  dates: 'Sept. 2022 – Apr. 2028 (Expected)',
  email: 'wanghugh0307@gmail.com',
  linkedin: 'linkedin.com/in/hugh-wang',
  linkedinUrl: 'https://linkedin.com/in/hugh-wang',
  github: 'github.com/hwang230',
  githubUrl: 'https://github.com/hwang230',
} as const;

export const EDUCATION = {
  degree: 'B. Eng. Electrical Engineering, Minor in Artificial Intelligence',
  school: 'McGill University',
  location: 'Montreal, QC',
  gpa: '3.79/4.00',
  dates: 'Sept. 2022 – Apr. 2028 (Expected)',
  coursework: [
    'Applied Machine Learning*',
    'Deep Learning*',
    'Design of Multiprocessor SoC*',
    'Applied Robotics*',
    'Microelectronics',
    'Operating Systems',
    'Computer Architecture',
    'Digital Systems',
  ],
  courseworkNote: '* for graduate courses',
  awards: [
    'Dean’s Honour List',
    'Professor Martin Levine Scholarship (2025-2026)',
  ],
} as const;

export const SKILLS = {
  programming: [
    'C/C++',
    'VHDL/Verilog/SystemVerilog',
    'Python',
    'ARM Assembly',
    'Bash',
    'Tcl',
  ],
  tools: [
    'SystemC/TLM',
    'Quartus',
    'Timeloop',
    'Accelergy',
    'LTspice',
    'Linux',
    'Git',
  ],
} as const;

export const ENTRIES: Entry[] = [
  {
    id: 'qualcomm-noc',
    kind: 'experience',
    title: 'System Engineering Intern - Low Power AI',
    org: 'Qualcomm',
    role: 'System Engineering Intern - Low Power AI',
    location: 'Markham, Ontario',
    dates: 'Jun. 2026 – Current',
    bullets: [
      'Modeled read/write transactions using the QNS4 on-chip protocol, analyzing latency and bandwidth across configurable SoC traffic patterns using AXI-like transaction semantics.',
      'Integrated DCVS bandwidth-voting logic into the TLM traffic-generator layer to model dynamic bandwidth requests from multiple SoC initiators during architecture simulation.',
      'Developing a modular, AI-assisted framework to generate reusable transaction streams from Excel use cases, automate simulations and result collection, and identify NoC defects.',
      'Parsed NoC connectivity documentation to calculate minimum structural latency along transaction paths and assess the feasibility of meeting stream completion-latency KPIs.',
    ],
    tags: ['QNS4', 'AXI-like TLM', 'DCVS', 'NoC', 'Low Power AI'],
    hint: 'Click initiators (CPU/GPU/NPU/DSP/CAM) to cycle traffic, toggle DCVS voting, and hover targets to inspect minimum structural hop latency.',
    fileName: 'qualcomm_noc.exe',
  },
  {
    id: 'tsmc-fab',
    kind: 'experience',
    title: 'Process Integration Engineer Intern',
    org: 'TSMC',
    role: 'Process Integration Engineer Intern',
    location: 'Tainan, Taiwan',
    dates: 'May 2025 – Aug. 2025',
    bullets: [
      'Conducted research on OD–BEOL process integration, analyzing module dependencies critical to achieving Metal (Mu) Rule Push.',
      'Performed profile checking using TEM and warpage analysis to verify structural integrity.',
    ],
    tags: ['OD–BEOL', 'Mu Rule Push', 'TEM', 'Warpage Analysis'],
    hint: 'Step through OD–BEOL fabrication layers, tighten the Mu Rule Push pitch slider, toggle TEM lens mode (hover wafer), or switch to Warpage view.',
    fileName: 'tsmc_beol.exe',
  },
  {
    id: 'robot-hospital',
    kind: 'research',
    title: 'Undergraduate Researcher — AI for Robotics',
    org: 'McGill University',
    role: 'Undergraduate Researcher — AI for Robotics',
    location: 'Montreal, QC',
    dates: 'Apr. 2024 – Sep. 2024',
    bullets: [
      'Developed the AI component for a delivery robot designed for hospital settings in Java.',
      'Integrated AI and the simulator to generate experimental data for a research paper on autonomous navigation.',
    ],
    tags: ['Java', 'A* Navigation', 'Autonomous Robotics', 'Simulator'],
    hint: 'Click any hospital room to dispatch the delivery robot and watch A* search and dynamic replanning around walking staff.',
    fileName: 'hospital_ai.exe',
  },
  {
    id: 'riscv-cpu',
    kind: 'project',
    title: 'Out-of-Order RISC-V Processor',
    bullets: [
      'Developing an RV32I/M processor with multilevel caches and an out-of-order backend; implemented pipeline hazards and cache refill/writeback, verified using Verilator.',
      'Performed RTL synthesis and STA using OpenROAD, optimizing critical paths to improve timing closure.',
    ],
    tags: ['SystemVerilog', 'RV32I/M', 'Verilator', 'OpenROAD', 'Caches'],
    hint: 'Switch between 5-stage In-Order and Out-of-Order backend, pick programs, toggle forwarding, or click L1/L2 caches to flush and trigger refills.',
    fileName: 'riscv_cpu.exe',
  },
  {
    id: 'chiplet-noc',
    kind: 'project',
    title: 'RISC-V Architecture Exploration Platform',
    bullets: [
      'Developing a gem5 framework with synthetic initiators and NoC/chiplet interconnect models to evaluate latency, bandwidth, and congestion under controlled workloads.',
    ],
    tags: ['Python', 'C++', 'gem5', 'Chiplets', 'NoC'],
    hint: 'Click a chiplet to zoom into its on-die mesh, vary traffic pattern and injection rate, or compare Monolithic vs Chiplet interconnect.',
    fileName: 'chiplet_gem5.exe',
  },
  {
    id: 'hwsw-accel',
    kind: 'project',
    title: 'Hardware/Software Accelerator System',
    bullets: [
      'Built a SystemC/TLM matrix-multiplication system integrating software, an accelerator, and shared memory through memory-mapped I/O, round-robin arbitration, and burst transfers.',
    ],
    tags: ['SystemC/TLM', 'MMIO', 'Round-Robin', 'Burst Transfers'],
    hint: 'Adjust burst length and matrix size, or toggle SW-only vs Accelerated to compare cycle counts and watch MMIO + bus arbitration.',
    fileName: 'systemc_accel.exe',
  },
  {
    id: 'systolic',
    kind: 'project',
    title: 'TPU-Like Systolic Array Accelerator Modeling',
    org: 'McGill University — ECSE 541 Final Project',
    role: '4-person team project',
    bullets: [
      'Modeled a TPU-like systolic array using Timeloop/Accelergy, exploring compute dimensions, buffering, and memory bandwidth to evaluate GEMM latency, energy, and utilization.',
      'Built a three-phase design space exploration pipeline (workload characterization, architectural grid search, multi-simulator evaluation) sweeping PE arrays from 8×8 to 64×64, off-chip bandwidth from 32 to 256 GB/s, and 2 MB / 4 MB global buffers under weight-stationary and output-stationary dataflows.',
      'Evaluated light, medium and heavy GEMM workloads (64×16·16×64, 512×256·256×512, 2048×1024·1024×2048) with Timeloop for latency/utilization and Accelergy for energy/area, cross-validating trends with SCALE-Sim.',
      'Identified Pareto-optimal designs via non-dominated sorting: larger arrays pay off only with heavy workloads and enough bandwidth (Pareto-front PE utilization ~50–75% for light vs. 90–96% for medium/heavy); WS used slightly less energy than OS, and 4 MB buffers gave negligible latency gain over 2 MB.',
    ],
    tags: ['Python', 'Timeloop', 'Accelergy', 'SCALE-Sim', 'Pareto DSE', 'Systolic Array', 'GEMM'],
    hint: 'ARRAY tab: resize the PE array, switch WS/OS, lower bandwidth to see stalls. DSE tab: sweep PE size × bandwidth × buffer, pick a workload, and watch the Pareto front form.',
    fileName: 'systolic_tpu.exe',
  },
  {
    id: 'os-sim',
    kind: 'project',
    title: 'Simulated Operating System',
    bullets: [
      'Implemented FCFS, SJF, RR, and aging schedulers, plus a paged memory manager with demand paging and LRU replacement in a simulated operating system.',
    ],
    tags: ['C', 'FCFS/SJF/RR/Aging', 'Demand Paging', 'LRU'],
    hint: 'Switch between Scheduler (pick policy, quantum, add processes) and Paging (step references, change frame count, watch LRU evictions).',
    fileName: 'os_kernel.exe',
  },
];

export const ENTRY_BY_ID: Record<string, Entry> = Object.fromEntries(
  ENTRIES.map((e) => [e.id, e])
);
