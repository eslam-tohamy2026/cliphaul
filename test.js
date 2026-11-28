'use strict';
const assert = require('assert');
const { curateFormats, buildArgs, parseProgress, fmtBytes, fmtDuration } = require('./lib');

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }

t('curateFormats picks heights and metadata', () => {
  const info = { title: 'Clip', uploader: 'Chan', duration: 62, thumbnail: 't.jpg',
    formats: [
      { format_id: '1', vcodec: 'avc1', acodec: 'mp4a', height: 1080 },
      { format_id: '2', vcodec: 'avc1', acodec: 'none', height: 720 },
      { format_id: '3', vcodec: 'none', acodec: 'mp4a' },
      { format_id: '4', vcodec: 'avc1', acodec: 'none', height: 480 },
    ] };
  const c = curateFormats(info);
  assert.strictEqual(c.title, 'Clip');
  assert.deepStrictEqual(c.videoHeights, [1080, 720, 480, 360, 240, 144]);
  assert.strictEqual(c.maxHeight, 1080);
  assert.strictEqual(c.hasAudio, true);
  assert.ok(c.audioFormats.includes('mp3'));
});

t('curateFormats audio-only source', () => {
  const c = curateFormats({ title: 'Pod', formats: [{ vcodec: 'none', acodec: 'mp4a' }] });
  assert.deepStrictEqual(c.videoHeights, []);
  assert.strictEqual(c.maxHeight, 0);
});

t('curateFormats empty formats', () => {
  const c = curateFormats({ title: 'X' });
  assert.deepStrictEqual(c.videoHeights, []);
  assert.strictEqual(c.title, 'X');
});

t('buildArgs audio mode', () => {
  const a = buildArgs({ url: 'https://x/v', mode: 'audio', audioFormat: 'flac', outDir: '/out', fragments: 8 });
  assert.ok(a.includes('-x'));
  assert.ok(a.includes('flac'));
  assert.strictEqual(a[a.length - 1], 'https://x/v');
  assert.strictEqual(a[a.length - 2], '--');
  assert.ok(!a.includes('--merge-output-format'));
});

t('buildArgs video mode quality cap', () => {
  const a = buildArgs({ url: 'u', mode: 'video', quality: 720, videoFormat: 'mp4', outDir: '/out', fragments: 4 });
  const fi = a.indexOf('-f');
  assert.ok(a[fi + 1].includes('height<=720'));
  assert.ok(a.includes('mp4'));
  assert.strictEqual(a[a.indexOf('-N') + 1], '4');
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

console.log(`\n${n}/15 tests passed`);
