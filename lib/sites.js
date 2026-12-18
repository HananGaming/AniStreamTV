// AniStreamTV site extensions: a small JSON format for sites that are not Stremio / Nuvio add-ons.
// An extension describes where to search and which CSS selectors give the results and the video. No code is downloaded or run.
// Example: { name, baseUrl, searchUrl, resultSelector, titleSelector, mediaSelector, resultLinkSelector?, episodeUrl?, player?, adult? }
const { UA } = require('./http');

const MAX_SITES = 12, FETCH_MS = 15000;

function safeUrl(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (!process.env.ALLOW_PRIVATE_ADDONS && (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^(127|10|0)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^\[|^::/.test(host))) return null;
  return u.href;
}

function decode(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

// ---- Tiny HTML tree + CSS selector subset (tag, .class, #id, [attr], [attr="value"], descendant, comma) ----
const VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1 };
function parseHtml(html) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  const s = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  let cur = root, i = 0;
  const text = t => { if (t) cur.children.push({ text: t, parent: cur }); };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { text(s.slice(i)); break; }
    if (lt > i) text(s.slice(i, lt));
    const gt = s.indexOf('>', lt);
    if (gt < 0) break;
    const raw = s.slice(lt + 1, gt).trim();
    if (!raw) { i = gt + 1; continue; }
    if (raw[0] === '/') {
      const name = raw.slice(1).trim().toLowerCase(), at = name.indexOf(' ');
      let n = cur, want = (at < 0 ? name : name.slice(0, at));
      while (n && n.tag !== want) n = n.parent;
      if (n && n.parent) cur = n.parent;
      i = gt + 1; continue;
    }
    if (raw[0] === '!' || raw[0] === '?') { i = gt + 1; continue; }
    const m = /^([a-zA-Z0-9:_-]+)/.exec(raw);
    if (!m) { i = gt + 1; continue; }
    const tag = m[1].toLowerCase(), attrs = {}, rest = raw.slice(m[0].length);
    const re = /([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g; let am;
    while ((am = re.exec(rest))) attrs[am[1].toLowerCase()] = decode(am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4] || '');
    const node = { tag, attrs, children: [], parent: cur }; cur.children.push(node);
    i = gt + 1;
    if (tag === 'script' || tag === 'style') {
      const em = new RegExp('</' + tag + '\\s*>', 'i').exec(s.slice(i));
      if (em) { const t = s.slice(i, i + em.index); if (t) node.children.push({ text: t, parent: node }); i += em.index + em[0].length; }
      else { node.children.push({ text: s.slice(i), parent: node }); i = s.length; }
      continue;
    }
    if (!/\/\s*$/.test(rest) && !VOID[tag]) cur = node;
  }
  return root;
}

function parseCompound(str) {
  const out = { tag: '', classes: [], id: '', attrs: [] }, re = /([a-zA-Z0-9:_-]+|\*)|\.([\w-]+)|#([\w-]+)|\[([^\]]+)\]/g; let m, used = 0;
  while ((m = re.exec(str))) {
    used += m[0].length;
    if (m[1]) out.tag = m[1] === '*' ? '' : m[1].toLowerCase();
    else if (m[2]) out.classes.push(m[2]);
    else if (m[3]) out.id = m[3];
    else if (m[4]) {
      const q = /^([^\s~|^$*=\]]+)(?:\s*([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?$/.exec(m[4].trim());
      if (q) out.attrs.push({ name: q[1].toLowerCase(), op: q[2] || '', val: q[3] !== undefined ? q[3] : q[4] !== undefined ? q[4] : q[5] !== undefined ? q[5] : '' });
    }
  }
  if (!used || !out.tag && !out.classes.length && !out.id && !out.attrs.length) return null;
  return out;
}

function parseSelector(sel) {
  const groups = [];
  String(sel || '').split(',').forEach(part => {
    const toks = []; let comb = ' ', i = 0;
    while (i < part.length) {
      while (i < part.length && /\s/.test(part[i])) i++;
      if (i >= part.length) break;
      if (part[i] === '>') { comb = '>'; i++; continue; }
      let j = i, depth = 0;
      while (j < part.length && (part[j] !== '>' && (depth || !/\s/.test(part[j])))) {
        if (part[j] === '[') depth++; else if (part[j] === ']' && depth) depth--;
        j++;
      }
      const c = parseCompound(part.slice(i, j)); if (c) { toks.push({ c, comb: toks.length ? comb : null }); comb = ' '; }
      i = j;
    }
    if (toks.length) groups.push(toks);
  });
  return groups;
}

function matchCompound(node, c) {
  if (!node || !node.tag) return false;
  if (c.tag && node.tag !== c.tag) return false;
  if (c.id && node.attrs.id !== c.id) return false;
  if (c.classes.length) { const cl = (' ' + (node.attrs.class || '') + ' ').replace(/\s+/g, ' '); for (const x of c.classes) if (cl.indexOf(' ' + x + ' ') < 0) return false; }
  for (const a of c.attrs) {
    if (!(a.name in node.attrs)) return false;
    if (!a.op) continue;
    const v = node.attrs[a.name];
    if (a.op === '=' && v !== a.val) return false;
    if (a.op === '^=' && v.indexOf(a.val) !== 0) return false;
    if (a.op === '$=' && v.slice(-a.val.length) !== a.val) return false;
    if (a.op === '*=' && v.indexOf(a.val) < 0) return false;
    if (a.op === '~=' && (' ' + v + ' ').indexOf(' ' + a.val + ' ') < 0) return false;
  }
  return true;
}

function matchAt(node, toks, idx) {
  if (!matchCompound(node, toks[idx].c)) return false;
  if (idx === 0) return true;
  if (toks[idx].comb === '>') return node.parent && node.parent.tag ? matchAt(node.parent, toks, idx - 1) : false;
  for (let p = node.parent; p && p.tag; p = p.parent) if (matchAt(p, toks, idx - 1)) return true;
  return false;
}

function query(root, selector) {
  const groups = parseSelector(selector); if (!groups.length) return [];
  const out = [];
  (function walk(node) {
    for (const ch of node.children || []) {
      if (ch.tag) {
        for (const g of groups) if (matchAt(ch, g, g.length - 1)) { out.push(ch); break; }
        walk(ch);
      }
    }
  })(root);
  return out;
}

function textOf(node) {
  if (!node) return '';
  if (node.text != null) return decode(node.text);
  return (node.children || []).map(textOf).join(' ').replace(/\s+/g, ' ').trim();
}
function attrOf(node, name) { return node && node.attrs ? (node.attrs[name.toLowerCase()] || '') : ''; }
function first(root, sel) { return query(root, sel)[0] || null; }

// ---- fetching / validation ----
async function fetchText(url, opts = {}) {
  const target = safeUrl(url); if (!target) throw new Error('blocked or invalid address');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), opts.timeout || FETCH_MS);
  try {
    const r = await fetch(target, {
      method: opts.method || 'GET', redirect: 'follow', signal: ctl.signal,
      headers: Object.assign({ 'User-Agent': UA, Accept: opts.accept || 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' }, opts.headers || {}),
      body: opts.body
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const out = await r.text();
    return { text: out, url: r.url || target, status: r.status };
  } finally { clearTimeout(t); }
}

function clip(v, n) { return String(v == null ? '' : v).trim().slice(0, n); }

function normalizeSite(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = clip(raw.name, 60);
  if (!name) return null;
  if (raw.type === 'provider') {                        // an AniStreamTV provider (AnimeX, AnimeYubi, ...), same engine as the built-in sources
    const provider = clip(raw.provider, 30).toLowerCase();
    if (!/^[a-z0-9_]+$/.test(provider)) return null;
    return { type: 'provider', provider, name, baseUrl: safeUrl(raw.baseUrl) || '', adult: !!raw.adult };
  }
  const baseUrl = safeUrl(raw.baseUrl);
  if (!baseUrl) return null;
  const searchUrl = clip(raw.searchUrl, 500);
  if (!searchUrl || !/\{query\}/.test(searchUrl)) return null;
  if (!safeUrl(searchUrl.replace(/\{query\}/g, 'x').replace(/\{page\}/g, '1').replace(/\{ep\}/g, '1'))) return null;
  const resultSelector = clip(raw.resultSelector, 200), titleSelector = clip(raw.titleSelector || 'a', 200), mediaSelector = clip(raw.mediaSelector || 'video, source, iframe', 300);
  if (!resultSelector || !titleSelector || !mediaSelector) return null;
  const out = {
    name, baseUrl, searchUrl, resultSelector, titleSelector, mediaSelector,
    resultLinkSelector: clip(raw.resultLinkSelector, 200), episodeSelector: clip(raw.episodeSelector, 200), episodeUrl: clip(raw.episodeUrl, 500),
    adult: !!raw.adult, followIframe: raw.followIframe !== false,
    headers: raw.headers && typeof raw.headers === 'object' ? Object.keys(raw.headers).slice(0, 8).reduce((h, k) => { if (/^[a-z0-9-]+$/i.test(k)) h[k] = clip(raw.headers[k], 300); return h; }, {}) : {}
  };
  if (out.episodeUrl) {
    const test = out.episodeUrl.replace(/\{slug\}/g, 'x').replace(/\{ep\}/g, '1').replace(/\{url\}/g, baseUrl).replace(/\{base\}/g, baseUrl);
    if (!safeUrl(test)) return null;
  }
  if (raw.mediaRegex) { try { new RegExp(raw.mediaRegex, 'i'); out.mediaRegex = clip(raw.mediaRegex, 400); } catch (e) { /* ignore invalid */ } }
  if (raw.player && typeof raw.player === 'object') {
    const pu = safeUrl(raw.player.url);
    if (pu) out.player = {
      url: pu, method: /^POST$/i.test(raw.player.method || '') ? 'POST' : 'GET', body: clip(raw.player.body, 600),
      servers: (Array.isArray(raw.player.servers) ? raw.player.servers : [1]).slice(0, 8).map(x => clip(x, 12)).filter(Boolean),
      postIdRegex: clip(raw.player.postIdRegex, 200), postIdSelector: clip(raw.player.postIdSelector, 200),
      jsonArray: raw.player.jsonArray !== false,
      headers: raw.player.headers && typeof raw.player.headers === 'object' ? Object.keys(raw.player.headers).slice(0, 8).reduce((h, k) => { if (/^[a-z0-9-]+$/i.test(k)) h[k] = clip(raw.player.headers[k], 300); return h; }, {}) : {}
    };
  }
  return out;
}

function normalizeList(raw) {
  const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.sites) ? raw.sites : raw && typeof raw === 'object' && raw.baseUrl ? [raw] : []);
  const out = [], seen = {};
  arr.slice(0, MAX_SITES * 2).forEach(x => { const s = normalizeSite(x); if (!s) return; const k = s.name + '|' + (s.type === 'provider' ? s.provider : s.baseUrl); if (!seen[k]) { seen[k] = 1; out.push(s); } });
  return out.slice(0, MAX_SITES);
}

// Read a pasted JSON config or a URL that returns one (single config, array, or { sites: [...] })
async function importInput(input = {}) {
  let raw = input.json;
  if (!raw && input.url) {
    if (!safeUrl(input.url)) throw new Error('That address is not valid (use an https:// link to a JSON extension)');
    const r = await fetchText(input.url, { accept: 'application/json,text/plain,*/*' });
    try { raw = JSON.parse(r.text); } catch (e) { throw new Error('That address did not return JSON'); }
  }
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { throw new Error('That is not valid JSON'); } }
  if (!raw || typeof raw !== 'object') throw new Error('Paste a site extension JSON config first');
  if (raw.pluginLists || (Array.isArray(raw) && raw.length && raw.every(x => x && /\.cs3(\?|$)/i.test(x.url || '')))) {
    throw new Error('CloudStream 3 .cs3 extensions are compiled Android plugins and cannot run inside AniStreamTV. Use an AniStreamTV JSON site extension instead (name, baseUrl, searchUrl, resultSelector, titleSelector, mediaSelector).');
  }
  const sites = normalizeList(raw);
  if (!sites.length) {
    if (Array.isArray(raw) && raw.some(x => x && /\.cs3(\?|$)/i.test(x.url || ''))) throw new Error('CloudStream 3 .cs3 plugins cannot run inside AniStreamTV. Use a JSON site extension instead.');
    throw new Error('No usable site extension. Needed: name, baseUrl, searchUrl with {query}, resultSelector, titleSelector, mediaSelector (or type "provider" with a provider name).');
  }
  return sites;
}

// ---- resolving one site ----
function normText(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim(); }
function titleScore(got, wanted) {
  const c = normText(got); if (!c) return 0; let best = 0;
  wanted.forEach(t => {
    const n = normText(t); if (!n) return;
    if (c === n) best = Math.max(best, 100);
    else if (c.indexOf(n) >= 0 || n.indexOf(c) >= 0) best = Math.max(best, 82);
    else {
      const a = n.split(' ').filter(x => x.length > 1), b = c.split(' '); if (!a.length) return;
      const hit = a.filter(x => b.indexOf(x) >= 0).length;
      best = Math.max(best, Math.round(70 * hit / a.length));
    }
  });
  return best;
}
function urlFor(base, href) { try { return new URL(href, base).href; } catch (e) { return ''; } }
function slugOf(url) {
  try { const p = new URL(url).pathname.replace(/\/+$/, '').split('/').filter(Boolean); return decodeURIComponent(p[p.length - 1] || ''); } catch (e) { return ''; }
}
function titleCandidates(q) {
  const out = [];
  const push = s => { s = String(s || '').trim(); if (s && out.indexOf(s) < 0) out.push(s); };
  [q.title, q.alt].concat(String(q.syn || '').split('|')).forEach(x => {
    push(x);
    const t = String(x || '').trim();
    push(t.replace(/:.*$/, ''));                       // "Title: Subtitle" -> "Title"
    push(t.replace(/[^a-zA-Z0-9]+/g, ' ').trim());     // punctuation -> spaces
    const words = t.replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    [3, 2].forEach(n => { if (words.length > n) push(words.slice(0, n).join(' ')); });   // site search often finds nothing past the first few words
  });
  return out.slice(0, 6);
}
function searchUrlFor(site, query, page) {
  return site.searchUrl.replace(/\{query\}/g, encodeURIComponent(query)).replace(/\{page\}/g, String(page || 1));
}
async function findResult(site, q, tv) {
  const titles = titleCandidates(q), queries = titles.slice();
  if (tv && q.e) titles.slice(0, 2).forEach(t => { const s = t + ' ' + q.e; if (queries.indexOf(s) < 0) queries.push(s); });
  let best = null;
  for (const qtext of queries.slice(0, 6)) {
    const r = await fetchText(searchUrlFor(site, qtext, 1), { headers: site.headers });
    const root = parseHtml(r.text), cards = query(root, site.resultSelector);
    for (const card of cards) {
      const tn = first(card, site.titleSelector) || card, title = textOf(tn);
      const sc = titleScore(title, titles); if (sc < 45) continue;
      const linkNode = site.resultLinkSelector ? first(card, site.resultLinkSelector) : null;
      let link = '';
      if (linkNode) link = attrOf(linkNode, 'href') || (linkNode.tag === 'a' ? attrOf(linkNode, 'href') : '');
      if (!link) {
        let n = tn; while (n && n.tag !== 'a') n = n.parent;
        if (n) link = attrOf(n, 'href');
      }
      if (!link) { const a = first(card, 'a'); if (a) link = attrOf(a, 'href'); }
      const href = urlFor(r.url, link); if (!href) continue;
      if (!best || sc > best.sc) best = { title, href, sc };
    }
    if (best && best.sc >= 82) break;
  }
  if (!best) throw new Error('not found by search');
  return best;
}

function directMedia(u) { return /\.(m3u8|mp4|m4v|webm)(\?|#|$)/i.test(u); }
function cleanMediaUrl(u) {
  let s = String(u || '').trim().replace(/^["']|["']$/g, '').replace(/\\u0026/gi, '&').replace(/&amp;/g, '&').replace(/&#0*38;/g, '&').replace(/&#x0*26;/gi, '&').replace(/\\\//g, '/');
  if (s.indexOf('//') === 0) s = 'https:' + s;
  try { s = decodeURIComponent(s); } catch (e) { /* keep */ }
  return s;
}
function mediaFromHtml(html, pageUrl, site) {
  const clean = String(html || '').replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/&amp;/g, '&');
  const direct = [], iframes = [];
  const add = (u, isFrame) => {
    if (!u) return;
    const x = cleanMediaUrl(urlFor(pageUrl, cleanMediaUrl(u)) || u); if (!/^https?:\/\//i.test(x)) return;
    if (directMedia(x)) { if (direct.indexOf(x) < 0) direct.push(x); }
    else if (isFrame && iframes.indexOf(x) < 0) iframes.push(x);
  };
  let root;
  try {
    root = parseHtml(html);
    query(root, (site && site.mediaSelector) || 'video, source, iframe').forEach(n => {
      const keys = ['src', 'data-src', 'data-file', 'data-url', 'data-video', 'href'];
      keys.forEach(k => { const v = attrOf(n, k); if (v && !/^(javascript:|#|data:)/i.test(v)) add(v, n.tag === 'iframe'); });
    });
  } catch (e) { root = null; }
  const text = (root ? query(root, 'script').map(textOf).join('\n') : clean).replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/&amp;/g, '&').replace(/\\u0026/gi, '&');
  const rem = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4|m4v|webm)(?:\?[^\s"'<>\\]*)?/gi, m = text.match(rem) || [];
  m.forEach(u => add(cleanMediaUrl(u), false));
  if (site && site.mediaRegex) { try { const re = new RegExp(site.mediaRegex, 'gi'); let x; while ((x = re.exec(clean))) add(x[1] || x[0], false); } catch (e) { /* ignore */ } }
  return { direct, iframes };
}

// Player Logic sites (EsHentai, Hentaila, ...): the iframe carries an obfuscated config (x-secure-token) with the
// form fields; a POST to api.php returns the real m3u8 sources. Decode = ROT13, base64, three times.
function rot13(s) { return String(s || '').replace(/[A-Za-z]/g, c => { const u = c.toUpperCase(), i = u.charCodeAt(0) - 65, o = String.fromCharCode(65 + (i + 13) % 26); return c === u ? o : o.toLowerCase(); }); }
function playerLogicConfig(html) {
  const m = /name=["']x-secure-token["'][^>]*content=["']sha512-([^"']+)/i.exec(html || '');
  if (!m) return null;
  try {
    let t = rot13(m[1]);
    for (let i = 0; i < 3; i++) { t = Buffer.from(t, 'base64').toString('latin1'); if (i < 2) t = rot13(t); }
    return JSON.parse(t);
  } catch (e) { return null; }
}
async function playerLogicSources(html, pageUrl, headers) {
  const cfg = playerLogicConfig(html);
  if (!cfg || !cfg.en || !cfg.iv || !cfg.uri) return [];
  const base = urlFor(pageUrl, cfg.uri) || cfg.uri;
  const api = (base.endsWith('/') ? base : base + '/') + 'api.php';
  const f = new FormData(); f.append('action', 'zarat_get_data_player_ajax'); f.append('a', cfg.en); f.append('b', cfg.iv);
  try {
    const r = await fetchText(api, { method: 'POST', body: f, headers: Object.assign({}, headers, { Origin: new URL(pageUrl).origin, Referer: pageUrl }) });
    const j = JSON.parse(r.text);
    const srcs = (j && j.data && Array.isArray(j.data.sources) ? j.data.sources : []).map(x => x && (x.src || x.file || x.url)).filter(u => /^https?:\/\//i.test(u || ''));
    return srcs;
  } catch (e) { return []; }
}

async function extractMedia(site, html, pageUrl, depth = 0, headers = {}) {
  const h = Object.assign({}, site.headers, headers);
  const found = mediaFromHtml(html, pageUrl, site);
  if (found.direct.length) return found.direct.slice(0, 4);
  if (site.mediaRegex && !found.direct.length) {
    try { const re = new RegExp(site.mediaRegex, 'gi'), s = String(html).replace(/\\\//g, '/'); let m; while ((m = re.exec(s))) { const u = cleanMediaUrl(m[1] || m[0]); if (/^https?:\/\//i.test(u)) found.direct.push(u); } } catch (e) { /* ignore */ }
    if (found.direct.length) return found.direct.slice(0, 4);
  }
  if (site.followIframe && depth < 2) {
    for (const f of found.iframes.slice(0, 4)) {
      try {
        const r = await fetchText(f, { headers: Object.assign({}, h, { Referer: pageUrl }) });
        if (directMedia(r.url)) return [r.url];
        const pl = await playerLogicSources(r.text, pageUrl, h);
        if (pl.length) return pl;
        const got = await extractMedia(site, r.text, r.url, depth + 1, h);
        if (got.length) return got;
      } catch (e) { /* try next frame */ }
    }
  }
  return [];
}

async function playerMedia(site, pageHtml, pageUrl) {
  if (!site.player) return [];
  const p = site.player; let postId = '';
  if (p.postIdRegex) { try { const m = new RegExp(p.postIdRegex, 'i').exec(pageHtml); if (m) postId = m[1] || m[0]; } catch (e) { /* ignore */ } }
  if (!postId && p.postIdSelector) {
    const n = first(parseHtml(pageHtml), p.postIdSelector);
    postId = attrOf(n, 'data-post-id') || attrOf(n, 'data-post') || attrOf(n, 'data-id') || attrOf(n, 'value');
  }
  if (!postId) return [];
  const servers = p.servers && p.servers.length ? p.servers : [1];
  for (const srv of servers) {
    const url = p.url, body = p.method === 'POST' ? (p.body || '').replace(/\{postId\}/g, postId).replace(/\{server\}/g, srv).replace(/\{page\}/g, pageUrl) : '';
    const target = p.method === 'GET' ? url + (url.indexOf('?') < 0 ? '?' : '&') + (body || ('action=get_player_contents&a=' + encodeURIComponent(postId) + '&i=' + encodeURIComponent(srv))) : url;
    try {
      const r = await fetchText(target, { method: p.method, body: body || undefined, headers: Object.assign({}, site.headers, p.headers || {}, { Referer: pageUrl, ...(p.method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }) });
      let html = r.text;
      if (p.jsonArray) { try { const j = JSON.parse(r.text); if (Array.isArray(j)) html = j.map(x => typeof x === 'string' ? x : '').join('\n'); } catch (e) { /* keep text */ } }
      if (!/<(iframe|video|source)/i.test(html) && !/m3u8|mp4|file["']?\s*:/i.test(html)) continue;
      const got = await extractMedia(site, html, pageUrl, 0);
      if (got.length) return got;
      // the AJAX answer can be an iframe to the site's own player page: follow it
      const frames = mediaFromHtml(html, pageUrl, Object.assign({}, site, { mediaSelector: 'video, source, iframe' })).iframes.slice(0, 3);
      for (const f of frames) {
        try {
          const r2 = await fetchText(f, { headers: Object.assign({}, site.headers, { Referer: pageUrl }) });
          const u2 = r2.text.replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/&amp;/g, '&').replace(/&#0*38;/g, '&');
          const m2 = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?/i.exec(u2);
          if (m2) return [cleanMediaUrl(m2[0])];
          const g2 = await extractMedia(site, r2.text, r2.url, 1);
          if (g2.length) return g2;
        } catch (e) { /* next frame */ }
      }
    } catch (e) { /* try next server */ }
  }
  return [];
}

// Episode link inside a series page: by URL or title match for the wanted number, else the Nth link
function episodeLink(html, base, selector, ep) {
  const root = parseHtml(html), out = [];
  query(root, selector).forEach(n => { const href = attrOf(n, 'href') || (n.tag === 'a' ? attrOf(n, 'href') : ''); const u = href ? urlFor(base, href) : ''; if (u) out.push({ u, t: textOf(n) }); });
  if (!out.length) return '';
  const re = new RegExp('(?:episode|ep|episodio)[-_ ]?0*' + ep + '(?:\\D|$)', 'i');
  const hit = out.find(x => re.test(x.u) || re.test(x.t));
  return (hit || out[ep - 1] || out[0]).u;
}
async function resolveSite(site, q, tv) {
  const res = await findResult(site, q, tv);
  let pageUrl = res.href;
  const ep = Math.max(1, parseInt(q.e, 10) || 1);
  if (site.episodeUrl) {
    const slug = slugOf(res.href);
    const u = site.episodeUrl.replace(/\{slug\}/g, encodeURIComponent(slug)).replace(/\{ep\}/g, String(ep)).replace(/\{url\}/g, res.href).replace(/\{base\}/g, site.baseUrl);
    pageUrl = urlFor(res.href, u) || u;
  }
  let page = await fetchText(pageUrl, { headers: Object.assign({}, site.headers, { Referer: site.baseUrl }) });
  if (!site.episodeUrl && site.episodeSelector) {
    const eu = episodeLink(page.text, page.url, site.episodeSelector, ep);
    if (!eu) throw new Error('no episode ' + ep + ' link');
    page = await fetchText(eu, { headers: Object.assign({}, site.headers, { Referer: pageUrl }) });
  }
  let urls = await playerLogicSources(page.text, page.url, site.headers || {});
  if (!urls.length) urls = await extractMedia(site, page.text, page.url, 0, {});
  if (!urls.length && site.player) urls = await playerMedia(site, page.text, page.url);
  if (!urls.length) throw new Error('no playable video found on ' + (pageUrl.replace(/^https?:\/\//, '').split('/')[0]));
  return urls.map(u => ({ url: u, name: site.name, title: res.title, headers: site.headers || {} }));
}

async function collect(sites, q, tv, quality) {
  const list = normalizeList(sites).filter(s => s.type !== 'provider'), streams = [], errs = [], perAddon = [];
  await Promise.all(list.map(async site => {
    try {
      const got = await resolveSite(site, q, tv);
      got.forEach(x => streams.push(x));
      perAddon.push({ name: site.name, n: got.length });
    } catch (e) {
      const msg = (e && e.message) || 'failed';
      errs.push(site.name + ': ' + msg);
      perAddon.push({ name: site.name, n: 0, err: msg });
    }
  }));
  return { streams, errs, perAddon };
}

module.exports = { normalizeSite, normalizeList, importInput, collect, resolveSite, parseHtml, query, safeUrl, fetchText };
