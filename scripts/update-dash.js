#!/usr/bin/env node
// Update the vendored dash.all.min.js from the npm registry (zero external dependencies, Node 18+).
// Usage:
//   node scripts/update-dash.js            # update to latest dashjs if newer
//   node scripts/update-dash.js --check    # check installed vs latest without modifying files
//   node scripts/update-dash.js --force    # re-download even if already on the target version
//   node scripts/update-dash.js 5.3.0      # install a specific version
'use strict';
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const DASH_FILE = path.join(ROOT, 'dash.all.min.js');
const README_FILE = path.join(ROOT, 'README.md');
const REGISTRY = 'https://registry.npmjs.org/dashjs';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const force = args.includes('--force');
const targetArg = args.find((a) => !a.startsWith('-')) || 'latest';

function readCurrentVersion() {
  if (fs.existsSync(README_FILE)) {
    const m = fs.readFileSync(README_FILE, 'utf8').match(/dash\.js \*\*([0-9]+\.[0-9]+\.[0-9]+[^\s*]*)\*\*/);
    if (m) return m[1];
  }
  if (fs.existsSync(DASH_FILE)) {
    const m = fs.readFileSync(DASH_FILE, 'utf8').match(/version\s*[:=]\s*["']([0-9]+\.[0-9]+\.[0-9]+)["']/i);
    if (m) return m[1];
  }
  return 'none';
}

function verifyIntegrity(buf, dist) {
  if (dist && typeof dist.integrity === 'string' && dist.integrity.includes('-')) {
    const [algo, expected] = dist.integrity.split('-', 2);
    const actual = crypto.createHash(algo).update(buf).digest('base64');
    if (actual !== expected) throw new Error(`Integrity mismatch (${algo}): expected ${expected}, got ${actual}`);
    return algo;
  }
  if (dist && typeof dist.shasum === 'string') {
    const actual = crypto.createHash('sha1').update(buf).digest('hex');
    if (actual !== dist.shasum) throw new Error(`SHA-1 mismatch: expected ${dist.shasum}, got ${actual}`);
    return 'sha1';
  }
  throw new Error('Registry metadata missing integrity/shasum checksum');
}

function umdCandidates(meta) {
  const list = [];
  const exp = meta && meta.exports && meta.exports['.'];
  if (exp && typeof exp === 'object') {
    for (const k of ['script', 'browser', 'require']) {
      if (typeof exp[k] === 'string' && /umd|dash\.all\.min\.js$/i.test(exp[k])) {
        list.push('package/' + exp[k].replace(/^\.\//, ''));
      }
    }
  }
  list.push('package/dist/modern/umd/dash.all.min.js', 'package/dist/dash.all.min.js');
  return Array.from(new Set(list));
}

async function main() {
  const current = readCurrentVersion();
  const metaUrl = `${REGISTRY}/${encodeURIComponent(targetArg)}`;
  const res = await fetch(metaUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`npm registry returned HTTP ${res.status} for ${metaUrl}`);
  const meta = await res.json();
  const target = meta.version;
  const tarballUrl = meta.dist && meta.dist.tarball;
  if (!target || !tarballUrl) throw new Error('Unexpected npm registry response (missing version or tarball URL)');

  console.log(`Installed: dash.js ${current}`);
  console.log(`Target:    dash.js ${target}${targetArg === 'latest' ? ' (latest)' : ''}`);

  if (checkOnly) {
    if (current === target && fs.existsSync(DASH_FILE)) console.log('Up to date.');
    else console.log(`Update available: ${current} -> ${target}\nRelease notes: https://github.com/Dash-Industry-Forum/dash.js/releases`);
    return;
  }

  if (current === target && fs.existsSync(DASH_FILE) && !force) {
    console.log('Already up to date (pass --force to re-download).');
    return;
  }

  console.log(`Downloading ${tarballUrl} ...`);
  const tgzRes = await fetch(tarballUrl);
  if (!tgzRes.ok) throw new Error(`Tarball download failed: HTTP ${tgzRes.status}`);
  const tgzBuf = Buffer.from(await tgzRes.arrayBuffer());
  const algo = verifyIntegrity(tgzBuf, meta.dist);
  console.log(`Verified ${algo} integrity (${(tgzBuf.length / 1024).toFixed(0)} KB).`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vle-dash-'));
  try {
    const tgzPath = path.join(tmp, 'dashjs.tgz');
    fs.writeFileSync(tgzPath, tgzBuf);
    let extracted = '';
    for (const candidate of umdCandidates(meta)) {
      try {
        execFileSync('tar', ['-xzf', tgzPath, '-C', tmp, candidate], { stdio: 'ignore' });
        const full = path.join(tmp, ...candidate.split('/'));
        if (fs.existsSync(full)) { extracted = full; break; }
      } catch (e) {}
    }
    if (!extracted) throw new Error('dash.all.min.js not found in tarball');
    const js = fs.readFileSync(extracted, 'utf8');
    if (js.length < 100000) throw new Error(`Extracted dash.all.min.js looks too small (${js.length} bytes)`);
    new vm.Script(js, { filename: 'dash.all.min.js' }); // syntax check

    const tmpOut = `${DASH_FILE}.tmp`;
    fs.writeFileSync(tmpOut, js, 'utf8');
    fs.renameSync(tmpOut, DASH_FILE);
    console.log(`Updated dash.all.min.js (${(js.length / 1024).toFixed(0)} KB).`);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }

  if (fs.existsSync(README_FILE)) {
    const readme = fs.readFileSync(README_FILE, 'utf8');
    const updated = readme.replace(/dash\.js \*\*([0-9]+\.[0-9]+\.[0-9]+[^\s*]*)\*\*/, `dash.js **${target}**`);
    if (updated !== readme) {
      fs.writeFileSync(README_FILE, updated, 'utf8');
      console.log(`Updated README.md version label to ${target}.`);
    }
  }

  console.log('Done. Reload the extension and test ▶ Play on a DASH (.mpd) stream (or run tests/x6.js).');
}

main().catch((e) => {
  console.error('Error:', e.message || e);
  process.exitCode = 1;
});
