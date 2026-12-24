// Browser test for things that once went wrong, on tests/pages/fixes.html:
//   - answers the page streams (video, server events) are not kept in memory by the extension's copies of them, and a
//     video the page made in memory is not turned into text
//   - what a stopped worker must not lose: the pieces of a stream traced through the player, the request that wakes it
//     and matches one of your patterns
//   - media over a WebSocket after many text messages, playlists after a blank line / a byte order mark
//   - a web page cannot read the extension's files, a message nobody handles is answered at once
// Run: node tests/fixes.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/fixes.html`;
const MB = 1024 * 1024;

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9381);
  try {
    const opened = Date.now();
    const r = await runPage(b, PAGE, 5000);
    const page = (e) => b.evalIn(r.sessionId, e);
    const links = () => b.evalW(`getTabLinks(${r.tabId})`);
    const traced = async (name) => (await links()).filter((l) => l.groupKey && l.groupKey.startsWith('mse:') && l.segmented.initUrl.includes(`/fix/piece/${name}/`))
      .map((l) => `${l.segmented.initUrl.split('/').pop()} + ${l.segmented.count}`).join(', ');
    const restart = async (events) => {
      await b.evalW('self.__vleMarker = 1');
      await b.stopWorker();
      await page(events);
      await sleep(4000);
      await b.findWorker();
      ok(await b.evalW('typeof self.__vleMarker') === 'undefined', 'the worker was restarted');
    };

    console.log('== answers the page streams');
    const seen = await page('({ copies: window.copies, copyBytes: window.copyBytes, wholeReads: window.wholeReads, pageBytes: window.pageBytes })');
    ok(seen.pageBytes['/fix/video'] === 30 * MB && !seen.copies['/fix/video'], `video read piece by piece: not copied (${seen.copies['/fix/video'] || 0} copies)`);
    ok(seen.pageBytes['/fix/events'] >= 30 * MB && seen.copyBytes < 8 * MB && !seen.wholeReads['/fix/events'], `endless server events: the copy is let go (${(seen.copyBytes / MB).toFixed(1)} of ${Math.round(seen.pageBytes['/fix/events'] / MB)} MB read)`);
    const memory = await page(`(async () => {
      let n = 0; // bytes the extension turns into text
      const text = Response.prototype.text;
      const decode = TextDecoder.prototype.decode;
      Response.prototype.text = function () { const p = text.call(this); p.then((t) => { n += t.length; }); return p; };
      TextDecoder.prototype.decode = function (part) { if (part) n += part.byteLength; return decode.apply(this, arguments); };
      const out = {};
      for (const [name, url] of [['blob: 8 MB', URL.createObjectURL(new Blob(Array(8).fill(new Uint8Array(1048576)), { type: 'video/mp4' }))], ['blob: 4 MB', URL.createObjectURL(new Blob([new Uint8Array(4194304)]))], ['data: 6 MB', 'data:video/mp4;base64,' + 'yMjI'.repeat(2097152)]]) {
        n = 0;
        await fetch(url).then((r) => r.arrayBuffer());
        await new Promise((r) => setTimeout(r, 700));
        out[name] = n;
      }
      Response.prototype.text = text;
      TextDecoder.prototype.decode = decode;
      return out;
    })()`);
    Object.entries(memory).forEach(([name, n]) => ok(n < 100000, `a video the page made in memory (${name}): not read as text (${n} bytes)`));
    let list = await links();
    ['inmemory', 'mislabelled'].forEach((k) => ok(list.some((l) => l.url.includes(`/fix/${k}/s1.ts#vle-memory-`)), `a playlist the page made in memory: listed (${k})`));
    ok(list.some((l) => /\/fix\/from-events\.mp4$/.test(l.url)), 'server events that end: the video they name is listed');

    console.log('== late or padded media');
    ['plain', 'blank', 'bom'].forEach((k) => ok(list.filter((l) => l.url.includes(`/fix/${k}/s1.ts#vle-memory-`)).length === 1, `playlist in an API answer listed (${k})`));
    const st = (await b.evalW(`chrome.storage.session.get('x3_tab_${r.tabId}')`))[`x3_tab_${r.tabId}`];
    ok(st && st.page.ws.some((w) => /\/ws-late$/.test(w.url) && w.format === 'FLV'), 'FLV over a WebSocket after 12 text messages');

    console.log('== a stopped worker');
    ok(await traced('listed') === 'x0 + 5' && await traced('early') === '', `traced stream listed (${await traced('listed')})`);
    await b.evalW(`chrome.storage.local.set({ matchRules: ['*/fix/api/*'] })`);
    await sleep(300);
    await restart(`fetch('/fix/api/play?id=1'); window.append('listed', 6, 9); 0`);
    ok((await links()).some((l) => /\/fix\/api\/play\?id=1$/.test(l.url) && l.addon && l.addon.source === 'rule'), 'the request that wakes the worker is checked against your patterns');
    ok(await traced('listed') === 'x0 + 8', `traced stream: first piece and earlier pieces kept (${await traced('listed')})`);
    // Chrome stops the worker after 30 s without events; the page sends the whole list again after 20 s
    await sleep(Math.max(0, 23000 - (Date.now() - opened)));
    await restart(`window.append('early', 2, 7); window.append('numbered', 6, 7); 0`);
    ok(await traced('early') === 'x0 + 6', `traced stream not yet listed before the stop: starts at its first piece (${await traced('early')})`);
    list = await links();
    ok(list.filter((l) => l.groupKey && l.groupKey.startsWith('segfam:')).length === 1 && !list.some((l) => l.groupKey && l.groupKey.startsWith('mse:') && /\/seg\/fix\//.test(l.url)), 'numbered pieces: still one 🧩 card, not traced a second time');
    await b.evalW(`chrome.storage.local.remove('matchRules')`);

    console.log('== messages, files');
    ok(await page(`fetch('chrome-extension://${b.worker.extId}/inject.js').then(() => false, () => true)`), 'a web page cannot read inject.js');
    const { targetId } = await b.cdp.send('Target.createTarget', { url: `chrome-extension://${b.worker.extId}/player.html` });
    const own = await b.attach(targetId, 'popup');
    await sleep(800);
    ok(await b.evalIn(own, `Promise.race([new Promise((r) => chrome.runtime.sendMessage({ action: 'nobody' }, () => r(!!chrome.runtime.lastError))), new Promise((r) => setTimeout(() => r(false), 3000))])`), 'a message nobody handles is not left waiting');
    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 400) : ''}`);
  } finally {
    await b.close();
    server.closeAllConnections();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
