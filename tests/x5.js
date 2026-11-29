// Browser test for addon5-popup.js: 🔎 Deep scan finds videos that load on scroll / hover, the list of players that
// wait for a click (and its ▶ Click), ✓ Copied marks, and ⚙ 📋 Remember copies with the 🕘 Recent list.
// Run: node tests/x5.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGE = `${BASE}/pages/x5.html`;
const has = (links, re) => links.some((l) => re.test(l.url));

async function openPopup(b, tabId) {
  const { targetId } = await b.cdp.send('Target.createTarget', { url: 'about:blank' });
  const sessionId = await b.attach(targetId, 'popup');
  await b.cdp.send('Page.enable', {}, sessionId);
  await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { const q = chrome.tabs.query.bind(chrome.tabs);
      window.__copied = []; navigator.clipboard.writeText = (t) => { window.__copied.push(t); return Promise.resolve(); };
      chrome.tabs.query = (info, cb) => { if (info && info.active) { const p = chrome.tabs.get(${tabId}).then((t) => [t]); if (cb) { p.then(cb); return undefined; } return p; } return q(info, cb); }; })();`
  }, sessionId);
  await b.cdp.send('Page.navigate', { url: `chrome-extension://${b.worker.extId}/popup.html` }, sessionId);
  await sleep(3500);
  return { targetId, ev: (e) => b.evalIn(sessionId, e) };
}

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9361);
  try {
    const r = await runPage(b, PAGE, 4000);
    const links0 = await b.evalW(`getTabLinks(${r.tabId})`);
    ok(has(links0, /x5-plain\.mp4$/), 'plain video found as before');
    // (the facade's data-video-url is read by the existing page scan already)
    ok(!has(links0, /x5-scroll\.mp4$/) && !has(links0, /x5-hover\.mp4$/), `scroll / hover videos not loaded before (${links0.map((l) => l.url.split('/').pop()).join(', ')})`);

    console.log('== players waiting for a click');
    const p = await openPopup(b, r.tabId);
    const wait = await p.ev(`document.getElementById('x5Waiting').innerText`);
    ok(/⏯ \d+ players wait for a click/.test(wait), `banner: ${wait.split('\n')[0]}`);
    await p.ev(`document.querySelector('.x5-wait-toggle').click()`);
    await sleep(200);
    const rows = await p.ev(`Array.from(document.querySelectorAll('.x5-wait-row')).map((r) => r.innerText.split(String.fromCharCode(10)).join(' '))`);
    console.log('     ' + rows.join('\n     '));
    ok(rows.some((t) => /Player picture.*Facade clip/.test(t)), 'facade listed');
    ok(rows.some((t) => /Video player, empty.*Data-src clip.*Copy/.test(t)), 'empty video with data-src listed, with Copy');
    ok(rows.some((t) => /Embedded player, not loaded/.test(t)), 'lazy embed listed');

    console.log('== 🔎 Deep scan');
    ok(await p.ev(`!!document.getElementById('x5DeepBtn')`), 'Deep button in the toolbar');
    await p.ev(`document.getElementById('x5DeepBtn').click()`);
    // The real popup sits over the page, which stays visible (and keeps scrolling / rendering); here the popup is a
    // tab of its own, so bring the page's tab to the front while it scrolls
    await b.cdp.send('Target.activateTarget', { targetId: r.targetId });
    await sleep(15000);
    const links1 = await b.evalW(`getTabLinks(${r.tabId})`);
    ok(has(links1, /x5-scroll\.mp4$/), 'video that loads on scroll found');
    ok(has(links1, /x5-hover\.mp4$/), 'video that loads on hover found');
    ok(links0.every((o) => links1.some((n) => n.url === o.url)), 'every link from before still listed');
    const pageY = await b.evalIn(r.sessionId, 'scrollY');
    ok(pageY === 0, `page scrolled back (${pageY})`);

    console.log('== ▶ Click');
    await p.ev(`(() => { const row = Array.from(document.querySelectorAll('.x5-wait-row')).find((r) => /Facade clip/.test(r.innerText)); row.querySelector('.btn-copy').click(); })()`);
    await sleep(5000);
    ok(await b.evalIn(r.sessionId, `!!document.querySelector('.video-facade video')`), 'clicked facade loaded its player');
    ok(has(await b.evalW(`getTabLinks(${r.tabId})`), /x5-facade\.mp4$/), 'its video is listed');

    console.log('== ✓ Copied');
    await p.ev(`(() => { const c = Array.from(document.querySelectorAll('.link-card')).find((c) => /x5-plain/.test(c.dataset.url)); c.querySelector('.btn-copy').click(); })()`);
    await sleep(400);
    ok(await p.ev(`!!Array.from(document.querySelectorAll('.link-card')).find((c) => /x5-plain/.test(c.dataset.url)).querySelector('.x5-copied')`), 'copied card marked');
    ok(await p.ev(`document.querySelectorAll('.x5-copied').length`) === 1, 'only that card marked');
    ok(await p.ev(`document.getElementById('x5RecentBtn').style.display === 'none'`), '🕘 hidden while Remember copies is off');
    await b.cdp.send('Target.closeTarget', { targetId: p.targetId });
    const p2 = await openPopup(b, r.tabId);
    ok(await p2.ev(`document.querySelectorAll('.x5-copied').length`) === 1, 'mark kept when the popup opens again');
    ok(!(await b.evalW(`chrome.storage.local.get('x5Recent').then((r) => r.x5Recent)`)), 'nothing kept in local storage while off');

    console.log('== 📋 Remember copies');
    await p2.ev(`(() => { const c = document.getElementById('setRememberCopies'); c.checked = true; c.dispatchEvent(new Event('change')); })()`);
    await sleep(400);
    ok(await p2.ev(`document.getElementById('x5RecentBtn').style.display === ''`), '🕘 shown');
    await p2.ev(`Array.from(document.querySelectorAll('.link-card')).find((c) => /x5-scroll/.test(c.dataset.url)).querySelectorAll('.card-actions-bar .btn-piped')[1].click()`);
    await sleep(400);
    const kept = await b.evalW(`chrome.storage.local.get(['x5Recent', 'x5Copied'])`);
    ok(kept.x5Recent && kept.x5Recent.length === 1 && /x5-scroll\.mp4\|.*\|/.test(kept.x5Recent[0].text), `+ Name copy kept (${kept.x5Recent && kept.x5Recent[0] && kept.x5Recent[0].text})`);
    ok(kept.x5Copied && kept.x5Copied.length === 2, `marks kept in local storage (${kept.x5Copied && kept.x5Copied.length})`);
    await p2.ev(`document.getElementById('x5RecentBtn').click()`);
    await sleep(200);
    ok((await p2.ev(`document.querySelectorAll('.x5-recent-row').length`)) === 1, '🕘 list shows it');
    await p2.ev(`document.querySelector('.x5-recent-row .btn-copy').click()`);
    await sleep(300);
    ok((await p2.ev(`window.__copied[window.__copied.length - 1]`)) === kept.x5Recent[0].text, 'Copy again copies the same text');
    ok((await b.evalW(`chrome.storage.local.get('x5Recent').then((r) => r.x5Recent.length)`)) === 1, 'copying from the list does not add it again');
    await p2.ev(`(() => { const c = document.getElementById('setRememberCopies'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
    await sleep(400);
    const gone = await b.evalW(`chrome.storage.local.get(['x5Recent', 'x5Copied'])`);
    ok(!gone.x5Recent && !gone.x5Copied, 'turning it off deletes the kept list');
    ok(await p2.ev(`document.getElementById('x5RecentBtn').style.display === 'none'`), '🕘 hidden again');
    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 400) : ''}`);
  } finally {
    await b.close();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
