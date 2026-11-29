// i18n.js - The language of the popup, the player tab and the download tab. Loaded first in each of those pages.
//   English (the default when the browser's language is not one of the ten below): this file does nothing.
//   Another language: locales/keys.js (the English texts) and locales/<code>.js (the same texts, in the same order,
//   in that language) are loaded before the page's own scripts, and every English text the page shows (text,
//   title, placeholder) is replaced as it appears. Only whole texts listed there are replaced; links, names,
//   commands and everything copied or exported stay exactly as they are.
// ⚙ Settings > 🌐 Language: Auto (the browser's language) or one of the languages. Kept in chrome.storage.local
// (uiLanguage), with a copy in this extension's localStorage so the page can load its language before it draws.
(function () {
  const LANGS = { en: 'English', es: 'Español', pt: 'Português', fr: 'Français', de: 'Deutsch', it: 'Italiano', ru: 'Русский', zh: '中文 (简体)', ja: '日本語', ko: '한국어' };
  const CACHE = 'vleUiLanguage';
  const fromBrowser = () => {
    let l = '';
    try { l = (chrome.i18n && chrome.i18n.getUILanguage && chrome.i18n.getUILanguage()) || navigator.language || ''; } catch (e) { l = navigator.language || ''; }
    const base = String(l).toLowerCase().split(/[-_]/)[0];
    return LANGS[base] ? base : 'en';
  };
  const resolve = (choice) => (choice && choice !== 'auto' && LANGS[choice] ? choice : fromBrowser());
  let choice = 'auto';
  try { choice = localStorage.getItem(CACHE) || 'auto'; } catch (e) {}
  const lang = resolve(choice);

  // ---- the dictionary --------------------------------------------------------------------------------------------
  let text = null; // English text -> translated
  let html = null; // English innerHTML (notes with <strong>) -> translated
  const patterns = []; // [regex, translated with {0}..., which parts to translate too, English]
  const htmlPatterns = []; // the same, for notes with <strong> and a value in them
  const esc = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/[{}]/g, (c) => `\\${c}`);
  function build() {
    const keys = globalThis.__VLE_I18N_KEYS__;
    const words = globalThis.__VLE_LOCALE__;
    if (!Array.isArray(keys) || !words || !Array.isArray(words.texts)) return false;
    text = new Map();
    html = new Map();
    keys.forEach((k, i) => {
      const t = words.texts[i];
      if (typeof k !== 'string' || typeof t !== 'string' || !t || t === k) return;
      const isHtml = /<[a-z]/i.test(k);
      if (/\{t?\d\}/.test(k)) {
        const order = [];
        const re = new RegExp(`^${esc(k).replace(/\\\{(t?)(\d)\\\}/g, (m, tr, n) => { order.push({ n: +n, tr: !!tr }); return '(.+?)'; })}$`);
        (isHtml ? htmlPatterns : patterns).push([re, t, order, k]);
      } else if (isHtml) html.set(k, t);
      else text.set(k, t);
    });
    return true;
  }
  // a note's innerHTML (<strong> in it) in the language, or null
  function htmlOf(e) {
    if (!e.firstElementChild) return null;
    const inner = e.innerHTML;
    if (html.has(inner)) return html.get(inner);
    for (const [re, t] of htmlPatterns) {
      const m = re.exec(inner);
      if (m) return t.replace(/\{t?(\d)\}/g, (x, n) => (m[+n + 1] !== undefined ? m[+n + 1] : x));
    }
    return null;
  }
  const cache = new Map();
  function translate(s, depth) {
    const key = s.trim();
    if (!key || key.length > 800 || !/[A-Za-z]/.test(key)) return null;
    if (cache.has(key)) { const c = cache.get(key); return c === null ? null : s.replace(key, () => c); }
    let out = text.has(key) ? text.get(key) : null;
    if (out === null) {
      for (const [re, t, order] of patterns) {
        const m = re.exec(key);
        if (!m) continue;
        const parts = [];
        order.forEach((o, i) => {
          const v = m[i + 1];
          parts[o.n] = o.tr && (depth || 0) < 2 ? ((translate(v, (depth || 0) + 1) || v).trim()) : v;
        });
        out = t.replace(/\{t?(\d)\}/g, (x, n) => (parts[+n] !== undefined ? parts[+n] : x));
        break;
      }
    }
    if (cache.size < 5000) cache.set(key, out);
    return out === null ? null : s.replace(key, () => out);
  }
  // T() for code that builds its own texts (download.js): the template translated, {0}... left to fill
  function t(template) {
    if (!text) return template;
    if (text.has(template)) return text.get(template);
    const p = patterns.find((x) => x[3] === template);
    return p ? p[1].replace(/\{t(\d)\}/g, '{$1}') : template;
  }

  // ---- the page ----------------------------------------------------------------------------------------------------
  // never touched: what the page or the user named (card titles, links, names, commands, copied texts)
  const SKIP = '.card-title, .link-url, .x3-url, .x4-value, .x5-recent-text, code, pre, script, style, textarea, #scanOffHost, #title, #linkText, #refText, .job-name, [data-no-i18n]';
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  const written = new WeakMap(); // node -> the text this file wrote (so its own change is not looked at again)
  const skipped = (node) => {
    const e = node.nodeType === 1 ? node : node.parentElement;
    return !e || !!e.closest(SKIP);
  };
  function doText(node) {
    if (written.get(node) === node.data || skipped(node)) return;
    const out = translate(node.data);
    if (out !== null && out !== node.data) { node.data = out; written.set(node, out); }
  }
  function doAttrs(e) {
    ATTRS.forEach((a) => {
      const v = e.getAttribute(a);
      if (!v) return;
      const mark = `__i18n_${a}`;
      if (e[mark] === v) return;
      const out = translate(v);
      if (out !== null && out !== v) { e.setAttribute(a, out); e[mark] = out; }
    });
    if (e.tagName === 'INPUT' && (e.type === 'button' || e.type === 'submit') && e.value) {
      const out = translate(e.value);
      if (out !== null) e.value = out;
    }
  }
  function doTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (skipped(root)) return;
      const h = htmlOf(root);
      if (h !== null) { root.innerHTML = h; return; }
      doAttrs(root);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    let n = walker.nextNode();
    while (n) {
      if (n.nodeType === 3) doText(n);
      else {
        const h = htmlOf(n);
        if (h !== null) {
          n.innerHTML = h;
          n = walker.nextSibling() || walker.nextNode();
          continue;
        }
        doAttrs(n);
      }
      n = walker.nextNode();
    }
  }
  function watch() {
    doTree(document.documentElement);
    new MutationObserver((list) => {
      list.forEach((m) => {
        if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') { if (!skipped(m.target)) doAttrs(m.target); }
        else {
          m.addedNodes.forEach((a) => doTree(a));
          // a note whose innerHTML was set: its element is the target
          if (m.target.nodeType === 1 && m.addedNodes.length && !skipped(m.target)) { const h = htmlOf(m.target); if (h !== null) m.target.innerHTML = h; }
        }
      });
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  // ---- ⚙ Settings > 🌐 Language (in the popup) -----------------------------------------------------------------
  function addSetting() {
    const modal = document.querySelector('#settingsModal .settings-modal');
    if (!modal || document.getElementById('setUiLanguage')) return;
    const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
    const row = mk('div', 'setting-row');
    row.dataset.x3 = '1'; // add-on markup (tests/run.js compares the popup without it)
    const info = mk('div', 'setting-text');
    info.append(mk('div', 'setting-name', '🌐 Language'), mk('div', 'setting-hint', 'The language of the popup, the player and the download tab. Auto: the language of the browser. Links, names and copied texts are never translated.'));
    const sel = mk('select', 'mode-select');
    sel.id = 'setUiLanguage';
    const auto = mk('option', '', `Auto (${LANGS[fromBrowser()]})`);
    auto.value = 'auto';
    sel.appendChild(auto);
    Object.keys(LANGS).forEach((code) => {
      const o = mk('option', '', LANGS[code]);
      o.value = code;
      o.dataset.noI18n = '1';
      sel.appendChild(o);
    });
    sel.value = LANGS[choice] ? choice : 'auto';
    row.append(info, sel);
    const first = modal.querySelector('.setting-row');
    modal.insertBefore(row, first ? first.nextSibling : null);
    sel.addEventListener('change', () => {
      const v = sel.value;
      try { localStorage.setItem(CACHE, v); } catch (e) {}
      chrome.storage.local.set({ uiLanguage: v }, () => { if (resolve(v) !== lang) location.reload(); });
    });
  }

  globalThis.__VLE_I18N__ = Object.freeze({ lang: lang, languages: LANGS, t: t, translate: (s) => (text ? translate(String(s)) || String(s) : String(s)) });

  // the setting is kept in chrome.storage.local: when the copy here differs (cleared, or changed in another page),
  // take it and draw the page again once
  try {
    chrome.storage.local.get({ uiLanguage: 'auto' }, (res) => {
      const saved = (res && res.uiLanguage) || 'auto';
      if (saved === choice) return;
      try { localStorage.setItem(CACHE, saved); } catch (e) {}
      choice = saved;
      const sel = document.getElementById('setUiLanguage');
      if (sel) sel.value = LANGS[saved] ? saved : 'auto';
      if (resolve(saved) !== lang) location.reload();
    });
  } catch (e) {}

  const ready = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn());
  ready(addSetting);
  if (lang === 'en') return;
  // the texts, before the page's own scripts run (this file is a parser-inserted script: document.write keeps order)
  const dir = (document.currentScript && document.currentScript.src) ? new URL('locales/', document.currentScript.src).href : 'locales/';
  // (no inline script in extension pages: the language file calls __VLE_I18N_START__ itself, at its end)
  document.write(`<script src="${dir}keys.js"></script><script src="${dir}${lang}.js"></script>`);
  globalThis.__VLE_I18N_START__ = () => {
    delete globalThis.__VLE_I18N_START__;
    if (!build()) return;
    document.documentElement.lang = lang;
    watch();
  };
})();
