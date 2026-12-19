# AniStreamTV — v1.20.10

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.10
- **One built-in sources switch**: AnimeX, AniKoto, AnimeYubi and AniWaves are no longer separate extension entries. Switching off **Built-in anime sources** disables the server's built-in providers too.
- **Torrentio removed** from the preinstalled add-ons. **TorrentClaw** is preinstalled instead and is queried with `anilist:<id>` directly, without needing an IMDb id.
- Existing custom add-ons still use IMDb/Kitsu ids; TorrentClaw falls back to AniList ids when no IMDb id is found.

# AniStreamTV — v1.20.9

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.9
- **HiAnime** provider added, with sub and dub HLS streams and English subtitles.
- **Anikage**, **AnimeGG** and **HiAnime** are switchable extension entries in Settings → Extra sources.
- **Anikage HLS fix**: extensionless HLS endpoints are now reported as HLS instead of MP4, so they play in the player.
- **Hentaimama** finds long titles again by retrying the first few words when the full search returns nothing.
- **Hentaisea** is removed from the bundled catalog.
- **Hstream** is unchanged.

## Honest limits
- AnimePahe is still behind Cloudflare and answers 403 from datacenter servers; it works only when the connection passes the challenge.
- Site extensions depend on each site's HTML structure; a site redesign can break its selectors.

# AniStreamTV — v1.20.8

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.8
- **AniList linking works out of the box**: the Worker now ships with the project's AniList API client ID (`60091`), so Link AniList no longer answers "AniList is not set up on this server yet".
- **QR code on the TV Account page**: the QR for `link.html?code=...` is drawn again (the helper moved to `main.js` after `live.js` stopped loading in the anime-only build).

# AniStreamTV — v1.20.7

Files: **`AniStreamTV.wgt`** (Samsung Tizen), **`AniStreamTVLite.wgt`** (Samsung Lite) and **`AniStreamTV.apk`** (Android TV / Fire TV / Android 5+).
Redeploy the Cloudflare Worker (`npx wrangler deploy`) to update the website; the `.wgt` and `.apk` already carry these changes.

## What is new in v1.20.7
- **AnimePahe** provider added (`/api?m=search` -> release list -> `/play/` -> kwik stream, Dean Edwards unpack). Note: animepahe sits behind Cloudflare; it answers 403 from datacenter servers/Workers, so it works only when your own connection passes the challenge.
- **Hstream search fixed**: it now uses its Livewire form (`live-search`), so titles like *Hitozuma Life: One Time Gal* resolve to the right episodes.
- **Add-ons without an IMDb id**: the server now looks up an IMDb id by title name (Cinemeta search, then Kitsu `kitsu:<id>`), so Torrentio and other Stremio add-ons can be asked for anime with no IMDb entry instead of failing with "No IMDb id is known".
- **Hentaimama search fix**: titles with a colon ("Title: Subtitle") and punctuation are retried as plain words; also post-id read from `data-post`.
- Hentaimama and site extensions no longer depend on an IMDb id at all.

## What is new in v1.20.6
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
