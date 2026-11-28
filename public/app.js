const $ = (id) => document.getElementById(id);
let probed = null, mode = 'video';
const streams = {};
const jobParams = {}; // job id -> the settings it was started with (for retry)

async function api(p, opts) { const r = await fetch(p, opts); return r.json(); }

async function checkDeps() {
  const { deps } = await api('/api/deps');
  const el = $('deps');
  if (!deps.ytdlp || !deps.ffmpeg) {
    el.style.display = 'block';
    el.innerHTML = 'Missing: ' + [!deps.ytdlp && '<code>yt-dlp</code>', !deps.ffmpeg && '<code>ffmpeg</code>'].filter(Boolean).join(' and ') +
      '. Install with <code>pip install yt-dlp</code> and your OS package manager for ffmpeg, then reload.';
  }
}
checkDeps();

async function doProbe() {
  const url = $('url').value.trim();
  if (!url) return;
  $('probeErr').style.display = 'none';
  $('probe').style.display = 'none';
  $('probeBtn').innerHTML = '<span class="spin"></span> checking';
  $('probeBtn').disabled = true;
  let result = {};
  try { result = await api('/api/probe', { method: 'POST', body: JSON.stringify({ url }) }); }
  catch { result = { error: 'Could not reach the cliphaul server. Is it still running?' }; }
  $('probeBtn').textContent = 'Check link';
  $('probeBtn').disabled = false;
  const { info, error } = result;
  if (error || !info) { $('probeErr').textContent = error || 'Could not read that link.'; $('probeErr').style.display = 'block'; return; }
  probed = { url, info };
  const thumb = $('thumb');
  thumb.onerror = () => { thumb.style.visibility = 'hidden'; };
  thumb.src = info.thumbnail || '';
  thumb.style.visibility = info.thumbnail ? 'visible' : 'hidden';
  $('ptitle').innerHTML = '';
  $('ptitle').textContent = info.title || url;
  if (info.isPlaylist) {
    const badge = document.createElement('span');
    badge.className = 'pl-badge';
    badge.textContent = 'playlist' + (info.playlistCount ? ' · ' + info.playlistCount + ' videos' : '');
    $('ptitle').append(badge);
  }
  const dur = info.duration ? Math.floor(info.duration / 60) + ':' + String(Math.floor(info.duration % 60)).padStart(2, '0') : '';
  $('psub').textContent = [info.uploader, dur, info.maxHeight ? info.maxHeight + 'p source' : '',
    info.approxSize ? '~' + info.approxSize + ' at best quality' : ''].filter(Boolean).join('  ·  ');
  // A video with no audio track cannot be downloaded as audio.
  const audioBtn = $('audioBtn');
  audioBtn.disabled = !info.hasAudio;
  audioBtn.title = info.hasAudio ? '' : 'This video has no audio track to extract';
  if (!info.hasAudio && mode === 'audio') setMode('video');
  // Playlist: offer the whole list, off by default.
  $('plWrap').style.display = info.isPlaylist ? 'flex' : 'none';
  $('playlist').checked = false;
  if (info.isPlaylist) $('plLabel').textContent = 'Download the whole playlist' + (info.playlistCount ? ' (' + info.playlistCount + ' videos)' : '');
  // Subtitles, when the source lists any.
  const langs = [...new Set([...(info.subtitles || []), ...(info.autoCaptions || [])])];
  $('subsWrap').style.display = langs.length ? 'flex' : 'none';
  $('subs').checked = false;
  const sel = $('subLang');
  sel.innerHTML = '';
  for (const lang of (langs.length ? langs : ['en'])) sel.append(new Option(lang, lang));
  if (!langs.includes('en')) sel.prepend(new Option('en', 'en'));
  sel.value = langs.includes('en') ? 'en' : langs[0];
  fillPickers();
  $('probe').style.display = 'flex';
}

$('probeBtn').onclick = doProbe;
$('url').addEventListener('keydown', (e) => { if (e.key === 'Enter') doProbe(); });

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

function setMode(m) {
  mode = m;
  document.querySelectorAll('#modeSeg button').forEach((x) => x.classList.toggle('on', x.dataset.mode === m));
  fillPickers();
}

document.querySelectorAll('#modeSeg button').forEach((b) => b.onclick = () => { if (!b.disabled) setMode(b.dataset.mode); });

async function startDownload(params) {
  const { job, error } = await api('/api/download', { method: 'POST', body: JSON.stringify(params) });
  if (error || !job) { $('probeErr').textContent = error || 'Could not start the download.'; $('probeErr').style.display = 'block'; return null; }
  jobParams[job.id] = params;
  addJob(job);
  return job;
}

$('dlBtn').onclick = async () => {
  if (!probed) return;
  await startDownload({
    url: probed.url, title: probed.info.title, mode,
    quality: mode === 'video' ? Number($('quality').value) : 0,
    audioFormat: mode === 'audio' ? $('format').value : 'mp3',
    videoFormat: mode === 'video' ? $('format').value : 'mp4',
    playlist: $('playlist').checked,
    subs: $('subs').checked ? $('subLang').value : null,
  });
};

function addJob(job) {
  $('emptyJobs') && $('emptyJobs').remove();
  // Keep the settings so a failed job can be retried, including jobs that
  // were already in the list when the page loaded.
  if (!jobParams[job.id]) {
    jobParams[job.id] = { url: job.url, title: job.title, mode: job.mode,
      quality: job.quality, audioFormat: job.audioFormat, videoFormat: job.videoFormat,
      playlist: job.playlist, subs: job.subs };
  }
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
    es.onerror = () => { /* server restarts drop the stream; the job list below still refreshes */ };
  }
}

function render(el, job) {
  el.querySelector('.name').textContent = job.title || job.url;
  const b = el.querySelector('.badge');
  b.textContent = job.status + (job.playlistItem && job.playlistTotal ? ` (${job.playlistItem}/${job.playlistTotal})` : '');
  b.className = 'badge b-' + job.status;
  el.querySelector('.bar i').style.width = (job.percent || 0) + '%';
  el.querySelector('.pct').textContent = job.percent != null ? job.percent.toFixed(1) + '%' : '';
  el.querySelector('.spd').textContent = job.speed || '';
  el.querySelector('.sz').textContent = job.size || '';
  el.querySelector('.eta').textContent = job.eta ? 'ETA ' + job.eta : '';
  const act = el.querySelector('.act');
  if (job.status === 'done' && job.file) act.innerHTML = `<a href="/files/${encodeURIComponent(job.file)}">save file</a>`;
  else if (job.status === 'error') {
    act.innerHTML = `<span style="color:var(--err)">${(job.error || 'failed').slice(0, 90)}</span> <button class="ghost">retry</button>`;
    act.querySelector('button').onclick = () => { const p = jobParams[job.id]; if (p) startDownload(p); };
  }
  else if (job.status === 'queued' || job.status === 'running') act.innerHTML = '<button class="ghost">cancel</button>';
  else act.innerHTML = '';
  const cancelBtn = act.querySelector('button.ghost');
  if (cancelBtn && (job.status === 'queued' || job.status === 'running')) {
    cancelBtn.onclick = () => api(`/api/jobs/${job.id}/cancel`, { method: 'POST' }).then(() => { job.status = 'canceled'; render(el, job); });
  }
}

async function refreshFiles() {
  const { files } = await api('/api/files');
  const box = $('files');
  box.innerHTML = files.length ? '' : '<div class="tag">Downloads land here.</div>';
  for (const f of files.slice(0, 30)) {
    const d = document.createElement('div');
    const a = document.createElement('a');
    a.href = '/files/' + encodeURIComponent(f.name);
    a.textContent = f.name;
    const size = document.createElement('span');
    size.className = 'tag';
    size.textContent = ` (${(f.size / 1048576).toFixed(1)} MB) `;
    const del = document.createElement('button');
    del.className = 'ghost';
    del.textContent = 'delete';
    del.onclick = async () => {
      if (!confirm('Delete ' + f.name + '?')) return;
      await api('/api/files/' + encodeURIComponent(f.name), { method: 'DELETE' });
      refreshFiles();
    };
    d.append(a, size, del);
    box.append(d);
  }
}
(async () => { const { jobs } = await api('/api/jobs'); for (const j of jobs.reverse()) addJob(j); refreshFiles(); })();

// #demo: preload a sample link and probe it
if (location.hash === '#demo') {
  $('url').value = 'https://archive.org/details/BigBuckBunny_124';
  $('probeBtn').click();
}
