// addon7-page.js - Module 25 in the page (MAIN world): HLS playlists the page made itself instead of loading them from
// a web address. Like the other add-on page scripts it only ADDS links: every hook calls straight through to the
// function it wraps (which may itself be one of the existing hooks) and returns its result untouched; any error in
// here is swallowed. Sends the playlist text to addon7-content.js, which passes it to the worker (addon7-worker.js).
//   - a playlist loaded from a blob: or data: address (XMLHttpRequest, fetch, or a <video> / <audio> source)
//   - a playlist kept as text in an API answer (JSON.parse, Response.json, XMLHttpRequest's JSON)
// A playlist whose exact text came from a web address is not sent (the existing detection lists that address).
(function () {
  if (window.__VLE_ADDON7_PAGE__) return;
  window.__VLE_ADDON7_PAGE__ = true;

  // ---- channel to addon7-content.js (document_idle): findings wait in a queue until it says it is ready
  let ready = false;
  const queue = [];
  const post = (payload) => window.postMessage({ type: '__VLE_ADDON7__', payload: payload }, '*');
  const emit = (payload) => {
    try {
      if (ready) post(payload);
      else if (queue.length < 50) queue.push(payload);
    } catch (e) {}
  };
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.type !== '__VLE_ADDON7_READY__' || ready) return;
    ready = true;
    queue.splice(0).forEach((p) => { try { post(p); } catch (e) {} });
  });

  // taken before any page script runs, so a page that replaces them changes nothing here
  const JSONparse = JSON.parse;
  const TextDecoderOf = window.TextDecoder;
  const MAX_TEXT = 2000000;
  const MAX_SENT = 400; // per frame (a live playlist made in memory is sent again on every reload)
  const MAX_NODES = 20000; // values looked at in one API answer
  const isWeb = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const isLocal = (u) => typeof u === 'string' && /^(?:blob|data):/i.test(u);
  const PLAYLIST_URL = /\.m3u8?(?:[?#]|$)/i;

  const startsPlaylist = (text) => text.slice(0, 64).replace(/^﻿/, '').trimStart().startsWith('#EXTM3U');
  const isPlaylist = (text) => typeof text === 'string' && text.length > 20 && text.length <= MAX_TEXT && startsPlaylist(text);
  // The text of a copy of an answer, or '' as soon as it cannot be a playlist. Its first bytes tell: a video the page
  // made in memory is not read any further.
  async function playlistText(copy) {
    const body = copy.body;
    if (!body || typeof body.getReader !== 'function' || typeof TextDecoderOf !== 'function') return copy.text();
    const reader = body.getReader();
    const decoder = new TextDecoderOf();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      for (const part of text.length < 64 ? [value.subarray(0, 1024), value.subarray(1024)] : [value]) {
        text += decoder.decode(part, { stream: true });
        if (text.length > MAX_TEXT || (text.length >= 64 && !startsPlaylist(text))) {
          reader.cancel().catch(() => {});
          return '';
        }
      }
    }
  }
  const hash = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return `${s.length}:${h >>> 0}`;
  };

  const fromWeb = new Set(); // playlists loaded from a web address (their text)
  const sent = new Set();
  function webPlaylist(text) {
    if (!isPlaylist(text)) return;
    if (fromWeb.size > 2000) fromWeb.clear();
    fromWeb.add(hash(text));
  }
  // decided a moment later, so a copy of a playlist the page has just loaded from a web address is recognised
  function report(raw, via, base) {
    if (sent.size >= MAX_SENT || !isPlaylist(raw)) return;
    const text = raw.trimStart(); // a blank line or a byte order mark may come before #EXTM3U
    const h = hash(text);
    const asLoaded = text === raw ? h : hash(raw);
    if (sent.has(h)) return;
    setTimeout(() => {
      if (sent.has(h) || fromWeb.has(h) || fromWeb.has(asLoaded) || sent.size >= MAX_SENT) return;
      sent.add(h);
      emit({ module: 'memory', via: via, text: text, base: isWeb(base) ? base : '' });
    }, 500);
  }

  // an API answer: its text values that are whole playlists (a bounded walk)
  function walk(value, base) {
    if (!value || typeof value !== 'object') return;
    const stack = [value];
    let seen = 0;
    while (stack.length && seen < MAX_NODES) {
      const v = stack.pop();
      seen++;
      if (typeof v === 'string') {
        const c = v.length > 20 ? v.charCodeAt(0) : 0;
        if ((c === 35 || c === 0xfeff || (c > 0 && c <= 32)) && isPlaylist(v)) report(v, 'json', base); // '#', a byte order mark, a blank
      } else if (v && typeof v === 'object') {
        if (Array.isArray(v)) { for (let i = 0; i < v.length && i < MAX_NODES; i++) stack.push(v[i]); }
        else { for (const k in v) { try { stack.push(v[k]); } catch (e) {} } }
      }
    }
  }
  const mayHold = (text) => typeof text === 'string' && text.length > 30 && text.length <= MAX_TEXT && text.indexOf('#EXTM3U') !== -1;

  // ---- JSON.parse: only an answer that holds "#EXTM3U" somewhere is looked into
  try {
    const previousParse = JSON.parse;
    JSON.parse = function (text) {
      const result = previousParse.apply(this, arguments);
      try { if (mayHold(text)) walk(result, ''); } catch (e) {}
      return result;
    };
  } catch (e) {}

  // ---- Response.json: the answer of a fetch() read as JSON
  try {
    const R = window.Response && window.Response.prototype;
    if (R && typeof R.json === 'function') {
      const previousJson = R.json;
      R.json = function () {
        const p = previousJson.apply(this, arguments);
        try {
          const base = this.url;
          p.then((obj) => { try { walk(obj, base); } catch (e) {} }, () => {});
        } catch (e) {}
        return p;
      };
    }
  } catch (e) {}

  // ---- fetch: a playlist loaded from a blob: / data: address; a playlist from a web address is remembered
  try {
    const previousFetch = window.fetch;
    if (typeof previousFetch === 'function') {
      window.fetch = function (input) {
        const p = previousFetch.apply(this, arguments);
        try {
          const url = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : String(input || ''));
          p.then((res) => {
            try {
              if (!res || !res.ok && res.status !== 0) return;
              const type = String((res.headers && res.headers.get('content-type')) || '').toLowerCase();
              if (isLocal(url)) {
                playlistText(res.clone()).then((t) => report(t, /^data:/i.test(url) ? 'data' : 'blob', ''), () => {});
                return;
              }
              // (by the answer's own address: the page may have asked for a relative one)
              const at = res.url || url;
              if (!isWeb(at)) return;
              const size = Number(res.headers && res.headers.get('content-length')) || 0;
              if (PLAYLIST_URL.test(at) || type.indexOf('mpegurl') !== -1 ||
                  (/^text\/plain/.test(type) && size > 0 && size <= MAX_TEXT)) {
                res.clone().text().then(webPlaylist, () => {});
              }
            } catch (e) {}
          }, () => {});
        } catch (e) {}
        return p;
      };
    }
  } catch (e) {}

  // ---- XMLHttpRequest: the same, and JSON answers
  try {
    const X = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (X && typeof X.open === 'function') {
      const watched = new WeakSet();
      const onLoad = function () {
        try {
          const url = this.responseURL || '';
          const type = this.responseType;
          if (type === '' || type === 'text') {
            // (a media file or a large answer is not read as text here)
            const ct = String(this.getResponseHeader('content-type') || '').toLowerCase();
            if (/^(?:video|audio|image|font)\//.test(ct) && ct.indexOf('mpegurl') === -1) return;
            if (Number(this.getResponseHeader('content-length') || 0) > MAX_TEXT) return;
            const text = this.responseText;
            if (typeof text !== 'string' || text.length > MAX_TEXT) return;
            if (isPlaylist(text)) {
              if (isLocal(url)) report(text, /^data:/i.test(url) ? 'data' : 'blob', '');
              else if (isWeb(url)) webPlaylist(text);
              return;
            }
            if (mayHold(text) && /^\s*[[{]/.test(text)) {
              let obj = null;
              try { obj = JSONparse(text); } catch (e) {}
              if (obj) walk(obj, url);
            }
          } else if (type === 'json') {
            walk(this.response, url);
          } else if (type === 'arraybuffer' && isLocal(url) && this.response && this.response.byteLength <= MAX_TEXT && TextDecoderOf) {
            report(new TextDecoderOf().decode(this.response), /^data:/i.test(url) ? 'data' : 'blob', '');
          } else if (type === 'blob' && isLocal(url) && this.response && this.response.size <= MAX_TEXT && typeof this.response.text === 'function') {
            this.response.text().then((t) => report(t, /^data:/i.test(url) ? 'data' : 'blob', ''), () => {});
          }
        } catch (e) {}
      };
      const previousOpen = X.open;
      X.open = function () {
        try {
          if (!watched.has(this)) {
            watched.add(this);
            this.addEventListener('load', onLoad);
          }
        } catch (e) {}
        return previousOpen.apply(this, arguments);
      };
    }
  } catch (e) {}

  // ---- a <video> / <audio> whose source is a data: playlist (read straight from the address)
  const DATA_PLAYLIST = /^data:(?:application|audio|video)\/(?:vnd\.apple\.mpegurl|x-mpegurl|mpegurl)(;[^,]*)?,/i;
  try {
    window.addEventListener('loadstart', (event) => {
      try {
        const el = event.target;
        const src = el && (el.currentSrc || el.src);
        if (typeof src !== 'string' || src.length > MAX_TEXT * 2) return;
        const m = DATA_PLAYLIST.exec(src);
        if (!m) return;
        const body = src.slice(m[0].length);
        const text = /;base64/i.test(m[1] || '') ? atob(body) : decodeURIComponent(body);
        report(text, 'data', '');
      } catch (e) {}
    }, true);
  } catch (e) {}
})();
