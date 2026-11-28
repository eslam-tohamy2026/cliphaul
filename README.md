# cliphaul

Download video or audio from almost any site, in the format and quality you pick, with parallel downloads and a clean local web UI. Built as a friendly front-end on top of [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org) — the same engines the power tools use, without the command-line flags.

![Probe a link, pick quality and format](docs/screenshot-probe.png)

## What you get

- **Local web UI** — paste a link, see the title, thumbnail, duration, source quality and approximate size, pick video or audio, pick the quality and format, hit Download. Runs on `127.0.0.1`, nothing is sent anywhere else.
- **Video or audio, your call** — video as mp4 or webm (up to 4K where the source offers it), audio as mp3, m4a, opus, flac or wav. Files come out tagged: video gets embedded metadata and chapters, audio gets metadata and cover art.
- **Playlists, when you ask** — a playlist link is detected and reported with its video count. Tick "Download the whole playlist" and every item downloads, numbered in order. Off by default: a playlist link otherwise downloads just the first video, so nothing surprising happens.
- **Subtitles** — when the source lists them, grab subtitles in your language, embedded in the video file.
- **Fast** — up to 3 downloads at once, and each one pulls up to 8 stream fragments in parallel. Queue as many as you like; the rest wait their turn.
- **Live progress** — percent, speed, size and ETA update in real time over server-sent events. Cancel any job mid-flight; a failed job can be retried with the same settings, and downloaded files can be deleted from the UI.
- **A real CLI too** — same engine, scriptable: batch URLs, playlists, subtitles, JSON output, non-zero exit on failure.
- **Zero npm dependencies** — plain Node.js standard library. The only requirements are yt-dlp and ffmpeg themselves.

![Queue with finished downloads](docs/screenshot-queue.png)

## How it compares

| | cliphaul | yt-dlp | 4K Video Downloader | cobalt | JDownloader |
| --- | --- | --- | --- | --- | --- |
| Price | Free, open source | Free, open source | Free tier (daily cap), paid for unlimited | Free, open source | Free, open source |
| Interface | Local web UI + CLI | Command line only | Desktop app | Website, nothing to install | Desktop app |
| Sites | 1,000+ (via yt-dlp) | 1,000+ | Mainstream sites | ~20 named services | Hundreds |
| Playlists | Yes, opt-in | Yes | Yes | No (one video at a time) | Yes |
| Subtitles | Yes | Yes | Yes | Yes | Partial |
| Batch / queue | Parallel queue | Scripting | Yes | No | Best-in-class queue |
| Where it runs | Fully on your machine | Fully on your machine | Fully on your machine | Server-side, streams to you | Fully on your machine |
| Accounts | None | None | Optional | None | Optional |

Honest version: cliphaul is yt-dlp with a friendly face. If you live in a terminal, yt-dlp itself is the better tool. If you want a desktop app with channel subscriptions, 4K Video Downloader is more polished. If you want nothing installed at all, cobalt is the cleanest one-off option (its main instance has had unreliable YouTube support, and it is not built for batches). If you manage huge queues across many file hosts, JDownloader is still king. cliphaul's niche is simple: a private, local, no-account way to save a video or a playlist in the format you want, from the machine you are sitting at.

## Install

You need three things: Node.js 18+, yt-dlp, and ffmpeg.

| | yt-dlp | ffmpeg |
| --- | --- | --- |
| Debian / Ubuntu | `pip install yt-dlp` — if pip refuses with an "externally managed environment" error, use `pip install --break-system-packages yt-dlp`, or `pipx install yt-dlp`, or the [standalone binary](https://github.com/yt-dlp/yt-dlp#installation) | `sudo apt install ffmpeg` |
| macOS | `brew install yt-dlp` | `brew install ffmpeg` |
| Windows | `winget install yt-dlp` | `winget install ffmpeg` |

Then:

```bash
git clone https://github.com/eslam-tohamy2026/cliphaul.git
cd cliphaul
```

No `npm install`. There is nothing to install.

## Run the web UI

```bash
node server.js          # or: npm start
# cliphaul 2.0.0 UI: http://127.0.0.1:8734
```

Open http://127.0.0.1:8734 in your browser. Downloads land in `~/cliphaul-downloads` by default.

Settings via environment variables:

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8734` | Port for the web UI |
| `CLIPHAUL_OUT` | `~/cliphaul-downloads` | Where files are saved |
| `CLIPHAUL_PARALLEL` | `3` | Max simultaneous downloads (1–10) |
| `YTDLP_BIN` | `yt-dlp` | Path/name of the yt-dlp binary |

## Use the CLI

```bash
# best-quality video
node cli.js "https://www.youtube.com/watch?v=..."

# audio only, as flac
node cli.js --audio --format flac "https://..."

# 720p cap, five at a time, JSON summary
node cli.js --quality 720 --parallel 5 --json url1 url2 url3

# a whole playlist, with Spanish subtitles
node cli.js --playlist --subs es "https://.../playlist?list=..."

# see what a link offers before downloading
node cli.js --info "https://..."
```

| Option | Meaning |
| --- | --- |
| `--audio` / `--video` | Extract audio or keep video (default: video) |
| `--quality <height>` | Max video height: 2160 1440 1080 720 480 360 240 144 (default: best) |
| `--format <fmt>` | Video: `mp4` `webm` — Audio: `mp3` `m4a` `opus` `flac` `wav` |
| `--subs [lang]` | Download subtitles too (default language: `en`) |
| `--playlist` | Allow a playlist/channel link to download every item |
| `--out <dir>` | Output directory |
| `--parallel <n>` | Simultaneous downloads, 1–10 (default 3) |
| `--fragments <n>` | Parallel fragments per download, 1–16 (default 8) |
| `--info` | Print a link's available qualities as JSON |
| `--json` | One JSON summary line per finished download |
| `--version` | Print the version and exit |

## JSON API

The web UI talks to a small JSON API on the same server. Anything the UI can do, a script can do:

| Endpoint | What it does |
| --- | --- |
| `GET /api/deps` | yt-dlp / ffmpeg versions, output folder, parallelism |
| `POST /api/probe` `{ "url" }` | Title, thumbnail, duration, heights, audio formats, approximate size, playlist info, subtitle languages — or a plain-language `error` |
| `POST /api/download` | Start a job: `{ "url", "mode": "video"\|"audio", "quality", "audioFormat", "videoFormat", "playlist": true, "subs": "en" }` |
| `GET /api/jobs` | All jobs, newest first |
| `GET /api/jobs/:id/events` | Server-sent events: progress, file name, final status |
| `POST /api/jobs/:id/cancel` | Cancel a queued or running job |
| `GET /api/files` | Downloaded files with sizes |
| `DELETE /api/files/:name` | Delete a downloaded file |
| `GET /files/:name` | Download a file back to your browser |

## How it works

cliphaul never touches a site itself. The UI and CLI ask **yt-dlp** to read the link (`yt-dlp -J --socket-timeout 60`), turn the raw format list into simple quality choices, then hand your pick back to yt-dlp to download. **ffmpeg** merges video+audio streams and converts audio. Both tools run as local child processes with the exact arguments shown in `lib.js`, so anything yt-dlp supports works here, and any site-specific fix ships to you the next time you update yt-dlp (`yt-dlp -U` or `pip install -U yt-dlp`).

Downloads are named `Title [id].ext`, so two different videos that share a title never overwrite each other. yt-dlp retries failed fragments, and a download interrupted halfway resumes instead of starting over.

## Troubleshooting

- **"The site is showing a bot check…"** — YouTube in particular increasingly demands a login or a bot check from datacentre and VPN addresses. cliphaul deliberately uses no logins, no cookies and no account of any kind, so from such a network that video cannot be fetched right now. Try again later, from a different network, or use a link from another site. This is a limitation of the no-login design, not a bug to work around.
- **"This video has no audio track to extract"** — the source video is silent (or a video-only stream). Download it as video instead. Some sites also report no audio information for a file that does have audio; in that case the Audio button stays available and the error only appears if extraction really fails.
- **"That link is not supported"** — yt-dlp does not know that site, or the link is not a media page. Check the address.
- **"This video is private or needs a login"** — cliphaul only downloads publicly accessible videos.
- **"The site is rate-limiting requests"** — wait a few minutes and try again.
- **A probe is slow the first time** — some hosts (archive.org included) answer slowly; probes allow 60 seconds before giving up.
- **Missing `yt-dlp` / `ffmpeg`** — the UI shows a banner naming what is missing; the CLI prints install commands and exits with code 2.
- **A download fails halfway** — use the retry button in the UI, or run the CLI command again; yt-dlp resumes partial files.

## Tests

```bash
node test.js    # or: npm test — 33 unit tests: format curation, argument
                # building, progress parsing, friendly errors, validation
```

The suite includes fixtures captured from real yt-dlp output (an archive.org item whose formats report no codecs, a direct mp4 link with a single generic format), so the cases that used to be wrong stay wrong-free.

## A note on rights

cliphaul is a downloader, not a lockpick: it bundles nothing, bypasses nothing, and plays no DRM games. It uses no logins or cookies and cannot fetch private, age-restricted or DRM-protected content.

That does not make every download fine. Downloading a video can violate the site's terms of service even for personal use — YouTube's terms, for example, prohibit downloading except through its own offline features — and it can infringe the creator's copyright. Only download content you own, that is openly licensed, or that you otherwise have the right to save. Respect each site's terms and each creator's rights. That part is on you.

## License

MIT — see [LICENSE](LICENSE).
