#!/usr/bin/env node
'use strict';
// cliphaul CLI: fast parallel media downloads via yt-dlp + ffmpeg. Zero dependencies.
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const { buildArgs, curateFormats, fmtBytes, fmtDuration } = require('./lib');

function usage(exitCode) {
  console.log(`cliphaul - download video or audio, your format, your quality

Usage:
  node cli.js <url...> [options]
  node cli.js --info <url>

Options:
  --audio                Extract audio (default format: mp3)
  --video                Download video (default)
  --quality <height>     Max video height: 2160 1440 1080 720 480 360 (default: best)
  --format <fmt>         Video: mp4|webm   Audio: mp3|m4a|opus|flac|wav
  --out <dir>            Output directory (default: ./cliphaul-downloads)
  --parallel <n>         Simultaneous downloads (default: 3)
  --fragments <n>        Parallel fragments per download (default: 8)
  --info                 Probe a URL and print available qualities as JSON
  --json                 Print a JSON summary line per finished download
  -h, --help             Show this help

Requires yt-dlp and ffmpeg on PATH. Only download content you own or have rights to.`);
  process.exit(exitCode);
}

const argv = process.argv.slice(2);
if (!argv.length || argv.includes('-h') || argv.includes('--help')) usage(argv.length ? 0 : 1);

const opts = { mode: 'video', quality: 0, format: null, out: path.join(process.cwd(), 'cliphaul-downloads'), parallel: 3, fragments: 8, json: false, info: false };
const urls = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--audio') opts.mode = 'audio';
  else if (a === '--video') opts.mode = 'video';
  else if (a === '--quality') opts.quality = Number(argv[++i]) || 0;
  else if (a === '--format') opts.format = argv[++i];
  else if (a === '--out') opts.out = argv[++i];
  else if (a === '--parallel') opts.parallel = Math.max(1, Number(argv[++i]) || 1);
  else if (a === '--fragments') opts.fragments = Math.max(1, Number(argv[++i]) || 1);
  else if (a === '--info') opts.info = true;
  else if (a === '--json') opts.json = true;
  else if (a.startsWith('--')) { console.error(`unknown option: ${a}`); usage(1); }
  else urls.push(a);
}
if (!urls.length) usage(1);

for (const bin of ['yt-dlp', 'ffmpeg']) {
  try { execFileSync(bin, bin === 'ffmpeg' ? ['-version'] : ['--version'], { stdio: 'pipe' }); }
  catch { console.error(`missing dependency: ${bin}\n  yt-dlp:  pip install yt-dlp   (or https://github.com/yt-dlp/yt-dlp#installation)\n  ffmpeg:  https://ffmpeg.org/download.html`); process.exit(2); }
}

if (opts.info) {
  try {
    const raw = execFileSync('yt-dlp', ['-J', '--no-playlist', '--no-warnings', '--', urls[0]], { maxBuffer: 64 * 1024 * 1024 });
    console.log(JSON.stringify(curateFormats(JSON.parse(raw)), null, 2));
  } catch (e) { console.error('probe failed:', String(e.stderr || e.message).slice(0, 300)); process.exit(1); }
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
    });
    const started = Date.now();
    let file = null;
    if (!opts.json) console.log(`>> ${url}`);
    const child = spawn('yt-dlp', args);
    child.stdout.on('data', (d) => {
      for (const line of String(d).split('\n')) {
        const m = line.match(/\[download\] Destination:\s+(.+)$/) || line.match(/\[Merger\] Merging formats into "(.+)"$/) || line.match(/\[ExtractAudio\] Destination:\s+(.+)$/);
        if (m) file = m[1];
        if (!opts.json && /%/.test(line)) process.stdout.write(`\r   ${line.trim().slice(0, 100)}   `);
      }
    });
    let errBuf = '';
    child.stderr.on('data', (d) => { errBuf = (errBuf + String(d)).slice(-3000); });
    child.on('close', (code) => {
      active--;
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      const r = { url, ok: code === 0, file: file ? path.basename(file) : null, seconds: Number(secs), error: code === 0 ? null : errBuf.trim().split('\n').pop() };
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
require('fs').mkdirSync(opts.out, { recursive: true });
next();
