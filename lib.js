'use strict';
// Shared pure helpers for the cliphaul CLI and server. Zero dependencies.
//
// cliphaul is a small front-end for yt-dlp and ffmpeg: it turns a link into
// simple quality/format choices, then hands the pick back to yt-dlp to do
// the actual downloading. Nothing here talks to a video site directly.

const VERSION = '2.0.0';

const VIDEO_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];
const AUDIO_FORMATS = ['mp3', 'm4a', 'opus', 'flac', 'wav'];
const VIDEO_FORMATS = ['mp4', 'webm'];

// Machine-readable progress lines. yt-dlp is asked for this template in
// buildArgs; the classic "[download] 42.1% of ..." lines are still parsed
// as a fallback for older yt-dlp versions that ignore the template.
const PROGRESS_TEMPLATE =
  '[progress] %(progress._percent_str)s %(progress.downloaded_bytes)s ' +
  '%(progress.total_bytes)s %(progress.speed)s %(progress.eta)s';

// --- validation -----------------------------------------------------------

// Only plain http(s) links. Anything else (ftp:, javascript:, a bare word)
// is rejected before it ever reaches yt-dlp.
function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch { return false; }
}

// 0 means "best available". Any other value must be a height we offer.
function isValidQuality(q) {
  const n = Number(q);
  return Number.isInteger(n) && (n === 0 || VIDEO_HEIGHTS.includes(n));
}

// mode is 'video' or 'audio'; fmt must be one of the formats we offer.
function isValidFormat(mode, fmt) {
  if (typeof fmt !== 'string') return false;
  return mode === 'audio' ? AUDIO_FORMATS.includes(fmt) : VIDEO_FORMATS.includes(fmt);
}

// Clamp an integer into [min, max], falling back to def when unparseable.
function clampInt(value, min, max, def) {
  const n = Number(value);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

// A subtitle language code: "en", "es", "pt-BR", "zh-Hans" and the like.
function isValidSubLang(lang) {
  return typeof lang === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(lang);
}

// --- probe results --------------------------------------------------------

// Curate the raw yt-dlp format list into simple picker options.
function curateFormats(info) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const heights = new Set();
  let hasVideo = false;
  let hasAudio = false;
  let hasAudioCertain = false;
  let bestVideoSize = null;
  let bestAudioSize = null;
  let combinedSize = null;
  for (const f of formats) {
    // 'none' means the extractor proved the stream is absent (a YouTube
    // video-only format reports acodec 'none'). null / missing means the
    // extractor did not say — archive.org and direct-file links leave the
    // codec fields blank even when the file does have audio. So absence
    // must be proven, never assumed: hasAudio is true unless every format
    // explicitly declares acodec 'none'. hasAudioCertain is only true when
    // a format names a real audio codec.
    const noVideo = f.vcodec === 'none' || f.video_ext === 'none';
    const noAudio = f.acodec === 'none';
    const v = !noVideo;
    const a = !noAudio;
    if (v) hasVideo = true;
    if (a) hasAudio = true;
    if (f.acodec && f.acodec !== 'none') hasAudioCertain = true;
    if (v && f.height) heights.add(f.height);
    const size = f.filesize || f.filesize_approx || null;
    if (v && !a && size != null && (bestVideoSize == null || size > bestVideoSize)) bestVideoSize = size;
    if (a && !v && size != null && (bestAudioSize == null || size > bestAudioSize)) bestAudioSize = size;
    if (v && a && size != null && (combinedSize == null || size > combinedSize)) combinedSize = size;
  }
  const maxHeight = heights.size ? Math.max(...heights) : 0;
  // Offer the standard caps up to the source maximum, plus any unusual
  // height the source itself ships (archive.org serves a 300p file, for
  // example) so no real option is hidden from the picker.
  const video = [...new Set([...VIDEO_HEIGHTS.filter((h) => h <= maxHeight), ...heights])]
    .sort((a, b) => b - a);

  // Rough size of the best download, so the picker can show it up front.
  // Video + audio arrive as separate streams on most sites, so add the best
  // of each; a single combined file reports its own size instead.
  let approxSize = null;
  if (combinedSize != null) approxSize = combinedSize;
  else if (bestVideoSize != null || bestAudioSize != null) {
    approxSize = (bestVideoSize || 0) + (bestAudioSize || 0);
  }

  const entries = Array.isArray(info.entries) ? info.entries : null;
  const isPlaylist = info._type === 'playlist' || entries !== null;
  const subtitles = info.subtitles && typeof info.subtitles === 'object'
    ? Object.keys(info.subtitles).slice(0, 20) : [];
  const autoCaptions = info.automatic_captions && typeof info.automatic_captions === 'object'
    ? Object.keys(info.automatic_captions).slice(0, 20) : [];

  return {
    title: info.title || null,
    uploader: info.uploader || info.channel || null,
    duration: info.duration || null,
    thumbnail: info.thumbnail || null,
    webpageUrl: info.webpage_url || null,
    maxHeight,
    hasVideo,
    hasAudio,
    hasAudioCertain,
    audioUnknown: hasAudio && !hasAudioCertain,
    videoHeights: video,
    audioFormats: AUDIO_FORMATS.slice(),
    approxSizeBytes: approxSize,
    approxSize: approxSize != null ? fmtBytes(approxSize) : null,
    isLive: !!info.is_live,
    isPlaylist,
    playlistCount: isPlaylist
      ? (entries ? entries.length : (info.playlist_count || null))
      : null,
    playlistTitle: isPlaylist ? (info.title || null) : null,
    subtitles,
    autoCaptions,
  };
}

// --- download arguments ---------------------------------------------------

// Build the yt-dlp argument list for one download job.
// opts: { url, mode, quality, audioFormat, videoFormat, outDir, fragments,
//         allowPlaylist, subtitles } — subtitles is a language code or falsy.
function buildArgs(opts) {
  const { url, mode, quality, audioFormat, videoFormat, outDir, fragments } = opts;
  const args = [];
  if (!opts.allowPlaylist) args.push('--no-playlist');
  args.push(
    '--newline',
    '--no-colors',
    '--no-warnings',
    '--retries', '10',
    '--fragment-retries', '10',
    '--socket-timeout', '60',
    '--progress-template', PROGRESS_TEMPLATE,
    '-N', String(clampInt(fragments, 1, 16, 8)),
    '-P', outDir,
    '-o', opts.allowPlaylist
      ? '%(playlist_index)02d - %(title)s [%(id)s].%(ext)s'
      : '%(title)s [%(id)s].%(ext)s',
  );
  if (mode === 'audio') {
    args.push('-x', '--audio-format', audioFormat || 'mp3', '--audio-quality', '0',
      '--embed-metadata', '--embed-thumbnail');
  } else {
    const q = Number(quality) || 0;
    const vf = videoFormat === 'webm' ? 'webm' : 'mp4';
    const sel = q > 0
      ? `bv*[height<=${q}]+ba/b[height<=${q}]/bv*+ba/b`
      : 'bv*+ba/b';
    args.push('-f', sel, '--merge-output-format', vf,
      '--embed-metadata', '--embed-chapters');
  }
  if (opts.subtitles) {
    args.push('--write-subs', '--sub-langs', opts.subtitles);
    if (mode !== 'audio') args.push('--embed-subs');
  }
  args.push('--', url);
  return args;
}

// --- progress parsing -----------------------------------------------------

// Parse one yt-dlp stdout line into a progress event, or null.
// Handles the --progress-template output, the classic "[download] 42.1% of
// ~10MiB at 1MiB/s ETA 00:03" lines, and the destination/merger lines.
function parseProgress(line) {
  let m = line.match(/^\[progress\]\s*([\d.]+)%\s+(\d+|NA|N\/A)\s+(\d+|NA|N\/A)\s+([\d.]+|NA|N\/A)\s+(\d+|NA|N\/A)/);
  if (m) {
    const num = (s) => (s === 'NA' || s === 'N/A' ? null : Number(s));
    return {
      percent: parseFloat(m[1]),
      downloaded: num(m[2]),
      total: num(m[3]),
      speed: num(m[4]),
      eta: num(m[5]),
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
  m = line.match(/\[download\] (.+) has already been downloaded$/);
  if (m) return { alreadyDownloaded: m[1] };
  m = line.match(/\[download\] Downloading item (\d+) of (\d+)/);
  if (m) return { playlistItem: Number(m[1]), playlistTotal: Number(m[2]) };
  m = line.match(/\[Merger\] Merging formats into "(.+)"$/);
  if (m) return { merging: m[1] };
  m = line.match(/\[ExtractAudio\] Destination:\s+(.+)$/);
  if (m) return { destination: m[1] };
  return null;
}

// --- friendly errors ------------------------------------------------------

// yt-dlp's raw errors are written for its own users. Translate the common
// ones into plain language; anything unknown comes back trimmed, last line
// first, so the user still sees the real reason.
function translateError(text) {
  const raw = String(text || '').trim();
  if (!raw) return 'Something went wrong. Try the link again.';
  const last = raw.split('\n').map((l) => l.trim()).filter(Boolean).pop() || raw;
  const low = last.toLowerCase();
  const has = (...needles) => needles.some((n) => low.includes(n));
  if (has('unsupported url', 'no video formats found')) {
    return 'That link is not supported. Check the address, or try a link from a site yt-dlp supports.';
  }
  if (has('sign in to confirm you’re not a bot', 'sign in to confirm you are not a bot', 'confirm you’re not a bot')) {
    return 'The site is showing a bot check for this network and cliphaul does not use logins or cookies, so this link cannot be fetched from here right now. Try again later, from a different network, or use a link from another site.';
  }
  if (has('private video', 'login required', 'sign in to confirm', 'log in to confirm', 'this video is private')) {
    return 'This video is private or needs a login. cliphaul only downloads publicly accessible videos, so it cannot fetch it.';
  }
  if (/\bage\b|age-gated|age restricted|age-restricted/.test(low)) {
    return 'This video is age-restricted and needs a signed-in account, which cliphaul does not use.';
  }
  if (has('geo', 'not available in your country', 'blocked in your country', 'uploader has not made this video available in your country')) {
    return 'This video is blocked in your region.';
  }
  if (has('video unavailable', 'removed by the uploader', 'deleted', 'this video is no longer available')) {
    return 'This video is unavailable — it may have been removed or made private.';
  }
  if (has('unable to obtain file audio codec', 'no audio')) {
    return 'This video has no audio track to extract. Try downloading it as video instead.';
  }
  if (has('requested format is not available', 'no formats found', 'format is not available')) {
    return 'The quality or format you picked is not available for this video. Try "Best available".';
  }
  if (has('timed out', 'connection reset', 'connection refused', 'network is unreachable', 'temporary failure in name resolution', 'failed to establish a new connection')) {
    return 'Network problem while reaching that site. Check your connection and try again.';
  }
  if (has('http error 403', 'error 403')) {
    return 'The site refused the request (HTTP 403). It may be blocking automated access right now — try again later.';
  }
  if (has('http error 404', 'error 404')) {
    return 'That page was not found (HTTP 404). Check the link.';
  }
  if (has('http error 429', 'too many requests')) {
    return 'The site is rate-limiting requests right now. Wait a few minutes and try again.';
  }
  if (has('ffmpeg', 'ffprobe')) {
    return `A conversion step failed: ${last.slice(0, 200)}`;
  }
  return last.slice(0, 300);
}

// --- formatting -----------------------------------------------------------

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

module.exports = {
  VERSION, VIDEO_HEIGHTS, AUDIO_FORMATS, VIDEO_FORMATS, PROGRESS_TEMPLATE,
  isHttpUrl, isValidQuality, isValidFormat, isValidSubLang, clampInt,
  curateFormats, buildArgs, parseProgress, translateError, fmtBytes, fmtDuration,
};
