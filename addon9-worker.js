// addon9-worker.js - Add-on detection modules 27-34 in the background worker, loaded after addon8-worker.js.
// Strictly additive: never modifies links found by earlier layers. Any link only these modules find carries
// addon.onlyNew = true, addon.x7 = true, addon.x9 = true so earlier finders (network, content, addon1-7) always
// take over cleanly if they reach the same link later.
//   Modules 27-32: relays from addon9-page.js / addon9-content.js (decrypted configs, in-memory DASH, disguised
//                  magic-byte media/segments, outbound Worker messages, closed Shadow DOM, perf/cache, HTML markup)
//   Module 33:     HTTP 206 Partial Content + Content-Range magic-byte probe, details.type === 'media' fallback
//                  for extension-less octet-stream, and extra subtitle formats (.ass .ssa .sbv .scc .json3)
//   Module 34:     HTTP redirect chain tracking (onBeforeRedirect), plus extra embed resolvers (Cloudflare Stream,
//                  Mux, PeerTube, Vidyard)
(function () {
  if (typeof addLinkToTab !== 'function' || typeof normalizeUrl !== 'function') return;
  const P = self.__VLE_X3_PARSE__ || null;
  const X7 = self.__VLE_X7_WORKER__ || null;
  const api = self.__VLE_ADDON_WORKER__ || {};
  const refererFor = typeof api.refererFor === 'function' ? api.refererFor : (u, frameUrl) => frameUrl || '';
  const httpUrl = (u) => (typeof u === 'string' && u.length <= 4000 && /^https?:\/\//i.test(u) ? u : '');
  const clip = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const keyOf = (u) => normalizeUrl(u, true) || '';
  const entryFor = (tabId, url) => {
    const tabMap = videoLinks.get(tabId);
    const norm = normalizeUrl(url);
    return (tabMap && norm && tabMap.get(drm.keyFor(norm))) || null;
  };
  const headerOf = (headers, name) => {
    const h = (headers || []).find((x) => x.name.toLowerCase() === name);
    return (h && h.value) || '';
  };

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

  const canAdd = (tabId, norm) => {
    if (CHUNK_URL_RE.test(norm) || drm.segmentInfo(norm) || drm.isInitLike(norm)) return false;
    const seg = drm.genericSegment(norm);
    const fams = tabFamilies.get(tabId);
    if (seg && fams && fams.has(seg.famKey)) return false;
    const tabMap = videoLinks.get(tabId);
    if (tabMap) {
      for (const e of tabMap.values()) {
        const s = e && e.segmented;
        if (!s || !String(e.groupKey || '').startsWith('segfam:')) continue;
        if (e.url === norm || (Array.isArray(s.urls) && s.urls.includes(norm))) return false;
        const [before, after] = String(s.segmentUrlTemplate || '').split('{{segment_timestamp}}');
        if (after !== undefined && norm.startsWith(before) && norm.endsWith(after) && /^\d+$/.test(norm.slice(before.length, norm.length - after.length))) return false;
      }
    }
    return true;
  };

  const addNew = async (tabId, rawUrl, frameUrl, source, label = {}, opts = {}) => {
    const url = httpUrl(rawUrl);
    if (tabId < 0 || !url) return null;
    await restoreTabLinks(tabId);
    if (!(await scanAllowed(tabId))) return null;
    const norm = normalizeUrl(url);
    if (!norm || !canAdd(tabId, norm) || entryFor(tabId, norm)) return null;
    addLinkToTab(tabId, norm, opts.referer || refererFor(norm, frameUrl), '', false, opts.size || 0, '');
    const entry = entryFor(tabId, norm);
    if (!entry || entry.addon || entry.segmented) return null;
    entry.addon = { ...label, source: source, onlyNew: true, x7: true, x9: true };
    if (opts.drm) entry.drm = drm.mergeInfo(entry.drm, opts.drm);
    saveTabLinksDebounced(tabId);
    return entry;
  };

  // =============================================================================================
  // Pure helpers (also exported on self.__VLE_X9_WORKER__ for tests/unit.js)
  // =============================================================================================
  const fourcc = (u8, i) => String.fromCharCode(u8[i], u8[i + 1], u8[i + 2], u8[i + 3]);
  function detectMagic(u8) {
    if (!u8 || u8.length < 12) return null;
    const f4 = fourcc(u8, 4);
    if (f4 === 'ftyp' || f4 === 'moov') {
      const brand = u8.length >= 12 ? fourcc(u8, 8) : '';
      return { kind: 'mp4', mediaKind: brand === 'M4A ' || brand === 'M4B ' ? 'audio' : 'video' };
    }
    if (f4 === 'styp' || f4 === 'moof') return { kind: 'fmp4', isSegment: true };
    if (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) return { kind: 'webm', mediaKind: 'video' };
    if (u8[0] === 0x46 && u8[1] === 0x4c && u8[2] === 0x56 && u8[3] === 0x01) return { kind: 'flv', mediaKind: 'video' };
    if (fourcc(u8, 0) === 'OggS') return { kind: 'ogg', mediaKind: 'audio' };
    if (fourcc(u8, 0) === 'fLaC') return { kind: 'flac', mediaKind: 'audio' };
    if (fourcc(u8, 0) === 'RIFF') {
      const sub = fourcc(u8, 8);
      if (sub === 'AVI ') return { kind: 'avi', mediaKind: 'video' };
      if (sub === 'WAVE') return { kind: 'wav', mediaKind: 'audio' };
    }
    if (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33 && u8[3] < 0xff && u8[4] < 0xff) return { kind: 'mp3', mediaKind: 'audio' };
    if (u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0 && (u8[1] & 0x06) !== 0 && (u8[2] & 0xf0) !== 0xf0) return { kind: 'mp3', mediaKind: 'audio' };
    const maxOff = Math.min(64, u8.length - 377);
    for (let k = 0; k <= maxOff; k++) {
      if (u8[k] === 0x47 && u8[k + 188] === 0x47 && u8[k + 376] === 0x47) return { kind: 'ts', isSegment: true, offset: k };
    }
    return null;
  }

  function decodeEntities(s) {
    if (typeof s !== 'string' || s.indexOf('&') === -1) return s || '';
    return s
      .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => { const n = parseInt(h, 16); return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
      .replace(/&#(\d{1,7});/g, (_, d) => { const n = parseInt(d, 10); return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
      .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
  }

  const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  };

  // =============================================================================================
  // Module 27/28 helpers: in-memory HLS/DASH & disguised-segment grouping
  // =============================================================================================
  const MEM_MAX_TEXT = 600000;
  const MANIFEST_EXT = /\.(?:m3u8|m3u|mpd)(?:[?#]|$)/i;
  const AUDIO_PIECE = /\.(?:aac|mp3|m4a|ac3|ec3|opus)(?:[?#]|$)/i;

  async function addMemHls(tabId, item, frameUrl) {
    if (!X7 || typeof X7.readPlaylist !== 'function') return;
    const text = typeof item.text === 'string' && item.text.length <= 2000000 ? item.text : '';
    if (!text) return;
    const via = clip(item.via, 20) || 'decoded';
    const pl = X7.readPlaylist(text, httpUrl(item.base), frameUrl);
    if (!pl) return;
    if (pl.master) {
      for (const u of pl.named.slice(0, 60)) {
        await addNew(tabId, u, frameUrl, 'memory', MANIFEST_EXT.test(u) ? { memoryVia: via } : { memoryVia: via, manifest: 'hls' });
      }
      return;
    }
    if (!pl.pieces.length || pl.unusable) return;
    await restoreTabLinks(tabId);
    if (!(await scanAllowed(tabId))) return;
    const first = pl.pieces[0];
    let shape = '';
    try { const u = new URL(first); shape = `${u.origin}${u.pathname.replace(/\d+/g, '#')}`; } catch (e) { return; }
    const id = fnv(`${shape}|${pl.map.replace(/\d+/g, '#')}|${pl.endlist ? 'vod' : 'live'}`);
    const groupKey = `mem:${id}`;
    let tabMap = videoLinks.get(tabId);
    if (!tabMap) { tabMap = new Map(); videoLinks.set(tabId, tabMap); }
    if (tabMap.has(groupKey)) return;
    const keepText = pl.text.length <= MEM_MAX_TEXT;
    const info = drm.analyzeManifest(pl.text);
    if (!keepText && info) return;
    let provider = '';
    try { provider = new URL(first).hostname; } catch (e) {}
    const audio = pl.pieces.every((u) => AUDIO_PIECE.test(u));
    const entry = {
      url: `${first}#vle-memory-${id}`, referer: refererFor(first, frameUrl), poster: '', isMobile: false,
      size: 0, timestamp: Date.now(), groupKey: groupKey, addon: { source: 'memory', memoryVia: via, onlyNew: true, x7: true, x9: true },
      segmented: {
        provider: provider, generic: false, kind: audio ? 'audio' : 'video',
        mime: '', codec: '', bitrate: 0, width: 0, height: 0,
        segLen: pl.target || 0, endMs: Math.round(pl.total * 1000), assumedDur: pl.target || 4, first: 0, step: 1, pad: 0,
        count: pl.pieces.length, observed: pl.pieces.length, encrypted: !!(info && info.type === 'drm'),
        initUrl: /^https?:/i.test(pl.map) ? pl.map : '',
        ...(keepText ? { text: pl.text } : { urls: pl.pieces })
      }
    };
    if (info) entry.drm = info;
    if (!pl.endlist) entry.live = true;
    tabMap.set(groupKey, entry);
    saveTabLinksDebounced(tabId);
    updateBadge(tabId);
  }

  async function addMemDash(tabId, item, frameUrl) {
    if (!P || typeof P.dash !== 'function') return;
    const text = typeof item.text === 'string' && item.text.length <= 2000000 ? item.text : '';
    if (!text) return;
    const base = httpUrl(item.base) || frameUrl;
    const d = P.dash(text, base);
    if (!d || !d.tracks || !d.tracks.length) return;
    const drmInfo = drm.analyzeManifest(text);
    const via = clip(item.via, 20) || 'json';

    // 1. Direct single-file BaseURL tracks (e.g. Facebook / Instagram video_dash_manifest)
    const direct = d.tracks.filter((t) => t.url);
    if (direct.length) {
      for (const t of direct.slice(0, 30)) {
        const label = { memDashVia: via };
        if (t.kind === 'audio') label.mediaKind = 'audio';
        else if (t.kind === 'subtitle') label.mediaKind = 'subtitle';
        await addNew(tabId, t.url, frameUrl, 'memDash', label, { drm: drmInfo });
      }
      return;
    }

    // 2. Segmented in-memory DASH (non-live): turn best video & best audio into 🧩 playlists
    if (d.live) return;
    await restoreTabLinks(tabId);
    if (!(await scanAllowed(tabId))) return;
    const bestOf = (kind) => d.tracks.filter((t) => t.kind === kind && t.parts && t.parts.length)
      .sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth))[0];
    const picks = [bestOf('video'), bestOf('audio')].filter(Boolean);
    for (const track of picks) {
      const m3u8 = P.dashPlaylist(track);
      if (!m3u8 || m3u8.length > MEM_MAX_TEXT) continue;
      const segs = P.dashSegments(track);
      const first = segs[0] && segs[0].segments[0] && segs[0].segments[0].url;
      if (!first) continue;
      const count = segs.reduce((n, p) => n + p.segments.length, 0);
      const totalSec = segs.reduce((s, p) => s + p.segments.reduce((x, y) => x + (y.dur || 0), 0), 0);
      const id = fnv(`dash|${track.kind}|${first.replace(/\d+/g, '#')}`);
      const groupKey = `memdash:${id}`;
      let tabMap = videoLinks.get(tabId);
      if (!tabMap) { tabMap = new Map(); videoLinks.set(tabId, tabMap); }
      if (tabMap.has(groupKey)) continue;
      let provider = '';
      try { provider = new URL(first).hostname; } catch (e) {}
      const entry = {
        url: `${first}#vle-memdash-${id}`, referer: refererFor(first, frameUrl), poster: '', isMobile: false,
        size: 0, timestamp: Date.now(), groupKey: groupKey, addon: { source: 'memDash', memDashVia: via, onlyNew: true, x7: true, x9: true },
        segmented: {
          provider: provider, generic: false, kind: track.kind === 'audio' ? 'audio' : 'video',
          mime: '', codec: track.codecs || '', bitrate: track.bandwidth || 0, width: track.width || 0, height: track.height || 0,
          segLen: 0, endMs: Math.round(totalSec * 1000), assumedDur: 4, first: 0, step: 1, pad: 0,
          count: count, observed: count, encrypted: !!(drmInfo && drmInfo.type === 'drm'),
          initUrl: (segs[0] && segs[0].init) || '', text: m3u8
        }
      };
      if (drmInfo) entry.drm = drmInfo;
      tabMap.set(groupKey, entry);
      saveTabLinksDebounced(tabId);
      updateBadge(tabId);
    }
  }

  // Disguised segments (e.g. .png / .jpg files whose body is MPEG-TS 0x47 or fMP4 moof): group into one 🧩 card
  const disgFamilies = new Map(); // `${tabId}|${famKey}` -> { urls: [], origin, kind, frameUrl }
  async function noteDisguisedSegment(tabId, url, frameUrl) {
    let famKey = '';
    let origin = '';
    try {
      const u = new URL(url);
      origin = u.origin;
      const slash = u.pathname.lastIndexOf('/');
      famKey = `${u.origin}${u.pathname.slice(0, slash + 1)}${u.pathname.slice(slash + 1).replace(/\d+/g, '#')}`;
    } catch (e) { return; }
    const key = `${tabId}|${famKey}`;
    let fam = disgFamilies.get(key);
    if (!fam) {
      fam = { urls: [], origin: origin, frameUrl: frameUrl };
      disgFamilies.set(key, fam);
      if (disgFamilies.size > 200) disgFamilies.delete(disgFamilies.keys().next().value);
    }
    if (!fam.urls.includes(url) && fam.urls.length < 3000) fam.urls.push(url);
    if (fam.urls.length < 3) return;
    await restoreTabLinks(tabId);
    if (!(await scanAllowed(tabId))) return;
    const id = fnv(famKey);
    const groupKey = `disg:${id}`;
    let tabMap = videoLinks.get(tabId);
    if (!tabMap) { tabMap = new Map(); videoLinks.set(tabId, tabMap); }
    let entry = tabMap.get(groupKey);
    if (!entry) {
      entry = {
        url: fam.urls[0], referer: refererFor(fam.urls[0], fam.frameUrl), poster: '', isMobile: false,
        size: 0, timestamp: Date.now(), groupKey: groupKey, addon: { source: 'sniff', sniffVia: 'disguised', onlyNew: true, x7: true, x9: true }
      };
      tabMap.set(groupKey, entry);
    }
    let provider = '';
    try { provider = new URL(fam.origin).hostname; } catch (e) {}
    entry.segmented = {
      provider: provider, generic: true, kind: 'video', mime: 'video/mp2t', codec: '', bitrate: 0, width: 0, height: 0,
      segLen: 0, endMs: 0, assumedDur: 4, first: 0, step: 1, pad: 0,
      count: fam.urls.length, observed: fam.urls.length, encrypted: false, initUrl: '', urls: fam.urls.slice()
    };
    saveTabLinksDebounced(tabId);
    updateBadge(tabId);
  }

  // =============================================================================================
  // Module 33: HTTP 206 + Content-Range magic-byte probe, details.type === 'media' fallback,
  //            and extra subtitle formats (.ass .ssa .sbv .scc .json3)
  // =============================================================================================
  const SUB_EXT_RE = /\.(ass|ssa|sbv|scc|json3)(?:[?#]|$)/i;
  const SUB_TYPE_RE = /^(?:text\/x-ssa|text\/x-ass|application\/x-ass)\b/i;
  const JSON3_RE = /\/(?:api\/)?timedtext\?[^#]*\bfmt=json3\b/i;
  const BINARY_CT_RE = /^(?:|application\/octet-stream|binary\/octet-stream|application\/binary|application\/force-download|application\/download)$/;
  const RANGE_206_MIN = 102400; // 100 KB total size
  const probed206 = new Map(); // `${tabId}|${norm}` -> true

  const alreadyKnownByOld = (url) => videoRegex.test(url) || videoQueryRegex.test(url) || drm.isDrmUrl(url) || CHUNK_URL_RE.test(url);

  async function probe206Magic(tabId, url, referer, totalSize) {
    const norm = normalizeUrl(url);
    if (!norm || entryFor(tabId, norm)) return;
    const pk = `${tabId}|${norm}`;
    if (probed206.has(pk)) return;
    probed206.set(pk, true);
    if (probed206.size > 500) probed206.delete(probed206.keys().next().value);
    if (!(await scanAllowed(tabId))) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const bytes = await withProbeReferer(url, referer, async () => {
        const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-63' }, credentials: 'include', cache: 'no-store', signal: ctrl.signal });
        if (!res.ok && res.status !== 206) return null;
        return new Uint8Array((await res.arrayBuffer()).slice(0, 64));
      });
      if (!bytes || bytes.length < 12) return;
      const magic = detectMagic(bytes);
      if (!magic || magic.isSegment) return;
      const label = { sniffVia: 'range206' };
      if (magic.mediaKind === 'audio') label.mediaKind = 'audio';
      await addNew(tabId, url, '', 'sniff', label, { referer: referer, size: totalSize });
    } catch (e) {
    } finally {
      clearTimeout(timer);
    }
  }

  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      try {
        if (details.tabId < 0 || !details.url || details.type === 'main_frame') return;
        if (SUB_EXT_RE.test(details.url) || JSON3_RE.test(details.url)) {
          addNew(details.tabId, details.url, '', 'hidden', { hiddenVia: 'format', mediaKind: 'subtitle' }, { referer: getRefererFromDetails(details) }).catch(() => {});
        }
      } catch (e) {}
    },
    { urls: ['<all_urls>'] },
    ['requestHeaders', 'extraHeaders']
  );

  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      try {
        if (details.tabId < 0 || !details.url || details.type === 'main_frame') return;
        const status = details.statusCode || 0;
        if (status !== 200 && status !== 206) return;
        const headers = details.responseHeaders || [];
        const rawCt = headerOf(headers, 'content-type').toLowerCase().split(';')[0].trim();

        // Extra subtitle MIME types (.ass / .ssa)
        if (SUB_TYPE_RE.test(rawCt) && !isVideoHeader(headers)) {
          addNew(details.tabId, details.url, '', 'hidden', { hiddenVia: 'format', mediaKind: 'subtitle' }, { referer: getRefererFromDetails(details), size: getContentLength(headers) }).catch(() => {});
          return;
        }

        if (alreadyKnownByOld(details.url) || isVideoHeader(headers) || isChunkHeader(headers)) return;
        if (!BINARY_CT_RE.test(rawCt)) return;

        const size = getContentLength(headers);
        const referer = getRefererFromDetails(details);

        // Chrome explicitly tagged the request as initiated by <video> / <audio>
        if (details.type === 'media' && (size === 0 || size >= 1024)) {
          addNew(details.tabId, details.url, '', 'sniff', { sniffVia: 'mediaType' }, { referer: referer, size: size }).catch(() => {});
          return;
        }

        // HTTP 206 Partial Content with a Content-Range >= 100 KB: verify media magic bytes with a 64-byte Range probe
        if (status === 206 && (details.type === 'xmlhttprequest' || details.type === 'other') && size >= RANGE_206_MIN) {
          const cr = headerOf(headers, 'content-range');
          if (/^bytes\s+\d+-\d+\/\d+/i.test(cr)) {
            probe206Magic(details.tabId, details.url, referer, size).catch(() => {});
          }
        }
      } catch (e) {}
    },
    { urls: ['<all_urls>'] },
    ['responseHeaders']
  );

  // =============================================================================================
  // Module 34: HTTP redirect chain tracking (onBeforeRedirect) + extra embed resolvers
  // =============================================================================================
  const X9_TABS_KEY = IN_INCOGNITO ? 'x9_tabs_incognito' : 'x9_tabs';
  const reqChains = new Map(); // requestId -> { tabId, urls: [] }
  const tabRedirects = new Map(); // tabId -> Map(finalKey -> { from, hops })
  const x9Loaded = new Set();
  const x9LoadJobs = new Map();
  const x9SaveTimers = new Map();
  let x9TabIndex = null;

  const mapOf = (tabId) => {
    let m = tabRedirects.get(tabId);
    if (!m) { m = new Map(); tabRedirects.set(tabId, m); }
    return m;
  };
  const loadX9 = (tabId) => {
    if (tabId < 0 || !storage || x9Loaded.has(tabId)) return Promise.resolve(mapOf(tabId));
    if (x9LoadJobs.has(tabId)) return x9LoadJobs.get(tabId);
    const job = storage.get([`x9_tab_${tabId}`]).then((res) => {
      const saved = res && res[`x9_tab_${tabId}`];
      const m = mapOf(tabId);
      if (saved && typeof saved === 'object') {
        Object.entries(saved).forEach(([k, v]) => { if (!m.has(k) && v && v.from) m.set(k, v); });
      }
      return m;
    }).catch(() => mapOf(tabId)).then((m) => {
      x9LoadJobs.delete(tabId);
      x9Loaded.add(tabId);
      return m;
    });
    x9LoadJobs.set(tabId, job);
    return job;
  };
  const saveX9 = (tabId) => {
    if (tabId < 0 || !storage) return;
    clearTimeout(x9SaveTimers.get(tabId));
    x9SaveTimers.set(tabId, setTimeout(() => {
      x9SaveTimers.delete(tabId);
      loadX9(tabId).then(async (m) => {
        if (tabRedirects.get(tabId) !== m) return;
        const obj = Object.fromEntries(m);
        await storage.set({ [`x9_tab_${tabId}`]: obj }).catch(() => {});
        if (!x9TabIndex) {
          const res = await storage.get([X9_TABS_KEY]).catch(() => null);
          x9TabIndex = Array.isArray(res && res[X9_TABS_KEY]) ? res[X9_TABS_KEY].filter((t) => Number.isInteger(t)) : [];
        }
        x9TabIndex = [tabId, ...x9TabIndex.filter((t) => t !== tabId)];
        const dropped = x9TabIndex.splice(12);
        await storage.set({ [X9_TABS_KEY]: x9TabIndex }).catch(() => {});
        if (dropped.length) storage.remove(dropped.map((t) => `x9_tab_${t}`)).catch(() => {});
      });
    }, 800));
  };
  const dropX9 = (tabId) => {
    tabRedirects.delete(tabId);
    x9Loaded.add(tabId);
    clearTimeout(x9SaveTimers.get(tabId));
    x9SaveTimers.delete(tabId);
    if (storage) storage.remove([`x9_tab_${tabId}`]).catch(() => {});
    if (x9TabIndex) x9TabIndex = x9TabIndex.filter((t) => t !== tabId);
  };
  chrome.tabs.onRemoved.addListener((tabId) => dropX9(tabId));

  const meaningfulRedirect = (from, to) => {
    try {
      const a = new URL(from), b = new URL(to);
      return a.hostname !== b.hostname || a.pathname !== b.pathname;
    } catch (e) { return false; }
  };

  chrome.webRequest.onBeforeRedirect.addListener(
    (details) => {
      try {
        if (details.tabId < 0 || details.type === 'main_frame' || !details.url || !details.redirectUrl) return;
        let rec = reqChains.get(details.requestId);
        if (!rec) {
          rec = { tabId: details.tabId, urls: [details.url] };
          reqChains.set(details.requestId, rec);
          if (reqChains.size > 1000) reqChains.delete(reqChains.keys().next().value);
        }
        if (rec.urls.length < 10) rec.urls.push(details.redirectUrl);
        const originUrl = rec.urls[0];
        const targetKey = keyOf(details.redirectUrl);
        if (targetKey && meaningfulRedirect(originUrl, details.redirectUrl)) {
          const m = mapOf(details.tabId);
          m.delete(targetKey);
          m.set(targetKey, { from: originUrl.slice(0, 4000), hops: rec.urls.length - 1 });
          while (m.size > 200) m.delete(m.keys().next().value);
          saveX9(details.tabId);
        }
      } catch (e) {}
    },
    { urls: ['<all_urls>'], types: ['xmlhttprequest', 'media', 'other'] }
  );
  const clearReq = (details) => { if (details && details.requestId) reqChains.delete(details.requestId); };
  chrome.webRequest.onCompleted.addListener(clearReq, { urls: ['<all_urls>'], types: ['xmlhttprequest', 'media', 'other'] });
  chrome.webRequest.onErrorOccurred.addListener(clearReq, { urls: ['<all_urls>'], types: ['xmlhttprequest', 'media', 'other'] });

  // ---- Extra embed resolvers (Cloudflare Stream, Mux, Bunny Stream, PeerTube, Loom, Vidyard)
  async function getText(url, referer) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      return await withProbeReferer(url, referer, async () => {
        const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal: ctrl.signal });
        if (!res.ok) return null;
        const text = await res.text();
        return text.length > 3000000 ? null : text;
      });
    } catch (e) { return null; } finally { clearTimeout(timer); }
  }
  async function getJson(url, referer) {
    const t = await getText(url, referer);
    if (!t) return null;
    try { return JSON.parse(t); } catch (e) { return null; }
  }
  async function postJson(url, referer) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      return await withProbeReferer(url, referer, async () => {
        const res = await fetch(url, {
          method: 'POST', credentials: 'include', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctrl.signal
        });
        if (!res.ok) return null;
        const text = await res.text();
        if (text.length > 3000000) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    } catch (e) { return null; } finally { clearTimeout(timer); }
  }

  const cleanExtractedUrl = (u) => String(u || '').replace(/[\\"'),;]+$/, '').trim();
  const unescapeEmbedText = (s) => decodeEntities(String(s || '').replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\\//g, '/'));

  function parseBunnyHtml(html) {
    if (typeof html !== 'string' || !html) return [];
    const text = unescapeEmbedText(html);
    const seen = new Set();
    const out = [];
    const push = (raw, extra = {}) => {
      const u = cleanExtractedUrl(raw);
      if (!httpUrl(u) || seen.has(u)) return;
      seen.add(u);
      const isBunnyCdn = /\.(?:b-cdn\.net|mediadelivery\.net)(?:\/|$)/i.test(u);
      out.push({ url: u, ...(isBunnyCdn ? { referer: 'https://iframe.mediadelivery.net/' } : {}), ...extra });
    };
    const hlsRe = /https?:\/\/[^\s"'<>\\]+\.m3u8(?:[^\s"'<>\\]*)/gi;
    const mp4Re = /https?:\/\/[^\s"'<>\\]+\/(?:play_\d+p|original)[^\s"'<>\\]*\.mp4(?:[^\s"'<>\\]*)/gi;
    const srcRe = /<source\b[^>]*\bsrc=["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/gi;
    const capRe = /https?:\/\/[^\s"'<>\\]+\/captions\/[^\s"'<>\\]+\.(?:vtt|srt)(?:[^\s"'<>\\]*)/gi;
    let m;
    while ((m = hlsRe.exec(text))) push(m[0], { type: 'application/x-mpegURL' });
    while ((m = mp4Re.exec(text))) push(m[0]);
    while ((m = srcRe.exec(text))) push(m[1], /\.m3u8(?:[?#]|$)/i.test(m[1]) ? { type: 'application/x-mpegURL' } : {});
    while ((m = capRe.exec(text))) push(m[0], { mediaKind: 'subtitle' });
    return out;
  }

  function parseLoomData(items) {
    const list = Array.isArray(items) ? items : [items];
    const seen = new Set();
    const out = [];
    const push = (raw) => {
      const u = cleanExtractedUrl(raw);
      if (!httpUrl(u) || seen.has(u)) return;
      seen.add(u);
      const item = { url: u };
      if (/\.m3u8(?:[?#]|$)/i.test(u)) item.type = 'application/x-mpegURL';
      else if (/\.(?:vtt|srt)(?:[?#]|$)/i.test(u)) item.mediaKind = 'subtitle';
      out.push(item);
    };
    for (const entry of list) {
      if (!entry) continue;
      if (typeof entry === 'object') {
        for (const k of ['url', 'transcoded_url', 'raw_url', 'cdn_url', 'captions_source_url']) {
          if (typeof entry[k] === 'string') push(unescapeEmbedText(entry[k]));
        }
      } else if (typeof entry === 'string') {
        const text = unescapeEmbedText(entry);
        const re = /https?:\/\/cdn\.loom\.com\/sessions\/[^\s"'<>\\]+\.(?:m3u8|mp4|vtt|srt)(?:[^\s"'<>\\]*)/gi;
        let m;
        while ((m = re.exec(text))) push(m[0]);
      }
    }
    return out;
  }

  const EXTRA_PROVIDERS = [
    {
      name: 'Cloudflare Stream',
      re: /^https?:\/\/(iframe\.videodelivery\.net|customer-[a-z0-9]+\.cloudflarestream\.com)\/([a-f0-9]{32})(?:\/iframe)?(?:[?#]|$)/i,
      run: async (m, url, ref) => {
        const host = m[1].toLowerCase() === 'iframe.videodelivery.net' ? 'videodelivery.net' : m[1];
        const manifest = `https://${host}/${m[2]}/manifest/video.m3u8`;
        const text = await getText(manifest, ref);
        return text && text.trimStart().startsWith('#EXTM3U') ? [{ url: manifest, type: 'application/x-mpegURL' }] : null;
      }
    },
    {
      name: 'Mux',
      re: /^https?:\/\/player\.mux\.com\/([A-Za-z0-9_-]{20,})(?:[?#]|$)/i,
      run: async (m, url, ref) => {
        const manifest = `https://stream.mux.com/${m[1]}.m3u8`;
        const text = await getText(manifest, ref);
        return text && text.trimStart().startsWith('#EXTM3U') ? [{ url: manifest, type: 'application/x-mpegURL' }] : null;
      }
    },
    {
      name: 'Bunny Stream',
      re: /^https?:\/\/(?:iframe|player)\.mediadelivery\.net\/(?:embed|play)\/(\d+)\/([a-f0-9-]{8,})/i,
      run: async (m, url, ref) => {
        let qs = '';
        try { qs = new URL(url).search || ''; } catch (e) {}
        const html = await getText(`https://iframe.mediadelivery.net/embed/${m[1]}/${m[2]}${qs}`, ref);
        const out = parseBunnyHtml(html);
        return out.length ? out : null;
      }
    },
    {
      name: 'PeerTube',
      re: /^https?:\/\/([^/]+)\/videos\/embed\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9]{22})(?:[?#]|$)/i,
      run: async (m, url, ref) => {
        const data = await getJson(`https://${m[1]}/api/v1/videos/${m[2]}`, ref);
        if (!data) return null;
        const out = [];
        (Array.isArray(data.streamingPlaylists) ? data.streamingPlaylists : []).forEach((pl) => {
          if (pl && pl.playlistUrl) out.push({ url: pl.playlistUrl, type: 'application/x-mpegURL' });
          (Array.isArray(pl && pl.files) ? pl.files : []).forEach((f) => f && f.fileUrl && out.push({ url: f.fileUrl }));
        });
        (Array.isArray(data.files) ? data.files : []).forEach((f) => f && f.fileUrl && out.push({ url: f.fileUrl }));
        return out.length ? out : null;
      }
    },
    {
      name: 'Loom',
      re: /^https?:\/\/(?:www\.)?loom\.com\/(?:embed|share)\/([a-f0-9]{32}|[\w-]{8,})/i,
      run: async (m, url, ref) => {
        const id = m[1];
        const loomRef = `https://www.loom.com/embed/${id}`;
        const [transcoded, raw] = await Promise.all([
          postJson(`https://www.loom.com/api/campaigns/sessions/${id}/transcoded-url`, loomRef),
          postJson(`https://www.loom.com/api/campaigns/sessions/${id}/raw-url`, loomRef)
        ]);
        const sources = [transcoded, raw];
        if (!parseLoomData(sources).length) {
          const html = await getText(loomRef, ref);
          if (html) sources.push(html);
        }
        const out = parseLoomData(sources);
        return out.length ? out : null;
      }
    },
    {
      name: 'Vidyard',
      re: /^https?:\/\/play\.vidyard\.com\/([\w-]{10,})(?:\.html)?(?:[?#]|$)/i,
      run: async (m, url, ref) => {
        const data = await getJson(`https://play.vidyard.com/player/${m[1]}.json`, ref);
        const chapters = data && data.payload && Array.isArray(data.payload.chapters) ? data.payload.chapters : [];
        const out = [];
        chapters.forEach((ch) => {
          const srcs = ch && ch.sources;
          if (!srcs || typeof srcs !== 'object') return;
          Object.values(srcs).forEach((list) => (Array.isArray(list) ? list : []).forEach((s) => s && s.url && out.push({ url: s.url, type: s.type })));
        });
        return out.length ? out : null;
      }
    }
  ];

  const resolvedExtra = new Map();
  async function resolveExtraEmbed(tabId, url) {
    await restoreTabLinks(tabId);
    const entry = entryFor(tabId, url);
    if (!entry || !entry.addon || !entry.addon.embed) return { error: 'not an embed listed in this tab' };
    let hit = null;
    for (const p of EXTRA_PROVIDERS) { const m = p.re.exec(entry.url); if (m) { hit = { p, m }; break; } }
    if (!hit) return { error: 'not resolvable' };
    const rkey = `${tabId}|${pageKey(tabPageUrls.get(tabId) || '')}|${hit.p.name}|${hit.m.slice(1).join('/')}`;
    if (resolvedExtra.has(rkey)) return { found: resolvedExtra.get(rkey), added: 0, already: true };
    const referer = entry.referer || tabPageUrls.get(tabId) || '';
    const found = await hit.p.run(hit.m, entry.url, referer);
    if (!found) return { error: `${hit.p.name} did not answer` };
    resolvedExtra.set(rkey, found.length);
    if (resolvedExtra.size > 200) resolvedExtra.delete(resolvedExtra.keys().next().value);
    let added = 0;
    for (const f of found.slice(0, 60)) {
      const u = f && httpUrl(f.url);
      if (!u) continue;
      const label = { resolvedFrom: hit.p.name };
      if (/mpegurl|^hls$/i.test(f.type || '') && !MANIFEST_EXT.test(u)) label.manifest = 'hls';
      if (f.mediaKind === 'subtitle' || SUB_EXT_RE.test(u)) label.mediaKind = 'subtitle';
      if (await addNew(tabId, u, '', 'resolved', label, { referer: f.referer || referer })) added++;
    }
    return { found: found.length, added: added };
  }

  // ---- Incoming findings from addon9-content.js
  const handlers = {
    decrypted: async (tabId, item, frameUrl) => {
      for (const f of (Array.isArray(item.urls) ? item.urls : []).slice(0, 60)) {
        if (f && f.url) await addNew(tabId, f.url, frameUrl, 'decrypted', { decryptedVia: clip(f.via || item.via, 20) });
      }
    },
    workerMsg: async (tabId, item, frameUrl) => {
      for (const f of (Array.isArray(item.urls) ? item.urls : []).slice(0, 60)) {
        if (f && f.url) await addNew(tabId, f.url, frameUrl, 'workerMsg', { workerVia: clip(f.via, 20) || 'worker' });
      }
    },
    memHls: async (tabId, item, frameUrl) => addMemHls(tabId, item, frameUrl),
    memDash: async (tabId, item, frameUrl) => addMemDash(tabId, item, frameUrl),
    sniff: async (tabId, item, frameUrl) => {
      const url = httpUrl(item.url);
      if (!url) return;
      if (item.isSegment) { await noteDisguisedSegment(tabId, url, frameUrl); return; }
      const label = { sniffVia: clip(item.via, 20) || 'magic' };
      if (item.manifest === 'hls' || item.manifest === 'dash') label.manifest = item.manifest;
      else if (item.mediaKind === 'audio') label.mediaKind = 'audio';
      await addNew(tabId, url, frameUrl, 'sniff', label);
    },
    shadow: async (tabId, item, frameUrl) => {
      for (const i of (Array.isArray(item.items) ? item.items : []).slice(0, 100)) {
        if (!i || !i.url) continue;
        const label = {};
        if (i.kind === 'audio' || i.kind === 'subtitle') label.mediaKind = i.kind;
        await addNew(tabId, i.url, frameUrl, 'shadow', label);
      }
    },
    player: async (tabId, item, frameUrl) => {
      for (const i of (Array.isArray(item.items) ? item.items : []).slice(0, 100)) {
        if (!i || !i.url) continue;
        const label = {};
        if (/mpegurl|hls/i.test(i.kind || '') && !MANIFEST_EXT.test(i.url)) label.manifest = 'hls';
        else if (/dash|mpd/i.test(i.kind || '') && !MANIFEST_EXT.test(i.url)) label.manifest = 'dash';
        else if (i.kind === 'subtitle') label.mediaKind = 'subtitle';
        await addNew(tabId, i.url, frameUrl, 'player', label);
      }
    },
    blobBuf: async (tabId, item, frameUrl) => {
      await addNew(tabId, item.url, frameUrl, 'blob', item.kind === 'audio' ? { mediaKind: 'audio' } : {});
    },
    mediaApi: async (tabId, item, frameUrl) => {
      await addNew(tabId, item.url, frameUrl, 'mediaApi', item.kind === 'audio' ? { mediaKind: 'audio' } : {});
    },
    perf: async (tabId, item, frameUrl) => {
      for (const u of (Array.isArray(item.urls) ? item.urls : []).slice(0, 150)) {
        const label = SUB_EXT_RE.test(u) || JSON3_RE.test(u) ? { mediaKind: 'subtitle' } : {};
        await addNew(tabId, u, frameUrl, 'perf', label);
      }
    },
    cache: async (tabId, item, frameUrl) => {
      for (const u of (Array.isArray(item.urls) ? item.urls : []).slice(0, 150)) {
        const label = SUB_EXT_RE.test(u) || JSON3_RE.test(u) ? { mediaKind: 'subtitle' } : {};
        await addNew(tabId, u, frameUrl, 'cache', label);
      }
    },
    markup: async (tabId, item, frameUrl) => {
      const label = { markupVia: clip(item.via, 20) || 'markup' };
      if (item.mediaKind === 'audio' || item.mediaKind === 'subtitle') label.mediaKind = item.mediaKind;
      await addNew(tabId, item.url, frameUrl, 'markup', label);
    },
    embed: async (tabId, item, frameUrl) => {
      const provider = clip(item.provider, 30).replace(/[^\w .-]/g, '');
      if (!provider) return;
      await addNew(tabId, item.url, frameUrl, 'embed', { embed: provider, embedVia: clip(item.via, 20) });
    }
  };

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || typeof request.action !== 'string') return false;
    const fromTab = sender && sender.tab ? sender.tab.id : -1;
    const fromExtension = sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(`chrome-extension://${chrome.runtime.id}/`);

    if (request.action === 'addon9Detect') {
      if (fromTab >= 0 && Array.isArray(request.items)) {
        const frameUrl = httpUrl(request.frameUrl) || (sender.tab && sender.tab.url) || '';
        request.items.slice(0, 150).reduce((chain, item) => chain.then(() => {
          const handler = item && handlers[item.module];
          return handler ? handler(fromTab, item, frameUrl).catch(() => {}) : null;
        }), Promise.resolve());
      }
      sendResponse({ ok: true });
      return false;
    }

    if (request.action === 'clearLinks' && fromExtension && Number.isInteger(request.tabId)) {
      dropX9(request.tabId);
      return false;
    }

    if (!fromExtension) return false;

    if (request.action === 'x9Info' && Number.isInteger(request.tabId)) {
      loadX9(request.tabId).then((m) => {
        const redirects = {};
        (Array.isArray(request.urls) ? request.urls.slice(0, 1000) : []).forEach((u) => {
          const k = keyOf(u);
          const r = k && m.get(k);
          if (r) redirects[u] = r;
        });
        sendResponse({ redirects: redirects });
      }).catch(() => sendResponse({ redirects: {} }));
      return true;
    }

    if (request.action === 'x9Resolve' && Number.isInteger(request.tabId) && typeof request.url === 'string') {
      resolveExtraEmbed(request.tabId, request.url).then((res) => sendResponse(res)).catch(() => sendResponse({ error: 'failed' }));
      return true;
    }

    return false;
  });

  self.__VLE_X9_WORKER__ = Object.freeze({ detectMagic, decodeEntities, parseBunnyHtml, parseLoomData });
})();
