import { addDays, changePrompt, compose, dayNumber, imagePrompt, simulate } from './model.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const NET = { x: 'X', li: 'LinkedIn', reply: 'the first reply' };
const LANGS = { mix: 'Recommended mix', en: 'English', sq: 'Albanian', both: 'Both' };
const NAME = 'Thirteen Weeks', app = $('#app');
let plan, S, filter = { net: 'all', pillar: 'all' }, editing = null, focusHref = null;

/* ---------- saved progress (this device only) ---------- */
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { toast('This browser is not saving progress'); return false; } },
};
const fresh = () => ({ posted: {}, tasks: {}, edits: {}, log: {}, miles: {}, sim: {}, langs: {}, asks: {}, lang: 'mix', start: plan.config.start });
const save = () => store.set('w91', JSON.stringify(S));
// Progress can arrive from a link, so keep only the shape the page knows.
function clean(o) {
  const f = fresh(), obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  for (const k of ['posted', 'tasks', 'edits', 'log', 'miles', 'sim', 'langs', 'asks']) f[k] = obj(o?.[k]);
  if (LANGS[o?.lang]) f.lang = o.lang;
  if (/^\d{4}-\d\d-\d\d$/.test(o?.start)) f.start = o.start;
  return f;
}

/* ---------- lock ---------- */
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function decrypt(box, pass) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(box.salt), iterations: box.iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.data))));
}
const squeeze = async (data, Stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new Stream('deflate-raw'))).arrayBuffer());
const toUrl = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromUrl = s => bytes(s.replace(/-/g, '+').replace(/_/g, '/'));

async function boot() {
  const args = new URLSearchParams(location.hash.slice(1));
  const pass = args.get('k') || store.get('w91-key'), sync = args.get('s');
  if (args.has('k') || sync) history.replaceState(null, '', location.pathname + '#today');
  let box;
  try { box = await (await fetch('plan.json', { cache: 'no-cache' })).json(); }
  catch { app.innerHTML = `<main class="lock"><h1>${NAME}</h1><p>The plan did not load. Check your connection and reload the page.</p></main>`; return; }
  const open = async p => {
    plan = await decrypt(box, p);
    store.set('w91-key', p);
    let saved; try { saved = JSON.parse(store.get('w91')); } catch {}
    S = clean(saved);
    if (sync) await receive(sync);
    addEventListener('hashchange', () => render());
    render();
  };
  if (pass) try { return await open(pass); } catch {}
  app.innerHTML = `<main class="lock"><h1>${NAME}</h1><form><label for="pass">Passphrase</label>
    <input id="pass" type="password" autocomplete="current-password" required autofocus aria-describedby="lock-msg">
    <button class="primary">Open</button><p id="lock-msg" role="alert">${pass ? 'The saved passphrase no longer works.' : ''}</p></form></main>`;
  $('form').onsubmit = async e => {
    e.preventDefault();
    $('#lock-msg').textContent = 'Opening…';
    try { await open($('#pass').value.trim()); } catch { $('#lock-msg').textContent = 'That passphrase does not match. Check for a missing character.'; }
  };
}
async function receive(code) {
  try {
    const incoming = clean(JSON.parse(new TextDecoder().decode(await squeeze(fromUrl(code), DecompressionStream))));
    if (!Object.keys({ ...S.posted, ...S.tasks, ...S.edits, ...S.log, ...S.miles, ...S.asks, ...S.langs }).length || confirm('Replace the progress on this device with the progress from the link?')) { S = incoming; save(); toast('Progress copied to this device'); }
  } catch { toast('That progress link is damaged. Copy it again.'); }
}

/* ---------- helpers ---------- */
let toastTimer;
function toast(m) { const t = $('#toast'); t.hidePopover?.(); t.textContent = m; t.showPopover?.(); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidePopover?.(), 2600); }
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { prompt('Copy this text:', text); }
}
const fmt = (n, o = { weekday: 'short', day: 'numeric', month: 'short' }) => addDays(S.start, n - 1).toLocaleDateString('en-GB', o);
const today = () => dayNumber(S.start);
const postsOn = d => plan.posts.filter(p => p.day === d);
const nets = p => ['x', 'li'].filter(n => p[n]);
const done = p => nets(p).every(n => S.posted[p.id]?.[n]);
// A post's own choice wins, then the default for the whole plan, then the theme's recommendation.
const langOf = p => LANGS[S.langs[p.id]] && S.langs[p.id] !== 'mix' ? S.langs[p.id] : S.lang !== 'mix' ? S.lang : plan.config.pillars[p.pillar].lang || 'en';
const editKey = (p, n) => `${p.id}:${n}` + (langOf(p) === 'en' ? '' : ':' + langOf(p));
const original = (p, n) => compose(p, langOf(p))[n];
const mine = (p, n) => { const e = S.edits[editKey(p, n)]; return typeof e === 'string' ? { t: e } : e; };
const text = (p, n) => mine(p, n)?.t ?? original(p, n);
const texts = p => ({ lang: langOf(p), x: p.x && text(p, 'x'), li: p.li && text(p, 'li'), reply: original(p, 'reply') && text(p, 'reply') });
const money = n => n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `$${Math.round(n / 1e3)}k` : `$${Math.round(n).toLocaleString('en-US')}`;
const routine = d => [...(plan.config.setup[d] || []), ...(plan.config.routine[(d - 1) % 7] || [])];

/* Small Markdown reader for our own docs: headings, lists, tables, quotes, code, links, bold. */
function md(src) {
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)|]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|\W)\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  const out = [], lines = src.split('\n');
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; let m;
    if (/^```/.test(l)) { close(); const c = []; while (++i < lines.length && !/^```/.test(lines[i])) c.push(lines[i]); out.push(`<pre>${esc(c.join('\n'))}</pre>`); }
    else if (m = l.match(/^(#{1,4}) (.+)/)) { close(); const n = Math.min(m[1].length + 1, 4); out.push(`<h${n}>${inline(m[2])}</h${n}>`); }
    else if (/^\|/.test(l)) {
      close(); const rows = []; for (; /^\|/.test(lines[i] || ''); i++) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())); i--;
      const body = rows.filter(r => !r.every(c => /^:?-+:?$/.test(c)));
      out.push(`<div class="scroll" tabindex="0"><table><thead><tr>${body[0].map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.slice(1).map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    }
    else if (m = l.match(/^\s*(?:([-*])|\d+\.) (?:\[[ x]\] )?(.+)/)) { const t = m[1] ? 'ul' : 'ol'; if (list !== t) { close(); out.push(`<${t}>`); list = t; } out.push(`<li>${inline(m[2])}</li>`); }
    else if (m = l.match(/^> ?(.*)/)) { close(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
    else if (/^---+$/.test(l)) { close(); out.push('<hr>'); }
    else if (l.trim()) { if (list && /^\s/.test(l)) out.push(out.pop().replace(/<\/li>$/, ' ' + inline(l.trim()) + '</li>')); else { close(); let p = l; while (lines[i + 1]?.trim() && !/^(#|\||>|```|---|\s*[-*] |\s*\d+\. )/.test(lines[i + 1])) p += ' ' + lines[++i]; out.push(`<p>${inline(p)}</p>`); } }
    else if (!/^\s*(?:[-*]|\d+\.) /.test(lines[i + 1] || '')) close();
  }
  close();
  return out.join('');
}

/* ---------- shared pieces ---------- */
const tick = (key, on, label) => `<label class="tick"><input type="checkbox" data-tick="${key}" ${on ? 'checked' : ''}><span>${esc(label)}</span></label>`;
const state = d => { const ps = postsOn(d); return !ps.length ? 'rest' : ps.every(done) ? 'full' : ps.some(p => S.posted[p.id]?.x || S.posted[p.id]?.li) ? 'half' : 'open'; };
const published = () => plan.posts.filter(done).length;

/* 91 marks, one per day. A tall mark is a published post. */
function ruler(d) {
  const now = today(), wk = Math.ceil(d / 7);
  return `<nav class="ruler" aria-label="Weeks">${plan.config.weeks.map((g, w) => `<a href="#today/${w * 7 + 1}" ${w + 1 === wk ? 'aria-current="true"' : ''} aria-label="Week ${w + 1}: ${esc(g)}" title="${esc(g)}">
    <span class="marks" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => { const n = w * 7 + i + 1; return `<i class="${state(n)}${n === d ? ' sel' : ''}${n === now ? ' now' : ''}"></i>`; }).join('')}</span><span class="wn" aria-hidden="true">${w + 1}</span></a>`).join('')}</nav>`;
}

function version(p, n) {
  const t = text(p, n), fold = n === 'x' ? 280 : 210, key = `${p.id}:${n}`, stale = mine(p, n)?.was !== undefined && mine(p, n).was !== original(p, n);
  const cut = t.length > fold ? Math.max(t.lastIndexOf(' ', fold), t.lastIndexOf('\n', fold)) : t.length;
  const body = editing === key
    ? `<label class="sr" for="ed">Your text for ${NET[n]}</label><textarea id="ed" rows="${n === 'x' ? 10 : 22}">${esc(t)}</textarea><div class="row"><button class="primary" data-act="saveedit" data-id="${p.id}" data-net="${n}">Save text</button><button data-act="canceledit">Cancel</button><button class="plain" data-act="reset" data-id="${p.id}" data-net="${n}">Restore original</button></div>`
    : `${stale ? `<p class="check"><strong>The plan has a newer text.</strong> You see your own edit from before. <button class="plain" data-act="reset" data-id="${p.id}" data-net="${n}">Use the new text</button></p>` : ''}<div class="text" lang="${langOf(p) === 'en' ? 'en' : 'sq'}">${esc(t.slice(0, cut))}${cut < t.length ? `<span class="fold">Cut here in the feed</span>${esc(t.slice(cut).trimStart())}` : ''}</div>
      <div class="row"><button class="primary" data-act="copy" data-id="${p.id}" data-net="${n}">Copy text</button><button data-act="edit" data-id="${p.id}" data-net="${n}">Edit</button></div>`;
  return `<section class="version ${n}" aria-label="${NET[n]} version"><h2>${NET[n]}<span>${t.replace(/https?:\/\/\S+/g, 'x'.repeat(n === 'x' ? 23 : 30)).length.toLocaleString('en-US')} characters</span></h2>${body}
    ${tick(`posted:${p.id}:${n}`, S.posted[p.id]?.[n], `Published on ${NET[n]}`)}${n === 'x' && original(p, 'reply') ? firstReply(p) : ''}</section>`;
}

const firstReply = p => `<div class="reply"><h3>First reply${langOf(p) === 'both' ? ', in English' : ''}</h3><div class="text">${esc(text(p, 'reply'))}</div><div class="row"><button data-act="copy" data-id="${p.id}" data-net="reply">Copy reply</button></div></div>`;

const seg = (label, items, cur, attrs) => `<div class="seg" role="group" aria-label="${label}">${Object.entries(items).map(([k, v]) => `<button ${attrs(k)} aria-pressed="${k === cur}">${esc(v)}</button>`).join('')}</div>`;
const mediaOf = p => plan.media.files.filter(f => f.id === p.id && (!f.lang || langOf(p) === 'both' || f.lang === langOf(p)));

/* Two jobs you hand to a new Claude session: make the image, change the post. */
function studio(p) {
  const ask = S.asks[p.id] || {}, files = mediaOf(p);
  return `<div class="studio"><section aria-labelledby="img-${p.id}"><h2 id="img-${p.id}">Image</h2><p>${esc(p.visual)}</p>
      ${files.length ? `<ul class="media">${files.map(f => `<li data-media="${f.file}"><span class="ph">Loading ${esc(f.name)}</span></li>`).join('')}</ul>` : ''}
      <button data-act="imgprompt" data-id="${p.id}">Copy image prompt</button>
      <p class="hint">${files.length ? 'Paste it into a new Claude session to make a different version.' : 'Paste it into a new Claude session. The finished image appears here, ready to download.'}</p></section>
    <section aria-labelledby="chg-${p.id}"><h2 id="chg-${p.id}"><label for="ask">Change this post</label></h2>
      <textarea id="ask" data-ask="${p.id}" rows="4" placeholder="Make the first line about clinics, not agencies">${esc(ask.t)}</textarea>
      <label class="tick"><input type="checkbox" data-fresh="${p.id}" ${ask.fresh ? 'checked' : ''}><span>Replace the whole idea, not only the wording</span></label>
      <button data-act="chgprompt" data-id="${p.id}">Copy change prompt</button>
      <p class="hint">Paste it into a new Claude session. It rewrites the post in both languages and updates this site.</p></section></div>`;
}

const mediaCache = {};
async function loadMedia() {
  for (const li of document.querySelectorAll('[data-media]')) {
    const f = plan.media.files.find(x => x.file === li.dataset.media);
    try {
      const url = await (mediaCache[f.file] ??= (async () => {
        const res = await fetch('media/' + f.file); if (!res.ok) throw Error(res.status);
        const buf = await res.arrayBuffer(), key = await crypto.subtle.importKey('raw', bytes(plan.media.key), 'AES-GCM', false, ['decrypt']);
        const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf', mp4: 'video/mp4' }[f.type];
        return URL.createObjectURL(new Blob([await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12))], { type }));
      })());
      li.innerHTML = `${f.type === 'pdf' ? '' : f.type === 'mp4' ? `<video src="${url}" controls playsinline></video>` : `<img src="${url}" alt="Image for this post: ${esc(f.name)}">`}<a href="${url}" download="${esc(f.name)}">Download ${esc(f.name)}</a>`;
    } catch { delete mediaCache[f.file]; li.innerHTML = `<span class="ph">${esc(f.name)} did not load. Reload the page to try again.</span>`; }
  }
}

function article(p) {
  const list = ['li', 'x'].filter(n => p[n]);
  return `<article class="piece ${list.length > 1 ? 'two' : 'one'}">
    <header><p class="kicker">${esc(plan.config.pillars[p.pillar].name)}</p><h1>${esc(p.title)}</h1>${p.goal ? `<p class="stand">${esc(p.goal)}</p>` : ''}</header>
    ${p.check ? `<p class="check"><strong>Before you publish.</strong> ${esc(p.check)}</p>` : ''}
    <div class="langs">${seg('Language', { en: 'English', sq: 'Albanian', both: 'Both' }, langOf(p), k => `data-act="lang" data-id="${p.id}" data-k="${k}"`)}</div>
    <div class="versions">${list.map(n => version(p, n)).join('')}</div>
    ${studio(p)}
    <dl class="notes"><div><dt>Source</dt><dd>${esc(p.proof)}</dd></div></dl></article>`;
}

/* ---------- views ---------- */
function viewToday(arg) {
  const now = today(), d = Math.min(91, Math.max(1, +arg || now)), wd = (d - 1) % 7, first = d - wd, ps = postsOn(d);
  const label = d === now ? 'Today' : now < 1 && d === 1 ? 'First day' : `Day ${d}`;
  return `<div class="dateline"><p><strong>${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</strong><span>${label}</span></p>
      <div class="step"><a href="#today/${d - 1}" ${d < 2 ? 'hidden' : ''}>Previous day</a><a href="#today/${d + 1}" ${d > 90 ? 'hidden' : ''}>Next day</a>${d !== now && now > 0 && now < 92 ? '<a href="#today">Today</a>' : ''}</div></div>
    ${ruler(d)}
    <div class="front"><div>${ps.map(article).join('') || `<article class="piece"><header><p class="kicker">No post today</p><h1>${wd === 5 ? 'Record next week' : 'Review the week'}</h1><p class="stand">${wd === 5 ? 'Two hours now saves one hour every weekday.' : 'Ten minutes with the numbers, then stop.'}</p></header></article>`}</div>
    <aside><section><h2>To do</h2><ul class="todo">${routine(d).map((t, i) => `<li>${tick(`task:${d}:${i}`, S.tasks[`${d}:${i}`], t)}</li>`).join('')}</ul></section>
      <section><h2>Week ${Math.ceil(d / 7)}</h2><p>${esc(plan.config.weeks[Math.ceil(d / 7) - 1])}</p><ol class="week">${plan.posts.filter(p => p.day >= first && p.day < first + 7).map(p => `<li class="${state(p.day)}"><a href="#today/${p.day}" ${p.day === d ? 'aria-current="true"' : ''}><span>${fmt(p.day, { weekday: 'short' })}</span>${esc(p.title)}</a></li>`).join('')}</ol></section>
      <p class="count"><b>${published()}</b> of ${plan.posts.length} posts published</p></aside></div>`;
}

function viewPlan() {
  const now = today();
  const sel = (k, label, opts) => `<label>${label}<select data-filter="${k}">${opts.map(([v, t]) => `<option value="${v}" ${filter[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const show = p => (filter.net === 'all' || p[filter.net]) && (filter.pillar === 'all' || p.pillar === filter.pillar);
  return `<header class="head"><h1>The plan</h1><p class="stand">${plan.posts.length} posts over thirteen weeks. X every weekday, LinkedIn on Tuesday, Wednesday and Thursday.</p>
    <div class="filters">${sel('net', 'Network', [['all', 'Both'], ['li', 'LinkedIn'], ['x', 'X']])}${sel('pillar', 'Theme', [['all', 'All themes'], ...Object.entries(plan.config.pillars).map(([k, p]) => [k, p.name])])}</div>
      <div class="deflang"><p id="dl">Language for the whole plan</p>${seg('Language for the whole plan', LANGS, S.lang, k => `data-act="deflang" data-k="${k}"`)}<p class="hint">Recommended mix: English everywhere, and Albanian with English for the posts from Prishtina. You can still choose per post.</p></div></header>
    <div class="index">${plan.config.weeks.map((g, w) => {
      const ps = plan.posts.filter(p => Math.ceil(p.day / 7) === w + 1 && show(p));
      return ps.length ? `<section aria-labelledby="w${w}"><header><h2 id="w${w}">${w + 1}</h2><div><p class="dates">${fmt(w * 7 + 1, { day: 'numeric', month: 'short' })} to ${fmt(w * 7 + 7, { day: 'numeric', month: 'short' })}</p><p>${esc(g)}</p></div></header>
        <ol>${ps.map(p => `<li class="${state(p.day)}${p.day === now ? ' now' : ''}" style="--c:${(p.day - 1) % 7 + 1}"><a href="#post/${p.id}"><span class="d">${fmt(p.day, { weekday: 'short', day: 'numeric' })}</span><span class="t">${esc(p.title)}</span><span class="n">${done(p) ? 'Published' : nets(p).reverse().map(n => NET[n]).join(', ') + { en: '', sq: ' · Albanian', both: ' · Albanian + English' }[langOf(p)]}</span></a></li>`).join('')}</ol></section>` : '';
    }).join('') || '<p>No posts match these filters.</p>'}</div>`;
}

function viewPost(id) {
  const i = plan.posts.findIndex(q => q.id === id), p = plan.posts[i], prev = plan.posts[i - 1], next = plan.posts[i + 1];
  if (!p) return viewPlan();
  return `<div class="dateline"><p><strong>${fmt(p.day, { weekday: 'long', day: 'numeric', month: 'long' })}</strong><span>Week ${Math.ceil(p.day / 7)}</span></p><div class="step"><a href="#plan">Back to the plan</a></div></div>${ruler(p.day)}${article(p)}
    <nav class="turn" aria-label="More posts">${prev ? `<a href="#post/${prev.id}"><span>Previous</span>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="#post/${next.id}"><span>Next</span>${esc(next.title)}</a>` : ''}</nav>`;
}

function chart(sim, key) {
  const small = innerWidth <= 480, W = 760, H = small ? 460 : 320, L = small ? 92 : 52, B = small ? 48 : 30, d = sim[key], max = Math.max(...d.map(m => m.hi), 1);
  const x = m => L + m * (W - L - 8) / 11, y = v => 12 + (H - B - 12) * (1 - v / max);
  const line = k => d.map((m, i) => `${x(i).toFixed(1)},${y(m[k]).toFixed(1)}`).join(' ');
  const low = d.map((m, i) => `${x(i).toFixed(1)},${y(m.lo).toFixed(1)}`).reverse().join(' ');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Total money collected over 12 months: middle result ${money(d[11].mid)}, range ${money(d[11].lo)} to ${money(d[11].hi)}">
    ${[0, .5, 1].map(f => `<path class="grid" d="M${L} ${y(max * f)}H${W}"/><text x="${L - 10}" y="${y(max * f) + 5}" text-anchor="end">${money(max * f)}</text>`).join('')}
    <polygon class="band" points="${line('hi')} ${low}"/><polyline class="mid" points="${line('mid')}"/>
    ${(small ? [0, 5, 11] : [0, 2, 5, 8, 11]).map(m => `<text x="${x(m)}" y="${H - 4}" text-anchor="${m === 11 ? 'end' : m ? 'middle' : 'start'}">${m ? m + 1 : 'Month 1'}</text>`).join('')}</svg>`;
}
const simValues = () => ({ ...plan.config.sim.presets[S.sim.preset || 'steady'].values, ...S.sim.values });
function simResult() {
  const r = simulate(simValues()), e = r.cum[11], q = r.cash.slice(9).reduce((s, m) => s + m.mid, 0);
  return `<p class="big">${money(e.mid)}</p><p class="stand">collected in twelve months, middle result</p>
    <p>One run in ten ends below ${money(e.lo)}. One in ten ends above ${money(e.hi)}.</p>${chart(r, 'cum')}
    <dl class="facts"><div><dt>Runs that win a client within three months</dt><dd>${Math.round(r.winBy3 * 100)}%</dd></div><div><dt>Typical first client</dt><dd>${r.firstWin > 12 ? 'None' : 'Month ' + r.firstWin}</dd></div><div><dt>Collected in the last three months</dt><dd>${money(q)}</dd></div><div><dt>Runs that end with three or more projects waiting</dt><dd>${Math.round(r.backlog * 100)}%</dd></div></dl>
    <details><summary>Month by month</summary><div class="scroll" tabindex="0"><table><thead><tr><th>Month</th><th>Low</th><th>Middle</th><th>High</th></tr></thead><tbody>${r.cum.map((m, i) => `<tr><td>${i + 1}</td><td>${money(m.lo)}</td><td>${money(m.mid)}</td><td>${money(m.hi)}</td></tr>`).join('')}</tbody></table></div></details>`;
}
function viewMoney() {
  const c = plan.config.sim, a = simValues(), cur = S.sim.preset || 'steady', groups = [...new Set(c.inputs.map(i => i.group))];
  return `<header class="head"><h1>Money</h1><p class="stand">${esc(c.intro)}</p></header>
    ${seg('Scenario', Object.fromEntries(Object.entries(c.presets).map(([k, p]) => [k, p.name])), cur, k => `data-act="preset" data-k="${k}"`)}
    <p class="note">${esc(c.presets[cur].note)}</p>
    <div class="sim"><div id="result">${simResult()}</div><form id="sim">${groups.map(g => `<fieldset><legend>${esc(g)}</legend>${c.inputs.filter(i => i.group === g).map(i => `<label><span>${esc(i.label)}</span><output>${show(i, a[i.key])}</output><input type="range" name="${i.key}" min="${i.min}" max="${i.max}" step="${i.step}" value="${a[i.key]}"><small>${esc(i.why)}</small></label>`).join('')}</fieldset>`).join('')}</form></div>
    <article class="doc ladder">${md(plan.docs.find(d => d.slug === 'ladder')?.md || '')}</article>`;
}
const show = (i, v) => i.unit === '$' ? money(v) : v + (i.unit || '');

function viewPlaybook(slug) {
  const list = plan.docs.filter(d => d.slug !== 'ladder'), doc = list.find(d => d.slug === slug) || list[0];
  return `<div class="book"><nav aria-label="Playbook">${list.map(d => `<a href="#playbook/${d.slug}" ${d === doc ? 'aria-current="page"' : ''}>${esc(d.name)}</a>`).join('')}</nav><article class="doc">${md(doc.md)}</article></div>`;
}

function diagnose(r) {
  for (const rule of plan.config.log.rules) if ((+r[rule.key] || 0) < rule.below) return rule.say;
  return plan.config.log.good;
}
const total = k => Array.from({ length: 13 }, (_, i) => +S.log[i + 1]?.[k] || 0).reduce((a, b) => a + b, 0).toLocaleString('en-US');
function viewResults() {
  const c = plan.config.log, now = Math.min(13, Math.max(1, Math.ceil(today() / 7))), week = +(S.log.week || now), r = S.log[week] || {};
  return `<header class="head"><h1>Results</h1><p class="stand">Ten minutes every Sunday. Conversations and calls count. Likes do not.</p></header>
    <div class="log"><form id="log"><label class="wide">Week<select id="logweek">${plan.config.weeks.map((_, i) => `<option value="${i + 1}" ${i + 1 === week ? 'selected' : ''}>Week ${i + 1}, from ${fmt(i * 7 + 1, { day: 'numeric', month: 'long' })}</option>`).join('')}</select></label>
      <div class="cols" aria-hidden="true"><span></span><span>This week</span><span>Total</span></div>
      ${c.fields.map(f => `<label class="line"><span>${esc(f.label)}</span><input type="number" min="0" inputmode="numeric" name="${f.key}" value="${esc(r[f.key] ?? '')}"><b data-total="${f.key}">${total(f.key)}</b></label>`).join('')}
      <label class="wide">What did you learn?<textarea name="note" rows="4">${esc(r.note ?? '')}</textarea></label></form>
    <div><section><h2>Fix this next</h2><p id="fix">${esc(Object.keys(r).length ? diagnose(r) : 'Fill in this week’s numbers to see which step needs work.')}</p></section>
      <section><h2>Milestones</h2><ul class="todo">${plan.config.milestones.map((m, i) => `<li>${tick(`mile:${i}`, S.miles[i], m)}</li>`).join('')}</ul></section></div></div>
    <section class="settings"><h2>This device</h2><p>Progress is saved in this browser. To continue on another device, copy the progress link and open it there. It replaces that device’s progress and includes your passphrase, so send it only to yourself.</p>
    <div class="row"><button data-act="sync">Copy progress link</button><button data-act="lock">Lock this device</button><label class="inline">First day <input type="date" id="start" value="${S.start}"></label></div></section>`;
}

/* ---------- render and events ---------- */
const VIEWS = { today: ['Today', viewToday], plan: ['Plan', viewPlan], money: ['Money', viewMoney], playbook: ['Playbook', viewPlaybook], results: ['Results', viewResults] };
let shown = '';
function render(keep) {
  let [v, arg] = location.hash.slice(1).split('/');
  if (v !== 'post' && !VIEWS[v]) v = 'today';
  const y = scrollY, at = v + '/' + (arg || ''), same = at === shown, tab = v === 'post' ? 'plan' : v;
  if (!same) editing = null;
  app.innerHTML = `<a class="skip" href="#main" data-act="skip">Skip to content</a><header class="top"><a class="brand" href="#today">${NAME}</a><nav aria-label="Main">${Object.entries(VIEWS).map(([k, [n]]) => `<a href="#${k}" ${k === tab ? 'aria-current="page"' : ''}>${n}</a>`).join('')}</nav></header><main id="main" tabindex="-1" class="v-${v}">${(v === 'post' ? viewPost : VIEWS[v][1])(arg)}</main>`;
  document.title = `${$('h1')?.textContent || VIEWS[tab][0]} · ${NAME}`;
  scrollTo(0, same || (keep === true) ? y : 0);
  // Moving between days keeps keyboard focus on the same control.
  if (!same && focusHref) { [...document.querySelectorAll('a')].find(a => a.textContent === focusHref)?.focus({ preventScroll: true }); focusHref = null; }
  shown = at;
  loadMedia();
}

const byId = b => plan.posts.find(p => p.id === b.dataset.id);
const acts = {
  skip: (_, e) => { e.preventDefault(); $('#main').focus(); },
  copy: b => { const p = plan.posts.find(q => q.id === b.dataset.id), n = b.dataset.net; copy(text(p, n), `Copied for ${NET[n]}`); },
  lang: b => { S.langs[b.dataset.id] = b.dataset.k; editing = null; save(); render(); $(`.langs [data-k="${b.dataset.k}"]`).focus({ preventScroll: true }); },
  deflang: b => { S.lang = b.dataset.k; save(); render(); $(`.deflang [data-k="${b.dataset.k}"]`).focus({ preventScroll: true }); },
  imgprompt: b => { const p = byId(b); copy(imagePrompt(p, texts(p), plan.folder), 'Image prompt copied'); },
  chgprompt: b => {
    const p = byId(b), a = S.asks[p.id];
    if (!a?.t?.trim()) { $('#ask').focus(); return toast('Write what you want to change first'); }
    copy(changePrompt(p, texts(p), plan.folder, a.t.trim(), a.fresh, ['x', 'li'].some(n => mine(p, n))), 'Change prompt copied');
  },
  edit: b => { editing = `${b.dataset.id}:${b.dataset.net}`; render(); $('#ed').focus({ preventScroll: true }); },
  canceledit: () => { editing = null; render(); },
  saveedit: b => { const p = byId(b), n = b.dataset.net; S.edits[editKey(p, n)] = { t: $('#ed').value.trim(), was: original(p, n) }; save(); editing = null; render(); toast('Text saved'); },
  reset: b => { delete S.edits[editKey(byId(b), b.dataset.net)]; save(); editing = null; render(); toast('Original restored'); },
  preset: b => { S.sim = { preset: b.dataset.k }; save(); render(); $(`[data-k="${b.dataset.k}"]`).focus({ preventScroll: true }); },
  sync: async () => { const code = toUrl(await squeeze(new TextEncoder().encode(JSON.stringify(S)), CompressionStream)); copy(`${location.origin}${location.pathname}#k=${encodeURIComponent(store.get('w91-key'))}&s=${code}`, 'Progress link copied'); },
  lock: () => { try { localStorage.removeItem('w91-key'); } catch {} location.reload(); },
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (b) return acts[b.dataset.act]?.(b, e);
  const s = e.target.closest('.step a'); if (s) focusHref = s.textContent;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.tick) {
    const [kind, a, b] = t.dataset.tick.split(':'), at = new Date().toISOString();
    if (kind === 'posted') { S.posted[a] ??= {}; t.checked ? S.posted[a][b] = at : delete S.posted[a][b]; }
    if (kind === 'task') t.checked ? S.tasks[`${a}:${b}`] = at : delete S.tasks[`${a}:${b}`];
    if (kind === 'mile') t.checked ? S.miles[a] = at : delete S.miles[a];
    save();
    if (kind === 'posted') {
      if (editing) { const v = $('#ed').value; render(); $('#ed').value = v; } else render();
      $(`[data-tick="${t.dataset.tick}"]`).focus({ preventScroll: true });
    }
  } else if (t.dataset.fresh) { (S.asks[t.dataset.fresh] ??= {}).fresh = t.checked; save(); }
  else if (t.dataset.filter) { filter[t.dataset.filter] = t.value; render(); $(`[data-filter="${t.dataset.filter}"]`).focus({ preventScroll: true }); }
  else if (t.id === 'logweek') { S.log.week = t.value; save(); render(); $('#logweek').focus({ preventScroll: true }); }
  else if (t.id === 'start' && t.value) { S.start = t.value; save(); render(); toast('First day changed'); }
});
document.addEventListener('input', e => {
  const t = e.target, form = t.form?.id;
  if (t.dataset.ask) { (S.asks[t.dataset.ask] ??= {}).t = t.value; save(); }
  if (form === 'sim') {
    S.sim.values = { ...S.sim.values, [t.name]: +t.value }; save();
    t.parentElement.querySelector('output').textContent = show(plan.config.sim.inputs.find(x => x.key === t.name), +t.value);
    $('#result').innerHTML = simResult();
  } else if (form === 'log' && t.name) {
    const w = $('#logweek').value; (S.log[w] ??= {})[t.name] = t.name === 'note' ? t.value : Math.max(0, +t.value || 0); save();
    $('#fix').textContent = diagnose(S.log[w]);
    const el = $(`[data-total="${t.name}"]`); if (el) el.textContent = total(t.name);
  }
});
boot();
