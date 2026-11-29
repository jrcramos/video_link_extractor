// addon4-popup.js - The page itself as a link for yt-dlp, on video pages of sites yt-dlp supports.
// Loaded before popup.js, which calls in at one marked place (optional: without this file the popup works as before).
// It only adds a strip above the list with Copy / + Ref / + Name / yt-dlp for the page's own address, the site's
// origin as Referer and the page's video name (PageURL|https://www.site.com|Name). The cards, the stored links and
// the exports are not changed.
(function () {
  // Video pages yt-dlp has an extractor for: [host (it or a subdomain of it), path + query of a video page].
  // A site whose every page under / can be a video (a channel, a track) only needs a non-empty path.
  const ANY = /^\/[^?#]+/;
  const SITES = [
    ['youtube.com', /^\/(?:watch\?(?:[^#]*&)?v=[\w-]{11}|shorts\/[\w-]{11}|live\/[\w-]{11}|embed\/[\w-]{11})/i],
    ['youtube-nocookie.com', /^\/embed\/[\w-]{11}/i],
    ['youtu.be', /^\/[\w-]{11}/],
    ['vimeo.com', /^\/(?:\d+|video\/\d+|channels\/[\w-]+\/\d+|[\w-]+\/[\w-]+\/video\/\d+|showcase\/\d+\/video\/\d+)/i],
    ['dailymotion.com', /^\/(?:video|embed\/video)\/[a-z0-9]+/i],
    ['dai.ly', ANY],
    ['twitch.tv', ANY],
    ['tiktok.com', /^\/(?:@[\w.-]+\/(?:video|photo)\/\d+|embed\/(?:v2\/)?\d+|t\/\w+)/i],
    ['instagram.com', /^\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/[\w-]+/i],
    ['facebook.com', /(?:\/videos\/|\/watch\/?\?(?:[^#]*&)?v=|\/reel\/|\/share\/[vr]\/|\/watch\/live)/i],
    ['fb.watch', ANY],
    ['x.com', /^\/\w+\/status\/\d+/i],
    ['twitter.com', /^\/\w+\/status\/\d+/i],
    ['reddit.com', /\/comments\/\w+/i],
    ['v.redd.it', ANY],
    ['bsky.app', /^\/profile\/[^/]+\/post\/\w+/i],
    ['soundcloud.com', /^\/[\w-]+\/[\w-]+/i],
    ['bandcamp.com', /^\/(?:track|album)\/[\w-]+/i],
    ['mixcloud.com', /^\/[\w-]+\/[\w-]+/i],
    ['audiomack.com', /^\/[\w-]+\/(?:song|album)\/[\w-]+/i],
    ['podcasts.apple.com', /\/podcast\/.*[?&]i=\d+/i],
    ['rumble.com', /^\/(?:v[\w-]+|embed\/[\w-]+)/i],
    ['odysee.com', /^\/(?:@[^/]+\/)?[^/@][^/]*/i],
    ['bitchute.com', /^\/(?:video|embed)\/[\w-]+/i],
    ['kick.com', ANY],
    ['streamable.com', /^\/(?:[eos]\/)?[\w-]+/i],
    ['bilibili.com', /^\/(?:video\/|bangumi\/play\/)/i],
    ['bilibili.tv', /\/(?:video|play)\/\d+/i],
    ['nicovideo.jp', /^\/watch\/\w+/i],
    ['douyin.com', /^\/video\/\d+/i],
    ['weibo.com', ANY],
    ['vk.com', /(?:^\/video|[?&]z=video)-?\d+_\d+/i],
    ['vkvideo.ru', /^\/video-?\d+_\d+/i],
    ['ok.ru', /^\/(?:video|videoembed|live)\/\d+/i],
    ['coub.com', /^\/(?:view|embed)\/\w+/i],
    ['9gag.com', /^\/gag\/\w+/i],
    ['imgur.com', /^\/(?:gallery\/|a\/)?\w{5,}/i],
    ['tumblr.com', /\/(?:post\/)?\d{6,}/i],
    ['pinterest.com', /^\/pin\/[\w-]+/i],
    ['loom.com', /^\/(?:share|embed)\/\w+/i],
    ['ted.com', /^\/talks\/\w+/i],
    ['archive.org', /^\/(?:details|embed)\/[^/?#]+/i],
    ['imdb.com', /^\/(?:video\/vi\d+|title\/tt\d+\/videoplayer\/vi\d+)/i],
    ['nebula.tv', /^\/videos\/[\w-]+/i],
    ['floatplane.com', /^\/post\/\w+/i],
    ['patreon.com', /^\/posts\/[\w-]+/i],
    ['drive.google.com', /^\/file\/d\/[\w-]+/i],
    ['dropbox.com', /^\/(?:s|sh|scl\/fi)\/\w+/i],
    ['bbc.co.uk', /^\/(?:iplayer\/(?:episode|live)\/|programmes\/|sounds\/play\/|news\/)/i],
    ['bbc.com', /^\/(?:news|reel|sport)\/[^?#]+/i],
    ['arte.tv', /\/videos\/\d+-\d+-\w+/i],
    ['ardmediathek.de', /\/(?:video|player)\//i],
    ['zdf.de', /\.html(?:[?#]|$)/i],
    ['france.tv', /\.html(?:[?#]|$)/i],
    ['raiplay.it', /\/(?:video|audio)\/.*\.html/i],
    ['rtp.pt', /^\/play\/(?:p\d+|direto|estudoemcasa\/p)/i],
    ['svtplay.se', /^\/(?:video|kanaler)\//i],
    ['nrk.no', ANY],
    ['dr.dk', /^\/drtv\/(?:se|episode|kanal)\//i],
    ['areena.yle.fi', /^\/(?:podcastit\/)?1-\d+/i],
    ['cbc.ca', /^\/(?:player\/play\/|listen\/)/i],
    ['pbs.org', /\/video\/[\w-]+/i],
    ['iview.abc.net.au', /^\/(?:video|show)\//i],
    ['sbs.com.au', /\/ondemand\/(?:watch|video)\//i]
  ];

  // The address yt-dlp gets: a YouTube video as its plain watch address (a &list= would make yt-dlp take the whole
  // playlist), any other page as it is, without its #hash
  function pageLink(pageUrl) {
    let u;
    try { u = new URL(pageUrl); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    const site = SITES.find(([d]) => host === d || host.endsWith(`.${d}`));
    if (!site || !site[1].test(u.pathname + u.search)) return null;
    let url = u.href.split('#')[0];
    if (/(?:^|\.)youtube\.com$/.test(host) && u.pathname === '/watch') {
      const v = u.searchParams.get('v');
      if (/^[\w-]{11}$/.test(v || '')) url = `${u.origin}/watch?v=${v}`;
    }
    return { url: url, referer: u.origin };
  }

  let A = null; // popup.js's functions, given to init()
  let strip = null;
  let shownFor = null;

  const safe = (fn, fallback) => { try { return fn(); } catch (e) { return fallback; } };

  function button(label, cls, title, text, done) {
    const b = document.createElement('button');
    b.className = `action-btn ${cls}`;
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', () => {
      const t = safe(text, '');
      if (!t) return;
      navigator.clipboard.writeText(t).then(() => safe(() => A.triggerCopied(b, done || '✓ Copied')));
    });
    return b;
  }

  // One "Link: ..." line of the strip
  function detail(label, value) {
    const row = document.createElement('div');
    row.className = 'x4-detail';
    const k = document.createElement('span');
    k.className = 'x4-key';
    k.textContent = label;
    const v = document.createElement('span');
    v.className = 'x4-value';
    v.textContent = value;
    row.append(k, v);
    return { row, v };
  }

  // The name comes in after the popup opened (the page's metadata is read then) and can change with the tab's
  // title: the shown name follows it
  let nameValue = null;
  let nameOf = null;
  function refreshName() {
    if (!nameValue || !nameOf) return;
    const n = safe(nameOf, '');
    if (nameValue.textContent !== n) nameValue.textContent = n;
  }

  // Shown, hidden or refreshed whenever popup.js updates the page's state (see applyExcludedUI)
  function update() {
    if (!A) return;
    const link = pageLink(safe(() => A.pageUrl(), ''));
    const key = link ? `${link.url}|${link.referer}` : '';
    if (key === shownFor) { refreshName(); return; }
    shownFor = key;
    if (!link) { strip.style.display = 'none'; strip.replaceChildren(); nameValue = null; nameOf = null; return; }
    const name = () => A.getVideoName(link.url);
    const label = document.createElement('span');
    label.className = 'x4-label';
    label.textContent = '🌐 This page is supported by yt-dlp, copy here the page and referal';
    const actions = document.createElement('span');
    actions.className = 'x4-actions';
    actions.append(
      button('Copy', 'btn-copy', 'Copy the page address', () => link.url),
      button('+ Ref', 'btn-piped', 'Copy the page address and the site as Referer (URL|Ref)', () => `${link.url}|${link.referer}`),
      button('+ Name', 'btn-piped', 'Copy the page address, the site as Referer and the video name (URL|Ref|Name)', () => `${link.url}|${link.referer}|${name()}`),
      button('yt-dlp', 'btn-ytdlp', 'Copy the yt-dlp command for the page', () => A.ytdlpCommand(link.url, link.referer), '✓ Cmd')
    );
    const details = document.createElement('div');
    details.className = 'x4-details';
    const nameRow = detail('Name', '');
    details.append(detail('Link', link.url).row, detail('Referer', link.referer).row, nameRow.row);
    nameValue = nameRow.v;
    nameOf = name;
    refreshName();
    strip.replaceChildren(label, actions, details);
    strip.style.display = 'flex';
  }

  function init(api) {
    A = api;
    strip = document.getElementById('x4PageStrip');
    if (!strip) { A = null; return; }
    update();
    setInterval(refreshName, 1000);
  }

  globalThis.__VLE_X4_POPUP__ = { init, update, pageLink };
})();
