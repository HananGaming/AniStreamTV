'use strict';
// JSON site extensions: search + CSS selectors, importer, 18+ gate, and a site with its own AJAX player step.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const sites = require('../lib/sites');
const lite = require('../lib/lite');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const example = {
  name: 'My Site', baseUrl: 'https://your-site.com',
  searchUrl: 'https://your-site.com/search?q={query}&page={page}',
  resultSelector: '.card', titleSelector: '.title', mediaSelector: 'video source, video, iframe'
};

test('extension config: the example JSON is accepted; private hosts and bad selectors are refused', () => {
  const s = sites.normalizeSite(example);
  assert.ok(s && s.name === 'My Site');
  assert.strictEqual(sites.normalizeSite(Object.assign({}, example, { baseUrl: 'http://127.0.0.1:9000' })), null);
  assert.strictEqual(sites.normalizeSite(Object.assign({}, example, { searchUrl: 'https://x.example/no-query-here' })), null);
  assert.strictEqual(sites.normalizeSite(Object.assign({}, example, { resultSelector: '' })), null);
});

test('importer: CloudStream .cs3 plugins are refused with a clear reason, JSON configs pass', async () => {
  const cs = await sites.importInput({ json: JSON.stringify([{ name: 'X', url: 'https://x.example/X.cs3' }]) }).catch(e => e);
  assert.match(cs.message, /CloudStream 3 .cs3 extensions are compiled Android plugins/i);
  const repo = await sites.importInput({ json: JSON.stringify({ name: 'Repo', pluginLists: ['https://x.example/plugins.json'] }) }).catch(e => e);
  assert.match(repo.message, /CloudStream 3 .cs3/);
  const ok = await sites.importInput({ json: JSON.stringify(example) });
  assert.strictEqual(ok.length, 1); assert.strictEqual(ok[0].name, 'My Site');
});

test('site playback: search result, title match, episode URL, media selector and the site player step produce streams', async () => {
  process.env.ALLOW_PRIVATE_ADDONS = '1';
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (/\/search/.test(req.url)) {
      return res.end('<div class="card"><a href="/show/elf-hime-nina"><span class="title">Elf Hime Nina</span></a></div><div class="card"><a href="/show/other"><span class="title">Other Show</span></a></div>');
    }
    if (/\/show\/elf-hime-nina/.test(req.url)) {
      return res.end('<div data-post-id="77" class="player"></div>');
    }
    if (/\/ajax/.test(req.url)) {
      return res.end(JSON.stringify(['<iframe src="/embed/1"></iframe>']));
    }
    if (/\/embed\/1/.test(req.url)) {
      return res.end('<script>jwplayer("x").setup({sources:[{file:"https:\\/\\/cdn.example\\/elf.m3u8"}]});</script>');
    }
    res.statusCode = 404; res.end('no');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const site = Object.assign({}, example, {
    name: 'Local', baseUrl: base, searchUrl: base + '/search?q={query}&page={page}',
    resultSelector: '.card', titleSelector: '.title', mediaSelector: 'iframe',
    episodeUrl: base + '/show/{slug}', adult: true,
    player: { url: base + '/ajax', method: 'POST', body: 'id={postId}&s={server}', servers: [1], postIdRegex: 'data-post-id="(\\d+)"', jsonArray: true }
  });
  try {
    const r = await lite.sources({ id: 'not-an-imdb-id', title: 'Elf Hime Nina', type: 'series', s: '1', e: '1', sites: JSON.stringify([site]) }, { verify: async c => c });
    assert.strictEqual(r.direct.url, 'https://cdn.example/elf.m3u8');
    assert.ok(r.list.some(x => x.addon === 'Local'));
    assert.ok(r.perAddon.some(x => x.name === 'Local' && x.n === 1));
  } finally { delete process.env.ALLOW_PRIVATE_ADDONS; srv.close(); }
});

test('UI: site extensions are added in Settings, gated 18+, and used by the player source', () => {
  const m = read('public/main.js'), c = read('public/styles.css');
  assert.ok(m.includes("store.get('ea_adult_src', false)") && /\[\'ea_adult_src\', '18\+ site extensions'/.test(m));
  assert.ok(!/Hentaisea|hentaisea/i.test(m) && !/Hentaisea|hentaisea/i.test(read('public/extensions.json')), 'Hentaisea is not bundled');
  assert.ok(m.includes("case 'site_import'") || read('api/index.js').includes("case 'site_import'"));
  assert.ok(m.includes("action: 'addon_sources'") && m.includes('sites: oneSite ? JSON.stringify([oneSite]) : pick ? \'\' : sitesParam()'));
  assert.ok(m.includes('function siteList()') && m.includes("'Site extensions (JSON)'"));
  assert.ok(m.includes('function siteOn(') && m.includes('function setSiteOn(') && m.includes('ea_site_on'), 'sources are switched on one by one');
  assert.ok(m.includes("id: 'anikage'") && m.includes("id: 'animegg'") && m.includes("id: 'hianime'"), 'anikage, animegg and hianime are switchable catalog entries');
  assert.ok(read('public/extensions.json').includes('"type": "provider"') && !/Hentaisea|hentaisea/i.test(read('public/extensions.json')));
  const ext = JSON.parse(read('public/extensions.json'));
  assert.ok(!ext.some(x => ['animex', 'animeyubi', 'anikoto', 'aniwaves'].includes(x.id)), 'built-in sources are one switch, not separate catalog entries');
  const an = JSON.parse(read('public/extensions/anime.json'));
  assert.ok(an.length >= 4 && an.every(x => x.type === 'provider' && x.provider), 'one json with several anime providers');
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'public', 'extensions', 'hentaisea.json')), 'Hentaisea is not a bundled extension');
  assert.ok(an.some(x => x.provider === 'anikage') && an.some(x => x.provider === 'animegg') && an.some(x => x.provider === 'hianime') && an.some(x => x.provider === 'hstream') && an.some(x => x.provider === 'hentaihaven'), 'anikage, animegg and hianime are in the anime json');
  const api = read('api/index.js');
  for (const p of ['viaAnikage', 'viaHianime', 'viaHstream', 'viaHentaihaven']) assert.ok(api.includes('async function ' + p), p);
  assert.match(read('lib/sites.js'), /episodeSelector/);
  assert.ok(m.includes('site_import') && m.includes('CloudStream .cs3 plugins cannot run in this app'));
  assert.ok(c.includes('textarea#xUrl'));
});
