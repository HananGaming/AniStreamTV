# Site extensions (AniStreamTV)

Site extensions let you add a website that is not a Stremio / Nuvio add-on. They are plain JSON configs: no downloaded code is run.

## Add one

Settings → Extra sources → **Site extensions (JSON)** shows the catalog from `public/extensions.json`. Switch each source on or off there; extra sources are off until you switch them on. The built-in AnimeX, AniKoto, AnimeYubi and AniWaves sources are controlled by the single **Built-in anime sources** switch. Sources that are `type: "provider"` run the same server engine as the built-in sources.

Each catalog source is also available in `public/extensions/anime.json`, so you can add the whole list by pasting that file's contents or its `https://…/extensions/anime.json` link. Paste a config, a JSON list of configs, or an `https://` link to one. You can also clear your extensions there.

18+ extensions are off until **Settings → Interface & playback → 18+ site extensions** is on.

Provider extensions available: `hianime`, `animegg`, `kaa` (KickAssAnime), `anikage`, `animepahe`, `hstream`, `hentaihaven`.

## Config fields

Required:

- `name` — shown in the Sources list
- `baseUrl` — site root, e.g. `https://your-site.com`
- `searchUrl` — `{query}` and optional `{page}` placeholders
- `resultSelector` — CSS selector for each search result
- `titleSelector` — CSS selector for the title inside a result
- `mediaSelector` — CSS selector(s) for the video, source or iframe (comma separated)

Optional:

- `resultLinkSelector` — link selector inside a result (otherwise the title's link is used)
- `episodeUrl` — episode address template with `{slug}`, `{ep}`, `{url}`, `{base}`
- `followIframe` — follow iframe players for a direct `.m3u8` / `.mp4` (default `true`)
- `mediaRegex` — extra regular expression for a stream URL in the page
- `headers` — extra request headers, e.g. `{ "Referer": "https://site.example/" }`
- `adult` — `true` marks an 18+ source; it is only used when the 18+ setting is on
- `player` — for sites that load the player with their own request:
  - `url`, `method` (`GET` / `POST`), `body`
  - placeholders: `{postId}`, `{server}`, `{page}`
  - `servers` — list of server numbers to try
  - `postIdRegex` or `postIdSelector` — how to read the post id
  - `jsonArray` — the response is a JSON array of HTML pieces (default `true`)

Example:

```json
{
  "name": "My Site",
  "baseUrl": "https://your-site.com",
  "searchUrl": "https://your-site.com/search?q={query}&page={page}",
  "resultSelector": ".card",
  "titleSelector": ".title",
  "mediaSelector": "video source, video, iframe"
}
```

## CloudStream 3

CloudStream `.cs3` extensions are compiled Android/DEX plugins that use the CloudStream runtime; they cannot be loaded by this web app. Repositories such as `repo.json` / `plugins.json` from CloudStream are refused with a clear message. Use the JSON format above instead.

The selector subset supports tags, `.class`, `#id`, `[attr]`, `[attr="value"]`, descendant chains, `>` and comma lists.
