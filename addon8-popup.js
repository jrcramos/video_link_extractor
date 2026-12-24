// addon8-popup.js - 📌 The side panel, loaded before popup.js (without this file the popup works as before):
//   📌 button        opens the side panel (panel.html) beside the page. It stays open while you use the page.
//   ⚙ Settings      "📌 Toolbar icon opens": the popup (default) or the side panel (addon8-worker.js)
// Inside the panel this same page is shown once for each tab (popup.html?tab=<id>, see panel.js), without the button.
(function () {
  const inPanel = new URLSearchParams(location.search).has('tab');
  if (inPanel) document.documentElement.classList.add('in-panel'); // the panel's size (popup.html)
  if (!chrome.sidePanel || !chrome.sidePanel.open) return; // older Chrome

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    e.dataset.x3 = '1'; // add-on markup (tests/run.js compares the popup without it)
    return e;
  };

  function addButton() {
    const settingsBtn = document.getElementById('settingsBtn');
    if (!settingsBtn) return;
    let windowId = null; // known before the click: Chrome opens the panel only straight from a click
    chrome.windows.getCurrent((w) => { if (!chrome.runtime.lastError && w) windowId = w.id; });
    const btn = el('button', 'btn btn-secondary settings-btn', '📌');
    btn.id = 'x8PanelBtn';
    btn.title = 'Open in the side panel: it stays open while you use the page';
    btn.addEventListener('click', () => {
      if (windowId !== null) chrome.sidePanel.open({ windowId: windowId }).then(() => window.close(), () => {});
    });
    settingsBtn.parentNode.insertBefore(btn, settingsBtn);
  }

  function addSetting() {
    const count = document.getElementById('setIconCount');
    const before = count && count.closest('.setting-row');
    if (!before) return;
    const row = el('div', 'setting-row');
    const text = el('div', 'setting-text');
    text.append(el('div', 'setting-name', '📌 Toolbar icon opens'),
      el('div', 'setting-hint', 'The side panel stays open beside the page and shows the list of the tab you are on. The popup closes when you click the page.'));
    const sel = el('select', 'mode-select');
    sel.id = 'setIconOpens';
    [['popup', 'The popup'], ['panel', 'The side panel']].forEach(([value, label]) => {
      const o = el('option', '', label);
      o.value = value;
      sel.appendChild(o);
    });
    row.append(text, sel);
    before.parentNode.insertBefore(row, before);
    const show = (value) => { sel.value = value === 'panel' ? 'panel' : 'popup'; };
    chrome.storage.local.get({ iconOpens: '' }, (res) => show(res && res.iconOpens));
    chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.iconOpens) show(changes.iconOpens.newValue); });
    sel.addEventListener('change', () => chrome.storage.local.set({ iconOpens: sel.value }));
  }

  if (!inPanel) addButton();
  addSetting();
})();
