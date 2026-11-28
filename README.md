# cliphaul

Download video or audio from almost any site, in the format and quality you pick, with parallel downloads and a clean local web UI. Built as a friendly front-end on top of [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org) - the same engines the power tools use, without the command-line flags.

![Probe a link, pick quality and format](docs/screenshot-probe.png)

## What you get

- **Local web UI** - paste a link, see the title, thumbnail, duration and source quality, pick video or audio, pick the quality and format, hit Download. Runs on `127.0.0.1`, nothing is sent anywhere else.
- **Video or audio, your call** - video as mp4 or webm (up to 4K where the source offers it), audio as mp3, m4a, opus, flac or wav.
- **Fast** - up to 3 downloads at once, and each one pulls up to 8 stream fragments in parallel. Queue as many as you like; the rest wait their turn.
- **Live progress** - percent, speed, size and ETA update in real time over server-sent events. Cancel any job mid-flight.
- **A real CLI too** - same engine, scriptable: batch URLs, JSON output, non-zero exit on failure.
- **Zero npm dependencies** - plain Node.js standard library. The only requirements are yt-dlp and ffmpeg themselves.

![Queue with finished downloads](docs/screenshot-queue.png)

## Install

You need three things: Node.js 18+, yt-dlp, and ffmpeg.

```bash
# yt-dlp
pip install yt-dlp            # or: brew install yt-dlp / winget install yt-dlp

# ffmpeg
sudo apt install ffmpeg       # Debian/Ubuntu
brew install ffmpeg           # macOS
winget install ffmpeg         # Windows

# cliphaul
git clone https://github.com/eslam-tohamy2026/cliphaul.git
cd cliphaul
```

## Run the web UI

```bash
node server.js
# cliphaul UI: http://127.0.0.1:8734
```

Open http://127.0.0.1:8734 in your browser. Downloads land in `~/cliphaul-downloads` by default.

Settings via environment variables:

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8734` | Port for the web UI |
| `CLIPHAUL_OUT` | `~/cliphaul-downloads` | Where files are saved |
| `CLIPHAUL_PARALLEL` | `3` | Max simultaneous downloads |
| `YTDLP_BIN` | `yt-dlp` | Path/name of the yt-dlp binary |

## Use the CLI

```bash
# best-quality video
node cli.js "https://www.youtube.com/watch?v=..."

# audio only, as flac
node cli.js --audio --format flac "https://..."

# 720p cap, five at a time, JSON summary
node cli.js --quality 720 --parallel 5 --json url1 url2 url3

# see what a link offers before downloading
node cli.js --info "https://..."
```

| Option | Meaning |
| --- | --- |
| `--audio` / `--video` | Extract audio or keep video (default: video) |
| `--quality <height>` | Max video height: 2160 1440 1080 720 480 360 (default: best) |
| `--format <fmt>` | Video: `mp4` `webm` - Audio: `mp3` `m4a` `opus` `flac` `wav` |
| `--out <dir>` | Output directory |
| `--parallel <n>` | Simultaneous downloads (default 3) |
| `--fragments <n>` | Parallel fragments per download (default 8) |
| `--info` | Print a link's available qualities as JSON |
| `--json` | One JSON summary line per finished download |

## How it works

cliphaul never touches a site itself. The UI and CLI ask **yt-dlp** to read the link (`yt-dlp -J`), turn the raw format list into simple quality choices, then hand your pick back to yt-dlp to download. **ffmpeg** merges video+audio streams and converts audio. Both tools run as local child processes with the exact arguments shown in `lib.js`, so anything yt-dlp supports (over a thousand sites) works here, and any site-specific fix ships to you the next time you run `yt-dlp -U` or `pip install -U yt-dlp`.

## Tests

```bash
node test.js    # 15 unit tests: format curation, argument building, progress parsing
```

## A note on rights

cliphaul is a downloader, not a lockpick: it bundles nothing, bypasses nothing, and plays no DRM games. Only download content you own, that is openly licensed, or that you otherwise have the right to save. Respect each site's terms of service and each creator's copyright. That part is on you.

## License

MIT - see [LICENSE](LICENSE).
