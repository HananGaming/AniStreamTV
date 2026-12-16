// Shared playback interface for the custom player (player.js). Engines register here and expose one
// control surface, so the UI never chooses a platform itself:
//   - html5  (Android WebView + browsers): native <video>, HLS through hls.js or the platform's own HLS
//   - avplay (Samsung Tizen): registered by avp.js; AVPlay draws behind the page and keeps <video> in sync
(function () {
  'use strict';
  var registry = [], adapters = {};

  function extend(a, b) { for (var k in b) if (Object.prototype.hasOwnProperty.call(b, k)) a[k] = b[k]; return a; }
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }

  // The <video> control methods both engines share (avp.js keeps the element's API in sync with AVPlay).
  function videoControls(v) {
    return {
      play: function () { try { return v.play(); } catch (e) { return null; } },
      pause: function () { try { v.pause(); } catch (e) { /* ignore */ } },
      seekTo: function (t) {
        var d = num(v.duration, 0); t = num(t, 0);
        if (d && t > d) t = d;
        if (t < 0) t = 0;
        try { v.currentTime = t; } catch (e) { /* ignore */ }
      },
      seekBy: function (s) { this.seekTo(num(v.currentTime, 0) + num(s, 0)); },
      time: function () { return num(v.currentTime, 0); },
      duration: function () { return num(v.duration, 0); },
      paused: function () { return !!v.paused; },
      bufferedEnd: function () {
        try { var b = v.buffered; if (b && b.length) return num(b.end(b.length - 1), 0); } catch (e) { /* ignore */ }
        return 0;
      },
      getVolume: function () { return num(v.volume, 1); },
      setVolume: function (x) { try { v.volume = Math.max(0, Math.min(1, num(x, 1))); } catch (e) { /* ignore */ } },
      getMuted: function () { return !!v.muted; },
      setMuted: function (m) { try { v.muted = !!m; } catch (e) { /* ignore */ } },
      getRate: function () { return num(v.playbackRate, 1); },
      setRate: function (r) { try { v.playbackRate = r; } catch (e) { /* ignore */ } },
      pipSupported: function () { return !!(document.pictureInPictureEnabled || v.webkitSetPresentationMode); },
      pip: function () {
        if (document.pictureInPictureElement && document.exitPictureInPicture) { document.exitPictureInPicture(); return; }
        if (v.requestPictureInPicture) { var p = v.requestPictureInPicture(); if (p && p.catch) p.catch(function () {}); return; }
        if (v.webkitSetPresentationMode) v.webkitSetPresentationMode(v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
      }
    };
  }

  function html5Engine(v) {
    var base = videoControls(v);
    base.name = 'html5';
    base.label = 'HTML5';
    base.capabilities = function () {
      var hls = !!(window.Hls && window.Hls.isSupported());
      var nativeHls = !!(v.canPlayType && v.canPlayType('application/vnd.apple.mpegurl'));
      return {
        engine: 'html5', label: hls ? 'HTML5 · HLS' : (nativeHls ? 'HTML5 · native HLS' : 'HTML5'),
        pip: base.pipSupported(), airplay: !!window.WebKitPlaybackTargetAvailabilityEvent,
        volume: true, rate: true, seek: true, hls: hls, nativeHls: nativeHls
      };
    };
    base.load = function (src, opts) {
      opts = opts || {};
      var isHls = src.type === 'hls' || /m3u8/i.test(src.url || '');
      if (isHls && !src.nativeHls && window.Hls && window.Hls.isSupported()) {
        var h = opts.makeHls ? opts.makeHls() : new window.Hls();
        if (opts.onFatal) h.on(window.Hls.Events.ERROR, function (_, e) { if (e && e.fatal) opts.onFatal(e); });
        h.loadSource(src.url);
        h.attachMedia(v);
        return h;
      }
      v.src = src.url;
      return null;
    };
    return base;
  }

  function register(name, priority, available, make) {
    for (var i = 0; i < registry.length; i++) if (registry[i].name === name) { registry.splice(i, 1); break; }
    registry.push({ name: name, priority: priority, available: available, make: make });
    registry.sort(function (a, b) { return b.priority - a.priority; });
    delete adapters[name];
  }

  function current(v) {
    if (!v) return null;
    for (var i = 0; i < registry.length; i++) {
      var e = registry[i];
      if (!e.available || e.available(v)) {
        if (!adapters[e.name]) adapters[e.name] = e.make(v);
        return adapters[e.name];
      }
    }
    return null;
  }

  register('html5', 0, function () { return true; }, html5Engine);   // fallback when no native engine is available

  window.AniPlayerEngine = {
    register: register, current: current, videoControls: videoControls, extend: extend,
    names: function () { var out = [], i; for (i = 0; i < registry.length; i++) out.push(registry[i].name); return out; }
  };
}());
