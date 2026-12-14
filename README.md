# AniStreamTV — anime-only app for Samsung, Android TV, Fire TV and browsers

[![Latest release](https://img.shields.io/github/v/release/HananGaming/AniStreamTV?label=release&color=ff3d7f)](https://github.com/HananGaming/AniStreamTV/releases/latest)
[![Last commit](https://img.shields.io/github/last-commit/HananGaming/AniStreamTV?color=555)](https://github.com/HananGaming/AniStreamTV/commits/main)

AniStreamTV is a fork of [AniUltimatium](https://github.com/AdvaithAvinash/AniUltimatium)
with everything except anime removed: no movies, no TV shows, no IPTV/live TV,
no live sports. Watch English sub & dub anime on Samsung Tizen (2017+),
Android TV, Fire TV and in any browser, with AniList sync.

> Fork credit: AniStreamTV is based on AniUltimatium by Advaith Avinash and
> contributors (MIT licence — see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md)).
> All remaining original-repo links in git history are theirs; this fork's
> code, releases and website are independent.

## Features

- Anime home (hero + shelves), search, Genres section, details, episode listings
- Player with quality/audio/subtitle/source picking, skip intro, resume
- Continue Watching, history, My List, anime Schedule (airing)
- AniList account linking by QR/code (see below), list/progress sync
- Profiles section with PIN lock, three looks (Classic / Modern / Cinematic)
- Remote/keyboard friendly; runs on old Tizen engines (Chromium 56+)

Removed in this fork: Movies, TV Shows, Live TV (IPTV/M3U/Xtream), Live
Sports, DreamStream, Direct streams, movie/TV add-ons and debrid sources.
Details: [docs/ANIME_ONLY.md](docs/ANIME_ONLY.md).

## AniList

Link from Settings → Account: the app shows a code, you sign in at
`<your site>/link.html` on your phone, lists and episode progress sync both
ways, and finished shows can auto-complete. One setup step for whoever hosts
it: register your own AniList API client with redirect URL
`https://<your domain>/link.html` and set `ANILIST_CLIENT_ID` (see
[docs/ANIME_ONLY.md](docs/ANIME_ONLY.md)). No client secret exists in this
OAuth flow and none is stored anywhere.

## Run it / deploy it

Local dev (app + API on http://localhost:3000):

```sh
npm install
npm start
```

Cloudflare Workers (frontend + API from one Worker named `anistreamtv`):

```sh
npm install
npx wrangler deploy
```

Set `ANILIST_CLIENT_ID` in `wrangler.jsonc` vars (or
`npx wrangler secret put ANILIST_CLIENT_ID`) before deploying if you want
AniList linking. Full instructions: [docs/ANIME_ONLY.md](docs/ANIME_ONLY.md).

Samsung Tizen package: `npm run build:wgt` → `AniStreamTV.wgt`.
Android TV/Fire TV: `python3 tools/build_apk.py` → `AniStreamTV.apk`
(see [docs/ANDROID.md](docs/ANDROID.md)).

On the TV, if you self-host, set Settings → Stream server to your
AniStreamTV Worker URL. The browser build needs nothing: it uses its own
origin.

## Tests

```sh
for f in tests/*.test.js; do node "$f"; done
python3 tools/check_compat.py
```

(`npm test` uses `node --test`, which breaks in some sandboxed Node wrappers.)

## Notes

- Sources: streams come from the bundled anime source aggregator raced
  through `lib/turbo.js`; `?action=debug` shows per-provider status. A
  future Miru-style JavaScript extension manager is documented, not built,
  in [docs/ANIME_ONLY.md](docs/ANIME_ONLY.md).
- Removed-feature files from the original app (`public/lite.html`,
  `lib/movies.js`, …) may still exist in the repo but are not loaded,
  linked, or routed to.
