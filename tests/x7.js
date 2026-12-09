// Browser test for the add-on modules 23-26 (addon7-*.js): the whole file of a file fetched in byte ranges named in
// its address, more formats / types, HLS playlists the page made in memory, and your own patterns in ⚙ Settings
// (links to list, links to hide). tests/run.js checks that every old link stays the same on the same page.
// Run: node tests/x7.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/x7.html`;
const find = (links, re) => links.find((l) => re.test(l.url));
const x7 = (l) => !!(l && l.addon && l.addon.x7 && l.addon.onlyNew);

async function openPopup(b, tabId) {
  const { targetId } = await b.cdp.send('Target.createTarget', { url: 'about:blank' });
  const sessionId = await b.attach(targetId, 'popup');
  await b.cdp.send('Page.enable', {}, sessionId);
  await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = (info, cb) => { if (info && info.active) { const p = chrome.tabs.get(${tabId}).then((t) => [t]); if (cb) { p.then(cb); return undefined; } return p; } return q(info, cb); };
      window.__blobs = []; const create = URL.createObjectURL; URL.createObjectURL = function (o) { window.__blobs.push(o); return create.call(URL, o); };
      HTMLAnchorElement.prototype.click = function () {}; })();`
  }, sessionId);
  await b.cdp.send('Page.navigate', { url: `chrome-extension://${b.worker.extId}/popup.html` }, sessionId);
  await sleep(3500);
  return { targetId, ev: (e) => b.evalIn(sessionId, e) };
}
const cards = (p) => p.ev(`Array.from(document.querySelectorAll('.link-card')).map((c) => ({ url: c.dataset.url, tags: Array.from(c.querySelectorAll('.tag-row > *')).map((t) => t.textContent) }))`);
const setBox = (p, id, text) => p.ev(`(() => { const t = document.getElementById(${JSON.stringify(id)}); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('change')); })()`);

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9371);
  try {
    const r = await runPage(b, PAGE, 6000);
    const links = r.probed;
    console.log(`  info ${links.length} links: ${links.map((l) => `${l.url.replace(BASE, '')}${l.addon && l.addon.source ? ` [${l.addon.source}]` : ''}`).join(', ')}`);

    console.log('== module 23: the whole file of byte-range pieces');
    const whole = find(links, /\/media\/piece\.mp4\?k=1$/);
    ok(x7(whole) && whole.addon.source === 'wholefile', 'piece.mp4?k=1 listed as 📦 Whole file');
    ok(links.filter((l) => /\/media\/piece\.mp4\?k=1&bytestart=/.test(l.url)).length === 2, 'both pieces still listed as before');

    console.log('== module 24: more formats / types');
    const hid = (re) => { const l = find(links, re); return x7(l) && l.addon.source === 'hidden' ? l.addon : null; };
    ok(hid(/\/bin\/clip\.mpg$/), '.mpg (served as octet-stream)');
    ok((hid(/\/bin\/talk2\.wma$/) || {}).mediaKind === 'audio', '.wma, as audio');
    ok(hid(/\/bin\/oggstream$/), 'application/ogg without extension');
    ok((hid(/localhost:\d+\/bin\/hls-type$/) || {}).manifest === 'hls', 'application/mpegurl, as an HLS stream');
    ok((hid(/\/bin\/dl\?f=1$/) || {}).hiddenVia === 'download', 'Content-Disposition naming a .wma file');

    console.log('== module 25: playlists made in memory');
    const blob = find(links, /\/x7\/mem\/s1\.ts#vle-memory-/);
    ok(x7(blob) && blob.addon.source === 'memory' && blob.segmented && blob.segmented.count === 3, `blob: playlist listed once, 3 pieces (${blob && blob.segmented && blob.segmented.count})`);
    ok(blob && blob.segmented && /\/x7\/key"/.test(blob.segmented.text || '') && /#EXT-X-ENDLIST/.test(blob.segmented.text || ''), 'its own text kept (AES-128 key, end)');
    ok(blob && blob.segmented && blob.segmented.endMs === 10000, `length from the playlist (${blob && blob.segmented && blob.segmented.endMs} ms)`);
    const data = find(links, /\/x7\/data\/a1\.aac#vle-memory-/);
    ok(x7(data) && data.segmented && data.segmented.kind === 'audio', 'data: playlist of audio pieces');
    const q720 = find(links, /\/x7\/variant\?q=720$/);
    const q360 = find(links, /\/x7\/variant\?q=360$/);
    ok(x7(q720) && x7(q360) && q720.addon.source === 'memory', 'qualities named in a playlist kept in an API answer');
    ok(!find(links, /\/x7\/web\/s1\.ts#vle-memory-/), 'a copy of a playlist loaded from a web address: not listed again');
    ok(!!find(links, /\/x7\/abs\.m3u8$/), '...that address is listed as before');
    ok(!find(links, /rel\/s1\.ts/), 'pieces named relative to a blob: not listed');

    console.log('== module 26 off: no patterns, nothing more');
    ok(!find(links, /\/x7\/api\/media/) && !find(links, /\/x7\/rangefile\.bin/), 'addresses only your patterns would list are not listed');

    console.log('== popup');
    const p = await openPopup(b, r.tabId);
    const c1 = await cards(p);
    const tagOf = (re) => (c1.find((c) => re.test(c.url)) || { tags: [] }).tags.join(' ');
    ok(/📦 Whole file/.test(tagOf(/\/media\/piece\.mp4\?k=1$/)), '📦 badge');
    ok(/📝 In-memory playlist/.test(tagOf(/\/x7\/mem\/s1\.ts#vle-memory-/)), '📝 badge');
    ok(/🔓 Hidden link/.test(tagOf(/\/bin\/clip\.mpg$/)), '🔓 badge on a new format');
    const exported = await p.ev(`(async () => {
      const card = Array.from(document.querySelectorAll('.link-card')).find((c) => /\\/x7\\/mem\\/s1\\.ts#vle-memory-/.test(c.dataset.url));
      window.__blobs.length = 0;
      Array.from(card.querySelectorAll('button')).find((x) => x.textContent === '⬇ .m3u8').click();
      await new Promise((r) => setTimeout(r, 200));
      return window.__blobs[0] ? window.__blobs[0].text() : '';
    })()`);
    ok(/#EXT-X-KEY:METHOD=AES-128,URI="http:\/\/127\.0\.0\.1:\d+\/x7\/key"/.test(exported) && (exported.match(/#EXTINF/g) || []).length === 3, '⬇ .m3u8 saves the page\'s own playlist (with its key)');
    ok(await p.ev(`!!document.getElementById('setMatchRules') && !!document.getElementById('setHideRules')`), 'two boxes in ⚙ Settings');

    console.log('== module 26: your patterns');
    await setBox(p, 'setMatchRules', '# test\n*/x7/api/media?*\n/(.*\\/x7\\/rangefile\\.bin)\\?part=\\d+/\n/(broken/');
    await sleep(400);
    const stored = await b.evalW(`chrome.storage.local.get(['matchRules', 'hideRules'])`);
    ok(Array.isArray(stored.matchRules) && stored.matchRules.length === 4, `saved (${JSON.stringify(stored.matchRules)})`);
    ok(/⚠️ Not a valid pattern: \/\(broken\//.test(await p.ev(`document.querySelector('.x7-bad').textContent`)), 'a broken pattern is named');
    await b.cdp.send('Target.closeTarget', { targetId: p.targetId });
    await b.cdp.send('Page.navigate', { url: PAGE }, r.sessionId);
    await sleep(6000);
    const links2 = await b.evalW(`getTabLinks(${r.tabId})`);
    const api = find(links2, /\/x7\/api\/media\?id=5$/);
    ok(x7(api) && api.addon.source === 'rule', 'request matching a * pattern listed');
    const rng = find(links2, /\/x7\/rangefile\.bin/);
    ok(x7(rng) && /\/x7\/rangefile\.bin$/.test(rng.url), `a /regular expression/ group gives the address (${rng && rng.url})`);

    console.log('== module 26: links you hide');
    const p2 = await openPopup(b, r.tabId);
    const before = (await cards(p2)).length;
    await setBox(p2, 'setHideRules', '*/bin/oggstream\n*/x7/api/*');
    await sleep(600);
    const hidden = await cards(p2);
    ok(!hidden.some((c) => /\/bin\/oggstream$|\/x7\/api\//.test(c.url)) && hidden.length === before - 2, `matching cards hidden (${before} -> ${hidden.length})`);
    const json = await p2.ev(`(async () => {
      window.__blobs.length = 0;
      document.getElementById('exportJson').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      return window.__blobs[0] ? JSON.parse(await window.__blobs[0].text()) : null;
    })()`);
    ok(Array.isArray(json) && json.length === hidden.length && !json.some((x) => /oggstream/.test(x.url)), 'left out of the JSON export too');
    ok(!!find(await b.evalW(`getTabLinks(${r.tabId})`), /\/bin\/oggstream$/), 'still collected');
    await setBox(p2, 'setHideRules', '');
    await sleep(600);
    ok((await cards(p2)).length === before, 'back when the pattern is removed');
    await setBox(p2, 'setMatchRules', '');
    await sleep(300);
    ok(!(await b.evalW(`chrome.storage.local.get('matchRules').then((r) => r.matchRules.length)`)), 'patterns cleared');
    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 400) : ''}`);
  } finally {
    await b.close();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
