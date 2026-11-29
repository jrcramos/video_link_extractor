// addon6-popup.js - ⬇ Download on HLS, DASH and 🧩 segmented cards, loaded before popup.js (which calls init() at
// one marked place; without this file the popup works as before). The button opens the download tab
// (download.html), which fetches the stream's pieces in the browser and saves them as one file per track. It adds
// a button and changes nothing the extension finds or copies; DRM-protected streams get no button.
(function () {
  let A = null; // popup.js's functions, given to init()
  const safe = (fn, fallback) => { try { return fn(); } catch (e) { return fallback; } };

  function kindOf(url) {
    const t = safe(() => A.getMediaType(url), null);
    if (!t || t.isEmbed || t.noPlay) return '';
    if (t.isSegmented) return 'list';
    if (t.isHls) return 'hls';
    if (t.isDash) return 'dash';
    return '';
  }

  function open(item, kind, btn) {
    const url = item.url;
    const tabId = safe(() => A.tabId(), undefined);
    const params = new URLSearchParams({
      src: url,
      ref: item.referer || safe(() => A.pageUrl(), '') || '',
      name: safe(() => A.getVideoName(url), '') || '',
      kind: kind,
      tab: tabId === undefined ? '' : String(tabId)
    });
    const go = () => {
      const target = chrome.runtime.getURL(`download.html?${params.toString()}`);
      const create = (index) => chrome.tabs.create(index === undefined ? { url: target } : { url: target, index: index, openerTabId: tabId }, () => void chrome.runtime.lastError);
      if (tabId === undefined) { create(); return; }
      chrome.tabs.get(tabId, (tab) => { void chrome.runtime.lastError; create(tab ? tab.index + 1 : undefined); });
      safe(() => A.triggerCopied(btn, '✓ Opened'));
    };
    if (kind !== 'list') { go(); return; }
    // a 🧩 segmented stream: the download tab gets the same list of pieces ⬇ .m3u8 exports
    const list = safe(() => A.segmentPlaylist(url), null);
    if (!list || !list.text) { safe(() => A.triggerCopied(btn, '⚠️ Manifest not captured')); return; }
    const key = `x6dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    params.set('key', key);
    chrome.storage.session.set({ [key]: list }, go);
  }

  function addButtons() {
    const items = new Map((safe(() => A.links(), []) || []).map((i) => [i.url, i]));
    document.querySelectorAll('#links-container .link-card').forEach((card) => {
      const item = items.get(card.dataset.url);
      const had = card.querySelector('.x6-dl');
      if (item && item.drm && item.drm.type === 'drm') { if (had) had.remove(); return; } // nothing here decrypts DRM
      if (had || !item) return;
      const kind = kindOf(item.url);
      if (!kind) return;
      const bar = card.querySelector('.card-actions-bar');
      if (!bar) return;
      const btn = document.createElement('button');
      btn.className = 'action-btn btn-download x6-dl';
      btn.textContent = '⬇ Download';
      btn.title = 'Download the whole stream as one file, here in the browser (opens a download tab: pick the quality, then Start)';
      btn.dataset.x3 = '1'; // add-on markup (tests/run.js compares the popup without it)
      btn.addEventListener('click', () => open(items.get(item.url) || item, kind, btn));
      const save = bar.querySelector('.btn-download:not(.x6-dl)');
      bar.insertBefore(btn, save ? save.nextSibling : bar.firstChild);
    });
  }

  let timer = null;
  function init(api) {
    A = api;
    const box = document.getElementById('links-container');
    if (!box) return;
    new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; addButtons(); }, 50);
    }).observe(box, { childList: true, subtree: true });
    addButtons();
  }

  globalThis.__VLE_X6_POPUP__ = { init };
})();
