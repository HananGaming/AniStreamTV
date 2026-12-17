# AniStreamTV — v1.20.2

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.2
- **New app icon and logo**: the AniStreamTV mark on a dark violet tile, used for the Android launcher (all densities), the Android TV banner, the Samsung Tizen icon, the website favicon and the share image.
- Everything from v1.20.1: **EsHentai** and **Hentaila** as 18+ site extensions, Player Logic stream decoding, site stream playback when add-ons have no IMDb id.

## What was new in v1.20.0
- **Stremio / Nuvio / debrid source**: pick **Stremio / Nuvio / sites & debrid** under Settings → Anime source or in the player Source menu. All enabled Stremio and Nuvio add-ons are asked, and torrents use your debrid account or the built-in P2P engine.
- **Sources sheet for anime**: open it from the player Source page to pick any stream found by your add-ons or site extensions.
- **JSON site extensions**: add non-Stremio sites with a small JSON config (`name`, `baseUrl`, `searchUrl`, `resultSelector`, `titleSelector`, `mediaSelector`, plus optional `episodeUrl`, `player` request step, `headers`, `adult`). Add one under Settings → Extra sources → Site extensions (JSON), by pasting JSON or an `https://` URL.
- **18+ site extensions**: a separate setting, off by default. Turn on Settings → Interface & playback → 18+ site extensions to use them.
- **CloudStream 3**: `.cs3` extensions and `repo.json` / `plugins.json` repositories are compiled Android plugins and cannot run in this web app. Importing them shows a clear message. Use the JSON site extension format instead.
- **Relay fallback**: direct add-on and site streams retry through the server relay if the browser blocks them with CORS.

## Honest limits
- Not tested on a physical Samsung TV or Android device; tested with the automated suite and the Tizen 4 compatibility check.
- Site extensions depend on each site's HTML structure; a site redesign can break its selectors.
- Hanime.tv is not preinstalled because its player needs a signed handshake. The 18+ toggle is a setting, not age verification.
- The website needs a Cloudflare Worker deploy (`npx wrangler deploy`) for server-side changes.

## Previous release
See the GitHub releases page for v1.20.1 and older notes.
