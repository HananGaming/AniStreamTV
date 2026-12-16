# AniStreamTV — v1.19.0

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.19.0
- **New custom anime player**: charcoal background, violet accents, clean typography and large TV-friendly controls. The browser's default video controls are never shown.
- **New progress bar**: buffered track, played gradient, scrub knob, hover time preview and drag-to-seek on desktop and touch.
- **Mobile layout**: two compact control rows with 44px touch targets, no overflow on phone widths, double-tap left/right to seek 10 seconds, and touch-friendly settings sheets.
- **Shared player engines**: `player-engine.js` gives HTML5/HLS (Android + browsers) and Samsung AVPlay (Tizen) one control interface. AVPlay reports its own capabilities, so picture-in-picture and AirPlay stay hidden and volume/mute stay on the TV remote.
- **Settings split into separate buttons**:
  - **Quality** (`480p` / `Auto`): quality, audio and speed.
  - **Subtitles** (CC): enable/disable, language, subtitle file, sync and position.
  - **Source**: pick the anime source without opening the quality or subtitle panels.
- **Player polish**: paused play indicator, restyled Skip Intro button, restyled settings panel, volume slider on HTML5, no native long-press/context menu on the video.
- **Fixes carried into this release**: Android `MainActivity` semicolon fix so the APK compiles; APK build asserts the current `main.js` header.

## Honest limits
- Tested in the browser at phone and desktop sizes, with automated tests and the Tizen 4 compatibility check. Not tested on a physical Samsung TV or Android device.
- AVPlay's volume and mute are controlled by the TV remote, not by on-screen controls.

## Previous release
See the GitHub releases page for v1.18.0 and older notes.
