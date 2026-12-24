// addon9-popup.js - Popup UI for add-on modules 27-34 (addon9-*.js), loaded before popup.js.
// Strictly additive: everything inserted into cards carries data-x3="1", leaving existing cards, copies and
// exports untouched.
//   - Source badges for modules 27-33 (decrypted configs, magic-byte sniffing, worker messages, closed Shadow DOM,
//     cached/preloaded resources, hidden page markup, in-memory DASH)
//   - Redirect chain toggle ("↪ Redirected") showing the original pre-redirect URL with Copy / + Ref / + Name / yt-dlp
//   - 🔍 Resolve button for newly supported embed providers (Cloudflare Stream, Mux, Bunny Stream, PeerTube, Loom, Vidyard)
(function () {
  let A = null;
  const redirects = new Map(); // final url -> { from, hops }
  let lastJson = '';
  const openRedirects = new Set();

  const RESOLVABLE = [
    /^https?:\/\/(?:iframe\.videodelivery\.net|customer-[a-z0-9]+\.cloudflarestream\.com)\/[a-f0-9]{32}(?:\/iframe)?(?:[?#]|$)/i,
    /^https?:\/\/player\.mux\.com\/[A-Za-z0-9_-]{20,}(?:[?#]|$)/i,
    /^https?:\/\/(?:iframe|player)\.mediadelivery\.net\/(?:embed|play)\/\d+\/[a-f0-9-]{8,}/i,
    /^https?:\/\/[^/]+\/videos\/embed\/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9]{22})(?:[?#]|$)/i,
    /^https?:\/\/(?:www\.)?loom\.com\/(?:embed|share)\/(?:[a-f0-9]{32}|[\w-]{8,})/i,
    /^https?:\/\/play\.vidyard\.com\/[\w-]{10,}(?:\.html)?(?:[?#]|$)/i
  ];

  const BADGES = {
    decrypted: ['🔑 Decrypted', 'Found after the page decoded or parsed an obfuscated config (JSON.parse, TextDecoder, atob)'],
    sniff: ['🧬 Sniffed', 'Recognised by its media file signature (magic bytes) or browser media request type'],
    workerMsg: ['⚙ Worker msg', 'Passed by the page into a Web Worker (Worker.postMessage)'],
    shadow: ['🕶 Closed DOM', 'Found inside a closed Shadow DOM component'],
    perf: ['⏱ Resource log', 'Recovered from the browser resource timing log (loaded before scan or from cache)'],
    cache: ['💾 Cached', 'Found in the site\'s Service Worker CacheStorage'],
    markup: ['📄 Hidden markup', 'Found in noscript, JSON-LD, twitter:player, or HTML-entity-encoded data-* attributes'],
    memDash: ['📝 In-memory DASH', 'Extracted from an in-memory DASH (MPD) manifest inside an API response, blob: or data: URL'],
    mediaApi: ['🔊 Media API', 'Passed directly to a detached Audio() player in JavaScript']
  };

  const el = (tag, cls, text, title) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    if (title) e.title = title;
    e.dataset.x3 = '1';
    return e;
  };
  const safe = (fn, fallback) => { try { return fn(); } catch (e) { return fallback; } };

  let reqTimer = null;
  function scheduleRequest(delay = 250) {
    if (!A || reqTimer) return;
    reqTimer = setTimeout(fetchInfo, delay);
  }
  function fetchInfo() {
    reqTimer = null;
    const tabId = safe(() => A.tabId(), undefined);
    if (tabId === undefined) return;
    const urls = safe(() => A.links().map((l) => l && l.url).filter((u) => typeof u === 'string'), []);
    try {
      chrome.runtime.sendMessage({ action: 'x9Info', tabId: tabId, urls: urls }, (res) => {
        if (chrome.runtime.lastError || !res || tabId !== safe(() => A.tabId(), undefined)) return;
        const json = JSON.stringify(res);
        if (json === lastJson) return;
        lastJson = json;
        redirects.clear();
        Object.entries(res.redirects || {}).forEach(([u, v]) => redirects.set(u, v));
        safe(() => A.relayout());
      });
    } catch (e) {}
  }

  function card(ctx) {
    const url = ctx.url;
    scheduleRequest();
    let redirBox = null;

    const copyBtn = (label, cls, title, getText, done) => {
      const b = el('button', `action-btn ${cls}`, label, title);
      b.addEventListener('click', () => {
        const val = safe(getText, '');
        if (!val) return;
        navigator.clipboard.writeText(val).then(() => A.triggerCopied(b, done || (label === 'Copy' ? '✓ URL' : '✓ Copied')));
      });
      return b;
    };

    function tags(tagRow, cur) {
      const src = cur && cur.addon && cur.addon.source;
      if (src && BADGES[src]) {
        tagRow.appendChild(el('span', 'type-tag tag-addon', BADGES[src][0], BADGES[src][1]));
      }
      const r = redirects.get(url);
      if (r && r.from) {
        const open = openRedirects.has(url);
        const btn = el('button', 'variants-toggle', `↪ Redirected ${open ? '▴' : '▾'}`, `Redirected from ${r.from}`);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          if (openRedirects.has(url)) openRedirects.delete(url); else openRedirects.add(url);
          btn.textContent = `↪ Redirected ${openRedirects.has(url) ? '▴' : '▾'}`;
          panels();
        });
        tagRow.appendChild(btn);
      }
    }

    function panels() {
      const r = redirects.get(url);
      if (!r || !r.from || !openRedirects.has(url)) {
        if (redirBox) { redirBox.remove(); redirBox = null; }
        return;
      }
      if (!redirBox) redirBox = el('div', 'variants-box x3-box');
      const row = el('div', 'variant-row');
      row.append(
        el('span', 'variant-label', 'Original URL'),
        el('span', 'variant-meta', r.from, r.from),
        copyBtn('Copy', 'btn-copy', 'Copy original pre-redirect URL', () => r.from),
        copyBtn('+ Ref', 'btn-piped', 'Copy original URL and Referer (URL|Ref)', () => { const ref = ctx.refererOf(); return ref ? `${r.from}|${ref}` : r.from; }),
        copyBtn('+ Name', 'btn-piped', 'Copy original URL, Referer and video name (URL|Ref|Name)', () => `${r.from}|${ctx.refererOf() || ''}|${A.getVideoName(url)}`),
        copyBtn('yt-dlp', 'btn-ytdlp', 'Copy yt-dlp command for the original URL', () => A.ytdlpCommand(r.from, ctx.refererOf()), '✓ Cmd')
      );
      redirBox.replaceChildren(row);
      if (!redirBox.isConnected) ctx.actionsBar.before(redirBox);
    }

    // 🔍 Resolve on newly supported embed cards (Cloudflare Stream, Mux, PeerTube, Vidyard)
    if (ctx.typeInfo && ctx.typeInfo.isEmbed && RESOLVABLE.some((re) => re.test(url))) {
      const btn = el('button', 'action-btn btn-piped', '🔍 Resolve', 'Ask the player\'s own service for its streams (one request, with this page as Referer); they are listed as new links');
      btn.addEventListener('click', () => {
        btn.disabled = true;
        chrome.runtime.sendMessage({ action: 'x9Resolve', tabId: A.tabId(), url: url }, (res) => {
          btn.disabled = false;
          if (chrome.runtime.lastError || !res) { A.triggerCopied(btn, '⚠️ Failed'); return; }
          if (res.error) { btn.title = res.error; A.triggerCopied(btn, '⚠️ No answer'); return; }
          A.triggerCopied(btn, res.added ? `✓ ${res.added} new` : (res.found ? '✓ Listed already' : '⚠️ None found'));
        });
      });
      ctx.actionsBar.appendChild(btn);
    }

    return { tags, panels };
  }

  function init(api) {
    A = api;
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'session') return;
        const tabId = safe(() => A.tabId(), undefined);
        if (tabId === undefined) return;
        if (changes[`x9_tab_${tabId}`] || changes[`tab_videos_${tabId}`]) scheduleRequest(350);
      });
    } catch (e) {}
    scheduleRequest(300);
  }

  globalThis.__VLE_X9_POPUP__ = Object.freeze({ init, card });
})();
