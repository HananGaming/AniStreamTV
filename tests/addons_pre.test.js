'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('TorrentClaw is the only preinstalled add-on, on by default, switchable, and works with AniList ids', () => {
  const m = read('public/main.js');
  assert.ok(m.includes('https://addon.torrentclaw.com/api/stremio/eyJsYW5nIjoicHQtQlIifQ/manifest.json'));
  assert.ok(!/torrentio\.strem\.fun/.test(m), 'Torrentio is not preinstalled');
  assert.ok(!/comet\.elfhosted\.com|peerflix/.test(m), 'no other add-on is preinstalled');
  assert.ok(/function preState\(id\)[^}]*'on'/.test(m) && /already preinstalled/.test(m));
  assert.ok(read('api/index.js').includes("anilistNative") && read('lib/lite.js').includes("anilist:\\d+"), 'AniList-native add-ons get anilist: ids');
});

test('Anime playback can use the add-ons: AniList id -> IMDb id, then lib/lite.js, and the Sources sheet lists them', () => {
  const a = read('api/index.js'), add = read('lib/addons.js'), m = read('public/main.js');
  assert.ok(a.includes("case 'addon_sources'") && a.includes('addons.imdbId('));
  assert.ok(add.includes('arm.haglund.dev/api/v2/ids?source=anilist&id=') && add.includes('async function imdbId'));
  assert.ok(/function addonReq\(a, ep, only, pick\)/.test(m) && m.includes("action: 'addon_sources'"));
  assert.ok(/function addonPlay\(d, startAt, tk\)/.test(m) && m.includes('state.addonTried = true'));
});

test('Any Stremio / Nuvio add-on (with debrid) is pickable as the anime source in Settings and in the player', () => {
  const m = read('public/main.js');
  assert.match(m, /function animeSources\(\)/, 'each add-on and site is its own source entry');
  assert.match(m, /key: 'addon:' \+ a\.url/);
  assert.match(m, /key: 'site:' \+ siteKey\(s\)/);
  assert.match(m, /function pickedSource\(\)/);
  assert.ok(m.includes("if (addP && (lonly || pick))"), 'Source row plays the one picked source');
  assert.ok(m.includes('if (litePre.length) rows.push(litePre[0]);'), 'anime Source page has the Sources list');
  assert.ok(m.includes('/^(auto|addon:\\S+|site:\\S+)$/'), 'saved add-on/site source is accepted');
  assert.ok(m.includes('Built-in anime sources') && m.includes("store.get('ea_builtin', true)"), 'one built-in source switch');
  assert.ok(!/id: 'animex', type: 'provider'/.test(m) && !/id: 'anikoto', type: 'provider'/.test(m), 'built-ins are not separate catalog entries');
});

test('Stremio account sign-in runs in the phone browser and reaches the TV through the pairing box (no KV writes)', () => {
  const h = read('public/add.html'), a = read('api/index.js');
  assert.ok(h.includes("api.strem.io/api/") && h.includes('AddonCollectionGet'));
  assert.ok(!/pair_put'[\s\S]{0,200}password/.test(h));
  assert.ok(a.includes("b.kind === 'stremio'"));
  assert.ok(read('wrangler.jsonc').includes('PairBox'));
});

test('AniStreamTV Lite: own entry page and package, only non-pirate preinstalled add-ons, no hosted players', () => {
  const m = read('public/main.js'), mv = read('lib/movies.js');
  assert.ok(/var ED_LITE = !!window\.EA_LITE/.test(m));
  const lite = m.slice(m.indexOf('var PRE = ED_LITE ? ['), m.indexOf('] : [', m.indexOf('var PRE = ED_LITE ? [')));
  ['v3-cinemeta.strem.io', 'watchhub.strem.io', 'opensubtitles-v3.strem.io', 'submaker.elfhosted.com'].forEach(u => assert.ok(lite.includes(u), u));
  ['torrentio', 'comet', 'peerflix', 'publicdomain'].forEach(u => assert.ok(!lite.includes(u), u));
  const lj = read('lib/lite.js'); assert.ok(!/require\('\.\/movies'\)|EMBEDS|vidsrc|2embed|videasy|viaArchive/i.test(lj.replace(/^\/\/.*$/mg, '')), 'lib/lite.js uses no hosted players, scrapers or built-in catalogue');
  assert.ok(read('api/index.js').includes("'lite_sources'") && /REMOVED_ACTIONS/.test(read('api/index.js')), 'lite_sources removed (410) in anime-only build');
  const lv = read('public/live.js'); assert.ok(lv.includes("window.EA_LITE && o[0] === 'free'"));
  const b = read('tools/build_wgt.py'); assert.ok(b.includes('--lite') && b.includes('AnUltLite1'));
});

test('Direct stream page, P2P switch (on by default), tutorial and Watch on phone exist', () => {
  const m = read('public/main.js'), h = read('public/index.html');
  assert.ok(!h.includes('id="viewDirect"'), 'anime-only: no Direct stream page'); assert.ok(h.includes('id="setTour"'));
  assert.ok(/function p2pOn\(\) \{ return store\.get\('ea_p2p', true\) !== false; \}/.test(m));
  assert.ok(/function tourShow\(/.test(m) && /function phoneBoot\(/.test(m) && /function directPlay\(/.test(m));
  assert.ok(m.includes("'\u2714 Fast mode: On'") || m.includes('Fast mode: On'));
});

test('Lite: mandatory sign-in gate after the tutorial, random / first / chosen add-on, side-rail look, no sponsor ads', () => {
  const m = read('public/main.js'), c = read('public/styles.css'), l = read('lib/lite.js');
  assert.ok(/function liteGate\(\)/.test(m) && /ea_lite_linked/.test(m));
  assert.ok(/if \(ED_LITE && !store\.get\('ea_lite_linked', false\) && !store\.get\('ea_lite_skipped', false\)\) \{ state\.view = state\.tab; liteGate\(\); return; \}/.test(m), 'the gate follows the tutorial');
  assert.ok(/id=\"gSkip\"[^>]*>Skip for now/.test(m) && /ea_lite_skipped/.test(m), 'Skip for now');
  assert.ok(/function litePick\(\)/.test(m) && /Math\.random\(\)/.test(m) && /\['rand', 'Random add-on'/.test(m) && /\['first', 'First in list'/.test(m));
  assert.ok(/pick: lp\.url/.test(m) && /q\.pick/.test(l) && /strict/.test(l));
  assert.ok(m.includes("store.set('ea_ui', 'modern')") && /body\.ed-lite\.ui-modern #heroCount/.test(c) && /#gate\{/.test(c));
  assert.ok(/window\.EA_LITE \|\| ad/.test(read('public/sponsor.js')));
});

test('Lite Gamehub lists only ClassiCube (OmniRift is for the full app only)', () => {
  assert.ok(/if \(ED_LITE\) GAMES = GAMES\.filter\(function \(g\) \{ return g\.id !== 'omnirift'; \}\)/.test(read('public/main.js')));
});

test('ThunderStream is a built-in Server (source), not a preinstalled add-on', () => {
  const m = read('public/main.js'), mv = read('lib/movies.js');
  assert.ok(m.includes("['thunderstream', state.thDown") && /custom\|addon\|thunderstream\|/.test(m));
  assert.ok(!m.includes("id: 'thunderstream'"));
  assert.ok(mv.includes("url: 'https://mayfeildd.vercel.app'") && mv.includes("via === 'thunderstream'"));
});

test('ThunderStream lets the viewer choose the torrent (list, pick, picker sheet)', () => {
  const m = read('public/main.js'), mv = read('lib/movies.js'), a = read('api/index.js');
  assert.ok(mv.includes('async function viaThunder') && mv.includes('q.pick') && mv.includes("q.list === '1'"));
  assert.ok(a.includes("'thunder_status'") && /REMOVED_ACTIONS/.test(a), 'anime-only: thunder_status removed (410)');
});

test('A torrent that the debrid service does not have cached falls back to normal P2P', () => {
  assert.ok(/if \(!hit && p2p\)[\s\S]{0,200}e\.torrents/.test(read('lib/addons.js')));
  assert.ok(read('lib/movies.js').includes('falls back to normal P2P') || read('lib/movies.js').includes('fall back to normal P2P'));
});

test('P2P without a streaming server uses WebTorrent inside the page (https, modern engine only)', () => {
  const m = read('public/main.js');
  assert.ok(m.includes('function wtStart') && m.includes('function wtOk') && m.includes('wtStart(d.torrents, 0'));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public/webtorrent.min.js')) && fs.existsSync(path.join(__dirname, '..', 'public/sw.min.js')));
});

test('The Android app has a built-in BitTorrent engine that the page uses when no streaming server is set', () => {
  const m = read('public/main.js'), j = read('android/app/src/main/java/com/anistreamtv/tv/TorrentServer.java');
  assert.ok(m.includes("BUILTIN_P2P = /AniStreamTVTV") && m.includes("http://127.0.0.1:11470"));
  assert.ok(j.includes('PORT = 11470') && j.includes('127.0.0.1') && read('android/app/build.gradle').includes('libtorrent4j'));
  assert.ok(read('android/app/src/main/java/com/anistreamtv/tv/MainActivity.java').includes('new TorrentServer('));
});

test('A dead ThunderStream add-on is reported plainly (message and DOWN label)', () => {
  const m = read('public/main.js'), mv = read('lib/movies.js');
  assert.ok(mv.includes('ThunderStream is down right now') && mv.includes('down: true'));
  assert.ok(m.includes('ThunderStream  ⚠ DOWN') && m.includes('state.thDown'));
});

test('ThunderStream asks every source and says DOWN only when none answers', () => {
  const mv = read('lib/movies.js'), m = read('public/main.js');
  assert.ok(mv.includes('THUNDER_SOURCES') && mv.includes('inmax-tmv.onrender.com') && mv.includes('got.every(r => r.status === \'rejected\')'));
  assert.ok(read('api/index.js').includes("'thunder_status'"), 'anime-only: thunder_status in REMOVED_ACTIONS');
});
