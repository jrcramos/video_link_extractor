// Local test server for the browser tests (tests/run.js): the test pages, the fixtures, small fake media files, an
// endless Icecast-style radio stream, a WebSocket that sends media bytes, a WHEP endpoint.
// Standalone: node tests/server.js [port]   then open http://127.0.0.1:<port>/pages/x3.html
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const LIVE_START = Date.now();

// The first bytes of an MP4 file: ftyp + moov with an HEVC sample entry and a PQ (HDR10) colour box
function fakeMp4() {
  const box = (type, payload) => {
    const b = Buffer.alloc(8 + payload.length);
    b.writeUInt32BE(8 + payload.length, 0);
    b.write(type, 4, 'latin1');
    payload.copy(b, 8);
    return b;
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12); // timescale
  mvhd.writeUInt32BE(42000, 16); // duration: 42 s
  const stsd = box('stsd', Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box('hvc1', Buffer.alloc(20))]));
  const colr = box('colr', Buffer.concat([Buffer.from('nclx', 'latin1'), Buffer.from([0, 9, 0, 16, 0, 9, 0x80])]));
  return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('moov', Buffer.concat([box('mvhd', mvhd), stsd, colr])), Buffer.alloc(4096)]);
}
const MP4 = fakeMp4();
const FLV = Buffer.concat([Buffer.from('FLV', 'latin1'), Buffer.from([1, 5, 0, 0, 0, 9, 0, 0, 0, 0]), Buffer.alloc(64)]);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml',
  '.xml': 'text/xml', '.f4m': 'application/f4m+xml', '.pls': 'audio/x-scpls', '.xspf': 'application/xspf+xml',
  '.asx': 'video/x-ms-asf', '.vtt': 'text/vtt', '.json': 'application/json', '.jpg': 'image/jpeg'
};

function send(res, status, type, body, extra) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...(extra || {}) });
  res.end(body);
}

function handler(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = decodeURIComponent(u.pathname);
  const host = req.headers.host;

  if (p.startsWith('/pages/') || p.startsWith('/fixtures/')) {
    const file = path.join(DIR, p);
    if (!file.startsWith(DIR) || !fs.existsSync(file)) return send(res, 404, 'text/plain', 'not found');
    let type = TYPES[path.extname(file)] || 'application/octet-stream';
    if (u.searchParams.get('type')) type = u.searchParams.get('type');
    return send(res, 200, type, fs.readFileSync(file, 'utf8').split('{{HOST}}').join(host), p.endsWith('.html') ? { 'Set-Cookie': 'vle_session=abc123; Path=/' } : null);
  }
  // Module 1 (existing): an HLS playlist at an address that does not say so
  if (p === '/api/stream') return send(res, 200, 'text/plain', fs.readFileSync(path.join(DIR, 'fixtures/media.m3u8'), 'utf8'));
  // Module 6 (existing): JSON with plain and escaped media URLs
  if (p === '/api/video.json') return send(res, 200, 'application/json', JSON.stringify({ url: `http://${host}/media/api-video.mp4` }).replace('}', `,"alt":"http:\\/\\/${host}\\/media\\/escaped.flac"}`));
  // Smooth Streaming (served as plain XML, which the existing filters do not list) and Azure-style HLS
  if (/\.ism\/manifest$/i.test(p)) return send(res, 200, 'text/xml', fs.readFileSync(path.join(DIR, 'fixtures/smooth.xml'), 'utf8'));
  if (/\.ism\/manifest\(format=m3u8-aapl\)$/i.test(p)) return send(res, 200, 'text/plain', fs.readFileSync(path.join(DIR, 'fixtures/master.m3u8'), 'utf8'));
  if (p === '/hds/clip.f4m') return send(res, 200, 'application/f4m+xml', fs.readFileSync(path.join(DIR, 'fixtures/clip.f4m'), 'utf8'));
  // fake media: an MP4 header (HEVC, HDR10, 42 s); generic segments; a whole file played from memory
  if (/^\/(?:media|ads|seg|pod|music)\//.test(p) && /\.(?:mp4|m4s|flac|opus|mp3)$/.test(p)) {
    const type = p.endsWith('.mp3') ? 'audio/mpeg' : (p.endsWith('.flac') ? 'audio/flac' : (p.endsWith('.opus') ? 'audio/ogg' : 'video/mp4'));
    return send(res, 200, type, MP4);
  }
  if (p === '/bin/track') return send(res, 200, 'application/octet-stream', MP4);
  // tests/x6.js (the download tab): real streams made with ffmpeg, in VLE_X6_DIR; refused without the test page as
  // Referer, and /x6/tok/ also without its X-Token header
  if (p.startsWith('/x6/') && process.env.VLE_X6_DIR) {
    const refOk = String(req.headers.referer || '').startsWith(`http://${host}/pages/`);
    if (!refOk) return send(res, 403, 'text/plain', 'no referer');
    if (p.startsWith('/x6/tok/') && req.headers['x-token'] !== 't123') return send(res, 403, 'text/plain', 'no token');
    if (p === '/x6/live/index.m3u8') { // a live stream: a window of 3 pieces that moves on every 2 s
      const n = Math.floor((Date.now() - LIVE_START) / 2000);
      const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${n}`];
      for (let i = n; i < n + 3; i++) lines.push('#EXTINF:2.000,', `/x6/ts/plain${String(i % 4).padStart(3, '0')}.ts`);
      return send(res, 200, 'application/vnd.apple.mpegurl', lines.join('\n') + '\n');
    }
    const file = path.join(process.env.VLE_X6_DIR, p.slice(4).replace(/^tok\//, 'ts/'));
    if (!file.startsWith(process.env.VLE_X6_DIR) || !fs.existsSync(file)) return send(res, 404, 'text/plain', 'not found');
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    const body = fs.readFileSync(file);
    const type = TYPES[path.extname(file)] || (file.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream');
    if (range) return send(res, 206, type, body.slice(+range[1], +range[2] + 1), { 'Content-Range': `bytes ${range[1]}-${range[2]}/${body.length}` });
    return send(res, 200, type, body);
  }
  // tests/x7.js (add-on modules 23-26)
  if (p === '/x7/abs.m3u8') return send(res, 200, 'application/vnd.apple.mpegurl', `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nhttp://${host}/x7/web/s1.ts\n#EXTINF:4,\nhttp://${host}/x7/web/s2.ts\n#EXT-X-ENDLIST\n`);
  if (p === '/x7/playlist.json') {
    return send(res, 200, 'application/json', JSON.stringify({
      title: 'Test programme',
      hls: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\nhttp://${host}/x7/variant?q=720\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=640x360\nhttp://${host}/x7/variant?q=360\n`
    }));
  }
  if (p === '/x7/variant') return send(res, 200, 'text/plain', `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nhttp://${host}/x7/v/s1.ts\n#EXT-X-ENDLIST\n`);
  if (p === '/x7/key') return send(res, 200, 'application/octet-stream', Buffer.alloc(16, 1));
  if (p === '/x7/api/media') return send(res, 200, 'application/json', '{"ok":1}');
  if (p === '/x7/rangefile.bin') return send(res, 200, 'application/octet-stream', MP4);
  if (/^\/bin\/[\w-]+\.(?:mpg|wma)$/.test(p)) return send(res, 200, 'application/octet-stream', MP4);
  if (p === '/bin/oggstream') return send(res, 200, 'application/ogg', Buffer.alloc(64));
  if (p === '/bin/hls-type') return send(res, 200, 'application/mpegurl', fs.readFileSync(path.join(DIR, 'fixtures/media.m3u8'), 'utf8'));
  if (p === '/bin/dl') return send(res, 200, 'application/octet-stream', MP4, { 'Content-Disposition': 'attachment; filename="talk.wma"' });
  // tests/fixes.js: long answers (30 MB; the events then stay open), playlists after a blank line / a byte order mark
  if (p === '/fix/video' || p === '/fix/events') {
    const events = p === '/fix/events';
    res.writeHead(200, { 'Content-Type': events ? 'text/event-stream' : 'video/x-flv', 'Cache-Control': 'no-store' });
    const part = events ? Buffer.from(`data: ${'x'.repeat(1024 * 1024 - 8)}\n\n`) : Buffer.alloc(1024 * 1024, 65);
    let n = 0;
    const more = () => {
      while (n < 30) { n++; if (!res.write(part)) { res.once('drain', more); return; } }
      if (!events) res.end();
    };
    return more();
  }
  if (p === '/fix/events-done') return send(res, 200, 'text/event-stream', `data: {"src":"http://${host}/fix/from-events.mp4"}\n\n`);
  if (p === '/fix/playlists.json') {
    const pl = (k) => `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nhttp://${host}/fix/${k}/s1.ts\n#EXTINF:4,\nhttp://${host}/fix/${k}/s2.ts\n#EXT-X-ENDLIST\n`;
    return send(res, 200, 'application/json', JSON.stringify({ a: pl('plain'), b: `\n${pl('blank')}`, c: String.fromCharCode(0xfeff) + pl('bom') }));
  }
  if (p.startsWith('/fix/piece/')) return send(res, 200, 'application/octet-stream', Buffer.alloc(2000, 7));
  if (p === '/fix/api/play') return send(res, 200, 'application/json', '{"ok":1}');
  // tests/x9.js (add-on modules 27-34)
  if (p === '/x9/ll.m3u8') return send(res, 200, 'application/vnd.apple.mpegurl', `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-PART-INF:PART-TARGET=0.5\n#EXTINF:2,\nhttp://${host}/x9/ll_1.m4s\n`);
  if (p === '/x9/disguised.png') return send(res, 200, 'image/png', `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nhttp://${host}/x9/d/s1.ts\n#EXT-X-ENDLIST\n`);
  if (/^\/x9\/spoof\/p\d+\.jpg$/.test(p)) {
    const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ts = Buffer.alloc(188 * 3, 0);
    ts[0] = 0x47; ts[188] = 0x47; ts[376] = 0x47;
    return send(res, 200, 'image/jpeg', Buffer.concat([pngHead, ts]));
  }
  if (p === '/x9/range206') {
    const total = 200000;
    const body = Buffer.concat([MP4, Buffer.alloc(Math.max(0, 65536 - MP4.length))]);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const s = range ? +range[1] : 0;
    const e = range && range[2] ? Math.min(+range[2], body.length - 1) : 65535;
    return send(res, 206, 'application/octet-stream', body.slice(s, e + 1), { 'Content-Range': `bytes ${s}-${e}/${total}` });
  }
  if (p === '/x9/media-bin') return send(res, 200, 'application/octet-stream', MP4);
  if (p === '/x9/redir-start') return send(res, 302, 'text/plain', '', { Location: `http://${host}/media/redir-target.mp4` });
  if (p === '/x9/subs.ass') return send(res, 200, 'text/x-ssa', '[Script Info]\nTitle: Test\n');
  if (p === '/x9/api/timedtext') return send(res, 200, 'application/json', '{"events":[]}');
  if (p === '/x9/dash-api.json') {
    const mpd = `<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT12S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="v1" width="1280" height="720" bandwidth="2000000"><BaseURL>http://${host}/x9/memdash-video?id=1</BaseURL></Representation></AdaptationSet><AdaptationSet mimeType="audio/mp4"><Representation id="a1" bandwidth="128000"><BaseURL>http://${host}/x9/memdash-audio?id=1</BaseURL></Representation></AdaptationSet></Period></MPD>`;
    return send(res, 200, 'application/json', JSON.stringify({ data: { video_dash_manifest: mpd } }));
  }
  if (/^\/x9\/abr\/seg_\d+_\d+\.m4s$/.test(p)) return send(res, 200, 'video/iso.segment', Buffer.alloc(1024, 1));
  if (p === '/x9/preloaded.mp4') return send(res, 200, 'video/mp4', MP4);
  if (p === '/x9/cached.mp4') return send(res, 200, 'video/mp4', MP4);
  if (p.endsWith('.jpg')) return send(res, 200, 'image/jpeg', Buffer.alloc(10));
  // Icecast-style radio: never ends, station in icy- headers
  if (p === '/radio/stream' || p === '/radio/ogg' || p === '/radio/station.mp3' || p === '/radio/station.ogg' || p === '/radio/asx-stream.mp3') {
    res.writeHead(200, {
      'Content-Type': p.includes('ogg') ? 'application/ogg' : 'audio/mpeg', 'icy-name': 'Test Radio', 'icy-br': '128',
      'icy-genre': 'Testing', 'icy-url': 'https://radio.example.test/', 'Cache-Control': 'no-store'
    });
    const t = setInterval(() => res.write(Buffer.alloc(1024)), 300);
    req.on('close', () => clearInterval(t));
    return;
  }
  // WHEP endpoint: takes an SDP offer
  if (p === '/whep' && req.method === 'POST') {
    req.resume();
    return req.on('end', () => send(res, 201, 'application/sdp', 'v=0\r\n', { Location: '/whep/session/1' }));
  }
  return send(res, 404, 'text/plain', 'not found');
}

// Minimal WebSocket: a text message naming a media URL (existing module 10), then FLV bytes (module 13)
function upgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const frame = (opcode, payload) => {
    const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255]);
    return Buffer.concat([head, payload]);
  };
  socket.on('error', () => {});
  socket.on('data', () => {});
  if (req.url === '/ws-burst') { // tests/perf.js: 3000 messages, text and binary
    const text = Buffer.from(JSON.stringify({ type: 'tick', n: 1, note: 'no media here' }));
    const bin = Buffer.alloc(100, 7);
    const all = [];
    for (let i = 0; i < 3000; i++) all.push(frame(i % 2 ? 2 : 1, i % 2 ? bin : text));
    socket.write(Buffer.concat(all));
    return;
  }
  if (req.url === '/ws-late') { // tests/fixes.js: a player's sign-in messages before its media
    for (let i = 0; i < 12; i++) socket.write(frame(1, Buffer.from(`{"step":${i}}`)));
    setTimeout(() => { if (!socket.destroyed) socket.write(frame(2, FLV)); }, 300);
    return;
  }
  setTimeout(() => {
    if (socket.destroyed) return;
    socket.write(frame(1, Buffer.from(JSON.stringify({ event: 'play', src: `http://${req.headers.host}/media/ws-announced.mp4` }))));
    socket.write(frame(2, FLV));
  }, 200);
}

function start(port) {
  const server = http.createServer(handler);
  server.on('upgrade', upgrade);
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (require.main === module) {
  const port = Number(process.argv[2]) || 8765;
  start(port).then(() => console.log(`test server on http://127.0.0.1:${port}/pages/`));
}
module.exports = { start };
