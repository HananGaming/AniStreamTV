// Custom player UI layer shared by every playback engine (HTML5/HLS, Android WebView, Samsung AVPlay).
// main.js keeps the stream, menus, remote keys and skip logic; this adds the touch/desktop controls,
// draggable seek bar, volume slider, engine capability handling and the paused/busy HUD state.
(function () {
  'use strict';
  var player = document.getElementById('player'), video = document.getElementById('video');
  if (!player || !video) return;

  function $(id) { return document.getElementById(id); }
  function now() { return new Date().getTime(); }
  function add(el, ev, fn, opt) { if (el && el.addEventListener) el.addEventListener(ev, fn, opt || false); }
  function hasClass(el, c) { return !!el && (' ' + el.className + ' ').indexOf(' ' + c + ' ') > -1; }
  function setClass(el, c, on) {
    if (!el) return;
    if (on) { if (!hasClass(el, c)) el.className = (el.className ? el.className + ' ' : '') + c; }
    else if (hasClass(el, c)) el.className = (' ' + el.className + ' ').replace(new RegExp('\\s+' + c + '(?=\\s)', 'g'), ' ').replace(/^\s+|\s+$/g, '');
  }
  function fmt(t) {
    if (!isFinite(t)) t = 0; t = Math.floor(t);
    var h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function engine() { return window.AniPlayerEngine ? window.AniPlayerEngine.current(video) : null; }
  function caps() {
    var e = engine();
    return e ? e.capabilities() : { engine: 'html5', label: 'HTML5', pip: !!(document.pictureInPictureEnabled || video.webkitSetPresentationMode), airplay: !!window.WebKitPlaybackTargetAvailabilityEvent, volume: true };
  }

  var hud = $('phud'), seek = $('seek'), scrub = $('seekScrub'), tip = $('seekTip');
  var spin = $('spinner'), msg = $('pMsg'), vol = $('pVol'), tapFx = $('pTapFx'), tapTxt = $('pTapFxT');
  var menuBtn = document.querySelector('[data-act="menu"]'), qualityTag = $('pQualityTag'), engineTag = $('pEngineTag');
  var toggleBtn = document.querySelector('[data-act="toggle"]');
  var reduction = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---------- engine + meta ----------
  function syncEngine() {
    var c = caps();
    player.setAttribute('data-engine', c.engine);
    if (engineTag) engineTag.textContent = c.label || c.engine;
    var pb = document.querySelector('[data-act="pip"]'); if (pb) pb.style.display = c.pip ? '' : 'none';
    var ap = document.querySelector('[data-act="airplay"]'); if (ap) ap.style.display = c.airplay ? '' : 'none';
  }
  function syncQuality() {
    if (!qualityTag || !menuBtn) return;
    var t = (menuBtn.textContent || '').replace(/^\s+|\s+$/g, '');
    if (t) qualityTag.textContent = t;
  }
  function busy() {
    return (spin && hasClass(spin, 'on')) || !!(msg && msg.textContent && msg.textContent.replace(/\s+/g, ''));
  }
  function syncState() {
    var paused = !!video.paused;
    setClass(player, 'is-paused', paused);
    setClass(player, 'p-busy', busy());
    if (toggleBtn) toggleBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }
  function syncVolume() {
    if (!vol) return;
    var e = engine(), muted = e ? e.getMuted() : video.muted, v = e ? e.getVolume() : video.volume;
    var n = Math.round((muted ? 0 : (isFinite(v) ? v : 1)) * 100);
    if (document.activeElement !== vol) vol.value = n;
    vol.setAttribute('aria-valuenow', String(n));
    vol.style.opacity = muted ? '.55' : '1';
  }
  function syncBuffer() {
    if (!seek || !video.duration) return;
    var e = engine(), end = e ? e.bufferedEnd() : 0, buf = $('seekBuf');
    if (end > 0 && buf) buf.style.width = Math.min(100, end / video.duration * 100) + '%';
  }
  function syncAria() {
    if (!seek) return;
    var d = video.duration || 0, t = video.currentTime || 0;
    seek.setAttribute('aria-valuemax', String(Math.round(d)));
    if (!drag) {
      seek.setAttribute('aria-valuenow', String(Math.round(t)));
      seek.setAttribute('aria-valuetext', fmt(t) + ' / ' + fmt(d));
    }
  }
  function refreshAll() { syncEngine(); syncQuality(); syncState(); syncVolume(); syncBuffer(); syncAria(); }

  // ---------- volume slider (HTML5 / HLS; AVPlay uses the TV remote and hides it) ----------
  add(vol, 'input', function () {
    var e = engine(); if (!e) return;
    var n = Math.max(0, Math.min(100, +vol.value || 0));
    e.setMuted(false); e.setVolume(n / 100);
    if (window.EA && EA.player) EA.player.refresh();
    syncVolume();
  });
  add(vol, 'change', syncVolume);
  add(video, 'volumechange', function () { syncVolume(); });

  // ---------- seek bar: click, drag to preview, release to seek; touch too ----------
  var drag = false, dragPct = 0;
  function pctAt(x) {
    var r = seek.getBoundingClientRect();
    return r.width ? Math.max(0, Math.min(1, (x - r.left) / r.width)) : 0;
  }
  function preview(pct, hideTip) {
    var e = engine(), d = (e ? e.duration() : video.duration) || 0;
    if (durationOf() && tip) {
      tip.textContent = fmt(pct * d);
      tip.style.left = (Math.max(.045, Math.min(.955, pct)) * 100) + '%';
      tip.className = hideTip ? 'hidden' : '';
    }
    if (scrub) scrub.style.width = (pct * 100) + '%';
    if (seek) {
      seek.setAttribute('aria-valuenow', String(Math.round(pct * d)));
      seek.setAttribute('aria-valuetext', fmt(pct * d));
    }
  }
  function durationOf() { var e = engine(); return (e ? e.duration() : video.duration) || 0; }
  function applySeek(pct) {
    var d = durationOf(); if (!d) return;
    var e = engine(), t = pct * d;
    if (e) e.seekTo(t); else video.currentTime = t;
    if (window.EA && EA.player) EA.player.refresh();
  }
  function startDrag(x) {
    if (!durationOf()) return false;
    drag = true; dragPct = pctAt(x); setClass(seek, 'drag', true); preview(dragPct, false); return true;
  }
  function moveDrag(x) { if (!drag) return; dragPct = pctAt(x); preview(dragPct, false); }
  function endDrag(apply) {
    if (!drag) return;
    drag = false; setClass(seek, 'drag', false);
    if (apply) applySeek(dragPct);
    preview(dragPct, true);
  }
  add(seek, 'mousedown', function (e) {
    if (e.button != null && e.button !== 0) return;
    if (!startDrag(e.clientX)) return;
    if (e.preventDefault) e.preventDefault();
  });
  add(document, 'mousemove', function (e) { if (drag) moveDrag(e.clientX); });
  add(document, 'mouseup', function () { endDrag(true); });
  add(seek, 'touchstart', function (e) {
    if (!e.touches || !e.touches.length) return;
    if (startDrag(e.touches[0].clientX) && e.preventDefault) e.preventDefault();
  }, { passive: false });
  add(seek, 'touchmove', function (e) {
    if (!drag || !e.touches || !e.touches.length) return;
    moveDrag(e.touches[0].clientX); if (e.preventDefault) e.preventDefault();
  }, { passive: false });
  add(seek, 'touchend', function (e) { if (drag) { if (e.preventDefault) e.preventDefault(); endDrag(true); } }, { passive: false });
  add(seek, 'touchcancel', function () { endDrag(false); });

  // ---------- touch: single tap play/pause, double tap left/right = -10 / +10 s ----------
  var lastTouch = 0, lastTap = 0, lastSide = 0, tapTimer = null, fxTimer = null;
  add(player, 'touchstart', function () { lastTouch = now(); }, true);
  function showTap(side) {
    if (!tapFx) return;
    if (tapTxt) tapTxt.textContent = (side < 0 ? '−' : '+') + '10s';
    tapFx.style.left = side < 0 ? '24%' : '76%';
    tapFx.className = 'show';
    clearTimeout(fxTimer);
    fxTimer = setTimeout(function () { if (tapFx) tapFx.className = 'hidden'; }, reduction ? 800 : 620);
  }
  add(player, 'click', function (e) {
    if (e.target !== video) return;
    if (now() - lastTouch > 900) return;                                   // real mouse click: main.js already handles it
    if (!hasClass($('pmenu'), 'hidden')) return;                           // let main.js close an open settings sheet
    if (e.preventDefault) e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
    var r = video.getBoundingClientRect(), x = e.clientX - r.left, w = r.width || 1;
    var side = x < w * 0.38 ? -1 : x > w * 0.62 ? 1 : 0;
    var t = now();
    if (side && t - lastTap < 340 && side === lastSide) {
      clearTimeout(tapTimer); lastTap = 0;
      if (window.EA && EA.player) EA.player.seekBy(side * 10);
      showTap(side);
      return;
    }
    lastTap = t; lastSide = side;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(function () { if (window.EA && EA.player) EA.player.toggle(); }, 250);
  }, true);

  // ---------- no native menu / long-press menu on the video ----------
  add(player, 'contextmenu', function (e) { if (e.preventDefault) e.preventDefault(); });

  // ---------- keep the HUD in step with the video and the active engine ----------
  ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'loadedmetadata', 'durationchange', 'error', 'ratechange', 'canplay'].forEach(function (ev) {
    add(video, ev, function () {
      syncState();
      if (ev === 'loadedmetadata' || ev === 'playing' || ev === 'durationchange') { syncEngine(); syncAria(); syncBuffer(); }
      if (ev === 'ended') syncBuffer();
    });
  });
  add(video, 'timeupdate', function () {
    syncAria(); syncBuffer(); syncState();
  });
  add(video, 'progress', syncBuffer);

  function observe(el, opts, fn) { if (el && window.MutationObserver) new MutationObserver(fn).observe(el, opts); }
  var lastHidden = hasClass(player, 'hidden');
  observe(spin, { attributes: true, attributeFilter: ['class'] }, function () { syncState(); });
  observe(msg, { childList: true, characterData: true, subtree: true }, function () { syncState(); });
  observe(player, { attributes: true, attributeFilter: ['class'] }, function () {
    var hid = hasClass(player, 'hidden');
    if (hid !== lastHidden) { lastHidden = hid; if (!hid) refreshAll(); }
    syncState();
  });
  if (menuBtn) observe(menuBtn, { childList: true, characterData: true, subtree: true }, syncQuality);

  refreshAll();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshAll(); });
}());
