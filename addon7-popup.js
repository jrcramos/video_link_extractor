// addon7-popup.js - Module 26 in the popup, loaded before popup.js (which calls it at marked places; without this file
// the popup works as before). Two boxes in ⚙ Settings, both empty unless you fill them in:
//   🎯 Also list addresses matching: requests of a page whose address matches are listed (addon7-worker.js)
//   🙈 Hide links matching: links whose address matches are left out of this popup's list, the copies and the
//      exports (they are still collected, and come back when the pattern is removed)
// Patterns: see addon7-rules.js. Kept in chrome.storage.local (matchRules, hideRules), like the other settings.
(function () {
  const R = globalThis.__VLE_X7_RULES__;
  if (!R) return;
  let A = null; // popup.js's functions, given to init()
  let hide = [];
  let hideLines = [];
  let matchLines = [];

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  // ---- the list the popup shows, without the hidden links
  function visible(list) {
    if (!hide.length || !Array.isArray(list)) return list;
    return list.filter((item) => !R.matches(hide, item && typeof item === 'object' ? item.url : item));
  }

  // ---- ⚙ Settings rows
  const rows = {};
  function row(id, name, hint, key) {
    const wrap = el('div', 'setting-row stacked');
    const text = el('div', 'setting-text');
    text.appendChild(el('div', 'setting-name', name));
    text.appendChild(el('div', 'setting-hint', hint));
    const warn = el('div', 'setting-hint x7-bad');
    warn.style.display = 'none';
    text.appendChild(warn);
    wrap.appendChild(text);
    const box = el('textarea', 'setting-sites');
    box.id = id;
    box.spellcheck = false;
    box.placeholder = key === 'matchRules' ? 'example.com/api/*/stream' : 'example.com/ads/*';
    box.addEventListener('change', () => save(key, box.value));
    wrap.appendChild(box);
    rows[key] = { box, warn };
    return wrap;
  }
  function showLines(key, lines) {
    const r = rows[key];
    if (!r) return;
    if (document.activeElement !== r.box) r.box.value = lines.join('\n');
    const bad = R.compile(lines).bad;
    r.warn.textContent = bad.length ? `⚠️ Not a valid pattern: ${bad[0]}` : '';
    r.warn.style.display = bad.length ? '' : 'none';
  }
  function save(key, text) {
    const lines = R.clean(text);
    apply(key, lines);
    if (chrome.storage && chrome.storage.local) chrome.storage.local.set({ [key]: lines });
  }
  function apply(key, lines, fromStorage) {
    const list = Array.isArray(lines) ? lines.filter((l) => typeof l === 'string') : [];
    if (key === 'matchRules') matchLines = list;
    else {
      const before = hideLines.join('\n');
      hideLines = list;
      hide = R.compile(list).rules;
      if (A && (before !== list.join('\n') || fromStorage)) { try { A.refresh(); } catch (e) {} }
    }
    showLines(key, list);
  }

  function addRows() {
    const modal = document.querySelector('#settingsModal .settings-modal');
    if (!modal || modal.querySelector('#setMatchRules')) return;
    const note = Array.from(modal.children).filter((c) => c.classList.contains('qr-desc')).pop() || null;
    modal.insertBefore(row('setMatchRules', '🎯 Also list addresses matching',
      'One pattern per line: * stands for any text (example.com/api/*/stream), or a /regular expression/ whose ( ) groups, if it has any, give the address to list. Checked on every request of a page from now on.', 'matchRules'), note);
    modal.insertBefore(row('setHideRules', '🙈 Hide links matching',
      'Same patterns, one per line. Matching links are left out of this list, the copies and the exports; they are still collected.', 'hideRules'), note);
  }

  function init(api) {
    A = api;
    addRows();
    if (chrome.storage && chrome.storage.local) {
      chrome.storage.local.get({ matchRules: [], hideRules: [] }, (res) => {
        apply('matchRules', res && res.matchRules);
        apply('hideRules', res && res.hideRules, !!(res && Array.isArray(res.hideRules) && res.hideRules.length));
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.matchRules) apply('matchRules', changes.matchRules.newValue);
        if (changes.hideRules) apply('hideRules', changes.hideRules.newValue);
      });
    }
  }

  globalThis.__VLE_X7_POPUP__ = { init, visible, wholeFileUrl: R.wholeFileUrl };
})();
