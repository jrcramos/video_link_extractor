// Browser test for ⭐ Best only with files fetched in pieces, and for the side panel (panel.html, addon8-*.js), on
// tests/pages/x8.html. The panel is Chrome's real one, opened with the popup's 📌 button. Checks that:
//   - Best only unticks the byte-range pieces of a file that is listed whole, and nothing you ticked by hand
//   - the panel follows the active tab, keeps each tab's ticks, and stays put on this extension's own tabs
//   - it fits a narrow panel, and ends a preview when its tab is left
//   - ⚙ "Toolbar icon opens" switches the icon between the popup and the panel, also after a worker restart
// Run: node tests/x8.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/x8.html`;

// in a popup page (doc: its document): the cards' short addresses, ticked ones only when asked
const CARDS = (doc, ticked) => `[...${doc}.querySelectorAll('.link-card')].filter((c) => !${ticked} || c.querySelector('input[type=checkbox]').checked).map((c) => c.dataset.url.split('/x8/').pop()).sort()`;
const ON = `document.querySelector('iframe.on').contentDocument`;

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9391);
  const ext = `chrome-extension://${b.worker.extId}`;
  const same = (a, c) => JSON.stringify(a) === JSON.stringify(c);
  const until = async (fn, ms = 6000) => { const end = Date.now() + ms; let v = await fn(); while (!v && Date.now() < end) { await sleep(150); v = await fn(); } return v; };
  const open = async (url, label) => {
    const { targetId } = await b.cdp.send('Target.createTarget', { url });
    return b.attach(targetId, label);
  };
  const activate = (tabId) => b.evalW(`chrome.tabs.update(${tabId}, { active: true })`);
  try {
    const main = await runPage(b, PAGE, 2500);
    const two = await runPage(b, `${PAGE}?page=two`, 1500);

    console.log('== Best only: files fetched in pieces');
    const popup = await open(`${ext}/popup.html?tab=${main.tabId}`, 'popup');
    const ticked = () => b.evalIn(popup, CARDS('document', true));
    const pieces = ['720p', '1080p'].flatMap((q) => ['0&byteend=99', '100&byteend=199'].map((r) => `clip_${q}.mp4?bytestart=${r}`));
    const all = [...pieces, 'clip_720p.mp4', 'clip_1080p.mp4', 'single.mp4'].sort();
    await until(async () => (await ticked()).length === all.length);
    ok(same(await ticked(), all), `off: all ${all.length} links ticked, as before`);
    await b.evalIn(popup, `document.getElementById('bestOnlyToggle').click()`);
    await sleep(500);
    ok(same(await ticked(), ['clip_1080p.mp4', 'single.mp4']), `on: only the best whole file and the other video (${(await ticked()).join(', ')})`);
    ok(same(await b.evalIn(popup, CARDS('document', false)), all), 'on: every link is still listed');
    await b.evalIn(popup, `[...document.querySelectorAll('.link-card')].find((c) => c.dataset.url.endsWith('clip_720p.mp4?bytestart=0&byteend=99')).querySelector('input[type=checkbox]').click()`);
    await b.evalIn(popup, `document.getElementById('sortSelect').dispatchEvent(new Event('change'))`);
    await sleep(300);
    ok((await ticked()).includes('clip_720p.mp4?bytestart=0&byteend=99'), 'a piece ticked by hand stays ticked');
    await b.evalIn(popup, `document.getElementById('bestOnlyToggle').click()`);
    await sleep(500);
    ok(same(await ticked(), all), 'off again: all ticked again');

    console.log('== side panel');
    await activate(main.tabId);
    const plain = await open(`${ext}/popup.html`, 'popup'); // the button is only in the popup, not in the panel's views
    ok(await until(() => b.evalIn(plain, `!!document.getElementById('x8PanelBtn')`)) && !(await b.evalIn(popup, `!!document.getElementById('x8PanelBtn')`)), '📌 is in the popup, not in the panel');
    await activate(main.tabId);
    await sleep(300);
    await b.cdp.send('Runtime.evaluate', { expression: `document.getElementById('x8PanelBtn').click()`, userGesture: true }, plain);
    const targets = async () => (await b.cdp.send('Target.getTargets')).targetInfos;
    const target = await until(async () => (await targets()).find((t) => t.url === `${ext}/panel.html`));
    if (!ok(!!target, 'the button opens Chrome\'s side panel')) throw new Error('no side panel');
    ok(await until(async () => !(await targets()).some((t) => t.url === `${ext}/popup.html`)), 'the popup closes');
    const panel = await b.attach(target.targetId, 'popup');
    const cards = (onlyTicked) => b.evalIn(panel, `(() => { const f = document.querySelector('iframe.on'); return f ? ${CARDS('f.contentDocument', !!onlyTicked)} : []; })()`);
    ok(await until(async () => same(await cards(), all)), 'it lists the links of the active tab');
    await b.evalIn(panel, `[...${ON}.querySelectorAll('.link-card')].find((c) => c.dataset.url.endsWith('single.mp4')).querySelector('input[type=checkbox]').click()`);
    await activate(two.tabId);
    ok(await until(async () => same(await cards(), ['two.mp4'])), 'another tab: its links');
    await activate(main.tabId);
    ok(await until(async () => same(await cards(true), all.filter((u) => u !== 'single.mp4'))), 'back: the box you unticked is still unticked');

    await b.cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false }, panel);
    await b.evalIn(panel, `${ON}.getElementById('exportDropdownBtn').click()`);
    await sleep(300);
    const box = await b.evalIn(panel, `(() => { const d = ${ON}; const r = d.getElementById('exportMenu').getBoundingClientRect(); const wide = [...d.querySelectorAll('.header *, .toolbar-row *, .link-card *')].filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > 321 || e.getBoundingClientRect().left < -1)); return { page: d.documentElement.scrollWidth, left: r.left, right: r.right, wide: wide.slice(0, 3).map((e) => e.className || e.tagName) }; })()`);
    ok(box.page <= 320 && box.left >= 0 && box.right <= 320 && !box.wide.length, `everything fits a 320 px panel, the Export menu too (${JSON.stringify(box)})`);
    await b.evalIn(panel, `${ON}.body.click()`);
    await b.cdp.send('Emulation.clearDeviceMetricsOverride', {}, panel);

    await b.evalIn(panel, `[...${ON}.querySelectorAll('.link-card')].find((c) => c.dataset.url.endsWith('clip_1080p.mp4')).querySelector('.btn-preview').click()`);
    const playing = `[...document.querySelectorAll('iframe')].reduce((n, f) => n + f.contentDocument.querySelectorAll('.btn-preview.active').length, 0)`;
    const started = await until(async () => (await b.evalIn(panel, playing)) === 1);
    await activate(two.tabId);
    ok(started && await until(async () => (await b.evalIn(panel, playing)) === 0), 'a ▶ Play preview ends when its tab is left');

    await until(async () => same(await cards(), ['two.mp4']));
    await b.evalW(`chrome.tabs.create({ url: chrome.runtime.getURL('player.html') + '?kind=video&src=' + encodeURIComponent('${BASE}/media/x8/two.mp4') })`);
    const front = await until(() => b.evalIn(panel, `chrome.tabs.query({ active: true, currentWindow: true }).then((l) => (l[0].url || '').includes('/player.html'))`));
    await sleep(700);
    ok(front && same(await cards(), ['two.mp4']), 'a player tab in front: the list it came from stays');

    // the tab loads its next page while the panel is open
    await activate(two.tabId);
    await b.cdp.send('Page.navigate', { url: `${PAGE}?page=next` }, two.sessionId);
    ok(await until(async () => same(await cards(), ['next.mp4']), 8000), 'the tab\'s next page: its links');

    const extra = [];
    for (let i = 0; i < 6; i++) { extra.push(await b.evalW(`chrome.tabs.create({ url: '${PAGE}?page=more${i}' }).then((t) => t.id)`)); await sleep(500); }
    await until(async () => same(await cards(), ['more5.mp4']), 8000);
    const views = await b.evalIn(panel, `document.querySelectorAll('iframe').length`);
    await b.evalW(`chrome.tabs.remove(${JSON.stringify(extra)})`);
    await sleep(800);
    const after = await b.evalIn(panel, `[...document.querySelectorAll('iframe')].map((f) => Number(f.src.split('tab=')[1]))`);
    ok(views === 5 && !after.some((id) => extra.includes(id)), `at most 5 tabs kept (${views}), closed ones let go`);

    console.log('== ⚙ Toolbar icon opens');
    const icon = () => b.evalW(`Promise.all([chrome.action.getPopup({}), chrome.sidePanel.getPanelBehavior()]).then(([p, s]) => [p.split('/').pop(), s.openPanelOnActionClick])`);
    ok(same(await icon(), ['popup.html', false]), 'the popup, until the setting is changed');
    const choose = (v) => b.evalIn(popup, `(() => { const s = document.getElementById('setIconOpens'); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
    await choose('panel');
    ok(await until(async () => same(await icon(), ['', true])), 'set to the side panel');
    await b.stopWorker();
    await b.evalIn(popup, `new Promise((r) => chrome.runtime.sendMessage({ action: 'getLinks', tabId: ${main.tabId} }, () => { void chrome.runtime.lastError; r(); }))`);
    await b.findWorker();
    ok(await until(async () => same(await icon(), ['', true])), 'kept after the worker was stopped');
    await choose('popup');
    ok(await until(async () => same(await icon(), ['popup.html', false])), 'and back to the popup');

    const errors = b.errors.filter((e) => !/^page/.test(e.where));
    ok(errors.length === 0, `no script errors${errors.length ? ': ' + JSON.stringify(errors).slice(0, 400) : ''}`);
  } finally {
    await b.close();
    server.closeAllConnections();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
