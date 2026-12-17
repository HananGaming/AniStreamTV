# AniStreamTV — v1.20.4

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.4
- **Other sources**: the extension catalog now has **AnimeGG** and **KickAssAnime** (English anime, HLS/MP4) and **Hentaisea** (English subtitles, 18+) instead of the Spanish-subtitle sites.
- **Separate JSON files**: `public/extensions/animegg.json`, `kaa.json`, `hentaisea.json`; add any one by pasting it or its `https://…/extensions/<name>.json` link.
- **New provider engines**: `animegg` and `kaa` entries with `"type": "provider"` run server-side in `api/index.js`, so they also work as a Source option.
- Still switchable one by one in Settings → Extra sources → Site extensions (JSON); nothing on by default.

## What was new in v1.20.0
- **Stremio / Nuvio / debrid source**: pick **Stremio / Nuvio / sites & debrid** under Settings → Anime source or in the player Source menu. All enabled Stremio and Nuvio add-ons are asked, and torrents use your debrid account or the built-in P2P engine.
- **Sources sheet for anime**: open it from the player Source page to pick any stream found by your add-ons or site extensions.
- **JSON site extensions**: add non-Stremio sites with a small JSON config. Add one under Settings → Extra sources → Site extensions (JSON).
- **18+ site extensions**: a separate setting, off by default.
- **CloudStream 3**: `.cs3` extensions and `repo.json` / `plugins.json` repositories are compiled Android plugins and cannot run in this web app. Importing them shows a clear message.
- **Relay fallback**: direct add-on and site streams retry through the server relay if the browser blocks them with CORS.

## Honest limits
- Not tested on a physical Samsung TV or Android device; tested with the automated suite and the Tizen 4 compatibility check.
- Site extensions depend on each site's HTML structure; a site redesign can break its selectors.
- Hanime.tv is not included because its player needs a signed handshake and its API blocks the server.
- The website needs a Cloudflare Worker deploy (`npx wrangler deploy`) for server-side changes.

## Previous release
See the GitHub releases page for v1.20.2 and older notes.
