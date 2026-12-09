// addon7-content.js - Module 25 in the content-script world: relays the playlists addon7-page.js found (page world)
// to the background worker (addon7-worker.js), with the address of the web page they belong to. It adds nothing to
// what content.js and the other content scripts do.
(function () {
  if (window.__VLE_ADDON7_CONTENT__) return;
  window.__VLE_ADDON7_CONTENT__ = true;

  const BLANK = /^(?:about|blob|data|filesystem):$/i.test(location.protocol);
  // The web page this frame belongs to: its own address, else (frames with none) the nearest ancestor's / opener's
  function nearestWebUrl() {
    const isWeb = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
    let w = window;
    for (let i = 0; i < 12 && w; i++) {
      try { if (isWeb(w.location.href)) return w.location.href; } catch (e) { break; }
      let next = null;
      try { next = w.parent !== w ? w.parent : w.opener; } catch (e) {}
      if (!next || next === w) break;
      w = next;
    }
    try { if (isWeb(document.referrer)) return document.referrer; } catch (e) {}
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length && isWeb(ao[0])) return `${ao[0]}/`;
    } catch (e) {}
    return '';
  }
  const frameUrl = () => (BLANK ? nearestWebUrl() : location.href);

  const pending = [];
  let timer = null;
  function flush() {
    timer = null;
    const items = pending.splice(0, 20);
    if (!items.length) return;
    try {
      chrome.runtime.sendMessage({ action: 'addon7Detect', items: items, frameUrl: frameUrl() }, () => {
        void chrome.runtime.lastError; // the worker may be restarting: nothing to do
      });
    } catch (e) {
      // Extension context might be invalidated if updated
    }
    if (pending.length) timer = setTimeout(flush, 300);
  }

  // from addon7-page.js (untrusted page context: the background checks every field again)
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.type !== '__VLE_ADDON7__') return;
    const p = event.data.payload;
    if (!p || typeof p !== 'object' || p.module !== 'memory' || typeof p.text !== 'string' || p.text.length > 2000000) return;
    if (pending.length >= 100) return;
    pending.push({
      module: 'memory',
      via: ['blob', 'data', 'json'].includes(p.via) ? p.via : 'json',
      text: p.text,
      base: typeof p.base === 'string' && /^https?:\/\//i.test(p.base) ? p.base.slice(0, 4000) : ''
    });
    if (!timer) timer = setTimeout(flush, 300);
  });
  window.postMessage({ type: '__VLE_ADDON7_READY__' }, '*');
})();
