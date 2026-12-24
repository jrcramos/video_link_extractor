// player.js - The player tab (player.html), opened by ▶ Play when ⚙ Settings > "▶ Play opens" is "In a new tab".
// It plays the link the way the popup's player does (hls.js for HLS, the browser for files), with the link's
// Referer on its requests (a rule of this tab's own, set up by player-worker.js).
//   player.html?src=<link>&ref=<Referer>&title=<name>&poster=<image>&kind=hls|dash|audio|video&drm=<provider>
(function () {
  const params = new URLSearchParams(location.search);
  const src = params.get('src') || '';
  const ref = params.get('ref') || '';
  const title = params.get('title') || '';
  const poster = params.get('poster') || '';
  const kind = params.get('kind') || 'video';
  const pageTab = parseInt(params.get('tab'), 10);
  const drm = (params.get('drm') || '').replace(/[^\w .-]/g, '').slice(0, 40); // shown in a note: plain text only

  const stage = document.getElementById('stage');
  const notes = document.getElementById('notes');
  document.getElementById('title').textContent = title || src || 'Player';
  document.getElementById('linkText').textContent = src;
  document.getElementById('refText').textContent = ref || '(none)';
  if (title) document.title = `${title} - Player`;

  try {
    chrome.storage.local.get({ theme: 'midnight' }, (res) => {
      document.body.setAttribute('data-theme', (res && res.theme) || 'midnight');
    });
  } catch (e) {}

  // the same notes the popup player shows
  const note = (html, isError) => {
    if (isError && notes.querySelector('.error')) return;
    const el = document.createElement('div');
    el.className = isError ? 'note error' : 'note';
    el.innerHTML = html;
    notes.appendChild(el);
  };

  if (!/^https?:\/\//i.test(src)) {
    note('⚠️ <strong>No link to play.</strong>', true);
    return;
  }

  // The card's copy buttons, copying the very same text: Copy = URL, + Ref = URL|Referer (just the URL without a
  // Referer), + Name = URL|Referer|Name with the name + Name uses, yt-dlp = the card's command (both from the popup)
  const actions = document.getElementById('actions');
  const addCopy = (label, cls, title, text, done = '✓ Copied') => {
    const b = document.createElement('button');
    b.textContent = label;
    b.className = cls;
    b.title = title;
    b.addEventListener('click', () => {
      navigator.clipboard.writeText(text).then(() => {
        b.textContent = done;
        b.classList.add('copied');
        setTimeout(() => { b.textContent = label; b.classList.remove('copied'); }, 1500);
      }).catch(() => {});
    });
    actions.appendChild(b);
  };
  addCopy('Copy', 'b-copy', 'Copy direct URL', src, '✓ URL');
  addCopy('+ Ref', 'b-piped', 'Copy URL and Referer (URL|Ref)', ref ? `${src}|${ref}` : src);
  if (params.has('name')) addCopy('+ Name', 'b-piped', 'Copy URL, Referer and video name (URL|Ref|Name)', `${src}|${ref || ''}|${params.get('name')}`);
  if (params.get('ytdlp')) addCopy('yt-dlp', 'b-ytdlp', 'Copy yt-dlp command with headers', params.get('ytdlp'), '✓ Cmd');

  const start = () => {
    if (kind === 'audio') {
      const audioEl = document.createElement('audio');
      audioEl.controls = true;
      audioEl.autoplay = true;
      audioEl.src = src;
      stage.appendChild(audioEl);
      // Chrome may not let a tab start sound by itself before you click in it: say so instead of sitting silent
      const p = audioEl.play();
      if (p && typeof p.catch === 'function') p.catch((e) => { if (e && e.name === 'NotAllowedError') note('▶ Press play: Chrome only lets a tab start sound after you click in it.', false); });
      audioEl.addEventListener('error', () => {
        if (drm) note(`🔒 <strong>DRM-protected</strong>: this player can't decrypt this ${drm} stream.<br>Play it in a DRM-capable player instead.`, true);
        else note('⚠️ <strong>Media Error</strong>: Server rejected direct playback.<br>Use <strong>[⬇ Save]</strong> or copy with <strong>[+ Ref]</strong> / <strong>[yt-dlp]</strong> in the popup.', true);
      });
      return;
    }

    const videoEl = document.createElement('video');
    videoEl.controls = true;
    videoEl.playsInline = true;
    if (/^https?:\/\//i.test(poster)) videoEl.poster = poster;
    const attemptPlay = () => {
      const p = videoEl.play();
      if (p && typeof p.then === 'function') {
        p.catch(() => {
          videoEl.muted = true;
          videoEl.play().catch((e) => { if (e && e.name === 'NotAllowedError') note('▶ Press play: Chrome did not let this tab start the video by itself.', false); });
        });
      }
    };

    const loadDashJs = () => {
      if (window.dashjs && typeof window.dashjs.MediaPlayer === 'function') return Promise.resolve(window.dashjs);
      return new Promise((resolve) => {
        try {
          if (!window.dashjs) window.dashjs = { skipAutoCreate: true };
          const s = document.createElement('script');
          s.src = (chrome && chrome.runtime && chrome.runtime.getURL) ? chrome.runtime.getURL('dash.all.min.js') : 'dash.all.min.js';
          s.onload = () => resolve(window.dashjs && typeof window.dashjs.MediaPlayer === 'function' ? window.dashjs : null);
          s.onerror = () => resolve(null);
          (document.head || document.documentElement).appendChild(s);
        } catch (e) { resolve(null); }
      });
    };

    if (kind === 'hls' && window.Hls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: false, lowLatencyMode: false, backBufferLength: 90 });
      hls.loadSource(src);
      hls.attachMedia(videoEl);
      hls.on(Hls.Events.MANIFEST_PARSED, attemptPlay);
      let networkRetryCount = 0;
      hls.on(Hls.Events.ERROR, (event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          networkRetryCount++;
          if (networkRetryCount <= 2) {
            hls.startLoad();
          } else {
            try { hls.destroy(); } catch (e) {}
            note('⚠️ <strong>Stream Playback Blocked</strong>: Server rejected the connection (403/CORS).<br>Use <strong>[⬇ Save]</strong> to download directly, or copy with <strong>[+ Ref]</strong> / <strong>[yt-dlp]</strong> in the popup.', true);
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          try { hls.destroy(); } catch (e) {}
          note('⚠️ <strong>Stream Key Error</strong>: This stream uses protected session keys or tokens.<br>Use <strong>[⬇ Save]</strong> to download directly, or copy with <strong>[+ Ref]</strong> / <strong>[yt-dlp]</strong> in the popup.', true);
        }
      });
      window.addEventListener('pagehide', () => { try { hls.destroy(); } catch (e) {} });
    } else if (kind === 'dash') {
      loadDashJs().then((dashjs) => {
        if (!dashjs || (typeof dashjs.supportsMediaSource === 'function' && !dashjs.supportsMediaSource())) {
          note('DASH Stream (.mpd): For best quality &amp; multi-track audio, use [yt-dlp] or [⬇ Save].', false);
          return;
        }
        const dp = dashjs.MediaPlayer().create();
        try { dp.updateSettings({ debug: { logLevel: (dashjs.Debug && dashjs.Debug.LOG_LEVEL_NONE) || 0 } }); } catch (e) {}
        const E = dashjs.MediaPlayer.events || {};
        let started = false;
        const tryPlay = () => { if (!started) { started = true; attemptPlay(); } };
        if (E.STREAM_INITIALIZED) dp.on(E.STREAM_INITIALIZED, tryPlay);
        if (E.CAN_PLAY) dp.on(E.CAN_PLAY, tryPlay);
        if (E.ERROR) {
          dp.on(E.ERROR, (ev) => {
            const msg = String((ev && ev.error && (ev.error.message || ev.error.code)) || (ev && ev.error) || '');
            if (/keySystem|drm|protect|encrypt/i.test(msg) || drm) {
              try { dp.reset(); } catch (e) {}
              note(`🔒 <strong>DRM-protected</strong>: this player can't decrypt this ${drm || 'DRM'} stream.<br>Play it in a DRM-capable player instead.`, true);
            } else if (!ev || !ev.error || ev.error.code === 25 || ev.error.code === 27 || ev.error.code === 28 || /download|manifest|capability|media/i.test(msg)) {
              try { dp.reset(); } catch (e) {}
              note('⚠️ <strong>Stream Playback Blocked</strong>: Server rejected the connection (403/CORS).<br>Use <strong>[⬇ Save]</strong> to download directly, or copy with <strong>[+ Ref]</strong> / <strong>[yt-dlp]</strong> in the popup.', true);
            }
          });
        }
        dp.initialize(videoEl, src, false);
        window.addEventListener('pagehide', () => { try { dp.reset(); } catch (e) {} });
      });
    } else {
      videoEl.src = src;
      videoEl.addEventListener('canplay', attemptPlay, { once: true });
      videoEl.addEventListener('error', () => {
        note('⚠️ <strong>Media Error</strong>: Server rejected direct playback.<br>Use <strong>[⬇ Save]</strong> or copy with <strong>[+ Ref]</strong> / <strong>[yt-dlp]</strong> in the popup.', true);
      });
    }
    stage.appendChild(videoEl);
  };

  // the link's Referer (and any module 12 auth/token headers) on this tab's requests first, then play
  const prepareAndStart = (headers) => {
    try {
      chrome.runtime.sendMessage({ action: 'preparePlayerTab', mediaUrl: src, refererUrl: ref, headers: headers }, () => {
        void chrome.runtime.lastError;
        start();
      });
    } catch (e) {
      start();
    }
  };
  if (Number.isInteger(pageTab) && pageTab >= 0) {
    try {
      chrome.runtime.sendMessage({ action: 'x3Info', tabId: pageTab, urls: [src] }, (res) => {
        void chrome.runtime.lastError;
        const h = res && res.items && res.items[src] && Array.isArray(res.items[src].h) ? res.items[src].h : [];
        prepareAndStart(h);
      });
    } catch (e) {
      prepareAndStart([]);
    }
  } else {
    prepareAndStart([]);
  }
})();
