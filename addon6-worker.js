// addon6-worker.js - Background part of the download tab (download.html, opened by ⬇ Download on an HLS / DASH /
// 🧩 segmented card). Loaded at the end of background.js; nothing the extension finds or copies changes.
//
// The download tab fetches the stream's playlist and pieces itself, so it needs what the page sent for them: the
// card's Referer (and Origin), and the request headers module 12 saw for the link (cookies, tokens, ...). Each
// download tab gets a session rule of its own, limited to that tab, like the player tab (player-worker.js); the
// rule goes when the tab closes or leaves the download page.
(function () {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateSessionRules) return;
  const RULE_BASE = 1600;
  const RULE_SPAN = 200;
  const PAGE_URL = chrome.runtime.getURL('download.html');
  const ownRule = (r) => r && r.id >= RULE_BASE && r.id < RULE_BASE + RULE_SPAN;
  const ruleOfTab = (rules, tabId) => rules.find((r) => ownRule(r) && r.condition && Array.isArray(r.condition.tabIds) && r.condition.tabIds.includes(tabId));
  // headers a rule may not set, or that the browser must set itself
  const NOT_SET = /^(?:host|content-length|connection|keep-alive|transfer-encoding|upgrade|range|if-.*|referer|accept-encoding|te|trailer|expect|sec-.*|proxy-.*)$/i;

  const headersFor = (mediaUrl, refererUrl, extra) => {
    const media = new URL(mediaUrl);
    let refOrigin = '';
    let refUrl = '';
    if (/^https?:\/\//i.test(refererUrl || '')) {
      try { refOrigin = new URL(refererUrl).origin; refUrl = refererUrl; } catch (e) {}
    }
    if (!refOrigin) {
      refOrigin = `https://${media.hostname}`;
      refUrl = `${refOrigin}/`;
    }
    const set = new Map([['referer', ['Referer', refUrl]], ['origin', ['Origin', refOrigin]]]);
    (Array.isArray(extra) ? extra : []).slice(0, 30).forEach((h) => {
      if (!Array.isArray(h) || typeof h[0] !== 'string' || typeof h[1] !== 'string') return;
      const name = h[0].trim();
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name) || NOT_SET.test(name)) return;
      set.set(name.toLowerCase(), [name, h[1].replace(/[\r\n]+/g, ' ').slice(0, 8000)]);
    });
    return {
      requestHeaders: [...set.values()].map(([header, value]) => ({ header: header, operation: 'set', value: value })),
      responseHeaders: [
        { header: 'Access-Control-Allow-Origin', operation: 'set', value: '*' },
        { header: 'Access-Control-Allow-Methods', operation: 'set', value: 'GET, HEAD, OPTIONS, POST' },
        { header: 'Access-Control-Allow-Headers', operation: 'set', value: '*' }
      ]
    };
  };

  const prepare = async (tabId, mediaUrl, refererUrl, extra) => {
    if (!/^https?:\/\//i.test(mediaUrl || '')) return false;
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    let id = (ruleOfTab(rules, tabId) || {}).id || 0;
    if (!id) {
      const used = new Set(rules.map((r) => r.id));
      for (let i = RULE_BASE; i < RULE_BASE + RULE_SPAN && !id; i++) if (!used.has(i)) id = i;
    }
    if (!id) return false;
    const rule = (headers) => ({
      id: id,
      priority: 3, // above the popup's rule 1001, which also matches this extension's own requests
      action: { type: 'modifyHeaders', ...headers },
      condition: { tabIds: [tabId], resourceTypes: ['xmlhttprequest', 'media', 'other'] }
    });
    try {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id], addRules: [rule(headersFor(mediaUrl, refererUrl, extra))] });
    } catch (e) {
      // a header the browser refuses: the Referer / Origin alone
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id], addRules: [rule(headersFor(mediaUrl, refererUrl, []))] });
    }
    return true;
  };

  const dropRule = async (tabId) => {
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    const mine = ruleOfTab(rules, tabId);
    if (mine) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [mine.id] });
  };

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || request.action !== 'x6PrepareDownload') return false;
    const tabId = sender && sender.tab ? sender.tab.id : -1;
    // only this extension's download page may ask
    if (tabId < 0 || typeof sender.url !== 'string' || !sender.url.startsWith(PAGE_URL)) {
      sendResponse({ ok: false });
      return false;
    }
    prepare(tabId, request.mediaUrl, request.refererUrl, request.headers)
      .then((ok) => sendResponse({ ok: ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => { dropRule(tabId).catch(() => {}); });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url && !changeInfo.url.startsWith(PAGE_URL)) dropRule(tabId).catch(() => {});
  });
})();
