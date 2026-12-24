// download.js - The download tab (download.html), opened by ⬇ Download on an HLS, DASH or 🧩 segmented card.
// It fetches the stream's pieces itself, in order, and saves them as one file per track:
//   HLS        a quality (and its separate audio track, when the stream has one); TS pieces give a .ts file,
//              fMP4 pieces (#EXT-X-MAP) an .mp4 / .m4a; AES-128 pieces are decrypted with the key the stream
//              serves openly. A live stream is recorded until you press Stop.
//   DASH       a video track and an audio track (SegmentTemplate / SegmentTimeline / SegmentList, or one file).
//   🧩 list    the playlist the popup's ⬇ .m3u8 would export.
// DRM-protected streams (SAMPLE-AES, FairPlay, Widevine, PlayReady, DASH ContentProtection) are not downloaded:
// nothing here decrypts DRM.
//   download.html?src=<link>&ref=<Referer>&name=<name>&kind=hls|dash|list&tab=<tab of the page>&key=<list key>
(function () {
  const params = new URLSearchParams(location.search);
  const src = params.get('src') || '';
  const ref = params.get('ref') || '';
  const kind = params.get('kind') || 'hls';
  const pageTab = parseInt(params.get('tab'), 10);
  const listKey = params.get('key') || '';
  const baseName = safeName(params.get('name') || '') || 'video';
  const PARSE = globalThis.__VLE_X3_PARSE__ || null;
  const PARALLEL = 6;
  const TRIES = 4;
  const MIME = { ts: 'video/mp2t', mp4: 'video/mp4', m4a: 'audio/mp4', aac: 'audio/aac', webm: 'video/webm', vtt: 'text/vtt', ttml: 'application/ttml+xml', srt: 'application/x-subrip' };
  const BIG = 1.5 * 1024 * 1024 * 1024; // above this, saving to a folder as it downloads is suggested

  // the page's language (i18n.js): T('text {0}', value) is the text in that language, with the values filled in
  const T = (text, ...args) => {
    const i18n = globalThis.__VLE_I18N__;
    const out = i18n ? i18n.t(text) : text;
    return out.replace(/\{(\d)\}/g, (m, i) => (args[+i] !== undefined ? String(args[+i]) : m));
  };
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  $('title').textContent = baseName;
  $('linkText').textContent = src;
  $('refText').textContent = ref || T('(none)');
  document.title = `${baseName} - Download`;
  try {
    chrome.storage.local.get({ theme: 'midnight' }, (res) => document.body.setAttribute('data-theme', (res && res.theme) || 'midnight'));
  } catch (e) {}

  function safeName(name) {
    return String(name || '').replace(/[/\\?%*:|"<>\u0000-\u001f]/g, '_').replace(/[\s.]+$/, '').trim().slice(0, 150);
  }
  const note = (text, cls) => {
    const n = el('div', `note${cls ? ` ${cls}` : ''}`, text);
    $('notes').appendChild(n);
    return n;
  };
  const sub = (text) => { $('sub').textContent = text; };
  const fail = (text) => { sub(''); note(text, 'error'); };
  const sizeText = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(0, Math.round(b / 1024))} KB`));
  const timeText = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  };
  const resolve = (u, base) => { try { return new URL(u, base).href; } catch (e) { return ''; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- Fetching ------------------------------------------------------------------------------------------------
  class HttpError extends Error {
    constructor(status) { super(`HTTP ${status}`); this.status = status; }
  }
  async function fetchWith(url, opts, signal) {
    let last = null;
    for (let i = 0; i < TRIES; i++) {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal: signal, ...opts });
        if (res.ok || res.status === 206) return res;
        last = new HttpError(res.status);
        if (res.status === 404 || res.status === 410) break; // gone: no use asking again
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        last = e;
      }
      await sleep(600 * (i + 1));
    }
    throw last || new Error('failed');
  }
  const fetchText = async (url, signal) => (await fetchWith(url, {}, signal)).text();
  async function fetchBytes(url, range, signal) {
    const opts = range ? { headers: { Range: `bytes=${range.start}-${range.start + range.len - 1}` } } : {};
    const res = await fetchWith(url, opts, signal);
    let buf = await res.arrayBuffer();
    // a server that ignores Range sends the whole file: cut the piece out
    if (range && res.status === 200 && buf.byteLength > range.len) buf = buf.slice(range.start, range.start + range.len);
    return buf;
  }

  // ---- HLS -----------------------------------------------------------------------------------------------------
  function attrs(s) {
    const out = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(s))) out[m[1]] = m[2].replace(/^"|"$/g, '');
    return out;
  }

  // -> { master, variants, media, segments, endlist, target, drm }
  function parseHls(text, base) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = { master: false, variants: [], media: [], segments: [], endlist: false, target: 6, drm: '' };
    let seq = 0;
    let key = null; // { uri, iv } for AES-128
    let map = null; // { url, range }
    let dur = 0;
    let range = null;
    let disc = false;
    let pendingVariant = null;
    const lastEnd = new Map(); // byte ranges without an offset carry on from the previous one of the same file
    const drmKey = (a) => {
      const method = String(a.METHOD || '').toUpperCase();
      const format = String(a.KEYFORMAT || 'identity').toLowerCase();
      if (method === 'NONE') return '';
      if (method === 'AES-128' && format === 'identity') return '';
      return /widevine|edef8ba9/i.test(format) ? 'Widevine' : (/playready|9a04f079/i.test(format) ? 'PlayReady' : (/streamingkeydelivery|fairplay/i.test(format) ? 'FairPlay' : (method || 'DRM')));
    };
    for (const line of lines) {
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        out.master = true;
        const a = attrs(line.slice(18));
        const res = /^(\d+)x(\d+)$/.exec(a.RESOLUTION || '');
        pendingVariant = { bw: parseInt(a['AVERAGE-BANDWIDTH'] || a.BANDWIDTH, 10) || 0, w: res ? +res[1] : 0, h: res ? +res[2] : 0, codecs: a.CODECS || '', audio: a.AUDIO || '', subtitles: a.SUBTITLES || '', fps: parseFloat(a['FRAME-RATE']) || 0 };
      } else if (line.startsWith('#EXT-X-MEDIA:')) {
        const a = attrs(line.slice(13));
        out.media.push({ type: String(a.TYPE || '').toUpperCase(), group: a['GROUP-ID'] || '', name: a.NAME || '', lang: a.LANGUAGE || '', url: a.URI ? resolve(a.URI, base) : '', isDefault: /^YES$/i.test(a.DEFAULT || '') });
      } else if (line.startsWith('#EXT-X-SESSION-KEY:')) {
        const d = drmKey(attrs(line.slice(19)));
        if (d) out.drm = d;
      } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        seq = parseInt(line.slice(22), 10) || 0;
      } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
        out.target = parseFloat(line.slice(22)) || 6;
      } else if (line.startsWith('#EXT-X-KEY:')) {
        const a = attrs(line.slice(11));
        const d = drmKey(a);
        if (d) out.drm = d;
        key = String(a.METHOD || '').toUpperCase() === 'AES-128' && a.URI ? { uri: resolve(a.URI, base), iv: a.IV || '' } : null;
      } else if (line.startsWith('#EXT-X-MAP:')) {
        const a = attrs(line.slice(11));
        let r = null;
        const m = /^(\d+)(?:@(\d+))?$/.exec(a.BYTERANGE || '');
        if (m) r = { len: +m[1], start: m[2] !== undefined ? +m[2] : 0 };
        map = a.URI ? { url: resolve(a.URI, base), range: r } : null;
      } else if (line.startsWith('#EXTINF:')) {
        dur = parseFloat(line.slice(8)) || 0;
      } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
        const m = /^(\d+)(?:@(\d+))?$/.exec(line.slice(17));
        if (m) range = { len: +m[1], start: m[2] !== undefined ? +m[2] : -1 };
      } else if (line.startsWith('#EXT-X-DISCONTINUITY') && !line.startsWith('#EXT-X-DISCONTINUITY-')) {
        disc = true;
      } else if (line.startsWith('#EXT-X-ENDLIST') || /^#EXT-X-PLAYLIST-TYPE:VOD/.test(line)) {
        if (line.startsWith('#EXT-X-ENDLIST')) out.endlist = true;
      } else if (!line.startsWith('#')) {
        const url = resolve(line, base);
        if (!url) continue;
        if (pendingVariant) {
          out.variants.push(Object.assign(pendingVariant, { url: url }));
          pendingVariant = null;
          continue;
        }
        let r = null;
        if (range) {
          const start = range.start >= 0 ? range.start : (lastEnd.get(url) || 0);
          r = { start: start, len: range.len };
          lastEnd.set(url, start + range.len);
        }
        out.segments.push({ url: url, dur: dur, range: r, key: key, map: map, seq: seq, disc: disc });
        seq++;
        dur = 0;
        range = null;
        disc = false;
      }
    }
    return out;
  }

  // AES-128: the key the stream serves, the IV from the playlist or the piece's sequence number
  const keyCache = new Map();
  async function decrypt(buf, seg, signal) {
    if (!seg.key) return buf;
    let k = keyCache.get(seg.key.uri);
    if (!k) {
      k = fetchBytes(seg.key.uri, null, signal).then((raw) => crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt']));
      keyCache.set(seg.key.uri, k);
      k.catch(() => keyCache.delete(seg.key.uri));
    }
    const iv = new Uint8Array(16);
    if (seg.key.iv) {
      const hex = seg.key.iv.replace(/^0x/i, '').padStart(32, '0').slice(-32);
      for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.substr(i * 2, 2), 16);
    } else {
      let n = seg.seq;
      for (let i = 15; i >= 12 && n > 0; i--) { iv[i] = n & 0xff; n = Math.floor(n / 256); }
    }
    return crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv }, await k, buf);
  }

  // Strip spoofed image/padding prefix before 0x47 sync bytes on disguised MPEG-TS segments (module 28)
  function stripSpoofedTs(buf) {
    if (!buf || buf.byteLength < 380) return buf;
    const u = new Uint8Array(buf);
    if (u[0] === 0x47) return buf;
    const at4 = String.fromCharCode(u[4], u[5], u[6], u[7]);
    if (/^(?:ftyp|styp|moof|moov|sidx)$/.test(at4)) return buf;
    if (u[0] === 0x1a && u[1] === 0x45 && u[2] === 0xdf && u[3] === 0xa3) return buf;
    const max = Math.min(64, u.length - 377);
    for (let k = 1; k <= max; k++) {
      if (u[k] === 0x47 && u[k + 188] === 0x47 && u[k + 376] === 0x47) return buf.slice(k);
    }
    return buf;
  }

  // Strip repeated WEBVTT header on chunk 2+ when merging segmented HLS/DASH WebVTT subtitles
  const utf8Dec = new TextDecoder('utf-8');
  const utf8Enc = new TextEncoder();
  function mergeVttChunk(buf, index) {
    if (index <= 0) return buf;
    const text = utf8Dec.decode(buf);
    if (!/^\uFEFF?\s*WEBVTT\b/.test(text)) return buf;
    const body = text.replace(/^\uFEFF?\s*WEBVTT[^\n]*(?:\r?\n[^\r\n]+)*\r?\n\r?\n/, '');
    if (!body.trim()) return new ArrayBuffer(0);
    return utf8Enc.encode('\n' + body).buffer;
  }

  function subtitleExtOf(buf, url) {
    try {
      const head = utf8Dec.decode(buf.slice(0, 256)).trimStart();
      if (/^\uFEFF?WEBVTT\b/.test(head)) return 'vtt';
      if (/^(?:<\?xml|<tt\b)/i.test(head)) return 'ttml';
      if (/^\uFEFF?\d+\r?\n\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(head)) return 'srt';
    } catch (e) {}
    const m = /\.(vtt|srt|ttml|dfxp|ass|ssa)(?:[?#]|$)/i.exec(url || '');
    return m ? m[1].toLowerCase() : 'vtt';
  }

  // The file type of a stream from its first bytes
  function containerOf(buf, audio, subtitle, url) {
    if (subtitle) return subtitleExtOf(buf, url);
    const u = new Uint8Array(buf.slice(0, 16));
    const at4 = String.fromCharCode(u[4], u[5], u[6], u[7]);
    if (u[0] === 0x47) return 'ts';
    if (/^(?:ftyp|styp|moof|moov|sidx)$/.test(at4)) return audio ? 'm4a' : 'mp4';
    if (u[0] === 0x1a && u[1] === 0x45 && u[2] === 0xdf && u[3] === 0xa3) return 'webm';
    if ((u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33) || (u[0] === 0xff && (u[1] & 0xf6) === 0xf0)) return 'aac';
    return audio ? 'm4a' : 'ts';
  }

  // ---- Where the file goes: memory (then saved by the browser) or a folder, written as it downloads ----------
  class MemorySink {
    constructor() { this.parts = []; this.bytes = 0; }
    async write(buf) { this.parts.push(buf); this.bytes += buf.byteLength; }
    async close(filename, mime) {
      const blob = new Blob(this.parts, { type: mime });
      this.parts = [];
      const url = URL.createObjectURL(blob);
      await new Promise((resolveSave) => {
        const done = () => { setTimeout(() => URL.revokeObjectURL(url), 60000); resolveSave(); };
        if (chrome.downloads && chrome.downloads.download) {
          chrome.downloads.download({ url: url, filename: filename, saveAs: false }, (id) => {
            if (chrome.runtime.lastError || !id) { anchorSave(url, filename); done(); return; }
            const watch = (d) => {
              if (d.id !== id || !d.state || d.state.current === 'in_progress') return;
              chrome.downloads.onChanged.removeListener(watch);
              done();
            };
            chrome.downloads.onChanged.addListener(watch);
          });
        } else {
          anchorSave(url, filename);
          done();
        }
      });
    }
    async abort() { this.parts = []; }
  }
  function anchorSave(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  class FolderSink {
    constructor(dir) { this.dir = dir; this.file = null; this.handle = null; this.bytes = 0; this.name = ''; }
    async open(filename) {
      this.name = filename;
      this.handle = await this.dir.getFileHandle(filename, { create: true });
      this.file = await this.handle.createWritable();
    }
    async write(buf) { await this.file.write(buf); this.bytes += buf.byteLength; }
    async close() { await this.file.close(); }
    async abort() { try { await this.file.abort(); } catch (e) {} try { await this.dir.removeEntry(this.name); } catch (e) {} }
  }

  // ---- One track: its pieces fetched PARALLEL at a time, written in order -----------------------------------
  // job: { label, filename (without extension), audio, segments, live: { url } | null, ext }
  const running = [];
  let stopRequested = false;

  function jobView(job) {
    const box = el('div', 'box job');
    const head = el('div', 'job-head');
    const name = el('span', 'job-name', job.label);
    const stats = el('span', 'job-stats', T('Waiting…'));
    head.append(name, stats);
    const bar = el('div', `bar${job.live ? ' live' : ''}`);
    const fill = el('div');
    bar.appendChild(fill);
    box.append(head, bar);
    $('jobs').appendChild(box);
    return { box, name, stats, bar, fill };
  }

  async function runJob(job, view, folder) {
    const ctrl = new AbortController();
    running.push(ctrl);
    const segs = job.segments.slice();
    const results = new Map();
    let next = 0; // next piece to write
    let taken = 0; // next piece to fetch
    let writtenMap = null;
    let bytes = 0;
    let doneCount = 0;
    let lastSeq = segs.length ? segs[segs.length - 1].seq : -1;
    let ext = job.ext || '';
    let sink = null;
    let error = null;
    const started = Date.now();
    const totalDur = segs.reduce((s, x) => s + (x.dur || 0), 0);

    const show = () => {
      const secs = (Date.now() - started) / 1000;
      const speed = secs > 0.5 ? bytes / secs : 0;
      if (job.live) {
        view.stats.textContent = [T('🔴 Recording'), T('{0} pieces', doneCount), sizeText(bytes), timeText(segs.slice(0, next).reduce((s, x) => s + (x.dur || 0), 0))].join(' · ');
        return;
      }
      const pct = segs.length ? Math.floor((doneCount / segs.length) * 100) : 0;
      view.fill.style.width = `${pct}%`;
      const eta = speed > 0 && doneCount ? ((segs.length - doneCount) * (bytes / doneCount)) / speed : 0;
      view.stats.textContent = [`${pct}%`, T('{0} pieces', `${doneCount}/${segs.length}`), sizeText(bytes), speed ? `${sizeText(speed)}/s` : '', eta ? T('{0} left', timeText(eta)) : ''].filter(Boolean).join(' · ');
    };

    const openSink = async (first, segUrl) => {
      if (!ext) ext = containerOf(first, job.audio, job.subtitle, segUrl);
      job.ext = ext;
      job.file = `${job.filename}.${ext}`;
      view.name.textContent = `${job.label} → ${job.file}`;
      if (folder) {
        sink = new FolderSink(folder);
        await sink.open(job.file);
      } else {
        sink = new MemorySink();
      }
    };

    const flush = async () => {
      while (results.has(next)) {
        const { seg, buf } = results.get(next);
        results.delete(next);
        if (!sink) await openSink(buf, seg.url);
        if (seg.map && (!writtenMap || writtenMap.url !== seg.map.url || JSON.stringify(writtenMap.range) !== JSON.stringify(seg.map.range))) {
          await sink.write(await fetchBytes(seg.map.url, seg.map.range, ctrl.signal));
          writtenMap = seg.map;
        }
        const piece = job.subtitle ? mergeVttChunk(buf, next) : buf;
        if (piece.byteLength) await sink.write(piece);
        next++;
      }
    };
    let writing = Promise.resolve();
    const queueFlush = () => { writing = writing.then(flush); return writing; };

    const worker = async () => {
      while (!error && !ctrl.signal.aborted) {
        if (taken >= segs.length) {
          if (!job.live || stopRequested) return;
          await sleep(500);
          continue;
        }
        const i = taken++;
        const seg = segs[i];
        try {
          let buf = await fetchBytes(seg.url, seg.range, ctrl.signal);
          buf = await decrypt(buf, seg, ctrl.signal);
          if (!job.subtitle) buf = stripSpoofedTs(buf);
          bytes += buf.byteLength;
          doneCount++;
          results.set(i, { seg, buf });
          queueFlush().catch((e) => { error = error || e; ctrl.abort(); });
          show();
        } catch (e) {
          if (ctrl.signal.aborted) return;
          error = error || Object.assign(e instanceof Error ? e : new Error(String(e)), { piece: i + 1, url: seg.url });
          ctrl.abort();
        }
      }
    };

    // a live stream: read the playlist again for new pieces until Stop
    const follow = async () => {
      while (job.live && !stopRequested && !error && !ctrl.signal.aborted) {
        await sleep(Math.max(2000, (job.target || 6) * 500));
        try {
          const pl = parseHls(await fetchText(job.live.url, ctrl.signal), job.live.url);
          pl.segments.forEach((s) => { if (s.seq > lastSeq) { segs.push(s); lastSeq = s.seq; } });
          if (pl.endlist) { stopRequested = true; }
        } catch (e) {
          if (ctrl.signal.aborted) return;
        }
      }
    };

    show();
    try {
      await Promise.all([...Array(PARALLEL)].map(worker).concat(follow()));
      await writing;
      if (error) throw error;
      if (ctrl.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (!sink) throw new Error('No pieces');
      view.stats.textContent = folder ? T('Writing {0}…', sizeText(sink.bytes)) : T('Saving {0}…', sizeText(sink.bytes));
      await sink.close(job.file, MIME[ext] || (job.audio ? 'audio/mp4' : 'video/mp4'));
      view.fill.style.width = '100%';
      view.bar.classList.remove('live');
      view.bar.classList.add('done');
      view.stats.textContent = `✓ ${sizeText(bytes)}${(totalDur && !job.noDur) || job.live ? ` · ${timeText(job.live ? segs.slice(0, next).reduce((s, x) => s + (x.dur || 0), 0) : totalDur)}` : ''}`;
      return true;
    } catch (e) {
      ctrl.abort();
      if (sink) await sink.abort();
      view.bar.classList.remove('live');
      view.bar.classList.add('failed');
      if (e && e.name === 'AbortError' && !error) {
        view.stats.textContent = T('Cancelled');
      } else {
        const err = error || e;
        view.stats.textContent = T('Failed');
        note(`${T('⚠️ Piece {0} could not be fetched', err && err.piece ? err.piece : '?')}${err && err.status ? ` (HTTP ${err.status})` : ''}. ${T('The link may have expired: open the page again, press play, and start the download from the popup again.')}`, 'error');
      }
      return false;
    } finally {
      running.splice(running.indexOf(ctrl), 1);
    }
  }

  // ---- What can be downloaded: choices, then the jobs ----------------------------------------------------------
  let plan = null; // { pick() -> jobs, or a promise of them }
  let liveRun = false;
  let refreshEstimate = () => {};
  const final = (message) => Object.assign(new Error(message), { final: true });
  const drmText = (what) => T('🔒 This stream is DRM-protected ({0}): it can\'t be downloaded here. Nothing in this extension decrypts DRM.', what);

  function choiceRow(label, options, onChange) {
    const row = el('div', 'row');
    const lab = el('label', '', T(label));
    const sel = el('select');
    options.forEach((o, i) => {
      const opt = el('option', '', o.text);
      opt.value = String(i);
      sel.appendChild(opt);
    });
    if (onChange) sel.addEventListener('change', onChange);
    row.append(lab, sel);
    return { row, sel };
  }

  function showChoices(rows, estimate) {
    const box = $('choices');
    box.replaceChildren(...rows);
    const check = el('label', 'check');
    const toDisk = el('input');
    toDisk.type = 'checkbox';
    toDisk.id = 'toDisk';
    const hasFolder = typeof window.showDirectoryPicker === 'function';
    toDisk.disabled = !hasFolder;
    check.append(toDisk, el('span', '', T('Write into a folder as it downloads (for long videos: nothing is kept in memory)')));
    box.appendChild(check);
    const est = el('div', 'sub', '');
    box.appendChild(est);
    const update = () => {
      const b = estimate ? estimate() : 0;
      est.textContent = b ? T('About {0}', sizeText(b)) : '';
      if (b > BIG && hasFolder && !toDisk.dataset.touched) toDisk.checked = true;
    };
    toDisk.addEventListener('change', () => { toDisk.dataset.touched = '1'; });
    box.querySelectorAll('select').forEach((s) => s.addEventListener('change', update));
    update();
    const actions = el('div', 'actions');
    const start = el('button', 'primary', T('⬇ Start download'));
    const stop = el('button', 'danger', T('⏹ Stop'));
    stop.hidden = true;
    actions.append(start, stop);
    box.appendChild(actions);
    box.hidden = false;
    refreshEstimate = update;

    start.addEventListener('click', async () => {
      let folder = null;
      if (toDisk.checked) {
        try { folder = await window.showDirectoryPicker({ mode: 'readwrite', id: 'vle-downloads', startIn: 'downloads' }); } catch (e) { return; }
      }
      start.disabled = true;
      box.querySelectorAll('select, input').forEach((s) => { s.disabled = true; });
      const unlock = () => {
        start.disabled = false;
        box.querySelectorAll('select, input').forEach((s) => { s.disabled = s.id === 'toDisk' && !hasFolder; });
      };
      let jobs = [];
      try {
        jobs = await plan.pick();
      } catch (e) {
        note(e && e.message ? e.message : T('⚠️ Failed'), 'error');
        if (!(e && e.final)) unlock();
        return;
      }
      if (!jobs.length) { unlock(); return; }
      $('jobs').replaceChildren();
      $('notes').replaceChildren();
      liveRun = jobs.some((j) => j.live);
      stop.hidden = false;
      stop.disabled = false;
      stop.textContent = liveRun ? T('⏹ Stop and save') : T('⏹ Stop');
      stopRequested = false;
      sub(liveRun ? T('Recording the live stream: press Stop and save to finish.') : T('Downloading… keep this tab open.'));
      const views = jobs.map((j) => jobView(j));
      let ok = true;
      if (liveRun) {
        // live tracks are recorded together, so they cover the same time
        ok = (await Promise.all(jobs.map((j, i) => runJob(j, views[i], folder)))).every(Boolean);
      } else {
        for (let i = 0; i < jobs.length && ok; i++) ok = await runJob(jobs[i], views[i], folder);
      }
      stop.hidden = true;
      if (ok) {
        sub(folder ? T('Done: the files are in the folder you picked.') : T('Done: the files are in your downloads.'));
        finished(jobs);
      } else {
        sub('');
        start.textContent = T('⬇ Start again');
        unlock();
      }
    });
    stop.addEventListener('click', () => {
      stopRequested = true;
      if (!liveRun) running.forEach((c) => c.abort()); // live: the pieces so far are saved
      stop.disabled = true;
    });
  }

  // the commands that turn the saved files into one .mp4
  function finished(jobs) {
    const video = jobs.find((j) => !j.audio && !j.subtitle);
    const audio = jobs.find((j) => j.audio);
    const q = (s) => `"${String(s).replace(/"/g, '_')}"`;
    let cmd = '';
    let text = '';
    if (video && audio) {
      cmd = `ffmpeg -i ${q(video.file)} -i ${q(audio.file)} -map 0:v -map 1:a -c copy ${q(`${baseName}.mp4`)}`;
      text = T('Video and audio came as two files. To join them into one .mp4 (ffmpeg, no re-encoding):');
    } else if (video && video.ext === 'ts') {
      cmd = `ffmpeg -i ${q(video.file)} -c copy ${q(`${video.filename}.mp4`)}`;
      text = T('The .ts file plays in VLC / mpv as it is. To turn it into an .mp4 (ffmpeg, no re-encoding):');
    }
    if (!cmd) return;
    const n = note(text, 'ok');
    const row = el('div', 'cmd');
    const code = el('code', '', cmd);
    const copy = el('button', '', T('Copy'));
    copy.addEventListener('click', () => navigator.clipboard.writeText(cmd).then(() => {
      copy.classList.add('copied');
      copy.textContent = T('✓ Cmd');
      setTimeout(() => { copy.classList.remove('copied'); copy.textContent = T('Copy'); }, 1500);
    }));
    row.append(code, copy);
    n.appendChild(row);
  }

  const qualityText = (v) => [
    v.h ? `${v.h}p` : (v.w ? `${v.w}w` : ''),
    v.fps && v.fps > 31 ? `${Math.round(v.fps)} fps` : '',
    v.bw ? `${(v.bw / 1e6).toFixed(v.bw >= 1e7 ? 0 : 1)} Mb/s` : '',
    v.codecs ? v.codecs.split(',')[0].split('.')[0] : ''
  ].filter(Boolean).join(' · ') || T('Stream');

  async function startHls() {
    const text = await fetchText(src);
    let pl = parseHls(text, src);
    if (pl.drm) { fail(drmText(pl.drm)); return; }
    if (!pl.master) {
      if (!pl.segments.length) { fail(T('⚠️ This playlist lists no pieces.')); return; }
      const live = !pl.endlist;
      const total = pl.segments.reduce((s, x) => s + x.dur, 0);
      sub(live ? `${T('🔴 Live stream')} · ${T('{0} pieces now', pl.segments.length)}` : `${T('{0} pieces', pl.segments.length)} · ${timeText(total)}`);
      plan = { pick: () => [{ label: live ? T('Live recording') : T('Video'), filename: baseName, audio: false, segments: pl.segments, live: live ? { url: src } : null, target: pl.target, ext: pl.segments[0].map ? 'mp4' : '' }] };
      showChoices([], null);
      return;
    }
    const variants = pl.variants.slice().sort((a, b) => (b.h - a.h) || (b.bw - a.bw));
    if (!variants.length) { fail(T('⚠️ This playlist lists no qualities.')); return; }
    const audios = pl.media.filter((m) => m.type === 'AUDIO');
    const subs = pl.media.filter((m) => m.type === 'SUBTITLES' && m.url);
    let durGuess = 0;
    const vRow = choiceRow('Quality', variants.map((v) => ({ text: qualityText(v) })), () => { fillAudio(); fillSubs(); });
    const aRow = choiceRow('Audio', [], null);
    const sRow = subs.length ? choiceRow('Subtitles', [], null) : null;
    const fillAudio = () => {
      const v = variants[+vRow.sel.value];
      const group = audios.filter((m) => m.group === v.audio && m.url);
      aRow.sel.replaceChildren();
      const opts = group.length ? group : [];
      opts.forEach((m, i) => {
        const o = el('option', '', [m.name, m.lang].filter(Boolean).join(' · ') || T('Audio {0}', i + 1));
        o.value = String(i);
        aRow.sel.appendChild(o);
      });
      if (!opts.length) {
        const o = el('option', '', T('In the video'));
        o.value = '-1';
        aRow.sel.appendChild(o);
      } else {
        const d = opts.findIndex((m) => m.isDefault);
        aRow.sel.value = String(d >= 0 ? d : 0);
      }
      aRow.sel.disabled = !opts.length;
      aRow.group = opts;
    };
    const fillSubs = () => {
      if (!sRow) return;
      const v = variants[+vRow.sel.value];
      const matched = v.subtitles ? subs.filter((m) => m.group === v.subtitles) : subs;
      const opts = matched.length ? matched : subs;
      sRow.sel.replaceChildren();
      opts.forEach((m, i) => {
        const o = el('option', '', [m.name, m.lang].filter(Boolean).join(' · ') || T('Subtitle {0}', i + 1));
        o.value = String(i);
        sRow.sel.appendChild(o);
      });
      const none = el('option', '', T('None'));
      none.value = '-1';
      sRow.sel.appendChild(none);
      const d = opts.findIndex((m) => m.isDefault);
      sRow.sel.value = String(d >= 0 ? d : 0);
      sRow.group = opts;
    };
    fillAudio();
    fillSubs();
    sub([
      T(variants.length === 1 ? '{0} quality' : '{0} qualities', variants.length),
      audios.length ? T(audios.length === 1 ? '{0} audio track' : '{0} audio tracks', audios.length) : '',
      subs.length ? T(subs.length === 1 ? '{0} subtitle track' : '{0} subtitle tracks', subs.length) : ''
    ].filter(Boolean).join(' · '));
    // the length, for the size estimate: from the best quality's playlist
    fetchText(variants[0].url).then((t) => { durGuess = parseHls(t, variants[0].url).segments.reduce((s, x) => s + x.dur, 0); refreshEstimate(); }).catch(() => {});

    plan = {
      pick: async () => {
        const v = variants[+vRow.sel.value];
        const a = aRow.group && aRow.group.length ? aRow.group[+aRow.sel.value] : null;
        const s = sRow && sRow.group && +sRow.sel.value >= 0 ? sRow.group[+sRow.sel.value] : null;
        let vt, at, st;
        try {
          [vt, at, st] = await Promise.all([
            fetchText(v.url),
            a ? fetchText(a.url) : Promise.resolve(''),
            s ? fetchText(s.url) : Promise.resolve('')
          ]);
        } catch (err) {
          throw new Error(`${T('⚠️ The playlist could not be read')}${err && err.status ? ` (HTTP ${err.status})` : ''}.`);
        }
        const vp = parseHls(vt, v.url);
        const ap = a ? parseHls(at, a.url) : null;
        const drm = vp.drm || (ap && ap.drm);
        if (drm) throw final(drmText(drm));
        if (!vp.segments.length) throw new Error(T('⚠️ This quality lists no pieces.'));
        const live = !vp.endlist;
        const q = v.h ? `_${v.h}p` : '';
        const jobs = [{ label: `${T('Video')} · ${qualityText(v)}`, filename: `${baseName}${q}`, audio: false, segments: vp.segments, live: live ? { url: v.url } : null, target: vp.target, ext: vp.segments[0].map ? 'mp4' : '' }];
        if (ap && ap.segments.length) {
          jobs.push({ label: `${T('Audio')} · ${[a.name, a.lang].filter(Boolean).join(' · ') || T('Audio')}`, filename: `${baseName}${q}_audio${a.lang ? `-${safeName(a.lang)}` : ''}`, audio: true, segments: ap.segments, live: live ? { url: a.url } : null, target: ap.target, ext: ap.segments[0].map ? 'm4a' : '' });
        }
        if (s && st) {
          const sp = /^#EXTM3U/m.test(st.trimStart()) ? parseHls(st, s.url) : { segments: [{ url: s.url, dur: 0, range: null, key: null, map: null, seq: 0 }] };
          if (sp.segments.length) {
            const slabel = [s.name, s.lang].filter(Boolean).join(' · ') || T('Subtitle');
            jobs.push({ label: `${T('Subtitle')} · ${slabel}`, filename: `${baseName}${q}${s.lang ? `.${safeName(s.lang)}` : ''}`, audio: false, subtitle: true, noDur: true, segments: sp.segments, live: null, ext: '' });
          }
        }
        return jobs;
      }
    };
    showChoices([vRow.row, aRow.row].concat(sRow ? [sRow.row] : []), () => { const v = variants[+vRow.sel.value]; return v && v.bw && durGuess ? (v.bw * durGuess) / 8 : 0; });
  }

  async function startDash() {
    if (!PARSE || !PARSE.dash) { fail(T('⚠️ The DASH reader is missing.')); return; }
    const text = await fetchText(src);
    if (/<(?:[\w-]+:)?ContentProtection[\s>]/.test(text)) { fail(drmText('encrypted DASH')); return; }
    const info = PARSE.dash(text, src);
    if (!info) { fail(T('⚠️ This is not a DASH manifest the downloader can read.')); return; }
    if (info.live) { fail(T('🔴 Live DASH streams can\'t be downloaded here: use yt-dlp / ffmpeg on the manifest.')); return; }
    const usable = (t) => t.url || PARSE.dashSegments(t, 1).length;
    const videos = info.tracks.filter((t) => t.kind === 'video' && usable(t)).sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    const audios = info.tracks.filter((t) => t.kind === 'audio' && usable(t)).sort((a, b) => b.bandwidth - a.bandwidth);
    const subs = info.tracks.filter((t) => t.kind === 'subtitle' && usable(t));
    if (!videos.length && !audios.length && !subs.length) { fail(T('⚠️ No track of this manifest has addresses the downloader can list.')); return; }
    const vt = (t) => qualityText({ h: t.height, w: t.width, bw: t.bandwidth, fps: t.fps, codecs: t.codecs });
    const at = (t) => [t.language, t.bandwidth ? `${Math.round(t.bandwidth / 1000)} kb/s` : '', t.codecs ? t.codecs.split('.')[0] : ''].filter(Boolean).join(' · ') || T('Audio');
    const stLabel = (t, i) => [t.language, t.id, t.codecs ? t.codecs.split('.')[0] : ''].filter(Boolean).join(' · ') || T('Subtitle {0}', i + 1);
    const rows = [];
    const vRow = videos.length ? choiceRow('Video', videos.map((t) => ({ text: vt(t) })).concat([{ text: T('None') }])) : null;
    const aRow = audios.length ? choiceRow('Audio', audios.map((t) => ({ text: at(t) })).concat([{ text: T('None') }])) : null;
    const sRow = subs.length ? choiceRow('Subtitles', subs.map((t, i) => ({ text: stLabel(t, i) })).concat([{ text: T('None') }])) : null;
    if (vRow) rows.push(vRow.row);
    if (aRow) rows.push(aRow.row);
    if (sRow) rows.push(sRow.row);
    sub([
      T('{0} video', videos.length),
      T(audios.length === 1 ? '{0} audio track' : '{0} audio tracks', audios.length),
      subs.length ? T(subs.length === 1 ? '{0} subtitle track' : '{0} subtitle tracks', subs.length) : ''
    ].filter(Boolean).join(' · '));
    const durOf = (t) => (t.url ? 0 : PARSE.dashSegments(t).reduce((s, p) => s + p.segments.reduce((x, y) => x + (y.dur || 0), 0), 0));
    const segmentsOf = (t) => {
      if (t.url) return [{ url: t.url, dur: 0, range: null, key: null, map: null, seq: 0 }];
      const out = [];
      PARSE.dashSegments(t).forEach((p) => p.segments.forEach((s) => out.push({ url: s.url, dur: s.dur, range: null, key: null, map: p.init ? { url: p.init, range: null } : null, seq: out.length })));
      return out;
    };
    plan = {
      pick: () => {
        const jobs = [];
        const v = vRow && +vRow.sel.value < videos.length ? videos[+vRow.sel.value] : null;
        const a = aRow && +aRow.sel.value < audios.length ? audios[+aRow.sel.value] : null;
        const s = sRow && +sRow.sel.value < subs.length ? subs[+sRow.sel.value] : null;
        if (v) jobs.push({ label: `${T('Video')} · ${vt(v)}`, filename: `${baseName}${v.height ? `_${v.height}p` : ''}`, audio: false, segments: segmentsOf(v), live: null, ext: v.url ? '' : 'mp4' });
        if (a) jobs.push({ label: `${T('Audio')} · ${at(a)}`, filename: `${baseName}_audio${a.language ? `-${safeName(a.language)}` : ''}`, audio: true, segments: segmentsOf(a), live: null, ext: a.url ? '' : 'm4a' });
        if (s) jobs.push({ label: `${T('Subtitle')} · ${stLabel(s, +sRow.sel.value)}`, filename: `${baseName}${s.language ? `.${safeName(s.language)}` : ''}`, audio: false, subtitle: true, noDur: true, segments: segmentsOf(s), live: null, ext: '' });
        return jobs;
      }
    };
    showChoices(rows, () => {
      let b = 0;
      const v = vRow && +vRow.sel.value < videos.length ? videos[+vRow.sel.value] : null;
      const a = aRow && +aRow.sel.value < audios.length ? audios[+aRow.sel.value] : null;
      [v, a].forEach((t) => { if (t && t.bandwidth) b += (t.bandwidth * durOf(t)) / 8; });
      return b;
    });
  }

  async function startList() {
    const got = await new Promise((r) => chrome.storage.session.get(listKey, (res) => r(res && res[listKey])));
    if (!got || typeof got.text !== 'string') { fail(T('⚠️ The list of pieces is gone: press ⬇ Download in the popup again.')); return; }
    chrome.storage.session.remove(listKey);
    const pl = parseHls(got.text, src);
    if (pl.drm) { fail(drmText(pl.drm)); return; }
    if (!pl.segments.length) { fail(T('⚠️ This list holds no pieces.')); return; }
    const audio = got.kind === 'audio';
    sub(`${T('{0} pieces', pl.segments.length)}${got.encrypted ? ` · ${T('🔒 encrypted: the file will not play')}` : ''}`);
    plan = { pick: () => [{ label: audio ? T('Audio') : T('Video'), filename: baseName, audio: audio, segments: pl.segments, live: null, noDur: true, ext: pl.segments[0].map ? (audio ? 'm4a' : 'mp4') : '' }] };
    showChoices([], null);
  }

  // ---- Start: the page's headers on this tab's requests first ---------------------------------------------------
  window.addEventListener('beforeunload', (e) => { if (running.length) { e.preventDefault(); e.returnValue = ''; } });

  if (!/^https?:\/\//i.test(src)) { fail(T('⚠️ No link to download.')); return; }
  const begin = () => (kind === 'dash' ? startDash() : (kind === 'list' ? startList() : startHls())).catch((err) => {
    fail(`${T('⚠️ The stream could not be read')}${err && err.status ? ` (HTTP ${err.status})` : ''}. ${T('The link may have expired: open the page again, press play, and try again from the popup.')}`);
  });
  const prepare = (headers) => {
    try {
      chrome.runtime.sendMessage({ action: 'x6PrepareDownload', mediaUrl: src, refererUrl: ref, headers: headers }, () => { void chrome.runtime.lastError; begin(); });
    } catch (e) { begin(); }
  };
  // the request headers module 12 saw for this link (cookies, tokens, ...)
  if (Number.isInteger(pageTab) && pageTab >= 0) {
    try {
      chrome.runtime.sendMessage({ action: 'x3Info', tabId: pageTab, urls: [src] }, (res) => {
        void chrome.runtime.lastError;
        const h = res && res.items && res.items[src] && Array.isArray(res.items[src].h) ? res.items[src].h : [];
        prepare(h);
      });
    } catch (e) { prepare([]); }
  } else {
    prepare([]);
  }
})();
