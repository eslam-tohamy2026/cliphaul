'use strict';
// cliphaul server: local web UI + JSON API wrapping yt-dlp and ffmpeg. Zero dependencies.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { randomUUID } = require('crypto');
const { curateFormats, buildArgs, parseProgress } = require('./lib');

const PORT = Number(process.env.PORT || 8734);
const OUT_DIR = process.env.CLIPHAUL_OUT || path.join(process.env.HOME || '/tmp', 'cliphaul-downloads');
const MAX_PARALLEL = Math.max(1, Number(process.env.CLIPHAUL_PARALLEL || 3));
const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';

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
  execFile(YTDLP, ['-J', '--no-playlist', '--no-warnings', '--', url],
    { timeout: 120000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return cb(new Error((stderr || String(err)).slice(0, 500)));
      try { cb(null, curateFormats(JSON.parse(stdout))); }
      catch (e) { cb(new Error('Could not parse yt-dlp output')); }
    });
}

function pumpQueue() {
  const running = [...jobs.values()].filter((j) => j.status === 'running').length;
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

function startJob(job) {
  job.status = 'running';
  job.startedAt = Date.now();
  const args = buildArgs({
    url: job.url, mode: job.mode, quality: job.quality,
    audioFormat: job.audioFormat, videoFormat: job.videoFormat,
    outDir: OUT_DIR, fragments: 8,
  });
  job.args = args;
  emit(job, { type: 'status', status: 'running' });
  const child = spawn(YTDLP, args);
  job.child = child;
  let errBuf = '';
  child.stdout.on('data', (d) => {
    for (const line of String(d).split('\n')) {
      const p = parseProgress(line.trim());
      if (!p) continue;
      if (p.percent != null) {
        job.percent = p.percent;
        job.speed = p.speedText || (p.speed ? `${(p.speed / 1024 / 1024).toFixed(1)} MiB/s` : null);
        job.eta = p.etaText || (p.eta != null ? `${p.eta}s` : null);
        job.size = p.totalText || (p.total ? `${(p.total / 1024 / 1024).toFixed(1)} MiB` : null);
        emit(job, { type: 'progress', percent: job.percent, speed: job.speed, eta: job.eta, size: job.size });
      }
      if (p.destination) { job.file = path.basename(p.destination); emit(job, { type: 'file', file: job.file }); }
      if (p.merging) { job.file = path.basename(p.merging); emit(job, { type: 'file', file: job.file }); }
    }
  });
  child.stderr.on('data', (d) => { errBuf = (errBuf + String(d)).slice(-4000); });
  child.on('error', (e) => finish(job, 'error', `Could not start yt-dlp: ${e.message}`));
  child.on('close', (code) => {
    if (job.status === 'canceled') return finish(job, 'canceled');
    if (code === 0) { job.percent = 100; finish(job, 'done'); }
    else finish(job, 'error', errBuf.trim().split('\n').pop() || `yt-dlp exited with code ${code}`);
  });
}

function finish(job, status, error) {
  job.status = status;
  if (error) job.error = error;
  job.finishedAt = Date.now();
  emit(job, { type: 'status', status, error: job.error, file: job.file });
  for (const res of job.listeners) res.end();
  job.listeners = [];
  pumpQueue();
}

function jobView(j) {
  return { id: j.id, url: j.url, title: j.title, mode: j.mode, quality: j.quality,
    audioFormat: j.audioFormat, videoFormat: j.videoFormat, status: j.status,
    percent: j.percent, speed: j.speed, eta: j.eta, size: j.size, file: j.file,
    error: j.error, createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt };
}

function readBody(req, cb) {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(b || '{}')); } catch { cb(null); } });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (u.pathname === '/api/deps' && req.method === 'GET') {
    return checkDeps((deps) => send(200, { deps, outDir: OUT_DIR, maxParallel: MAX_PARALLEL }));
  }
  if (u.pathname === '/api/probe' && req.method === 'POST') {
    return readBody(req, (body) => {
      if (!body || !body.url) return send(400, { error: 'url required' });
      probe(body.url, (err, info) => err ? send(200, { error: err.message }) : send(200, { info }));
    });
  }
  if (u.pathname === '/api/download' && req.method === 'POST') {
    return readBody(req, (body) => {
      if (!body || !body.url) return send(400, { error: 'url required' });
      const job = {
        id: randomUUID(), url: body.url, title: body.title || body.url,
        mode: body.mode === 'audio' ? 'audio' : 'video',
        quality: Number(body.quality) || 0,
        audioFormat: body.audioFormat || 'mp3',
        videoFormat: body.videoFormat || 'mp4',
        status: 'queued', percent: 0, speed: null, eta: null, size: null,
        file: null, error: null, events: [], listeners: [], createdAt: Date.now(),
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
    if (job.status === 'done' || job.status === 'error' || job.status === 'canceled') return res.end();
    job.listeners.push(res);
    req.on('close', () => { job.listeners = job.listeners.filter((r) => r !== res); });
    return;
  }
  const cancelMatch = u.pathname.match(/^\/api\/jobs\/([\w-]+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const job = jobs.get(cancelMatch[1]);
    if (!job) return send(404, { error: 'not found' });
    if (job.status === 'queued') { job.status = 'canceled'; }
    else if (job.status === 'running' && job.child) { job.status = 'canceled'; job.child.kill('SIGTERM'); }
    else return send(200, { job: jobView(job) });
    finish(job, 'canceled');
    return send(200, { job: jobView(job) });
  }
  if (u.pathname === '/api/files' && req.method === 'GET') {
    const files = fs.readdirSync(OUT_DIR).filter((f) => !f.startsWith('.')).map((f) => {
      const st = fs.statSync(path.join(OUT_DIR, f));
      return { name: f, size: st.size, mtime: st.mtimeMs };
    }).sort((a, b) => b.mtime - a.mtime);
    return send(200, { files });
  }
  if (u.pathname.startsWith('/files/') && req.method === 'GET') {
    const name = path.basename(decodeURIComponent(u.pathname.slice(7)));
    const fp = path.join(OUT_DIR, name);
    if (!fs.existsSync(fp)) return send(404, { error: 'not found' });
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'content-length': fs.statSync(fp).size });
    return fs.createReadStream(fp).pipe(res);
  }
  // static
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  const fp = path.join(__dirname, 'public', path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
    return fs.createReadStream(fp).pipe(res);
  }
  send(404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`cliphaul UI: http://127.0.0.1:${PORT}`);
  console.log(`downloads -> ${OUT_DIR}`);
});
