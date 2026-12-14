/**
 * Safe temporary-artifact cleaner for MOMENTS. 此刻.
 *
 * Cleans ONLY confirmed regenerable transient artifacts inside the repository:
 *   - .moments-tmp/
 *   - .wrangler/
 *   - dist-api/ & dist-sample/ & dist-public/
 *   - *.tsbuildinfo
 *
 * Never touches external archive directories, `dist/`, `node_modules/`, `public/`, or `.git/`.
 *
 * Usage:
 *   npm run clean:tmp -- --dry-run
 *   npm run clean:tmp
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const dryRun = process.argv.includes('--dry-run');

function hasReparsePoint(targetPath) {
  const lst = fs.lstatSync(targetPath);
  if (lst.isSymbolicLink()) return targetPath;
  if (!lst.isDirectory()) return null;
  const stack = [targetPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) return full;
      if (st.isDirectory()) stack.push(full);
    }
  }
  return null;
}

const candidates = [];
for (const rel of ['.moments-tmp', '.wrangler', 'dist-api', 'dist-sample', 'dist-public']) {
  const full = path.join(repoRoot, rel);
  if (fs.existsSync(full)) candidates.push({ path: full, label: rel });
}
for (const name of fs.readdirSync(repoRoot)) {
  if (name.endsWith('.tsbuildinfo')) {
    candidates.push({ path: path.join(repoRoot, name), label: name });
  }
}

let removed = 0;
let skipped = 0;
for (const item of candidates) {
  if (!fs.existsSync(item.path)) continue;
  const rp = hasReparsePoint(item.path);
  if (rp) {
    console.warn(`[SKIPPED: SYMLINK] ${item.label} contains symlink at ${rp}`);
    skipped += 1;
    continue;
  }
  if (dryRun) {
    console.log(`[DRY-RUN] would remove ${item.label}`);
  } else {
    fs.rmSync(item.path, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    console.log(`[CLEANED] ${item.label}`);
  }
  removed += 1;
}

console.log(`\n${dryRun ? 'Dry-run' : 'Cleanup'} summary: ${removed} target(s), ${skipped} skipped.`);
