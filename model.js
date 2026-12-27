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

/* ---------- languages ---------- */
export const bothLi = (sq, en) => `(English below)\n\n${sq}\n\nEnglish:\n\n${en}`;
// What to publish for one post. X has 280 characters, so "both" puts the English text in the first reply.
export function compose(p, lang) {
  if (lang === 'en') return { x: p.x, li: p.li, reply: p.reply };
  if (lang === 'sq') return { ...p.sq };
  return {
    x: p.sq.x, li: p.li && bothLi(p.sq.li, p.li),
    reply: [p.x, p.reply && `${p.sq.reply}\n\n${p.reply}`].filter(Boolean).join('\n\n---\n\n'),
  };
}

/* ---------- prompts to paste into a new session ---------- */
const LANG = { en: 'English only', sq: 'Albanian only', both: 'Albanian and English' };
const facts = (p, t) => [
  p.goal && `Goal: ${p.goal}`, `Attach: ${p.visual}`, `Proof: ${p.proof}`, p.check && `Before publishing: ${p.check}`,
  `Published in: ${LANG[t.lang]}`, '', ...(t.li ? ['LinkedIn text:', '"""', t.li, '"""', ''] : []), ...(t.x ? ['X text:', '"""', t.x, '"""'] : []),
  ...(t.reply ? ['', 'First reply on X:', '"""', t.reply, '"""'] : []),
].filter(x => x !== undefined).join('\n');
const publish = 'Then run `node site/test.mjs` and `node site/build.mjs`. If both pass, commit and push `site/dist`, and tell me when it is live.';

export const imagePrompt = (p, t, folder) => `Work in this folder: ${folder}
Read README.md and docs/07-images.md first and follow them.

Make the image or images for post ${p.id}, "${p.title}".

${facts(p, t)}

What I need:
1. Make what the "Attach" line describes. If it describes several pages, make all of them. If you see a clearly better image for this post, tell me in one sentence and make that.
2. Words in the image: ${t.lang === 'both' ? 'one version in English and one in Albanian' : LANG[t.lang].replace(' only', '')}.
3. Save the files in content/images/ with the names from docs/07-images.md.
4. Open each finished image, check it at phone size and fix what is wrong.
5. Give me one sentence of alt text for each image.
Do not use paid image generation without showing me the price and getting my yes.

${publish}`;

export const changePrompt = (p, t, folder, ask, fresh, edited) => {
  const w = String(Math.ceil(p.day / 7)).padStart(2, '0');
  return `Work in this folder: ${folder}
Read README.md, LOG.md and docs/01-start-here.md first and follow their rules.

${fresh ? `Replace the idea of post ${p.id} ("${p.title}") with a new one.` : `Change post ${p.id}, "${p.title}".`}

What I want:
"""
${ask}
"""

The post now${edited ? ' (I edited this text on the site, so start from my version)' : ''}:

${facts(p, t)}

What to do:
1. Edit the ${p.id} section in content/week-${w}.md. ${fresh ? 'Write a new title, Visual, Proof, Goal, Check and texts.' : 'Keep everything I did not ask to change.'} Keep the ID and the same networks${p.li ? '' : ' (X only)'}.
2. Make the same change to ${p.id} in content/sq/, in natural Albanian as spoken in Kosovo, not a word-for-word translation.
3. X texts stay under 280 characters in both languages. Every fact needs a source in the Proof line. Never invent numbers, clients or results. If you need a fact from me, ask.
4. If content/images/ has images for ${p.id} that no longer fit, tell me and offer to remake them.
5. Add a line to LOG.md.

${publish}`;
};
