// Pure logic shared by the page and the tests: plan dates, money simulation.

export const DAY = 864e5;
export const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return d; };
// Math.round absorbs the 23/25-hour days at clock changes.
export const dayNumber = (start, now = new Date()) =>
  Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - parseDay(start)) / DAY) + 1;

export function rng(seed) { // mulberry32
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const poisson = (l, r) => { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; };
const between = (r, lo, hi) => lo + (hi - lo) * r();

/* One simulated year. All rates are percentages.
   Each run draws its own luck: conversion rates and prices vary around the slider values. */
export function year(a, r) {
  const luck = between(r, 0.5, 1.5), priceLuck = between(r, 0.75, 1.2), inboundLuck = between(r, 0.2, 1.8);
  let queue = 0, retained = 0, cum = 0;
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const outCalls = a.outreach * 4.33 * (a.reply / 100) * (a.call / 100) * luck;
    const inCalls = a.inbound * (m / 12) ** 1.5 * inboundLuck;
    const calls = poisson(outCalls + inCalls + a.referrals, r);
    let won = 0;
    for (let i = 0; i < calls; i++) if (r() < a.close / 100) won++;
    queue += won;
    const delivered = Math.min(queue, a.capacity);
    queue -= delivered;
    let kept = 0;
    for (let i = 0; i < retained; i++) if (r() > a.churn / 100) kept++;
    retained = kept;
    const cash = delivered * a.price * priceLuck + retained * a.retainer + a.product * (m / 12) ** 1.5 * inboundLuck;
    for (let i = 0; i < delivered; i++) if (r() < a.attach / 100) retained++;
    cum += cash;
    out.push({ cash, cum, calls, won, delivered, retained, queue });
  }
  return out;
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

export function simulate(a, runs = 1000, seed = 7) {
  const r = rng(seed), all = Array.from({ length: runs }, () => year(a, r));
  const band = key => Array.from({ length: 12 }, (_, m) => {
    const v = all.map(y => y[m][key]).sort((x, y) => x - y);
    return { lo: pct(v, .1), mid: pct(v, .5), hi: pct(v, .9) };
  });
  const firstWin = all.map(y => y.findIndex(m => m.won > 0) + 1 || 13).sort((x, y) => x - y);
  return {
    cum: band('cum'), cash: band('cash'),
    firstWin: pct(firstWin, .5),
    winBy3: all.filter(y => y.slice(0, 3).some(m => m.won > 0)).length / runs,
    backlog: all.filter(y => y[11].queue >= 3).length / runs,
  };
}
