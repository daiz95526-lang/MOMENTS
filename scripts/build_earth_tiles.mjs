/**
 * Non-destructively generates spatial WebP tiles from the existing 8K global and
 * 21K-equivalent East Asia Earth textures for Cesium-inspired viewport-first LOD streaming.
 *
 * Outputs (public/textures/earth/tiles/):
 * - day-8k-r{0..1}-c{0..3}.webp   : 4x2 grid of 2048x2048 tiles covering 8192x4096
 * - east-asia-r{0..1}-c{0..1}.webp: 2x2 grid of 1500x1200 tiles covering 3000x2400
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const earthDir = path.join(rootDir, 'public', 'textures', 'earth');
const tilesDir = path.join(earthDir, 'tiles');
fs.mkdirSync(tilesDir, { recursive: true });

const day8kSrc = path.join(earthDir, 'earth-day-8k.webp');
const eastAsiaSrc = path.join(earthDir, 'earth-east-asia-hd.webp');

async function main() {
  const dayMeta = await sharp(day8kSrc).metadata();
  if (dayMeta.width !== 8192 || dayMeta.height !== 4096) {
    throw new Error(`Expected earth-day-8k.webp 8192x4096, got ${dayMeta.width}x${dayMeta.height}`);
  }
  const eaMeta = await sharp(eastAsiaSrc).metadata();
  if (eaMeta.width !== 3000 || eaMeta.height !== 2400) {
    throw new Error(`Expected earth-east-asia-hd.webp 3000x2400, got ${eaMeta.width}x${eaMeta.height}`);
  }

  let dayTotal = 0;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 4; col++) {
      const outPath = path.join(tilesDir, `day-8k-r${row}-c${col}.webp`);
      const info = await sharp(day8kSrc)
        .extract({ left: col * 2048, top: row * 2048, width: 2048, height: 2048 })
        .webp({ quality: 87, effort: 5, smartSubsample: true })
        .toFile(outPath);
      dayTotal += info.size;
      console.log(`Generated ${path.basename(outPath)} (${(info.size / 1024).toFixed(1)} KB)`);
    }
  }

  let eaTotal = 0;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const outPath = path.join(tilesDir, `east-asia-r${row}-c${col}.webp`);
      const info = await sharp(eastAsiaSrc)
        .extract({ left: col * 1500, top: row * 1200, width: 1500, height: 1200 })
        .webp({ quality: 88, effort: 5, smartSubsample: true })
        .toFile(outPath);
      eaTotal += info.size;
      console.log(`Generated ${path.basename(outPath)} (${(info.size / 1024).toFixed(1)} KB)`);
    }
  }

  console.log(
    `Done! 8K 4x2 tiles total: ${(dayTotal / 1024).toFixed(1)} KB; East Asia 2x2 tiles total: ${(eaTotal / 1024).toFixed(1)} KB.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
