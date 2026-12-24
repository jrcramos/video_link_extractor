// addon8-worker.js - Background part of the side panel (panel.html): ⚙ Settings > "📌 Toolbar icon opens".
// Loaded at the end of background.js. Until that setting is changed nothing here runs, and the icon opens the popup.
(function () {
  if (!chrome.sidePanel || !chrome.sidePanel.setPanelBehavior || !chrome.storage || !chrome.storage.local) return;
  const apply = (value) => {
    const panel = value === 'panel';
    // Chrome opens the panel on a click only when the icon has no popup. The popup goes last, so the icon always opens
    // one of the two.
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: panel })
      .then(() => chrome.action.setPopup({ popup: panel ? '' : 'popup.html' }))
      .catch(() => {});
  };
  chrome.storage.local.get({ iconOpens: '' }, (res) => { if (res && res.iconOpens) apply(res.iconOpens); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.iconOpens) apply(changes.iconOpens.newValue);
  });
  // wakes this worker when the browser starts, so the first click already opens the right one
  if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(() => {});
})();
