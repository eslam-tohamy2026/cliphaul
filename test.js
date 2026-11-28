'use strict';
const assert = require('assert');
const {
  curateFormats, buildArgs, parseProgress, translateError, fmtBytes, fmtDuration,
  isHttpUrl, isValidQuality, isValidFormat, isValidSubLang, clampInt, VERSION,
} = require('./lib');

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }

t('version is 2.0.0', () => {
  assert.strictEqual(VERSION, '2.0.0');
  assert.strictEqual(require('./package.json').version, '2.0.0');
});

t('curateFormats picks heights and metadata', () => {
  const info = { title: 'Clip', uploader: 'Chan', duration: 62, thumbnail: 't.jpg',
    formats: [
      { format_id: '1', vcodec: 'avc1', acodec: 'mp4a', height: 1080, filesize: 1000000 },
      { format_id: '2', vcodec: 'avc1', acodec: 'none', height: 720 },
      { format_id: '3', vcodec: 'none', acodec: 'mp4a' },
      { format_id: '4', vcodec: 'avc1', acodec: 'none', height: 480 },
    ] };
  const c = curateFormats(info);
  assert.strictEqual(c.title, 'Clip');
  assert.deepStrictEqual(c.videoHeights, [1080, 720, 480, 360, 240, 144]);
  assert.strictEqual(c.maxHeight, 1080);
  assert.strictEqual(c.hasAudio, true);
  assert.strictEqual(c.hasAudioCertain, true);
  assert.strictEqual(c.audioUnknown, false);
  assert.strictEqual(c.hasVideo, true);
  assert.ok(c.audioFormats.includes('mp3'));
});

t('curateFormats audio-only source', () => {
  const c = curateFormats({ title: 'Pod', formats: [{ vcodec: 'none', acodec: 'mp4a' }] });
  assert.deepStrictEqual(c.videoHeights, []);
  assert.strictEqual(c.maxHeight, 0);
  assert.strictEqual(c.hasVideo, false);
  assert.strictEqual(c.hasAudio, true);
});

t('curateFormats empty formats', () => {
  const c = curateFormats({ title: 'X' });
  assert.deepStrictEqual(c.videoHeights, []);
  assert.strictEqual(c.title, 'X');
  assert.strictEqual(c.hasAudio, false);
  assert.strictEqual(c.hasVideo, false);
});

t('curateFormats video-only formats prove no audio', () => {
  const c = curateFormats({ title: 'V', formats: [
    { vcodec: 'avc1', acodec: 'none', height: 1080 },
    { vcodec: 'vp9', acodec: 'none', height: 720 },
  ] });
  assert.strictEqual(c.hasAudio, false);
  assert.strictEqual(c.hasAudioCertain, false);
  assert.strictEqual(c.audioUnknown, false);
  assert.strictEqual(c.hasVideo, true);
});

t('curateFormats archive.org fixture: null codecs mean unknown, not absent', () => {
  // Real yt-dlp output for archive.org Big Buck Bunny: vcodec/acodec are
  // null and audio_ext is 'none', yet the files do contain audio.
  const c = curateFormats({ title: 'Big Buck Bunny', duration: 596, uploader: 'jake@archive.org',
    formats: [
      { format_id: '0', ext: 'ogv', vcodec: null, acodec: null, video_ext: 'ogv', audio_ext: 'none', height: 300, filesize: 46935223 },
      { format_id: '1', ext: 'mp4', vcodec: null, acodec: null, video_ext: 'mp4', audio_ext: 'none', height: 360, filesize: 61878609 },
      { format_id: '2', ext: 'avi', vcodec: null, acodec: null, video_ext: 'avi', audio_ext: 'none', height: 720, filesize: 332243668 },
    ] });
  assert.strictEqual(c.maxHeight, 720);
  assert.deepStrictEqual(c.videoHeights, [720, 480, 360, 300, 240, 144]);
  assert.strictEqual(c.hasAudio, true); // not proven absent
  assert.strictEqual(c.hasAudioCertain, false);
  assert.strictEqual(c.audioUnknown, true);
  assert.strictEqual(c.approxSizeBytes, 332243668);
  assert.strictEqual(c.approxSize, '316.9 MiB');
});

t('curateFormats direct-file link: single generic format, no height', () => {
  const c = curateFormats({ title: 'Jellyfish_720_10s_1MB',
    webpageUrl: 'https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_1MB.mp4',
    formats: [{ format_id: 'mp4', ext: 'mp4', vcodec: null, video_ext: 'mp4', audio_ext: 'none', filesize_approx: null }] });
  assert.strictEqual(c.maxHeight, 0);
  assert.deepStrictEqual(c.videoHeights, []);
  assert.strictEqual(c.hasVideo, true);
  assert.strictEqual(c.hasAudio, true); // unknown, not proven absent
  assert.strictEqual(c.approxSizeBytes, null);
});

t('curateFormats sums best video + best audio sizes', () => {
  const c = curateFormats({ title: 'X', formats: [
    { vcodec: 'avc1', acodec: 'none', height: 1080, filesize: 8000000 },
    { vcodec: 'none', acodec: 'mp4a', filesize: 500000 },
  ] });
  assert.strictEqual(c.approxSizeBytes, 8500000);
});

t('curateFormats playlist detection', () => {
  const c = curateFormats({ _type: 'playlist', title: 'My list',
    entries: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] });
  assert.strictEqual(c.isPlaylist, true);
  assert.strictEqual(c.playlistCount, 3);
  assert.strictEqual(c.playlistTitle, 'My list');
  const single = curateFormats({ title: 'One', formats: [] });
  assert.strictEqual(single.isPlaylist, false);
  assert.strictEqual(single.playlistCount, null);
});

t('curateFormats subtitles', () => {
  const c = curateFormats({ title: 'X', subtitles: { en: [], es: [] }, automatic_captions: { en: [] } });
  assert.deepStrictEqual(c.subtitles, ['en', 'es']);
  assert.deepStrictEqual(c.autoCaptions, ['en']);
});

t('buildArgs audio mode', () => {
  const a = buildArgs({ url: 'https://x/v', mode: 'audio', audioFormat: 'flac', outDir: '/out', fragments: 8 });
  assert.ok(a.includes('-x'));
  assert.ok(a.includes('flac'));
  assert.strictEqual(a[a.length - 1], 'https://x/v');
  assert.strictEqual(a[a.length - 2], '--');
  assert.ok(!a.includes('--merge-output-format'));
  assert.ok(a.includes('--embed-metadata'));
  assert.ok(a.includes('--embed-thumbnail'));
  assert.ok(a.includes('--no-playlist'));
  assert.ok(a.includes('--retries'));
  assert.ok(a[a.indexOf('-o') + 1].includes('[%(id)s]'));
});

t('buildArgs video mode quality cap', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 720, videoFormat: 'mp4', outDir: '/out', fragments: 4 });
  const fi = a.indexOf('-f');
  assert.ok(a[fi + 1].includes('height<=720'));
  assert.ok(a.includes('mp4'));
  assert.strictEqual(a[a.indexOf('-N') + 1], '4');
  assert.ok(a.includes('--embed-chapters'));
});

t('buildArgs video best', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 0, videoFormat: 'webm', outDir: '/out', fragments: 8 });
  assert.ok(a[a.indexOf('-f') + 1].includes('bv*+ba'));
  assert.ok(a.includes('webm'));
});

t('buildArgs webm video format respected', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 1080, videoFormat: 'webm', outDir: '/o', fragments: 8 });
  assert.strictEqual(a[a.indexOf('--merge-output-format') + 1], 'webm');
});

t('buildArgs playlist mode drops --no-playlist and numbers files', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 0, videoFormat: 'mp4', outDir: '/o', fragments: 8, allowPlaylist: true });
  assert.ok(!a.includes('--no-playlist'));
  assert.ok(a[a.indexOf('-o') + 1].startsWith('%(playlist_index)'));
});

t('buildArgs subtitles', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 0, videoFormat: 'mp4', outDir: '/o', fragments: 8, subtitles: 'es' });
  assert.ok(a.includes('--write-subs'));
  assert.strictEqual(a[a.indexOf('--sub-langs') + 1], 'es');
  assert.ok(a.includes('--embed-subs'));
  const audio = buildArgs({ url: 'u', mode: 'audio', audioFormat: 'mp3', outDir: '/o', fragments: 8, subtitles: 'en' });
  assert.ok(audio.includes('--write-subs'));
  assert.ok(!audio.includes('--embed-subs'));
});

t('buildArgs clamps fragments', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 0, videoFormat: 'mp4', outDir: '/o', fragments: 99 });
  assert.strictEqual(a[a.indexOf('-N') + 1], '16');
});

t('buildArgs asks yt-dlp for machine-readable progress', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 0, videoFormat: 'mp4', outDir: '/o', fragments: 8 });
  assert.ok(a.includes('--progress-template'));
  assert.ok(a[a.indexOf('--progress-template') + 1].startsWith('[progress]'));
});

t('parseProgress template line', () => {
  const p = parseProgress('[progress]   42.5% 4456448 10479670 1258291.2 5');
  assert.strictEqual(p.percent, 42.5);
  assert.strictEqual(p.downloaded, 4456448);
  assert.strictEqual(p.total, 10479670);
  assert.strictEqual(p.speed, 1258291.2);
  assert.strictEqual(p.eta, 5);
});

t('parseProgress template line with unknown totals', () => {
  const p = parseProgress('[progress]   12.0% 1024 NA NA NA');
  assert.strictEqual(p.percent, 12);
  assert.strictEqual(p.downloaded, 1024);
  assert.strictEqual(p.total, null);
  assert.strictEqual(p.speed, null);
  assert.strictEqual(p.eta, null);
});

t('parseProgress classic line', () => {
  const p = parseProgress('[download]  42.5% of ~10.00MiB at  1.25MiB/s ETA 00:05');
  assert.strictEqual(p.percent, 42.5);
  assert.strictEqual(p.totalText, '10.00MiB');
  assert.strictEqual(p.speedText, '1.25MiB/s');
  assert.strictEqual(p.etaText, '00:05');
});

t('parseProgress 100 percent', () => {
  const p = parseProgress('[download] 100% of    1.03MiB in 00:00:01');
  assert.strictEqual(p.percent, 100);
});

t('parseProgress destination', () => {
  const p = parseProgress('[download] Destination: My Video.mp4');
  assert.strictEqual(p.destination, 'My Video.mp4');
});

t('parseProgress already downloaded', () => {
  const p = parseProgress('[download] My Video [abc123].mp4 has already been downloaded');
  assert.strictEqual(p.alreadyDownloaded, 'My Video [abc123].mp4');
});

t('parseProgress playlist item', () => {
  const p = parseProgress('[download] Downloading item 2 of 5');
  assert.strictEqual(p.playlistItem, 2);
  assert.strictEqual(p.playlistTotal, 5);
});

t('parseProgress merger', () => {
  const p = parseProgress('[Merger] Merging formats into "My Video.mp4"');
  assert.strictEqual(p.merging, 'My Video.mp4');
});

t('parseProgress extract audio', () => {
  const p = parseProgress('[ExtractAudio] Destination: Song.mp3');
  assert.strictEqual(p.destination, 'Song.mp3');
});

t('parseProgress noise returns null', () => {
  assert.strictEqual(parseProgress('[youtube] Extracting URL: abc'), null);
  assert.strictEqual(parseProgress(''), null);
});

t('translateError bot check is not a private video', () => {
  const msg = translateError('ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.');
  assert.ok(msg.includes('bot check'));
  assert.ok(!msg.includes('private'));
});

t('translateError common cases', () => {
  assert.ok(translateError('ERROR: Private video').includes('private'));
  assert.ok(translateError('ERROR: This video is not available in your country').includes('region'));
  assert.ok(translateError('ERROR: HTTP Error 403: Forbidden').includes('403'));
  assert.ok(translateError('ERROR: Unsupported URL: https://example.com').includes('not supported'));
  assert.ok(translateError('ERROR: Postprocessing: WARNING: unable to obtain file audio codec with ffprobe').includes('no audio track'));
  assert.ok(translateError('ERROR: [generic] foo: Unable to download webpage: The read operation timed out').includes('Network problem'));
  assert.strictEqual(translateError(''), 'Something went wrong. Try the link again.');
  assert.ok(translateError('ERROR: something totally new broke').includes('something totally new broke'));
});

t('validation helpers', () => {
  assert.strictEqual(isHttpUrl('https://example.com/v'), true);
  assert.strictEqual(isHttpUrl('http://localhost:8080/x'), true);
  assert.strictEqual(isHttpUrl('javascript:alert(1)'), false);
  assert.strictEqual(isHttpUrl('ftp://example.com/f'), false);
  assert.strictEqual(isHttpUrl('not a url'), false);
  assert.strictEqual(isHttpUrl(''), false);
  assert.strictEqual(isValidQuality(0), true);
  assert.strictEqual(isValidQuality(720), true);
  assert.strictEqual(isValidQuality(999), false);
  assert.strictEqual(isValidQuality('720'), true);
  assert.strictEqual(isValidQuality(NaN), false);
  assert.strictEqual(isValidFormat('video', 'mp4'), true);
  assert.strictEqual(isValidFormat('video', 'mp3'), false);
  assert.strictEqual(isValidFormat('audio', 'flac'), true);
  assert.strictEqual(isValidFormat('audio', 'webm'), false);
  assert.strictEqual(isValidFormat('audio', 'xyz'), false);
  assert.strictEqual(isValidSubLang('en'), true);
  assert.strictEqual(isValidSubLang('pt-BR'), true);
  assert.strictEqual(isValidSubLang('zh-Hans'), true);
  assert.strictEqual(isValidSubLang('english'), false);
  assert.strictEqual(isValidSubLang('../../etc'), false);
  assert.strictEqual(clampInt(99, 1, 10, 3), 10);
  assert.strictEqual(clampInt(0, 1, 10, 3), 1);
  assert.strictEqual(clampInt('abc', 1, 10, 3), 3);
  assert.strictEqual(clampInt(5, 1, 10, 3), 5);
});

t('fmtBytes', () => {
  assert.strictEqual(fmtBytes(500), '500 B');
  assert.strictEqual(fmtBytes(2048), '2.0 KiB');
  assert.strictEqual(fmtBytes(5242880), '5.0 MiB');
  assert.strictEqual(fmtBytes(null), '');
});

t('fmtDuration', () => {
  assert.strictEqual(fmtDuration(65), '1:05');
  assert.strictEqual(fmtDuration(3661), '1:01:01');
  assert.strictEqual(fmtDuration(null), '');
});

console.log(`\n${n}/${n} tests passed`);
