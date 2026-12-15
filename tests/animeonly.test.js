'use strict';
// AniStreamTV is anime-only: no movie/TV/IPTV/sports navigation, no original backend host,
// independent Worker name, removed API actions answer 410, AniList al_* flow preserved.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('frontend: no movie/TV/live/sports/dream/direct tabs or views, anime tabs remain', () => {
  const html = read('public/index.html'), main = read('public/main.js'), start = read('public/start.js');
  for (const t of ['movies', 'tv', 'live', 'sports', 'dream', 'direct', 'games'])
    assert.ok(!html.includes('data-tab="' + t + '"'), 'no ' + t + ' tab');
  for (const v of ['viewLive', 'viewSports', 'viewDream', 'viewDirect', 'viewGames'])
    assert.ok(!html.includes('id="' + v + '"'), 'no ' + v);
  for (const t of ['home', 'schedule', 'genres', 'profiles', 'search', 'list', 'history', 'account', 'settings'])
    assert.ok(html.includes('data-tab="' + t + '"'), t + ' tab kept');
  assert.ok(!/'live\.js'|'sports\.js'|'dream\.js'|'iptv\.js'/.test(start), 'removed scripts are not loaded');
  assert.match(main, /function isVid\(a\) \{ return false; \}/);
  assert.match(main, /api\(\{ action: 'home' \}\)/, 'home always loads anime');
});

test('no reference to the original AniStreamTV hosted backend in the shipped app', () => {
  for (const f of ['public/main.js', 'public/index.html', 'wrangler.jsonc', 'package.json'])
    assert.ok(!read(f).includes('advaithavinash' + '404'), f + ' has no old Worker host');
  const main = read('public/main.js');
  assert.match(main, /const ANISTREAM_API_URL = "(|https:\/\/[^"]+)";/, 'empty or the deployer\'s own Worker URL');
  assert.match(main, /return location\.origin;/, 'same-origin API by default');
});

test('Cloudflare: independent Worker name, AniList client id is deployer-supplied', () => {
  const w = read('wrangler.jsonc');
  assert.match(w, /"name": "anistreamtv"/);
  assert.match(w, /"ANILIST_CLIENT_ID": ""/, 'empty until the deployer registers their own AniList client');
  assert.match(w, /redirect URL = https:\/\/<your AniStreamTV domain>\/link\.html/);
});

test('API: removed actions are gated 410, anime + AniList actions remain', () => {
  const api = read('api/index.js');
  assert.match(api, /REMOVED_ACTIONS = \[.*'movies_home'.*'lite_sources'.*'pair_start'/s);
  assert.ok(!/case 'movies_home':/.test(api) && !/case 'lite_sources':/.test(api) && !/case 'sportsrc':/.test(api));
  for (const a of ['home', 'trending', 'search', 'sources', 'subs', 'skip', 'config', 'al_start', 'al_poll', 'al_put', 'proxy'])
    assert.ok(api.includes("'" + a + "'"), a + ' kept');
});

test('AniList flow preserved end to end (link page, implicit OAuth, GraphQL sync)', () => {
  const link = read('public/link.html'), main = read('public/main.js'), api = read('api/index.js');
  assert.match(link, /anilist\.co\/api\/v2\/oauth\/authorize\?client_id=/);
  assert.match(link, /response_type=token/);
  assert.match(link, /action=al_put/);
  assert.match(link, /action=config/);
  assert.match(api, /async function alStart/); assert.match(api, /async function alPoll/); assert.match(api, /async function alPut/);
  assert.match(main, /MediaListCollection/);
  assert.match(main, /SaveMediaListEntry/);
  assert.match(main, /DeleteMediaListEntry/);
  assert.match(main, /query\{Viewer\{id name/);
});

test('Genres + Profiles sections exist and are wired; Gamehub tab gone', () => {
  const html = read('public/index.html'), main = read('public/main.js');
  assert.match(html, /id="viewGenres"/); assert.match(html, /id="viewProfiles"/); assert.match(html, /id="genreChips"/); assert.match(html, /id="profGrid"/);
  assert.match(main, /function renderGenres\(\)/); assert.match(main, /function renderProfiles\(\)/);
  assert.match(main, /EA_PROF\.switchTo\(\)/);
  assert.ok(!/data-tab="games"/.test(html));
});

test('Add-ons and debrid are back in Settings, and every anime source is pickable', () => {
  const html = read('public/index.html'), main = read('public/main.js'), api = read('api/index.js');
  assert.match(html, /id="setExtra"/); assert.match(html, /id="setXBox"/);
  assert.match(main, /paintProf\(\); paintExtras\(\);/);
  assert.match(main, /'ea_via', 'Anime source', 'auto'/);
  for (const s of ['AnimeX', 'AniKoto', 'AnimeYubi', 'AniWaves']) assert.ok(main.includes("'" + s + "'"), s);
  // the Worker answers these instead of the 410 the removed actions get
  const removed = api.match(/const REMOVED_ACTIONS = \[([^\]]+)\]/)[1];
  for (const a of ['addon_check', 'debrid_check', 'pair_start', 'pair_poll', 'pair_put']) assert.ok(removed.indexOf(a) < 0, a);
  assert.match(api, /case 'addon_check':/); assert.match(api, /case 'debrid_check':/);
  assert.ok(!/TODO/.test(api));
});

test('Genres view: every genre and tag, a search box, and an 18+ switch', () => {
  const html = read('public/index.html'), main = read('public/main.js'), api = read('api/index.js');
  assert.match(html, /id="genSearch"/); assert.match(html, /id="genAdult"/); assert.match(html, /id="genreFilters"/);
  // AniList's 18 genres plus the tags for the labels it does not have as genres
  const genres = main.match(/var GENRES = \[([^\]]+)\]/)[1].split(',').length;
  assert.strictEqual(genres, 18, 'every AniList genre');
  for (const t of ["'Isekai'", "'Isekai'", "'Shounen'", "'Seinen'", "'Josei'", "'Kids'", "'War'", "'Cyberpunk'", "'Post-Apocalyptic'", "'Military'", "'Samurai'", "'Ninja'", "'Reincarnation'", "'Idol'", "'Iyashikei'", "'Historical'", "'Magic'"]) assert.ok(main.includes(t), t);
  for (const t of ['"Boys\' Love"', "'Yuri'", "'Female Harem'", "'Male Harem'", "'Time Manipulation'"]) assert.ok(main.includes(t), t);
  // the filters reach AniList: every picked genre and tag, the sort order and the adult flag, from the app and from the Worker
  assert.match(main, /if \(q\) p\.q = q;/); assert.match(main, /p\.genres = state\.gGenres\.join\(','\)/); assert.match(main, /p\.tags = state\.gTags\.join\(','\)/);
  assert.match(main, /p\.adult = '1'/); assert.match(main, /p\.sort = G_SORTS\[state\.gSort\]/);
  for (const f of [main, api]) { assert.match(f, /genre_in:\$gi/); assert.match(f, /tag_in:\$ti/); assert.match(f, /isAdult:\$adult/); }
  assert.match(api, /async function search\(q, genre, tag, adult, sort, genres, tags\)/);
  // a sort the endpoint does not know must fall back instead of reaching the GraphQL enum
  assert.match(api, /SEARCH_SORTS\.indexOf\(o\.sort\) > -1 \? o\.sort : 'POPULARITY_DESC'/);
  assert.match(html, /id="genSort"/);
});
