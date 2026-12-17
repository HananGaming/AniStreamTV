# AniStreamTV — v1.20.1

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.1
- **18+ sources fixed**: Hentaimama blocks the server with Cloudflare 403, so the preinstalled 18+ site extensions are now **EsHentai** and **Hentaila**, which answer from the server and play.
- **Player Logic sites**: EsHentai, Hentaila and other Player Logic sites decode their stream directly (the obfuscated `x-secure-token` plus the API request) and return the real HLS link.
- **Add-on error fixed**: when your add-ons have no IMDb id but a site extension gives a stream, the site stream now plays instead of showing "Add-ons need an IMDb id".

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
See the GitHub releases page for v1.20.0 and older notes.
