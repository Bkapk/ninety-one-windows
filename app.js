import { addDays, dayNumber, simulate } from './model.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const NET = { x: 'X', li: 'LinkedIn' };
const app = $('#app'), sheet = $('#sheet');
let plan, S, filter = { week: 'all', net: 'all', pillar: 'all' }, viewDay = null;

/* ---------- saved progress (this device only) ---------- */
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { toast('This browser is not saving progress'); return false; } },
};
const fresh = () => ({ posted: {}, tasks: {}, edits: {}, log: {}, miles: {}, sim: {}, start: plan.config.start });
const save = () => store.set('w91', JSON.stringify(S));
// Progress can arrive from a link, so keep only the shape the page knows.
function clean(o) {
  const f = fresh(), obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  for (const k of ['posted', 'tasks', 'edits', 'log', 'miles', 'sim']) f[k] = obj(o?.[k]);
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
  catch { app.innerHTML = `<main class="lock"><h1>91 Windows</h1><p>The plan did not load. Check your connection and reload the page.</p></main>`; return; }
  const open = async p => {
    plan = await decrypt(box, p);
    store.set('w91-key', p);
    let saved; try { saved = JSON.parse(store.get('w91')); } catch {}
    S = clean(saved);
    if (sync) await receive(sync);
    addEventListener('hashchange', render);
    render();
  };
  if (pass) try { return await open(pass); } catch {}
  app.innerHTML = `<main class="lock"><h1>91 Windows</h1><form><label for="pass">Passphrase</label>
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
    if (!Object.keys({ ...S.posted, ...S.tasks, ...S.edits, ...S.log, ...S.miles }).length || confirm('Replace the progress on this device with the progress from the link?')) { S = incoming; save(); toast('Progress copied to this device'); }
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
const text = (p, n) => S.edits[`${p.id}:${n}`] ?? p[n];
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

/* ---------- the building ---------- */
const EXTRA = { 9: 'cat', 18: 'plant', 23: 'lamp', 30: 'plant', 37: 'cat', 44: 'lamp', 50: 'plant', 58: 'lamp', 64: 'plant', 72: 'cat', 79: 'lamp', 86: 'plant' };
const extraArt = {
  cat: '<path class="sil" d="M29 34c0-5 1-8 3-9l0-3 2 2h2l2-2v4c1 2 2 5 2 8z"/>',
  plant: '<path class="sil" d="M9 34v-4h6v4zM12 30c-4-1-5-4-5-7 3 0 5 2 5 5 0-4 2-6 5-6 0 4-2 7-5 8z"/>',
  lamp: '<path class="sil" d="M31 23h8l-2-6h-4zM34 23h2v11h-2z"/>',
};
function windowArt(d, color) {
  const wd = (d - 1) % 7;
  if (wd > 4) return `<svg viewBox="0 0 48 44" aria-hidden="true"><rect class="glass" x="11" y="4" width="26" height="34"/><path class="frame" d="M11 4h26v34H11zM24 4v34"/><path class="rail" d="M3 24h42M3 40h42M5 24v16M10 24v16M15 24v16M20 24v16M24.500 24v16M29 24v16M34 24v16M39 24v16M43 24v16"/></svg>`;
  return `<svg viewBox="0 0 48 44" aria-hidden="true"><rect class="glass" x="6" y="5" width="36" height="29"/>${color ? `<path style="fill:${color}" class="curtain" d="M6 5h13c0 12-3 20-9 29H6zM42 5H29c0 12 3 20 9 29h4z"/>` : ''}${extraArt[EXTRA[d]] || ''}<path class="frame" d="M6 5h36v29H6zM24 5v29"/><path class="sill" d="M4 36h40"/></svg>`;
}
function building() {
  const now = today();
  const floors = Array.from({ length: 13 }, (_, w) => {
    const cells = Array.from({ length: 7 }, (_, i) => {
      const d = w * 7 + i + 1, ps = postsOn(d), rest = i > 4;
      const lit = ps.length ? ps.some(p => S.posted[p.id]?.x || S.posted[p.id]?.li) : routine(d).some((_, t) => S.tasks[`${d}:${t}`]);
      const what = ps.length ? ps.map(p => p.title).join(', ') : rest ? 'No post' : 'Open day';
      return `<button class="win${lit ? ' lit' : ''}${d === now ? ' now' : ''}${d === (viewDay ?? now) ? ' sel' : ''}" data-act="day" data-day="${d}" title="${esc(fmt(d) + ': ' + what)}" aria-label="${esc(`Day ${d}, ${fmt(d)}. ${what}${lit ? '. Lit' : ''}`)}">${windowArt(d, ps[0] && `var(--p-${ps[0].pillar})`)}</button>`;
    }).join('');
    return `<div class="floor"><span class="fl" aria-hidden="true">${w + 1}</span>${cells}</div>`;
  }).join('');
  const sign = plan.config.milestones.map((m, i) => `<a href="#log" class="${S.miles[i] ? 'on' : ''}" title="${esc(m.name)}" aria-label="${esc(`Milestone ${i + 1}: ${m.name}${S.miles[i] ? ', reached' : ''}`)}">${m.letter}</a>`).join('');
  return `<section class="block" aria-label="91-day building">
    <div class="sign">${sign}</div><div class="roof" aria-hidden="true"></div>
    <div class="facade">${floors}</div>
    <div class="days" aria-hidden="true"><i></i><i>Mon</i><i>Tue</i><i>Wed</i><i>Thu</i><i>Fri</i><i>Sat</i><i>Sun</i></div>
    <ul class="legend">${Object.entries(plan.config.pillars).map(([k, p]) => `<li><i style="background:var(--p-${k})"></i>${esc(p.name)}</li>`).join('')}</ul>
  </section>`;
}

/* ---------- views ---------- */
function postCard(p, full) {
  return `<article class="post${done(p) ? ' done' : ''}">
    <p class="meta"><i style="background:var(--p-${p.pillar})"></i>${esc(plan.config.pillars[p.pillar].name)}<span>${full ? '' : fmt(p.day)}</span></p>
    <h3><a href="#post/${p.id}">${esc(p.title)}</a></h3>
    <p class="hook">${esc((text(p, 'li') || text(p, 'x')).split('\n')[0])}</p>
    <div class="row">${nets(p).map(n => `<button data-act="copy" data-id="${p.id}" data-net="${n}">Copy for ${NET[n]}</button>`).join('')}
    ${nets(p).map(n => tick(`posted:${p.id}:${n}`, S.posted[p.id]?.[n], `Posted on ${NET[n]}`)).join('')}</div></article>`;
}
const tick = (key, on, label) => `<label class="tick"><input type="checkbox" data-tick="${key}" ${on ? 'checked' : ''}><span>${esc(label)}</span></label>`;

function viewToday() {
  const now = today(), d = viewDay ?? Math.min(91, Math.max(1, now)), ps = postsOn(d), week = Math.ceil(d / 7);
  const lit = plan.posts.filter(done).length;
  const when = d === now ? 'Today' : now < 1 && d === 1 ? 'First day' : fmt(d, { weekday: 'long' });
  return `<div class="home"><div class="dayview">
    <p class="when">${when}, day ${d} of 91</p>
    <h1>${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
    <p class="aim"><strong>Week ${week}.</strong> ${esc(plan.config.weeks[week - 1])}</p>
    <div class="row nav"><button data-act="day" data-day="${d - 1}" ${d < 2 ? 'disabled' : ''}>Previous day</button><button data-act="day" data-day="${d + 1}" ${d > 90 ? 'disabled' : ''}>Next day</button>${d !== now && now > 0 && now < 92 ? '<button data-act="day" data-day="now">Back to today</button>' : ''}</div>
    ${ps.map(p => postCard(p, true)).join('') || `<p class="empty">${(d - 1) % 7 > 4 ? 'No post today. Use the time to record and review.' : 'No post planned today.'}</p>`}
    <h2>To do</h2><ul class="todo">${routine(d).map((t, i) => `<li>${tick(`task:${d}:${i}`, S.tasks[`${d}:${i}`], t)}</li>`).join('')}</ul>
    <p class="count">${lit} of ${plan.posts.length} posts published. Each one lights a window.</p>
  </div>${building()}</div>`;
}

function viewPosts() {
  const sel = (k, label, opts) => `<label>${label}<select data-filter="${k}">${opts.map(([v, t]) => `<option value="${v}" ${filter[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const list = plan.posts.filter(p => (filter.week === 'all' || Math.ceil(p.day / 7) === +filter.week) && (filter.net === 'all' || p[filter.net]) && (filter.pillar === 'all' || p.pillar === filter.pillar));
  const weeks = [...new Set(list.map(p => Math.ceil(p.day / 7)))];
  return `<h1>Posts</h1><p class="lead">${plan.posts.length} drafts, ready to copy. Change any wording that does not sound like you before it goes out.</p>
    <div class="filters">${sel('week', 'Week', [['all', 'All weeks'], ...plan.config.weeks.map((_, i) => [String(i + 1), `Week ${i + 1}`])])}${sel('net', 'Network', [['all', 'Both'], ['x', 'X'], ['li', 'LinkedIn']])}${sel('pillar', 'Theme', [['all', 'All themes'], ...Object.entries(plan.config.pillars).map(([k, p]) => [k, p.name])])}</div>
    ${weeks.map(w => `<section class="wk"><h2>Week ${w}</h2><p>${esc(plan.config.weeks[w - 1])}</p><div class="cards">${list.filter(p => Math.ceil(p.day / 7) === w).map(p => postCard(p)).join('')}</div></section>`).join('') || '<p class="empty">No posts match these filters.</p>'}`;
}

function openPost(id, net) {
  const p = plan.posts.find(q => q.id === id); if (!p) return;
  net = p[net] ? net : p.li ? 'li' : 'x';
  const t = text(p, net), fold = net === 'x' ? 280 : 210, cut = t.length > fold ? Math.max(t.lastIndexOf(' ', fold), t.lastIndexOf('\n', fold)) : t.length;
  const i = plan.posts.indexOf(p), prev = plan.posts[i - 1], next = plan.posts[i + 1];
  sheet.innerHTML = `<header><p class="meta"><i style="background:var(--p-${p.pillar})"></i>${esc(plan.config.pillars[p.pillar].name)}<span>${fmt(p.day)}</span></p><button data-act="close">Close</button></header>
    <h2 id="sheet-title">${esc(p.title)}</h2>
    ${nets(p).length > 1 ? `<div class="seg" role="group" aria-label="Network">${nets(p).map(n => `<button data-act="net" data-id="${id}" data-net="${n}" aria-pressed="${n === net}">${NET[n]}</button>`).join('')}</div>` : ''}
    <div class="feed ${net}"><p class="who"><b>Bleart Kepuska</b></p><div class="txt">${esc(t.slice(0, cut))}${cut < t.length ? `<span class="fold">Readers see the text above before they tap “more”</span>${esc(t.slice(cut).trimStart())}` : ''}</div><p class="shot">${esc(p.visual)}</p></div>
    <p class="chars">${t.length.toLocaleString('en-US')} characters${net === 'x' && t.length > 280 ? '. Over 280, so it needs X Premium or a thread.' : ''}</p>
    <div class="row"><button class="primary" data-act="copy" data-id="${id}" data-net="${net}">Copy for ${NET[net]}</button>${p.reply ? `<button data-act="copy" data-id="${id}" data-net="reply">Copy first reply</button>` : ''}<button data-act="edit" data-id="${id}" data-net="${net}">Edit text</button></div>
    <div class="row">${nets(p).map(n => tick(`posted:${id}:${n}`, S.posted[id]?.[n], `Posted on ${NET[n]}`)).join('')}</div>
    <dl><dt>Attach</dt><dd>${esc(p.visual)}</dd>${p.reply ? `<dt>First reply</dt><dd class="pre">${esc(p.reply)}</dd>` : ''}${p.goal ? `<dt>Goal</dt><dd>${esc(p.goal)}</dd>` : ''}<dt>Proof</dt><dd>${esc(p.proof)}</dd>${p.check ? `<dt>Before you post</dt><dd class="warn">${esc(p.check)}</dd>` : ''}</dl>
    <footer>${prev ? `<a href="#post/${prev.id}">Previous: ${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="#post/${next.id}">Next: ${esc(next.title)}</a>` : ''}</footer>`;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

function chart(sim, key) {
  const W = 720, H = 280, L = 54, B = 26, d = sim[key], max = Math.max(...d.map(m => m.hi), 1);
  const x = m => L + m * (W - L - 12) / 11, y = v => 10 + (H - B - 10) * (1 - v / max);
  const line = k => d.map((m, i) => `${x(i).toFixed(1)},${y(m[k]).toFixed(1)}`).join(' ');
  const back = d.map((m, i) => `${x(i).toFixed(1)},${y(m.lo).toFixed(1)}`).reverse().join(' ');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Simulated total cash collected over 12 months: middle result ${money(d[11].mid)}, range ${money(d[11].lo)} to ${money(d[11].hi)}">
    ${[0, .5, 1].map(f => `<path class="grid" d="M${L} ${y(max * f)}H${W - 12}"/><text x="${L - 8}" y="${y(max * f) + 4}" text-anchor="end">${money(max * f)}</text>`).join('')}
    <polygon class="band" points="${line('hi')} ${back}"/><polyline class="mid" points="${line('mid')}"/><circle class="dot" cx="${x(11)}" cy="${y(d[11].mid)}" r="5"/>
    ${[0, 2, 5, 8, 11].map(m => `<text x="${x(m)}" y="${H - 5}" text-anchor="middle">M${m + 1}</text>`).join('')}</svg>`;
}
const simValues = () => ({ ...plan.config.sim.presets[S.sim.preset || 'steady'].values, ...S.sim.values });
function simResult() {
  const a = simValues(), r = simulate(a), e = r.cum[11], q = r.cash.slice(9).reduce((s, m) => s + m.mid, 0);
  const dl = r.cum.map((m, i) => `<tr><td>${i + 1}</td><td>${money(m.lo)}</td><td>${money(m.mid)}</td><td>${money(m.hi)}</td></tr>`).join('');
  return `<p class="big">${money(e.mid)}<span>collected in 12 months, middle result</span></p>
    <p>One run in ten ends below ${money(e.lo)}. One in ten ends above ${money(e.hi)}.</p>${chart(r, 'cum')}
    <ul class="facts"><li><b>${Math.round(r.winBy3 * 100)}%</b> of runs win a client within 3 months</li><li><b>${r.firstWin > 12 ? 'None' : 'Month ' + r.firstWin}</b> typical first win</li><li><b>${money(q)}</b> collected in the last 3 months</li><li><b>${Math.round(r.backlog * 100)}%</b> of runs end with 3 or more projects waiting</li></ul>
    <details><summary>Monthly numbers</summary><div class="scroll"><table><thead><tr><th>Month</th><th>Low</th><th>Middle</th><th>High</th></tr></thead><tbody>${dl}</tbody></table></div></details>`;
}
function viewMoney() {
  const c = plan.config.sim, a = simValues(), cur = S.sim.preset || 'steady';
  return `<h1>Money</h1><p class="lead">${esc(c.intro)}</p>
    <div class="seg" role="group" aria-label="Scenario">${Object.entries(c.presets).map(([k, p]) => `<button data-act="preset" data-k="${k}" aria-pressed="${k === cur}">${esc(p.name)}</button>`).join('')}</div>
    <p class="note">${esc(c.presets[cur].note)}</p>
    <div class="sim"><form id="sim">${c.inputs.map(i => `<label><span>${esc(i.label)}</span><output>${show(i, a[i.key])}</output><input type="range" name="${i.key}" min="${i.min}" max="${i.max}" step="${i.step}" value="${a[i.key]}"><small>${esc(i.why)}</small></label>`).join('')}</form><div id="result" aria-live="polite">${simResult()}</div></div>
    <article class="doc">${md(plan.docs.find(d => d.slug === 'ladder')?.md || '')}</article>`;
}
const show = (i, v) => i.unit === '$' ? money(v) : v + (i.unit || '');

function viewPlaybook(slug) {
  const list = plan.docs.filter(d => d.slug !== 'ladder'), doc = list.find(d => d.slug === slug) || list[0];
  return `<div class="book"><nav aria-label="Playbook">${list.map(d => `<a href="#playbook/${d.slug}" ${d === doc ? 'aria-current="page"' : ''}>${esc(d.name)}</a>`).join('')}</nav><article class="doc">${md(doc.md)}</article></div>`;
}

function diagnose(r) {
  const n = k => +r[k] || 0;
  for (const rule of plan.config.log.rules) if (n(rule.key) < rule.below) return rule.say;
  return plan.config.log.good;
}
function viewLog() {
  const c = plan.config.log, w = Math.min(13, Math.max(1, Math.ceil(today() / 7)));
  const week = +(S.log.week || w), r = S.log[week] || {};
  const total = k => Array.from({ length: 13 }, (_, i) => +S.log[i + 1]?.[k] || 0).reduce((a, b) => a + b, 0);
  return `<h1>Log</h1><p class="lead">Ten minutes every Sunday. Conversations and calls matter here; likes do not.</p>
    <div class="log"><form id="log"><label>Week<select id="logweek">${plan.config.weeks.map((_, i) => `<option value="${i + 1}" ${i + 1 === week ? 'selected' : ''}>Week ${i + 1}, from ${fmt(i * 7 + 1, { day: 'numeric', month: 'short' })}</option>`).join('')}</select></label>
      ${c.fields.map(f => `<label>${esc(f.label)}<input type="number" min="0" inputmode="numeric" name="${f.key}" value="${esc(r[f.key] ?? '')}"></label>`).join('')}
      <label class="wide">What did you learn?<textarea name="note" rows="3">${esc(r.note ?? '')}</textarea></label></form>
    <div><h2>What to fix next</h2><p id="fix" class="fix">${esc(Object.keys(r).length ? diagnose(r) : 'Fill in this week’s numbers to see which step needs work.')}</p>
      <h2>Total so far</h2><dl class="totals">${c.fields.map(f => `<div><dt>${esc(f.label)}</dt><dd data-total="${f.key}">${total(f.key).toLocaleString('en-US')}</dd></div>`).join('')}</dl></div></div>
    <h2>Rooftop sign</h2><p>Each milestone switches on one letter above the building.</p><ul class="todo">${plan.config.milestones.map((m, i) => `<li>${tick(`mile:${i}`, S.miles[i], `${m.letter}: ${m.name}`)}</li>`).join('')}</ul>
    <h2>Settings</h2><p>Progress is saved in this browser. To continue on another device, copy the progress link and open it there. The link replaces that device’s progress and includes your passphrase, so send it only to yourself.</p>
    <div class="row"><button data-act="sync">Copy progress link</button><button data-act="lock">Lock this device</button><label class="inline">First day <input type="date" id="start" value="${S.start}"></label></div>`;
}

/* ---------- render and events ---------- */
const VIEWS = { today: ['Today', viewToday], posts: ['Posts', viewPosts], money: ['Money', viewMoney], playbook: ['Playbook', viewPlaybook], log: ['Log', viewLog] };
let lastView = '';
function render() {
  let [v, arg] = location.hash.slice(1).split('/');
  if (v === 'post') { if (!lastView) paint('posts'); return openPost(arg); }
  if (sheet.open) sheet.close();
  paint(VIEWS[v] ? v : 'today', arg);
}
function paint(v, arg) {
  const y = scrollY, at = v + (arg ? '/' + arg : ''), same = lastView === at;
  app.innerHTML = `<a class="skip" href="#main" data-act="skip">Skip to content</a><header class="top"><a class="brand" href="#today">91 Windows</a><nav aria-label="Main">${Object.entries(VIEWS).map(([k, [n]]) => `<a href="#${k}" ${k === v ? 'aria-current="page"' : ''}>${n}</a>`).join('')}</nav></header><main id="main" tabindex="-1" class="v-${v}">${VIEWS[v][1](arg)}</main>`;
  document.title = `${VIEWS[v][0]} · 91 Windows`;
  scrollTo(0, same ? y : 0);
  lastView = at;
}
sheet.addEventListener('close', () => { if (location.hash.startsWith('#post/')) { history.replaceState(null, '', '#' + lastView); render(); } });
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

const acts = {
  skip: (_, e) => { e.preventDefault(); $('#main').focus(); },
  day: b => { viewDay = b.dataset.day === 'now' ? null : +b.dataset.day; if (viewDay === today()) viewDay = null; const f = b.closest('.win') ? `.win[data-day="${b.dataset.day}"]` : null; paint('today'); if (f) { $(f)?.focus({ preventScroll: true }); if (innerWidth < 900) $('.dayview').scrollIntoView(); } },
  copy: b => { const p = plan.posts.find(q => q.id === b.dataset.id), n = b.dataset.net; copy(n === 'reply' ? p.reply : text(p, n), n === 'reply' ? 'First reply copied' : `Copied for ${NET[n]}`); },
  net: b => openPost(b.dataset.id, b.dataset.net),
  close: () => sheet.close(),
  edit: b => {
    const { id, net } = b.dataset, p = plan.posts.find(q => q.id === id), box = $('.feed', sheet);
    box.outerHTML = `<div class="editor"><label for="ed">Your version for ${NET[net]}</label><textarea id="ed" rows="14">${esc(text(p, net))}</textarea><div class="row"><button class="primary" data-act="saveedit" data-id="${id}" data-net="${net}">Save text</button><button data-act="reset" data-id="${id}" data-net="${net}">Restore original</button></div></div>`;
    b.remove(); $('#ed').focus();
  },
  saveedit: b => { S.edits[`${b.dataset.id}:${b.dataset.net}`] = $('#ed').value.trim(); save(); openPost(b.dataset.id, b.dataset.net); toast('Text saved'); },
  reset: b => { delete S.edits[`${b.dataset.id}:${b.dataset.net}`]; save(); openPost(b.dataset.id, b.dataset.net); toast('Original restored'); },
  preset: b => { S.sim = { preset: b.dataset.k }; save(); paint('money'); },
  sync: async () => { const code = toUrl(await squeeze(new TextEncoder().encode(JSON.stringify(S)), CompressionStream)); copy(`${location.origin}${location.pathname}#k=${encodeURIComponent(store.get('w91-key'))}&s=${code}`, 'Progress link copied'); },
  lock: () => { try { localStorage.removeItem('w91-key'); } catch {} location.reload(); },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) acts[b.dataset.act]?.(b, e); });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.tick) {
    const [kind, a, b] = t.dataset.tick.split(':'), at = new Date().toISOString();
    if (kind === 'posted') { S.posted[a] ??= {}; t.checked ? S.posted[a][b] = at : delete S.posted[a][b]; }
    if (kind === 'task') t.checked ? S.tasks[`${a}:${b}`] = at : delete S.tasks[`${a}:${b}`];
    if (kind === 'mile') t.checked ? S.miles[a] = at : delete S.miles[a];
    save();
    if (kind === 'posted' && t.checked) toast('Window lit');
    if (!sheet.open) { const k = t.dataset.tick; paint(...lastView.split('/')); $(`[data-tick="${k}"]`)?.focus({ preventScroll: true }); }
  } else if (t.dataset.filter) { filter[t.dataset.filter] = t.value; const k = t.dataset.filter; paint('posts'); $(`[data-filter="${k}"]`).focus({ preventScroll: true }); }
  else if (t.id === 'logweek') { S.log.week = t.value; save(); paint('log'); }
  else if (t.id === 'start' && t.value) { S.start = t.value; viewDay = null; save(); paint('log'); toast('First day changed'); }
});
document.addEventListener('input', e => {
  const t = e.target, form = t.form?.id;
  if (form === 'sim') {
    const i = plan.config.sim.inputs.find(x => x.key === t.name);
    S.sim.values = { ...S.sim.values, [t.name]: +t.value }; save();
    t.parentElement.querySelector('output').textContent = show(i, +t.value);
    $('#result').innerHTML = simResult();
  } else if (form === 'log' && t.name) {
    const w = $('#logweek').value; (S.log[w] ??= {})[t.name] = t.name === 'note' ? t.value : Math.max(0, +t.value || 0); save();
    $('#fix').textContent = diagnose(S.log[w]);
    const el = $(`[data-total="${t.name}"]`); if (el) el.textContent = Array.from({ length: 13 }, (_, i) => +S.log[i + 1]?.[t.name] || 0).reduce((a, b) => a + b, 0).toLocaleString('en-US');
  }
});
boot();
