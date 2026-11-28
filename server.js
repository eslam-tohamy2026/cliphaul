'use strict';
// cliphaul server: local web UI + JSON API wrapping yt-dlp and ffmpeg. Zero dependencies.
//
// The server only listens on 127.0.0.1: it is a tool for the person sitting
// at this machine, not a service. It never fetches a site itself — yt-dlp
// does the downloading, ffmpeg does the merging and converting.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { randomUUID } = require('crypto');
const {
  VERSION, curateFormats, buildArgs, parseProgress, translateError,
  isHttpUrl, isValidQuality, isValidFormat, isValidSubLang, clampInt,
} = require('./lib');

const PORT = clampInt(process.env.PORT, 1, 65535, 8734);
const OUT_DIR = process.env.CLIPHAUL_OUT || path.join(process.env.HOME || '/tmp', 'cliphaul-downloads');
const MAX_PARALLEL = clampInt(process.env.CLIPHAUL_PARALLEL, 1, 10, 3);
const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';
const MAX_JOBS = 100; // jobs are in-memory only; old finished ones drop off

fs.mkdirSync(OUT_DIR, { recursive: true });

const jobs = new Map(); // id -> job
const queue = [];

function checkDeps(cb) {
  const out = { ytdlp: null, ffmpeg: null };
  execFile(YTDLP, ['--version'], { timeout: 10000 }, (e1, v1) => {
    if (!e1) out.ytdlp = String(v1).trim();
    execFile('ffmpeg', ['-version'], { timeout: 10000 }, (e2, v2) => {
      if (!e2) out.ffmpeg = String(v2).split('\n')[0].trim();
      cb(out);
    });
  });
}

function probe(url, cb) {
  // The default yt-dlp socket timeout is short; slower hosts (archive.org
  // included) trip it on the first read. 60s costs nothing here.
  execFile(YTDLP, ['-J', '--no-playlist', '--no-warnings', '--socket-timeout', '60', '--', url],
    { timeout: 120000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return cb(new Error(translateError(stderr || err.message)));
      try { cb(null, curateFormats(JSON.parse(stdout))); }
      catch (e) { cb(new Error('Could not understand what yt-dlp reported for that link.')); }
    });
}

function pumpQueue() {
  while (queue.length && [...jobs.values()].filter((j) => j.status === 'running').length < MAX_PARALLEL) {
    const id = queue.shift();
    const job = jobs.get(id);
    if (job && job.status === 'queued') startJob(job);
  }
}

function emit(job, data) {
  job.events.push({ ...data, at: Date.now() });
  if (job.events.length > 200) job.events.shift();
  for (const res of job.listeners) {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  }
}

function fmtSpeed(bytesPerSec) {
  if (bytesPerSec == null) return null;
  return `${(bytesPerSec / 1024 / 1024).toFixed(1)} MiB/s`;
}

function fmtEta(seconds) {
  if (seconds == null) return null;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function startJob(job) {
  job.status = 'running';
  job.startedAt = Date.now();
  const args = buildArgs({
    url: job.url, mode: job.mode, quality: job.quality,
    audioFormat: job.audioFormat, videoFormat: job.videoFormat,
    outDir: OUT_DIR, fragments: 8,
    allowPlaylist: job.playlist, subtitles: job.subs,
  });
  job.args = args;
  emit(job, { type: 'status', status: 'running' });
  // Detached so cancelling can kill the whole process group: yt-dlp spawns
  // ffmpeg as a child, and killing only yt-dlp would orphan it.
  const child = spawn(YTDLP, args, { detached: process.platform !== 'win32' });
  job.child = child;
  let errBuf = '';
  child.stdout.on('data', (d) => {
    for (const line of String(d).split('\n')) {
      const p = parseProgress(line.trim());
      if (!p) continue;
      if (p.percent != null) {
        job.percent = p.percent;
        job.speed = p.speedText || fmtSpeed(p.speed);
        job.eta = p.etaText || fmtEta(p.eta);
        job.size = p.totalText || (p.total ? `${(p.total / 1024 / 1024).toFixed(1)} MiB` : null);
        emit(job, { type: 'progress', percent: job.percent, speed: job.speed, eta: job.eta, size: job.size });
      }
      if (p.destination) { job.file = path.basename(p.destination); emit(job, { type: 'file', file: job.file }); }
      if (p.alreadyDownloaded) { job.file = path.basename(p.alreadyDownloaded); job.percent = 100; emit(job, { type: 'file', file: job.file }); }
      if (p.merging) { job.file = path.basename(p.merging); emit(job, { type: 'file', file: job.file }); }
      if (p.playlistItem != null) {
        job.playlistItem = p.playlistItem; job.playlistTotal = p.playlistTotal;
        emit(job, { type: 'progress', percent: job.percent, playlistItem: p.playlistItem, playlistTotal: p.playlistTotal });
      }
    }
  });
  child.stderr.on('data', (d) => { errBuf = (errBuf + String(d)).slice(-4000); });
  child.on('error', (e) => finish(job, 'error', `Could not start yt-dlp: ${e.message}`));
  child.on('close', (code) => {
    if (job.status === 'canceled') return finish(job, 'canceled');
    if (code === 0) { job.percent = 100; finish(job, 'done'); }
    else finish(job, 'error', translateError(errBuf) || `yt-dlp exited with code ${code}`);
  });
}

function killJob(job) {
  const child = job.child;
  if (!child || child.exitCode !== null) return;
  try {
    if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch { try { child.kill('SIGTERM'); } catch { /* already gone */ } }
  // If it ignores SIGTERM, do not leave a stuck ffmpeg behind.
  setTimeout(() => {
    try {
      if (child.exitCode === null) {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      }
    } catch { /* already gone */ }
  }, 3000).unref();
}

function finish(job, status, error) {
  if (job.finished) return; // close + cancel can both fire; finish once
  job.finished = true;
  job.status = status;
  if (error) job.error = error;
  job.finishedAt = Date.now();
  emit(job, { type: 'status', status, error: job.error, file: job.file });
  for (const res of job.listeners) res.end();
  job.listeners = [];
  // Keep memory bounded: drop the oldest finished jobs past the cap.
  const finished = [...jobs.values()].filter((j) => j.finished).sort((a, b) => a.finishedAt - b.finishedAt);
  for (const old of finished.slice(0, Math.max(0, finished.length - MAX_JOBS))) jobs.delete(old.id);
  pumpQueue();
}

function jobView(j) {
  return { id: j.id, url: j.url, title: j.title, mode: j.mode, quality: j.quality,
    audioFormat: j.audioFormat, videoFormat: j.videoFormat, status: j.status,
    percent: j.percent, speed: j.speed, eta: j.eta, size: j.size, file: j.file,
    error: j.error, playlist: !!j.playlist, subs: j.subs || null,
    playlistItem: j.playlistItem || null, playlistTotal: j.playlistTotal || null,
    createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt };
}

function readBody(req, res, cb) {
  let b = '';
  req.on('data', (c) => {
    b += c;
    if (b.length > 1e6) { res.writeHead(413, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'request too large' })); req.destroy(); }
  });
  req.on('end', () => { try { cb(JSON.parse(b || '{}')); } catch { cb(null); } });
}

function listFiles() {
  try {
    return fs.readdirSync(OUT_DIR).filter((f) => !f.startsWith('.')).map((f) => {
      const st = fs.statSync(path.join(OUT_DIR, f));
      return st.isFile() ? { name: f, size: st.size, mtime: st.mtimeMs } : null;
    }).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const PUBLIC_DIR = path.join(__dirname, 'public');

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (u.pathname === '/api/deps' && req.method === 'GET') {
    return checkDeps((deps) => send(200, { version: VERSION, deps, outDir: OUT_DIR, maxParallel: MAX_PARALLEL }));
  }
  if (u.pathname === '/api/probe' && req.method === 'POST') {
    return readBody(req, res, (body) => {
      if (!body || !body.url) return send(400, { error: 'url required' });
      if (!isHttpUrl(body.url)) return send(400, { error: 'That is not a valid http(s) link.' });
      probe(body.url.trim(), (err, info) => err ? send(200, { error: err.message }) : send(200, { info }));
    });
  }
  if (u.pathname === '/api/download' && req.method === 'POST') {
    return readBody(req, res, (body) => {
      if (!body || !body.url) return send(400, { error: 'url required' });
      if (!isHttpUrl(body.url)) return send(400, { error: 'That is not a valid http(s) link.' });
      const mode = body.mode === 'audio' ? 'audio' : 'video';
      const quality = Number(body.quality) || 0;
      if (!isValidQuality(quality)) return send(400, { error: `quality must be 0 (best) or one of 2160, 1440, 1080, 720, 480, 360, 240, 144` });
      const audioFormat = body.audioFormat || 'mp3';
      const videoFormat = body.videoFormat || 'mp4';
      if (!isValidFormat('audio', audioFormat) || !isValidFormat('video', videoFormat)) {
        return send(400, { error: 'Unknown format. Video: mp4 or webm. Audio: mp3, m4a, opus, flac or wav.' });
      }
      const subs = body.subs && isValidSubLang(body.subs) ? body.subs : null;
      const job = {
        id: randomUUID(), url: body.url.trim(), title: body.title || body.url.trim(),
        mode, quality, audioFormat, videoFormat,
        playlist: body.playlist === true, subs,
        status: 'queued', percent: 0, speed: null, eta: null, size: null,
        file: null, error: null, finished: false,
        playlistItem: null, playlistTotal: null,
        events: [], listeners: [], createdAt: Date.now(),
      };
      jobs.set(job.id, job);
      queue.push(job.id);
      pumpQueue();
      send(200, { job: jobView(job) });
    });
  }
  if (u.pathname === '/api/jobs' && req.method === 'GET') {
    return send(200, { jobs: [...jobs.values()].map(jobView).sort((a, b) => b.createdAt - a.createdAt) });
  }
  const evMatch = u.pathname.match(/^\/api\/jobs\/([\w-]+)\/events$/);
  if (evMatch && req.method === 'GET') {
    const job = jobs.get(evMatch[1]);
    if (!job) return send(404, { error: 'not found' });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'snapshot', job: jobView(job) })}\n\n`);
    if (job.finished) return res.end();
    job.listeners.push(res);
    req.on('close', () => { job.listeners = job.listeners.filter((r) => r !== res); });
    return;
  }
  const cancelMatch = u.pathname.match(/^\/api\/jobs\/([\w-]+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const job = jobs.get(cancelMatch[1]);
    if (!job) return send(404, { error: 'not found' });
    if (job.status === 'queued') { job.status = 'canceled'; finish(job, 'canceled'); }
    else if (job.status === 'running') { job.status = 'canceled'; killJob(job); }
    else return send(200, { job: jobView(job) });
    return send(200, { job: jobView(job) });
  }
  if (u.pathname === '/api/files' && req.method === 'GET') {
    return send(200, { files: listFiles() });
  }
  const fileMatch = u.pathname.match(/^\/api\/files\/(.+)$/);
  if (fileMatch && req.method === 'DELETE') {
    const name = path.basename(decodeURIComponent(fileMatch[1]));
    const fp = path.join(OUT_DIR, name);
    try {
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) return send(404, { error: 'not found' });
      fs.unlinkSync(fp);
      return send(200, { deleted: name });
    } catch (e) { return send(500, { error: `Could not delete that file: ${e.message}` }); }
  }
  if (u.pathname.startsWith('/files/') && req.method === 'GET') {
    const name = path.basename(decodeURIComponent(u.pathname.slice(7)));
    const fp = path.join(OUT_DIR, name);
    try {
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) return send(404, { error: 'not found' });
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'content-length': fs.statSync(fp).size });
      return fs.createReadStream(fp).pipe(res);
    } catch { return send(404, { error: 'not found' }); }
  }
  // static files from public/ only — the resolved path must stay inside it.
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  let decoded;
  try { decoded = decodeURIComponent(p); } catch { return send(404, { error: 'not found' }); }
  const fp = path.resolve(PUBLIC_DIR, '.' + path.normalize(decoded).replace(/^(\.\.[\/\\])+/, ''));
  if (!fp.startsWith(PUBLIC_DIR + path.sep) && fp !== PUBLIC_DIR) return send(404, { error: 'not found' });
  try {
    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
      return fs.createReadStream(fp).pipe(res);
    }
  } catch { /* fall through to 404 */ }
  send(404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`cliphaul ${VERSION} UI: http://127.0.0.1:${PORT}`);
  console.log(`downloads -> ${OUT_DIR}`);
});
