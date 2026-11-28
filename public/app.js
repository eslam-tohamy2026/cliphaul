const $ = (id) => document.getElementById(id);
let probed = null, mode = 'video';
const streams = {};

async function api(p, opts) { const r = await fetch(p, opts); return r.json(); }

async function checkDeps() {
  const { deps, outDir, maxParallel } = await api('/api/deps');
  const el = $('deps');
  if (!deps.ytdlp || !deps.ffmpeg) {
    el.style.display = 'block';
    el.innerHTML = 'Missing: ' + [!deps.ytdlp && '<code>yt-dlp</code>', !deps.ffmpeg && '<code>ffmpeg</code>'].filter(Boolean).join(' and ') +
      '. Install with <code>pip install yt-dlp</code> and your OS package manager for ffmpeg, then reload.';
  }
}
checkDeps();

$('probeBtn').onclick = async () => {
  const url = $('url').value.trim();
  if (!url) return;
  $('probeErr').style.display = 'none';
  $('probe').style.display = 'none';
  $('probeBtn').innerHTML = '<span class="spin"></span> checking';
  $('probeBtn').disabled = true;
  const { info, error } = await api('/api/probe', { method: 'POST', body: JSON.stringify({ url }) });
  $('probeBtn').textContent = 'Check link';
  $('probeBtn').disabled = false;
  if (error || !info) { $('probeErr').textContent = error || 'Could not read that link.'; $('probeErr').style.display = 'block'; return; }
  probed = { url, info };
  $('thumb').src = info.thumbnail || '';
  $('thumb').style.visibility = info.thumbnail ? 'visible' : 'hidden';
  $('ptitle').textContent = info.title || url;
  const dur = info.duration ? Math.floor(info.duration / 60) + ':' + String(Math.floor(info.duration % 60)).padStart(2, '0') : '';
  $('psub').textContent = [info.uploader, dur, info.maxHeight ? info.maxHeight + 'p source' : ''].filter(Boolean).join('  ·  ');
  fillPickers();
  $('probe').style.display = 'flex';
};

function fillPickers() {
  const q = $('quality'), f = $('format');
  q.innerHTML = ''; f.innerHTML = '';
  if (mode === 'video') {
    q.append(new Option('Best available', 0));
    for (const h of probed.info.videoHeights) q.append(new Option(h + 'p', h));
    for (const ext of ['mp4', 'webm']) f.append(new Option(ext, ext));
    $('qWrap').style.display = 'block';
  } else {
    for (const ext of probed.info.audioFormats) f.append(new Option(ext, ext));
    $('qWrap').style.display = 'none';
  }
}

document.querySelectorAll('#modeSeg button').forEach((b) => b.onclick = () => {
  mode = b.dataset.mode;
  document.querySelectorAll('#modeSeg button').forEach((x) => x.classList.toggle('on', x === b));
  fillPickers();
});

$('dlBtn').onclick = async () => {
  if (!probed) return;
  const body = { url: probed.url, title: probed.info.title, mode,
    quality: mode === 'video' ? Number($('quality').value) : 0,
    audioFormat: mode === 'audio' ? $('format').value : 'mp3',
    videoFormat: mode === 'video' ? $('format').value : 'mp4' };
  const { job } = await api('/api/download', { method: 'POST', body: JSON.stringify(body) });
  addJob(job);
};

function addJob(job) {
  $('emptyJobs') && $('emptyJobs').remove();
  let el = document.querySelector(`[data-job="${job.id}"]`);
  if (!el) {
    el = document.createElement('div');
    el.className = 'job'; el.dataset.job = job.id;
    el.innerHTML = `<div class="top"><span class="name"></span><span class="badge"></span></div>
      <div class="bar"><i></i></div>
      <div class="stats"><span class="pct"></span><span class="spd"></span><span class="sz"></span><span class="eta"></span><span class="spacer"></span><span class="act"></span></div>`;
    $('jobs').prepend(el);
  }
  render(el, job);
  if ((job.status === 'queued' || job.status === 'running') && !streams[job.id]) {
    const es = new EventSource(`/api/jobs/${job.id}/events`);
    streams[job.id] = es;
    es.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.type === 'progress') render(el, { ...job, status: 'running', ...d });
      if (d.type === 'file') { job.file = d.file; render(el, job); }
      if (d.type === 'status') { job.status = d.status; job.error = d.error; if (d.file) job.file = d.file; render(el, job); es.close(); delete streams[job.id]; refreshFiles(); }
    };
  }
}

function render(el, job) {
  el.querySelector('.name').textContent = job.title || job.url;
  const b = el.querySelector('.badge');
  b.textContent = job.status; b.className = 'badge b-' + job.status;
  el.querySelector('.bar i').style.width = (job.percent || 0) + '%';
  el.querySelector('.pct').textContent = job.percent != null ? job.percent.toFixed(1) + '%' : '';
  el.querySelector('.spd').textContent = job.speed || '';
  el.querySelector('.sz').textContent = job.size || '';
  el.querySelector('.eta').textContent = job.eta ? 'ETA ' + job.eta : '';
  const act = el.querySelector('.act');
  if (job.status === 'done' && job.file) act.innerHTML = `<a href="/files/${encodeURIComponent(job.file)}">save file</a>`;
  else if (job.status === 'error') act.innerHTML = `<span style="color:var(--err)">${(job.error || 'failed').slice(0, 90)}</span>`;
  else if (job.status === 'queued' || job.status === 'running') act.innerHTML = '<button class="ghost">cancel</button>';
  else act.innerHTML = '';
  const cancelBtn = act.querySelector('button');
  if (cancelBtn) cancelBtn.onclick = () => api(`/api/jobs/${job.id}/cancel`, { method: 'POST' }).then(() => { job.status = 'canceled'; render(el, job); });
}

async function refreshFiles() {
  const { files } = await api('/api/files');
  const box = $('files');
  box.innerHTML = files.length ? '' : '<div class="tag">Downloads land here.</div>';
  for (const f of files.slice(0, 30)) {
    const d = document.createElement('div');
    d.innerHTML = `<a href="/files/${encodeURIComponent(f.name)}">${f.name}</a> <span class="tag">(${(f.size / 1048576).toFixed(1)} MB)</span>`;
    box.append(d);
  }
}
(async () => { const { jobs } = await api('/api/jobs'); for (const j of jobs.reverse()) addJob(j); refreshFiles(); })();

// #demo: preload a sample link and probe it
if (location.hash === '#demo') {
  $('url').value = 'https://archive.org/details/BigBuckBunny_124';
  $('probeBtn').click();
}
