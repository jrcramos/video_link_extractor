// addon7-rules.js - The patterns of ⚙ Settings > "🎯 Also list addresses matching" and "🙈 Hide links matching"
// (module 26), shared by the popup (addon7-popup.js) and the background worker (addon7-worker.js). Both lists are
// empty unless you fill them in, and an empty list changes nothing.
//   One pattern per line; empty lines and lines starting with # are skipped.
//   example.com/api/*/stream   * stands for any text; the pattern may match anywhere in the address, any case
//   /regular expression/i      a JavaScript regular expression (flags i, m, s, u). When it has ( ) groups, the address
//                              listed is what the groups matched, joined (e.g. the address without a byte range)
(function (root) {
  if (root.__VLE_X7_RULES__) return;
  const MAX_RULES = 50;
  const MAX_LEN = 500;

  function compileLine(raw) {
    const line = String(raw || '').trim();
    if (!line || line.startsWith('#')) return null;
    if (line.length > MAX_LEN) return { bad: true, line: line };
    const rx = /^\/(.+)\/([a-z]*)$/.exec(line);
    try {
      if (rx) {
        const flags = Array.from(new Set(rx[2].replace(/[^imsu]/g, '').split(''))).join('');
        const re = new RegExp(rx[1], flags);
        return { re: re, groups: new RegExp(`${rx[1]}|`, flags).exec('').length > 1, line: line };
      }
      const body = line.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('.*');
      return { re: new RegExp(body, 'i'), groups: false, line: line };
    } catch (e) {
      return { bad: true, line: line };
    }
  }

  // lines -> { rules, bad: [lines that are not a valid pattern] }
  function compile(lines) {
    const rules = [];
    const bad = [];
    (Array.isArray(lines) ? lines : String(lines || '').split(/\r?\n/)).forEach((l) => {
      const r = compileLine(l);
      if (!r) return;
      if (r.bad) bad.push(r.line);
      else if (rules.length < MAX_RULES) rules.push(r);
    });
    return { rules: rules, bad: bad };
  }

  // The lines kept in storage: trimmed, no empty ones, at most MAX_RULES patterns
  function clean(text) {
    return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, MAX_RULES + 20).map((l) => l.slice(0, MAX_LEN));
  }

  // The first rule matching url -> the address to list ('' when none matches, or what the groups give is not a web
  // address)
  function match(rules, url) {
    if (!rules || !rules.length || typeof url !== 'string' || url.length > 4000) return '';
    for (const r of rules) {
      r.re.lastIndex = 0;
      const m = r.re.exec(url);
      if (!m) continue;
      if (!r.groups) return url;
      const joined = m.slice(1).filter((s) => typeof s === 'string' && s).join('');
      if (!joined) return url;
      try {
        const out = new URL(joined, url).href;
        return /^https?:\/\//i.test(out) ? out : '';
      } catch (e) {
        return '';
      }
    }
    return '';
  }

  const matches = (rules, url) => !!(rules && rules.length && typeof url === 'string' && rules.some((r) => { r.re.lastIndex = 0; return r.re.test(url); }));

  // Module 23: the address of the whole file for a piece whose address names its bytes (?bytestart=0&byteend=812345),
  // or '' for any other address. Also tells the popup's ⭐ Best only which links are pieces of a listed file.
  const RANGE_PAIRS = [['bytestart', 'byteend'], ['byte_start', 'byte_end']];
  const RANGE_SINGLE = ['bytes', 'byterange'];
  const wholeFileUrl = (raw) => {
    let u;
    try { u = new URL(raw); } catch (e) { return ''; }
    let changed = false;
    RANGE_PAIRS.forEach(([start, end]) => {
      if (!/^\d+$/.test(u.searchParams.get(start) || '')) return;
      if (u.searchParams.has(end) && !/^\d*$/.test(u.searchParams.get(end) || '')) return;
      u.searchParams.delete(start);
      u.searchParams.delete(end);
      changed = true;
    });
    RANGE_SINGLE.forEach((p) => {
      if (!/^\d+-\d*$/.test(u.searchParams.get(p) || '')) return;
      u.searchParams.delete(p);
      changed = true;
    });
    if (!changed) return '';
    u.hash = '';
    return u.href;
  };

  root.__VLE_X7_RULES__ = Object.freeze({ compile, clean, match, matches, wholeFileUrl, MAX_RULES });
})(typeof globalThis !== 'undefined' ? globalThis : self);
