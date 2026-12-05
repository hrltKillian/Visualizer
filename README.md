# Visualizer

A local, personal music visualizer: paste a YouTube link (or drop an audio file) and get a
fullscreen 3D visualizer driven by the track. It runs entirely on your Mac: a Vite plugin calls
`yt-dlp` to fetch the audio, the whole track is analysed in the browser, then three.js (WebGPU,
with a WebGL2 fallback) renders stackable layers, presets and palettes. Videos can be exported
to MP4.

Built phase by phase: see the delivery plan in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Prerequisites

- macOS with [Homebrew](https://brew.sh), then `brew install yt-dlp` (it brings Deno, which
  yt-dlp needs for YouTube). Only YouTube links need it: audio files work without it.
- Node 24 or later (see `.nvmrc`) and [pnpm](https://pnpm.io) (version pinned in `package.json`).
- A Chromium browser (Chrome, Arc, Brave, Edge). Safari and Firefox are best effort (WebGL2).

## Commands

| Command                       | What it does                                                          |
| ----------------------------- | --------------------------------------------------------------------- |
| `pnpm install`                | Install the dependencies.                                             |
| `pnpm dev`                    | Start the app on <http://localhost:5173>, with the local YouTube API. |
| `pnpm check`                  | Biome, typecheck and tests: exactly what CI runs.                     |
| `pnpm build` / `pnpm preview` | Production build / serve it locally (the local API included).         |
| `pnpm fix`                    | Apply Biome formatting and safe fixes.                                |

## Usage

1. Run `pnpm dev` and open <http://localhost:5173>.
2. Paste a YouTube link in the field (or anywhere on the page), or drop an audio file (MP3, WAV,
   FLAC, M4A, OGG, WebM). A `t=` in the link starts playback there. Tracks are limited to 20
   minutes; live streams and playlist-only links are not supported.
3. The track is downloaded, analysed, then plays. Press `?` for the keyboard shortcuts; the media
   keys and Control Center control playback too.
4. Downloaded tracks appear in the landing's **Recent** row: a click replays one from the cache,
   its ✕ deletes it from disk.

## Cache and configuration

Downloads are cached in `~/Library/Caches/visualizer` (macOS; elsewhere
`$XDG_CACHE_HOME/visualizer`, by default `~/.cache/visualizer`), one folder per video with its
audio, thumbnail and `meta.json`. The cache is capped at 2 GiB: past the cap, the least recently
played tracks are deleted first. Deleting the folder is always safe.

| Variable                  | Default                      | What it does                                                   |
| ------------------------- | ---------------------------- | -------------------------------------------------------------- |
| `YTDLP_PATH`              | `yt-dlp` (looked up in PATH) | The yt-dlp executable to run.                                  |
| `VISUALIZER_CACHE_DIR`    | the folder above             | Where downloads are cached.                                    |
| `VISUALIZER_CACHE_MAX_MB` | `2048`                       | Cache cap, in MiB.                                             |
| `VISUALIZER_YTDLP_CONFIG` | none                         | A yt-dlp config file for cookies or a PO-token plugin (below). |

Set them when starting the app, e.g. `VISUALIZER_CACHE_MAX_MB=500 pnpm dev`.

The local API (`/api/*`) runs inside the Vite dev and preview servers and answers only this app's
own pages: a request from another origin gets `403 FORBIDDEN`. A `pnpm build` output served by
any other static server has no API, so only audio files work there.

## Troubleshooting

Every error card shows its fix. The YouTube ones:

| Error                | Cause                                                   | Fix                                                                            |
| -------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `BACKEND_DOWN`       | No local API answered (server stopped, static hosting). | Start the app with `pnpm dev` (or `pnpm preview`).                             |
| `YTDLP_MISSING`      | yt-dlp is not installed (or `YTDLP_PATH` is wrong).     | `brew install yt-dlp`                                                          |
| `JS_RUNTIME_MISSING` | yt-dlp cannot find Deno (it falls back to Node).        | `brew install deno` (or `brew reinstall yt-dlp`)                               |
| `YTDLP_OUTDATED`     | YouTube changed something.                              | `brew upgrade yt-dlp`                                                          |
| `YT_BLOCKED`         | YouTube refused the download (HTTP 403, PO token).      | `brew upgrade yt-dlp`; if it persists, a PO-token provider plugin (see below). |
| `BOT_CHECK`          | YouTube asks for a bot check, or rate-limits.           | Wait a little (up to an hour), or give yt-dlp cookies (see below).             |
| `AGE_RESTRICTED`     | The video needs a signed-in account.                    | Give yt-dlp cookies (see below).                                               |
| `VIDEO_PRIVATE`      | The video is private.                                   | None: pick another video.                                                      |
| `VIDEO_UNAVAILABLE`  | The video was removed or is blocked in your country.    | None: pick another video.                                                      |
| `TOO_LONG_OR_LIVE`   | Longer than 20 minutes, or a live stream.               | Not supported: pick another video.                                             |
| `NETWORK`            | yt-dlp could not reach YouTube.                         | Check your connection, then retry.                                             |
| `PLAYLIST_ONLY`      | The link is a playlist, not a video.                    | Open one video of the playlist and paste its link.                             |
| `FORBIDDEN`          | A request to `/api` came from another origin.           | Use the app's own page. With curl, add `-H 'Sec-Fetch-Site: same-origin'`.     |

The error card's collapsed details show yt-dlp's last `ERROR:` line. Running yt-dlp yourself on
the same link (`yt-dlp -F '<link>'`) often tells more.

**Optional yt-dlp config.** The app runs yt-dlp with `--ignore-config`, so your usual yt-dlp
config is not read. To pass cookies or a PO-token provider plugin's options, write them in a
dedicated config file and point `VISUALIZER_YTDLP_CONFIG` to it (cookies tie downloads to that
account: a secondary account is safer):

```sh
echo '--cookies-from-browser chrome' > "$HOME/.visualizer-yt-dlp.conf"
VISUALIZER_YTDLP_CONFIG="$HOME/.visualizer-yt-dlp.conf" pnpm dev
```

## Personal use only

This is a local tool for personal use. Downloading from YouTube may breach the
[YouTube Terms of Service](https://www.youtube.com/t/terms): only use content you are allowed
to. Exported videos contain the track's audio, which is usually copyrighted: do not publish them.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (in French): concepts, contracts, rules,
  delivery phases and extension recipes.
- [`docs/decisions.md`](docs/decisions.md): decision log (pinned versions, tooling, spike results).
