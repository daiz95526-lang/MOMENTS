// Cross-platform production build for Private Archive (API mode).
// Ensures Sample media (`public/media`) is never copied into `dist/`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');

const env = { ...process.env, VITE_DATA_MODE: 'api' };

console.log('[build:api] Type-checking TypeScript project...');
execFileSync(process.execPath, [tscBin, '-b'], { cwd: rootDir, env, stdio: 'inherit' });

console.log('[build:api] Building Vite production bundle (VITE_DATA_MODE=api)...');
execFileSync(process.execPath, [viteBin, 'build'], { cwd: rootDir, env, stdio: 'inherit' });

const distMedia = path.join(rootDir, 'dist', 'media');
if (fs.existsSync(distMedia)) {
  throw new Error('ISOLATION_VIOLATION: dist/media unexpectedly exists in API-mode build.');
}
console.log('[build:api] Done. Built isolated API frontend in dist/ (zero sample media).');
