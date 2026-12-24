// addon5-popup.js - Four popup helpers, loaded before popup.js (which calls in at one marked place; without this
// file the popup works as before). They add, and change nothing the extension finds or copies:
//   🔎 Deep scan    scrolls the page (and its frames) to the end and back, wakes lazy players (hover, preload,
//                   lazy iframes), then asks the page for a new scan: links lazy pages only load on scroll / hover
//                   come in through the usual detection.
//   ⏯ Waiting      players that wait for a click before they load a video (empty <video>, lazy embeds, facades),
//                   listed with Show / Click / Copy (when their address is known).
//   ✓ Copied        cards you copied before are marked (kept until the browser closes; across restarts too when
//                   📋 Remember copies is on).
//   🕘 Recent       with ⚙ 📋 Remember copies on (off by default): the last 20 things copied in the popup, to copy
//                   again. Kept in this browser only; turning it off deletes them.
(function () {
  const MAX_RECENT = 20;
  const MAX_MARKS = 1000;
  let A = null; // popup.js's functions, given to init()
  let remember = false;
  let marks = new Set(); // urls of copied links
  let recent = []; // { text, at, host }
  let fromRecent = false; // copying an item of the Recent list does not add it again
  const safe = (fn, fallback) => { try { return fn(); } catch (e) { return fallback; } };
  const el = (tag, cls, text, title) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (title) e.title = title;
    e.dataset.x3 = '1'; // add-on markup (tests/run.js compares the popup without it)
    return e;
  };
  const store = () => (remember ? chrome.storage.local : (chrome.storage.session || null));

  // ---- What was copied: every popup copy goes through navigator.clipboard.writeText ---------------------------
  let clickedCard = '';
  let clickedAt = 0;
  document.addEventListener('click', (e) => {
    const card = e.target && e.target.closest ? e.target.closest('.link-card') : null;
    clickedCard = card && card.dataset ? card.dataset.url || '' : '';
    clickedAt = Date.now();
  }, true);

  // The links a copied text holds: URL, URL|Ref, URL|Ref|Name lines, or a command ending in "URL"
  function urlsIn(text) {
    const out = [];
    String(text || '').split(/\r?\n/).forEach((line) => {
      const l = line.trim();
      if (/^https?:\/\//i.test(l)) out.push(l.split('|')[0]);
      else {
        const m = /"(https?:\/\/[^"]+)"\s*$/.exec(l);
        if (m) out.push(m[1]);
      }
    });
    return out;
  }

  function recordCopy(text) {
    const urls = urlsIn(text);
    if (clickedCard && Date.now() - clickedAt < 3000) urls.push(clickedCard);
    let changed = false;
    urls.forEach((u) => { if (!marks.has(u)) { marks.add(u); changed = true; } });
    if (changed) {
      if (marks.size > MAX_MARKS) marks = new Set([...marks].slice(-MAX_MARKS));
      saveMarks();
      applyMarks();
    }
    if (remember && !fromRecent && text) {
      let host = '';
      try { host = new URL(safe(() => A.pageUrl(), '')).hostname; } catch (e) {}
      recent = [{ text: String(text).slice(0, 4000), at: Date.now(), host: host }, ...recent.filter((r) => r.text !== text)].slice(0, MAX_RECENT);
      chrome.storage.local.set({ x5Recent: recent });
      renderRecent();
    }
  }

  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    const original = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text) => {
      const p = original(text);
      Promise.resolve(p).then(() => { try { recordCopy(text); } catch (e) {} }, () => {});
      return p;
    };
  }

  function saveMarks() {
    const s = store();
    if (s) s.set({ x5Copied: [...marks] });
  }

  // ---- ✓ Copied on the cards (cards are rebuilt and their tags redrawn: put back whenever that happens) ---------
  function applyMarks() {
    document.querySelectorAll('#links-container .link-card').forEach((card) => {
      const row = card.querySelector('.tag-row');
      if (!row) return;
      const has = row.querySelector('.x5-copied');
      const want = marks.has(card.dataset.url);
      if (want && !has) row.appendChild(el('span', 'type-tag x5-copied', '✓ Copied', 'You copied this link before'));
      else if (!want && has) has.remove();
    });
  }
  let markTimer = null;
  function watchCards() {
    const box = document.getElementById('links-container');
    if (!box) return;
    new MutationObserver(() => {
      if (markTimer) return;
      markTimer = setTimeout(() => { markTimer = null; applyMarks(); }, 50);
    }).observe(box, { childList: true, subtree: true });
  }

  // ---- ⚙ 📋 Remember copies, and the 🕘 Recent list ------------------------------------------------------------
  let rememberBox = null;
  let recentBtn = null;
  let recentModal = null;
  let recentList = null;

  function addSetting() {
    const modal = document.querySelector('#settingsModal .settings-modal');
    if (!modal) return;
    const row = el('div', 'setting-row');
    const text = el('div', 'setting-text');
    text.append(el('div', 'setting-name', '📋 Remember copies'),
      el('div', 'setting-hint', `Keep the last ${MAX_RECENT} things you copied here (🕘 Recent) and the ✓ Copied marks after the browser closes. Off: nothing is kept after the browser closes. Turning it off deletes the kept list.`));
    const label = el('label', 'setting-switch');
    rememberBox = document.createElement('input');
    rememberBox.type = 'checkbox';
    rememberBox.className = 'select-all-checkbox';
    rememberBox.id = 'setRememberCopies';
    label.append(rememberBox, el('span', '', 'Keep'));
    row.append(text, label);
    const note = modal.querySelector('.qr-desc');
    modal.insertBefore(row, note || null);
    rememberBox.addEventListener('change', () => chrome.storage.local.set({ x5RememberCopies: rememberBox.checked }));
  }

  function setRemember(on) {
    const was = remember;
    remember = !!on;
    if (rememberBox) rememberBox.checked = remember;
    if (recentBtn) recentBtn.style.display = remember ? '' : 'none';
    if (was === remember) return;
    if (remember) {
      // Keep this browser session's marks from now on
      chrome.storage.local.set({ x5Copied: [...marks] });
    } else {
      recent = [];
      chrome.storage.local.remove(['x5Recent', 'x5Copied']);
      if (chrome.storage.session) chrome.storage.session.set({ x5Copied: [...marks] });
      if (recentModal) recentModal.classList.remove('show');
    }
    renderRecent();
  }

  function addRecent() {
    const settingsBtn = document.getElementById('settingsBtn');
    if (!settingsBtn) return;
    recentBtn = el('button', 'btn btn-secondary settings-btn', '🕘', 'Recent copies');
    recentBtn.id = 'x5RecentBtn';
    recentBtn.style.display = 'none';
    settingsBtn.parentNode.insertBefore(recentBtn, settingsBtn);
    recentModal = el('div', 'qr-modal-overlay');
    recentModal.id = 'x5RecentModal';
    const box = el('div', 'qr-modal settings-modal x5-recent-modal');
    const close = el('button', 'qr-close-btn', '✕', 'Close');
    const clear = el('button', 'btn btn-secondary x5-recent-clear', 'Clear list', 'Delete the kept copies');
    recentList = el('div', 'x5-recent-list');
    box.append(close, el('div', 'qr-title', '🕘 Recent copies'), recentList, clear);
    recentModal.appendChild(box);
    document.body.appendChild(recentModal);
    recentBtn.addEventListener('click', () => { renderRecent(); recentModal.classList.add('show'); });
    close.addEventListener('click', () => recentModal.classList.remove('show'));
    recentModal.addEventListener('click', (e) => { if (e.target === recentModal) recentModal.classList.remove('show'); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') recentModal.classList.remove('show'); });
    clear.addEventListener('click', () => { recent = []; chrome.storage.local.remove('x5Recent'); renderRecent(); });
  }

  function renderRecent() {
    if (!recentList) return;
    recentList.replaceChildren();
    if (!recent.length) { recentList.appendChild(el('div', 'setting-hint', 'Nothing copied yet.')); return; }
    recent.forEach((r) => {
      const row = el('div', 'x5-recent-row');
      const when = new Date(r.at);
      const head = el('div', 'x5-recent-head', `${when.toLocaleDateString()} ${when.toLocaleTimeString()}${r.host ? ` · ${r.host}` : ''}`);
      const text = el('div', 'x5-recent-text', r.text, r.text);
      const copy = el('button', 'action-btn btn-copy', 'Copy', 'Copy this again');
      copy.addEventListener('click', () => {
        fromRecent = true;
        navigator.clipboard.writeText(r.text).then(() => safe(() => A.triggerCopied(copy, '✓ Copied')), () => {}).finally(() => { fromRecent = false; });
      });
      head.appendChild(copy);
      row.append(head, text);
      recentList.appendChild(row);
    });
  }

  // ---- 🔎 Deep scan --------------------------------------------------------------------------------------------
  // Runs in the page and in each frame: scrolls to the end in steps (the page, or its main scrolling box), wakes
  // lazy players, then scrolls back to where it was
  async function deepScanPage() {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const deadline = Date.now() + 15000;
    const se = document.scrollingElement || document.documentElement;
    let box = null; // the page's own scrolling box, when the page itself does not scroll
    if (se.scrollHeight <= window.innerHeight + 50) {
      let best = 0;
      document.querySelectorAll('body *').forEach((e) => {
        if (e.scrollHeight <= e.clientHeight + 200 || e.clientHeight < 150) return;
        const o = getComputedStyle(e).overflowY;
        if (o !== 'auto' && o !== 'scroll') return;
        const area = e.clientWidth * e.clientHeight;
        if (area > best) { best = area; box = e; }
      });
    }
    const target = box || se;
    const startX = box ? box.scrollLeft : window.scrollX;
    const startY = box ? box.scrollTop : window.scrollY;
    const viewH = box ? box.clientHeight : window.innerHeight;
    const step = Math.max(200, Math.round(viewH * 0.8));
    const to = (y) => (box ? box.scrollTo(startX, y) : window.scrollTo(startX, y));
    let y = 0;
    while (y < target.scrollHeight && Date.now() < deadline) { to(y); await sleep(250); y += step; }
    to(target.scrollHeight);
    await sleep(400);
    let woken = 0;
    const players = Array.from(document.querySelectorAll('video, audio, iframe')).slice(0, 200);
    for (const p of players) {
      try {
        ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'mousemove'].forEach((t) => p.dispatchEvent(new MouseEvent(t, { bubbles: !/enter$/.test(t), view: window })));
        if (p.tagName === 'IFRAME' && p.loading === 'lazy') { p.loading = 'eager'; woken++; }
        if ((p.tagName === 'VIDEO' || p.tagName === 'AUDIO') && p.preload === 'none' && p.paused && p.readyState === 0) { p.preload = 'metadata'; woken++; }
      } catch (e) {}
    }
    await sleep(300);
    to(startY);
    return { players: players.length, woken: woken };
  }

  // ---- ⏯ Players that wait for a click -------------------------------------------------------------------------
  // Runs in the page and in each frame. Marks what it lists (data-vle-wait) so Show / Click can find it again.
  function findWaitingPlayers() {
    const out = [];
    const seen = new Set();
    const abs = (u) => { try { return u ? new URL(u, location.href).href : ''; } catch (e) { return ''; } };
    const big = (e) => { const r = e.getBoundingClientRect(); return r.width >= 120 && r.height >= 68; };
    const nameOf = (e) => {
      const img = e.querySelector && e.querySelector('img[alt]');
      const t = e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('data-title') || (img && img.alt) || (e.textContent || '');
      return t.replace(/\s+/g, ' ').trim().slice(0, 80);
    };
    const add = (e, kind, address) => {
      if (out.length >= 20 || seen.has(e)) return;
      for (const s of seen) if (s.contains(e) || e.contains(s)) return;
      seen.add(e);
      if (!e.dataset.vleWait) e.dataset.vleWait = String(Math.random()).slice(2, 10);
      out.push({ id: e.dataset.vleWait, kind: kind, name: nameOf(e), address: /^https?:/i.test(address || '') ? address : '' });
    };
    const loaded = (e) => !!e.querySelector('video[src], video source[src], iframe[src^="http"]') || Array.from(e.querySelectorAll('video')).some((v) => v.currentSrc);
    // An empty <video> / <audio>: no address yet
    document.querySelectorAll('video, audio').forEach((v) => {
      if (v.currentSrc || v.getAttribute('src') || v.srcObject || v.querySelector('source[src]')) return;
      if (v.tagName === 'VIDEO' && !big(v)) return;
      const lazy = v.getAttribute('data-src') || (v.querySelector('source[data-src]') || { getAttribute: () => '' }).getAttribute('data-src');
      add(v, v.tagName === 'AUDIO' ? 'Audio player, empty' : 'Video player, empty', abs(lazy));
    });
    // An embed that is not loaded yet (its address kept in a data- attribute)
    document.querySelectorAll('iframe').forEach((f) => {
      const src = f.getAttribute('src') || '';
      const lazy = f.getAttribute('data-src') || f.getAttribute('data-lazy-src') || f.getAttribute('data-url') || '';
      if (lazy && (!src || src === 'about:blank' || /^data:/.test(src))) add(f, 'Embedded player, not loaded', abs(lazy));
    });
    // Facades: a picture of the player that loads the real one when clicked
    document.querySelectorAll('lite-youtube, lite-vimeo, [data-video-id], [data-youtube-id], [data-vimeo-id], [data-embed-url], [data-video-url], [data-video-src]').forEach((e) => {
      if (!big(e) || loaded(e)) return;
      const id = e.getAttribute('videoid') || e.getAttribute('data-youtube-id') || '';
      const address = e.getAttribute('data-embed-url') || e.getAttribute('data-video-url') || e.getAttribute('data-video-src') ||
        (/^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : '');
      add(e, 'Player picture, loads on click', abs(address));
    });
    document.querySelectorAll('[class*="click-to-play" i], [class*="clicktoplay" i], [class*="video-facade" i], [class*="video-placeholder" i], [class*="lazy-video" i], [class*="video-consent" i], [class*="embed-consent" i]').forEach((e) => {
      if (big(e) && !loaded(e)) add(e, 'Player picture, loads on click', '');
    });
    return out;
  }

  function inPage(id, click) {
    const e = document.querySelector(`[data-vle-wait="${id}"]`);
    if (!e) return false;
    e.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const old = e.style.outline;
    e.style.outline = '3px solid #f59e0b';
    setTimeout(() => { e.style.outline = old; }, 2500);
    if (click) {
      const play = e.querySelector('button, [role="button"], [class*="play" i]') || e;
      play.click();
    }
    return true;
  }

  let waitBox = null;
  let waitOpen = false;
  let waitItems = [];
  function renderWaiting() {
    if (!waitBox) return;
    waitBox.replaceChildren();
    if (!waitItems.length) { waitBox.style.display = 'none'; return; }
    waitBox.style.display = 'block';
    const n = waitItems.length;
    const head = el('div', 'x5-wait-head');
    const toggle = el('button', 'btn btn-secondary x5-wait-toggle', waitOpen ? 'Hide' : 'Show list');
    toggle.addEventListener('click', () => { waitOpen = !waitOpen; renderWaiting(); });
    head.append(el('span', '', `⏯ ${n} player${n > 1 ? 's' : ''} wait${n > 1 ? '' : 's'} for a click before loading a video. ${n > 1 ? 'Their links appear' : 'Its link appears'} here once ${n > 1 ? 'they play' : 'it plays'}.`), toggle);
    waitBox.appendChild(head);
    if (!waitOpen) return;
    const tabId = safe(() => A.tabId(), undefined);
    waitItems.forEach((w) => {
      const row = el('div', 'x5-wait-row');
      const text = el('span', 'x5-wait-text', `${w.kind}${w.name ? ` · ${w.name}` : ''}`, w.address || '');
      const acts = el('span', 'x5-wait-actions');
      const run = (click, btn) => chrome.scripting.executeScript({ target: { tabId: tabId, frameIds: [w.frameId] }, func: inPage, args: [w.id, click] }, (res) => {
        if (chrome.runtime.lastError || !res || !res[0] || !res[0].result) safe(() => A.triggerCopied(btn, 'Gone'));
        else if (click) { safe(() => A.triggerCopied(btn, '✓ Clicked')); setTimeout(() => { rescan(); findWaiting(); }, 2500); }
      });
      const show = el('button', 'action-btn btn-piped', 'Show', 'Scroll the page to this player');
      show.addEventListener('click', () => run(false, show));
      const click = el('button', 'action-btn btn-copy', '▶ Click', 'Click this player in the page, so it loads its video');
      click.addEventListener('click', () => run(true, click));
      acts.append(show, click);
      if (w.address) {
        const copy = el('button', 'action-btn btn-piped', 'Copy', `Copy the address it would load: ${w.address}`);
        copy.addEventListener('click', () => navigator.clipboard.writeText(w.address).then(() => safe(() => A.triggerCopied(copy, '✓ Copied'))));
        acts.appendChild(copy);
      }
      row.append(text, acts);
      waitBox.appendChild(row);
    });
  }

  const scanOff = () => { const b = document.getElementById('scanOffBanner'); return !!(b && b.classList.contains('show')); };

  function findWaiting() {
    const tabId = safe(() => A.tabId(), undefined);
    if (tabId === undefined || !chrome.scripting || scanOff()) { waitItems = []; renderWaiting(); return; }
    chrome.scripting.executeScript({ target: { tabId: tabId, allFrames: true }, func: findWaitingPlayers }, (results) => {
      if (chrome.runtime.lastError || !results || tabId !== safe(() => A.tabId(), undefined)) return;
      const items = [];
      results.forEach((r) => (r && Array.isArray(r.result) ? r.result : []).forEach((w) => { if (items.length < 20) items.push(Object.assign({ frameId: r.frameId }, w)); }));
      waitItems = items;
      renderWaiting();
    });
  }

  function rescan() {
    const tabId = safe(() => A.tabId(), undefined);
    if (tabId === undefined) return;
    try { chrome.tabs.sendMessage(tabId, { action: 'forceContentScan' }, () => void chrome.runtime.lastError); } catch (e) {}
  }

  let deepBtn = null;
  function addDeepScan() {
    const settingsBtn = document.getElementById('settingsBtn');
    if (!settingsBtn) return;
    deepBtn = el('button', 'btn btn-secondary x5-deep-btn', '🔎 Deep', 'Deep scan: scroll the page to the end and back and wake lazy players, so videos that only load on scroll or hover are found');
    deepBtn.id = 'x5DeepBtn';
    settingsBtn.parentNode.insertBefore(deepBtn, recentBtn || settingsBtn);
    deepBtn.addEventListener('click', () => {
      const tabId = safe(() => A.tabId(), undefined);
      if (tabId === undefined || !chrome.scripting || deepBtn.disabled) return;
      if (scanOff()) { A.triggerCopied(deepBtn, '⏸ Site skipped'); return; }
      const before = safe(() => A.links().length, 0);
      deepBtn.disabled = true;
      deepBtn.textContent = '🔎 Scanning…';
      chrome.scripting.executeScript({ target: { tabId: tabId, allFrames: true }, func: deepScanPage }, () => {
        void chrome.runtime.lastError;
        rescan();
        setTimeout(() => {
          const added = Math.max(0, safe(() => A.links().length, 0) - before);
          deepBtn.disabled = false;
          deepBtn.textContent = '🔎 Deep';
          A.triggerCopied(deepBtn, added ? `✓ ${added} new` : '✓ Nothing new');
          findWaiting();
        }, 2500);
      });
    });
  }

  function init(api) {
    A = api;
    addSetting();
    addRecent();
    addDeepScan();
    waitBox = document.getElementById('x5Waiting');
    watchCards();
    chrome.storage.local.get({ x5RememberCopies: false, x5Recent: [], x5Copied: [] }, (res) => {
      remember = !!res.x5RememberCopies;
      if (rememberBox) rememberBox.checked = remember;
      if (recentBtn) recentBtn.style.display = remember ? '' : 'none';
      recent = remember && Array.isArray(res.x5Recent) ? res.x5Recent.slice(0, MAX_RECENT) : [];
      const load = (list) => { (Array.isArray(list) ? list : []).forEach((u) => typeof u === 'string' && marks.add(u)); applyMarks(); renderRecent(); };
      if (remember) load(res.x5Copied);
      else if (chrome.storage.session) chrome.storage.session.get({ x5Copied: [] }, (s) => load(s && s.x5Copied));
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.x5RememberCopies) setRemember(changes.x5RememberCopies.newValue);
      // the side panel keeps a view for each tab: take over what was copied in another one
      if (!document.documentElement.classList.contains('in-panel')) return;
      if (changes.x5Copied && Array.isArray(changes.x5Copied.newValue)) { marks = new Set(changes.x5Copied.newValue); applyMarks(); }
      if (area === 'local' && remember && changes.x5Recent) { recent = changes.x5Recent.newValue || []; renderRecent(); }
    });
    setTimeout(findWaiting, 1500);
  }

  globalThis.__VLE_X5_POPUP__ = { init, urlsIn, findWaiting };
})();
