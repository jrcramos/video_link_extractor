// Browser test for add-on modules 27-34 (addon9-*.js) and bug fixes (LL-HLS dedup, ABR rendition splitting),
// on tests/pages/x9.html.
// Run: node tests/x9.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/x9.html`;
const find = (links, re) => links.find((l) => re.test(l.url));

async function openPopup(b, tabId) {
  const { targetId } = await b.cdp.send('Target.createTarget', { url: 'about:blank' });
  const sessionId = await b.attach(targetId, 'popup');
  await b.cdp.send('Page.enable', {}, sessionId);
  await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (info, cb) => { if (info && info.active) { const p = chrome.tabs.get(${tabId}).then((t) => [t]); if (cb) { p.then(cb); return undefined; } return p; } return q(info, cb); };
      window.__copied = [];
      try { Object.defineProperty(navigator.clipboard, 'writeText', { value: async (t) => { window.__copied.push(t); } }); } catch (e) {} })();`
  }, sessionId);
  await b.cdp.send('Page.navigate', { url: `chrome-extension://${b.worker.extId}/popup.html` }, sessionId);
  await sleep(4000);
  return { targetId, ev: (e) => b.evalIn(sessionId, e) };
}

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9395);
  try {
    const r = await runPage(b, PAGE, 6000);
    const links = r.probed;
    console.log(`  info ${links.length} links:\n${links.map((l) => `       - ${l.url.replace(BASE, '')} [${(l.addon && l.addon.source) || (l.groupKey ? l.groupKey.split(':')[0] : 'core')}]`).join('\n')}`);

    console.log('== 1. decrypted JS configs & in-memory DASH (module 27)');
    ok(!!find(links, /\/media\/decrypted-json\.mp4$/), 'JSON.parse decrypted URL found');
    ok(!!find(links, /\/media\/decrypted-td\.m3u8$/), 'TextDecoder.decode decrypted URL found');
    ok(!!find(links, /\/media\/decrypted-atob\.mp4$/), 'atob decrypted URL found');
    const mdv = find(links, /\/x9\/memdash-video\?id=1$/);
    const mda = find(links, /\/x9\/memdash-audio\?id=1$/);
    ok(mdv && mdv.addon && mdv.addon.source === 'memDash' && mda && mda.addon && mda.addon.mediaKind === 'audio', 'in-memory DASH (<MPD>) tracks extracted from JSON API');

    console.log('== 2. LL-HLS _HLS_msn/_HLS_part/_HLS_skip dedup');
    const ll = links.filter((l) => /\/x9\/ll\.m3u8/.test(l.url));
    ok(ll.length === 1 && !/_HLS_/.test(ll[0].url) && ll[0].url.endsWith('?sig=abc=='), `LL-HLS polls collapse into 1 canonical card preserving sig== (${ll.length}: ${ll.map((x) => x.url).join(', ')})`);

    console.log('== 3. HTTP 206 magic-byte sniff, type=media, extra subtitles (module 33)');
    const r206 = find(links, /\/x9\/range206$/);
    ok(r206 && r206.addon && r206.addon.source === 'sniff' && r206.size === 200000, `HTTP 206 octet-stream MP4 sniffed with full Content-Range size (${r206 && r206.size})`);
    const mbin = find(links, /\/x9\/media-bin$/);
    ok(!!mbin, 'extension-less <video> octet-stream listed (details.type === media)');
    const ass = find(links, /\/x9\/subs\.ass$/);
    const j3 = find(links, /\/x9\/api\/timedtext\?lang=en&fmt=json3$/);
    ok(ass && ass.addon && ass.addon.mediaKind === 'subtitle', '.ass subtitle detected');
    ok(j3 && j3.addon && j3.addon.mediaKind === 'subtitle', 'timedtext fmt=json3 subtitle detected');

    console.log('== 4. disguised image/png HLS & spoofed-PNG MPEG-TS segments (module 28)');
    const disgHls = find(links, /\/x9\/disguised\.png$/);
    ok(disgHls && disgHls.addon && disgHls.addon.manifest === 'hls', 'disguised image/png HLS playlist detected');
    const disgSeg = links.find((l) => l.groupKey && l.groupKey.startsWith('disg:') && /\/x9\/spoof\//.test(l.url));
    ok(disgSeg && disgSeg.segmented && disgSeg.segmented.count === 3, `spoofed-PNG MPEG-TS segments grouped into 1 card (${disgSeg && disgSeg.segmented && disgSeg.segmented.count})`);

    console.log('== 5. outbound Worker.postMessage (module 29)');
    const wmsg = find(links, /\/media\/to-worker\.m3u8$/);
    ok(wmsg && wmsg.addon && wmsg.addon.source === 'workerMsg', 'URL sent to Web Worker via postMessage detected');

    console.log('== 6. redirect chain correlation (module 34)');
    ok(!!find(links, /\/media\/redir-target\.mp4$/), 'redirect target listed');

    console.log('== 7. PerformanceResourceTiming & CacheStorage (module 31)');
    const cached = find(links, /\/x9\/cached\.mp4$/);
    ok(cached && cached.addon && cached.addon.source === 'cache', 'CacheStorage video URL detected');
    // Simulate a pre-loaded video cleared from background state, then recovered by forceContentScan via performance API
    await b.evalIn(r.sessionId, `fetch('/x9/preloaded.mp4').then((r) => r.arrayBuffer())`);
    await sleep(400);
    await b.evalW(`videoLinks.get(${r.tabId}).delete(${JSON.stringify(`${BASE}/x9/preloaded.mp4`)}); saveTabLinksDebounced(${r.tabId})`);
    await sleep(300);
    await b.evalW(`new Promise((res) => chrome.tabs.sendMessage(${r.tabId}, { action: 'forceContentScan' }, () => res()))`);
    await sleep(1200);
    const afterPerf = await b.evalW(`getTabLinks(${r.tabId})`);
    const perfHit = find(afterPerf, /\/x9\/preloaded\.mp4$/);
    ok(perfHit && perfHit.addon && perfHit.addon.source === 'perf', 'PerformanceResourceTiming recovers previously loaded video');

    console.log('== 8. HTML/SSR/lazy markup & Closed Shadow DOM & ABR split (modules 30, 32)');
    ok(!!find(links, /\/media\/from-noscript\.mp4$/), '<noscript> video detected');
    ok(!!find(links, /youtube\.com\/watch\?v=dQw4w9WgXcQ$/), '<noscript> YouTube embed detected');
    ok(!!find(links, /\/media\/entity-video\.mp4$/), 'HTML-entity-encoded data-* URL detected');
    ok(!!find(links, /player\.vimeo\.com\/video\/12345678$/), 'meta[name="twitter:player"] embed detected');
    ok(!!find(links, /\/x9\/jsonld-stream\?id=99$/), 'extension-less JSON-LD VideoObject.contentUrl detected');
    ok(!!find(links, /player\.mux\.com\/EcHgOK9coz5K4rjSwOkoE7Y7O01201YMIC200RI6lNxnhs$/), 'JSON-LD Mux embed detected');
    ok(!!find(links, /framatube\.org\/videos\/embed\/9db9f3f1-9b54-44ed-9e91-461d262d2205$/), 'data-litespeed-src PeerTube embed detected');
    ok(!!find(links, /iframe\.videodelivery\.net\/e7bd2dd67e0f8860b4ae81e33a966049$/), 'Cloudflare Stream embed detected');
    ok(!!find(links, /iframe\.mediadelivery\.net\/embed\/12345\/01234567-89ab-cdef-0123-456789abcdef$/), 'Bunny Stream embed detected');
    ok(!!find(links, /loom\.com\/embed\/0123456789abcdef0123456789abcdef$/), 'Loom embed detected');
    ok(!!find(links, /\/media\/closed-shadow\.mp4$/), 'Closed Shadow DOM <video> detected');
    const abrGroups = links.filter((l) => l.groupKey && l.groupKey.startsWith('segfam:') && /\/x9\/abr\//.test(l.url));
    ok(abrGroups.length === 2, `ABR quality switch forms 2 separate segment cards (got ${abrGroups.length})`);

    console.log('== popup badges & redirect panel');
    const p = await openPopup(b, r.tabId);
    const redirUi = await p.ev(`(async () => {
      const card = Array.from(document.querySelectorAll('.link-card')).find((c) => /\\/media\\/redir-target\\.mp4$/.test(c.dataset.url));
      if (!card) return null;
      const btn = Array.from(card.querySelectorAll('.variants-toggle')).find((b) => /Redirected/.test(b.textContent));
      if (!btn) return { hasBtn: false };
      btn.click();
      await new Promise((r) => setTimeout(r, 150));
      const box = card.querySelector('.x3-box');
      const copy = box && Array.from(box.querySelectorAll('button')).find((b) => b.textContent === 'Copy');
      if (copy) copy.click();
      await new Promise((r) => setTimeout(r, 150));
      return { hasBtn: true, boxText: box ? box.innerText : '', copied: window.__copied.slice() };
    })()`);
    ok(redirUi && redirUi.hasBtn && /\/x9\/redir-start/.test(redirUi.boxText) && redirUi.copied[0] && redirUi.copied[0].endsWith('/x9/redir-start'), `↪ Redirected toggle shows & copies original URL (${JSON.stringify(redirUi)})`);

    const subCat = await p.ev(`(() => {
      const c = Array.from(document.querySelectorAll('.link-card')).find((x) => /\\/x9\\/subs\\.ass$/.test(x.dataset.url));
      return c ? (c.querySelector('.type-tag') || {}).textContent : '';
    })()`);
    ok(subCat === 'Subtitle', `.ass card categorised as Subtitle (${subCat})`);

    const resolveCount = await p.ev(`Array.from(document.querySelectorAll('.link-card button')).filter((b) => b.textContent === '🔍 Resolve').length`);
    ok(resolveCount >= 5, `🔍 Resolve buttons shown on new embeds incl. Bunny & Loom (${resolveCount})`);

    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 400) : ''}`);
  } finally {
    await b.close();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
