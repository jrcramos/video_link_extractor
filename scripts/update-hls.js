#!/usr/bin/env node
// Update the vendored hls.min.js from the npm registry (zero external dependencies, Node 18+).
// Usage:
//   node scripts/update-hls.js            # update to latest hls.js if newer
//   node scripts/update-hls.js --check    # check installed vs latest without modifying files
//   node scripts/update-hls.js --force    # re-download even if already on the target version
//   node scripts/update-hls.js 1.7.4      # install a specific version
'use strict';
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const HLS_FILE = path.join(ROOT, 'hls.min.js');
const README_FILE = path.join(ROOT, 'README.md');
const REGISTRY = 'https://registry.npmjs.org/hls.js';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const force = args.includes('--force');
const targetArg = args.find((a) => !a.startsWith('-')) || 'latest';

function readCurrentVersion() {
  if (fs.existsSync(README_FILE)) {
    const m = fs.readFileSync(README_FILE, 'utf8').match(/hls\.js \*\*([0-9]+\.[0-9]+\.[0-9]+[^\s*]*)\*\*/);
    if (m) return m[1];
  }
  if (fs.existsSync(HLS_FILE)) {
    const m = fs.readFileSync(HLS_FILE, 'utf8').match(/["']([0-9]+\.[0-9]+\.[0-9]+)["']/);
    if (m) return m[1];
  }
  return 'unknown';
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

async function main() {
  const current = readCurrentVersion();
  const metaUrl = `${REGISTRY}/${encodeURIComponent(targetArg)}`;
  const res = await fetch(metaUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`npm registry returned HTTP ${res.status} for ${metaUrl}`);
  const meta = await res.json();
  const target = meta.version;
  const tarballUrl = meta.dist && meta.dist.tarball;
  if (!target || !tarballUrl) throw new Error('Unexpected npm registry response (missing version or tarball URL)');

  console.log(`Installed: hls.js ${current}`);
  console.log(`Target:    hls.js ${target}${targetArg === 'latest' ? ' (latest)' : ''}`);

  if (checkOnly) {
    if (current === target) console.log('Up to date.');
    else console.log(`Update available: ${current} -> ${target}\nRelease notes: https://github.com/video-dev/hls.js/releases`);
    return;
  }

  if (current === target && !force) {
    console.log('Already up to date (pass --force to re-download).');
    return;
  }

  console.log(`Downloading ${tarballUrl} ...`);
  const tgzRes = await fetch(tarballUrl);
  if (!tgzRes.ok) throw new Error(`Tarball download failed: HTTP ${tgzRes.status}`);
  const tgzBuf = Buffer.from(await tgzRes.arrayBuffer());
  const algo = verifyIntegrity(tgzBuf, meta.dist);
  console.log(`Verified ${algo} integrity (${(tgzBuf.length / 1024).toFixed(0)} KB).`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vle-hls-'));
  try {
    const tgzPath = path.join(tmp, 'hls.tgz');
    fs.writeFileSync(tgzPath, tgzBuf);
    execFileSync('tar', ['-xzf', tgzPath, '-C', tmp, 'package/dist/hls.min.js']);
    const extracted = path.join(tmp, 'package', 'dist', 'hls.min.js');
    if (!fs.existsSync(extracted)) throw new Error('package/dist/hls.min.js not found in tarball');
    const js = fs.readFileSync(extracted, 'utf8');
    if (js.length < 100000) throw new Error(`Extracted hls.min.js looks too small (${js.length} bytes)`);
    new vm.Script(js, { filename: 'hls.min.js' }); // syntax check

    const tmpOut = `${HLS_FILE}.tmp`;
    fs.writeFileSync(tmpOut, js, 'utf8');
    fs.renameSync(tmpOut, HLS_FILE);
    console.log(`Updated hls.min.js (${(js.length / 1024).toFixed(0)} KB).`);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }

  if (fs.existsSync(README_FILE)) {
    const readme = fs.readFileSync(README_FILE, 'utf8');
    const updated = readme.replace(/hls\.js \*\*([0-9]+\.[0-9]+\.[0-9]+[^\s*]*)\*\*/, `hls.js **${target}**`);
    if (updated !== readme) {
      fs.writeFileSync(README_FILE, updated, 'utf8');
      console.log(`Updated README.md version label to ${target}.`);
    }
  }

  console.log('Done. Reload the extension and test ▶ Play on an HLS stream (or run tests/run.js).');
}

main().catch((e) => {
  console.error('Error:', e.message || e);
  process.exitCode = 1;
});
