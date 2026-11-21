// Browser test for ⚙ "Sites not scanned": a listed site collects nothing (also right after a worker restart), the
// popup shows that the site is skipped, and "Scan this site" / unticking puts it back.
// Run: node tests/exclude.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/legacy.html`;

async function openPopup(b, tabId) {
  const { targetId } = await b.cdp.send('Target.createTarget', { url: 'about:blank' });
  const sessionId = await b.attach(targetId, 'popup');
  await b.cdp.send('Page.enable', {}, sessionId);
  await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (info, cb) => { if (info && info.active) { const p = chrome.tabs.get(${tabId}).then((t) => [t]); if (cb) { p.then(cb); return undefined; } return p; } return q(info, cb); }; })();`
  }, sessionId);
  await b.cdp.send('Page.navigate', { url: `chrome-extension://${b.worker.extId}/popup.html` }, sessionId);
  await sleep(3000);
  return { targetId, sessionId, ev: (e) => b.evalIn(sessionId, e) };
}

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9343);
  try {
    console.log('== not excluded');
    const r0 = await runPage(b, PAGE, 6000);
    ok(r0.probed.length > 0, `links found as before (${r0.probed.length})`);
    const before = r0.probed.length;

    console.log('== excluded from the popup ⚙ (Skip this site)');
    const p = await openPopup(b, r0.tabId);
    ok(await p.ev(`!document.getElementById('scanOffBanner').classList.contains('show')`), 'no banner before');
    await p.ev(`(() => { const c = document.getElementById('setSkipSite'); c.checked = true; c.dispatchEvent(new Event('change')); })()`);
    await sleep(500);
    ok((await b.evalW(`chrome.storage.local.get('excludedSites').then((r) => r.excludedSites)`) || []).join() === '127.0.0.1', 'site saved: 127.0.0.1');
    ok(await p.ev(`document.getElementById('scanOffBanner').classList.contains('show')`), 'banner shown');
    ok(await p.ev(`document.getElementById('setExcludedSites').value`) === '127.0.0.1', 'list shows the site');
    await b.cdp.send('Target.closeTarget', { targetId: p.targetId });
    await b.cdp.send('Target.closeTarget', { targetId: r0.targetId }); // runPage finds its tab by URL

    const r1 = await runPage(b, PAGE, 6000);
    ok(r1.probed.length === 0, `nothing collected on the excluded site (${r1.probed.length})`);
    ok(!(await b.evalW(`getTabDrmSummary(${r1.tabId})`)), 'no DRM note');
    const p0 = await openPopup(b, r1.tabId);
    ok(await p0.ev(`document.getElementById('scanOffBanner').classList.contains('show')`), 'popup on the excluded tab: banner shown');
    await b.cdp.send('Target.closeTarget', { targetId: p0.targetId });
    await b.cdp.send('Target.closeTarget', { targetId: r1.targetId });

    console.log('== excluded, worker restarted');
    await b.stopWorker();
    const r2 = await runPage(b, PAGE, 6000).catch(async () => { await b.findWorker(); return runPage(b, PAGE, 6000); });
    await b.findWorker();
    ok((await b.evalW(`getTabLinks(${r2.tabId})`)).length === 0, 'nothing collected after a worker restart');

    console.log('== list edited by hand: subdomain / URL forms');
    await b.evalW(`chrome.storage.local.set({ excludedSites: ['https://www.example.com/path', '*.Example.ORG'] })`);
    await sleep(300);
    ok(await b.evalW(`isExcludedUrl('https://video.example.com/x') && isExcludedUrl('http://example.org/') && !isExcludedUrl('https://notexample.test/') && !isExcludedUrl('${PAGE}')`), 'host matching (subdomains, not look-alikes)');
    await b.evalW(`chrome.storage.local.set({ excludedSites: ['127.0.0.1'] })`);
    await sleep(300);

    console.log('== "Scan this site" in the popup');
    const p2 = await openPopup(b, r2.tabId);
    ok(await p2.ev(`document.getElementById('scanOffBanner').classList.contains('show')`), 'banner shown');
    await p2.ev(`document.getElementById('scanOffResume').click()`);
    await sleep(500);
    ok((await b.evalW(`chrome.storage.local.get('excludedSites').then((r) => r.excludedSites)`) || []).length === 0, 'site removed from the list');
    ok(await p2.ev(`!document.getElementById('scanOffBanner').classList.contains('show')`), 'banner hidden');
    await b.cdp.send('Target.closeTarget', { targetId: p2.targetId });
    await b.cdp.send('Target.closeTarget', { targetId: r2.targetId });

    const r3 = await runPage(b, PAGE, 6000);
    ok(r3.probed.length === before, `links found again (${r3.probed.length} / ${before})`);
    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 400) : ''}`);
  } finally {
    await b.close();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
