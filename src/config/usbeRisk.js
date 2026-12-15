// Data for the Scenario Lab page. usbe-risk.json is exported by the USU USBE federal funds
// pipeline (usbe_fedrisk/export_web.py in the HB 249 analysis repo). Do not edit it by hand:
// rerun that pipeline and copy the new file here.
import dataset from '../data/usbe-risk.json';

export const { meta, programs, tiers, monteCarlo, options, buffers, baseRecord, icd, withheldPrograms } = dataset;

// Choices the page offers. These are settings, not findings.
export const CUSTOM_CUTS = [0.05, 0.1, 0.2, 0.3];
export const BACKFILL_SHARES = [0, 0.25, 0.5, 0.75, 1];
export const EVENT_CHANCES = [0.05, 0.1, 0.15, 0.25, 0.4];
export const CONFIDENCE = ['Low', 'Moderate', 'High'];

export const PRESETS = [
  { label: 'House bill passes', world: { fed: 'house', timing: 'none', economy: 'base', backfill: 0 } },
  { label: 'Recession plus federal cuts', world: { fed: 'pres', timing: 'none', economy: 'mod', backfill: 0 } },
  { label: 'Withholding again', world: { fed: 'level', timing: 'w4', economy: 'base', backfill: 0 } },
  { label: 'Worst documented case', world: { fed: 'severe', timing: 'w4', economy: 'sev', backfill: 0 } },
];

export const baselineTotal = programs.reduce((sum, p) => sum + p.award, 0);
export const bufferTotal = buffers.reduce((sum, b) => sum + b.amount, 0);

export const findOption = (list, id) => list.find((o) => o.id === id) ?? list[0];

// --- Formatting ------------------------------------------------------------------------
export function money(dollars) {
  if (dollars < 0) return `−${money(-dollars)}`;
  if (dollars >= 1e9) return `$${(dollars / 1e9).toFixed(2)}B`;
  if (dollars >= 1e6) return `$${(dollars / 1e6).toFixed(dollars >= 1e8 ? 0 : 1)}M`;
  if (dollars >= 1e3) return `$${Math.round(dollars / 1e3)}K`;
  return `$${Math.round(dollars)}`;
}

export function pct(value) {
  if (value < 1) return `${value.toFixed(1)}%`;
  if (value < 10) return `${+value.toFixed(1)}%`;
  return `${Math.round(value)}%`;
}

export function icdTerm(percent) {
  const band = icd.find(([lo, hi]) => percent >= lo && percent < hi);
  return band ? band[2] : icd[icd.length - 1][2];
}

// --- Deterministic scenario ------------------------------------------------------------
export function shock(program, fed, customCut) {
  const s = program.shocks;
  switch (fed) {
    case 'seq': return s.sequester;
    case 'house': return s.house;
    case 'pres': return s.president;
    case 'severe': return (1 + Math.min(s.house, s.president)) * (1 + s.sequester) - 1;
    case 'usbe25': return program.tier === 'C' && program.key !== 'cnp_sae' ? 0 : -0.25;
    case 'custom': return s.sequester < 0 ? -customCut : 0;
    default: return 0;
  }
}

export function evaluateWorld({ fed, timing, backfill, customCut }) {
  const weeks = findOption(options.timing, timing).weeks;
  let loss = 0;
  let toSchools = 0;
  let cash = 0;
  let cashToSchools = 0;
  const rows = programs.map((program) => {
    const s = shock(program, fed, customCut);
    const l = -s * program.award;
    loss += l;
    toSchools += l * program.passThrough;
    if (weeks && program.withheld2025) {
      const held = program.award * (1 + s);
      cash += held;
      cashToSchools += held * program.passThrough;
    }
    return { program, shock: s, loss: l };
  });
  return {
    rows,
    federalCut: loss,
    net: (1 - backfill) * loss,
    netToSchools: (1 - backfill) * toSchools,
    stateCost5: backfill * 5 * loss,
    cash,
    cashToSchools,
    weeks,
  };
}

// --- Likelihood --------------------------------------------------------------------------
export function combineLikelihood(world, judgments) {
  const picks = [
    ['federal funding', findOption(options.federal, world.fed)],
    ['federal timing', findOption(options.timing, world.timing)],
    ['the economy', findOption(options.economy, world.economy)],
  ];
  const parts = [];
  const missing = [];
  picks.forEach(([name, option]) => {
    if (!option.stress) return;
    if (option.likelihood) {
      parts.push({ name, ...option.likelihood, judgment: false });
      return;
    }
    const j = parseFloat(judgments[option.id]);
    if (!Number.isNaN(j) && j >= 0 && j <= 100) parts.push({ name, p: j, lo: j, hi: j, confidence: 0, judgment: true });
    else missing.push(`${name} (${option.label})`);
  });
  if (!parts.length && !missing.length) return { kind: 'baseline' };
  if (missing.length) return { kind: 'missing', missing };
  const product = (key) => parts.reduce((acc, part) => acc * (part[key] / 100), 1) * 100;
  return {
    kind: 'estimate',
    p: product('p'),
    lo: product('lo'),
    hi: product('hi'),
    bound: parts.some((part) => part.bound),
    confidence: Math.min(...parts.map((part) => part.confidence)),
    judgment: parts.some((part) => part.judgment),
    several: parts.length > 1,
    recessionAndCuts: picks[0][1].stress && picks[2][1].stress,
  };
}

// --- Monte Carlo (same model as the pipeline, one-year horizon) -------------------------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(u) {
  let spare = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let x;
    let y;
    let r;
    do {
      x = 2 * u() - 1;
      y = 2 * u() - 1;
      r = x * x + y * y;
    } while (r >= 1 || r === 0);
    const m = Math.sqrt((-2 * Math.log(r)) / r);
    spare = y * m;
    return x * m;
  };
}

function gamma(k, u, n) {
  if (k < 1) return gamma(k + 1, u, n) * Math.pow(u(), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      x = n();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const U = u();
    if (U < 1 - 0.0331 * x ** 4) return d * v;
    if (Math.log(U) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

function beta(mean, conc, u, n) {
  const x = gamma(mean * conc, u, n);
  const y = gamma((1 - mean) * conc, u, n);
  return x / (x + y);
}

export function simulate(pEvent) {
  const { sims, seed, sigmaCommon, pIdioCut, idioCutMean } = monteCarlo;
  const u = rng(seed);
  const n = normal(u);
  const losses = new Float64Array(sims);
  for (let i = 0; i < sims; i += 1) {
    const event = u() < pEvent;
    const common = n() * sigmaCommon;
    let total = 0;
    for (const program of programs) {
      const t = tiers[program.tier];
      const noise = n() * (program.sigma ?? t.sigma_idio);
      let cut = 0;
      if (event) {
        if (u() < t.cut_prob) cut = u() < t.elim_share ? 1 : beta(t.partial_mean, t.partial_conc, u, n);
      } else if (u() < pIdioCut) {
        cut = beta(idioCutMean, 10, u, n);
      }
      total += program.award * (1 - Math.max(0, (1 + common + noise) * (1 - cut)));
    }
    losses[i] = total;
  }
  losses.sort();
  const q = (a) => {
    const h = (sims - 1) * a;
    const i = Math.floor(h);
    return losses[i] + (losses[Math.min(i + 1, sims - 1)] - losses[i]) * (h - i);
  };
  const var95 = q(0.95);
  let tail = 0;
  let count = 0;
  for (let i = sims - 1; i >= 0 && losses[i] >= var95; i -= 1) {
    tail += losses[i];
    count += 1;
  }
  return { losses, var95, es95: tail / count, q };
}

export function exceedance(sim, value) {
  const { losses } = sim;
  let lo = 0;
  let hi = losses.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (losses[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return (losses.length - lo) / losses.length;
}

export function histogram(sim, marker) {
  const { losses, q } = sim;
  const lo = Math.min(0, q(0.002));
  const hi = Math.max(q(0.999), sim.es95 * 1.1, marker * 1.08);
  const bins = 50;
  const width = (hi - lo) / bins;
  const counts = new Array(bins).fill(0);
  for (const v of losses) {
    const b = Math.floor((v - lo) / width);
    if (b >= 0 && b < bins) counts[b] += 1;
  }
  return counts.map((count, i) => ({ from: lo + i * width, to: lo + (i + 1) * width, count }));
}
