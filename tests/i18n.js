// Browser test for i18n.js: the popup, the player tab and the download tab in each language.
//   - ⚙ 🌐 Language is offered, and choosing a language draws the popup in it
//   - the English texts the popup shows are replaced (none of locales/keys.js is left in English on screen)
//   - card titles, links, the Referer line and everything copied (Copy, + Ref, + Name, yt-dlp) stay exactly as in
//     English
//   - no script errors
// Run: node tests/i18n.js        (needs Playwright's Chromium or VLE_CHROME=<chrome.exe>)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { launch, runPage, ROOT, BASE, PORT, sleep } = require('./run');
const { start } = require('./server');

let failures = 0;
const ok = (cond, msg) => { if (!cond) failures++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); return !!cond; };
const PAGES = [`${BASE}/pages/legacy.html`, `${BASE}/pages/x3.html`];
const ctx = {};
ctx.globalThis = ctx;
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'locales/keys.js'), 'utf8'), ctx);
const KEYS = ctx.__VLE_I18N_KEYS__.filter((k) => !/[{<]/.test(k));
const LANGS = ['es', 'pt', 'fr', 'de', 'it', 'ru', 'zh', 'ja', 'ko'];
// the texts each language writes the same as English (a name, an abbreviation, the same word)
const SAME = {};
LANGS.forEach((l) => {
  const c = {};
  c.globalThis = c;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, `locales/${l}.js`), 'utf8'), c);
  SAME[l] = new Set(ctx.__VLE_I18N_KEYS__.filter((k, i) => c.__VLE_LOCALE__.texts[i] === k));
});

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
  await sleep(4500);
  return { targetId, sessionId, ev: (e) => b.evalIn(sessionId, e) };
}

// what the popup shows that must never change with the language, and what each card copies
const SNAPSHOT = `(async () => {
  const cards = Array.from(document.querySelectorAll('#links-container .link-card'));
  const out = { cards: [], copies: [] };
  for (const c of cards) {
    out.cards.push({ url: c.dataset.url, title: (c.querySelector('.card-title') || {}).textContent || '', link: (c.querySelector('.link-url') || {}).textContent || '',
      buttons: c.querySelectorAll('.card-actions-bar button').length });
    const bar = c.querySelector('.card-actions-bar');
    for (const cls of ['.btn-copy', '.btn-piped', '.btn-ytdlp']) {
      bar.querySelectorAll(cls).forEach((btn) => { if (btn.style.display !== 'none' && !btn.dataset.x3) btn.click(); });
    }
  }
  await new Promise((r) => setTimeout(r, 300));
  out.copies = window.__copied.slice();
  return out;
})()`;
// English texts of keys.js still on screen (outside card titles, links and other things never translated)
const LEFT = (keys) => `(() => {
  const keys = new Set(${JSON.stringify(keys)});
  const skip = '.card-title, .link-url, .x3-url, .x4-value, .x5-recent-text, code, script, style, #scanOffHost, [data-no-i18n]';
  const left = new Set();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walk.nextNode())) { const t = n.data.trim(); if (t && keys.has(t) && !n.parentElement.closest(skip)) left.add(t); }
  document.querySelectorAll('[title], [placeholder]').forEach((e) => { if (e.closest(skip)) return; [e.title, e.placeholder].forEach((t) => { if (t && keys.has(t.trim())) left.add(t.trim()); }); });
  return Array.from(left);
})()`;

async function setLang(b, lang) {
  await b.evalW(`chrome.storage.local.set({ uiLanguage: ${JSON.stringify(lang)} })`);
}

async function main() {
  const server = await start(PORT);
  const b = await launch('new', ROOT, 9363);
  try {
    for (const page of PAGES) {
      console.log(`== ${page.replace(BASE, '')}`);
      const r = await runPage(b, page, 4000);
      await setLang(b, 'en');
      const en = await openPopup(b, r.tabId);
      ok(await en.ev(`!!document.getElementById('setUiLanguage')`), '⚙ 🌐 Language offered');
      ok((await en.ev(`document.documentElement.lang`)) === 'en' && !(await en.ev(`!!globalThis.__VLE_I18N_KEYS__`)), 'English: no language file loaded');
      const base = await en.ev(SNAPSHOT);
      ok(base.cards.length > 3 && base.copies.length > 3, `English: ${base.cards.length} cards, ${base.copies.length} copies`);
      await b.cdp.send('Target.closeTarget', { targetId: en.targetId });

      for (const lang of LANGS) {
        await setLang(b, lang);
        const p = await openPopup(b, r.tabId);
        const shown = await p.ev(`document.documentElement.lang`);
        const left = await p.ev(LEFT(KEYS.filter((k) => !SAME[lang].has(k))));
        const snap = await p.ev(SNAPSHOT);
        const sample = await p.ev(`[document.querySelector('#clearButton').textContent, (document.querySelector('.card-actions-bar .btn-copy') || {}).textContent, document.getElementById('searchInput').placeholder]`);
        ok(shown === lang, `${lang}: popup drawn in ${shown} (${sample.join(' | ')})`);
        ok(!left.length, `${lang}: no English text left${left.length ? `: ${JSON.stringify(left).slice(0, 300)}` : ''}`);
        ok(JSON.stringify(snap.cards) === JSON.stringify(base.cards), `${lang}: card titles, links and buttons as in English`);
        ok(JSON.stringify(snap.copies) === JSON.stringify(base.copies), `${lang}: every copied text identical (${snap.copies.length})`);
        await b.cdp.send('Target.closeTarget', { targetId: p.targetId });
      }
      await b.cdp.send('Target.closeTarget', { targetId: r.targetId });
    }

    console.log('== player and download tabs');
    for (const lang of ['es', 'ja']) {
      await setLang(b, lang);
      const ext = `chrome-extension://${b.worker.extId}`;
      const media = `${BASE}/media/clip.mp4`;
      for (const [file, check] of [
        [`player.html?src=${encodeURIComponent(media)}&ref=${encodeURIComponent(BASE + '/pages/x6.html')}&title=Clip&kind=video&name=Clip`, `document.querySelector('.meta').innerText + ' | ' + document.getElementById('actions').innerText`],
        [`download.html?src=${encodeURIComponent(BASE + '/x6/none.m3u8')}&ref=&name=Clip&kind=hls`, `document.getElementById('sub').innerText + document.getElementById('notes').innerText + ' | ' + document.querySelector('.meta').innerText`]
      ]) {
        const { targetId } = await b.cdp.send('Target.createTarget', { url: `${ext}/${file}` });
        const sessionId = await b.attach(targetId, file.split('?')[0]);
        await sleep(4000);
        const text = await b.evalIn(sessionId, check);
        const left = await b.evalIn(sessionId, LEFT(KEYS.filter((k) => !SAME[lang].has(k))));
        ok(!left.length && (await b.evalIn(sessionId, 'document.documentElement.lang')) === lang, `${lang} ${file.split('?')[0]}: ${text.replace(/\s+/g, ' ').slice(0, 140)}${left.length ? ` LEFT: ${left.join(', ')}` : ''}`);
        await b.cdp.send('Target.closeTarget', { targetId });
      }
    }
    await setLang(b, 'auto');
    ok(b.errors.length === 0, `no script errors${b.errors.length ? ': ' + JSON.stringify(b.errors).slice(0, 600) : ''}`);
  } finally {
    await b.close();
    server.close();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
