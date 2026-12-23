// addon7-worker.js - The seventh set of add-on modules in the background worker, loaded at the end of background.js
// and sharing its functions (addLinkToTab, normalizeUrl, videoRegex, isVideoHeader, ...). Same rules as the other
// add-on files: they only ADD links. A link the existing detection has is never touched.
//   Module 23: the whole file, for files the page fetches in byte ranges named in the address (bytestart=..&byteend=..)
//   Module 24: formats and types the network filters do not list (.mpg .mpeg .wma .asf .weba, application/mpegurl,
//              application/octet-stream-m3u8, application/ogg), also when a download's file name says so
//   Module 25: HLS playlists the page made itself (in an API answer, a data: address or a blob:), sent by
//              addon7-page.js: a 🧩 card for a playlist of pieces, the addresses a playlist of qualities names
//   Module 26: your own patterns (⚙ Settings > "🎯 Also list addresses matching", addon7-rules.js)
//
// A link these modules add is marked addon.onlyNew (like addon2-worker.js does) and addon.x7. While it is, the
// "nothing found yet" mobile fallback and module 5 ignore it; when an existing finder reaches the same link,
// addon2-worker.js puts back what that finder would have stored; and the add-on modules 6-22 take the link over
// as if these modules had not listed it (addon2-worker.js / addon3-worker.js check addon.x7).
(function () {
  if (typeof addLinkToTab !== 'function' || typeof normalizeUrl !== 'function') return;
  const R = self.__VLE_X7_RULES__;
  const api = self.__VLE_ADDON_WORKER__ || {};
  const refererFor = typeof api.refererFor === 'function' ? api.refererFor : (u, frameUrl) => frameUrl || '';
  const httpUrl = (u) => (typeof u === 'string' && u.length <= 4000 && /^https?:\/\//i.test(u) ? u : '');
  const entryFor = (tabId, url) => {
    const tabMap = videoLinks.get(tabId);
    const norm = normalizeUrl(url);
    return (tabMap && norm && tabMap.get(drm.keyFor(norm))) || null;
  };
  const headerOf = (headers, name) => {
    const h = (headers || []).find((x) => x.name.toLowerCase() === name);
    return (h && h.value) || '';
  };

  // The page's site may be one ⚙ Settings says not to scan: decided here, before addLinkToTab, so that it never
  // adds a link later (after a tab lookup) without the label these modules give it
  const scanAllowed = async (tabId) => {
    await excludedLoad;
    if (!excludedSites.length) return true;
    let page = tabPageUrls.get(tabId);
    if (!page) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      page = (tab && tab.url) || '';
      if (page) tabPageUrls.set(tabId, page);
    }
    return !isExcludedUrl(page);
  };

  // Pieces / init files of a segmented stream are left to the existing grouping, and nothing joins a family it
  // has already formed (same check as addon2-worker.js / addon3-worker.js)
  const canAdd = (tabId, norm) => {
    if (CHUNK_URL_RE.test(norm) || drm.segmentInfo(norm) || drm.isInitLike(norm)) return false;
    const seg = drm.genericSegment(norm);
    const fams = tabFamilies.get(tabId);
    return !(seg && fams && fams.has(seg.famKey));
  };

  // A link found by one of these modules -> a new entry labelled with its module; null when the link is known
  const addNew = async (tabId, rawUrl, frameUrl, source, label = {}, opts = {}) => {
    const url = httpUrl(rawUrl);
    if (tabId < 0 || !url) return null;
    await restoreTabLinks(tabId); // a link stored before a worker restart is known too
    if (!(await scanAllowed(tabId))) return null;
    const norm = normalizeUrl(url);
    if (!norm || !canAdd(tabId, norm) || entryFor(tabId, norm)) return null;
    addLinkToTab(tabId, norm, opts.referer || refererFor(norm, frameUrl), '', false, 0, '');
    const entry = entryFor(tabId, norm);
    if (!entry || entry.addon || entry.segmented) return null;
    entry.addon = { ...label, source: source, onlyNew: true, x7: true };
    saveTabLinksDebounced(tabId);
    return entry;
  };

  const isOk = (details) => !details.statusCode || (details.statusCode >= 200 && details.statusCode < 300);
  const contentType = (headers) => headerOf(headers, 'content-type').toLowerCase();

  // =============================================================================================
  // Module 23: the whole file for one fetched in byte ranges named in its address
  // A player that loads a file in pieces may name each piece's bytes in the address (?..&bytestart=0&byteend=812345).
  // The network sniffer lists each piece as a link of its own, each one part of the file; this adds the address
  // without the range, which is the whole file. The pieces stay listed as before.
  // =============================================================================================
  const RANGE_PAIRS = [['bytestart', 'byteend'], ['byte_start', 'byte_end']];
  const RANGE_SINGLE = ['bytes', 'byterange'];
  const wholeFileUrl = (raw) => {
    let u;
    try { u = new URL(raw); } catch (e) { return ''; }
    let changed = false;
    RANGE_PAIRS.forEach(([start, end]) => {
      if (!/^\d+$/.test(u.searchParams.get(start) || '')) return;
      if (u.searchParams.has(end) && !/^\d*$/.test(u.searchParams.get(end) || '')) return;
      u.searchParams.delete(start);
      u.searchParams.delete(end);
      changed = true;
    });
    RANGE_SINGLE.forEach((p) => {
      if (!/^\d+-\d*$/.test(u.searchParams.get(p) || '')) return;
      u.searchParams.delete(p);
      changed = true;
    });
    if (!changed) return '';
    u.hash = '';
    return u.href;
  };
  const wholeFileOnAnswer = (details) => {
    try {
      if (details.tabId < 0 || !details.url || !isOk(details) || CHUNK_URL_RE.test(details.url)) return;
      if (!/[?&](?:bytestart|byte_start|bytes|byterange)=/i.test(details.url)) return;
      // only pieces the existing filters list (by address, or by a media type)
      if (!videoRegex.test(details.url) && !videoQueryRegex.test(details.url) && !isVideoHeader(details.responseHeaders)) return;
      const whole = wholeFileUrl(details.url);
      if (!whole) return;
      const label = /^audio\//.test(contentType(details.responseHeaders)) ? { mediaKind: 'audio' } : {};
      addNew(details.tabId, whole, '', 'wholefile', label, { referer: getRefererFromDetails(details) }).catch(() => {});
    } catch (e) {}
  };

  // =============================================================================================
  // Module 24: formats and types the network filters do not list
  // =============================================================================================
  const EXTRA_EXT = /\.(mpg|mpeg|wma|asf|weba)$/i;
  const EXTRA_AUDIO = /^(?:wma|weba)$/i;
  const EXTRA_NAME = /\.(mpg|mpeg|wma|asf|weba)(?=["';\s]|$)/i;
  const pathExt = (url) => {
    try { return (EXTRA_EXT.exec(new URL(url).pathname) || [])[1] || ''; } catch (e) { return ''; }
  };
  const listedByOld = (url) => videoRegex.test(url) || videoQueryRegex.test(url) || drm.isDrmUrl(url) || CHUNK_URL_RE.test(url);

  // by address: when the request is sent, like the network sniffer's own address check
  const formatOnRequest = (details) => {
    try {
      if (details.tabId < 0 || !details.url || details.type === 'main_frame' || listedByOld(details.url)) return;
      const ext = pathExt(details.url);
      if (!ext) return;
      const label = EXTRA_AUDIO.test(ext) ? { hiddenVia: 'format', mediaKind: 'audio' } : { hiddenVia: 'format' };
      addNew(details.tabId, details.url, '', 'hidden', label, { referer: getRefererFromDetails(details) }).catch(() => {});
    } catch (e) {}
  };

  // by type, or by the file name a download gives: when the answer arrives
  const PLAYLIST_TYPE = /^(?:application\/mpegurl|application\/octet-stream-m3u8)\b/;
  const OGG_TYPE = /^application\/ogg\b/;
  const MANIFEST_EXT = /\.(?:m3u8|m3u|mpd)(?:[?#]|$)/i;
  const formatOnAnswer = (details) => {
    try {
      if (details.tabId < 0 || !details.url || details.type === 'main_frame' || !isOk(details)) return;
      if (listedByOld(details.url) || isVideoHeader(details.responseHeaders) || pathExt(details.url)) return;
      const type = contentType(details.responseHeaders);
      const referer = getRefererFromDetails(details);
      if (PLAYLIST_TYPE.test(type)) {
        addNew(details.tabId, details.url, '', 'hidden', MANIFEST_EXT.test(details.url) ? { hiddenVia: 'format' } : { hiddenVia: 'format', manifest: 'hls' }, { referer: referer }).catch(() => {});
        return;
      }
      if (OGG_TYPE.test(type)) {
        addNew(details.tabId, details.url, '', 'hidden', { hiddenVia: 'format' }, { referer: referer }).catch(() => {});
        return;
      }
      let name = headerOf(details.responseHeaders, 'content-disposition');
      if (!name) return;
      try { name = decodeURIComponent(name); } catch (e) {}
      const m = EXTRA_NAME.exec(name);
      if (!m) return;
      const label = EXTRA_AUDIO.test(m[1]) ? { hiddenVia: 'download', mediaKind: 'audio' } : { hiddenVia: 'download' };
      addNew(details.tabId, details.url, '', 'hidden', label, { referer: referer }).catch(() => {});
    } catch (e) {}
  };

  // =============================================================================================
  // Module 25: HLS playlists the page made itself
  // addon7-page.js sends the text of each playlist the page loaded from a blob: or data: address, or kept in an API
  // answer (JSON), unless the same text came from a web address. Such a playlist has no link of its own:
  //   - a playlist of qualities: each quality / audio / subtitle playlist it names at a web address is listed
  //   - a playlist of pieces: one 🧩 card (like module 5's), holding the playlist with every address made absolute,
  //     so ⬇ .m3u8 saves it and ⬇ Download fetches its pieces (AES-128 included). Listed only when every address in
  //     it is a web address (pieces named relative to a blob: cannot be fetched)
  // =============================================================================================
  const MEM_MAX_TEXT = 600000;
  const MEM_MAX_PIECES = 5000;
  const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  };
  const URI_ATTR = /URI="([^"]*)"/i;

  // text -> { master, named: [web addresses of other playlists], pieces, text (absolute), ... } or null
  function readPlaylist(rawText, base, frameUrl) {
    const lines = rawText.replace(/^﻿/, '').split(/\r?\n/);
    if (!lines.length || !lines[0].trim().startsWith('#EXTM3U')) return null;
    let unusable = 0;
    const abs = (u) => {
      const s = String(u || '').trim();
      if (!s) return '';
      if (/^data:/i.test(s)) return s.length <= 4000 ? s : '';
      try {
        const out = new URL(s, base || (s.startsWith('//') ? frameUrl : undefined)).href;
        return /^https?:\/\//i.test(out) ? out : '';
      } catch (e) {
        return '';
      }
    };
    const out = { master: false, named: [], pieces: [], map: '', endlist: false, target: 0, total: 0, unusable: 0, text: '' };
    let nextIsVariant = false;
    const rewritten = lines.map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) {
        if (/^#EXT-X-STREAM-INF:/i.test(t)) { out.master = true; nextIsVariant = true; }
        if (/^#EXT-X-ENDLIST/i.test(t)) out.endlist = true;
        const td = /^#EXT-X-TARGETDURATION:\s*([\d.]+)/i.exec(t);
        if (td) out.target = parseFloat(td[1]) || 0;
        const inf = /^#EXTINF:\s*([\d.]+)/i.exec(t);
        if (inf) out.total += parseFloat(inf[1]) || 0;
        const attr = URI_ATTR.exec(t);
        if (!attr) return line;
        const resolved = abs(attr[1]);
        if (/^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF):/i.test(t)) {
          // its audio tracks are listed with its qualities (I-frame and subtitle playlists are not)
          if (/^#EXT-X-MEDIA:/i.test(t) && /TYPE=AUDIO/i.test(t) && /^https?:/i.test(resolved)) out.named.push(resolved);
        } else if (/^#EXT-X-MAP:/i.test(t)) {
          if (resolved) out.map = resolved; else unusable++;
        } else if (/^#EXT-X-(?:SESSION-)?KEY:/i.test(t) && !/METHOD=NONE/i.test(t)) {
          // a DRM key address (skd:, a license server) is not fetched: leave it as it is
          if (!resolved && !/KEYFORMAT="(?!identity)/i.test(t) && !/^skd:/i.test(attr[1])) unusable++;
        }
        return resolved ? t.replace(URI_ATTR, `URI="${resolved}"`) : line;
      }
      const resolved = abs(t);
      if (nextIsVariant) {
        nextIsVariant = false;
        if (/^https?:/i.test(resolved)) out.named.push(resolved);
      } else if (resolved && /^https?:/i.test(resolved)) {
        if (out.pieces.length < MEM_MAX_PIECES) out.pieces.push(resolved);
      } else {
        unusable++;
      }
      return resolved || line;
    });
    out.unusable = unusable;
    out.text = rewritten.join('\n');
    return out;
  }

  const AUDIO_PIECE = /\.(?:aac|mp3|m4a|ac3|ec3|opus)(?:[?#]|$)/i;
  const memoryUpdate = async (tabId, item, frameUrl) => {
    const text = typeof item.text === 'string' && item.text.length <= 2000000 ? item.text : '';
    if (!text) return;
    const via = ['blob', 'data', 'json'].includes(item.via) ? item.via : 'json';
    const pl = readPlaylist(text, httpUrl(item.base), frameUrl);
    if (!pl) return;
    if (pl.master) {
      for (const u of pl.named.slice(0, 60)) await addNew(tabId, u, frameUrl, 'memory', MANIFEST_EXT.test(u) ? { memoryVia: via } : { memoryVia: via, manifest: 'hls' });
      return;
    }
    if (!pl.pieces.length || pl.unusable) return;
    await restoreTabLinks(tabId);
    if (!(await scanAllowed(tabId))) return;
    const first = pl.pieces[0];
    let shape = '';
    try {
      const u = new URL(first);
      shape = `${u.origin}${u.pathname.replace(/\d+/g, '#')}`;
    } catch (e) { return; }
    const id = fnv(`${shape}|${pl.map.replace(/\d+/g, '#')}|${pl.endlist ? 'vod' : 'live'}`);
    const groupKey = `mem:${id}`;
    let tabMap = videoLinks.get(tabId);
    if (!tabMap) { tabMap = new Map(); videoLinks.set(tabId, tabMap); }
    let entry = tabMap.get(groupKey);
    const keepText = pl.text.length <= MEM_MAX_TEXT;
    const info = drm.analyzeManifest(pl.text);
    if (!keepText && info) return; // without the playlist text its key lines would be lost
    if (!entry) {
      entry = {
        url: `${first}#vle-memory-${id}`, referer: refererFor(first, frameUrl), poster: '', isMobile: false,
        size: 0, timestamp: Date.now(), groupKey: groupKey, addon: { source: 'memory', memoryVia: via, onlyNew: true, x7: true }
      };
      tabMap.set(groupKey, entry);
    }
    entry.url = `${first}#vle-memory-${id}`;
    let provider = '';
    try { provider = new URL(first).hostname; } catch (e) {}
    const audio = pl.pieces.every((u) => AUDIO_PIECE.test(u));
    entry.segmented = {
      provider: provider, generic: false, kind: audio ? 'audio' : 'video',
      mime: '', codec: '', bitrate: 0, width: 0, height: 0,
      segLen: pl.target || 0, endMs: Math.round(pl.total * 1000), assumedDur: pl.target || 4, first: 0, step: 1, pad: 0,
      count: pl.pieces.length, observed: pl.pieces.length, encrypted: !!(info && info.type === 'drm'),
      initUrl: /^https?:/i.test(pl.map) ? pl.map : ''
    };
    // the popup's ⬇ .m3u8 / ⬇ Download use the playlist itself; the list of pieces only when it is too long to keep
    if (keepText) entry.segmented.text = pl.text;
    else entry.segmented.urls = pl.pieces;
    if (info) entry.drm = info; else delete entry.drm;
    if (!pl.endlist) entry.live = true;
    saveTabLinksDebounced(tabId);
    updateBadge(tabId);
  };

  // =============================================================================================
  // Module 26: your own patterns (⚙ Settings): a request of a page whose address matches one is listed (or the
  // address its ( ) groups give). Nothing happens while the list is empty.
  // =============================================================================================
  let rules = [];
  let rulesLoad = null; // until the list is read: the request that wakes the worker comes before it, and waits for it
  if (R && chrome.storage && chrome.storage.local) {
    rulesLoad = new Promise((resolve) => {
      chrome.storage.local.get({ matchRules: [] }, (res) => {
        rules = R.compile(res && res.matchRules).rules;
        rulesLoad = null;
        resolve();
      });
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.matchRules) rules = R.compile(changes.matchRules.newValue).rules;
    });
  }
  const ruleOnRequest = (details) => {
    try {
      if (rulesLoad) { rulesLoad.then(() => ruleOnRequest(details)); return; }
      if (!rules.length || details.tabId < 0 || !details.url || details.type === 'main_frame') return;
      const target = R.match(rules, details.url);
      if (!target) return;
      addNew(details.tabId, target, '', 'rule', {}, { referer: getRefererFromDetails(details) }).catch(() => {});
    } catch (e) {}
  };

  // ---- one listener per request event for modules 23, 24 and 26 (each a single wake-up per request; the filters and
  // options are the ones the existing listeners already use, so requests are handled as before)
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => { formatOnRequest(details); ruleOnRequest(details); },
    { urls: ['<all_urls>'] },
    ['requestHeaders', 'extraHeaders']
  );
  chrome.webRequest.onHeadersReceived.addListener(
    (details) => { wholeFileOnAnswer(details); formatOnAnswer(details); },
    { urls: ['<all_urls>'] },
    ['responseHeaders']
  );

  // ---- findings sent by addon7-content.js (untrusted page context: every field is checked again)
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || request.action !== 'addon7Detect') return false;
    const tabId = sender && sender.tab ? sender.tab.id : -1;
    if (tabId >= 0 && Array.isArray(request.items)) {
      const frameUrl = httpUrl(request.frameUrl) || (sender.tab && sender.tab.url) || '';
      request.items.slice(0, 50).reduce((chain, item) => chain.then(() => (
        item && item.module === 'memory' ? memoryUpdate(tabId, item, frameUrl).catch(() => {}) : null
      )), Promise.resolve());
    }
    sendResponse({ ok: true });
    return false;
  });

  self.__VLE_X7_WORKER__ = Object.freeze({ wholeFileUrl, readPlaylist });
})();
