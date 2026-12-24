// panel.js - The side panel (panel.html): the popup's page for the tab you are on, following you from tab to tab.
// Each tab gets a view of its own (popup.html?tab=<id> in a frame), so its ticks, filter and search are still there
// when you come back to it. Only the last few views are kept. A panel belongs to one window.
(function () {
  const OWN = chrome.runtime.getURL('');
  const MAX_VIEWS = 5;
  const views = new Map(); // tabId -> { frame, ready }, the one shown last at the end
  let windowId = null;
  let current = null; // the tab the panel is on
  let asked = 0;

  // As opening the popup does: the page is looked through again
  const scan = (tabId) => chrome.tabs.sendMessage(tabId, { action: 'forceContentScan' }, () => void chrome.runtime.lastError);

  // A ▶ Play preview ends when you leave its tab, as it does when the popup closes
  const stopPreviews = (view) => {
    try { view.frame.contentDocument.querySelectorAll('.btn-preview.active').forEach((b) => b.click()); } catch (e) {}
  };

  const drop = (tabId) => {
    const view = views.get(tabId);
    if (!view) return;
    views.delete(tabId);
    view.frame.remove();
  };

  // The old view stays until the new one can be shown
  const reveal = () => {
    const view = views.get(current);
    if (!view || !view.ready) return;
    views.forEach((other) => {
      if (other === view || !other.frame.classList.contains('on')) return;
      stopPreviews(other);
      other.frame.classList.remove('on');
    });
    view.frame.classList.add('on');
  };

  function show(tabId) {
    current = tabId;
    let view = views.get(tabId);
    if (view) {
      views.delete(tabId);
      views.set(tabId, view);
      reveal();
      scan(tabId);
      return;
    }
    view = { frame: document.createElement('iframe'), ready: false };
    views.set(tabId, view);
    view.frame.addEventListener('load', () => { view.ready = true; reveal(); });
    view.frame.src = `popup.html?tab=${tabId}`;
    document.body.appendChild(view.frame);
    for (const old of [...views.keys()]) {
      if (views.size <= MAX_VIEWS) break;
      if (!views.get(old).frame.classList.contains('on')) drop(old);
    }
  }

  // The player and download tabs this extension opens have no list: the one they were opened from stays
  function follow(tabId) {
    const turn = ++asked;
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || !tab || turn !== asked) return;
      if (current !== null && (tab.pendingUrl || tab.url || '').startsWith(OWN)) return;
      if (tabId !== current) show(tabId);
    });
  }

  chrome.windows.getCurrent((w) => {
    if (chrome.runtime.lastError || !w) return;
    windowId = w.id;
    chrome.tabs.query({ active: true, windowId: windowId }, (tabs) => { if (tabs && tabs[0]) follow(tabs[0].id); });
  });
  chrome.tabs.onActivated.addListener((info) => { if (info.windowId === windowId) follow(info.tabId); });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => { if (tabId === current && changeInfo.status === 'complete') scan(tabId); });
  chrome.tabs.onRemoved.addListener(drop);
  chrome.tabs.onReplaced.addListener((added, removed) => { drop(removed); if (removed === current) show(added); });

  // Settings the popup reads only when it opens: the views not on screen start again with the new ones
  const READ_ONCE = ['theme', 'bestOnly', 'uiLanguage', 'mobileScanMode'];
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !READ_ONCE.some((k) => changes[k])) return;
    [...views.keys()].forEach((id) => { if (id !== current) drop(id); });
  });
})();
