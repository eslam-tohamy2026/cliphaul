'use strict';
// Shared pure helpers for cliphaui CLI and server. Zero dependencies.

const VIDEO_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];
const AUDIO_FORMATS = ['mp3', 'm4a', 'opus', 'flac', 'wav'];

// Curate the raw yt-dlp format list into simple picker options.
function curateFormats(info) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const heights = new Set();
  let hasAudioOnly = false;
  for (const f of formats) {
    // vcodec null means "unknown" (generic/archive.org), 'none' means explicitly no video
    const isVideo = (f.height != null && f.vcodec !== 'none') || (f.vcodec && f.vcodec !== 'none');
    if (isVideo && f.height) heights.add(f.height);
    if (!isVideo && f.acodec && f.acodec !== 'none') hasAudioOnly = true;
  }
  const maxHeight = heights.size ? Math.max(...heights) : 0;
  const video = VIDEO_HEIGHTS.filter((h) => h <= maxHeight);
  if (maxHeight && !video.includes(maxHeight)) video.push(maxHeight);
  video.sort((a, b) => b - a);
  return {
    title: info.title || null,
    uploader: info.uploader || info.channel || null,
    duration: info.duration || null,
    thumbnail: info.thumbnail || null,
    webpageUrl: info.webpage_url || null,
    maxHeight,
    hasAudio: formats.length > 0,
    videoHeights: video,
    audioFormats: AUDIO_FORMATS.slice(),
    isLive: !!info.is_live,
  };
}

// Build the yt-dlp argument list for one download job.
function buildArgs(opts) {
  const { url, mode, quality, audioFormat, videoFormat, outDir, fragments } = opts;
  const args = [
    '--no-playlist',
    '--newline',
    '--no-colors',
    '--no-warnings',
    '-N', String(fragments || 8),
    '-P', outDir,
    '-o', '%(title)s.%(ext)s',
  ];
  if (mode === 'audio') {
    args.push('-x', '--audio-format', audioFormat || 'mp3', '--audio-quality', '0');
  } else {
    const q = Number(quality) || 0;
    const vf = videoFormat === 'webm' ? 'webm' : 'mp4';
    const sel = q > 0
      ? `bv*[height<=${q}]+ba/b[height<=${q}]/bv*+ba/b`
      : 'bv*+ba/b';
    args.push('-f', sel, '--merge-output-format', vf);
  }
  args.push('--', url);
  return args;
}

// Parse one yt-dlp stdout line into a progress event, or null.
// Handles both --progress-template output and classic "[download] 42.1% of ~10MiB at 1MiB/s ETA 00:03".
function parseProgress(line) {
  let m = line.match(/^\[progress\]\s*([\d.]+)%?\s+(\d+)\s+(\d+|N\/A)\s+(\d+|N\/A)\s+(\d+|N\/A)/);
  if (m) {
    return {
      percent: parseFloat(m[1]),
      downloaded: Number(m[2]),
      total: m[3] === 'N/A' ? null : Number(m[3]),
      speed: m[4] === 'N/A' ? null : Number(m[4]),
      eta: m[5] === 'N/A' ? null : Number(m[5]),
    };
  }
  m = line.match(/\[download\]\s+([\d.]+)%\s+of\s+~?([\d.]+\s*\w+)(?:\s+at\s+([\d.]+\s*\w+\/s))?(?:\s+ETA\s+([\d:]+))?/);
  if (m) {
    return {
      percent: parseFloat(m[1]),
      totalText: m[2],
      speedText: m[3] || null,
      etaText: m[4] || null,
    };
  }
  m = line.match(/\[download\] Destination:\s+(.+)$/);
  if (m) return { destination: m[1] };
  m = line.match(/\[Merger\] Merging formats into "(.+)"$/);
  if (m) return { merging: m[1] };
  m = line.match(/\[ExtractAudio\] Destination:\s+(.+)$/);
  if (m) return { destination: m[1] };
  return null;
}

function fmtBytes(n) {
  if (n == null || isNaN(n)) return '';
  const u = ['B', 'KiB', 'MiB', 'GiB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

function fmtDuration(s) {
  if (s == null || isNaN(s)) return '';
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

module.exports = { curateFormats, buildArgs, parseProgress, fmtBytes, fmtDuration, VIDEO_HEIGHTS, AUDIO_FORMATS };
