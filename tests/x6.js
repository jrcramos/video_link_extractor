// Browser test for the download tab (addon6-popup.js, download.html / download.js, addon6-worker.js): real streams
// made with ffmpeg, served only with the page as Referer (and one only with its token header), downloaded through
// the popup's ⬇ Download and checked with ffprobe.
//   HLS TS + AES-128 (master, best quality), HLS fMP4 with a separate audio track, HLS byte ranges, DASH
//   (SegmentTemplate + SegmentTimeline), a token-protected stream, a live stream recorded until Stop, a DRM
//   stream that must be refused, and a playlist the page made in memory (add-on module 25).
// Run: node tests/x6.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>, and ffmpeg / ffprobe)
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MEDIA = fs.mkdtempSync(path.join(os.tmpdir(), 'vle-x6-media-'));
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'vle-x6-out-'));
process.env.VLE_X6_DIR = MEDIA;
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/x6.html`;

function ff(args) { execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: MEDIA }); }
function makeMedia() {
  ['ts', 'fmp4', 'br', 'dash', 'drm'].forEach((d) => fs.mkdirSync(path.join(MEDIA, d)));
  const src = (size) => ['-f', 'lavfi', '-i', `testsrc=size=${size}:rate=25`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '8'];
  const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-c:a', 'aac', '-b:a', '64k'];
  const hls = ['-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod'];
  ff([...src('640x360'), ...enc, ...hls, '-hls_segment_filename', 'ts/plain%03d.ts', 'ts/plain.m3u8']);
  fs.writeFileSync(path.join(MEDIA, 'ts/key.bin'), Buffer.from('00112233445566778899aabbccddeeff', 'hex'));
  fs.writeFileSync(path.join(MEDIA, 'keyinfo.txt'), `key.bin\n${path.join(MEDIA, 'ts/key.bin')}\n`);
  // the better quality is the encrypted one (AES-128, IV from the sequence number), so "best" downloads it
  ff([...src('1280x720'), ...enc, ...hls, '-hls_key_info_file', 'keyinfo.txt', '-hls_segment_filename', 'ts/enc%03d.ts', 'ts/enc.m3u8']);
  fs.writeFileSync(path.join(MEDIA, 'ts/master.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nplain.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nenc.m3u8\n');
  ff([...src('640x360'), '-map', '0:v', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', ...hls, '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'vinit.mp4', '-hls_segment_filename', 'fmp4/v%03d.m4s', 'fmp4/video.m3u8']);
  ff([...src('640x360'), '-map', '1:a', '-c:a', 'aac', '-b:a', '64k', ...hls, '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'ainit.mp4', '-hls_segment_filename', 'fmp4/a%03d.m4s', 'fmp4/audio.m3u8']);
  fs.writeFileSync(path.join(MEDIA, 'fmp4/master.m3u8'), '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="aud"\nvideo.m3u8\n');
  ff([...src('640x360'), ...enc, ...hls, '-hls_flags', 'single_file', '-hls_segment_filename', 'br/br.ts', 'br/br.m3u8']);
  ff([...src('640x360'), '-map', '0:v', '-map', '1:a', ...enc, '-f', 'dash', '-seg_duration', '2', '-use_template', '1', '-use_timeline', '1',
    '-init_seg_name', 'init-$RepresentationID$.m4s', '-media_seg_name', 'chunk-$RepresentationID$-$Number%05d$.m4s', 'dash/manifest.mpd']);
  // a stream the page fetches piece by piece, with no playlist (grouped into one 🧩 card)
  fs.mkdirSync(path.join(MEDIA, 'seg'));
  fs.copyFileSync(path.join(MEDIA, 'fmp4/vinit.mp4'), path.join(MEDIA, 'seg/init.mp4'));
  for (let i = 0; i < 4; i++) fs.copyFileSync(path.join(MEDIA, `fmp4/v00${i}.m4s`), path.join(MEDIA, `seg/chunk-${i + 1}.m4s`));
  fs.writeFileSync(path.join(MEDIA, 'drm/index.m3u8'), '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://example.test/key",KEYFORMAT="com.apple.streamingkeydelivery",KEYFORMATVERSIONS="1"\n#EXTINF:2,\n../ts/plain000.ts\n#EXT-X-ENDLIST\n');
}

function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file]).toString();
  const j = JSON.parse(out);
  return { dur: parseFloat((j.format || {}).duration) || 0, streams: (j.streams || []).map((s) => (s.codec_type === 'video' ? `video ${s.width}x${s.height}` : s.codec_type)) };
}

async function openPopup(b, tabId) {
  const { targetId } = await b.cdp.send('Target.createTarget', { url: 'about:blank' });
  const sessionId = await b.attach(targetId, 'popup');
  await b.cdp.send('Page.enable', {}, sessionId);
  await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (info, cb) => { if (info && info.active) { const p = chrome.tabs.get(${tabId}).then((t) => [t]); if (cb) { p.then(cb); return undefined; } return p; } return q(info, cb); }; })();`
  }, sessionId);
  await b.cdp.send('Page.navigate', { url: `chrome-extension://${b.worker.extId}/popup.html` }, sessionId);
  await sleep(3500);
  return { targetId, sessionId, ev: (e) => b.evalIn(sessionId, e) };
}

// ⬇ Download on the card of url: the download tab it opens
async function openDownload(b, popup, url) {
  const before = new Set((await b.cdp.send('Target.getTargets')).targetInfos.map((t) => t.targetId));
  const clicked = await popup.ev(`(() => { const c = Array.from(document.querySelectorAll('.link-card')).find((c) => c.dataset.url === ${JSON.stringify(url)}); const btn = c && c.querySelector('.x6-dl'); if (btn) btn.click(); return !!btn; })()`);
  if (!clicked) return null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const t = (await b.cdp.send('Target.getTargets')).targetInfos.find((x) => !before.has(x.targetId) && x.type === 'page' && x.url.includes('/download.html'));
    if (t) {
      const sessionId = await b.attach(t.targetId, 'download tab');
      await sleep(1500);
      return { targetId: t.targetId, ev: (e) => b.evalIn(sessionId, e), url: t.url };
    }
  }
  return null;
}

const recordNames = (d) => d.ev(`(() => { const o = chrome.downloads.download.bind(chrome.downloads); window.__names = []; chrome.downloads.download = (opts, cb) => { window.__names.push(opts.filename); return o(opts, cb); }; })()`);
const state = (d) => d.ev(`({ sub: document.getElementById('sub').innerText, notes: document.getElementById('notes').innerText, jobs: Array.from(document.querySelectorAll('.job')).map((j) => j.innerText.split(String.fromCharCode(10)).join(' ')), choices: Array.from(document.querySelectorAll('#choices select')).map((s) => Array.from(s.options).map((o) => o.text)) })`);
async function waitDone(d, ms) {
  for (let t = 0; t < ms; t += 500) {
    const s = await state(d);
    if (/^Done/.test(s.sub) || /⚠️|🔒/.test(s.notes)) return s;
    await sleep(500);
  }
  return state(d);
}
async function savedFiles(b, since) {
  await sleep(1000);
  const items = await b.evalW(`chrome.downloads.search({}).then((l) => l.map((d) => ({ file: d.filename, state: d.state, id: d.id })))`);
  return items.filter((d) => d.id > since && d.state === 'complete').map((d) => d.file);
}
function describe(file) {
  return { size: fs.statSync(file).size, ...probe(file) };
}
const lastId = (b) => b.evalW(`chrome.downloads.search({}).then((l) => l.reduce((m, d) => Math.max(m, d.id), 0))`);

async function main() {
  console.log(`== making test streams (${MEDIA})`);
  makeMedia();
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9362);
  try {
    await b.cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: OUT, eventsEnabled: true });
    const r = await runPage(b, PAGE, 4000);
    const links = await b.evalW(`getTabLinks(${r.tabId})`);
    const url = (re) => (links.find((l) => re.test(l.url)) || {}).url;
    ['/x6/ts/master.m3u8', '/x6/fmp4/master.m3u8', '/x6/br/br.m3u8', '/x6/dash/manifest.mpd', '/x6/tok/master.m3u8', '/x6/live/index.m3u8'].forEach((u) => ok(!!url(new RegExp(u.replace(/[.]/g, '\\.') + '$')), `listed: ${u}`));

    const p = await openPopup(b, r.tabId);
    const buttons = await p.ev(`Array.from(document.querySelectorAll('.link-card')).map((c) => [c.dataset.url.replace(/^https?:\\/\\/[^/]+/, ''), !!c.querySelector('.x6-dl')])`);
    console.log('     ' + buttons.map(([u, has]) => `${has ? '⬇' : '·'} ${u}`).join('\n     '));
    ok(buttons.filter(([u]) => /master\.m3u8$|br\.m3u8$|manifest\.mpd$|live\/index\.m3u8$/.test(u)).every(([, has]) => has), '⬇ Download on every HLS / DASH card');
    const drmCard = buttons.find(([u]) => /drm\/index\.m3u8$/.test(u));
    ok(!drmCard || !drmCard[1], 'no ⬇ Download on the DRM card');
    ok(await p.ev(`Array.from(document.querySelectorAll('.card-actions-bar')).every((bar) => !bar.querySelector('.x6-dl') || bar.querySelector('.x6-dl').previousElementSibling.classList.contains('btn-download'))`), 'placed right after ⬇ Save');

    const run = async (label, u, check, ms = 60000) => {
      console.log(`== ${label}`);
      const since = await lastId(b);
      const d = await openDownload(b, p, u);
      if (!ok(!!d, 'download tab opened')) return;
      ok(/[?&]tab=\d+/.test(d.url) && d.url.includes('ref='), 'with the page tab and Referer');
      const s0 = await state(d);
      console.log(`     ${s0.sub} | choices: ${JSON.stringify(s0.choices)}`);
      if (check.choices) check.choices(s0);
      await recordNames(d);
      await d.ev(`document.querySelector('#choices button.primary').click()`);
      const s = await waitDone(d, ms);
      const names = await d.ev('window.__names');
      console.log(`     names: ${names.join('; ')}`);
      console.log(`     ${s.sub} | ${s.jobs.join(' / ')}${s.notes ? ` | ${s.notes.replace(/\s+/g, ' ')}` : ''}`);
      ok(/^Done/.test(s.sub), 'finished');
      const files = await savedFiles(b, since);
      check.files(files.map(describe), s, names);
      await b.cdp.send('Target.closeTarget', { targetId: d.targetId });
    };
    const show = (fs_) => console.log('     files: ' + fs_.map((f) => `[${f.streams.join(', ')}] ${f.dur.toFixed(1)} s`).join('; '));

    await run('HLS TS, AES-128, best of 2 qualities', url(/ts\/master\.m3u8$/), {
      choices: (s) => ok(s.choices[0] && /^720p/.test(s.choices[0][0]) && s.choices[0].length === 2, 'qualities listed, best first'),
      files: (f, s, names) => {
        show(f);
        ok(f.length === 1 && names.length === 1 && /^Download test - Example_720p\.ts$/.test(names[0]), 'one .ts file named after the video and quality');
        ok(f[0] && f[0].streams.includes('video 1280x720') && f[0].streams.includes('audio') && Math.abs(f[0].dur - 8) < 0.6, 'decrypted: 720p video + audio, 8 s');
        ok(/ffmpeg -i ".*\.ts" -c copy ".*\.mp4"/.test(s.notes), 'ffmpeg .ts → .mp4 command shown');
      }
    });
    await run('HLS fMP4, separate audio track', url(/fmp4\/master\.m3u8$/), {
      choices: (s) => ok(s.choices[1] && /English/.test(s.choices[1][0]), 'audio track offered'),
      files: (f, s, names) => {
        show(f);
        ok(names.length === 2 && /_360p\.mp4$/.test(names[0]) && /_360p_audio-en\.m4a$/.test(names[1]), 'named .mp4 + .m4a');
        const v = f.find((x) => x.streams.join() === 'video 640x360');
        const a = f.find((x) => x.streams.join() === 'audio');
        ok(v && v.streams.join() === 'video 640x360' && Math.abs(v.dur - 8) < 0.6, 'video .mp4 (init + pieces), 8 s');
        ok(a && a.streams.join() === 'audio' && Math.abs(a.dur - 8) < 0.6, 'audio .m4a, 8 s');
        ok(/-map 0:v -map 1:a -c copy/.test(s.notes), 'ffmpeg join command shown');
      }
    });
    await run('HLS byte ranges (one file)', url(/br\/br\.m3u8$/), {
      files: (f) => { show(f); ok(f.length === 1 && f[0].streams.includes('video 640x360') && Math.abs(f[0].dur - 8) < 0.6, 'whole stream, 8 s'); }
    });
    await run('DASH (SegmentTemplate + SegmentTimeline)', url(/dash\/manifest\.mpd$/), {
      choices: (s) => ok(s.choices.length === 2, 'video and audio choices'),
      files: (f, s, names) => {
        show(f);
        ok(names.length === 2 && /\.mp4$/.test(names[0]) && /_audio\.m4a$/.test(names[1]), 'named .mp4 + .m4a');
        ok(f.some((x) => x.streams.join() === 'video 640x360' && Math.abs(x.dur - 8) < 0.6), 'video track .mp4, 8 s');
        ok(f.some((x) => x.streams.join() === 'audio' && Math.abs(x.dur - 8) < 0.6), 'audio track .m4a, 8 s');
      }
    });
    await run('Token header the page sent (module 12)', url(/tok\/master\.m3u8$/), {
      files: (f) => { show(f); ok(f.length === 1 && Math.abs(f[0].dur - 8) < 0.6, 'downloaded with the X-Token header'); }
    });

    const segCard = await p.ev(`(Array.from(document.querySelectorAll('.link-card')).find((c) => /🧩/.test(c.innerText) && /x6[/]seg[/]/.test(c.dataset.url)) || { dataset: {} }).dataset.url || ''`);
    if (ok(!!segCard, `🧩 segmented card listed (${segCard})`)) {
      await run('🧩 Segmented stream (the list of pieces from the popup)', segCard, {
        files: (f) => { show(f); ok(f.length === 1 && f[0].streams.join() === 'video 640x360' && Math.abs(f[0].dur - 8) < 0.6, 'init + 4 pieces joined, 8 s'); }
      });
    }

    const memCard = await p.ev(`(Array.from(document.querySelectorAll('.link-card')).find((c) => /x6[/]ts[/]enc000\\.ts#vle-memory-/.test(c.dataset.url)) || { dataset: {} }).dataset.url || ''`);
    if (ok(!!memCard, `📝 playlist made in memory listed (${memCard})`)) {
      await run('📝 Playlist made in memory (its own text, AES-128)', memCard, {
        files: (f) => { show(f); ok(f.length === 1 && f[0].streams.includes('video 1280x720') && f[0].streams.includes('audio') && Math.abs(f[0].dur - 8) < 0.6, 'decrypted: 720p video + audio, 8 s'); }
      });
    }

    console.log('== Live HLS, recorded until Stop');
    {
      const since = await lastId(b);
      const d = await openDownload(b, p, url(/live\/index\.m3u8$/));
      if (ok(!!d, 'download tab opened')) {
        ok(/Live/.test((await state(d)).sub), 'recognised as live');
        await recordNames(d);
        await d.ev(`document.querySelector('#choices button.primary').click()`);
        await sleep(9000);
        const mid = await state(d);
        console.log(`     ${mid.jobs.join(' / ')}`);
        ok(/Recording/.test(mid.jobs.join()), 'recording');
        await d.ev(`document.querySelector('#choices button.danger').click()`);
        const s = await waitDone(d, 20000);
        ok(/^Done/.test(s.sub), 'saved on Stop');
        const f = (await savedFiles(b, since)).map(describe);
        show(f);
        const pieces = parseInt((/(\d+) pieces/.exec(mid.jobs.join()) || [])[1], 10) || 0;
        const one = fs.statSync(path.join(MEDIA, 'ts/plain001.ts')).size;
        // (the test server repeats the same 4 pieces, so their clock repeats too: counted by size, not length)
        const names = await d.ev('window.__names');
        ok(f.length === 1 && /\.ts$/.test(names[0] || '') && pieces >= 4 && f[0].size >= pieces * one * 0.9, `the pieces since Start: ${pieces} pieces, ${f[0] && f[0].size} bytes`);
        await b.cdp.send('Target.closeTarget', { targetId: d.targetId });
      }
    }

    console.log('== DRM stream refused');
    {
      const drm = `${BASE}/x6/drm/index.m3u8`;
      const extUrl = `chrome-extension://${b.worker.extId}/download.html?src=${encodeURIComponent(drm)}&ref=${encodeURIComponent(PAGE)}&name=drm&kind=hls`;
      const { targetId } = await b.cdp.send('Target.createTarget', { url: extUrl });
      const sessionId = await b.attach(targetId, 'download tab');
      await sleep(2000);
      const s = await state({ ev: (e) => b.evalIn(sessionId, e) });
      ok(/🔒 This stream is DRM-protected \(FairPlay\)/.test(s.notes) && !s.choices.length, `refused: ${s.notes}`);
      await b.cdp.send('Target.closeTarget', { targetId });
    }

    console.log('== without the Referer the server refuses (the rule is what makes it work)');
    const plain = await fetch(`${BASE}/x6/ts/master.m3u8`);
    ok(plain.status === 403, `plain request: HTTP ${plain.status}`);
    await sleep(1500);
    ok((await b.evalW('chrome.declarativeNetRequest.getSessionRules().then((r) => r.filter((x) => x.id >= 1600 && x.id < 1800).length)')) === 0, 'download tab rules gone with their tabs');
    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 600) : ''}`);
  } finally {
    await b.close();
    server.close();
    try { fs.rmSync(MEDIA, { recursive: true, force: true }); fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
