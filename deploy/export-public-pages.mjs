// Export and audit the Public Demo Edition static bundle (e.g. for Cloudflare Pages or static hosts).
// Usage: node deploy/export-public-pages.mjs [--out .moments-tmp/public-pages] [--skip-build]
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CF_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB per-file limit on Cloudflare Pages
const CF_MAX_FILES_WRANGLER = 20_000;
const CF_MAX_FILES_DASHBOARD = 1_000;

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outRel = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : '.moments-tmp/public-pages';
const outDir = path.resolve(rootDir, outRel);
const skipBuild = args.includes('--skip-build');

if (!skipBuild) {
  console.log(`[export-public-pages] Building Sample-mode static bundle into ${outRel} ...`);
  const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  execFileSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
    cwd: rootDir,
    env: { ...process.env, VITE_DATA_MODE: 'sample' },
    stdio: 'inherit',
  });
}

const headersSrc = path.join(rootDir, 'deploy', 'cloudflare-pages', '_headers');
if (!existsSync(headersSrc)) {
  throw new Error(`Missing Cloudflare Pages _headers template: ${headersSrc}`);
}
copyFileSync(headersSrc, path.join(outDir, '_headers'));

// Generate public credits.html from CREDITS.md so CC BY / CC BY-SA / OFL / NASA attribution
// requirements are directly accessible on the static site.
const creditsMd = readFileSync(path.join(rootDir, 'CREDITS.md'), 'utf8');
function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const LICENSE_URLS = {
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC BY-SA 3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC BY 3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC BY 2.0': 'https://creativecommons.org/licenses/by/2.0/',
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC0 1.0 Universal': 'https://creativecommons.org/publicdomain/zero/1.0/',
};
function renderLicenseCell(text) {
  const clean = text.trim();
  for (const [key, url] of Object.entries(LICENSE_URLS)) {
    if (clean === key || clean.startsWith(`${key} `) || clean.startsWith(`${key} (`)) {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(clean)}</a>`;
    }
  }
  return escapeHtml(clean);
}
function renderMdLinkCell(text) {
  const m = text.trim().match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
  if (m) {
    return `<a href="${escapeHtml(m[2])}" target="_blank" rel="noopener noreferrer">${escapeHtml(m[1])}</a>`;
  }
  return escapeHtml(text.trim());
}
function parseTableAfterHeading(md, headingPrefix) {
  const idx = md.indexOf(headingPrefix);
  if (idx < 0) throw new Error(`Missing heading in CREDITS.md: ${headingPrefix}`);
  const rest = md.slice(idx).split(/\r?\n/);
  const rows = [];
  let inTable = false;
  for (let i = 1; i < rest.length; i++) {
    const line = rest[i].trim();
    if (line.startsWith('## ')) break;
    if (line.startsWith('|')) {
      inTable = true;
      rows.push(line.slice(1, -1).split('|').map((c) => c.trim()));
    } else if (inTable) {
      break;
    }
  }
  return rows.slice(2);
}

const depRows = parseTableAfterHeading(creditsMd, '## 1. Runtime Software & Fonts');
const photoRows = parseTableAfterHeading(creditsMd, '## 2. Sample Photography');
const textureRows = parseTableAfterHeading(creditsMd, '## 3. 3D Earth Offline Satellite Textures');
const audioRows = parseTableAfterHeading(creditsMd, '## 4. Built-in Memory Cinema Soundtracks');

if (photoRows.length < 53) {
  throw new Error(`Expected >= 53 Wikimedia photo credit rows, found ${photoRows.length}`);
}

const creditsHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Asset Credits &amp; Licenses · MOMENTS. 此刻</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    :root { color-scheme: dark; --bg: #0c0d10; --panel: #15171c; --text: #eceae4; --muted: #a0a3ad; --border: rgba(255,255,255,0.1); --accent: #e8c79b; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif; background: var(--bg); color: var(--text); line-height: 1.65; }
    main { max-width: 1080px; margin: 0 auto; padding: 40px 24px 72px; }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 28px; }
    h1 { font-size: 1.5rem; margin: 0; font-weight: 600; letter-spacing: 0.02em; }
    h2 { font-size: 1.1rem; margin: 36px 0 12px; font-weight: 600; color: var(--accent); }
    p.note { color: var(--muted); font-size: 0.92rem; margin: 0 0 16px; }
    .notice { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 14px 18px; font-size: 0.9rem; color: var(--muted); margin-bottom: 24px; }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-weight: 500; white-space: nowrap; background: rgba(255,255,255,0.02); }
    tr:last-child td { border-bottom: none; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.82rem; color: #d6dae3; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>MOMENTS. 此刻 · Public Demo Credits &amp; Licenses</h1>
      <a href="/">← Back to MOMENTS</a>
    </header>
    <div class="notice">
      This is the static Public Demo Edition of <strong>MOMENTS. 此刻</strong>. It contains only licensed public photography, satellite Earth textures, original CC0 1.0 synthesized audio, and open-source/documented runtime libraries. Photographs and satellite textures have been resized and WebP-encoded for responsive web delivery; each asset remains licensed under its respective original license shown below.
    </div>

    <h2>1. Sample Photography (Wikimedia Commons &amp; NASA — ${photoRows.length} sets)</h2>
    <p class="note">Earth night overview (<code>globe</code>): NASA Goddard Space Flight Center · Public domain · <a href="https://commons.wikimedia.org/wiki/File:Black_Marble_-_Asia_and_Australia_(8246893143).jpg" target="_blank" rel="noopener noreferrer">Wikimedia Commons</a></p>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Asset ID</th><th>Original File</th><th>Author</th><th>License</th><th>Source</th></tr></thead>
        <tbody>
          ${photoRows
            .map(
              ([id, file, author, license, src]) =>
                `<tr><td><code>${escapeHtml(id.replace(/`/g, ''))}</code></td><td>${escapeHtml(file)}</td><td>${escapeHtml(author)}</td><td>${renderLicenseCell(license)}</td><td>${renderMdLinkCell(src)}</td></tr>`,
            )
            .join('\n          ')}
        </tbody>
      </table>
    </div>

    <h2>2. 3D Earth Offline Satellite Textures</h2>
    <p class="note">Satellite textures were locally downsampled, spatially tiled, and WebP-compressed for offline WebGL rendering while preserving original attribution and licenses.</p>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Files</th><th>Resolution</th><th>Source &amp; Author</th><th>License</th><th>Original Link</th></tr></thead>
        <tbody>
          ${textureRows
            .map(
              ([file, res, src, license, link]) =>
                `<tr><td><code>${escapeHtml(file.replace(/`/g, '').replace(/public\//g, ''))}</code></td><td>${escapeHtml(res.replace(/`/g, ''))}</td><td>${escapeHtml(src.replace(/`/g, ''))}</td><td>${renderLicenseCell(license.replace(/`/g, ''))}</td><td>${renderMdLinkCell(link)}</td></tr>`,
            )
            .join('\n          ')}
        </tbody>
      </table>
    </div>

    <h2>3. Built-in Memory Cinema Soundtracks (CC0 1.0 Universal)</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Audio File</th><th>Preset</th><th>Title</th><th>Duration / Tempo</th><th>License</th></tr></thead>
        <tbody>
          ${audioRows
            .map(
              ([file, preset, title, tempo, , license]) =>
                `<tr><td><code>${escapeHtml(file.replace(/`/g, '').replace(/public\//g, ''))}</code></td><td>${escapeHtml(preset.replace(/`/g, ''))}</td><td>${escapeHtml(title)}</td><td>${escapeHtml(tempo.replace(/`/g, ''))}</td><td>${renderLicenseCell(license)}</td></tr>`,
            )
            .join('\n          ')}
        </tbody>
      </table>
    </div>

    <h2>4. Runtime Software &amp; Fonts</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Package</th><th>Purpose</th><th>License</th></tr></thead>
        <tbody>
          ${depRows
            .map(
              ([name, purpose, license]) =>
                `<tr><td>${escapeHtml(name.replace(/`/g, ''))}</td><td>${escapeHtml(purpose)}</td><td>${escapeHtml(license)}</td></tr>`,
            )
            .join('\n          ')}
        </tbody>
      </table>
    </div>
  </main>
</body>
</html>
`;
writeFileSync(path.join(outDir, 'credits.html'), creditsHtml, 'utf8');

if (existsSync(path.join(outDir, '404.html'))) {
  throw new Error('Found unexpected 404.html in static output; remove it to keep SPA fallback.');
}

const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      const st = statSync(full);
      files.push({
        rel: path.relative(outDir, full).replace(/\\/g, '/'),
        size: st.size,
        full,
      });
    }
  }
}
walk(outDir);

const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
const maxFile = files.reduce((a, b) => (b.size > a.size ? b : a), { size: 0, rel: '' });
const oversized = files.filter((f) => f.size > CF_MAX_FILE_BYTES);
if (oversized.length > 0) {
  throw new Error(`Files exceed Cloudflare Pages 25 MiB limit: ${oversized.map((f) => f.rel).join(', ')}`);
}
if (files.length > CF_MAX_FILES_WRANGLER) {
  throw new Error(`File count ${files.length} exceeds Cloudflare Pages 20,000 file limit.`);
}

// License & asset scope audit against CREDITS.md
const mediaDirs = [...new Set(files.filter((f) => f.rel.startsWith('media/')).map((f) => f.rel.split('/')[1]))].sort();
const unlistedMedia = mediaDirs.filter((d) => d !== 'globe' && !creditsMd.includes(`\`${d}\``));
const textureFiles = files.filter((f) => f.rel.startsWith('textures/')).map((f) => f.rel).sort();
const isCreditedTile = (rel) =>
  /^textures\/earth\/tiles\/day-8k-r[01]-c[0-3]\.webp$/.test(rel) ||
  /^textures\/earth\/tiles\/east-asia-r[01]-c[01]\.webp$/.test(rel);
const unlistedTextures = textureFiles.filter(
  (t) => !creditsMd.includes(path.basename(t)) && !isCreditedTile(t),
);
const audioFiles = files.filter((f) => f.rel.startsWith('audio/')).map((f) => f.rel).sort();
const unexpectedAudio = audioFiles.filter(
  (a) =>
    ![
      'audio/cinema/everyday-moments.wav',
      'audio/cinema/into-nature.wav',
      'audio/cinema/manifest.json',
      'audio/cinema/urban-light.wav',
    ].includes(a),
);
const forbiddenExts = files.filter((f) => /\.(mp3|db|sqlite|pem|key|env|ts|tsx|py|sh|md)$/i.test(f.rel));

if (unlistedMedia.length) throw new Error(`Unlisted media directories not in CREDITS.md: ${unlistedMedia.join(', ')}`);
if (unlistedTextures.length) throw new Error(`Unlisted textures not in CREDITS.md: ${unlistedTextures.join(', ')}`);
if (unexpectedAudio.length) throw new Error(`Unexpected audio files in public bundle: ${unexpectedAudio.join(', ')}`);
if (forbiddenExts.length) {
  throw new Error(`Forbidden file types in public bundle: ${forbiddenExts.map((f) => f.rel).join(', ')}`);
}

// Generic secret / private leakage scan across all text assets
const forbiddenPatterns = [
  { name: 'local-endpoint', re: /127\.0\.0\.1|localhost:844/gi },
  { name: 'private-key', re: /BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY/g },
  { name: 'srv-path', re: /\/srv\/moments/gi },
];
if (process.env.MOMENTS_FORBIDDEN_PATTERNS) {
  for (const extra of process.env.MOMENTS_FORBIDDEN_PATTERNS.split(',').map((s) => s.trim()).filter(Boolean)) {
    forbiddenPatterns.push({ name: `custom:${extra}`, re: new RegExp(extra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') });
  }
}

const leaks = [];
const indexHtml = readFileSync(path.join(outDir, 'index.html'), 'utf8');
const entryMatch = indexHtml.match(/<script\b[^>]+src="(\/assets\/[^" ]+\.js)"/);
if (!entryMatch) throw new Error('Could not find main entry script in index.html');
const entryJs = readFileSync(path.join(outDir, entryMatch[1].slice(1)), 'utf8');
if (entryJs.includes('/api/v1')) {
  throw new Error(`Main entry bundle ${entryMatch[1]} unexpectedly references /api/v1`);
}

for (const f of files.filter((x) => /\.(js|css|html|json|svg)$/i.test(x.rel))) {
  const txt = readFileSync(f.full, 'utf8');
  for (const p of forbiddenPatterns) {
    if (p.re.test(txt)) leaks.push(`${f.rel} matched ${p.name}`);
  }
}
if (leaks.length) throw new Error(`Private/secret leakage detected:\n${leaks.join('\n')}`);

console.log(
  JSON.stringify(
    {
      status: 'PASS',
      outDir: outRel,
      fileCount: files.length,
      withinDashboardLimit: files.length <= CF_MAX_FILES_DASHBOARD,
      withinWranglerLimit: files.length <= CF_MAX_FILES_WRANGLER,
      totalMiB: +(totalBytes / 1048576).toFixed(2),
      maxFile: maxFile.rel,
      maxFileMiB: +(maxFile.size / 1048576).toFixed(3),
      mediaSets: mediaDirs.length,
      textures: textureFiles.length,
      audioFiles: audioFiles.length,
      creditsHtmlIncluded: existsSync(path.join(outDir, 'credits.html')),
      creditedPhotos: photoRows.length,
      creditedTextures: textureRows.length,
      entryScript: entryMatch[1],
      mainEntryReferencesApiV1: false,
    },
    null,
    2,
  ),
);
