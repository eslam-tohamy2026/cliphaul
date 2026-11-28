#!/usr/bin/env node
'use strict';
// cliphaul CLI: fast parallel media downloads via yt-dlp + ffmpeg. Zero dependencies.
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { version: VERSION } = require('./package.json');
const {
  buildArgs, curateFormats, translateError,
  isHttpUrl, isValidQuality, isValidFormat, isValidSubLang, clampInt,
  VIDEO_HEIGHTS, AUDIO_FORMATS, VIDEO_FORMATS,
} = require('./lib');

function usage(exitCode) {
  console.log(`cliphaul ${VERSION} - download video or audio, your format, your quality

Usage:
  node cli.js <url...> [options]
  node cli.js --info <url>

Options:
  --audio                Extract audio (default format: mp3)
  --video                Download video (default)
  --quality <height>     Max video height: ${VIDEO_HEIGHTS.join(' ')} (default: best)
  --format <fmt>         Video: ${VIDEO_FORMATS.join('|')}   Audio: ${AUDIO_FORMATS.join('|')}
  --subs [lang]          Download subtitles too (default language: en)
  --playlist             Allow a playlist/channel link to download every item
  --out <dir>            Output directory (default: ./cliphaul-downloads)
  --parallel <n>         Simultaneous downloads, 1-10 (default: 3)
  --fragments <n>        Parallel fragments per download, 1-16 (default: 8)
  --info                 Probe a URL and print available qualities as JSON
  --json                 Print a JSON summary line per finished download
  --version              Print the version and exit
  -h, --help             Show this help

Requires yt-dlp and ffmpeg on PATH. Only download content you own or have
the rights to save, and respect each site's terms of service.`);
  process.exit(exitCode);
}

const argv = process.argv.slice(2);
if (argv.includes('--version')) { console.log(VERSION); process.exit(0); }
if (!argv.length || argv.includes('-h') || argv.includes('--help')) usage(argv.length ? 0 : 1);

const opts = {
  mode: 'video', quality: 0, format: null, subs: null, playlist: false,
  out: path.join(process.cwd(), 'cliphaul-downloads'),
  parallel: 3, fragments: 8, json: false, info: false,
};
const urls = [];

function fail(msg) { console.error(`cliphaul: ${msg}`); process.exit(1); }

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--audio') opts.mode = 'audio';
  else if (a === '--video') opts.mode = 'video';
  else if (a === '--quality') {
    opts.quality = Number(argv[++i]);
    if (!isValidQuality(opts.quality)) fail(`--quality must be 0 (best) or one of ${VIDEO_HEIGHTS.join(', ')}`);
  }
  else if (a === '--format') {
    opts.format = argv[++i];
    if (!isValidFormat(opts.mode, opts.format)) {
      fail(`--format "${opts.format}" is not valid for ${opts.mode} mode (use ${opts.mode === 'audio' ? AUDIO_FORMATS.join(', ') : VIDEO_FORMATS.join(', ')})`);
    }
  }
  else if (a === '--subs') {
    const next = argv[i + 1];
    if (next && !next.startsWith('--') && isValidSubLang(next)) { opts.subs = next; i++; }
    else opts.subs = 'en';
  }
  else if (a === '--playlist') opts.playlist = true;
  else if (a === '--out') opts.out = argv[++i];
  else if (a === '--parallel') opts.parallel = clampInt(argv[++i], 1, 10, 3);
  else if (a === '--fragments') opts.fragments = clampInt(argv[++i], 1, 16, 8);
  else if (a === '--info') opts.info = true;
  else if (a === '--json') opts.json = true;
  else if (a.startsWith('--')) { console.error(`unknown option: ${a}`); usage(1); }
  else urls.push(a);
}
if (!urls.length) usage(1);
for (const u of urls) {
  if (!isHttpUrl(u)) fail(`"${u}" is not a valid http(s) URL`);
}
// --format was validated against the mode in effect when it was given; the
// mode flags may have come after it, so validate once more with final mode.
if (opts.format && !isValidFormat(opts.mode, opts.format)) {
  fail(`--format "${opts.format}" is not valid for ${opts.mode} mode (use ${opts.mode === 'audio' ? AUDIO_FORMATS.join(', ') : VIDEO_FORMATS.join(', ')})`);
}

for (const bin of ['yt-dlp', 'ffmpeg']) {
  try { execFileSync(bin, bin === 'ffmpeg' ? ['-version'] : ['--version'], { stdio: 'pipe' }); }
  catch {
    console.error(`missing dependency: ${bin}
  yt-dlp:  pip install yt-dlp            (or: brew install yt-dlp / winget install yt-dlp)
           on Debian/Ubuntu pip may need: pip install --break-system-packages yt-dlp
           or use the standalone binary: https://github.com/yt-dlp/yt-dlp#installation
  ffmpeg:  sudo apt install ffmpeg  /  brew install ffmpeg  /  winget install ffmpeg
           or https://ffmpeg.org/download.html`);
    process.exit(2);
  }
}

if (opts.info) {
  try {
    const raw = execFileSync('yt-dlp', ['-J', '--no-playlist', '--no-warnings', '--socket-timeout', '60', '--', urls[0]], { maxBuffer: 64 * 1024 * 1024 });
    console.log(JSON.stringify(curateFormats(JSON.parse(raw)), null, 2));
  } catch (e) { console.error('probe failed:', translateError(e.stderr || e.message)); process.exit(1); }
  process.exit(0);
}

const results = [];
let active = 0, idx = 0;

function next() {
  while (active < opts.parallel && idx < urls.length) {
    const url = urls[idx++];
    active++;
    const args = buildArgs({
      url, mode: opts.mode, quality: opts.quality,
      audioFormat: opts.mode === 'audio' ? (opts.format || 'mp3') : undefined,
      videoFormat: opts.mode === 'video' ? (opts.format || 'mp4') : undefined,
      outDir: opts.out, fragments: opts.fragments,
      allowPlaylist: opts.playlist, subtitles: opts.subs,
    });
    const started = Date.now();
    let file = null;
    if (!opts.json) console.log(`>> ${url}`);
    const child = spawn('yt-dlp', args);
    child.stdout.on('data', (d) => {
      for (const line of String(d).split('\n')) {
        const m = line.match(/\[download\] Destination:\s+(.+)$/) || line.match(/\[Merger\] Merging formats into "(.+)"$/) || line.match(/\[ExtractAudio\] Destination:\s+(.+)$/) || line.match(/\[download\] (.+) has already been downloaded$/);
        if (m) file = m[1];
        if (!opts.json && /%/.test(line)) process.stdout.write(`\r   ${line.trim().slice(0, 100)}   `);
      }
    });
    let errBuf = '';
    child.stderr.on('data', (d) => { errBuf = (errBuf + String(d)).slice(-3000); });
    child.on('close', (code) => {
      active--;
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      const r = { url, ok: code === 0, file: file ? path.basename(file) : null, seconds: Number(secs), error: code === 0 ? null : translateError(errBuf) };
      results.push(r);
      if (opts.json) console.log(JSON.stringify(r));
      else console.log(code === 0 ? `\rOK  ${r.file || url}  (${secs}s)   ` : `\rFAIL ${url}: ${r.error}`);
      if (!active && idx >= urls.length) {
        const failed = results.filter((r) => !r.ok).length;
        if (!opts.json) console.log(`\n${results.length - failed}/${results.length} downloaded -> ${opts.out}`);
        process.exit(failed ? 1 : 0);
      }
      next();
    });
  }
}
fs.mkdirSync(opts.out, { recursive: true });
next();
