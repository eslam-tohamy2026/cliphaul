# Changelog

All notable changes to cliphaul. The format follows Keep a Changelog loosely;
versions follow semantic versioning.

## [2.0.0] - 2026-11-28

A significant release: new features (playlists, subtitles), honest error
messages, and fixes for every defect found in a full end-to-end audit.
The output filename changed (it now includes the video id), which is why
this is a major version.

### Added

- **Playlist downloads.** Probing a playlist or channel link now reports it
  as a playlist with its video count. The web UI offers a "Download the
  whole playlist" checkbox, and the CLI gains `--playlist`. Playlists stay
  off by default: a playlist link downloads its first video unless you
  ask for the whole list. Playlist files are numbered
  (`01 - Title [id].mp4`).
- **Subtitles.** `--subs [lang]` on the CLI, and a subtitles checkbox in
  the web UI when the source lists subtitle languages. Subtitles are
  embedded in video downloads and saved alongside audio extractions.
- **Approximate file size in the probe.** The picker shows roughly how big
  the best-quality download will be before you start it.
- **Retry for failed jobs.** A failed job in the web UI gets a retry button
  that restarts it with the same settings.
- **Delete downloaded files** from the web UI.
- **Embedded metadata.** Video downloads now carry title metadata and
  chapter markers; audio extractions carry metadata and the cover
  thumbnail. Your files stay properly tagged in any player.
- **Machine-readable progress.** yt-dlp is asked for a progress template,
  so percent, bytes, speed and ETA are numbers now instead of text scraped
  from a human-readable line (the old line is still parsed as a fallback).
- `package.json` (version, `npm start`, `npm test`, `cliphaul` bin entry).
  There was no version file at all in v1.
- **JSON API documentation** in the README (`/api/probe`, `/api/download`,
  `/api/jobs`, `/api/files`).

### Fixed

- **Probe timeouts.** Probing a slower host (archive.org included) failed
  with a bare timeout because yt-dlp's default socket timeout is short.
  Probes and downloads now use a 60-second socket timeout with retries.
- **Audio detection.** v1 reported `hasAudio: true` for any link with a
  format list, even a video-only file. v2 only claims audio when the
  extractor does not prove it absent, and distinguishes "audio confirmed"
  (`hasAudioCertain`) from "unknown". The Audio button is disabled in the
  UI when the probe proves there is no audio track, and a failed audio
  extraction now says so plainly instead of surfacing an ffprobe error.
- **Non-standard heights were hidden.** A source serving 300p (archive.org
  does) never offered it. The picker now offers every height the source
  actually ships, alongside the standard caps.
- **Filename collisions.** Two different videos with the same title used
  to overwrite each other. Files are now named `Title [id].ext`.
- **Cancel was racy.** Cancelling a running job could finish it twice and
  only signalled yt-dlp, leaving its ffmpeg child running. Jobs now finish
  exactly once, and cancel kills the whole process group (SIGTERM, then
  SIGKILL after 3 seconds if it refuses to stop).
- **Server crashes.** Listing files could throw and take the whole server
  down if the download folder was removed or a file vanished mid-list.
  File listing is now guarded, and a request that is too large gets a
  413 instead of a dropped connection.
- **Static file serving.** The public directory is now resolved and
  checked so a crafted path cannot escape it, and a malformed percent
  encoding returns 404 instead of crashing the process.
- **Unbounded job memory.** Finished jobs now drop off after the newest
  100, so a long-running server does not grow forever.
- **Input validation.** The CLI and the API validate URLs (http/https
  only), quality (0 or an offered height), formats (allowlist), subtitle
  languages and numeric limits (parallel 1–10, fragments 1–16). Invalid
  input now fails fast with a clear message instead of a cryptic yt-dlp
  error. `--quality 999` and `--format xyz` used to be passed straight
  through.
- **`.gitignore` typo.** It listed `cliphault-downloads/`, so the real
  download folder was never ignored.
- **Enter key.** Pressing Enter in the link field now probes the link.

### Changed

- **Errors are plain language now.** yt-dlp's raw messages are translated
  ("Sign in to confirm you're not a bot" no longer masquerades as a
  private video; a missing audio track, a region block, a 403, a rate
  limit and a network failure each get their own message).
- The UI placeholder no longer presents YouTube first; the rights note
  and README now state plainly that downloading can violate a site's
  terms even for personal use, that cliphaul uses no logins, cookies or
  DRM bypass, and that the user is responsible for what they download.
- README rewritten: honest comparison with yt-dlp, 4K Video Downloader,
  cobalt and JDownloader; per-OS install instructions (including the
  Debian `pip --break-system-packages` note); troubleshooting.

### Tests

- Test suite grew from 15 to 33 tests: playlist/subtitle curation, the
  archive.org null-codec case, the direct-file case, the progress
  template, friendly errors, and all validation helpers. All 33 pass.

## [1.0.0] - 2026-11-28

- First release: local web UI and CLI on top of yt-dlp and ffmpeg.
- Probe a link, pick video/audio, quality and format, live progress
  over server-sent events, parallel queue, cancel, zero npm dependencies.
