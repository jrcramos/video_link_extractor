// Unit tests of the add-on readers that need no browser (addon3-parse.js, addon3-text.js, addon4-popup.js, addon7-rules.js, addon7-worker.js).
// Run: node tests/unit.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');

const root = path.join(__dirname, '..');
['addon3-parse.js', 'addon3-text.js', 'addon4-popup.js'].forEach((f) => vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f }));
const P = globalThis.__VLE_X3_PARSE__;
const T = globalThis.__VLE_X3_TEXT__;
const X4 = globalThis.__VLE_X4_POPUP__;
const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const BASE = 'https://cdn.example.test/vod/';

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL ${name}\n`, e);
    process.exitCode = 1;
  }
};

test('codec / HDR / audio tags', () => {
  assert.deepEqual(P.techTags('hvc1.2.4.L150.B0,ec-3', 'PQ'), ['HEVC', 'HDR10', 'E-AC-3']);
  assert.deepEqual(P.techTags('dvh1.05.06,ec+3'), ['Dolby Vision', 'Atmos', 'E-AC-3']);
  assert.deepEqual(P.techTags('avc1.640028,mp4a.40.2'), ['H.264', 'AAC']);
  assert.deepEqual(P.techTags('av01.0.05M.08,opus', 'HLG'), ['AV1', 'HLG', 'Opus']);
  assert.deepEqual(P.techTags('mp4a.40.5'), ['HE-AAC']);
  assert.deepEqual(P.techTags(''), []);
});

test('HLS master: tech, HDR per quality, I-frames, images, session data, steering', () => {
  const h = P.hls(fixture('master.m3u8'), `${BASE}master.m3u8`);
  assert.equal(h.master, true);
  assert.equal(h.first, `${BASE}media.m3u8`);
  assert.deepEqual(h.tech, ['HEVC', 'H.264', 'HDR10', 'Atmos', 'E-AC-3', 'AAC']);
  assert.equal(h.vt[`${BASE}media.m3u8`], 'HDR10');
  assert.equal(h.vt[`${BASE}media_1080.m3u8`], undefined);
  assert.deepEqual(h.iframes, [{ url: `${BASE}iframes_720.m3u8`, height: 720, bandwidth: 300000, codecs: 'avc1.64001f' }]);
  assert.deepEqual(h.images, [{ url: `${BASE}thumbs.m3u8`, resolution: '320x180' }]);
  assert.equal(h.session.length, 2);
  assert.deepEqual(h.session[0], { id: 'com.example.title', value: 'Test Programme', uri: '' });
  assert.equal(h.session[1].uri, `${BASE}chapters.json`);
  assert.deepEqual(h.steering, { uri: 'https://cdn.example.test/steering?video=1', pathway: 'CDN-A' });
  assert.deepEqual(h.pathways, ['CDN-A', 'CDN-B']);
  assert.equal(h.ad, null);
});

test('HLS media playlist: ad cues, low latency', () => {
  const h = P.hls(fixture('media.m3u8'), `${BASE}media.m3u8`);
  assert.equal(h.master, false);
  assert.equal(h.ll, true);
  assert.deepEqual(h.ad, { n: 2, kind: 'cue' });
  assert.equal(P.hls('not a playlist', BASE), null);
});

test('DASH: tracks, templates, timeline, ads, HDR, Atmos, thumbnails', () => {
  const d = P.dash(fixture('manifest.mpd'), `${BASE}manifest.mpd`);
  assert.equal(d.live, false);
  assert.equal(d.periods, 2);
  assert.deepEqual(d.ad, { n: 1, kind: 'scte35' });
  assert.deepEqual(d.tech, ['HEVC', 'H.264', 'HDR10', 'Atmos', 'E-AC-3']);
  assert.deepEqual(d.thumbs, [{ url: `${BASE}dash/thumbs/$Number$.jpg`, w: 320, h: 180 }]);
  const v1080 = d.tracks.find((t) => t.id === 'v1080');
  assert.equal(v1080.parts.length, 2, 'one part per period');
  assert.equal(v1080.parts[0].n, 10);
  assert.equal(v1080.parts[1].start, 11);
  assert.equal(v1080.parts[1].n, 5, 'period 2 lasts 20 s');
  const segs = P.dashSegments(v1080);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].init, `${BASE}dash/v1080/init.mp4`);
  assert.equal(segs[0].segments[0].url, `${BASE}dash/v1080/seg-00001.m4s`);
  assert.equal(segs[1].segments[4].url, `${BASE}dash/v1080/seg-00015.m4s`);
  const audio = d.tracks.find((t) => t.kind === 'audio');
  assert.equal(audio.language, 'en');
  assert.deepEqual(audio.tags, ['E-AC-3']);
  const aseg = P.dashSegments(audio)[0].segments;
  assert.equal(aseg.length, 10);
  assert.equal(aseg[1].url, `${BASE}dash/a1/192000.m4s`);
  assert.equal(aseg[1].dur, 4);
  const m3u8 = P.dashPlaylist(v1080, 'ffmpeg -i x');
  assert.match(m3u8, /^#EXTM3U\n/);
  assert.match(m3u8, /#EXT-X-MAP:URI="https:\/\/cdn\.example\.test\/vod\/dash\/v1080\/init\.mp4"/);
  assert.match(m3u8, /#EXT-X-DISCONTINUITY/);
  assert.match(m3u8, /# ffmpeg -i x/);
  assert.equal((m3u8.match(/^#EXTINF:4\.000,$/gm) || []).length, 15);
  assert.match(m3u8, /#EXT-X-ENDLIST\n$/);
});

test('DASH: one file per track, SegmentList', () => {
  const d = P.dash(fixture('single.mpd'), `${BASE}single.mpd`);
  assert.equal(d.tracks.length, 3);
  assert.equal(d.tracks[0].url, `${BASE}video_720.mp4`);
  assert.deepEqual(d.tracks[0].tags, ['AV1']);
  assert.equal(d.tracks[1].url, `${BASE}audio_de.mp4`);
  assert.equal(d.tracks[1].language, 'de');
  const list = P.dashSegments(d.tracks[2]);
  assert.equal(list[0].init, `${BASE}list/init.mp4`);
  assert.deepEqual(list[0].segments.map((s) => s.url), [`${BASE}list/s1.m4s`, `${BASE}list/s2.m4s`, `${BASE}list/s3.m4s`]);
});

test('DASH: big Unix-time timeline ($Time$ beyond 2^53)', () => {
  const mpd = '<MPD type="static" mediaPresentationDuration="PT8S"><Period><AdaptationSet mimeType="video/mp4"><SegmentTemplate media="v/$Time$.m4s" timescale="10000000"><SegmentTimeline><S t="17000000000000000001" d="40000000" r="1"/></SegmentTimeline></SegmentTemplate><Representation id="v" bandwidth="1"/></AdaptationSet></Period></MPD>';
  const d = P.dash(mpd, BASE);
  const segs = P.dashSegments(d.tracks[0])[0].segments;
  assert.equal(segs[0].url, `${BASE}v/17000000000000000001.m4s`);
  assert.equal(segs[1].url, `${BASE}v/17000000000040000001.m4s`);
});

test('DASH: live manifest has no exportable list', () => {
  const mpd = '<MPD type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z"><Period start="PT0S"><AdaptationSet mimeType="video/mp4"><SegmentTemplate media="v/$Number$.m4s" duration="4" startNumber="1"/><Representation id="v" bandwidth="1"/></AdaptationSet></Period></MPD>';
  const d = P.dash(mpd, BASE);
  assert.equal(d.live, true);
  assert.equal(d.tracks[0].parts.length, 0);
});

test('Smooth Streaming and HDS', () => {
  const s = P.smooth(fixture('smooth.xml'));
  assert.equal(s.duration, 121);
  assert.equal(s.live, false);
  assert.equal(s.variants.type, 'mss');
  assert.equal(s.variants.items.length, 3);
  assert.equal(s.variants.items[0].height, 720);
  assert.equal(s.variants.items[2].kind, 'audio');
  assert.equal(s.variants.items[2].language, 'en');
  assert.deepEqual(s.tech, ['H.264', 'AAC']);
  const f = P.hds(fixture('clip.f4m'));
  assert.equal(f.duration, 95.5);
  assert.equal(f.variants.items.length, 2);
  assert.equal(f.variants.items[0].bandwidth, 1500000);
  assert.equal(P.smooth('<MPD/>'), null);
});

test('MP4 / WebM header formats', () => {
  const box = (type, payload) => {
    const b = Buffer.alloc(8 + payload.length);
    b.writeUInt32BE(8 + payload.length, 0);
    b.write(type, 4, 'latin1');
    payload.copy(b, 8);
    return b;
  };
  const stsd = box('stsd', Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box('hvc1', Buffer.alloc(20))]));
  const colr = box('colr', Buffer.concat([Buffer.from('nclx', 'latin1'), Buffer.from([0, 9, 0, 16, 0, 9, 0x80])]));
  const mp4 = Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('moov', Buffer.concat([stsd, colr, Buffer.alloc(16)]))]);
  assert.deepEqual(P.fileTech(new Uint8Array(mp4)), ['HEVC', 'HDR10']);
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20), Buffer.from('V_VP9\0\0A_OPUS', 'latin1'), Buffer.alloc(20)]);
  assert.deepEqual(P.fileTech(new Uint8Array(webm)), ['VP9', 'Opus']);
  assert.deepEqual(P.fileTech(new Uint8Array(40)), []);
});

test('VAST, feeds and playlists', () => {
  const page = 'https://www.example.test/watch/1';
  assert.equal(T.kindOf(fixture('vast.xml')), 'vast');
  assert.deepEqual(T.vastMedia(fixture('vast.xml'), page), ['https://www.example.test/ads/ad-720.mp4', 'https://www.example.test/ads/ad.m3u8', 'https://www.example.test/ads/ad-mezz.mp4']);
  assert.equal(T.kindOf(fixture('feed.xml')), 'rss');
  assert.deepEqual(T.feedMedia(fixture('feed.xml'), page), [
    { url: 'https://www.example.test/pod/episode-2.mp3?src=rss', kind: 'audio' },
    { url: 'https://media.example.test/pod/episode-1', kind: 'audio' },
    { url: 'https://www.example.test/pod/episode-1-video.mp4', kind: 'video' }
  ]);
  assert.equal(T.kindOf(fixture('list.pls')), 'pls');
  assert.deepEqual(T.playlistUrls(fixture('list.pls'), page), ['https://www.example.test/radio/station.mp3', 'https://www.example.test/radio/station.ogg']);
  assert.equal(T.kindOf(fixture('list.xspf')), 'xspf');
  assert.deepEqual(T.playlistUrls(fixture('list.xspf'), page), ['https://www.example.test/music/track-1.flac', 'https://www.example.test/music/track-2.opus']);
  assert.equal(T.kindOf(fixture('list.asx')), 'asx');
  assert.deepEqual(T.playlistUrls(fixture('list.asx'), page), ['https://www.example.test/radio/asx-stream.mp3']);
  assert.equal(T.kindOf('<html><body>hi</body></html>'), '');
  assert.equal(T.kindOf('{"json": true, "a": 1}'), '');
});

test('addon4: no page link on sites yt-dlp has no extractor for', () => {
  assert.equal(X4.pageLink('https://www.example.test/watch?v=abcdefghijk'), null);
  assert.equal(X4.pageLink('https://example.com/video/123'), null);
  assert.equal(X4.pageLink('chrome://extensions/'), null);
  assert.equal(X4.pageLink('not a url'), null);
});

// i18n: every language file lists the texts of locales/keys.js in the same order, with the same values ({0}...) and
// the same HTML tags
test('i18n: language files line up with locales/keys.js', () => {
  const load = (f) => {
    const ctx = {};
    ctx.globalThis = ctx;
    vm.runInNewContext(fs.readFileSync(path.join(root, 'locales', f), 'utf8'), ctx, { filename: f });
    return ctx;
  };
  const keys = load('keys.js').__VLE_I18N_KEYS__;
  assert.ok(Array.isArray(keys) && keys.length > 300);
  assert.equal(new Set(keys).size, keys.length, 'no text twice in keys.js');
  const values = (s) => (s.match(/\{t?\d\}/g) || []).map((x) => x.replace(/\D/g, '')).sort().join();
  const tags = (s) => (s.match(/<\/?[a-z]+>/g) || []).join();
  const files = fs.readdirSync(path.join(root, 'locales')).filter((f) => /^[a-z]{2}\.js$/.test(f));
  const i18n = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');
  files.forEach((f) => {
    const loc = load(f).__VLE_LOCALE__;
    const code = f.slice(0, 2);
    assert.ok(i18n.includes(`${code}: '`), `${f}: listed in i18n.js`);
    assert.equal(loc.lang, code, `${f}: lang`);
    assert.equal(loc.texts.length, keys.length, `${f}: ${loc.texts.length} texts, keys.js has ${keys.length}`);
    keys.forEach((k, i) => {
      const t = loc.texts[i];
      assert.equal(typeof t, 'string', `${f} #${i}`);
      assert.equal(values(t), values(k), `${f} #${i}: values of ${JSON.stringify(k)} in ${JSON.stringify(t)}`);
      assert.equal(tags(t), tags(k), `${f} #${i}: tags of ${JSON.stringify(k)}`);
      if (/^[).",]/.test(k)) assert.equal(t[0], k[0], `${f} #${i}: starts like ${JSON.stringify(k)}`);
    });
  });
  assert.ok(files.length >= 9, `${files.length} languages`);
});

// ---- add-on modules 23-26 (addon7-rules.js, addon7-worker.js), in a context with the worker's functions stubbed
const x7 = (() => {
  const on = { addListener() {} };
  const ctx = {
    URL, console, setTimeout,
    chrome: { webRequest: { onHeadersReceived: on, onBeforeSendHeaders: on }, runtime: { onMessage: on }, storage: { local: { get() {} }, onChanged: on } },
    addLinkToTab() {}, normalizeUrl: (u) => u
  };
  ctx.self = ctx;
  ctx.globalThis = ctx;
  ['addon7-rules.js', 'addon7-worker.js'].forEach((f) => vm.runInNewContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  return { R: ctx.__VLE_X7_RULES__, W: ctx.__VLE_X7_WORKER__ };
})();

test('module 26: your patterns', () => {
  const { R } = x7;
  const c = R.compile('# a comment\n\nexample.com/api/*/stream\n/(^https://cdn\\.example\\.test/v/[^?]+\\.mp4\\?k=\\w+)&bytestart=\\d+.*/i\n/(unclosed/\n');
  assert.equal(c.rules.length, 2);
  assert.deepEqual(Array.from(c.bad), ['/(unclosed/']);
  assert.equal(R.match(c.rules, 'https://www.EXAMPLE.com/api/v2/stream?id=1'), 'https://www.EXAMPLE.com/api/v2/stream?id=1');
  assert.equal(R.match(c.rules, 'https://example.com/api/stream'), '', 'the * stands for some text between the slashes');
  assert.equal(R.match(c.rules, 'https://cdn.example.test/v/a.mp4?k=x1&bytestart=100&byteend=200'), 'https://cdn.example.test/v/a.mp4?k=x1');
  assert.equal(R.match(c.rules, 'https://other.example.test/a.mp4'), '');
  assert.equal(R.match(R.compile('/^(javascript:.*)$/').rules, 'javascript:alert(1)'), '', 'only web addresses are listed');
  assert.equal(R.matches(R.compile('*/ads/*').rules, 'https://example.com/ads/x.mp4'), true);
  assert.equal(R.matches(R.compile('').rules, 'https://example.com/ads/x.mp4'), false);
  assert.deepEqual(Array.from(R.clean('  a \n\n b\n')), ["a", "b"]);
});

test('module 23: the whole file for byte-range pieces', () => {
  const { W } = x7;
  assert.equal(W.wholeFileUrl('https://cdn.example.test/v/a.mp4?oh=1&bytestart=0&byteend=812345'), 'https://cdn.example.test/v/a.mp4?oh=1');
  assert.equal(W.wholeFileUrl('https://cdn.example.test/v/a.mp4?byte_start=5&byte_end=&x=1'), 'https://cdn.example.test/v/a.mp4?x=1');
  assert.equal(W.wholeFileUrl('https://cdn.example.test/v/a.mp4?bytes=0-1023'), 'https://cdn.example.test/v/a.mp4');
  assert.equal(W.wholeFileUrl('https://cdn.example.test/v/a.mp4?bytestart=abc'), '', 'only numbers are a range');
  assert.equal(W.wholeFileUrl('https://cdn.example.test/v/a.mp4?start=0&end=100'), '', 'other names are left alone');
});

test('module 25: a playlist made in memory', () => {
  const { W } = x7;
  const media = W.readPlaylist([
    '#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.test/k1"',
    '#EXT-X-MAP:URI="//cdn.example.test/v/init.mp4"', '#EXTINF:4.0,', 'https://cdn.example.test/v/s1.m4s', '#EXTINF:3.5,', '//cdn.example.test/v/s2.m4s', '#EXT-X-ENDLIST'
  ].join('\n'), '', 'https://www.example.test/watch');
  assert.equal(media.master, false);
  assert.deepEqual(Array.from(media.pieces), ['https://cdn.example.test/v/s1.m4s', 'https://cdn.example.test/v/s2.m4s']);
  assert.equal(media.map, 'https://cdn.example.test/v/init.mp4');
  assert.equal(media.unusable, 0);
  assert.equal(media.total, 7.5);
  assert.equal(media.endlist, true);
  assert.ok(media.text.includes('#EXT-X-MAP:URI="https://cdn.example.test/v/init.mp4"') && media.text.includes('\nhttps://cdn.example.test/v/s2.m4s\n'));
  const relative = W.readPlaylist('#EXTM3U\n#EXTINF:4,\nseg1.ts\n', '', 'https://www.example.test/watch');
  assert.equal(relative.unusable, 1, 'a piece named relative to a blob: cannot be fetched');
  const blobKey = W.readPlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="blob:https://www.example.test/1"\n#EXTINF:4,\nhttps://cdn.example.test/a.ts\n', '', '');
  assert.equal(blobKey.unusable, 1, 'a key the extension cannot fetch');
  const master = W.readPlaylist([
    '#EXTM3U', '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="https://cdn.example.test/audio.m3u8"',
    '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="https://cdn.example.test/iframes.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000', 'v/720.m3u8', '#EXT-X-STREAM-INF:BANDWIDTH=400000', 'blob:https://www.example.test/2'
  ].join('\n'), 'https://api.example.test/play/', '');
  assert.equal(master.master, true);
  assert.deepEqual(Array.from(master.named), ['https://cdn.example.test/audio.m3u8', 'https://api.example.test/play/v/720.m3u8']);
  assert.equal(W.readPlaylist('not a playlist', '', ''), null);
});

// ---- add-on modules 27-34 (addon9-worker.js pure helpers)
const x9 = (() => {
  const on = { addListener() {} };
  const ctx = {
    URL, console, setTimeout, clearTimeout,
    chrome: {
      webRequest: { onHeadersReceived: on, onBeforeSendHeaders: on, onBeforeRedirect: on, onCompleted: on, onErrorOccurred: on },
      runtime: { onMessage: on }, tabs: { onRemoved: on }
    },
    addLinkToTab() {}, normalizeUrl: (u) => u, IN_INCOGNITO: false
  };
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'addon9-worker.js'), 'utf8'), ctx, { filename: 'addon9-worker.js' });
  return ctx.__VLE_X9_WORKER__;
})();

test('modules 28/32/33: binary magic-byte sniffing & HTML entity decoding', () => {
  const mp4 = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
  assert.deepEqual({ ...x9.detectMagic(mp4) }, { kind: 'mp4', mediaKind: 'video' });
  const m4a = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0]);
  assert.deepEqual({ ...x9.detectMagic(m4a) }, { kind: 'mp4', mediaKind: 'audio' });
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual({ ...x9.detectMagic(webm) }, { kind: 'webm', mediaKind: 'video' });
  const spoofedTs = new Uint8Array(8 + 188 * 3);
  spoofedTs.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  spoofedTs[8] = 0x47; spoofedTs[8 + 188] = 0x47; spoofedTs[8 + 376] = 0x47;
  assert.deepEqual({ ...x9.detectMagic(spoofedTs) }, { kind: 'ts', isSegment: true, offset: 8 });
  assert.equal(x9.detectMagic(new Uint8Array(64)), null);
  assert.equal(x9.decodeEntities('http:&#x2F;&#x2F;example.test&#47;a.mp4?x=1&amp;y=2'), 'http://example.test/a.mp4?x=1&y=2');
});

test('module 34: Bunny Stream & Loom embed response parsers', () => {
  const bunnyHtml = `
    <script>var cfg = {"hls":"https:\\/\\/vz-abc123-456.b-cdn.net\\/01234567-89ab-cdef-0123-456789abcdef\\/playlist.m3u8?token=tok1&amp;expires=999"};</script>
    <video><source src="https://vz-abc123-456.b-cdn.net/01234567-89ab-cdef-0123-456789abcdef/play_720p.mp4" type="video/mp4">
    <track src="https://vz-abc123-456.b-cdn.net/01234567-89ab-cdef-0123-456789abcdef/captions/en.vtt"></video>
  `;
  const bunny = x9.parseBunnyHtml(bunnyHtml).map((x) => ({ ...x }));
  assert.equal(bunny.length, 3);
  assert.equal(bunny[0].url, 'https://vz-abc123-456.b-cdn.net/01234567-89ab-cdef-0123-456789abcdef/playlist.m3u8?token=tok1&expires=999');
  assert.equal(bunny[0].type, 'application/x-mpegURL');
  assert.equal(bunny[0].referer, 'https://iframe.mediadelivery.net/');
  assert.equal(bunny[1].url, 'https://vz-abc123-456.b-cdn.net/01234567-89ab-cdef-0123-456789abcdef/play_720p.mp4');
  assert.equal(bunny[2].mediaKind, 'subtitle');

  const loomJson = x9.parseLoomData([
    { url: 'https://cdn.loom.com/sessions/transcoded/abc123.mp4?Expires=999' },
    { url: 'https://cdn.loom.com/sessions/raw/abc123.m3u8' }
  ]).map((x) => ({ ...x }));
  assert.equal(loomJson.length, 2);
  assert.equal(loomJson[0].url, 'https://cdn.loom.com/sessions/transcoded/abc123.mp4?Expires=999');
  assert.equal(loomJson[1].type, 'application/x-mpegURL');

  const loomHtml = x9.parseLoomData(`{"hls":"https:\\u002F\\u002Fcdn.loom.com\\u002Fsessions\\u002Ftranscoded\\u002Fxyz.m3u8?k=1\\u0026v=2","caps":"https://cdn.loom.com/sessions/captions/xyz.vtt"}`).map((x) => ({ ...x }));
  assert.equal(loomHtml.length, 2);
  assert.equal(loomHtml[0].url, 'https://cdn.loom.com/sessions/transcoded/xyz.m3u8?k=1&v=2');
  assert.equal(loomHtml[0].type, 'application/x-mpegURL');
  assert.equal(loomHtml[1].mediaKind, 'subtitle');
});

console.log(process.exitCode ? 'unit tests FAILED' : `unit tests passed: ${passed}`);
