/* The Studih Archives — read-only Discord-style viewer.
   Data: data/messages.json produced by tools/build_data.py from the exported CSV.
   Nothing here sends messages or talks to Discord. */
{
'use strict';

/* ---------- constants & helpers ---------- */
const BATCH = 90, MAX_DOM = 450, EDGE = 1600, GROUP_MS = 7 * 60 * 1000, PAGE = 25;
const F = { ATT: 1, RX: 2, LINK: 4, JOIN: 8, PIN: 16, IMG: 32, VID: 64, AUD: 128, FILE: 256, EMBED: 512 };
const $ = (s, r = document) => r.querySelector(s);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s).replace(/[&<>"']/g, c => ESC[c]);
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nf = new Intl.NumberFormat('en-US');
const fmtN = n => nf.format(n);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,:;'")\]!?*]/g;
const PICTO = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|‍|️|⃣|\s)+$/u;

const dDay = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const dShort = new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
const dTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const dFull = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const dMon = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const dMonth = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const okTs = t => t === t && t != null; // not NaN
const dayStartOf = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function fmtStamp(t) {
  if (!okTs(t)) return 'Unknown date';
  const today = dayStartOf(Date.now()), d = dayStartOf(t);
  if (d === today) return 'Today at ' + dTime.format(t);
  if (d === today - 864e5) return 'Yesterday at ' + dTime.format(t);
  return dShort.format(t) + ' ' + dTime.format(t);
}
const fmtTime = t => okTs(t) ? dTime.format(t) : '';
const fmtFull = t => okTs(t) ? dFull.format(t).replace(/, (\d{1,2}:\d\d)/, ' at $1') : 'Unknown date';
const fmtDay = t => okTs(t) ? dDay.format(t) : 'Unknown date';

/* role-like name colours: distinct for the most active members */
const NAME_COLORS = ['#f47b67', '#5ab8f2', '#48dd7c', '#f8a532', '#c88df5', '#f47fff', '#45ddc0', '#ffd166', '#ff7aa2', '#9cb0ff', '#7bd389', '#e8a07a', '#a3c4ff', '#d4b5ff', '#66e0ff', '#ffb3c7'];
const AV_COLORS = ['#5865f2', '#757e8a', '#3ba55c', '#faa61a', '#ed4245', '#eb459e'];

/* ---------- state ---------- */
const D = { meta: null, names: [], N: 0 };
const W = { s: 0, e: 0 };
const S = { q: '', parsed: null, hits: [], sort: 'new', page: 0 };
let sc, list, welcome;

/* ---------- load ---------- */
async function load() {
  const status = $('#bootStatus');
  const inline = document.getElementById('archive-data');
  let data;
  if (inline) data = JSON.parse(inline.textContent);
  else {
    const res = await fetch('data/messages.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (res.body && res.body.getReader) {
      const rd = res.body.getReader(), parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        parts.push(value); got += value.length;
        status.textContent = `Loading messages… ${(got / 1048576).toFixed(1)} MB`;
      }
      const buf = new Uint8Array(got); let o = 0;
      for (const p of parts) { buf.set(p, o); o += p.length; }
      data = JSON.parse(new TextDecoder().decode(buf));
    } else data = await res.json();
  }
  status.textContent = `Indexing ${fmtN(data.messages.length)} messages…`;
  await new Promise(r => setTimeout(r, 0));
  prepare(data);
  init();
}

function prepare(data) {
  const M = data.messages, N = M.length;
  D.meta = data.meta || {}; D.names = data.names || []; D.N = N;
  D.nameIdx = new Int32Array(N); D.mem = new Int32Array(N); D.ts = new Float64Array(N);
  D.content = new Array(N); D.att = new Array(N); D.rx = new Array(N); D.lc = new Array(N);
  D.flags = new Uint16Array(N); D.head = new Uint8Array(N); D.dayStart = new Uint8Array(N); D.dayIdx = new Int32Array(N);

  const byId = new Map(); D.members = [];
  D.nameMem = D.names.map(([id, name]) => {
    let m = byId.get(id);
    if (!m) { m = { i: D.members.length, id, names: new Map(), count: 0, idx: [] }; byId.set(id, m); D.members.push(m); }
    m.names.set(name, 0);
    return m.i;
  });

  D.days = []; let lastKey = null, lastTs = NaN;
  for (let i = 0; i < N; i++) {
    const r = M[i];
    const ni = r[0] | 0, content = r[2] == null ? '' : String(r[2]), att = r[3] == null ? '' : String(r[3]), rx = r[4] == null ? '' : String(r[4]);
    const ts = typeof r[1] === 'number' ? r[1] : NaN;
    D.nameIdx[i] = ni; D.ts[i] = ts; D.content[i] = content; D.att[i] = att; D.rx[i] = rx;
    D.lc[i] = content.toLowerCase();
    const mi = D.nameMem[ni] ?? 0, m = D.members[mi];
    D.mem[i] = mi; m.count++; m.idx.push(i);
    const nm = D.names[ni] ? D.names[ni][1] : 'Unknown User';
    m.names.set(nm, (m.names.get(nm) || 0) + 1);

    let f = 0;
    if (att.trim()) {
      f |= F.ATT;
      for (const a of splitAtts(att)) { const k = attInfo(a).kind; f |= k === 'image' ? F.IMG : k === 'video' ? F.VID : k === 'audio' ? F.AUD : F.FILE; }
    }
    if (rx.trim()) f |= F.RX;
    const urls = content.match(URL_RE);
    if (urls) { f |= F.LINK; if (urls.some(u => embedFor(u))) f |= F.EMBED; }
    if (!att && content === 'Joined the server.') f |= F.JOIN;
    if (!att && content === 'Pinned a message.') f |= F.PIN;
    D.flags[i] = f;

    const t = okTs(ts) ? ts : lastTs;
    const dt = okTs(t) ? new Date(t) : null;
    const key = dt ? dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate() : -1;
    if (key !== lastKey) { D.days.push({ key, first: i, count: 0, t: okTs(t) ? dayStartOf(t) : NaN }); D.dayStart[i] = 1; lastKey = key; }
    D.days[D.days.length - 1].count++;
    D.dayIdx[i] = D.days.length - 1;

    const sys = f & (F.JOIN | F.PIN), psys = i > 0 && (D.flags[i - 1] & (F.JOIN | F.PIN));
    D.head[i] = (i === 0 || D.dayStart[i] || sys || psys || D.nameIdx[i - 1] !== ni ||
      !(okTs(ts) && okTs(D.ts[i - 1]) && ts - D.ts[i - 1] <= GROUP_MS)) ? 1 : 0;
    if (okTs(ts)) lastTs = ts;
  }
  D.dayByKey = new Map(D.days.map((d, k) => [d.key, k]));

  for (const m of D.members) {
    m.idx = Int32Array.from(m.idx);
    let best = '', bc = -1;
    for (const [n, c] of m.names) if (c > bc) { best = n; bc = c; }
    for (const [n, c] of m.names) if (!c) m.names.delete(n);
    m.raw = best;
    m.bot = /#\d{4}$/.test(best);
    m.display = best.replace(/#\d{4}$/, '') || 'Unknown User';
    m.lc = [...m.names.keys(), m.id].map(s => s.toLowerCase());
    let av = 0;
    try { av = Number((BigInt(m.id) >> 22n) % 6n); } catch { av = hash(m.id) % 6; }
    m.avColor = AV_COLORS[av];
    m.first = m.idx[0]; m.last = m.idx[m.idx.length - 1];
  }
  const ranked = D.members.slice().sort((a, b) => b.count - a.count);
  ranked.forEach((m, r) => { m.color = `var(--nc${r < NAME_COLORS.length ? r : hash(m.id) % NAME_COLORS.length})`; m.rank = r; });
  D.ranked = ranked;
  let fa = 0, fr = 0; for (let i = 0; i < N; i++) { if (D.flags[i] & F.ATT) fa++; if (D.flags[i] & F.RX) fr++; }
  D.attCount = fa; D.rxCount = fr;
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/* ---------- content rendering ---------- */
function splitAtts(s) { return s ? s.split(/,(?=\s*https?:\/\/)/).map(x => x.trim()).filter(Boolean) : []; }
function attInfo(u) {
  let path = u, ex = null, isUrl = /^https?:\/\//.test(u);
  if (isUrl) { try { const U = new URL(u); path = U.pathname; ex = U.searchParams.get('ex'); } catch { } }
  let name = path.split('/').filter(Boolean).pop() || u;
  try { name = decodeURIComponent(name); } catch { }
  const ext = (name.match(/\.([a-z0-9]{1,5})$/i) || [, ''])[1].toLowerCase();
  const kind = /^(png|jpe?g|gif|webp|bmp|avif)$/.test(ext) ? 'image' : /^(mp4|mov|webm|mkv|m4v)$/.test(ext) ? 'video'
    : /^(mp3|ogg|wav|m4a|flac|opus)$/.test(ext) ? 'audio' : ext === 'pdf' ? 'pdf' : /^(zip|rar|7z|tar|gz)$/.test(ext) ? 'archive' : 'file';
  return { u, isUrl, name, ext, kind, ex: ex ? parseInt(ex, 16) * 1000 : null };
}
const KIND = { image: ['Image', '#5865f2'], video: ['Video', '#eb459e'], audio: ['Audio', '#3ba55c'], pdf: ['PDF document', '#ed4245'], archive: ['Archive', '#faa61a'], file: ['File', '#949ba4'] };
const ICON = {
  copy: '<svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1Zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Zm0 16H8V7h11v14Z"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0ZM8.5 19.5a4 4 0 0 1-2.8-6.8l2.1-2.1 1.4 1.4-2.1 2.1a2 2 0 0 0 2.8 2.8l2.1-2.1 1.4 1.4-2.1 2.1a4 4 0 0 1-2.8 1.2Zm7.8-5.7-1.4-1.4 2.1-2.1a2 2 0 0 0-2.8-2.8l-2.1 2.1-1.4-1.4 2.1-2.1a4 4 0 0 1 5.6 5.6l-2.1 2.1Z"/></svg>',
  user: '<svg viewBox="0 0 24 24"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4.4 0-8 2-8 4.5V20h16v-1.5c0-2.5-3.6-4.5-8-4.5Z"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3h-7ZM19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7Z"/></svg>',
  join: '<svg class="sys-ic join" viewBox="0 0 18 18"><path d="M0 8h14.2l-3.6-3.6L12 3l6 6-6 6-1.4-1.4 3.6-3.6H0z"/></svg>',
  pin: '<svg class="sys-ic pin" viewBox="0 0 24 24"><path d="M19 12.9V11l-3-3V4h1V2H7v2h1v4l-3 3v1.9h6V21l1 1 1-1v-8.1h6Z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M18.4 4.2 12 10.6 5.6 4.2 4.2 5.6 10.6 12l-6.4 6.4 1.4 1.4 6.4-6.4 6.4 6.4 1.4-1.4-6.4-6.4 6.4-6.4z"/></svg>',
};
function fileIcon(kind) {
  const c = KIND[kind][1];
  const glyph = { image: '<path d="M8 25l4-5 3 3 4-6 5 8z" fill="#fff"/>', video: '<path d="M12 17v10l8-5z" fill="#fff"/>', audio: '<path d="M18 15v9.3a3 3 0 1 0 2 2.7V18h3v-3z" fill="#fff"/>',
    pdf: '<text x="15" y="27" font-size="8" font-weight="700" text-anchor="middle" fill="#fff" font-family="sans-serif">PDF</text>', archive: '<path d="M14 13h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2zm2 2h2v2h-2zm-2 2h4v5h-4z" fill="#fff"/>', file: '<path d="M9 20h12v2H9zm0 4h12v2H9z" fill="#fff"/>' }[kind];
  return `<svg class="fi" viewBox="0 0 30 40"><path d="M2 0h18l10 10v28a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V2a2 2 0 0 1 2-2Z" fill="${c}"/><path d="M20 0v8a2 2 0 0 0 2 2h8z" fill="rgba(255,255,255,.35)"/>${glyph}</svg>`;
}

function md(src) {
  if (!src) return '';
  const store = [], put = h => '\u0000' + (store.push(h) - 1) + '\u0000';
  let s = src;
  s = s.replace(/```(?:[\w+-]*\n)?([\s\S]*?)```/g, (_, c) => put(`<pre><code>${esc(c.replace(/^\n/, ''))}</code></pre>`));
  s = s.replace(/``([^`]+)``|`([^`\n]+)`/g, (_, a, b) => put(`<code>${esc(a || b)}</code>`));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => put(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>`));
  s = s.replace(URL_RE, u => put(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`));
  s = esc(s)
    .replace(/\|\|([\s\S]+?)\|\|/g, '<span class="spoiler">$1</span>')
    .replace(/\*\*\*(?!\s)([\s\S]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?!\s)([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?!\s)([\s\S]+?)__/g, '<u>$1</u>')
    .replace(/(^|[^*\w])\*(?![\s*])([^*\n]+?)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?![\s_])([^_\n]+?)_(?![_\w])/g, '$1<em>$2</em>')
    .replace(/~~(?!\s)([\s\S]+?)~~/g, '<s>$1</s>')
    .replace(/@(everyone|here)\b/g, '<span class="mention">@$1</span>');
  const lines = s.split('\n'), out = [];
  let q = null;
  const flush = () => { if (q) { out.push({ b: 1, h: `<blockquote>${q.join('\n')}</blockquote>` }); q = null; } };
  for (const ln of lines) {
    let m;
    if ((m = ln.match(/^&gt; ?(.*)$/)) && (ln.startsWith('&gt; ') || ln === '&gt;')) { (q ||= []).push(m[1]); continue; }
    flush();
    if ((m = ln.match(/^(#{1,3}) (.+)$/))) out.push({ b: 1, h: `<h4>${m[2]}</h4>` });
    else if ((m = ln.match(/^-# (.+)$/))) out.push({ b: 1, h: `<span class="sub">${m[1]}</span>` });
    else out.push({ b: 0, h: ln });
  }
  flush();
  let html = '';
  out.forEach((o, k) => { if (k && !o.b && !out[k - 1].b) html += '\n'; else if (k && o.b && !out[k - 1].b && out[k - 1].h === '') html += ''; html += o.h; });
  return html.replace(/\u0000(\d+)\u0000/g, (_, n) => store[n]);
}
function isJumbo(s) { const t = s.trim(); return t && t.length < 120 && ONLY_EMOJI.test(t) && PICTO.test(t) && !/[A-Za-z0-9]/.test(t); }

function embedFor(u) {
  let U; try { U = new URL(u); } catch { return null; }
  const h = U.hostname.replace(/^www\.|^m\./, ''), p = U.pathname;
  if (h === 'youtube.com' || h === 'youtu.be' || h === 'music.youtube.com') {
    const id = h === 'youtu.be' ? p.slice(1) : (U.searchParams.get('v') || (p.match(/\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1]);
    if (!id) return null;
    return { type: 'video', provider: 'YouTube', color: '#ff0000', title: p.startsWith('/shorts') ? 'YouTube Shorts' : 'YouTube video', id };
  }
  const gif = { 'tenor.com': 'Tenor', 'klipy.com': 'Klipy', 'giphy.com': 'GIPHY' }[h];
  if (gif) {
    let slug = (p.match(/\/(?:view|gifs|stickers)\/([^/?#]+)/) || [])[1];
    if (!slug) return null;
    try { slug = decodeURIComponent(slug); } catch { }
    slug = slug.replace(/-gif-\d+$/, '').replace(/-\d{5,}$/, '').replace(/-[a-zA-Z0-9]{10,}$/, '').replace(/[-_]+/g, ' ').trim();
    return { type: 'gif', provider: gif, title: slug || 'GIF' };
  }
  const known = {
    'open.spotify.com': ['Spotify', '#1db954', () => 'Spotify ' + ((p.match(/\/(track|album|playlist|artist|episode|show)\//) || [, 'link'])[1])],
    'tiktok.com': ['TikTok', '#fe2c55', () => { const a = p.match(/\/(@[^/]+)/); return a ? a[1] + ' on TikTok' : 'TikTok video'; }],
    'instagram.com': ['Instagram', '#e1306c', () => 'Instagram ' + (/\/reels?\//.test(p) ? 'reel' : /\/p\//.test(p) ? 'post' : 'link')],
    'medal.tv': ['Medal', '#f5a623', () => 'Medal clip'],
    'docs.google.com': ['Google Docs', '#4285f4', () => 'Google ' + ((p.match(/^\/(document|forms|spreadsheets|presentation)/) || [, 'Docs'])[1].replace('spreadsheets', 'Sheets').replace('document', 'Docs document').replace('forms', 'Forms').replace('presentation', 'Slides'))],
    'garticphone.com': ['Gartic Phone', '#8f5bff', () => 'Gartic Phone lobby'],
    'teams.microsoft.com': ['Microsoft Teams', '#6264a7', () => 'Microsoft Teams link'],
    'reddit.com': ['Reddit', '#ff4500', () => { const r = p.match(/\/r\/([^/]+)/); return r ? 'r/' + r[1] : 'Reddit'; }],
    'roblox.com': ['Roblox', '#e2231a', () => 'Roblox'],
    'richup.io': ['Richup.io', '#27ae60', () => 'Richup.io room'],
    'play.typeracer.com': ['TypeRacer', '#2f80ed', () => 'TypeRacer race'],
  }[h];
  if (known) return { type: 'link', provider: known[0], color: known[1], title: known[2]() };
  return null;
}
function gradFor(s) { const h = hash(s) % 360; return `linear-gradient(135deg,hsl(${h} 45% 32%),hsl(${(h + 50) % 360} 50% 18%))`; }

function embedsHTML(content) {
  const urls = [...new Set(content.match(URL_RE) || [])].slice(0, 4);
  let h = '';
  for (const u of urls) {
    const e = embedFor(u); if (!e) continue;
    const href = esc(u);
    if (e.type === 'gif') h += `<a class="gif" href="${href}" target="_blank" rel="noopener noreferrer" style="background:${gradFor(u)}"><b>GIF</b><span>${esc(e.title)}</span><em>${e.provider}</em></a>`;
    else if (e.type === 'video') h += `<div class="embed" style="border-left-color:${e.color}"><div class="embed-p">${e.provider}</div><a class="embed-t" href="${href}" target="_blank" rel="noopener noreferrer">${e.title}</a><a class="embed-th" href="${href}" target="_blank" rel="noopener noreferrer" style="background:${gradFor(e.id)}"><span class="play">${ICON.play}</span><small>${esc(e.id)}</small></a></div>`;
    else h += `<div class="embed" style="border-left-color:${e.color}"><div class="embed-p">${e.provider}</div><a class="embed-t" href="${href}" target="_blank" rel="noopener noreferrer">${esc(e.title)}</a></div>`;
  }
  return h;
}

function attsHTML(att) {
  const list = splitAtts(att); if (!list.length) return '';
  let h = '<div class="atts">';
  for (const a of list) {
    const x = attInfo(a), href = esc(a);
    const expired = x.ex && x.ex < Date.now();
    const note = !x.isUrl ? 'Attachment' : expired ? `${KIND[x.kind][0]} · link expired ${dMon.format(x.ex)}` : `${KIND[x.kind][0]}${x.ex ? ' · available until ' + dMon.format(x.ex) : ''}`;
    const tag = x.isUrl ? 'a' : 'span', attrs = x.isUrl ? ` href="${href}" target="_blank" rel="noopener noreferrer"` : '';
    h += `<div class="att" data-kind="${x.kind}">`;
    if (x.kind === 'image' && x.isUrl && !expired) h += `<a class="media"${attrs}><img src="${href}" alt="${esc(x.name)}" loading="lazy" referrerpolicy="no-referrer"></a>`;
    h += `<div class="file">${fileIcon(x.kind)}<div class="file-t"><${tag} class="file-n"${attrs} title="${esc(x.name)}">${esc(x.name)}</${tag}><span class="file-s">${note}</span></div>${x.isUrl ? `<a class="file-dl"${attrs} title="Open original link">${ICON.open}</a>` : ''}</div></div>`;
  }
  return h + '</div>';
}

function parseRx(s) {
  const out = [], re = /(.+?) \((\d+)\)(?:,|$)/gu; let m;
  while ((m = re.exec(s))) out.push([m[1], +m[2]]);
  if (!out.length && s.trim()) out.push([s.trim(), 0]);
  return out;
}
function rxHTML(s) {
  if (!s || !s.trim()) return '';
  return '<div class="rxs">' + parseRx(s).map(([e, c]) => {
    const custom = !PICTO.test(e);
    return `<span class="rx" data-tip="${esc(custom ? ':' + e + ':' : e)} — ${c} reaction${c === 1 ? '' : 's'}"><span class="e${custom ? ' custom' : ''}">${esc(custom ? ':' + e + ':' : e)}</span>${c ? `<span class="c">${c}</span>` : ''}</span>`;
  }).join('') + '</div>';
}

const nameOf = i => (D.names[D.nameIdx[i]] || ['', 'Unknown User'])[1];
const displayOf = i => nameOf(i).replace(/#\d{4}$/, '') || 'Unknown User';
function avatarHTML(m, cls = '', label) {
  const n = label || m.display;
  const ch = (Array.from(n.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+/u, ''))[0] || '?').toUpperCase();
  return `<div class="av${cls ? ' ' + cls : ''}${m.bot ? ' bot' : ''}" style="background:${m.avColor}" data-u="${m.i}" aria-hidden="true">${esc(ch)}</div>`;
}
function bodyHTML(i) {
  const c = D.content[i];
  return `<div class="tx${c ? '' : ' empty'}${isJumbo(c) ? ' jumbo' : ''}">${md(c)}</div>${attsHTML(D.att[i])}${c && (D.flags[i] & F.LINK) ? embedsHTML(c) : ''}${rxHTML(D.rx[i])}`;
}
const TOOLBAR = `<div class="bar"><button data-act="copy-text" title="Copy text">${ICON.copy}</button><button data-act="copy-link" title="Copy message link">${ICON.link}</button><button data-act="msg-profile" title="View profile">${ICON.user}</button></div>`;

function msgHTML(i) {
  const f = D.flags[i], m = D.members[D.mem[i]], t = D.ts[i];
  let h = D.dayStart[i] ? `<li class="sep" data-i="${i}" role="separator"><span>${fmtDay(D.days[D.dayIdx[i]].t)}</span></li>` : '';
  const nameSpan = `<span class="un" data-u="${m.i}" style="color:${m.color}">${esc(displayOf(i))}</span>`;
  if (f & (F.JOIN | F.PIN)) {
    const verb = f & F.JOIN ? ' joined the server.' : ' pinned a message to this channel.';
    return h + `<li class="msg sys${D.head[i] && !(i > 0 && D.flags[i - 1] & (F.JOIN | F.PIN)) ? ' first-sys' : ''}" id="m-${i}" data-i="${i}">${f & F.JOIN ? ICON.join : ICON.pin}<span>${nameSpan}${verb}</span><time class="ts" data-t="${i}">${fmtStamp(t)}</time>${TOOLBAR}</li>`;
  }
  if (D.head[i]) {
    h += `<li class="msg head" id="m-${i}" data-i="${i}">${avatarHTML(m, '', displayOf(i))}<h3 class="mh">${nameSpan}${m.bot ? '<span class="tag">App</span>' : ''}<time class="ts" data-t="${i}">${fmtStamp(t)}</time></h3>`;
  } else h += `<li class="msg" id="m-${i}" data-i="${i}"><time class="hts" data-t="${i}">${fmtTime(t)}</time>`;
  return h + bodyHTML(i) + TOOLBAR + '</li>';
}

/* ---------- windowed list ---------- */
function range(a, b) { let h = ''; for (let i = a; i < b; i++) h += msgHTML(i); return h; }
function renderAt(s, e) { W.s = s; W.e = e; list.innerHTML = range(s, e); welcome.hidden = s !== 0; }
function older() {
  if (W.s <= 0) return false;
  const ns = Math.max(0, W.s - BATCH), before = sc.scrollHeight, top = sc.scrollTop;
  list.insertAdjacentHTML('afterbegin', range(ns, W.s));
  W.s = ns; welcome.hidden = ns !== 0;
  sc.scrollTop = top + (sc.scrollHeight - before);
  if (W.e - W.s > MAX_DOM) {
    const ne = W.s + MAX_DOM;
    while (list.lastElementChild && +list.lastElementChild.dataset.i >= ne) list.lastElementChild.remove();
    W.e = ne;
  }
  return true;
}
function newer() {
  if (W.e >= D.N) return false;
  const ne = Math.min(D.N, W.e + BATCH);
  list.insertAdjacentHTML('beforeend', range(W.e, ne));
  W.e = ne;
  if (W.e - W.s > MAX_DOM) {
    const ns = W.e - MAX_DOM, before = sc.scrollHeight, top = sc.scrollTop;
    while (list.firstElementChild && +list.firstElementChild.dataset.i < ns) list.firstElementChild.remove();
    W.s = ns; welcome.hidden = true;
    sc.scrollTop = top - (before - sc.scrollHeight);
  }
  return true;
}
function fill() {
  for (let k = 0; k < 6; k++) {
    let moved = false;
    if (sc.scrollTop < EDGE) moved = older() || moved;
    if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < EDGE) moved = newer() || moved;
    if (!moved) break;
  }
  const dist = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
  $('#newerBar').hidden = W.e >= D.N && dist < 900;
}
let raf = 0;
function onScroll() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; fill(); }); }

function jumpTo(i, flash = true) {
  i = clamp(i | 0, 0, D.N - 1);
  renderAt(Math.max(0, i - BATCH), Math.min(D.N, i + BATCH));
  const el = document.getElementById('m-' + i);
  if (el) {
    sc.scrollTop = el.offsetTop - sc.clientHeight / 2 + Math.min(el.offsetHeight, sc.clientHeight / 2) / 2;
    if (flash) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  }
  fill();
  closeDrawer();
}
function jumpPresent() { renderAt(Math.max(0, D.N - BATCH * 2), D.N); sc.scrollTop = sc.scrollHeight; fill(); closeDrawer(); }
function jumpFirst() { renderAt(0, Math.min(D.N, BATCH * 2)); sc.scrollTop = 0; fill(); closeDrawer(); }

/* ---------- sidebar, members ---------- */
function renderChrome() {
  const m = D.meta, N = D.N;
  const first = D.ts.find(okTs), last = [...D.ts].reverse().find(okTs);
  const span = okTs(first) ? `${dMon.format(first)} – ${dDay.format(last)}` : '';
  const spanShort = okTs(first) ? `${dMon.format(first)} – ${dMon.format(last)}` : '';
  document.title = `${m.server || 'Server'} Archives`;
  $('#serverName').textContent = m.server || 'Archive';
  $('#srvIcon span').textContent = (m.server || 'A').split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase() || 'A';
  $('#srvIcon').title = m.server || '';
  for (const id of ['#chanName', '#topName', '#welcomeName']) $(id).textContent = m.channel || 'general';
  $('#chanCount').textContent = fmtN(N);
  $('#topTopic').textContent = `Read-only archive · ${fmtN(N)} messages · ${span}`;
  $('#welcomeText').textContent = `This is the start of the #${m.channel || 'general'} archive: ${fmtN(N)} messages from ${okTs(first) ? fmtFull(first) : 'unknown'} to ${okTs(last) ? dDay.format(last) : 'unknown'}.`;
  $('#composerText').textContent = `This is a read-only archive of #${m.channel || 'general'}. Messages can't be sent here.`;
  const humans = D.members.filter(x => !x.bot).length;
  $('#sideStats').innerHTML = [
    ['Messages', fmtN(N)], ['Members', `${humans} + ${D.members.length - humans} apps`], ['Days covered', fmtN(D.days.length)],
    ['With attachments', fmtN(D.attCount)], ['With reactions', fmtN(D.rxCount)], ['Range', esc(spanShort)],
  ].map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
}

let memFilter = '';
function renderMembers() {
  const box = $('#members');
  const f = memFilter.trim().toLowerCase();
  const ok = m => !f || m.lc.some(n => n.includes(f));
  const row = m => {
    const extra = m.names.size > 1 ? ` · ${m.names.size} names` : '';
    return `<button class="mem" data-u="${m.i}">${avatarHTML(m, 'sm')}<span class="mem-t"><span class="mem-n" style="color:${m.color}"><span>${esc(m.display)}</span>${m.bot ? '<span class="tag">App</span>' : ''}</span><span class="mem-s">${fmtN(m.count)} message${m.count === 1 ? '' : 's'}${extra}</span></span></button>`;
  };
  const hs = D.ranked.filter(m => !m.bot && ok(m)), bs = D.ranked.filter(m => m.bot && ok(m));
  const head = box.querySelector('.mem-filter') ? '' : `<div class="mem-filter"><input id="memQ" type="search" placeholder="Search members" aria-label="Search members" autocomplete="off"></div>`;
  const html = (hs.length ? `<div class="mem-cat">Members — ${hs.length}</div>${hs.map(row).join('')}` : '') +
    (bs.length ? `<div class="mem-cat">Apps — ${bs.length}</div>${bs.map(row).join('')}` : '') +
    (!hs.length && !bs.length ? `<div class="mem-empty">No members match “${esc(memFilter)}”.</div>` : '');
  if (head) { box.innerHTML = head + '<div id="memList"></div>'; $('#memQ').addEventListener('input', e => { memFilter = e.target.value; renderMembers(); }); }
  $('#memList').innerHTML = html;
}

/* ---------- profile popout ---------- */
function snippet(i, n = 90) {
  const c = D.content[i].replace(/\s+/g, ' ').trim();
  if (c) return c.length > n ? c.slice(0, n) + '…' : c;
  const a = splitAtts(D.att[i]);
  return a.length ? '📎 ' + attInfo(a[0]).name : '(no text)';
}
let profU = -1;
function openProfile(u, anchor) {
  const m = D.members[u]; if (!m) return;
  profU = u;
  const counts = new Uint32Array(D.days.length);
  for (const i of m.idx) counts[D.dayIdx[i]]++;
  let active = 0, peak = 0; for (const c of counts) { if (c) active++; if (c > peak) peak = c; }
  const bars = Array.from(counts, (c, k) => `<i style="height:${c ? Math.max(6, c / peak * 100) : 2}%;${c ? '' : 'opacity:.25'}" data-tip="${esc(fmtDay(D.days[k].t))}: ${fmtN(c)} message${c === 1 ? '' : 's'}" data-day="${k}" data-u="${u}"></i>`).join('');
  const recent = Array.from(m.idx.slice(-4)).reverse();
  const msgBtn = i => `<button class="pf-msg" data-jump="${i}"><small>${esc(fmtFull(D.ts[i]))}</small><span>${esc(snippet(i))}</span></button>`;
  const aliases = [...m.names.keys()].filter(n => n !== m.raw);
  const p = $('#profile');
  p.innerHTML = `<div class="pf-banner" style="background:${m.color}"></div><div class="pf-av">${avatarHTML(m, 'xl')}</div>
    <button class="pf-close" data-act="close-profile" aria-label="Close">${ICON.close}</button>
    <div class="pf-body">
      <div class="pf-name">${esc(m.display)}${m.bot ? '<span class="tag">App</span>' : ''}</div>
      <div class="pf-user">${esc(m.raw)}</div>
      <div class="pf-btns"><button class="btn" data-act="pf-all">View all messages</button><button class="btn grey" data-jump="${m.first}">Jump to first</button></div>
      <div class="pf-card">
        <div class="pf-stats"><div><b>${fmtN(m.count)}</b><span>Messages</span></div><div><b>${(m.count / D.N * 100).toFixed(m.count / D.N < .01 ? 2 : 1)}%</b><span>Of archive</span></div><div><b>${active}</b><span>Active days</span></div></div>
        <div class="pf-sec"><h5>Author ID</h5><div class="pf-id"><span>${esc(m.id)}</span><button data-copy="${esc(m.id)}">Copy</button></div></div>
        <div class="pf-sec"><h5>First recorded message</h5>${msgBtn(m.first)}</div>
        <div class="pf-sec"><h5>Latest recorded message</h5>${msgBtn(m.last)}</div>
        <div class="pf-sec"><h5>Message history</h5><div class="pf-spark">${bars}</div><div class="pf-axis"><span>${dMon.format(D.days[0].t)}</span><span>${dMon.format(D.days[D.days.length - 1].t)}</span></div></div>
        <div class="pf-sec"><h5>Recent messages</h5>${recent.map(msgBtn).join('')}</div>
        ${aliases.length ? `<div class="pf-sec"><h5>Also posted as</h5><p class="pf-alias">${aliases.slice(0, 8).map(esc).join(', ')}${aliases.length > 8 ? ` and ${aliases.length - 8} more` : ''}</p></div>` : ''}
      </div>
    </div>`;
  p.hidden = false; p.scrollTop = 0;
  if (innerWidth > 760 && anchor) {
    const r = anchor.getBoundingClientRect(), w = 340, h = p.offsetHeight;
    let left = anchor.closest('.members,.results') ? r.left - w - 12 : r.right + 12;
    if (left + w > innerWidth - 8) left = r.left - w - 12;
    p.style.left = clamp(left, 8, innerWidth - w - 8) + 'px';
    p.style.top = clamp(r.top - 20, 8, Math.max(8, innerHeight - h - 8)) + 'px';
  } else { p.style.left = ''; p.style.top = ''; }
  document.querySelectorAll('.mem.sel').forEach(x => x.classList.remove('sel'));
  document.querySelector(`.mem[data-u="${u}"]`)?.classList.add('sel');
}
function closeProfile() { $('#profile').hidden = true; profU = -1; document.querySelectorAll('.mem.sel').forEach(x => x.classList.remove('sel')); }

/* ---------- search ---------- */
const HAS = { attachment: F.ATT, file: F.ATT | F.FILE, image: F.IMG, video: F.VID, audio: F.AUD, sound: F.AUD, link: F.LINK, embed: F.EMBED, reaction: F.RX };
const HAS_DESC = { link: 'Messages containing links', embed: 'Links with previews (YouTube, GIFs…)', attachment: 'Any attached file', image: 'Image attachments', video: 'Video attachments', audio: 'Audio attachments', file: 'Attachments of any kind', reaction: 'Messages with reactions' };
function parseDate(v) {
  let m;
  if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return [new Date(+m[1], m[2] - 1, +m[3]).getTime(), 1];
  if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return [new Date(+m[3], m[1] - 1, +m[2]).getTime(), 1];
  if ((m = v.match(/^(\d{4})-(\d{1,2})$/))) return [new Date(+m[1], m[2] - 1, 1).getTime(), 2];
  return null;
}
function findMember(v) {
  const l = v.toLowerCase();
  let hit = D.members.filter(m => m.lc.includes(l) || m.display.toLowerCase() === l);
  if (!hit.length) hit = D.members.filter(m => m.lc.some(n => n.startsWith(l)));
  if (!hit.length) hit = D.members.filter(m => m.lc.some(n => n.includes(l)));
  return hit;
}
function parseQuery(q) {
  const P = { from: [], has: 0, hasNames: [], lo: -Infinity, hi: Infinity, terms: [], errors: [] };
  const re = /(\w+):(?:"([^"]*)"|(\S*))|"([^"]+)"|(\S+)/g; let m;
  while ((m = re.exec(q))) {
    if (m[1]) {
      const k = m[1].toLowerCase(), v = (m[2] ?? m[3] ?? '').trim();
      if (k === 'from' || k === 'author' || k === 'user') {
        if (!v) continue;
        const hit = findMember(v);
        if (hit.length) P.from.push(...hit.map(x => x.i)); else P.errors.push(`No member matches “${v}”`);
      } else if (k === 'has') {
        const f = HAS[v.toLowerCase().replace(/s$/, '')];
        if (f) { P.has |= f; P.hasNames.push(v.toLowerCase()); } else if (v) P.errors.push(`Unknown filter has:${v}`);
      } else if (k === 'before' || k === 'after' || k === 'during' || k === 'on') {
        const d = parseDate(v); if (!d) { if (v) P.errors.push(`Couldn't read date “${v}” (use YYYY-MM-DD)`); continue; }
        const end = d[1] === 2 ? new Date(new Date(d[0]).setMonth(new Date(d[0]).getMonth() + 1)).getTime() : d[0] + 864e5;
        if (k === 'before') P.hi = Math.min(P.hi, d[0]);
        else if (k === 'after') P.lo = Math.max(P.lo, end);
        else { P.lo = Math.max(P.lo, d[0]); P.hi = Math.min(P.hi, end); }
      } else P.terms.push((m[0]).toLowerCase());
    } else P.terms.push((m[4] || m[5]).toLowerCase());
  }
  P.from = [...new Set(P.from)];
  return P;
}
function runSearch(q) {
  S.q = q.trim(); S.page = 0;
  if (!S.q) { closeResults(); return; }
  const P = S.parsed = parseQuery(S.q);
  const hits = [];
  if (!P.errors.some(e => e.startsWith('No member'))) {
    const test = i => {
      const f = D.flags[i];
      if (P.has && (f & P.has) === 0) return false;
      if (P.has) for (const n of P.hasNames) if (!(f & HAS[n.replace(/s$/, '')])) return false;
      const t = D.ts[i];
      if ((P.lo > -Infinity || P.hi < Infinity) && !(okTs(t) && t >= P.lo && t < P.hi)) return false;
      const c = D.lc[i];
      for (const w of P.terms) if (!c.includes(w)) return false;
      return true;
    };
    if (P.from.length) {
      const set = [];
      for (const u of P.from) for (const i of D.members[u].idx) if (test(i)) set.push(i);
      set.sort((a, b) => a - b); hits.push(...set);
    } else for (let i = 0; i < D.N; i++) if (test(i)) hits.push(i);
  }
  S.hits = hits;
  try { const h = JSON.parse(localStorage.getItem('studih-recent') || '[]').filter(x => x !== S.q); h.unshift(S.q); localStorage.setItem('studih-recent', JSON.stringify(h.slice(0, 5))); } catch { }
  openResults();
}
function openResults() {
  $('#results').hidden = false;
  if (innerWidth > 1000) $('#members').classList.add('off');
  renderResults();
}
function closeResults() {
  $('#results').hidden = true; S.hits = []; S.q = '';
  if (innerWidth > 1000 && $('#membersBtn').classList.contains('on')) $('#members').classList.remove('off');
  $('#q').value = ''; $('#searchWrap').classList.remove('has', 'mopen');
}
function highlight(root, terms) {
  const t = terms.filter(Boolean); if (!t.length) return;
  const re = new RegExp(t.sort((a, b) => b.length - a.length).map(escRe).join('|'), 'gi');
  for (const tx of root.querySelectorAll('.tx')) {
    const w = document.createTreeWalker(tx, NodeFilter.SHOW_TEXT), nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    for (const n of nodes) {
      re.lastIndex = 0; if (!re.test(n.data)) continue;
      re.lastIndex = 0; const frag = document.createDocumentFragment(); let last = 0, m;
      while ((m = re.exec(n.data))) { if (!m[0]) { re.lastIndex++; continue; } frag.append(n.data.slice(last, m.index)); const k = document.createElement('mark'); k.textContent = m[0]; frag.append(k); last = m.index + m[0].length; }
      frag.append(n.data.slice(last)); n.replaceWith(frag);
    }
  }
}
function renderResults() {
  const P = S.parsed, total = S.hits.length, pages = Math.max(1, Math.ceil(total / PAGE));
  S.page = clamp(S.page, 0, pages - 1);
  $('#resCount').textContent = `${fmtN(total)} Result${total === 1 ? '' : 's'}`;
  document.querySelectorAll('#resSort button').forEach(b => b.classList.toggle('on', b.dataset.sort === S.sort));
  const chips = [['attachment', 'Attachments'], ['image', 'Images'], ['link', 'Links'], ['embed', 'Embeds'], ['reaction', 'Reactions']];
  $('#resChips').innerHTML = chips.map(([k, l]) => `<button class="chip${P.hasNames.includes(k) ? ' on' : ''}" data-has="${k}">${l}</button>`).join('');
  const ordered = S.sort === 'new' ? S.hits.slice().reverse() : S.hits;
  const slice = ordered.slice(S.page * PAGE, S.page * PAGE + PAGE);
  let h = '';
  if (P.errors.length) h += `<div class="res-lab" style="color:var(--yellow);text-transform:none">${P.errors.map(esc).join('<br>')}</div>`;
  const plain = P.terms.join(' ').replace(/"/g, '');
  if (plain && !P.from.length) {
    const mm = D.ranked.filter(m => m.lc.some(n => n.includes(plain))).slice(0, 8);
    if (mm.length) h += `<div class="res-lab">Members matching “${esc(plain)}”</div><div class="res-mem">${mm.map(m => `<button data-u="${m.i}">${avatarHTML(m, 'xs')}<span style="color:${m.color}">${esc(m.display)}</span></button>`).join('')}</div>`;
  }
  if (!total) {
    h += `<div class="empty-state"><svg viewBox="0 0 24 24"><path d="M15.6 14.2A7 7 0 1 0 14.2 15.6l5.1 5.1 1.4-1.4-5.1-5.1ZM10 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10Z"/></svg><b>No results found</b><span>Nothing in the archive matches <i>${esc(S.q)}</i>. Try fewer words or remove a filter.</span></div>`;
  } else {
    let lastDay = -1;
    for (const i of slice) {
      const m = D.members[D.mem[i]], dk = D.dayIdx[i];
      if (dk !== lastDay) { h += `<div class="res-day"><span class="chan-hash">#</span>${esc(D.meta.channel || 'general')} · ${fmtDay(D.days[dk].t)}</div>`; lastDay = dk; }
      const sys = D.flags[i] & (F.JOIN | F.PIN);
      h += `<div class="res" data-jump="${i}">${avatarHTML(m, '', displayOf(i))}<h3 class="mh"><span class="un" data-u="${m.i}" style="color:${m.color}">${esc(displayOf(i))}</span>${m.bot ? '<span class="tag">App</span>' : ''}<time class="ts" data-t="${i}">${fmtStamp(D.ts[i])}</time></h3>${sys ? `<div class="tx">${D.flags[i] & F.JOIN ? 'Joined the server.' : 'Pinned a message.'}</div>` : bodyHTML(i)}<span class="res-jump">Jump</span></div>`;
    }
    if (pages > 1) {
      const btn = (p, l = p + 1) => `<button data-page="${p}" class="${p === S.page ? 'on' : ''}">${l}</button>`;
      let pg = `<button data-page="${S.page - 1}" ${S.page ? '' : 'disabled'} aria-label="Previous page">‹</button>`;
      const set = new Set([0, pages - 1, S.page - 1, S.page, S.page + 1].filter(p => p >= 0 && p < pages));
      let prev = -1; for (const p of [...set].sort((a, b) => a - b)) { if (p - prev > 1) pg += '<button disabled>…</button>'; pg += btn(p); prev = p; }
      pg += `<button data-page="${S.page + 1}" ${S.page < pages - 1 ? '' : 'disabled'} aria-label="Next page">›</button>`;
      h += `<div class="pager">${pg}</div>`;
    }
  }
  const body = $('#resBody'); body.innerHTML = h; body.scrollTop = 0;
  highlight(body, P.terms.map(t => t.replace(/^"|"$/g, '')));
}

/* search popout / autocomplete */
let popItems = [], popAct = -1;
function curToken() {
  const inp = $('#q'), v = inp.value, pos = inp.selectionStart ?? v.length;
  const start = v.lastIndexOf(' ', pos - 1) + 1;
  // keep quoted from:"a b" together
  const before = v.slice(0, pos), qm = before.match(/(\w+):"[^"]*$/);
  if (qm) return { start: before.length - qm[0].length, end: pos, text: qm[0] };
  return { start, end: pos, text: v.slice(start, pos) };
}
function replaceToken(txt, run = false) {
  const inp = $('#q'), v = inp.value, t = curToken();
  const nv = v.slice(0, t.start) + txt + v.slice(t.end).replace(/^\S*/, '');
  inp.value = nv.replace(/\s{2,}/g, ' ');
  const p = t.start + txt.length; inp.setSelectionRange(p, p); inp.focus();
  $('#searchWrap').classList.toggle('has', !!inp.value);
  if (run) { hidePop(); runSearch(inp.value); } else renderPop();
}
const quoteName = n => /[\s"]/.test(n) ? `"${n.replace(/"/g, '')}"` : n;
function renderPop() {
  const pop = $('#qPop'), t = curToken(), tok = t.text, lt = tok.toLowerCase();
  let h = ''; popItems = [];
  const item = (html, ins, run) => { popItems.push({ ins, run }); return `<button class="pop-i" data-pi="${popItems.length - 1}">${html}<span class="plus">＋</span></button>`; };
  let m;
  if ((m = lt.match(/^from:"?(.*)$/))) {
    const f = m[1].replace(/"$/, '');
    const ms = D.ranked.filter(x => !f || x.lc.some(n => n.includes(f))).slice(0, 10);
    h += `<div class="pop-h">From user</div>` + (ms.map(x => item(`${avatarHTML(x, 'xs')}<b style="color:${x.color}">${esc(x.display)}</b><span>${fmtN(x.count)}</span>`, 'from:' + quoteName(x.names.size > 3 ? x.id : x.display) + ' ')).join('') || '<div class="pop-tip">No members match.</div>');
  } else if ((m = lt.match(/^has:(.*)$/))) {
    h += `<div class="pop-h">Message contains</div>` + Object.keys(HAS_DESC).filter(k => k.startsWith(m[1])).map(k => item(`<b>${k}</b><span>${HAS_DESC[k]}</span>`, `has:${k} `)).join('');
  } else if ((m = lt.match(/^(before|after|during|on):(.*)$/))) {
    const k = m[1], fd = new Date(D.days[0].t), ld = new Date(D.days[D.days.length - 1].t);
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    h += `<div class="pop-h">${k === 'before' ? 'Before' : k === 'after' ? 'After' : 'During'} a date</div><div class="pop-date"><input type="date" id="popDate" min="${iso(fd)}" max="${iso(ld)}" value="${/^\d{4}-\d\d-\d\d$/.test(m[2]) ? m[2] : ''}"><button data-pdate="${k}">Add</button></div>`;
    h += item(`<span>First day</span><b class="ans">${iso(fd)}</b>`, `${k}:${iso(fd)} `) + item(`<span>Last day</span><b class="ans">${iso(ld)}</b>`, `${k}:${iso(ld)} `);
    h += `<div class="pop-tip">Format: YYYY-MM-DD, or YYYY-MM for a whole month with during:</div>`;
  } else {
    if (tok && !tok.includes(':')) {
      const ms = D.ranked.filter(x => x.lc.some(n => n.includes(lt))).slice(0, 4);
      if (ms.length) h += `<div class="pop-h">Members</div>` + ms.map(x => item(`${avatarHTML(x, 'xs')}<span>from:</span><b style="color:${x.color}">${esc(x.display)}</b>`, 'from:' + quoteName(x.names.size > 3 ? x.id : x.display) + ' ')).join('') + '<div class="pop-sep"></div>';
    }
    h += `<div class="pop-h">Search options</div>` +
      item('<b>from:</b><span class="ans">user</span>', 'from:') +
      item('<b>has:</b><span class="ans">link, embed, image, file or reaction</span>', 'has:') +
      item('<b>before:</b><span class="ans">specific date</span>', 'before:') +
      item('<b>during:</b><span class="ans">specific date</span>', 'during:') +
      item('<b>after:</b><span class="ans">specific date</span>', 'after:');
    let rec = []; try { rec = JSON.parse(localStorage.getItem('studih-recent') || '[]'); } catch { }
    if (rec.length && !$('#q').value.trim()) h += `<div class="pop-sep"></div><div class="pop-h">History<button data-act="clear-hist">Clear</button></div>` + rec.map(r => { popItems.push({ full: r }); return `<button class="pop-i" data-pi="${popItems.length - 1}"><span class="ans">${esc(r)}</span></button>`; }).join('');
    if ($('#q').value.trim()) h += `<div class="pop-tip">Press Enter to search · use "quotes" for exact phrases</div>`;
  }
  pop.innerHTML = h; pop.hidden = false; popAct = -1;
}
function hidePop() { $('#qPop').hidden = true; popAct = -1; }
function pickPop(k) {
  const it = popItems[k]; if (!it) return;
  if (it.full != null) { $('#q').value = it.full; $('#searchWrap').classList.add('has'); hidePop(); runSearch(it.full); return; }
  replaceToken(it.ins, it.run);
}

/* ---------- calendar ---------- */
let calMonth = null;
function openCalendar() {
  const last = new Date(D.days[D.days.length - 1].t);
  if (!calMonth) calMonth = new Date(last.getFullYear(), last.getMonth(), 1);
  renderCalendar(); showModal();
}
function renderCalendar() {
  const first = new Date(D.days[0].t), last = new Date(D.days[D.days.length - 1].t);
  const y = calMonth.getFullYear(), mo = calMonth.getMonth();
  const counts = D.days.map(d => d.count).filter(Boolean).sort((a, b) => a - b);
  const q = p => counts[Math.floor((counts.length - 1) * p)] || 1;
  const th = [q(.25), q(.5), q(.75)], shades = ['#373b6e', '#424bab', '#5865f2', '#8891f7'];
  const lvl = c => c <= th[0] ? 0 : c <= th[1] ? 1 : c <= th[2] ? 2 : 3;
  let g = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => `<div class="dow">${d}</div>`).join('');
  const off = new Date(y, mo, 1).getDay(), dim = new Date(y, mo + 1, 0).getDate();
  for (let k = 0; k < off; k++) g += '<div></div>';
  for (let d = 1; d <= dim; d++) {
    const di = D.dayByKey.get(y * 10000 + (mo + 1) * 100 + d);
    if (di == null) g += `<div class="cal-d">${d}</div>`;
    else { const c = D.days[di].count; g += `<button class="cal-d has" style="background:${shades[lvl(c)]}" data-cal="${di}" data-tip="${esc(fmtDay(D.days[di].t))} — ${fmtN(c)} message${c === 1 ? '' : 's'}">${d}<small>${c}</small></button>`; }
  }
  const canPrev = new Date(y, mo, 1) > new Date(first.getFullYear(), first.getMonth(), 1);
  const canNext = new Date(y, mo, 1) < new Date(last.getFullYear(), last.getMonth(), 1);
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const md_ = $('#modal'); md_.className = 'modal';
  md_.innerHTML = `<div class="md-h"><h3>Jump to a date</h3><p>Days with messages are highlighted; brighter means busier. Pick one to open the archive there.</p></div>
    <div class="cal"><div class="cal-nav"><button data-cnav="-1" ${canPrev ? '' : 'disabled'} aria-label="Previous month"><svg viewBox="0 0 24 24"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg></button><b>${dMonth.format(calMonth)}</b><button data-cnav="1" ${canNext ? '' : 'disabled'} aria-label="Next month"><svg viewBox="0 0 24 24"><path d="M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z"/></svg></button></div>
    <div class="cal-g">${g}</div>
    <div class="cal-legend">Fewer ${shades.map(s => `<i style="background:${s}"></i>`).join('')} More</div></div>
    <form class="md-f" id="calForm"><input type="date" id="calInput" min="${iso(first)}" max="${iso(last)}" value="${iso(last)}" aria-label="Date"><button class="btn" type="submit">Jump</button></form>`;
}
function jumpToDate(t) {
  let k = D.days.findIndex(d => d.t >= t);
  if (k < 0) k = D.days.length - 1;
  hideModal(); jumpTo(D.days[k].first);
  toast(`Jumped to ${fmtDay(D.days[k].t)}`);
}
function showModal(wide) { $('#modal').hidden = false; $('#scrim').hidden = false; if (wide) $('#modal').classList.add('wide'); }
function hideModal() { $('#modal').hidden = true; if (!$('#app').classList.contains('drawer')) $('#scrim').hidden = true; }


/* ---------- themes (Discord Appearance) ---------- */
const THEMES = [
  ['light', 'Light', 'linear-gradient(135deg,#ffffff 50%,#e3e5e8 50%)'],
  ['ash', 'Ash', 'linear-gradient(135deg,#313338 50%,#1e1f22 50%)'],
  ['dark', 'Dark', 'linear-gradient(135deg,#1a1a1e 50%,#121214 50%)'],
  ['onyx', 'Onyx', 'linear-gradient(135deg,#070709 50%,#000 50%)'],
  ['sync', 'Sync', 'linear-gradient(90deg,#ffffff 50%,#121214 50%)'],
];
const mqLight = matchMedia('(prefers-color-scheme: light)');
function savedTheme() { try { return localStorage.getItem('studih-theme') || 'onyx'; } catch { return 'onyx'; } }
function applyTheme(t = savedTheme()) {
  const real = t === 'sync' ? (mqLight.matches ? 'light' : 'dark') : t;
  document.documentElement.setAttribute('data-dtheme', real);
}
function setTheme(t) {
  try { localStorage.setItem('studih-theme', t); } catch { }
  applyTheme(t); renderThemes();
}
function renderThemes() {
  const cur = savedTheme(), md_ = $('#modal');
  md_.className = 'modal';
  md_.innerHTML = `<div class="md-h"><h3>Appearance</h3><p>Pick a theme. It's saved in this browser.</p></div>
    <div class="themes" role="radiogroup" aria-label="Theme">${THEMES.map(([k, l, g]) => `<button class="th${k === cur ? ' on' : ''}" data-theme-pick="${k}" role="radio" aria-checked="${k === cur}"><i style="background:${g}"></i>${l}</button>`).join('')}</div>
    <div class="th-preview" aria-hidden="true"><div></div><div></div><div><b style="width:40%"></b><b style="width:85%"></b><b style="width:65%"></b></div></div>`;
}
mqLight.addEventListener?.('change', () => { if (savedTheme() === 'sync') applyTheme('sync'); });

/* ---------- misc UI ---------- */
let toastT = 0;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 1800); }
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { } ta.remove();
    toast(ok ? msg : 'Copy was blocked by the browser');
  }
}
function closeDrawer() { const a = $('#app'); if (a.classList.contains('drawer')) { a.classList.remove('drawer'); if ($('#modal').hidden) $('#scrim').hidden = true; } }
function toggleMembers() {
  const box = $('#members'), b = $('#membersBtn');
  if (innerWidth <= 1000) { box.classList.toggle('open'); box.classList.remove('off'); b.classList.toggle('on', box.classList.contains('open')); return; }
  const on = !b.classList.contains('on'); b.classList.toggle('on', on);
  if ($('#results').hidden) box.classList.toggle('off', !on);
}
function showTip(el) {
  const tip = $('#tip'); const t = el.dataset.tip ?? (el.dataset.t != null ? fmtFull(D.ts[+el.dataset.t]) : null);
  if (!t) return;
  tip.textContent = t; tip.hidden = false;
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = clamp(r.left + r.width / 2 - w / 2, 6, innerWidth - w - 6) + 'px';
  tip.style.top = (r.top - h - 8 < 4 ? r.bottom + 8 : r.top - h - 8) + 'px';
}
function routeHash() {
  const m = location.hash.match(/^#m-(\d+)$/);
  if (m && +m[1] < D.N) { jumpTo(+m[1]); return true; }
  return false;
}

/* ---------- events ---------- */
function init() {
  sc = $('#scroller'); list = $('#list'); welcome = $('#welcome');
  applyTheme(); renderChrome(); renderMembers();
  $('#boot').hidden = true; $('#app').hidden = false;
  if (innerWidth <= 1000) $('#membersBtn').classList.remove('on');
  if (!routeHash()) jumpPresent();
  sc.addEventListener('scroll', onScroll, { passive: true });
  addEventListener('hashchange', routeHash);

  // images that do load (when the archive is hosted where Discord's CDN is reachable)
  document.addEventListener('load', e => {
    const img = e.target; if (img.tagName !== 'IMG') return;
    const att = img.closest('.att'); if (!att || att.classList.contains('loaded')) return;
    const above = att.getBoundingClientRect().bottom < sc.getBoundingClientRect().top + 4, h0 = att.offsetHeight;
    att.classList.add('loaded');
    if (above && att.closest('#list')) sc.scrollTop += att.offsetHeight - h0;
  }, true);

  document.addEventListener('click', e => {
    const t = e.target;
    const spoiler = t.closest('.spoiler'); if (spoiler) { spoiler.classList.toggle('open'); return; }
    const media = t.closest('.media');
    if (media) { e.preventDefault(); const img = media.querySelector('img'); $('#modal').className = 'modal wide'; $('#modal').innerHTML = `<img src="${esc(img.src)}" alt="${esc(img.alt)}"><a href="${esc(media.href)}" target="_blank" rel="noopener noreferrer">Open original</a>`; showModal(true); return; }
    const act = t.closest('[data-act]')?.dataset.act;
    const msgEl = t.closest('.msg');
    if (act) {
      e.preventDefault();
      switch (act) {
        case 'present': jumpPresent(); break;
        case 'first': jumpFirst(); break;
        case 'calendar': closeDrawer(); openCalendar(); break;
        case 'themes': closeDrawer(); renderThemes(); showModal(); break;
        case 'members': toggleMembers(); break;
        case 'drawer': { const a = $('#app'); a.classList.toggle('drawer'); $('#scrim').hidden = !a.classList.contains('drawer'); break; }
        case 'search': closeDrawer(); $('#searchWrap').classList.add('mopen'); $('#q').focus(); break;
        case 'close-search': closeResults(); break;
        case 'close-profile': closeProfile(); break;
        case 'pf-all': { const m = D.members[profU]; closeProfile(); const v = 'from:' + quoteName(m.names.size > 3 ? m.id : m.display); $('#q').value = v; $('#searchWrap').classList.add('has'); runSearch(v); break; }
        case 'copy-text': if (msgEl) copy(D.content[+msgEl.dataset.i] || D.att[+msgEl.dataset.i], 'Message text copied'); break;
        case 'copy-link': if (msgEl) copy(location.href.split('#')[0] + '#m-' + msgEl.dataset.i, 'Message link copied'); break;
        case 'msg-profile': if (msgEl) openProfile(D.mem[+msgEl.dataset.i], msgEl.querySelector('.av,.un') || msgEl); break;
        case 'clear-hist': try { localStorage.removeItem('studih-recent'); } catch { } renderPop(); break;
      }
      return;
    }
    const tp = t.closest('[data-theme-pick]'); if (tp) { setTheme(tp.dataset.themePick); return; }
    const cp = t.closest('[data-copy]'); if (cp) { copy(cp.dataset.copy, 'Author ID copied'); return; }
    const pi = t.closest('[data-pi]'); if (pi) { e.preventDefault(); pickPop(+pi.dataset.pi); return; }
    const pd = t.closest('[data-pdate]'); if (pd) { const v = $('#popDate').value; if (v) replaceToken(`${pd.dataset.pdate}:${v} `); return; }
    const uEl = t.closest('[data-u]');
    if (uEl && !t.closest('a')) {
      const day = uEl.dataset.day;
      if (day != null) { const m = D.members[+uEl.dataset.u]; const i = m.idx.find(x => D.dayIdx[x] === +day); if (i != null) { closeProfile(); jumpTo(i); } return; }
      e.stopPropagation(); openProfile(+uEl.dataset.u, uEl); return;
    }
    const jp = t.closest('[data-jump]'); if (jp && !t.closest('a')) { const i = +jp.dataset.jump; if (!jp.closest('.results') || innerWidth <= 1000) { closeProfile(); if (innerWidth <= 1000 && jp.closest('.results')) $('#results').hidden = true; } else closeProfile(); jumpTo(i); return; }
    const pg = t.closest('[data-page]'); if (pg && !pg.disabled) { S.page = +pg.dataset.page; renderResults(); return; }
    const so = t.closest('[data-sort]'); if (so) { S.sort = so.dataset.sort; S.page = 0; renderResults(); return; }
    const ch = t.closest('[data-has]');
    if (ch) { const tok = 'has:' + ch.dataset.has; let v = $('#q').value; v = ch.classList.contains('on') ? v.replace(new RegExp('\\s*' + tok + '\\b', 'i'), '') : (v.trim() + ' ' + tok); v = v.trim(); $('#q').value = v; $('#searchWrap').classList.toggle('has', !!v); runSearch(v); return; }
    const dq = t.closest('[data-q]'); if (dq) { closeDrawer(); $('#q').value = dq.dataset.q; $('#searchWrap').classList.add('has'); runSearch(dq.dataset.q); return; }
    const cn = t.closest('[data-cnav]'); if (cn) { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + +cn.dataset.cnav, 1); renderCalendar(); return; }
    const cd = t.closest('[data-cal]'); if (cd) { const d = D.days[+cd.dataset.cal]; hideModal(); jumpTo(d.first); toast(`Jumped to ${fmtDay(d.t)}`); return; }
    if (t.id === 'scrim') { hideModal(); closeDrawer(); return; }
    if (!t.closest('#profile')) closeProfile();
    if (!t.closest('#searchWrap')) { hidePop(); if (!$('#q').value) $('#searchWrap').classList.remove('mopen'); }
    if (t.closest('#qIcon') && $('#q').value) { closeResults(); }
  });
  document.addEventListener('submit', e => { if (e.target.id === 'calForm') { e.preventDefault(); const v = $('#calInput').value; const d = parseDate(v); if (d) jumpToDate(d[0]); } });

  const q = $('#q');
  q.addEventListener('focus', renderPop);
  q.addEventListener('input', () => { $('#searchWrap').classList.toggle('has', !!q.value); renderPop(); });
  q.addEventListener('click', renderPop);
  q.addEventListener('keydown', e => {
    const items = [...document.querySelectorAll('#qPop .pop-i')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if ($('#qPop').hidden) renderPop();
      e.preventDefault(); if (!items.length) return;
      popAct = (popAct + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((x, k) => x.classList.toggle('act', k === popAct)); items[popAct].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (popAct >= 0 && items[popAct]) pickPop(+items[popAct].dataset.pi);
      else { hidePop(); runSearch(q.value); q.blur(); }
    } else if (e.key === 'Escape') { hidePop(); q.blur(); }
    else if (e.key === 'Tab' && !$('#qPop').hidden && items.length) { e.preventDefault(); pickPop(+items[Math.max(0, popAct)].dataset.pi); }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (!$('#modal').hidden) hideModal(); else if (!$('#profile').hidden) closeProfile(); else closeDrawer(); }
    const inField = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' || (!inField && e.key === '/')) { e.preventDefault(); $('#searchWrap').classList.add('mopen'); q.focus(); q.select(); }
    if (!inField && $('#modal').hidden) {
      if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); jumpFirst(); }
      if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); jumpPresent(); }
    }
  });

  document.addEventListener('mouseover', e => { const el = e.target.closest('[data-tip],time[data-t]'); if (el) showTip(el); });
  document.addEventListener('mouseout', e => { if (e.target.closest('[data-tip],time[data-t]')) $('#tip').hidden = true; });
  addEventListener('resize', () => { if (innerWidth > 1000) { $('#members').classList.remove('open'); if ($('#results').hidden) $('#members').classList.toggle('off', !$('#membersBtn').classList.contains('on')); } });
}

load().catch(err => {
  console.error(err);
  $('#boot').classList.add('err');
  $('#bootStatus').textContent = location.protocol === 'file:'
    ? 'Browsers block loading data/messages.json from a local file. Open studih-archive-offline.html instead, or serve this folder (e.g. python3 -m http.server).'
    : 'Couldn’t load the archive data (' + err.message + ').';
});
}
