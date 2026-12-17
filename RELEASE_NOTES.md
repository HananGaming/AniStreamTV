# AniStreamTV — v1.20.5

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.5
- **Anikage** provider (English anime, HLS + English soft-subs), **Hstream** provider (18+, MP4 720p + English VTT), **HentaiHaven** provider (18+, HLS).
- **Haho.moe** JSON site extension (18+, follows the embed to a direct MP4).
- **One JSON for many anime providers**: `public/extensions/anime.json` (AnimeX, AnimeYubi, AniKoto, AniWaves, AnimeGG, KickAssAnime, Anikage, Hstream, HentaiHaven); 18+ site entries in their own files (`hentaisea.json`, `hentaimama.json`, `haho.json`).
- **Every source is its own entry**: the Source row lists each add-on and each site extension separately (no more merged "Your sources"); picking one asks only that source.
- **Hentaimama**: search -> series -> episode -> AJAX player contents -> follows the `?dt_embed=hls` iframe to the stream.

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
