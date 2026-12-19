// Vercel Serverless Function: /api
//   ?action=home                                -> { rows:[{title,items}] } (hero + shelves)
//   ?action=trending
//   ?action=search&q=naruto[&genres=Action,Comedy][&tags=Isekai][&sort=SCORE_DESC][&adult=1]
//   ?action=sources&title=...&alt=...&ep=1     -> { url, type, subtitles:[{lang,url}] }
//   ?action=proxy&url=...&ref=...               -> CORS/Referer-safe relay (m3u8 rewritten)
//
//   ?action=debug&title=...&ep=1                -> per-provider status/timing (use this to diagnose 502s)
//
// Metadata: AniList GraphQL (English titles).
// Streams: AnimeX, AniKoto, AnimeYubi, AniWaves — tried one at a time in that order (see SOURCES below).

// Scraper libraries sometimes reject after the race is already won; never let that crash the function.
try {
  process.on('unhandledRejection', e => console.error('unhandledRejection:', e && e.message));
  process.on('uncaughtException', e => console.error('uncaughtException:', e && e.message));
} catch (e) { /* not available (e.g. Cloudflare Workers) */ }

const accounts = require('../lib/accounts');
const addons = require('../lib/addons');   // Stremio / Nuvio add-on check (Settings -> Extra sources)
const debrid = require('../lib/debrid');   // debrid key check (the key travels in a header and is never stored)
const kitsu = require('../lib/kitsu');
const lite = require('../lib/lite');       // the viewer's Stremio / Nuvio add-ons and site extensions as an anime source
const siteExt = require('../lib/sites');    // JSON site extensions (searchUrl + CSS selectors); CloudStream .cs3 binaries cannot run here
const verify = require('../lib/verify');
const subsLib = require('../lib/subs');
const turbo = require('../lib/turbo');          // TurboScrape: cache + de-duplication + hedged source race + cancellation
turbo.installFetch();

const ANILIST = 'https://graphql.anilist.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0';

const MEDIA_FIELDS = `id title{romaji english native} coverImage{extraLarge large color} bannerImage description(asHtml:false)
  idMal episodes nextAiringEpisode{episode airingAt} format seasonYear averageScore status genres synonyms popularity isAdult`;
const FRAG = `fragment F on Media{${MEDIA_FIELDS}}`;

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, *');
}
function send(res, code, body, cache) {
  cors(res);
  res.setHeader('Cache-Control', cache || 's-maxage=300, stale-while-revalidate=600');
  res.status(code).json(body);
}

async function fetchJson(url, opts = {}, timeout = 9000) {
  const ctl = new AbortController();
  let late = false;
  const t = setTimeout(() => { late = true; ctl.abort(); }, timeout);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    if (late) throw new Error('request timed out');             // our own time limit (a failure), as opposed to the client leaving (a cancellation)
    throw e;
  } finally { clearTimeout(t); }
}

// ---------- AniList ----------
const hash = str => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
async function anilist(query, variables) {
  const body = JSON.stringify({ query, variables });
  return turbo.cached('al:' + hash(body), 5 * 60 * 1000, async () => {
    const d = await fetchJson(ANILIST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'AniStreamTV/2.3' },
      body,
    });
    if (d.errors) throw new Error(d.errors[0].message);
    return d.data;
  }, { negTtl: e => (e.message === 'HTTP 403' ? 10 * 60 * 1000 : 15 * 1000) });     // blocked host: fail fast for 10 min instead of retrying every call
}
function mapMedia(m) {
  return {
    id: m.id,
    mal: m.idMal || null,
    kind: 'anime',
    title: m.title.english || m.title.romaji,          // strictly English-first
    titleRomaji: m.title.romaji,
    cover: m.coverImage.extraLarge || m.coverImage.large,
    coverSm: m.coverImage.large || null,                // ~230px wide: enough for a card, a quarter of the bytes (old TVs decode it much faster)
    banner: m.bannerImage || null,
    color: m.coverImage.color || null,
    description: (m.description || '').replace(/<[^>]+>/g, '').trim(),
    episodes: m.episodes || (m.nextAiringEpisode ? m.nextAiringEpisode.episode - 1 : null),
    format: m.format,
    year: m.seasonYear,
    status: m.status,
    genres: m.genres || [],
    synonyms: (m.synonyms || []).filter(x => /^[\x20-\x7e]+$/.test(x)).slice(0, 4),
    score: m.averageScore ? (m.averageScore / 10).toFixed(1) : null,
    next: m.nextAiringEpisode && m.nextAiringEpisode.airingAt ? { ep: m.nextAiringEpisode.episode, at: m.nextAiringEpisode.airingAt } : null,       // next episode: number + unix time (cards show a countdown)
  };
}
async function trending() {
  try { return await trendingAniList(); }
  catch (e) { const k = await kitsu.trending().catch(() => null); if (k && k.length) return k; throw e; }
}
async function trendingAniList() {
  const d = await anilist(`query{Page(perPage:30){media(type:ANIME,sort:TRENDING_DESC,isAdult:false){${MEDIA_FIELDS}}}}`, {});
  return d.Page.media.map(mapMedia);
}
// o: { q, genre, genres[], tag, tags[], adult, sort }. Genres and tags combine (Action + Comedy + Isekai).
const SEARCH_SORTS = ['POPULARITY_DESC', 'TRENDING_DESC', 'SCORE_DESC', 'START_DATE_DESC', 'TITLE_ROMAJI', 'FAVOURITES_DESC'];   // MediaSort values this endpoint accepts
const csv = v => (v == null ? [] : String(v).split(',').map(x => x.trim()).filter(Boolean));
async function search(q, genre, tag, adult, sort, genres, tags) {
  const o = { q: q, genre: genre, tag: tag, adult: adult === true || adult === '1', sort: sort, genres: csv(genres).concat(genre ? [genre] : []), tags: csv(tags).concat(tag ? [tag] : []) };
  try { return await searchAniList(o); }
  catch (e) { const k = await kitsu.search(q, genre).catch(() => null); if (k && k.length) return k; throw e; }     // AniList refuses this server: same search on Kitsu
}
async function searchAniList(o) {
  const sort = o.q && o.sort === 'POPULARITY_DESC' ? 'SEARCH_MATCH' : (SEARCH_SORTS.indexOf(o.sort) > -1 ? o.sort : 'POPULARITY_DESC');
  const d = await anilist(
    `query($s:String,$gi:[String],$ti:[String],$sort:[MediaSort],$adult:Boolean){Page(perPage:30){media(type:ANIME,search:$s,genre_in:$gi,tag_in:$ti,sort:$sort,isAdult:$adult){${MEDIA_FIELDS}}}}`,
    { s: o.q || undefined, gi: o.genres.length ? o.genres : undefined, ti: o.tags.length ? o.tags : undefined, adult: o.adult, sort: [sort] });
  return d.Page.media.map(mapMedia);
}
function currentSeason() {
  const m = new Date().getUTCMonth();
  return ['WINTER', 'SPRING', 'SUMMER', 'FALL'][Math.floor(m / 3)];
}
// Episodes that aired in the last 7 days -> "Popular This Week" (most popular shows with a new episode) and "New Releases" (latest first)
function weekRows(d) {
  const sched = [].concat((d.week && d.week.airingSchedules) || [], (d.week2 && d.week2.airingSchedules) || []);
  const seen = new Set(), latest = [];
  for (const x of sched) {
    const m = x.media; if (!m || m.isAdult || seen.has(m.id)) continue;
    seen.add(m.id); latest.push({ m, at: x.airingAt, pop: m.popularity || 0 });
  }
  const pop = latest.slice().sort((a, b) => b.pop - a.pop).slice(0, 20).map(x => mapMedia(x.m));
  const fresh = latest.filter(x => x.pop >= 2000).sort((a, b) => b.at - a.at).slice(0, 20).map(x => mapMedia(x.m));
  return { pop, fresh };
}
async function home() {
  const shelf = (alias, args) => `${alias}:Page(perPage:20){media(type:ANIME,isAdult:false,${args}){...F}}`;
  const now = Math.floor(Date.now() / 1000), sch = (alias, page) => `${alias}:Page(page:${page},perPage:50){airingSchedules(airingAt_greater:$a,airingAt_lesser:$b,sort:TIME_DESC){airingAt media{...F}}}`;
  const q = `query($season:MediaSeason,$year:Int,$a:Int,$b:Int){
    ${shelf('trending', 'sort:TRENDING_DESC')}
    ${shelf('season', 'season:$season,seasonYear:$year,sort:POPULARITY_DESC')}
    ${shelf('top', 'sort:SCORE_DESC')}
    ${shelf('action', 'genre:"Action",sort:POPULARITY_DESC')}
    ${shelf('romance', 'genre:"Romance",sort:POPULARITY_DESC')}
    ${shelf('comedy', 'genre:"Comedy",sort:POPULARITY_DESC')}
    ${shelf('fantasy', 'genre:"Fantasy",sort:POPULARITY_DESC')}
    ${sch('week', 1)} ${sch('week2', 2)}
  } ${FRAG}`;
  let d;
  try {
    d = await anilist(q, { season: currentSeason(), year: new Date().getUTCFullYear(), a: now - 7 * 86400, b: Math.floor(now / 600) * 600 });
  } catch (e) {
    console.error('home query failed, falling back to trending:', e.message);
    return { rows: [{ title: 'Trending Now', items: await trending() }] };
  }
  const titles = [
    ['trending', 'Trending Now'], ['season', 'Popular This Season'], ['top', 'Top Rated'],
    ['action', 'Action'], ['romance', 'Romance'], ['comedy', 'Comedy'], ['fantasy', 'Fantasy'],
  ];
  const rows = titles.map(([k, title]) => ({ title, items: ((d[k] && d[k].media) || []).map(mapMedia) }));
  const w = weekRows(d);
  rows.splice(1, 0, { title: 'Popular This Week', items: w.pop }, { title: 'New Releases', items: w.fresh });
  return { rows: rows.filter(r => r.items.length) };
}

// ---------- Stream providers ----------
const norm = s => {
  let t = (s || '').toLowerCase().replace(/&#0?39;/g, "'").replace(/[^a-z0-9]+/g, ' ').trim();
  // "2nd season" / "second season" / "season ii" / trailing "ii" -> "season 2"
  const words = { second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 }, roman = { ii: 2, iii: 3, iv: 4 };
  t = t.replace(/\b(\d+)(?:st|nd|rd|th) season\b/g, 'season $1')
       .replace(/\b(second|third|fourth|fifth|sixth) season\b/g, (_, w) => 'season ' + words[w])
       .replace(/\bseason (ii|iii|iv)\b/g, (_, r) => 'season ' + roman[r]);
  return t;
};
function bestMatch(list, titles, getName, minScore = 55) {
  const wants = titles.map(norm).filter(Boolean);
  let best = null, score = -1;
  for (const item of list) {
    const n = norm(getName(item));
    if (!n) continue;
    let s = 0;
    for (const w of wants) {
      if (n === w) { s = 100; break; }
      if (n.includes(w) || w.includes(n)) {
        // substring only counts when lengths are close ("Attack on Titan" must not pick "... Final Season")
        const ratio = Math.max(n.length, w.length) / Math.min(n.length, w.length);
        if (ratio <= 1.6) s = Math.max(s, 90 - (ratio - 1) * 25);
      } else {
        const a = new Set(n.split(' ')), b = w.split(' ');
        s = Math.max(s, 85 * b.filter(x => a.has(x)).length / Math.max(a.size, b.length));
      }
    }
    if (s > score) { score = s; best = item; }
  }
  return score >= minScore ? best : null;
}
function pickSubtitles(tracks, base) {
  return (tracks || [])
    .filter(t => t && (t.url || t.file) && (!t.kind || t.kind === 'captions' || t.kind === 'subtitles') && /english|^en\b/i.test(t.lang || t.label || ''))
    .map(t => ({ lang: 'English', url: t.url || t.file, default: !!t.default }));
}


// keep error text short and URL-free (it is shown on the TV screen)
const clean = (m, n = 90) => String(m || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const withTimeout = (p, ms, label) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timed out')), ms))]);
const nameOf = r => {
  const t = r.title || r.name;
  return typeof t === 'string' ? t : t ? [t.english, t.romaji, t.userPreferred, t.native].filter(Boolean).join(' ') : '';
};
function findHit(results, titles) {
  const list = (results || []).filter(r => !/\bdub\b/i.test(nameOf(r)));
  return bestMatch(list, titles, nameOf);
}
function qualityOf(v) { return parseInt(String(v.quality || '').replace(/\D/g, ''), 10) || 0; }
function pickSource(sources) {
  const list = (sources || []).filter(s => s && s.url);
  const hls = list.filter(s => s.isM3U8 || /\.m3u8/i.test(s.url));
  const pool = hls.length ? hls : list;
  return pool.slice().sort((a, b) => qualityOf(b) - qualityOf(a))[0];
}
function result(d) {
  const pick = pickSource(d.sources);
  if (!pick) throw new Error('no sources');
  return { url: pick.url, headers: d.headers || {}, subtitles: pickSubtitles(d.subtitles || d.tracks), mp4: !pick.isM3U8 && !/m3u8/i.test(pick.url) };
}

// 00) Anivexa API (https://github.com/walterwhite-69/Anivexa-API): aggregates AniZone, AniKoto, AnimeGG, KickAssAnime,
//     AniWaves, Senshi ... keyed by AniList id. Runs in-process (dependency `all-api`) or remotely via ANIVEXA_URL.
//     Gives HLS masters (up to 1080p) with English soft-subs, so it is the quality source.
let avWorker = null;
async function avGet(pathname) {
  if (/^\/map\//.test(pathname)) return turbo.cached('av:' + pathname, 6 * 3600 * 1000, () => avGet0(pathname));     // id mapping: stable
  return avGet0(pathname);
}
async function avGet0(pathname) {
  if (process.env.ANIVEXA_URL) return fetchJson(process.env.ANIVEXA_URL.replace(/\/+$/, '') + pathname, {}, 25000);
  if (!avWorker && globalThis.__AV_WORKER) avWorker = globalThis.__AV_WORKER;     // Cloudflare Workers: bundled statically by worker/index.js
  if (!avWorker) {
    const file = require('path').join(__dirname, '..', 'node_modules', 'all-api', 'index.js');
    avWorker = (await import(require('url').pathToFileURL(file).href)).default;
  }
  const res = await avWorker.fetch(new Request('http://anivexa.local' + pathname), {});
  if (!res.ok) { let m = ''; try { const j = await res.json(); m = j.error || j.message || ''; } catch (e) { /* ignore */ } throw new Error('anivexa HTTP ' + res.status + (m ? ' ' + String(m).slice(0, 120) : '')); }
  return res.json();
}
const AV_ORDER = ['anizone', 'anikoto', 'animegg', 'kaa', 'animenosub', 'aniwaves', 'senshi'];
const AV_ALL = [...AV_ORDER, 'anipm', 'animedunya', 'animeonsen', 'mkissa', 'reanime'];
// Keep several subtitle tracks (English variants first, then Japanese and a few other languages) so the player can offer a language choice.
const LANG_CODES = { english: 'en', japanese: 'ja', spanish: 'es', portuguese: 'pt', french: 'fr', german: 'de', arabic: 'ar', italian: 'it', indonesian: 'id', russian: 'ru' };
function avSubtitles(list) {
  const langOf = t => { const l = String(t.language || t.lang || t.label || '').toLowerCase(); for (const k of Object.keys(LANG_CODES)) if (l.includes(k)) return LANG_CODES[k]; return null; };
  const rank = t => {                       // English variants: dialogue/plain best, forced/songs/AI worst
    const l = String(t.language || t.lang || t.label || '');
    if (/forced|signs|songs|dub|\bai\b/i.test(l)) return 1;
    if (/sdh|cc/i.test(l)) return 2;
    return 3;
  };
  const usable = (list || []).filter(t => t && t.url && /\.(vtt|srt|ass)(\?|$)/i.test(t.url) && langOf(t));
  const out = [], seen = {};
  usable.sort((a, b) => rank(b) - rank(a)).forEach(t => {
    const code = langOf(t), cap = code === 'en' ? 2 : 1;
    seen[code] = (seen[code] || 0) + 1;
    if (seen[code] <= cap) out.push({ lang: code, label: String(t.language || t.lang || t.label || code).replace(/\s*\(.*?\)\s*/g, ' ').trim(), url: t.url });
  });
  const order = { en: 0, ja: 1 };
  return out.sort((a, b) => (order[a.lang] ?? 9) - (order[b.lang] ?? 9)).slice(0, 8);
}
function avPick(d) {
  let streams = (d.streams || d.sources || []).filter(x => x && x.url && /^https?:/.test(x.url));
  if (!streams.length) throw new Error('no streams');
  const usable = streams.filter(x => x.type === 'hls' || x.type === 'mp4' || /\.(m3u8|mp4)(\?|$)/i.test(x.url));
  if (!usable.length) throw new Error('only embeds');
  const q = x => parseInt(x.quality, 10) || 0;
  const pick = usable.slice().sort((a, b) => (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0) || q(b) - q(a))[0];
  // AnimeGG lists one mp4 per quality: take the best
  const best = pick.type === 'mp4' ? usable.filter(x => x.type === 'mp4').sort((a, b) => q(b) - q(a))[0] : pick;
  const headers = Object.assign({}, d.headers || {}, best.headers || {});
  if (best.referer && !headers.Referer) headers.Referer = best.referer;
  return {
    url: best.url, headers,
    subtitles: avSubtitles(best.subtitles || best.tracks || d.subtitles),
    mp4: best.type === 'mp4' || /\.mp4(\?|$)/i.test(best.url),
    quality: best.quality || (best.type === 'hls' ? 'adaptive' : ''),
    qualities: best.type === 'mp4' ? usable.filter(x => x.type === 'mp4' && x.quality).sort((a, b) => q(b) - q(a)).map(x => ({ label: x.quality, url: x.url })) : undefined,
  };
}
// Make sure a stream really plays from THIS host (some CDNs answer 404/HTML to cloud IPs) before we hand it out.
// lib/verify.js reads the playlist, a variant and the first segment (Node server); on Workers it checks the playlist only, to save subrequests.
async function probeStream(r) {
  return verify.verifyStream(r, { fetch: (...a) => fetch(...a), ua: UA, timeout: 5000, deep: !globalThis.__AV_WORKER });
}
async function viaAnivexa(anilistId, ep, only, audio) {
  if (!anilistId) throw new Error('no anilist id');
  const aud = audio === 'dub' ? 'dub' : 'sub';
  const order = (only && AV_ALL.includes(only) ? [only] : AV_ORDER).filter(p => aud === 'sub' || p !== 'anizone');   // AniZone has no separate dub (its HLS carries an English audio track)
  const T = 22000;
  if (globalThis.__AV_WORKER && !(only && AV_ALL.includes(only))) {
    // Cloudflare Workers allow only a handful of outgoing requests per call: try the reliable providers one at a time
    const seq = ['animegg', 'aniwaves', 'kaa', 'anikoto', 'senshi', 'animenosub', 'anizone'].filter(p => order.includes(p));
    const errs = [];
    for (const p of seq) {
      try {
        const r = await withTimeout(avGet(`/watch/${p}/${anilistId}/${aud}/${p}-${ep}`).then(d => probeStream({ ...avPick(d), via: p })), T, p);
        return { ...r, matched: p + (r.quality ? ' ' + r.quality : '') };
      } catch (e) { errs.push(p + ': ' + clean(e.message, 50)); }
    }
    throw new Error(errs.join('; '));
  }
  const runs = order.map(p => withTimeout(avGet(`/watch/${p}/${anilistId}/${aud}/${p}-${ep}`).then(d => probeStream({ ...avPick(d), via: p })), T + 6000, p));
  runs.forEach(r => r.catch(() => {}));
  const errs = [];
  for (let i = 0; i < runs.length; i++) {            // priority order; all already running in parallel
    try { const r = await runs[i]; return { ...r, matched: order[i] + (r.quality ? ' ' + r.quality : '') }; }
    catch (e) { errs.push(order[i] + ': ' + clean(e.message, 50)); }
  }
  throw new Error(errs.join('; '));
}

// 0d) animex.one — player backend keyed by AniList id (plyr.animex.one/e/{id}/{ep}/__data.json -> pp.animex.one sources).
//     Providers that work through a relay: yuki (megaplay files), zuna, loli. Streams need the Referer the API returns.
const AX_PLYR = 'https://plyr.animex.one', AX_API = 'https://pp.animex.one';
function devalue(arr, i, depth = 0) {                       // SvelteKit flat JSON: numbers index into the same array
  if (typeof i !== 'number' || i < 0 || depth > 40) return undefined;
  const v = arr[i];
  if (Array.isArray(v)) return v.map(j => devalue(arr, j, depth + 1));
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = devalue(arr, v[k], depth + 1); return o; }
  return v;
}
const AX_HDR = { 'User-Agent': UA, Referer: AX_PLYR + '/', Origin: AX_PLYR, Accept: 'application/json' };
// show lookup (internal id + which hosts carry sub/dub): stable for a show, so it is cached and shared between episodes and callers
const axMeta = (anilistId, ep) => turbo.cached('ax:meta:' + anilistId, 30 * 60 * 1000, async () => {
  const meta = await fetchJson(`${AX_PLYR}/e/${encodeURIComponent(anilistId)}/${ep}/__data.json`, { headers: AX_HDR }, 8000);
  const node = (meta.nodes || []).find(n => n && Array.isArray(n.data) && n.data[0] && typeof n.data[0] === 'object' && 'servers' in n.data[0]);     // cheap check (no JSON.stringify of the whole page data)
  const root = node ? devalue(node.data, 0) : null;
  if (!root || !root.id || !root.servers) throw turbo.absent('not found');
  const ids = l => (l || []).map(x => x && x.id).filter(Boolean);
  return { id: root.id, sub: ids(root.servers.subProviders), dub: ids(root.servers.dubProviders), at: Date.now() };
}, { negTtl: e => (e && e.absent ? 90 * 1000 : 0) });
async function viaAnimex(anilistId, ep, audio) {
  if (!anilistId) throw new Error('no anilist id');
  const type = audio === 'dub' ? 'dub' : 'sub';
  for (let attempt = 0; attempt < 2; attempt++) {
    const root = await axMeta(anilistId, ep);
    const order = ['yuki', 'zuna', 'loli'].filter(x => (type === 'dub' ? root.dub : root.sub).includes(x));
    if (!order.length) throw turbo.absent('no ' + type);
    const errs = [];
    for (const pv of order.slice(0, 2)) {
      try {
        const d = await fetchJson(`${AX_API}/rest/api/sources?id=${encodeURIComponent(root.id)}&epNum=${ep}&type=${type}&providerId=${pv}`, { headers: AX_HDR }, 8000);
        const src = (d.sources || []).find(x => x && x.url);
        if (!src) throw turbo.absent('no sources');
        const h = d.headers || {}, ref = h.Referer || h.referer || '';
        const subtitles = (d.tracks || []).filter(t => t && t.url && /captions|subtitles/i.test(t.kind || 'captions') && /\.(vtt|srt|ass)(\?|$)/i.test(t.url)).map(t => {
          const l = String(t.lang || t.label || '').toLowerCase(); let lang = l.length === 2 ? l : '';
          for (const k of Object.keys(LANG_CODES)) if (l.includes(k)) { lang = LANG_CODES[k]; break; }
          return { lang: lang || 'en', label: t.label || t.lang || 'English', url: t.url, default: !!t.default };
        });
        const ch = d.chapters || [], iv = n => { const c = ch.find(x => x && new RegExp(n, 'i').test(x.title || '')); return c && c.end > c.start ? { start: +c.start, end: +c.end } : null; };
        const mp4 = /mp4/i.test(src.type || '') || /\.mp4(\?|$)/i.test(src.url);
        return { url: src.url, headers: ref ? { Referer: ref } : {}, subtitles, mp4, quality: mp4 ? (src.quality || '') : 'adaptive', matched: 'animex ' + pv,
                 skip: (iv('intro') || iv('outro')) ? { op: iv('intro'), ed: iv('outro') } : null, forceProxy: true };
      } catch (e) { if (turbo.isAbort(e)) throw e; errs.push(pv + ': ' + clean(e.message, 40)); }
    }
    if (attempt === 0 && Date.now() - root.at > 3000) { turbo.drop('ax:meta:' + anilistId); continue; }   // the cached host list may be stale: look the show up again once
    throw new Error(errs.join('; '));
  }
}

// 0g) Anikage (anikage.cc JSON API): browse search -> /api/media/anime/{slug}/episodes -> servers -> sources -> og.bakayaro.live/stream/<token>
const AK = 'https://anikage.cc';
async function akJson(path) {
  const r = await fetch(AK + path, { headers: { 'User-Agent': UA, Accept: 'application/json', Referer: AK + '/' }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('anikage HTTP ' + r.status);
  return r.json();
}
async function viaAnikage(titles, ep, audio) {
  const names = titles.slice(0, 3);
  let hit = null;
  for (const q of names) {
    const d = await akJson('/api/media/anime/browse?page=1&perPage=10&q=' + encodeURIComponent(q));
    const list = (d.data || []).map(x => ({ x, name: (x.title && (x.title.english || x.title.romaji)) || '' }));
    hit = bestMatch(list, titles, i => i.name, 60);
    if (hit) break;
  }
  if (!hit) throw turbo.absent('not found');
  const slug = hit.x.slug;
  const eps = await akJson('/api/media/anime/' + encodeURIComponent(slug) + '/episodes');
  const e = (Array.isArray(eps) ? eps : []).find(x => Number(x.number) === Number(ep)) || (Array.isArray(eps) ? eps[ep - 1] : null);
  if (!e) throw turbo.absent('no episode ' + ep);
  const sv = await akJson('/api/media/anime/' + encodeURIComponent(slug) + '/episodes/' + encodeURIComponent(e.number) + '/servers');
  const servers = (sv.servers || []).filter(x => x && x.id && !x.embed).sort((a, b) => (b.default ? 1 : 0) - (a.default ? 1 : 0));
  for (const srv of servers.slice(0, 2)) {
    try {
      const d = await akJson('/api/media/anime/' + encodeURIComponent(slug) + '/episodes/' + encodeURIComponent(e.number) + '/sources?provider=' + encodeURIComponent(srv.id));
      const src = (d.sources || []).find(x => x && x.url);
      if (!src) continue;
      const stream = 'https://og.bakayaro.live/stream/' + src.url;
      const subList = (d.subtitles || []).filter(x => x && x.file).slice(0, 3).map(x => ({ lang: 'en', label: x.label || 'English', url: 'https://og.bakayaro.live/stream/' + x.file }));
      return { url: stream, headers: { Referer: AK + '/' }, subtitles: subList, mp4: false, quality: 'adaptive', matched: 'anikage ' + srv.id, forceProxy: true };
    } catch (err) { if (turbo.isAbort(err)) throw err; }
  }
  throw new Error('no sources');
}

// 0h) Hstream (hstream.moe): its search is the Livewire form POST /search live-search (needs the page _token + XSRF cookie).
//     Episode page gives e_id + CSRF -> POST /player/api -> stream domain + stream_url -> x264.720p.mp4 + eng.vtt
const HS = 'https://hstream.moe';
async function hstreamSearch(q) {
  const r0 = await fetch(HS + '/search', { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(12000) });
  if (!r0.ok) throw new Error('hstream HTTP ' + r0.status);
  const cookie = (r0.headers.getSetCookie ? r0.headers.getSetCookie().join('; ') : (r0.headers.get('set-cookie') || ''));
  const h0 = await r0.text();
  const tok = (/name="_token" value="([^"]+)"/.exec(h0) || [])[1] || '';
  const xs = (cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '';
  const r = await fetch(HS + '/search', {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html', Referer: HS + '/search', Origin: HS, Cookie: cookie, 'X-XSRF-TOKEN': decodeURIComponent(xs) },
    body: '_token=' + encodeURIComponent(tok) + '&live-search=' + encodeURIComponent(q)
  });
  if (!r.ok) throw new Error('hstream search HTTP ' + r.status);
  return r.text();
}
async function viaHstream(titles, ep) {
  const base = t => t.replace(/\s*-\s*\d+\s*$/, '').trim();
  const num = t => { const x = /(\d+)\s*$/.exec(t); return x ? +x[1] : 1; };
  let uniq = [];
  for (const q of titles.slice(0, 3)) {
    const html = await hstreamSearch(q);
    const items = [], re = /href="(https:\/\/hstream\.moe\/hentai\/[^"]+)"[\s\S]{0,700}?alt="([^"]+)"/g;
    let m; while ((m = re.exec(html))) items.push({ href: m[1], title: m[2] });
    const seen = {};
    uniq = items.filter(i => { if (seen[i.href]) return false; seen[i.href] = 1; return true; });
    if (uniq.length) break;
  }
  const hit = bestMatch(uniq, titles, i => base(i.title), 60);
  if (!hit) throw turbo.absent('not found');
  const series = base(hit.title);
  const pick = uniq.find(i => base(i.title) === series && num(i.title) === Number(ep)) || uniq.find(i => base(i.title) === series);
  if (!pick) throw turbo.absent('no episode ' + ep);
  const page = await fetch(pick.href, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(12000) });
  if (!page.ok) throw new Error('hstream page HTTP ' + page.status);
  const cookie = (page.headers.getSetCookie ? page.headers.getSetCookie().join('; ') : (page.headers.get('set-cookie') || ''));
  const ph = await page.text();
  const eid = (/id="e_id"[^>]*value="(\d+)"/.exec(ph) || [])[1];
  const csrf = (/data-csrf="([^"]+)"/.exec(ph) || [])[1] || '';
  if (!eid) throw new Error('no episode id');
  const xs = (cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '';
  const pr = await fetch(HS + '/player/api', {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-XSRF-TOKEN': decodeURIComponent(xs), 'X-CSRF-TOKEN': csrf, Referer: pick.href, Origin: HS, Cookie: cookie },
    body: JSON.stringify({ episode_id: eid })
  });
  if (!pr.ok) throw new Error('hstream player HTTP ' + pr.status);
  const j = await pr.json();
  const domain = (j.stream_domains || [])[0];
  if (!domain || !j.stream_url) throw new Error('no stream domains');
  const baseUrl = domain + '/' + j.stream_url;
  return { url: baseUrl + '/x264.720p.mp4', headers: { Referer: HS + '/' }, subtitles: [{ lang: 'en', label: 'English', url: baseUrl + '/eng.vtt' }], mp4: true, quality: '720p', matched: 'hstream ' + (j.title || hit.title), forceProxy: true };
}

// 0j) AnimePahe (animepahe.pw): JSON API search -> release list -> play page -> #resolutionMenu kwik links.
//     animepahe sits behind a Cloudflare challenge: from a datacenter host (Cloudflare Workers) the API answers 403;
//     from a home/TV connection it works. Kwik packs its stream URL with Dean Edwards packer or an obfuscated form.
const AP = 'https://animepahe.pw';
async function apJson(url, ref) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest', Referer: ref || AP + '/' }, signal: AbortSignal.timeout(12000) });
  const t = await r.text();
  if (!r.ok || /Just a moment|challenge-platform/i.test(t)) throw new Error('animepahe Cloudflare HTTP ' + r.status);
  return JSON.parse(t);
}
function kwikUnpack(html) {
  // packed: eval(function(p,a,c,k,e,d){...}('...',a,c,'...'.split('|'),0,{))
  const m = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('((?:\\.|[^'\\])*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:\\.|[^'\\])*)'\.split\('\|'\)/.exec(html);
  if (m) {
    let payload = m[1].replace(/\\'/g, "'"), radix = +m[2], count = +m[3], syms = m[4].split('|');
    const word = n => { let d = n % radix, p = n >= radix ? word(Math.floor(n / radix)) : ''; return p + (d > 35 ? String.fromCharCode(d + 29) : d.toString(36)); };
    for (let i = count - 1; i >= 0; i--) { const w = syms[i]; if (!w) continue; payload = payload.replace(new RegExp('\\b' + word(i).replace(/[$]/g, '\\$') + '\\b', 'g'), w); }
    const u = /https?:\/\/[^"'\s<>]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?/i.exec(payload);
    if (u) return u[0];
  }
  const f = /\("(\w+)",\d+,"(\w+)",(\d+),(\d+),\d+\)/.exec(html);   // obfuscated kwik form
  if (f) {
    const key = f[2], idx = {}; for (let i = 0; i < key.length; i++) idx[key[i]] = i;
    let out = '', i = 0; while (i < f[1].length) { let e = ''; while (i < f[1].length && f[1][i] !== key[+f[4]]) { e += String(idx[f[1][i]]); i++; } i += +f[4]; if (e) out += String.fromCharCode(parseInt(e, +f[4]) - +f[3]); }
    const u = /https?:\/\/[^"'\s<>]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?/i.exec(out.replace(/\\\//g, '/'));
    if (u) return u[0];
  }
  return '';
}
async function viaAnimepahe(titles, ep, audio) {
  let hit = null, page = null;
  for (const q of titles.slice(0, 3)) {
    const d = await apJson(AP + '/api?m=search&q=' + encodeURIComponent(q), AP);
    const list = Array.isArray(d) ? d : (d && d.data) || [];
    hit = bestMatch(list, titles, x => x.title || '', 55);
    if (hit) break;
  }
  if (!hit) throw turbo.absent('not found');
  const session = hit.session || hit.id;
  for (let pg = 1; pg <= 4; pg++) {
    const d = await apJson(AP + '/api?m=release&id=' + encodeURIComponent(session) + '&sort=episode_asc&page=' + pg, AP + '/anime/' + session);
    const list = Array.isArray(d) ? d : (d && d.data) || [];
    const e = list.find(x => Number(x.episode) === Number(ep));
    if (e) { page = e; break; }
    if (!list.length || pg >= ((d && d.last_page) || 1)) break;
  }
  if (!page) throw turbo.absent('no episode ' + ep);
  const pr = await fetch(AP + '/play/' + encodeURIComponent(session) + '/' + encodeURIComponent(page.session), { headers: { 'User-Agent': UA, Accept: 'text/html', Referer: AP + '/anime/' + session }, signal: AbortSignal.timeout(12000) });
  if (!pr.ok) throw new Error('animepahe play HTTP ' + pr.status);
  const ph = await pr.text();
  const want = audio === 'dub' ? 'eng' : 'jpn';
  const btns = [], re = /<button[^>]*data-src="([^"]+)"[^>]*data-audio="([^"]*)"[^>]*>([^<]*)<\/button>/g; let m;
  while ((m = re.exec(ph))) btns.push({ src: m[1], audio: m[2].toLowerCase(), q: m[3].trim() });
  const ordered = btns.filter(b => !b.audio || b.audio === want || b.audio === 'jpn').sort((a, b) => (parseInt(b.q, 10) || 0) - (parseInt(a.q, 10) || 0));
  for (const b of ordered.slice(0, 4)) {
    try {
      const kr = await fetch(b.src, { headers: { 'User-Agent': UA, Referer: AP + '/' }, signal: AbortSignal.timeout(12000) });
      const kh = await kr.text();
      const u = kwikUnpack(kh);
      if (u) return { url: u, headers: { Referer: 'https://kwik.cx/' }, subtitles: [], mp4: /\.mp4/i.test(u), quality: b.q || 'auto', matched: 'animepahe ' + (b.q || '') + ' ' + want, forceProxy: true };
    } catch (e) { if (turbo.isAbort(e)) throw e; }
  }
  throw new Error('no playable kwik stream');
}

// 0i) HentaiHaven (hentaihaven.xxx): CMS WordPress search -> series page episodes -> episode page m3u8
const HH = 'https://hentaihaven.xxx', HHC = 'https://cms.hentaihaven.xxx';
async function viaHentaihaven(titles, ep) {
  let hit = null;
  for (const q of titles.slice(0, 3)) {
    const r = await fetch(HHC + '/wp-json/wp/v2/wp-manga?search=' + encodeURIComponent(q) + '&per_page=10', { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) continue;
    const list = await r.json();
    hit = bestMatch(Array.isArray(list) ? list : [], titles, i => (i.title && i.title.rendered) || '', 60);
    if (hit) break;
  }
  if (!hit) throw turbo.absent('not found');
  const slug = hit.slug || String(hit.link || '').split('/').filter(Boolean).pop();
  if (!slug) throw new Error('no slug');
  const series = await fetch(HH + '/watch/' + encodeURIComponent(slug) + '/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  if (!series.ok) throw new Error('hentaihaven HTTP ' + series.status);
  const sh = await series.text();
  const links = [...new Set(sh.match(new RegExp('/watch/' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/episode-\\d+/?', 'g')) || [])].map(x => new URL(x, HH).href);
  let epUrl = links.find(u => new RegExp('episode-' + ep + '/?$').test(u)) || links[ep - 1];
  if (!epUrl) { epUrl = HH + '/watch/' + encodeURIComponent(slug) + '/episode-' + ep + '/'; }
  const rEp = await fetch(epUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  if (!rEp.ok) throw new Error('hentaihaven episode HTTP ' + rEp.status);
  const eh = await rEp.text();
  const cleanH = eh.replace(/\\\//g, '/').replace(/\\"/g, '"');
  const m = /https?:\/\/[^\s"'<>\\]+?\.m3u8(?:\?[^\s"'<>\\]*)?/i.exec(cleanH);
  const src = m ? m[0] : ((/<source[^>]+src="([^"]+)"/.exec(eh) || [])[1] || '');
  if (!src) throw new Error('no stream on episode page');
  return { url: src, headers: { Referer: epUrl }, subtitles: [], mp4: false, quality: 'adaptive', matched: 'hentaihaven ' + (hit.title && hit.title.rendered), forceProxy: true };
}

// 0e) AnimeYubi — plain JSON API (search by title -> episode -> videos[]). We use its ZokoAnime host:
//     plain HLS up to 1080p, sub + dub, English VTT. Needs Referer/Origin zokoanime.video, so it goes through our relay.
const AY = 'https://animeyubi.com/api/v4/hianime';
const AY_HDR = { headers: { Referer: 'https://animeyubi.com/', Accept: 'application/json' } };
const ayList = t => turbo.cached('ay:s:' + norm(t), 6 * 3600 * 1000, async () => {
  const list = ((await fetchJson(`${AY}/?q=${encodeURIComponent(t)}`, AY_HDR, 8000)).list) || [];
  return list.filter(x => x && x.slug).slice(0, 25).map(x => ({ anime: x.anime, slug: x.slug }));
});
async function viaAnimeYubi(titles, ep, audio) {
  const ts = [...new Set(titles)].slice(0, 3);
  const lists = [ayList(ts[0]), ts[1] ? ayList(ts[1]) : null];          // the first two spellings are searched at the same time
  lists.forEach(l => l && l.catch(() => {}));
  let hit = null, lastErr = null;
  for (let i = 0; i < ts.length && !hit; i++) {
    try {
      const list = await (lists[i] || (lists[i] = ayList(ts[i])));
      hit = bestMatch(list.filter(x => !/\(dub\)/i.test(x.anime || '')), titles, x => x.anime, 80);
    } catch (e) { if (turbo.isAbort(e)) throw e; lastErr = e; }
  }
  if (!hit) { if (lastErr) throw lastErr; throw turbo.absent('no match'); }
  const d = await turbo.cached(`ay:e:${hit.slug}:${ep}`, 3 * 60 * 1000, async () => {      // short: keeps media links fresh
    const r = await fetchJson(`${AY}/episode/?anime=${encodeURIComponent(hit.slug)}&episode=${ep}`, AY_HDR, 10000);
    return { videos: (r.videos || []).filter(x => x && /zoko/i.test(x.title || '')) };
  });
  const want = audio === 'dub' ? 'DUB' : 'SUB';
  const v = (d.videos || []).find(x => x && x.is_public !== false && /zoko/i.test(x.title || '') && String(x.audio || '').toUpperCase() === want && /url=/.test(x.url || ''));
  if (!v) throw new Error('no ' + want.toLowerCase());
  const raw = v.url.slice(v.url.indexOf('url=') + 4).split('&headers=')[0];
  let h = {}; try { h = JSON.parse(decodeURIComponent((v.url.split('&headers=')[1] || '').split('&')[0] || '{}')); } catch (e) { /* ignore */ }
  const ref = h.referer || h.Referer || 'https://zokoanime.video/';
  if (!/^https:\/\//.test(raw)) throw new Error('bad url');
  const subtitles = (v.subtitles || []).filter(x => x && x.src).map(x => {
    const l = String(x.name || 'English').toLowerCase(); let lang = 'en';
    for (const k of Object.keys(LANG_CODES)) if (l.includes(k)) { lang = LANG_CODES[k]; break; }
    return { lang, label: x.name || 'English', url: x.src };
  });
  return { url: raw, headers: { Referer: ref }, subtitles, mp4: false, quality: 'adaptive', matched: 'animeyubi ' + hit.anime, forceProxy: true };
}
// 0f) HiAnime — the same JSON API also exposes HiAnime's HD-1 (megaplay) stream.
//     The proxy URL already carries its own headers, so keep the referer for our relay and let finish() classify it as HLS.
async function viaHianime(titles, ep, audio) {
  const ts = [...new Set(titles)].slice(0, 3);
  let hit = null, lastErr = null;
  for (let i = 0; i < ts.length && !hit; i++) {
    try {
      const list = await ayList(ts[i]);
      hit = bestMatch(list.filter(x => !/\(dub\)/i.test(x.anime || '')), titles, x => x.anime, 80);
    } catch (e) { if (turbo.isAbort(e)) throw e; lastErr = e; }
  }
  if (!hit) { if (lastErr) throw lastErr; throw turbo.absent('no match'); }
  const d = await turbo.cached(`hn:e:${hit.slug}:${ep}`, 3 * 60 * 1000, () => fetchJson(`${AY}/episode/?anime=${encodeURIComponent(hit.slug)}&episode=${ep}`, AY_HDR, 10000));
  const want = audio === 'dub' ? 'DUB' : 'SUB';
  const videos = (d.videos || []).filter(x => x && x.url && x.is_public !== false && String(x.audio || '').toUpperCase() === want);
  const v = videos.find(x => /HD-1/i.test(x.title || '')) || videos[0];
  if (!v) throw new Error('no ' + want.toLowerCase());
  let ref = 'https://megaplay.buzz/';
  try { const h = JSON.parse(new URL(v.url).searchParams.get('headers') || '{}'); ref = h.referer || h.Referer || ref; } catch (e) { /* keep the default */ }
  const subtitles = (v.subtitles || []).filter(x => x && x.src && /english|^en\b/i.test(x.name || x.label || '')).slice(0, 4)
    .map(x => ({ lang: 'en', label: x.name || 'English', url: x.src }));
  return { url: v.url, headers: { Referer: ref }, subtitles, mp4: false, quality: 'adaptive', matched: 'hianime ' + hit.anime, forceProxy: true };
}

function parseQuery(q) {
  const titles = [q.title, q.alt, ...String(q.syn || '').split('|')].map(x => (x || '').trim()).filter(Boolean);
  if (!titles.length) { const e = new Error('title required'); e.status = 400; throw e; }
  return { titles, ep: parseInt(q.ep, 10) || 1 };
}

// ---------- Anime sources ----------
// Default order (from tests on a Samsung TV): AnimeX > AniKoto > AnimeYubi > AniWaves. The app may send its own order
// (?order=a,b,c) learned from real playback outcomes on that TV (SourceIQ); unknown names are ignored, missing ones are appended.
// TurboScrape: sources are raced with a hedge (the next source starts early when the current one is slow, losers are cancelled),
// every source has its own timeout, lookups are cached and de-duplicated. `cost` ~ outgoing requests (keeps overlaps inside the
// Workers free-plan budget of ~50 per call); when a call runs low the app continues with ?skip=<sources already tried>.
const SOURCES = {
  animex:    (q, titles, ep) => viaAnimex(q.id, ep, q.audio).then(probeStream),
  anikoto:   (q, titles, ep) => viaAnivexa(q.id, ep, 'anikoto', q.audio),
  animeyubi: (q, titles, ep) => viaAnimeYubi(titles, ep, q.audio).then(probeStream),
  hianime:   (q, titles, ep) => viaHianime(titles, ep, q.audio),
  aniwaves:  (q, titles, ep) => viaAnivexa(q.id, ep, 'aniwaves', q.audio),
  animegg:   (q, titles, ep) => viaAnivexa(q.id, ep, 'animegg', q.audio),
  kaa:       (q, titles, ep) => viaAnivexa(q.id, ep, 'kaa', q.audio),
  anikage:   (q, titles, ep) => viaAnikage(titles, ep, q.audio),
  hstream:   (q, titles, ep) => viaHstream(titles, ep),
  hentaihaven: (q, titles, ep) => viaHentaihaven(titles, ep),
  animepahe: (q, titles, ep) => viaAnimepahe(titles, ep, q.audio),
};
const AUTO_ORDER = ['animex', 'anikoto', 'animeyubi', 'aniwaves'];
const NEEDS_ID = new Set(['animex', 'anikoto', 'aniwaves', 'animegg', 'kaa']);
const COST = { animex: 4, animeyubi: 4, hianime: 4, anikoto: 70, aniwaves: 30, animegg: 60, kaa: 30, anikage: 20, hstream: 20, hentaihaven: 20, animepahe: 30 };           // starting estimates; the race learns the real numbers
const MAX_MS = { animex: 9000, animeyubi: 10000, hianime: 10000, anikoto: 14000, aniwaves: 14000, animegg: 16000, kaa: 14000, anikage: 14000, hstream: 14000, hentaihaven: 14000, animepahe: 16000 };
function pickOrder(orderStr, skip, hasId, builtin) {
  const want = String(orderStr || '').split(',').map(x => x.trim()).filter(k => SOURCES[k]);
  return [...new Set([...want, ...AUTO_ORDER])].filter(k => !skip.includes(k) && (hasId || !NEEDS_ID.has(k)) && (builtin || !AUTO_ORDER.includes(k)));
}
function noStream(dub, errs) {
  const err = new Error(dub ? 'No English dub was found for this episode.' : 'Not available yet — this title or episode has not been found on any source. Try another episode or title.');
  err.detail = errs.join(' | ').slice(0, 600);
  err.status = 502;
  return err;
}
const pubTrace = tr => (tr || []).map(t => ({ k: t.k, ok: !!t.ok, ms: t.ms, kind: t.kind }));        // no URLs, cookies or messages leave the server
// a fresh result is reused for 45 s: de-duplicates the prefetch + play of the same episode and double taps, never serves stale media links
const runSource = (k, titles, ep, q) => turbo.cached(`res:${k}:${q.id || hash(titles.join('|'))}:${ep}:${q.audio === 'dub' ? 'dub' : 'sub'}`, 45 * 1000, () => SOURCES[k](q, titles, ep));
const candidate = (k, titles, ep, q) => ({ key: k, cost: COST[k], max: MAX_MS[k], run: () => runSource(k, titles, ep, q) });

async function sources(req, q, origin) {
  const { titles, ep } = parseQuery(q);
  const dub = q.audio === 'dub';
  const via = q.via && q.via !== 'auto' ? String(q.via) : null;
  const t0 = Date.now(), signal = req && req.signal;
  const legacy = q.turbo === '0';                          // diagnostic: the pre-TurboScrape behaviour (one source at a time, full timeouts, no caching) for A/B measurements
  const reply = (r, key, trace) => ({ ...finish({ ...r, provider: key, matched: r.matched || key }, origin), key, audio: dub ? 'dub' : 'sub', trace: pubTrace(trace), ms: Date.now() - t0, n: turbo.used() });
  if (via) {                                                   // a source picked in the player's menu: no fallback, but still cached / time-limited
    if (!SOURCES[via]) { const e = new Error('Unknown source: ' + via); e.status = 400; throw e; }
    try { const r = await turbo.race([candidate(via, titles, ep, q)], { signal, maxParallel: 1 }); return reply(r.result, via, r.trace); }
    catch (e) { if (turbo.isAbort(e)) throw e; const err = noStream(dub, [via + ': ' + clean((e.trace && e.trace[0] && e.trace[0].msg) || e.message, 120)]); err.trace = pubTrace(e.trace); throw err; }
  }
  const skip = String(q.skip || '').split(',').filter(Boolean);
  const order = pickOrder(q.order, skip, !!q.id, q.builtin !== '0');
  try {
    const r = await turbo.race(order.map(k => candidate(k, titles, ep, q)), legacy ? { signal, maxParallel: 1, hedgeMs: 1e9, timeoutMs: 16000 } : { signal, maxParallel: 2, budget: 45 });
    return reply(r.result, r.key, r.trace);
  } catch (e) {
    if (turbo.isAbort(e)) throw e;
    const trace = e.trace || [];
    const err = noStream(dub, trace.filter(t => t.kind !== 'cancelled').map(t => t.k + ': ' + clean(t.msg || t.kind, 80)));
    err.trace = pubTrace(trace);
    let tried = trace.filter(t => t.kind !== 'budget' && t.kind !== 'cancelled').map(t => t.k);
    if (!tried.length) tried = trace.filter(t => t.kind === 'budget').map(t => t.k);          // never loop on a source that cannot fit the request budget
    const rest = order.filter(k => !tried.includes(k));
    if (rest.length) { err.retry = true; err.skip = skip.concat(tried).join(','); }          // the app continues with the sources not tried yet
    throw err;
  }
}


// Turn a provider result into the response the app plays (proxying where a browser/TV could not fetch directly)
function finish(r, origin) {
  const ref = (r.headers && (r.headers.Referer || r.headers.referer)) || '';
  const isHls = /m3u8/i.test(r.url) || r.mp4 === false;          // Anikage/HentaiHaven use extensionless HLS endpoints
  // Route through our proxy when the CDN demands a Referer / CORS (browsers can't set it); HLS always goes through it
  // AnimeGG mp4 links redirect to a CDN that needs no Referer: the TV fetches it directly (no relay = no buffering), relay is the fallback
  const direct = r.cors || (!isHls && /^https:\/\/(www\.)?animegg\.org\/play\//.test(r.url));
  const url = !direct && (ref || r.forceProxy || isHls) ? `${origin}/api?action=proxy&ref=${encodeURIComponent(ref)}&url=${encodeURIComponent(r.url)}` : r.url;
  // Subtitle files are relayed too so the app can fetch them cross-origin (CORS *)
  const subtitles = (r.subtitles || []).map(t => ({ ...t, url: `${origin}/api?action=proxy&fmt=vtt${ref ? '&ref=' + encodeURIComponent(ref) : ''}&url=${encodeURIComponent(t.url)}` }));
  // Same stream relayed through this server (used by the app if the direct link fails in the viewer's browser)
  const proxyUrl = `${origin}/api?action=proxy&ref=${encodeURIComponent(ref || r.referer || '')}&url=${encodeURIComponent(r.url)}`;
  const qualities = (r.qualities || []).length > 1 ? r.qualities.map(x => ({ label: x.label, url: `${origin}/api?action=proxy&ref=${encodeURIComponent(ref)}&url=${encodeURIComponent(x.url)}` })) : undefined;
  // sources whose picture already has English subtitles burned in (so no overlay is added automatically)
  const hardsub = !!r.hardsub || ['animeheaven', 'gogoanime'].includes(r.provider) || /^animegg/.test(r.matched || '');
  return { url, proxyUrl, type: isHls ? 'hls' : 'mp4', subtitles, provider: r.provider, matched: r.matched, qualities, hardsub, skip: r.skip || undefined };
}

// Intro / outro timestamps (AniSkip, keyed by MyAnimeList id)
async function skipTimes(mal, ep) {
  if (!mal) return { op: null, ed: null, recap: null };
  try {
    const d = await fetchJson(`https://api.aniskip.com/v2/skip-times/${encodeURIComponent(mal)}/${encodeURIComponent(ep)}?types=op&types=ed&types=recap&types=mixed-op&types=mixed-ed&episodeLength=0`, {}, 8000);
    const pick = t => { const x = (d.results || []).find(r => r.skipType === t); return x ? { start: x.interval.startTime, end: x.interval.endTime } : null; };
    return { op: pick('op') || pick('mixed-op'), ed: pick('ed') || pick('mixed-ed'), recap: pick('recap') };
  } catch (e) { return { op: null, ed: null, recap: null }; }
}

// English OpenSubtitles candidates (proxied + converted to WebVTT). Movie: ?imdb=tt..  Episode: ?imdb=tt..&season=1&episode=3  Anime: ?anilist=ID&ep=N
async function subsFor(q, origin) {
  let id = q.imdb;
  if (!id && q.anilist) {
    const m = await avGet('/map/' + encodeURIComponent(q.anilist));
    const mm = m.mappings || m;
    if (!mm.imdbId) return [];
    id = `${mm.imdbId}:${mm.defaultTvdbSeason || 1}:${(parseInt(q.ep, 10) || 1) + (parseInt(mm.episodeOffset, 10) || 0)}`;
  } else if (id && q.season) id = `${id}:${q.season}:${q.episode || 1}`;
  if (!id) return [];
  const list = await subsLib.list(id);
  return list.map(x => ({ ...x, url: `${origin}/api?action=proxy&fmt=vtt&url=${encodeURIComponent(x.url)}` }));
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null && req.body !== '') return typeof req.body === 'string' ? (JSON.parse(req.body || '{}')) : req.body;
  return {};
}

// ---------- AniList linking ----------
// AniList OAuth (implicit grant) needs an API client registered at https://anilist.co/settings/developer with the
// redirect URL <this site>/link.html; put its id in ANILIST_CLIENT_ID (wrangler.jsonc "vars" or env).
const alClientId = () => String((typeof process !== 'undefined' && process.env && process.env.ANILIST_CLIENT_ID) || (globalThis.__ENV && globalThis.__ENV.ANILIST_CLIENT_ID) || '').trim();
const AL_TTL = 10 * 60 * 1000;
function alCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = ''; for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)]; return c; }
async function alStart(origin) {
  if (!alClientId()) { const e = new Error('AniList is not set up on this server yet (ANILIST_CLIENT_ID is empty).'); e.status = 501; throw e; }
  const code = alCode();
  await accounts.store.set('al:' + code, { at: Date.now(), token: null }, AL_TTL);
  return { code, url: origin + '/link.html', expiresIn: AL_TTL / 1000, persistent: accounts.store.persistent() };
}
async function alPoll(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const v = code && await accounts.store.get('al:' + code);
  if (!v || Date.now() - v.at > AL_TTL) return { status: 'expired' };
  if (!v.token) return { status: 'waiting' };
  await accounts.store.set('al:' + code, { at: 0, token: null }, 60000);      // hand the token out once
  return { status: 'ok', token: v.token, expiresIn: v.expiresIn || null };
}
// ---- Live TV: add a playlist from a phone (same code flow as AniList). The TV shows a code, the phone page /add.html posts the playlist ----
const IP_TTL = 10 * 60 * 1000;
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
async function pairStart(origin) {
  const code = alCode();
  await accounts.store.set('ip:' + code, { at: Date.now(), data: null }, IP_TTL);
  return { code, url: origin + '/add.html', expiresIn: IP_TTL / 1000, persistent: accounts.store.persistent() };
}
async function pairPoll(code) {
  code = cleanCode(code);
  const v = code && await accounts.store.get('ip:' + code);
  if (!v || Date.now() - v.at > IP_TTL) return { status: 'expired' };
  if (!v.data) return { status: 'waiting' };
  await accounts.store.set('ip:' + code, { at: 0, data: null }, 60000);          // hand the playlist out once and forget it
  return { status: 'ok', playlist: v.data };
}
async function pairPut(b) {
  const code = cleanCode(b && b.code), bad = m => { const e = new Error(m); e.status = 400; return e; };
  const str = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  if (!code) throw bad('Missing code');
  const v = await accounts.store.get('ip:' + code);
  if (!v || Date.now() - v.at > IP_TTL) { const e = new Error('That code has expired — start again on the TV.'); e.status = 410; throw e; }
  const name = str(b.name, 60);
  let data;
  if (b.kind === 'xtream') {
    const server = str(b.server, 300), user = str(b.user, 120), pass = str(b.pass, 120);
    if (!/^(https?:\/\/)?[^\s/]+\.[^\s/]+|^(https?:\/\/)?localhost|^(https?:\/\/)?\d+\.\d+\.\d+\.\d+/i.test(server) || !user || !pass) throw bad('Enter the server address, username and password');
    data = { type: 'xtream', name, server, user, pass };
  } else if (b.kind === 'm3u') {
    const url = str(b.url, 2000);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) throw bad('Enter the playlist link (starting with http:// or https://)');
    data = { type: 'm3u', name, url };
  } else if (b.kind === 'debrid') {                        // a debrid API key for the TV's Settings (kept only until the TV has fetched it; never in KV)
    const prov = str(b.p, 2), key = str(b.k, 200);
    if (!/^(rd|ad|pm|tb)$/.test(prov) || !/^\S{8,200}$/.test(key)) throw bad('Pick the service and paste the API key');
    data = { type: 'debrid', p: prov, k: key };
  } else if (b.kind === 'stremio') {                       // add-ons the phone read from the user's own Stremio account (the sign-in happens in the phone's browser; no password or key ever reaches this server)
    const list = (Array.isArray(b.addons) ? b.addons : []).slice(0, 20).map(x => ({ url: str(x && x.url, 1500), name: str(x && x.name, 60), st: !!(x && x.st), sub: !!(x && x.sub) })).filter(x => /^https:\/\/[^\s]+$/i.test(x.url));
    const pre = {}; for (const k of ['torrentio', 'comet', 'peerflix', 'cinemeta', 'watchhub', 'opensubs', 'submaker', 'pubdomain']) if (b.pre && typeof b.pre[k] === 'boolean') pre[k] = b.pre[k];
    data = { type: 'stremio', addons: list, pre };
  } else if (b.kind === 'addon' || b.kind === 'cinepro') {
    const url = str(b.url, 1500);
    if (!/^(https?|stremio):\/\/[^\s]+$/i.test(url)) throw bad('Enter the address (starting with https://)');
    data = { type: b.kind, url };
  } else throw bad('Unknown type');
  await accounts.store.set('ip:' + code, { at: v.at, data }, IP_TTL);
  return { ok: true };
}
async function alPut(b) {
  const code = String((b && b.code) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const token = String((b && b.token) || '');
  if (!code || token.length < 20 || token.length > 4000) { const e = new Error('Missing code or token'); e.status = 400; throw e; }
  const v = await accounts.store.get('al:' + code);
  if (!v || Date.now() - v.at > AL_TTL) { const e = new Error('That code has expired — start again on the TV.'); e.status = 410; throw e; }
  await accounts.store.set('al:' + code, { at: v.at, token, expiresIn: parseInt(b.expiresIn, 10) || null }, AL_TTL);
  return { ok: true };
}


// Diagnostic: runs every source to completion and reports what each one did (time + outgoing requests)
async function debug(q) {
  const { titles, ep } = parseQuery(q);
  const out = await Promise.all(Object.keys(SOURCES).map(k => turbo.scope(null, async () => {
    const t0 = Date.now();
    try { const r = await turbo.race([candidate(k, titles, ep, q)], { maxParallel: 1 }); return { provider: k, ok: true, ms: Date.now() - t0, n: turbo.used(), matched: r.result.matched, subtitles: (r.result.subtitles || []).length }; }
    catch (e) { return { provider: k, ok: false, ms: Date.now() - t0, n: turbo.used(), kind: ((e.trace || [])[0] || {}).kind, error: clean((((e.trace || [])[0] || {}).msg) || e.message, 120) }; }
  })));
  return { titles, ep, node: process.version, providers: out, cache: turbo.stats };
}


// Subtitle conversion so any browser/TV <track> can show them: SRT / ASS -> WebVTT
function toVtt(text, url) {
  text = text.replace(/^﻿/, '').replace(/\r/g, '');
  if (/^WEBVTT/.test(text)) return text;
  if (/\.ass(\?|$)/i.test(url) || /^\[Script Info\]/m.test(text)) {
    const t = x => { const m = x.match(/(\d+):(\d+):(\d+)[.](\d+)/); return m ? `${String(m[1]).padStart(2, '0')}:${m[2]}:${m[3]}.${(m[4] + '00').slice(0, 3)}` : '00:00:00.000'; };
    let fmt = [], cues = [];
    for (const line of text.split('\n')) {
      if (/^Format:/i.test(line) && !fmt.length) fmt = line.slice(7).split(',').map(x => x.trim().toLowerCase());
      else if (/^Dialogue:/i.test(line)) {
        const parts = line.slice(9).split(','), n = fmt.length || 10;
        const o = {}; fmt.forEach((k, i) => { o[k] = i === n - 1 ? parts.slice(i).join(',') : parts[i]; });
        const txt = (o.text || '').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim();
        if (txt) cues.push(`${t(o.start)} --> ${t(o.end)}\n${txt}`);
      }
    }
    return 'WEBVTT\n\n' + cues.join('\n\n') + '\n';
  }
  return 'WEBVTT\n\n' + text.replace(/(\d+:\d+:\d+),(\d+)/g, '$1.$2');
}

// ---------- Proxy ----------
async function proxy(req, res, q, origin) {
  const target = q.url;
  if (!/^https?:\/\//i.test(target || '')) return send(res, 400, { error: 'bad url' }, 'no-store');
  const ref = q.ref || '';
  const headers = { 'User-Agent': /^[\x20-\x7e]{3,120}$/.test(q.ua || '') ? q.ua : UA };       // IPTV providers often only answer a player-like User-Agent (ua=...)
  if (ref) { headers.Referer = ref; try { headers.Origin = new URL(ref).origin; } catch (e) { /* ignore */ } }
  if (req.headers.range) headers.Range = req.headers.range;
  const r = await fetch(target, { headers });
  cors(res);
  if (q.fmt === 'vtt') {
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(toVtt(await r.text(), target));
  }
  const type = r.headers.get('content-type') || '';
  if (q.gunzip === '1') {                                              // .xml.gz guides: unpacked here because a TV browser cannot (Workers: native DecompressionStream, Node: zlib)
    if (!r.ok || !r.body) return send(res, r.ok ? 502 : r.status, { error: 'upstream unavailable (' + r.status + ')' }, 'no-store');
    res.setHeader('Content-Type', 'text/xml; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    if (typeof res.sendWebStream === 'function' && typeof DecompressionStream === 'function') return res.sendWebStream(r.body.pipeThrough(new DecompressionStream('gzip')));
    const zlib = require('zlib'), { Readable } = require('stream'), gz = zlib.createGunzip(), src = Readable.fromWeb(r.body);
    res.statusCode = 200; res.on('close', () => { src.destroy(); gz.destroy(); });
    src.on('error', () => res.end()); gz.on('error', () => res.end());
    return src.pipe(gz).pipe(res);
  }
  if (q.raw !== '1' && (q.hls === '1' || /mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(target))) {
    const text = await r.text();
    if (!r.ok || text.indexOf('#EXTM3U') < 0) return send(res, r.ok ? 502 : r.status, { error: 'upstream playlist unavailable (' + r.status + ')' }, 'no-store');
    const abs = u => new URL(u, target).href;
    const wrap = u => `${origin}/api?action=proxy&ref=${encodeURIComponent(ref)}${q.ua ? '&ua=' + encodeURIComponent(q.ua) : ''}&url=${encodeURIComponent(abs(u))}`;
    const out = text.split('\n').map(line => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${wrap(u)}"`);
      return wrap(t);
    }).join('\n');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(out);
  }
  // Stream everything else (mp4 etc.) straight through, honouring Range requests
  res.setHeader('Content-Type', type || 'application/octet-stream');
  ['content-range', 'content-length', 'accept-ranges'].forEach(h => { const v = r.headers.get(h); if (v) res.setHeader(h, v); });
  res.setHeader('Cache-Control', q.live === '1' || q.raw === '1' ? 'no-store' : 'public, max-age=3600');        // live TV and playlists are never cached
  res.statusCode = r.status;
  if (!r.body) return res.end();
  if (typeof res.sendWebStream === 'function') return res.sendWebStream(r.body);   // Cloudflare Workers: pass the stream straight through
  const { Readable } = require('stream');
  const stream = Readable.fromWeb(r.body);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.end());
  stream.pipe(res);
}

const bearer = req => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

async function handle(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const q = req.query || {};
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const origin = `${proto}://${req.headers.host}`;
  try {
  const REMOVED_ACTIONS = ['movies_home','movies_search','title_extra','tv_meta','lite_sources','movie_sources','sports_sources','sportsrc','thunder_status'];
  if (REMOVED_ACTIONS.indexOf(q.action) > -1) return send(res, 410, { error: 'Removed in AniStreamTV (anime-only): ' + q.action }, 'no-store');
    switch (q.action) {
      case 'search':
        return send(res, 200, { results: await search(q.q, q.genre, q.tag, q.adult, q.sort, q.genres, q.tags) });
      case 'sources':
        return send(res, 200, await sources(req, q, origin), 's-maxage=60');
      case 'debug':
        return send(res, 200, await debug(q), 'no-store');
      case 'debrid_check': {        // is this debrid API key good? (the key arrives in a header and is not stored)
        const a = debrid.parseAuth(req.headers['x-debrid']); if (!a) return send(res, 400, { error: 'Missing or malformed key' }, 'no-store');
        return send(res, 200, await debrid.check(a.p, a.k), 'no-store');
      }
      case 'addon_check':            // validate a Stremio / Nuvio add-on address before it is saved
        return send(res, 200, await addons.addonInfo(q.url), 'no-store');
      case 'site_import': {          // parse a pasted JSON site extension or fetch one from a URL
        let input = { json: q.json, url: q.url };
        if (req.method === 'POST') { const b = await readBody(req); input = { json: b.json, url: b.url }; }
        return send(res, 200, { sites: await siteExt.importInput(input) }, 'no-store');
      }
      case 'addon_sources': {        // the viewer's add-ons, site extensions and provider extensions for an anime title
        const anilistId = q.id;
        let sites = []; try { sites = q.sites ? JSON.parse(q.sites) : []; } catch (e) { sites = []; }
        const providers = sites.filter(x => x && x.type === 'provider' && SOURCES[x.provider]);
        const scrapers = sites.filter(x => x && x.type !== 'provider');
        let out = { direct: null, list: [], chosen: null, perAddon: [] }, err = null;
        if (scrapers.length || q.addons) {
          let sid = anilistId;
          if (q.addons) {                                 // add-ons read IMDb ids (or kitsu:<id>): look one up by id or title name; sites need none
            let addonUrls = []; try { addonUrls = JSON.parse(q.addons); } catch (e) { addonUrls = []; }
            const anilistNative = Array.isArray(addonUrls) && addonUrls.length && addonUrls.some(u => /torrentclaw\.com/i.test(String(u)));
            if (anilistNative && addonUrls.every(u => /torrentclaw\.com/i.test(String(u)))) sid = 'anilist:' + anilistId;
            else {
              const nameList = [q.title, q.alt].concat(String(q.syn || '').split('|')).map(x => String(x || '').trim()).filter(Boolean);
              try { sid = await addons.imdbId(anilistId, nameList); } catch (e) { if (anilistNative) sid = 'anilist:' + anilistId; else err = e; }   // no id: lite still runs the site extensions
            }
          }
          try { out = await lite.sources(Object.assign({}, q, { id: sid, anilistId, pick: q.pick || '', strict: q.strict ? 1 : 0, sites: scrapers.length ? JSON.stringify(scrapers) : '' }), { debrid: debrid.parseAuth(req.headers['x-debrid']) }); }
          catch (e) { err = e; }
        }
        if (providers.length) {
          const { titles, ep } = parseQuery(q);
          for (const p of providers) {
            try {
              const r = await turbo.race([candidate(p.provider, titles, ep, q)], { signal: req.signal, maxParallel: 1 });
              const f = finish(r.result, origin);
              const direct = { url: f.url, proxyUrl: f.proxyUrl, type: f.type, mp4: f.type !== 'hls', headers: f.headers || {}, subtitles: f.subtitles || [], provider: p.provider, matched: p.name + (r.result.matched && r.result.matched !== p.provider ? ' · ' + r.result.matched : ''), quality: r.result.quality || 'auto', hardsub: !!r.result.hardsub, skip: r.result.skip || undefined };
              out.direct = direct; out.chosen = { id: p.provider, addon: p.name, label: r.result.matched || p.name, res: 0, size: 0, seeds: 0, kind: 'direct', tags: [] };
              out.list.push(out.chosen); out.perAddon.push({ name: p.name, n: 1 }); break;
            } catch (e) {
              out.perAddon.push({ name: p.name, n: 0, err: clean((e.trace && e.trace[0] && e.trace[0].msg) || e.message, 120) });
              if (turbo.isAbort(e)) throw e;
            }
          }
        }
        if (!out.direct && !(out.list || []).length && err) throw err;
        return send(res, 200, out, 'no-store');
      }
      // AniStreamTV is anime-only: movie/TV/lite/sports actions were removed (410 above).
      case 'subs':
        return send(res, 200, { subtitles: await subsFor(q, origin).catch(() => []) }, 's-maxage=3600');
      case 'skip':
        return send(res, 200, await skipTimes(q.mal, q.ep || 1), 's-maxage=86400');
      // ---- accounts & sync ----
      case 'register': return send(res, 200, await accounts.register(await readBody(req)), 'no-store');
      case 'login': return send(res, 200, await accounts.login(await readBody(req)), 'no-store');
      case 'me': return send(res, 200, await accounts.me(bearer(req)), 'no-store');
      case 'sync_get': return send(res, 200, await accounts.syncGet(bearer(req)), 'no-store');
      case 'sync_put': return send(res, 200, await accounts.syncPut(bearer(req), (await readBody(req)).data), 'no-store');
      case 'avtest': {           // diagnostics: run one Anivexa provider from this host and check that its stream loads
        const t0 = Date.now(), p = String(q.p || ''), aud = q.audio === 'dub' ? 'dub' : 'sub';
        if (!AV_ALL.includes(p)) return send(res, 400, { error: 'unknown provider', providers: AV_ALL }, 'no-store');
        try {
          const d = await withTimeout(avGet(`/watch/${p}/${q.id}/${aud}/${p}-${parseInt(q.ep, 10) || 1}`), 20000, p);
          const r = avPick(d);
          const t1 = Date.now();
          let probe = 'ok';
          try { await probeStream(r); } catch (e) { probe = clean(e.message, 80); }
          return send(res, 200, { p, ok: probe === 'ok', ms: t1 - t0, probeMs: Date.now() - t1, probe, url: r.url, mp4: r.mp4, quality: r.quality, subs: (r.subtitles || []).length, ref: (r.headers && r.headers.Referer) || '' }, 'no-store');
        } catch (e) { return send(res, 200, { p, ok: false, ms: Date.now() - t0, error: clean(e.message, 160) }, 'no-store'); }
      }
      // ---- AniList account linking (TV shows a code; a phone/laptop signs in at /link.html) ----
      case 'config':
        return send(res, 200, { anilistClientId: alClientId(), persistentStore: accounts.store.persistent() }, 'no-store');
      case 'pair_start': return send(res, 200, await pairStart(origin), 'no-store');
      case 'pair_poll': return send(res, 200, await pairPoll(q.code), 'no-store');
      case 'pair_put': return send(res, 200, await pairPut(await readBody(req)), 'no-store');
      case 'al_start': return send(res, 200, await alStart(origin), 'no-store');
      case 'al_poll': return send(res, 200, await alPoll(q.code), 'no-store');
      case 'al_put': return send(res, 200, await alPut(await readBody(req)), 'no-store');
      case 'proxy':
        return await proxy(req, res, q, origin);
      case 'home':
        return send(res, 200, await home());
      case 'trending':
      default:
        return send(res, 200, { results: await trending() });
    }
  } catch (e) {
    // Cloudflare KV / Durable Object daily limits surface as raw platform errors: say what happened and what to do instead
    if (/limit exceeded|KV (GET|PUT|DELETE)|quota|too many requests to storage|storage error 5/i.test(String(e.message))) {
      return send(res, 503, { error: 'The server\'s storage is at its daily limit, so codes cannot be saved right now. Try again later, or add the playlist directly with Xtream login / M3U link on the TV.' }, 'no-store');
    }
    return send(res, e.status || 500, { error: e.message, detail: e.detail, retry: e.retry, skip: e.skip, trace: e.trace, perAddon: e.perAddon }, 'no-store');
  }
}
module.exports = (req, res) => turbo.scope(req.signal, () => handle(req, res), { noCache: !!(req.query && req.query.turbo === '0') });       // cancels this request's outgoing work when the client leaves
