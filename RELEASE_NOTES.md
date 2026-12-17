# AniStreamTV — v1.20.3

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.3
- **Extension catalog (`extensions.json`)**: a JSON list of sources that actually work, served with the app.
- **Switch each source on individually**: Settings → Extra sources → Site extensions (JSON) lists every catalog source (AnimeX, AnimeYubi, EsHentai, Hentaila) and you turn on only the ones you want. Nothing is enabled by default.
- **Provider extensions**: an entry with `"type": "provider"` uses the same server engine as the built-in AnimeX / AnimeYubi (no HTML scraping, real HLS from MegaPlay / Zoko).
- **EsHentai and Hentaila** are 18+ site entries; they need the 18+ setting on, and still work through Player Logic decoding.
- Paste your own JSON or an `https://` link to add more extensions; remove them there too.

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
