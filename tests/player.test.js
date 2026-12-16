'use strict';
// Custom player: shared engine interface (HTML5 + Samsung AVPlay), three separate settings buttons,
// charcoal/violet HUD, touch controls and no native browser video controls.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('player markup: native controls stay off; quality, subtitles and source are three separate buttons', () => {
  const html = read('public/index.html');
  const videoTag = /<video id="video"[^>]*>/.exec(html)[0];
  assert.ok(!/\scontrols(?=[\s>])/i.test(videoTag), 'no native controls attribute');
  assert.match(html, /id="pBigPlay"/);
  assert.match(html, /id="seekTrack"/);
  assert.match(html, /id="pVol"/);
  assert.match(html, /id="pTapFx"/);
  assert.match(html, /id="pmenuTitle"/);
  assert.match(html, /data-act="menu"[^>]*aria-label="Video quality and audio"/);
  assert.match(html, /data-act="cc"[^>]*aria-label="Subtitles and language"/);
  assert.match(html, /data-act="srcmenu"[^>]*aria-label="Choose a source"/);
});

test('shared engine layer: HTML5 falls back for Android/browsers and AVPlay registers for Samsung Tizen', () => {
  const eng = read('public/player-engine.js'), avp = read('public/avp.js'), main = read('public/main.js'), start = read('public/start.js');
  assert.match(eng, /function videoControls\(v\)/);
  assert.match(eng, /function html5Engine\(v\)/);
  assert.match(eng, /register\('html5', 0/);
  assert.match(eng, /base\.capabilities = function/);
  assert.match(avp, /AniPlayerEngine\.register\('avplay', 10/);
  assert.match(avp, /engine: 'avplay'[^}]*pip: false, airplay: false, volume: false/);
  assert.match(main, /function eng\(\) \{ return window\.AniPlayerEngine/);
  assert.match(main, /state\.hls = e && e\.name === 'html5' \? e\.load\(/);
  assert.match(main, /if \(e && e\.name === 'avplay'\) e\.load/);
  assert.match(start, /'player-engine\.js', 'avp\.js'.*'main\.js', 'player\.js'/);
});

test('settings are split into quality/audio/speed, subtitles/language/file/sync/position and source panels', () => {
  const main = read('public/main.js');
  assert.match(main, /MENU_PAGES = \{ quality: \['quality', 'q', 'audio', 'speed'\], subs: \['subs', 'file', 'timer', 'sync', 'subpos', 'layers'\], source: \['sources', 'source'\] \}/);
  assert.match(main, /menu: function \(\) \{ toggleMenu\('quality'\); \}, cc: function \(\) \{ toggleMenu\('subs'\); \}, srcmenu: function \(\) \{ toggleMenu\('source'\); \}/);
  assert.match(main, /else if \(k === 83\) openMenu\('source'\)/);
  assert.match(main, /function menuRows\(\) \{[\s\S]*MENU_PAGES\[state\.menuPage\][\s\S]*rows\.filter/);
});

test('player UI: charcoal/violet HUD, mobile two-row controls, drag seek, double-tap seek and volume slider', () => {
  const css = read('public/styles.css'), js = read('public/player.js');
  assert.match(css, /Custom Anime Player: charcoal \+ violet/);
  assert.match(css, /#phud \.pbtn\{/);
  assert.match(css, /@media \(max-width:700px\)\{[\s\S]*#phud \.pctrl\{flex-wrap:wrap/);
  assert.match(css, /#player\[data-kind="anime"\] #phud \[data-act="sources"\]\{display:none\}/);
  assert.match(js, /add\(seek, 'mousedown'/);
  assert.match(js, /add\(seek, 'touchstart'/);
  assert.match(js, /showTap\(side\)/);
  assert.match(js, /add\(vol, 'input'/);
  assert.match(js, /add\(player, 'contextmenu'/);
  assert.match(js, /EA\.player\.seekBy\(side \* 10\)/);
});
