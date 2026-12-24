// addon9-content.js - Add-on detection modules 27-32 in the content-script world, loaded after addon7-content.js.
// Strictly additive: relays addon9-page.js findings and adds:
//   Module 31: PerformanceResourceTiming & CacheStorage scan (recovers media loaded before extension reload or
//              served purely from Service Worker caches)
//   Module 32: HTML / SSR / lazy markup blind spots (<noscript>, HTML numeric entities in data-*, twitter:player,
//              JSON-LD VideoObject/AudioObject contentUrl & embedUrl, extra lazy iframe attrs, new embed platforms)
(function () {
  if (window.__VLE_ADDON9_CONTENT__) return;
  window.__VLE_ADDON9_CONTENT__ = true;
  const dec = window.__VLE_DECODE__;

  const BLANK = /^(?:about|blob|data|filesystem):$/i.test(location.protocol);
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
  const baseUrl = () => { try { return document.baseURI || frameUrl(); } catch (e) { return frameUrl(); } };

  // ---- batching to addon9-worker.js
  const pending = [];
  let timer = null;
  function flush() {
    timer = null;
    const items = pending.splice(0, 150);
    if (!items.length) return;
    try {
      chrome.runtime.sendMessage({ action: 'addon9Detect', items: items, frameUrl: frameUrl() }, () => {
        void chrome.runtime.lastError;
      });
    } catch (e) {}
    if (pending.length) timer = setTimeout(flush, 300);
  }
  function queueItem(item) {
    if (pending.length >= 600) return;
    pending.push(item);
    if (!timer) timer = setTimeout(flush, 300);
  }

  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const isHttp = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const urlList = (list) => (Array.isArray(list) ? list : []).slice(0, 60)
    .filter((f) => f && isHttp(f.url))
    .map((f) => ({ url: f.url.slice(0, 4000), via: str(f.via, 20) }));

  // ---- Relay from addon9-page.js
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.type !== '__VLE_ADDON9__') return;
    const p = event.data.payload;
    if (!p || typeof p !== 'object') return;
    switch (p.module) {
      case 'decrypted':
      case 'workerMsg': {
        const urls = urlList(p.urls);
        if (urls.length) queueItem({ module: p.module, via: str(p.via, 20), urls: urls });
        break;
      }
      case 'memHls':
      case 'memDash':
        if (typeof p.text === 'string' && p.text.length <= 2000000) {
          queueItem({ module: p.module, via: str(p.via, 20), text: p.text, base: isHttp(p.base) ? p.base.slice(0, 4000) : '' });
        }
        break;
      case 'sniff':
        if (isHttp(p.url)) {
          queueItem({
            module: 'sniff', url: p.url.slice(0, 4000), kind: str(p.kind, 20), manifest: str(p.manifest, 10),
            mediaKind: str(p.mediaKind, 15), isSegment: !!p.isSegment, via: str(p.via, 20)
          });
        }
        break;
      case 'shadow':
        if (Array.isArray(p.items)) {
          const items = [];
          p.items.slice(0, 150).forEach((i) => {
            if (!i || !isHttp(i.url)) return;
            if (i.kind === 'iframe') {
              if (!matchEmbed(i.url, ALL_EMBEDS, 'shadow') && isListedMediaUrl(i.url)) items.push({ url: i.url.slice(0, 4000), kind: '' });
            } else {
              items.push({ url: i.url.slice(0, 4000), kind: str(i.kind, 20) });
            }
          });
          if (items.length) queueItem({ module: 'shadow', items: items });
        }
        break;
      case 'player':
        if (Array.isArray(p.items)) {
          const items = p.items.slice(0, 150).filter((i) => i && isHttp(i.url)).map((i) => ({ url: i.url.slice(0, 4000), kind: str(i.kind, 20) }));
          if (items.length) queueItem({ module: p.module, items: items });
        }
        break;
      case 'blobBuf':
      case 'mediaApi':
        if (isHttp(p.url)) queueItem({ module: p.module, url: p.url.slice(0, 4000), kind: str(p.kind, 15) });
        break;
      default:
        break;
    }
  });
  window.postMessage({ type: '__VLE_ADDON9_READY__' }, '*');

  // =============================================================================================
  // Helpers: HTML entity decoding + embed patterns (existing + new platforms)
  // =============================================================================================
  function decodeEntities(s) {
    if (typeof s !== 'string' || s.indexOf('&') === -1) return s || '';
    return s
      .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => { const n = parseInt(h, 16); return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
      .replace(/&#(\d{1,7});/g, (_, d) => { const n = parseInt(d, 10); return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
      .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
  }

  const EXTRA_EMBEDS = [
    { name: 'Cloudflare Stream', re: /^https?:\/\/(?:iframe\.videodelivery\.net|customer-[a-z0-9]+\.cloudflarestream\.com)\/([a-f0-9]{32})(?:\/iframe)?(?:[?#]|$)/i },
    { name: 'Mux', re: /^https?:\/\/player\.mux\.com\/([A-Za-z0-9_-]{20,})(?:[?#]|$)/i },
    { name: 'Bunny Stream', re: /^https?:\/\/(?:iframe|player)\.mediadelivery\.net\/(?:embed|play)\/\d+\/[a-f0-9-]+/i },
    { name: 'PeerTube', re: /^https?:\/\/[^/]+\/videos\/embed\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9]{22})(?:[?#]|$)/i },
    { name: 'Loom', re: /^https?:\/\/(?:www\.)?loom\.com\/embed\/([a-f0-9]{32}|[\w-]{8,})/i },
    { name: 'Vidyard', re: /^https?:\/\/play\.vidyard\.com\/([\w-]{10,})(?:\.html)?(?:[?#]|$)/i }
  ];
  const CORE_EMBEDS = [
    { name: 'YouTube', re: /^https?:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})(?:[?#/]|$)/i, url: (m) => `https://www.youtube.com/watch?v=${m[1]}` },
    { name: 'Vimeo', re: /^https?:\/\/player\.vimeo\.com\/video\/\d+/i },
    { name: 'Dailymotion', re: /^https?:\/\/(?:www\.)?dailymotion\.com\/embed\/video\/[a-z0-9]+/i },
    { name: 'Dailymotion', re: /^https?:\/\/geo\.dailymotion\.com\/player(?:\/[\w-]+)?\.html\?(?:[^#]*&)?video=[a-z0-9]+/i },
    { name: 'Wistia', re: /^https?:\/\/(?:fast\.)?wistia\.(?:net|com)\/embed\/(?:iframe|medias)\/[a-z0-9]+/i },
    { name: 'Brightcove', re: /^https?:\/\/players\.brightcove\.net\/\d+\/[\w-]+\/index\.html\?(?:[^#]*&)?videoId=/i },
    { name: 'JW Player', re: /^https?:\/\/(?:cdn\.jwplayer\.com|content\.jwplatform\.com)\/players\/[\w-]+\.html/i },
    { name: 'Streamable', re: /^https?:\/\/(?:www\.)?streamable\.com\/[eos]\/[\w-]+/i },
    { name: 'Twitch', re: /^https?:\/\/(?:player\.twitch\.tv\/\?(?:[^#]*&)?(?:video|channel|collection)=|clips\.twitch\.tv\/embed\?(?:[^#]*&)?clip=)/i },
    { name: 'Kaltura', re: /^https?:\/\/(?:[\w-]+\.)*kaltura\.com\/(?:p\/\d+\/|index\.php\/extwidget\/preview)/i },
    { name: 'Rumble', re: /^https?:\/\/(?:www\.)?rumble\.com\/embed\/[\w.-]+/i },
    { name: 'Odysee', re: /^https?:\/\/(?:www\.)?odysee\.com\/\$\/embed\//i },
    { name: 'Bilibili', re: /^https?:\/\/player\.bilibili\.com\/player\.html\?/i },
    { name: 'Facebook', re: /^https?:\/\/(?:www\.)?facebook\.com\/plugins\/video\.php\?/i },
    { name: 'TikTok', re: /^https?:\/\/(?:www\.)?tiktok\.com\/(?:embed(?:\/v2)?|player\/v1)\/\d+/i },
    { name: 'SoundCloud', re: /^https?:\/\/w\.soundcloud\.com\/player\/\?(?:[^#]*&)?url=/i }
  ];
  const ALL_EMBEDS = EXTRA_EMBEDS.concat(CORE_EMBEDS);

  const absUrl = (raw) => {
    try {
      const s = decodeEntities(String(raw || '')).trim();
      if (!s) return '';
      const u = new URL(s, baseUrl());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      u.hash = '';
      return u.href;
    } catch (e) { return ''; }
  };

  const embedSent = new Set();
  function matchEmbed(raw, list, via) {
    if (!raw || embedSent.size >= 80) return false;
    const abs = absUrl(raw);
    if (!abs) return false;
    for (const e of list) {
      const m = e.re.exec(abs);
      if (!m) continue;
      const url = e.url ? e.url(m) : abs;
      if (embedSent.has(url)) return true;
      embedSent.add(url);
      queueItem({ module: 'embed', url: url.slice(0, 4000), provider: e.name, via: via });
      return true;
    }
    return false;
  }

  // =============================================================================================
  // Module 31: PerformanceResourceTiming & CacheStorage
  // =============================================================================================
  const MEDIA_URL_RE = /\.(?:m3u8|mpd|m3u|mp4|webm|mkv|mov|avi|flv|m4v|ogv|wmv|3gp|f4v|mpg|mpeg|asf|mp3|aac|flac|wav|ogg|opus|m4a|wma|weba|vtt|srt|ttml|dfxp|sub|ass|ssa|sbv|scc|json3)(?:[?#]|$)/i;
  const MEDIA_SIG_RE = /(?:mime=video|mime=audio|mime=text%2Fvtt|format=m3u8|format=mpd|format=hls|format=dash|type=m3u8|type=mpd|\/videoplayback\?|\/(?:manifest|playlist|master)\.(?:m3u8|mpd)|\/(?:api\/)?timedtext\?)/i;
  const CHUNK_RE = /\.(?:ts|m4s|mp2t|seg|m4f)(?:[?#]|$)/i;
  const perfSent = new Set();
  const cacheSent = new Set();

  function isListedMediaUrl(u) {
    return isHttp(u) && !CHUNK_RE.test(u) && (MEDIA_URL_RE.test(u) || MEDIA_SIG_RE.test(u));
  }

  function scanPerformance() {
    try {
      if (!window.performance || typeof performance.getEntriesByType !== 'function') return;
      const entries = performance.getEntriesByType('resource') || [];
      const found = [];
      for (let i = 0; i < entries.length && perfSent.size < 300; i++) {
        const name = entries[i] && entries[i].name;
        if (!name || perfSent.has(name) || !isListedMediaUrl(name)) continue;
        perfSent.add(name);
        found.push(name.slice(0, 4000));
      }
      if (found.length) queueItem({ module: 'perf', urls: found });
    } catch (e) {}
  }

  async function scanCaches() {
    try {
      if (!window.caches || typeof caches.keys !== 'function' || cacheSent.size >= 200) return;
      const names = (await caches.keys()).slice(0, 10);
      const found = [];
      for (const name of names) {
        if (cacheSent.size >= 200) break;
        const cache = await caches.open(name);
        const reqs = (await cache.keys()).slice(0, 200);
        for (const req of reqs) {
          const u = req && req.url;
          if (!u || cacheSent.has(u) || !isListedMediaUrl(u)) continue;
          cacheSent.add(u);
          found.push(u.slice(0, 4000));
          if (cacheSent.size >= 200) break;
        }
      }
      if (found.length) queueItem({ module: 'cache', urls: found });
    } catch (e) {}
  }

  // =============================================================================================
  // Module 32: HTML / SSR / lazy markup blind spots
  // =============================================================================================
  const markupSent = new Set();
  const seenNoscript = new WeakSet();
  const seenLd = new WeakSet();
  const EXTRA_IFRAME_ATTRS = ['data-litespeed-src', 'data-original', 'data-iframe-src', 'data-embed', 'data-url'];
  const BASE_IFRAME_ATTRS = ['src', 'data-src', 'data-lazy-src'];
  const LD_TYPES = /^(?:VideoObject|Movie|TVEpisode|Episode|PodcastEpisode|Clip|AudioObject|MusicRecording)$/;
  const AUDIO_LD_TYPES = /^(?:AudioObject|MusicRecording|PodcastEpisode)$/;

  function reportMarkup(raw, via, mediaKind) {
    if (markupSent.size >= 150) return;
    const u = absUrl(raw);
    if (!u || markupSent.has(u) || CHUNK_RE.test(u)) return;
    markupSent.add(u);
    queueItem({ module: 'markup', via: via, url: u.slice(0, 4000), mediaKind: mediaKind || '' });
  }

  function scanNoscript() {
    document.querySelectorAll('noscript').forEach((el) => {
      if (seenNoscript.has(el)) return;
      seenNoscript.add(el);
      const raw = el.textContent || '';
      if (raw.length < 12 || raw.length > 200000) return;
      const text = decodeEntities(raw);
      const attrRe = /(?:src|href|data-src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
      let m;
      while ((m = attrRe.exec(text)) !== null) {
        const val = m[1] || m[2];
        if (!matchEmbed(val, ALL_EMBEDS, 'noscript') && isListedMediaUrl(absUrl(val))) {
          reportMarkup(val, 'noscript', '');
        }
      }
      if (dec && dec.mayHaveMedia(text)) {
        dec.extract(text, baseUrl(), { exclude: false, via: 'noscript' }).forEach((f) => reportMarkup(f.url, 'noscript', ''));
      }
    });
  }

  function scanTwitterPlayer() {
    document.querySelectorAll('meta[name="twitter:player"], meta[property="twitter:player"]').forEach((m) => {
      const content = m.getAttribute('content');
      if (!content) return;
      if (!matchEmbed(content, ALL_EMBEDS, 'twitter') && isListedMediaUrl(absUrl(content))) {
        reportMarkup(content, 'twitter', '');
      }
    });
  }

  function scanJsonLd() {
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      if (seenLd.has(s)) return;
      seenLd.add(s);
      const text = s.textContent || '';
      if (!text || text.length > 500000) return;
      let data;
      try { data = JSON.parse(text); } catch (e) { return; }
      const seen = new WeakSet();
      const walk = (node, depth) => {
        if (!node || typeof node !== 'object' || depth > 12 || seen.has(node)) return;
        seen.add(node);
        if (Array.isArray(node)) { node.slice(0, 200).forEach((x) => walk(x, depth + 1)); return; }
        const types = [].concat(node['@type'] || []);
        if (types.some((t) => LD_TYPES.test(String(t)))) {
          const isAudio = types.some((t) => AUDIO_LD_TYPES.test(String(t)));
          [].concat(node.contentUrl || []).forEach((c) => {
            const u = typeof c === 'string' ? c : (c && (c['@id'] || c.url));
            if (u) reportMarkup(u, 'jsonld', isAudio ? 'audio' : '');
          });
          [].concat(node.embedUrl || []).forEach((e) => {
            const u = typeof e === 'string' ? e : (e && (e['@id'] || e.url));
            if (u && !matchEmbed(u, ALL_EMBEDS, 'jsonld') && isListedMediaUrl(absUrl(u))) {
              reportMarkup(u, 'jsonld', isAudio ? 'audio' : '');
            }
          });
        }
        Object.values(node).slice(0, 200).forEach((v) => walk(v, depth + 1));
      };
      walk(data, 0);
    });
  }

  function scanIframesAndEntities() {
    document.querySelectorAll('iframe').forEach((f) => {
      BASE_IFRAME_ATTRS.forEach((a) => {
        const v = f.getAttribute(a);
        if (v) matchEmbed(v, EXTRA_EMBEDS, 'frame');
      });
      EXTRA_IFRAME_ATTRS.forEach((a) => {
        const v = f.getAttribute(a);
        if (!v) return;
        if (!matchEmbed(v, ALL_EMBEDS, 'lazy') && isListedMediaUrl(absUrl(v))) {
          reportMarkup(v, 'lazy', '');
        }
      });
    });

    // Elements with HTML-entity-encoded data-* attributes (e.g. &#x2F; / &#47; / &quot;)
    const all = document.querySelectorAll('*');
    const limit = Math.min(all.length, 5000);
    for (let i = 0; i < limit && markupSent.size < 150; i++) {
      const el = all[i];
      if (!el.hasAttributes()) continue;
      const names = el.getAttributeNames();
      for (let j = 0; j < names.length; j++) {
        const name = names[j];
        if (name.length <= 5 || !name.startsWith('data-')) continue;
        const raw = el.getAttribute(name);
        if (!raw || raw.length < 10 || raw.length > 30000) continue;
        if (raw.indexOf('&#') === -1 && raw.indexOf('&quot;') === -1 && raw.indexOf('\\u002') === -1) continue;
        const decoded = decodeEntities(raw);
        if (dec && dec.mayHaveMedia(decoded)) {
          dec.extract(decoded, baseUrl(), { exclude: false, via: 'entity' }).forEach((f) => reportMarkup(f.url, 'entity', ''));
        }
        const absRe = /https?:\/\/[^\s"'<>\\]+/gi;
        let m;
        while ((m = absRe.exec(decoded)) !== null) matchEmbed(m[0], ALL_EMBEDS, 'entity');
      }
    }
  }

  function scanMarkup() {
    try { scanNoscript(); } catch (e) {}
    try { scanTwitterPlayer(); } catch (e) {}
    try { scanJsonLd(); } catch (e) {}
    try { scanIframesAndEntities(); } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scanMarkup);
  else scanMarkup();

  let mutTimer = null;
  try {
    new MutationObserver((mutations) => {
      if (mutTimer) return;
      for (const m of mutations) {
        for (let i = 0; i < m.addedNodes.length; i++) {
          const n = m.addedNodes[i];
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'IFRAME' || tag === 'NOSCRIPT' || tag === 'SCRIPT' || (n.querySelector && n.querySelector('iframe, noscript, script[type="application/ld+json"]'))) {
            mutTimer = setTimeout(() => { mutTimer = null; scanMarkup(); }, 600);
            return;
          }
        }
      }
    }).observe(document.documentElement || document, { childList: true, subtree: true });
  } catch (e) {}

  try {
    chrome.runtime.onMessage.addListener((request) => {
      if (request && request.action === 'forceContentScan') {
        scanMarkup();
        scanPerformance();
        scanCaches();
        window.postMessage({ type: '__VLE_ADDON9_SCAN__' }, '*');
      }
      return false;
    });
  } catch (e) {}
})();
