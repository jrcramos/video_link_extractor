// addon9-page.js - Add-on detection modules 27-30 in the page (MAIN world), loaded after addon7-page.js.
// Strictly additive: every hook calls straight through to the function it wraps and returns its result untouched;
// any error in here is swallowed.
//   Module 27: decrypted / obfuscated configs (JSON.parse, TextDecoder.prototype.decode, window.atob),
//              plus in-memory DASH (<MPD>) and base64-encoded manifests
//   Module 28: binary magic-byte & disguised-playlist sniffing on fetch / XHR (image/*, text/css, large octet-stream,
//              including spoofed-image-header MPEG-TS segments)
//   Module 29: outbound Worker.prototype.postMessage sniffing (media URLs & in-memory manifests sent into workers)
//   Module 30: closed Shadow DOM (attachShadow({ mode: 'closed' })), new Blob([arrayBuffer]), detached new Audio(),
//              and extra player APIs (Shaka UI, Plyr, Vidstack, Artplayer)
(function () {
  if (window.__VLE_ADDON9_PAGE__) return;
  window.__VLE_ADDON9_PAGE__ = true;
  const dec = window.__VLE_DECODE__;

  // ---- channel to addon9-content.js (document_idle): findings queue until it announces readiness
  let ready = false;
  const queue = [];
  const post = (payload) => window.postMessage({ type: '__VLE_ADDON9__', payload: payload }, '*');
  const emit = (payload) => {
    try {
      if (ready) post(payload);
      else if (queue.length < 300) queue.push(payload);
    } catch (e) {}
  };
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === '__VLE_ADDON9_READY__' && !ready) {
      ready = true;
      queue.splice(0).forEach((p) => { try { post(p); } catch (e) {} });
    } else if (event.data.type === '__VLE_ADDON9_SCAN__') {
      try { scanAllClosedRoots(); } catch (e) {}
      try { probeExtraPlayers(); } catch (e) {}
    }
  });

  // Capture browser built-ins before any page script can overwrite them
  const TextDecoderOf = window.TextDecoder;
  const origDecode = TextDecoderOf && TextDecoderOf.prototype ? TextDecoderOf.prototype.decode : null;
  const origAtob = typeof window.atob === 'function' ? window.atob.bind(window) : null;
  const ProxyOf = window.Proxy;
  const ReflectOf = window.Reflect;
  const hasOwn = Object.prototype.hasOwnProperty;

  const MAX_TEXT = 2000000;
  const MAX_SENT_URLS = 250;
  const MAX_SENT_MANIFESTS = 150;
  const MAX_NODES = 15000;
  const isWeb = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const isLocal = (u) => typeof u === 'string' && /^(?:blob|data):/i.test(u);
  const baseUrl = () => { try { return document.baseURI || location.href; } catch (e) { return ''; } };

  let busy = false; // re-entrancy guard for our own hooks
  const decodeBytes = (u8) => {
    if (!origDecode || !TextDecoderOf) return '';
    const prev = busy;
    busy = true;
    try { return origDecode.call(new TextDecoderOf(), u8); } catch (e) { return ''; } finally { busy = prev; }
  };
  const safeAtob = (s) => {
    if (!origAtob) return '';
    const prev = busy;
    busy = true;
    try { return origAtob(String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '')); } catch (e) { return ''; } finally { busy = prev; }
  };

  const hash = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return `${s.length}:${h >>> 0}`;
  };

  const startsHls = (t) => t.slice(0, 64).replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U');
  const isHls = (t) => typeof t === 'string' && t.length > 20 && t.length <= MAX_TEXT && startsHls(t);
  const startsDash = (t) => {
    const head = t.slice(0, 512).replace(/^\uFEFF/, '').trimStart();
    if (!head || head.charCodeAt(0) !== 60) return false;
    return /^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w-]+:)?MPD[\s>]/i.test(head);
  };
  const isDash = (t) => typeof t === 'string' && t.length > 40 && t.length <= MAX_TEXT && startsDash(t);

  // Raw byte check before any UTF-8 decoding: returns first non-BOM, non-whitespace ASCII byte (0 if none)
  const firstNonSpaceByte = (u8) => {
    let i = 0;
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) i = 3;
    while (i < u8.length && i < 64) {
      const b = u8[i];
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) { i++; continue; }
      return b;
    }
    return 0;
  };

  // =============================================================================================
  // Binary / disguised-playlist magic-byte detector (shared by Module 28)
  // =============================================================================================
  const fourcc = (u8, i) => String.fromCharCode(u8[i], u8[i + 1], u8[i + 2], u8[i + 3]);
  function detectMagic(u8) {
    if (!u8 || u8.length < 12) return null;
    const first = firstNonSpaceByte(u8);
    if (first === 0x23 || first === 0x3c) { // '#' or '<'
      const text = decodeBytes(u8.subarray(0, Math.min(512, u8.length)));
      if (startsHls(text)) return { kind: 'hls', manifest: 'hls' };
      if (startsDash(text)) return { kind: 'dash', manifest: 'dash' };
    }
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
    // MPEG-TS sync byte 0x47 at 188-byte intervals (tolerates up to 64 bytes of spoofed PNG/GIF/JPEG prefix)
    const maxOff = Math.min(64, u8.length - 377);
    for (let k = 0; k <= maxOff; k++) {
      if (u8[k] === 0x47 && u8[k + 188] === 0x47 && u8[k + 376] === 0x47) return { kind: 'ts', isSegment: true, offset: k };
    }
    return null;
  }

  // =============================================================================================
  // Module 27: decrypted / obfuscated configs + in-memory DASH (<MPD>) & base64 manifests
  // =============================================================================================
  const sentUrls = new Set();
  const sentHls = new Set();
  const sentDash = new Set();
  const fromWebDash = new Set();
  const B64_MANIFEST_RE = /(?:I0VYVE0zVQ|PD94bWw|PE1QRA)[A-Za-z0-9+/_-]{24,}={0,2}/g;

  function noteWebDash(text) {
    if (!isDash(text)) return;
    if (fromWebDash.size > 2000) fromWebDash.clear();
    fromWebDash.add(hash(text));
    const trimmed = text.trimStart();
    if (trimmed !== text) fromWebDash.add(hash(trimmed));
  }

  function reportMemHls(raw, via, base) {
    if (sentHls.size >= MAX_SENT_MANIFESTS || !isHls(raw)) return;
    const text = raw.trimStart();
    const h = hash(text);
    if (sentHls.has(h)) return;
    sentHls.add(h);
    emit({ module: 'memHls', via: via, text: text, base: isWeb(base) ? base : '' });
  }

  function reportMemDash(raw, via, base) {
    if (sentDash.size >= MAX_SENT_MANIFESTS || !isDash(raw)) return;
    const text = raw.trimStart();
    const h = hash(text);
    const hRaw = text === raw ? h : hash(raw);
    if (sentDash.has(h)) return;
    setTimeout(() => {
      if (sentDash.has(h) || fromWebDash.has(h) || fromWebDash.has(hRaw) || sentDash.size >= MAX_SENT_MANIFESTS) return;
      sentDash.add(h);
      emit({ module: 'memDash', via: via, text: text, base: isWeb(base) ? base : '' });
    }, 500);
  }

  function emitUrls(module, via, list) {
    if (!list || !list.length || sentUrls.size >= MAX_SENT_URLS) return;
    const fresh = [];
    for (const f of list) {
      const u = typeof f === 'string' ? f : (f && f.url);
      if (!isWeb(u) || sentUrls.has(u)) continue;
      sentUrls.add(u);
      fresh.push({ url: u.slice(0, 4000), via: (typeof f === 'object' && f.via) || via });
      if (fresh.length >= 60 || sentUrls.size >= MAX_SENT_URLS) break;
    }
    if (fresh.length) emit({ module: module, via: via, urls: fresh });
  }

  function scanB64Manifests(text, via, base) {
    if (text.indexOf('I0VYVE0zVQ') === -1 && text.indexOf('PE1QRA') === -1 && text.indexOf('PD94bWw') === -1) return;
    B64_MANIFEST_RE.lastIndex = 0;
    let m;
    let count = 0;
    while ((m = B64_MANIFEST_RE.exec(text)) !== null && count++ < 15) {
      if (m[0].length > MAX_TEXT * 1.5) continue;
      const decoded = safeAtob(m[0]);
      if (isHls(decoded)) reportMemHls(decoded, 'base64', base);
      else if (isDash(decoded)) reportMemDash(decoded, 'base64', base);
    }
  }

  function scanDecodedText(text, via, base, moduleName) {
    if (typeof text !== 'string' || text.length < 12 || text.length > MAX_TEXT) return;
    if (isHls(text)) { reportMemHls(text, via, base); return; }
    if (isDash(text)) { reportMemDash(text, via, base); return; }
    scanB64Manifests(text, via, base);
    if (dec && dec.mayHaveMedia(text)) {
      const found = dec.extract(text, base || baseUrl(), { exclude: false, via: via });
      emitUrls(moduleName || 'decrypted', via, found);
    }
  }

  // Walk parsed JSON for embedded <MPD> XML strings (e.g. Facebook / Instagram dash_manifest) and base64 manifests
  function walkDashAndB64(value, via, base) {
    if (!value || typeof value !== 'object') return;
    const stack = [value];
    let seen = 0;
    while (stack.length && seen < MAX_NODES) {
      const v = stack.pop();
      seen++;
      if (typeof v === 'string') {
        if (v.length <= 40 || v.length > MAX_TEXT) continue;
        const c = v.charCodeAt(0);
        if (c === 60 || c === 0xfeff || (c > 0 && c <= 32)) {
          if (isDash(v)) reportMemDash(v, via, base);
        } else if (c === 73 || c === 80) { // 'I' (I0VYVE0zVQ) or 'P' (PE1QRA / PD94bWw)
          if (v.startsWith('I0VYVE0zVQ') || v.startsWith('PE1QRA') || v.startsWith('PD94bWw')) {
            const d = safeAtob(v);
            if (isHls(d)) reportMemHls(d, 'base64', base);
            else if (isDash(d)) reportMemDash(d, 'base64', base);
          }
        }
      } else if (v && typeof v === 'object') {
        if (Array.isArray(v)) { for (let i = 0; i < v.length && i < MAX_NODES; i++) stack.push(v[i]); }
        else { for (const k in v) { if (hasOwn.call(v, k)) { try { stack.push(v[k]); } catch (e) {} } } }
      }
    }
  }

  // 1. JSON.parse: catches AES/XOR/WASM-decrypted configs that never came over fetch/XHR in plaintext, plus in-memory DASH
  try {
    const previousParse = JSON.parse;
    JSON.parse = function (text) {
      const result = previousParse.apply(this, arguments);
      if (!busy && typeof text === 'string' && text.length >= 16 && text.length <= MAX_TEXT) {
        const prev = busy;
        busy = true;
        try {
          const hasDash = text.indexOf('<MPD') !== -1 || text.indexOf('\\u003cMPD') !== -1 || text.indexOf('\\u003CMPD') !== -1;
          const hasB64M = text.indexOf('I0VYVE0zVQ') !== -1 || text.indexOf('PE1QRA') !== -1 || text.indexOf('PD94bWw') !== -1;
          if (hasDash || hasB64M) walkDashAndB64(result, 'json', '');
          if (dec && dec.mayHaveMedia(text)) {
            const found = dec.extract(text, baseUrl(), { exclude: false, via: 'json' });
            emitUrls('decrypted', 'json', found);
          }
        } catch (e) {} finally { busy = prev; }
      }
      return result;
    };
  } catch (e) {}

  // 2. Response.prototype.json: catches in-memory DASH (<MPD>) and base64 manifests inside fetch().then(r => r.json())
  try {
    const R = window.Response && window.Response.prototype;
    if (R && typeof R.json === 'function') {
      const previousJson = R.json;
      R.json = function () {
        const p = previousJson.apply(this, arguments);
        try {
          const base = this.url;
          p.then((obj) => {
            if (busy) return;
            const prev = busy;
            busy = true;
            try { walkDashAndB64(obj, 'json', base); } catch (e) {} finally { busy = prev; }
          }, () => {});
        } catch (e) {}
        return p;
      };
    }
  } catch (e) {}

  // 3. TextDecoder.prototype.decode: catches decrypted Uint8Array payloads (WebCrypto / WASM / XOR)
  // Skips { stream: true } calls so streaming readers (including the extension's own) pay near-zero overhead.
  try {
    if (TextDecoderOf && TextDecoderOf.prototype && typeof origDecode === 'function') {
      TextDecoderOf.prototype.decode = function (input, options) {
        const out = origDecode.apply(this, arguments);
        if (!busy && !(options && options.stream) && typeof out === 'string' && out.length >= 16 && out.length <= MAX_TEXT) {
          const prev = busy;
          busy = true;
          try { scanDecodedText(out, 'decoder', '', 'decrypted'); } catch (e) {} finally { busy = prev; }
        }
        return out;
      };
    }
  } catch (e) {}

  // 4. window.atob: catches base64-decoded URLs, configs, and manifests
  try {
    if (origAtob) {
      window.atob = function (str) {
        const out = origAtob(str);
        if (!busy && typeof out === 'string' && out.length >= 12 && out.length <= MAX_TEXT) {
          const prev = busy;
          busy = true;
          try { scanDecodedText(out, 'atob', '', 'decrypted'); } catch (e) {} finally { busy = prev; }
        }
        return out;
      };
    }
  } catch (e) {}

  // =============================================================================================
  // Module 28: disguised media & playlist sniffing on fetch / XHR, plus blob:/data: in-memory DASH
  // =============================================================================================
  const KNOWN_MEDIA_URL = /\.(?:m3u8|m3u|mpd|mp4|webm|mkv|mov|avi|flv|m4v|ogv|wmv|3gp|f4v|mpg|mpeg|asf|mp3|aac|flac|wav|ogg|opus|m4a|wma|weba|vtt|srt|ttml|dfxp|sub|ass|ssa|ts|m4s|mp2t|seg|m4f)(?:[?#]|$)/i;
  const DISGUISED_TYPE = /^(?:image\/|text\/css\b|(?:application|text)\/javascript\b|application\/x-javascript\b)/;
  const BINARY_TYPE = /^(?:|application\/octet-stream|binary\/octet-stream|application\/binary|application\/force-download|application\/download)$/;
  const DASH_URL = /\.mpd(?:[?#]|$)/i;
  const PEEK_BIN_BYTES = 512;
  const MIN_OCTET_SIZE = 32768; // avoids tiny test stubs while catching real media files
  const sniffSent = new Set();

  function reportSniff(url, magic, via) {
    if (!magic || !isWeb(url) || sniffSent.has(url) || sniffSent.size >= 300) return;
    sniffSent.add(url);
    emit({
      module: 'sniff', url: url.slice(0, 4000), kind: magic.kind, manifest: magic.manifest || '',
      mediaKind: magic.mediaKind || '', isSegment: !!magic.isSegment, via: via
    });
  }

  // Stream-read at most maxBytes of a cloned Response without ever buffering a whole file
  async function readHead(copy, maxBytes) {
    const body = copy.body;
    if (!body || typeof body.getReader !== 'function') return new Uint8Array(0);
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength) {
          const take = value.byteLength > maxBytes - total ? value.subarray(0, maxBytes - total) : value;
          chunks.push(take);
          total += take.byteLength;
        }
      }
    } finally {
      try { reader.cancel().catch(() => {}); } catch (e) {}
    }
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.byteLength; }
    return out;
  }

  // Read a blob:/data: Response ONLY if its very first non-whitespace raw byte is '<' (0x3c) -> zero decoding on video blobs
  async function readLocalDash(copy) {
    const body = copy.body;
    if (!body || typeof body.getReader !== 'function') return '';
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    let checked = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;
        if (!checked) {
          checked = true;
          if (firstNonSpaceByte(value) !== 0x3c) return ''; // not XML: stop immediately without decoding
        }
        total += value.byteLength;
        if (total > MAX_TEXT) return '';
        chunks.push(value);
      }
    } finally {
      try { reader.cancel().catch(() => {}); } catch (e) {}
    }
    if (!total) return '';
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.byteLength; }
    const text = decodeBytes(out);
    return isDash(text) ? text : '';
  }

  if (typeof window.fetch === 'function') {
    const previousFetch = window.fetch;
    window.fetch = function (input) {
      const p = previousFetch.apply(this, arguments);
      try {
        const reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
        p.then((res) => {
          try {
            if (!res || res.type === 'opaque' || res.bodyUsed || typeof res.clone !== 'function' || !res.headers) return;
            if (!res.ok && res.status !== 0 && res.status !== 206) return;
            const ct = String(res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
            if (isLocal(reqUrl)) {
              readLocalDash(res.clone()).then((t) => { if (t) reportMemDash(t, /^data:/i.test(reqUrl) ? 'data' : 'blob', ''); }, () => {});
              return;
            }
            const url = res.url || reqUrl;
            if (!isWeb(url)) return;
            if (DASH_URL.test(url) || ct.indexOf('dash+xml') !== -1) {
              readLocalDash(res.clone()).then((t) => { if (t) noteWebDash(t); }, () => {});
              return;
            }
            if (KNOWN_MEDIA_URL.test(url) || sniffSent.has(url)) return;
            const disguised = DISGUISED_TYPE.test(ct);
            const clen = Number(res.headers.get('content-length') || 0);
            const binaryBig = BINARY_TYPE.test(ct) && clen >= MIN_OCTET_SIZE;
            if (!disguised && !binaryBig) return;
            readHead(res.clone(), PEEK_BIN_BYTES).then((head) => {
              const magic = detectMagic(head);
              if (!magic) return;
              // For generic octet-stream, require container or TS sync (not random text)
              reportSniff(url, magic, disguised ? 'disguised' : 'binary');
            }, () => {});
          } catch (e) {}
        }, () => {});
      } catch (e) {}
      return p;
    };
  }

  if (window.XMLHttpRequest && XMLHttpRequest.prototype && typeof XMLHttpRequest.prototype.send === 'function') {
    const previousSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      try {
        this.addEventListener('load', function () {
          try {
            if (this.status !== 0 && (this.status < 200 || this.status >= 300)) return;
            const url = this.responseURL || '';
            const rt = this.responseType;
            const ct = String(this.getResponseHeader('content-type') || '').toLowerCase().split(';')[0].trim();
            if (isLocal(url)) {
              if ((rt === '' || rt === 'text') && typeof this.responseText === 'string' && isDash(this.responseText)) {
                reportMemDash(this.responseText, /^data:/i.test(url) ? 'data' : 'blob', '');
              } else if (rt === 'arraybuffer' && this.response && this.response.byteLength <= MAX_TEXT) {
                const u8 = new Uint8Array(this.response);
                if (firstNonSpaceByte(u8) === 0x3c) { const t = decodeBytes(u8); if (isDash(t)) reportMemDash(t, /^data:/i.test(url) ? 'data' : 'blob', ''); }
              }
              return;
            }
            if (!isWeb(url)) return;
            if ((DASH_URL.test(url) || ct.indexOf('dash+xml') !== -1) && (rt === '' || rt === 'text') && typeof this.responseText === 'string') {
              noteWebDash(this.responseText);
              return;
            }
            if (rt === 'json' && this.response) {
              const prev = busy; busy = true;
              try { walkDashAndB64(this.response, 'json', url); } finally { busy = prev; }
              return;
            }
            if (KNOWN_MEDIA_URL.test(url) || sniffSent.has(url)) return;
            const disguised = DISGUISED_TYPE.test(ct);
            if (!disguised && !BINARY_TYPE.test(ct)) return;
            if (rt === 'arraybuffer' && this.response) {
              if (!disguised && this.response.byteLength < MIN_OCTET_SIZE) return;
              const magic = detectMagic(new Uint8Array(this.response, 0, Math.min(PEEK_BIN_BYTES, this.response.byteLength)));
              if (magic) reportSniff(url, magic, disguised ? 'disguised' : 'binary');
            } else if ((rt === '' || rt === 'text') && disguised && typeof this.responseText === 'string') {
              const head = this.responseText.slice(0, PEEK_BIN_BYTES);
              if (startsHls(head)) reportSniff(url, { kind: 'hls', manifest: 'hls' }, 'disguised');
              else if (startsDash(head)) reportSniff(url, { kind: 'dash', manifest: 'dash' }, 'disguised');
            }
          } catch (e) {}
        });
      } catch (e) {}
      return previousSend.apply(this, arguments);
    };
  }

  // <video> / <audio> with a data:application/dash+xml source
  const DATA_DASH = /^data:application\/dash\+xml(;[^,]*)?,/i;
  try {
    window.addEventListener('loadstart', (event) => {
      try {
        const el = event.target;
        const src = el && (el.currentSrc || el.src);
        if (typeof src !== 'string' || src.length > MAX_TEXT * 2) return;
        const m = DATA_DASH.exec(src);
        if (!m) return;
        const body = src.slice(m[0].length);
        const text = /;base64/i.test(m[1] || '') ? safeAtob(body) : decodeURIComponent(body);
        if (isDash(text)) reportMemDash(text, 'data', '');
      } catch (e) {}
    }, true);
  } catch (e) {}

  // =============================================================================================
  // Module 29: outbound Worker.prototype.postMessage sniffing
  // =============================================================================================
  function collectStrings(root) {
    const out = [];
    const stack = [[root, 0]];
    const seen = new WeakSet();
    let nodes = 0;
    while (stack.length && nodes < 300) {
      const [x, depth] = stack.pop();
      nodes++;
      if (typeof x === 'string') {
        if (x.length >= 10 && x.length <= MAX_TEXT) out.push(x);
        continue;
      }
      if (!x || typeof x !== 'object' || depth > 5 || seen.has(x)) continue;
      if (x instanceof ArrayBuffer || ArrayBuffer.isView(x) || (typeof Blob === 'function' && x instanceof Blob)) continue;
      if (typeof x.type === 'string' && x.type.startsWith('__VLE_')) continue;
      seen.add(x);
      try {
        if (Array.isArray(x)) {
          for (let i = 0, n = Math.min(x.length, 150); i < n; i++) stack.push([x[i], depth + 1]);
        } else {
          let n = 0;
          for (const k in x) {
            if (!hasOwn.call(x, k)) continue;
            if (++n > 150) break;
            stack.push([x[k], depth + 1]);
          }
        }
      } catch (e) {}
    }
    return out;
  }

  try {
    if (window.Worker && Worker.prototype && typeof Worker.prototype.postMessage === 'function') {
      const prevPost = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message) {
        if (!busy && message !== null && message !== undefined) {
          const prev = busy;
          busy = true;
          try {
            const strs = collectStrings(message);
            if (strs.length) {
              for (const s of strs) {
                if (isHls(s)) reportMemHls(s, 'worker', '');
                else if (isDash(s)) reportMemDash(s, 'worker', '');
              }
              const joined = strs.join('\n');
              if (dec && dec.mayHaveMedia(joined)) {
                emitUrls('workerMsg', 'worker', dec.extract(joined, baseUrl(), { exclude: false, via: 'worker' }));
              }
            }
          } catch (e) {} finally { busy = prev; }
        }
        return prevPost.apply(this, arguments);
      };
    }
  } catch (e) {}

  // =============================================================================================
  // Module 30: Closed Shadow DOM, new Blob([arrayBuffer]), detached new Audio(), extra players
  // =============================================================================================
  const closedRoots = new Set(); // WeakRef<ShadowRoot>
  const closedSent = new Set();

  function absHttp(raw) {
    try {
      if (typeof raw !== 'string' || !raw.trim()) return '';
      const u = new URL(raw.trim(), baseUrl());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      u.hash = '';
      return u.href;
    } catch (e) { return ''; }
  }

  function scanClosedRoot(root) {
    if (!root || closedSent.size >= 200) return;
    const found = [];
    const take = (raw, kind) => {
      const u = absHttp(raw);
      if (!u || closedSent.has(u) || closedSent.size >= 200) return;
      closedSent.add(u);
      found.push({ url: u.slice(0, 4000), kind: kind || '' });
    };
    try {
      root.querySelectorAll('video, audio').forEach((el) => {
        const k = el.tagName === 'AUDIO' ? 'audio' : 'video';
        take(el.currentSrc || el.src || el.getAttribute('src'), k);
        el.querySelectorAll('source, track').forEach((s) => take(s.src || s.getAttribute('src'), s.tagName === 'TRACK' ? 'subtitle' : k));
      });
      root.querySelectorAll('source[src], track[src]').forEach((s) => take(s.src || s.getAttribute('src'), s.tagName === 'TRACK' ? 'subtitle' : ''));
      root.querySelectorAll('iframe').forEach((f) => {
        ['src', 'data-src', 'data-lazy-src', 'data-litespeed-src', 'data-original', 'data-iframe-src', 'data-embed'].forEach((a) => {
          const v = f.getAttribute(a);
          if (v) take(v, 'iframe');
        });
      });
      root.querySelectorAll('a[href]').forEach((a) => {
        const h = a.getAttribute('href');
        if (h && dec && dec.mayHaveMedia(h)) take(h, '');
      });
      root.querySelectorAll('*').forEach((el) => {
        if (el.shadowRoot) scanClosedRoot(el.shadowRoot);
      });
    } catch (e) {}
    if (found.length) emit({ module: 'shadow', items: found });
  }

  function scanAllClosedRoots() {
    for (const ref of Array.from(closedRoots)) {
      const r = ref.deref();
      if (!r || (r.host && !r.host.isConnected)) { closedRoots.delete(ref); continue; }
      scanClosedRoot(r);
    }
  }

  try {
    if (window.Element && Element.prototype && typeof Element.prototype.attachShadow === 'function' && typeof WeakRef === 'function') {
      const prevAttach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (init) {
        const root = prevAttach.apply(this, arguments);
        try {
          if (init && init.mode === 'closed' && root && closedRoots.size < 200) {
            closedRoots.add(new WeakRef(root));
            let t = null;
            const schedule = () => { if (!t) t = setTimeout(() => { t = null; scanClosedRoot(root); }, 300); };
            schedule();
            try { new MutationObserver(schedule).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href', 'data-src'] }); } catch (e) {}
          }
        } catch (e) {}
        return root;
      };
    }
  } catch (e) {}

  // new Blob([arrayBufferFromFetch]) -> URL.createObjectURL(blob)
  const bufOrigin = new WeakMap();
  const blobOrigin = new WeakMap();
  const blobUrls = new Map();
  try {
    if (window.Response && Response.prototype && typeof Response.prototype.arrayBuffer === 'function') {
      const prevAb = Response.prototype.arrayBuffer;
      Response.prototype.arrayBuffer = function () {
        const p = prevAb.apply(this, arguments);
        let url = '';
        try { url = this.url; } catch (e) {}
        if (isWeb(url)) p.then((buf) => { try { if (buf instanceof ArrayBuffer) bufOrigin.set(buf, url); } catch (e) {} }, () => {});
        return p;
      };
    }
    if (typeof window.Blob === 'function' && typeof ProxyOf === 'function') {
      const OrigBlob = window.Blob;
      const desc = Object.getOwnPropertyDescriptor(window, 'Blob');
      if (desc && 'value' in desc && (desc.writable || desc.configurable)) {
        const wrappedBlob = new ProxyOf(OrigBlob, {
          construct(target, args, newTarget) {
            const b = ReflectOf.construct(target, args, newTarget);
            try {
              const parts = args[0];
              if (Array.isArray(parts) && parts.length > 0 && parts.length <= 500) {
                let common = '';
                for (let i = 0; i < parts.length; i++) {
                  const part = parts[i];
                  const ab = part instanceof ArrayBuffer ? part : (part && part.buffer instanceof ArrayBuffer ? part.buffer : null);
                  const orig = ab ? bufOrigin.get(ab) : '';
                  if (!orig || (common && common !== orig)) { common = ''; break; }
                  common = orig;
                }
                if (common) blobOrigin.set(b, common);
              }
            } catch (e) {}
            return b;
          }
        });
        if (desc.writable) window.Blob = wrappedBlob;
        else Object.defineProperty(window, 'Blob', { ...desc, value: wrappedBlob });
      }
    }
    if (window.URL && typeof URL.createObjectURL === 'function') {
      const prevCreate = URL.createObjectURL;
      URL.createObjectURL = function (obj) {
        const out = prevCreate.apply(this, arguments);
        try {
          const orig = obj && blobOrigin.get(obj);
          if (orig && typeof out === 'string') {
            if (blobUrls.size > 200) blobUrls.delete(blobUrls.keys().next().value);
            blobUrls.set(out, { url: orig, type: String(obj.type || '') });
            if (/^(?:video|audio)\//i.test(obj.type || '')) emit({ module: 'blobBuf', url: orig.slice(0, 4000), kind: /^audio\//i.test(obj.type) ? 'audio' : 'video' });
          }
        } catch (e) {}
        return out;
      };
    }
    document.addEventListener('loadstart', (e) => {
      try {
        const el = e.target;
        const src = el && (el.currentSrc || el.src);
        const hit = src && blobUrls.get(src);
        if (hit) emit({ module: 'blobBuf', url: hit.url.slice(0, 4000), kind: /^audio\//i.test(hit.type) || el.tagName === 'AUDIO' ? 'audio' : 'video' });
      } catch (e2) {}
    }, true);
  } catch (e) {}

  // Detached new Audio(url)
  try {
    if (typeof window.Audio === 'function' && typeof ProxyOf === 'function') {
      const OrigAudio = window.Audio;
      const desc = Object.getOwnPropertyDescriptor(window, 'Audio');
      if (desc && 'value' in desc && (desc.writable || desc.configurable)) {
        const wrappedAudio = new ProxyOf(OrigAudio, {
          construct(target, args, newTarget) {
            const a = ReflectOf.construct(target, args, newTarget);
            try {
              const u = absHttp(args[0]);
              if (u) emit({ module: 'mediaApi', url: u.slice(0, 4000), kind: 'audio' });
            } catch (e) {}
            return a;
          }
        });
        if (desc.writable) window.Audio = wrappedAudio;
        else Object.defineProperty(window, 'Audio', { ...desc, value: wrappedAudio });
      }
    }
  } catch (e) {}

  // Extra player APIs (on popup scan): Shaka UI, Plyr, Vidstack, Artplayer
  const playerSent = new Set();
  function probeExtraPlayers() {
    const items = [];
    const add = (raw, kind) => {
      const u = absHttp(raw);
      if (!u || playerSent.has(u) || playerSent.size >= 150) return;
      playerSent.add(u);
      items.push({ url: u.slice(0, 4000), kind: kind || '' });
    };
    try {
      document.querySelectorAll('video, audio, [data-shaka-player-container]').forEach((el) => {
        try {
          const sp = el.ui && typeof el.ui.getControls === 'function' && el.ui.getControls() && el.ui.getControls().getPlayer && el.ui.getControls().getPlayer();
          if (sp && typeof sp.getAssetUri === 'function') add(sp.getAssetUri(), '');
        } catch (e) {}
        try {
          const plyr = el.plyr;
          if (plyr && plyr.source) {
            if (typeof plyr.source === 'string') add(plyr.source, '');
            else if (typeof plyr.source === 'object') {
              (Array.isArray(plyr.source.sources) ? plyr.source.sources : []).forEach((s) => s && add(s.src, s.type));
              (Array.isArray(plyr.source.tracks) ? plyr.source.tracks : []).forEach((t) => t && add(t.src, 'subtitle'));
            }
          }
        } catch (e) {}
      });
    } catch (e) {}
    try {
      document.querySelectorAll('media-player').forEach((mp) => {
        if (typeof mp.src === 'string') add(mp.src, '');
        if (typeof mp.currentSrc === 'string') add(mp.currentSrc, '');
        if (mp.state && mp.state.source && typeof mp.state.source.src === 'string') add(mp.state.source.src, '');
      });
    } catch (e) {}
    try {
      const ap = window.Artplayer;
      if (ap && Array.isArray(ap.instances)) {
        ap.instances.slice(0, 20).forEach((inst) => {
          if (!inst) return;
          add(inst.url || (inst.option && inst.option.url), '');
          if (inst.option && Array.isArray(inst.option.quality)) inst.option.quality.forEach((q) => q && add(q.url, ''));
          if (inst.option && inst.option.subtitle && inst.option.subtitle.url) add(inst.option.subtitle.url, 'subtitle');
        });
      }
    } catch (e) {}
    if (items.length) emit({ module: 'player', items: items });
  }
})();
