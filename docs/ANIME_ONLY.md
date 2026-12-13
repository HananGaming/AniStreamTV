# AniStreamTV — anime-only transformation

Fork of AniStreamTV with movies, TV shows, IPTV/live TV, live sports and
DreamStream removed. Same architecture, same UI, same backend handler.

## Original architecture (preserved)

- `public/` — static single-page app. `index.html` loads `start.js`, which
  loads the app scripts in order (`avp.js`, `iq.js`, `qr.js`, `main.js`,
  `feed.js`, `sponsor.js`). `main.js` holds the UI, player, AniList sync.
- `worker/index.js` — Cloudflare Worker: intercepts `/api`, runs the same
  handler as Vercel/local via a req/res shim, everything else from the
  `ASSETS` binding (`./public`). `worker/pairbox.mjs` Durable Object is the
  store for accounts/pairing/AniList-link codes; KV is legacy read-once.
- `api/index.js` — the `/api?action=...` handler. Anime metadata: AniList
  GraphQL. Anime streams: the bundled `all-api` (Anivexa) aggregator plus
  direct providers, raced through `lib/turbo.js`. Subtitles via `lib/subs.js`.
- `server/local.js` — same handler over a local HTTP server for development.
- `wrangler.jsonc` — Worker config (assets, Durable Object, KV, vars).

## Removed

- Navigation/tabs: Movies, TV Shows, Live TV (IPTV), Sports, DreamStream,
  Direct stream (`public/index.html` buttons + views; `main.js` `showTab`
  redirects any of those tabs to Anime).
- Scripts no longer loaded by `start.js`: `iptv.js`, `live.js`,
  `matchora.js`, `providers.js`, `sports.js`, `dream.js`. The files remain
  in `public/` (not loaded, not linked) so this change stays small; delete
  them in a follow-up if desired.
- Settings: movie/TV quality, "ad-free sources first", custom movie player,
  Extra sources pane (add-ons, debrid, P2P server), category toggles for the
  removed tabs. Start-on now only offers Anime.
- API actions removed (answer `410 Gone`): `movies_home`, `movies_search`,
  `title_extra`, `tv_meta`, `lite_sources`, `movie_sources`, `debrid_check`,
  `sports_sources`, `sportsrc`, `thunder_status`, `addon_check`,
  `pair_start`, `pair_poll`, `pair_put`. Their `lib/` modules
  (`movies.js`, `cinemeta.js`, `extras.js`, `addons.js`, `lite.js`,
  `sportsrc.js`, `sportsapi.js`, `debrid.js`) are no longer required by
  `api/index.js`; the files stay for reference/tests.
- `isVid()`/`isTv()` always return false, so every movie/TV branch in
  `main.js` (hero, artwork, player routing) is unreachable; anime paths are
  untouched.

Kept: anime home/search/details/episodes/player/subtitles, Schedule,
Continue Watching/history, My List, recommendations/genres (from the AniList
home rows), Gamehub, settings (look, subtitles, audio, rows, profiles),
hosted anime sources, and the full AniList integration below.

## AniList integration (unchanged flow)

Implicit-grant OAuth, no client secret anywhere (there is none in this flow):

1. TV/app calls `al_start` → Worker stores a 6-character code (10 min TTL)
   in the Durable Object and returns `{code, url: <site>/link.html}`.
2. The app shows that code + QR. On a phone/browser, `public/link.html`
   reads the AniList client id from `config` (`ANILIST_CLIENT_ID`), sends
   the user to `https://anilist.co/api/v2/oauth/authorize?client_id=...&response_type=token`,
   and on return posts `{code, token, expiresIn}` to `al_put`.
3. The app polls `al_poll`; the token is handed out exactly once, then
   cleared. Stored per-profile in `ea_anilist`.
4. GraphQL from the client: `Viewer{id name avatar}`, `MediaListCollection`
   (CURRENT/REPEATING) for the AniList rows, `SaveMediaListEntry` for
   status/progress (episode progress sync, auto-completion handled in
   `main.js`), `DeleteMediaListEntry` to remove.

One deployment requirement: the AniList client must be **yours**. Create one
at anilist.co/settings/developer with redirect URL
`https://<your AniStreamTV domain>/link.html` and set `ANILIST_CLIENT_ID`
in `wrangler.jsonc` vars or as a Worker secret. It is left empty in the repo
(the original site's client id redirects to the original site). With it
empty, `al_start` answers 501 and `link.html` explains the setup — nothing
else breaks.

## Cloudflare deployment (independent AniStreamTV Worker)

```sh
npm install
# 1. Create the AniList client (above) and put its id in wrangler.jsonc
#    vars.ANILIST_CLIENT_ID, or: npx wrangler secret put ANILIST_CLIENT_ID
# 2. Deploy (Worker name "anistreamtv" in wrangler.jsonc):
npx wrangler deploy
```

- Frontend and `/api` come from the same Worker (`run_worker_first`), so
  the app uses the same origin by default (`apiBase()` returns
  `location.origin`; `ANISTREAM_API_URL` is empty).
- No dependency on the original AniStreamTV Worker: the old
  `*.workers.dev` host was removed from `main.js`, `index.html`,
  `wrangler.jsonc` and `package.json`.
- CORS: the shipped app is same-origin, so no CORS is needed. If you serve
  the frontend from a different origin (e.g. a separate Pages project),
  point Settings → Stream server at the Worker URL instead.
- Caching: API responses set their own `Cache-Control`; static assets are
  served by the ASSETS binding.

Local dev: `npm start` (port 3000) serves the same app + API.

## Anime sources today; future Miru-style extensions (not implemented)

Today: `api/index.js` asks the bundled Anivexa aggregator (`all-api`) and
its providers for a stream given the AniList id/title/episode, races them
through `lib/turbo.js`, and returns `{url, type, subtitles}`; `?action=debug`
reports per-provider status. The Worker shims AniList `Media` lookups from
the `?am=` record the client sends, because AniList refuses Worker IPs.

A future Miru-compatible JavaScript extension manager (GitHub repo URLs)
would need, beyond today's `SOURCES` map: a sandboxed JS runtime per
extension (Worker isolate or client), a fetch bridge with the existing
proxy/CORS handling, manifest parsing, and the same result shape
(`{url, type, subtitles}`) so the player needs no changes. Not built here,
per Phase 5.

## Known limitations

- Removed feature files (`public/iptv.js`, `public/live.js`, …,
  `public/lite.html`, `lib/movies.js`, …) still exist in the repo but are
  not loaded, linked, or routed to. Delete in a follow-up cleanup.
- AniList linking works only after the deployer sets their own
  `ANILIST_CLIENT_ID` (see above) — by design, no secret/client of the
  original site is reused.
- Tizen `.wgt` builds (`npm run build:wgt`) still package `public/`; on
  `file://` the API base is relative, so the wgt needs Settings → Stream
  server pointed at the AniStreamTV Worker (as before with the old host).
- `npm test` uses `node --test`, which is broken in some sandboxed Node
  wrappers (`--heap-prof-interval`); run tests directly:
  `for f in tests/*.test.js; do node "$f"; done`.
