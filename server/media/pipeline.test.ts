import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver, sha256File } from './storage';
import {
  ingestDirectory,
  rebuildAllMissingDerivatives,
  replaceAssetOriginalVersion,
  resumeIngestJob,
} from './ingest';
import { closeExifTool, getExifTool } from './metadata';
import { detectHeicToolchain, decodeHeicToBuffer } from './heic';
import { createConsistentLocalBackup } from './backup';

const execFileAsync = promisify(execFile);
const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

/**
 * Generates synthetic test media fixtures locally (never touching real personal photos):
 * - landscape-exif-gps.jpg (1800x1200, DateTimeOriginal +08:00, GPS, Camera EXIF)
 * - portrait-rot6.jpg (raw 1200x800 with EXIF Orientation=6 -> display 800x1200 portrait)
 * - no-exif.png (900x600 PNG without EXIF/capture time)
 * - lowres-compressed.jpg (320x240 low-res compressed JPEG -> must NOT be upscaled)
 * - panorama.jpg (2600x900 wide panorama -> frameClass = panorama)
 * - live-sample.heic (valid HEIC via pillow-heif) + live-sample.mov (minimal QuickTime ftyp header)
 * - corrupt.jpg (broken bytes -> isolated failure without aborting batch)
 */
async function createSyntheticFixtures(dir: string): Promise<{ hasHeicFixture: boolean }> {
  const et = getExifTool();

  // 1. Landscape JPEG with EXIF + GPS + timezone
  const landscapePath = path.join(dir, 'landscape-exif-gps.jpg');
  await sharp({
    create: { width: 1800, height: 1200, channels: 3, background: { r: 220, g: 130, b: 60 } },
  })
    .jpeg({ quality: 90 })
    .toFile(landscapePath);
  await et.write(
    landscapePath,
    {
      Make: 'TestCamera',
      Model: 'MOMENTS-X1',
      DateTimeOriginal: '2026:06:08 18:30:00',
      OffsetTimeOriginal: '+08:00',
      GPSLatitude: 22.2908,
      GPSLatitudeRef: 'N',
      GPSLongitude: 114.1722,
      GPSLongitudeRef: 'E',
      ISO: 400,
      FNumber: 2.0,
    },
    ['-overwrite_original'],
  );

  // 2. Portrait JPEG encoded as 1200x800 with EXIF Orientation=6 (Rotate 90 CW -> 800x1200)
  // Also intentionally omits OffsetTimeOriginal to verify timezone is NOT fabricated!
  const portraitPath = path.join(dir, 'portrait-rot6.jpg');
  await sharp({
    create: { width: 1200, height: 800, channels: 3, background: { r: 45, g: 95, b: 165 } },
  })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 88 })
    .toFile(portraitPath);
  await et.write(
    portraitPath,
    {
      DateTimeOriginal: '2026:07:12 09:15:00',
    },
    ['-overwrite_original'],
  );

  // 3. PNG with no EXIF
  const pngPath = path.join(dir, 'no-exif.png');
  await sharp({
    create: { width: 900, height: 600, channels: 3, background: { r: 30, g: 150, b: 120 } },
  })
    .png()
    .toFile(pngPath);

  // 4. Low-resolution compressed JPEG (320x240)
  const lowresPath = path.join(dir, 'lowres-compressed.jpg');
  await sharp({
    create: { width: 320, height: 240, channels: 3, background: { r: 120, g: 80, b: 160 } },
  })
    .jpeg({ quality: 65 })
    .toFile(lowresPath);

  // 5. Panorama JPEG (2600x900)
  const panoPath = path.join(dir, 'panorama.jpg');
  await sharp({
    create: { width: 2600, height: 900, channels: 3, background: { r: 60, g: 120, b: 200 } },
  })
    .jpeg({ quality: 88 })
    .toFile(panoPath);

  // 6. Corrupt JPEG bytes (has JPEG SOI header so file-type detects image/jpeg, then garbage)
  const corruptPath = path.join(dir, 'corrupt.jpg');
  fs.writeFileSync(corruptPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xde, 0xad, 0xbe, 0xef]));

  // 7. Valid HEIC + Live Photo companion MOV (if pillow-heif is available to generate a valid HEIC fixture)
  let hasHeicFixture = false;
  const toolchain = await detectHeicToolchain();
  if (toolchain.pillowHeif) {
    const heicPath = path.join(dir, 'live-sample.heic');
    const pyGen = `
import sys
from PIL import Image
import pillow_heif
pillow_heif.register_heif_opener()
img = Image.new("RGB", (1024, 768), (190, 95, 70))
img.save(sys.argv[1], format="HEIF", quality=82)
`;
    await execFileAsync('python', ['-c', pyGen, heicPath], { timeout: 15_000, windowsHide: true });
    hasHeicFixture = fs.existsSync(heicPath);

    // Minimal valid QuickTime (.mov) header recognized by file-type magic bytes (`ftypqt  `)
    const movPath = path.join(dir, 'live-sample.mov');
    const movBytes = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x14]),
      Buffer.from('ftypqt  ', 'ascii'),
      Buffer.from([0x00, 0x00, 0x02, 0x00]),
      Buffer.from('qt  ', 'ascii'),
      Buffer.from([0x00, 0x00, 0x00, 0x08]),
      Buffer.from('mdat', 'ascii'),
    ]);
    fs.writeFileSync(movPath, movBytes);
  }

  return { hasHeicFixture };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await closeExifTool();
});

describe('Track B: Local storage, lossless ingest, HEIC, EXIF stripping, recovery & versioning', () => {
  it('ingests mixed synthetic fixtures with lossless SHA-256 integrity, EXIF/GPS stripping, orientation fix, HEIC, Live Photo pairing, no upscaling, dedup & error isolation', async () => {
    const srcDir = makeTmpDir('moments-src-');
    const dataDir = makeTmpDir('moments-data-');
    const { hasHeicFixture } = await createSyntheticFixtures(srcDir);

    const dbCtx = openDatabase(path.join(dataDir, 'db', 'moments.db'));
    const storage = new LocalFsStorageDriver(path.join(dataDir, 'vault'));

    try {
      // 1. Dry-run first: must NOT write any assets or files to vault
      const dryRes = await ingestDirectory(dbCtx, storage, { sourceDir: srcDir, dryRun: true });
      expect(dryRes.dryRun).toBe(true);
      expect(dbCtx.db.select().from(schema.mediaAssets).all()).toHaveLength(0);

      // Record original SHA-256 of landscape photo before import
      const srcLandscapeSha = (await sha256File(path.join(srcDir, 'landscape-exif-gps.jpg'))).sha256;

      // 2. Real ingest
      const run1 = await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
      expect(run1.status).toBe('completed_with_errors'); // corrupt.jpg fails cleanly
      expect(run1.failed).toBe(1);
      expect(run1.outcomes.find((o) => o.relativePath === 'corrupt.jpg')?.status).toBe('failed');

      const expectedAssetCount = hasHeicFixture ? 6 : 5;
      const assets = dbCtx.db.select().from(schema.mediaAssets).all();
      expect(assets).toHaveLength(expectedAssetCount);

      // Verify lossless original SHA-256 matches source byte-for-byte
      const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
      const landscapeVer = versions.find((v) => v.originalFilename === 'landscape-exif-gps.jpg')!;
      expect(landscapeVer).toBeTruthy();
      expect(landscapeVer.sha256).toBe(srcLandscapeSha);
      const vaultFileSha = (await sha256File(storage.resolveSafePath(landscapeVer.storageKey))).sha256;
      expect(vaultFileSha).toBe(srcLandscapeSha);

      // Verify landscape EXIF & timezone preserved in DB, but 100% stripped from derivatives
      const landscapeAsset = assets.find((a) => a.id === landscapeVer.assetId)!;
      expect(landscapeAsset.width).toBe(1800);
      expect(landscapeAsset.height).toBe(1200);
      expect(landscapeAsset.takenTzOffset).toBe('+08:00');
      expect(landscapeAsset.gpsLat).toBeCloseTo(22.2908, 3);

      const landscapeVariants = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, landscapeAsset.id))
        .all();
      const displayVar = landscapeVariants.find((v) => v.purpose === 'display')!;
      expect(displayVar).toBeTruthy();
      const et = getExifTool();
      const derivTags = (await et.read(storage.resolveSafePath(displayVar.storageKey))) as Record<string, unknown>;
      expect(derivTags.GPSLatitude).toBeUndefined();
      expect(derivTags.GPSLongitude).toBeUndefined();
      expect(derivTags.Make).toBeUndefined();
      expect(derivTags.Model).toBeUndefined();

      // Verify EXIF Orientation=6 portrait rotated to 800x1200 AND missing timezone NOT fabricated
      const portraitVer = versions.find((v) => v.originalFilename === 'portrait-rot6.jpg')!;
      const portraitAsset = assets.find((a) => a.id === portraitVer.assetId)!;
      expect(portraitAsset.width).toBe(800);
      expect(portraitAsset.height).toBe(1200);
      expect(portraitAsset.frameClass).toBe('portrait');
      expect(portraitAsset.takenAt).toContain('2026-07-12T09:15:00');
      expect(portraitAsset.takenTzOffset).toBeNull();

      // Verify PNG with no EXIF does NOT fabricate capture time from import time
      const pngVer = versions.find((v) => v.originalFilename === 'no-exif.png')!;
      const pngAsset = assets.find((a) => a.id === pngVer.assetId)!;
      expect(pngAsset.takenAt).toBeNull();
      expect(pngAsset.takenPrecision).toBe('unknown');

      // Verify low-res image (320x240) is NEVER upscaled
      const lowVer = versions.find((v) => v.originalFilename === 'lowres-compressed.jpg')!;
      const lowVariants = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, lowVer.assetId))
        .all();
      for (const v of lowVariants) {
        expect(v.width).toBeLessThanOrEqual(320);
        expect(v.height).toBeLessThanOrEqual(240);
      }

      // Verify panorama classification
      const panoVer = versions.find((v) => v.originalFilename === 'panorama.jpg')!;
      const panoAsset = assets.find((a) => a.id === panoVer.assetId)!;
      expect(panoAsset.frameClass).toBe('panorama');

      // Verify HEIC + Live Photo pairing (and test WASM fallback directly on the same HEIC!)
      if (hasHeicFixture) {
        const heicVer = versions.find((v) => v.originalFilename === 'live-sample.heic')!;
        const liveAsset = assets.find((a) => a.id === heicVer.assetId)!;
        expect(liveAsset.mediaKind).toBe('live_photo');
        expect(liveAsset.width).toBe(1024);
        expect(liveAsset.height).toBe(768);
        const movVer = versions.find(
          (v) => v.assetId === liveAsset.id && v.componentRole === 'live_video',
        );
        expect(movVer).toBeTruthy();
        expect(movVer!.originalFilename).toBe('live-sample.mov');

        // Also test heic-convert WASM fallback explicitly
        const wasmDecoded = await decodeHeicToBuffer(path.join(srcDir, 'live-sample.heic'), {
          forceBackend: 'heic-convert-wasm',
        });
        expect(wasmDecoded.backend).toBe('heic-convert-wasm');
        expect(wasmDecoded.buffer.length).toBeGreaterThan(100);
      }

      // 3. Re-import same directory -> zero duplicate assets!
      const run2 = await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
      expect(run2.imported).toBe(0);
      expect(run2.deduplicated).toBe(hasHeicFixture ? 7 : 5);
      expect(dbCtx.db.select().from(schema.mediaAssets).all()).toHaveLength(expectedAssetCount);

      // 4. Delete a derivative on disk and verify rebuildAllMissingDerivatives restores it
      await storage.delete(displayVar.storageKey);
      expect(await storage.exists(displayVar.storageKey)).toBe(false);
      const rebuildRes = await rebuildAllMissingDerivatives(dbCtx, storage);
      expect(rebuildRes.rebuiltAssets).toContain(landscapeAsset.id);
      const refreshedDisplay = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, landscapeAsset.id))
        .all()
        .find((v) => v.purpose === 'display')!;
      expect(await storage.exists(refreshedDisplay.storageKey)).toBe(true);

      // 5. Consistent local backup snapshot & manifest
      const backupRes = await createConsistentLocalBackup(
        dbCtx,
        storage,
        path.join(dataDir, 'backups'),
      );
      expect(fs.existsSync(backupRes.snapshotPath)).toBe(true);
      expect(backupRes.manifest.missingOriginalCount).toBe(0);
      expect(backupRes.manifest.regenerableDerivativesExcluded).toBe(true);
    } finally {
      dbCtx.close();
    }
  }, 45_000);

  it('supports interrupt recovery via resumeIngestJob and lossless original version replacement preserving event metadata', async () => {
    const srcDir = makeTmpDir('moments-resume-src-');
    const dataDir = makeTmpDir('moments-resume-data-');

    const img1 = path.join(srcDir, 'a.jpg');
    const img2 = path.join(srcDir, 'b.jpg');
    const imgHighRes = path.join(makeTmpDir('moments-upgrade-'), 'a-highres.jpg');

    await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 80, g: 120, b: 140 } } })
      .jpeg({ quality: 80 })
      .toFile(img1);
    await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 140, g: 90, b: 80 } } })
      .jpeg({ quality: 80 })
      .toFile(img2);
    await sharp({ create: { width: 3400, height: 2260, channels: 3, background: { r: 85, g: 125, b: 145 } } })
      .jpeg({ quality: 92 })
      .toFile(imgHighRes);

    const dbCtx = openDatabase(path.join(dataDir, 'db', 'moments.db'));
    const storage = new LocalFsStorageDriver(path.join(dataDir, 'vault'));

    try {
      // Simulate interruption after 1 file
      const partial = await ingestDirectory(dbCtx, storage, {
        sourceDir: srcDir,
        simulateInterruptAfter: 1,
      });
      expect(partial.status).toBe('interrupted');
      expect(partial.imported).toBe(1);
      expect(dbCtx.db.select().from(schema.mediaAssets).all()).toHaveLength(1);

      // Resume the interrupted job
      const resumed = await resumeIngestJob(dbCtx, storage, partial.jobId);
      expect(resumed.status).toBe('completed');
      expect(resumed.imported).toBe(1);
      expect(dbCtx.db.select().from(schema.mediaAssets).all()).toHaveLength(2);

      // Attach first asset to a memory with cover, caption, focal point & tag
      const [firstAsset] = dbCtx.db.select().from(schema.mediaAssets).all();
      const now = new Date().toISOString();
      const memId = ulid();
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ caption: '重要回忆图注', focalX: 0.7, focalY: 0.3 })
        .where(eq(schema.mediaAssets.id, firstAsset.id))
        .run();
      dbCtx.db
        .insert(schema.memories)
        .values({
          id: memId,
          slug: 'upgrade-test',
          title: '原图替换测试',
          shortTitle: '测试',
          coverAssetId: firstAsset.id,
          coverFocalX: 0.7,
          coverFocalY: 0.3,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      dbCtx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId: memId,
          assetId: firstAsset.id,
          sortOrder: 0,
          role: 'highlight',
          createdAt: now,
        })
        .run();

      // Replace original with high-res 3400x2260 version (Constraint A & D)
      const replaced = await replaceAssetOriginalVersion(dbCtx, storage, {
        assetId: firstAsset.id,
        newSourcePath: imgHighRes,
        notes: 'Upgraded to camera original',
      });
      expect(replaced.versionNumber).toBe(2);
      expect(replaced.width).toBe(3400);
      expect(replaced.height).toBe(2260);

      // Logical asset & event link preserved; old version retained; viewer_hd (3840 tier reserved for >=3200) generated
      const [updatedAsset] = dbCtx.db
        .select()
        .from(schema.mediaAssets)
        .where(eq(schema.mediaAssets.id, firstAsset.id))
        .all();
      expect(updatedAsset.caption).toBe('重要回忆图注');
      expect(updatedAsset.focalX).toBe(0.7);
      expect(updatedAsset.width).toBe(3400);

      const allVers = dbCtx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.assetId, firstAsset.id))
        .all();
      expect(allVers).toHaveLength(2);
      expect(allVers.find((v) => v.versionNumber === 1)?.isCurrent).toBe(0);
      expect(allVers.find((v) => v.versionNumber === 2)?.isCurrent).toBe(1);

      const newVariants = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, firstAsset.id))
        .all();
      expect(newVariants.some((v) => v.purpose === 'viewer_hd')).toBe(true);
    } finally {
      dbCtx.close();
    }
  }, 30_000);

  it('rejects path traversal keys in LocalFsStorageDriver', async () => {
    const storage = new LocalFsStorageDriver(makeTmpDir('moments-safe-'));
    expect(() => storage.resolveSafePath('../escape.jpg')).toThrow('INVALID_STORAGE_KEY');
    expect(() => storage.resolveSafePath('/etc/passwd')).toThrow('INVALID_STORAGE_KEY');
    expect(() => storage.resolveSafePath('C:\\Windows\\win.ini')).toThrow('INVALID_STORAGE_KEY');
    await fsp.mkdir(storage.rootDir, { recursive: true });
  });

  it('DATA-072-01: leaves zero orphan originals across 3 consecutive corrupt replacements, file/DB failure injections, and succeeds on subsequent valid replacement', async () => {
    const srcDir = makeTmpDir('moments-data072-src-');
    const dataDir = makeTmpDir('moments-data072-data-');
    const inputDir = makeTmpDir('moments-data072-inputs-');

    const v1Src = path.join(srcDir, 'base.jpg');
    const otherSrc = path.join(srcDir, 'sibling.jpg');
    const validV2Src = path.join(inputDir, 'valid-v2.jpg');
    const corruptSrc = path.join(inputDir, 'corrupt-replacement.jpg');

    await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 70, g: 110, b: 160 } } })
      .jpeg({ quality: 88 })
      .toFile(v1Src);
    await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 160, g: 100, b: 60 } } })
      .jpeg({ quality: 88 })
      .toFile(otherSrc);
    await sharp({ create: { width: 1600, height: 1200, channels: 3, background: { r: 30, g: 140, b: 95 } } })
      .jpeg({ quality: 92 })
      .toFile(validV2Src);
    const corruptBytes = Buffer.concat([
      Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 255, 219]),
      Buffer.alloc(20),
    ]);
    await fsp.writeFile(corruptSrc, corruptBytes);
    const corruptInputSha = (await sha256File(corruptSrc)).sha256;

    const listFilesRecursive = async (dir: string): Promise<string[]> => {
      if (!fs.existsSync(dir)) return [];
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const nested = await Promise.all(
        entries.map((e) =>
          e.isDirectory() ? listFilesRecursive(path.join(dir, e.name)) : [path.join(dir, e.name)],
        ),
      );
      return nested.flat().sort();
    };

    const dbCtx = openDatabase(path.join(dataDir, 'db', 'moments.db'));
    const vaultDir = path.join(dataDir, 'vault');
    const originalsDir = path.join(vaultDir, 'originals');
    const stagingDir = path.join(vaultDir, 'staging');
    const storage = new LocalFsStorageDriver(vaultDir);

    try {
      await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
      const allVersBefore = dbCtx.db.select().from(schema.mediaFileVersions).all();
      const baseVer = allVersBefore.find((v) => v.originalFilename === 'base.jpg')!;
      const siblingVer = allVersBefore.find((v) => v.originalFilename === 'sibling.jpg')!;
      const assetId = baseVer.assetId;

      // Attach asset to memory with cover, focal point, caption, sort order & tag
      const now = new Date().toISOString();
      const memId = ulid();
      const tagId = ulid();
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ caption: '受保护图注', focalX: 0.68, focalY: 0.31 })
        .where(eq(schema.mediaAssets.id, assetId))
        .run();
      dbCtx.db
        .insert(schema.memories)
        .values({
          id: memId,
          slug: 'data072-memory',
          title: '一致性测试事件',
          shortTitle: '测试',
          coverAssetId: assetId,
          coverFocalX: 0.68,
          coverFocalY: 0.31,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      dbCtx.db
        .insert(schema.memoryAssets)
        .values({
          memoryId: memId,
          assetId,
          sortOrder: 3,
          role: 'highlight',
          createdAt: now,
        })
        .run();
      dbCtx.db.insert(schema.tags).values({ id: tagId, name: '保护标签', createdAt: now }).run();
      dbCtx.db.insert(schema.assetTags).values({ assetId, tagId }).run();

      const originalsBefore = await listFilesRecursive(originalsDir);
      const variantsBefore = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, assetId))
        .all();

      const assertStateUnchanged = async () => {
        const originalsNow = await listFilesRecursive(originalsDir);
        expect(originalsNow).toEqual(originalsBefore);
        expect(await listFilesRecursive(stagingDir)).toEqual([]);

        const versNow = dbCtx.db
          .select()
          .from(schema.mediaFileVersions)
          .where(eq(schema.mediaFileVersions.assetId, assetId))
          .all();
        expect(versNow).toHaveLength(1);
        expect(versNow[0].id).toBe(baseVer.id);
        expect(versNow[0].isCurrent).toBe(1);
        expect(versNow[0].sha256).toBe(baseVer.sha256);

        // Sibling asset's original must never be harmed
        expect(await storage.exists(siblingVer.storageKey)).toBe(true);

        const [assetRow] = dbCtx.db
          .select()
          .from(schema.mediaAssets)
          .where(eq(schema.mediaAssets.id, assetId))
          .all();
        expect(assetRow.currentFileVersionId).toBe(baseVer.id);
        expect(assetRow.caption).toBe('受保护图注');
        expect(assetRow.focalX).toBe(0.68);
        expect(assetRow.focalY).toBe(0.31);

        const [memRow] = dbCtx.db
          .select()
          .from(schema.memories)
          .where(eq(schema.memories.id, memId))
          .all();
        expect(memRow.coverAssetId).toBe(assetId);
        expect(memRow.coverFocalX).toBe(0.68);

        const links = dbCtx.db
          .select()
          .from(schema.memoryAssets)
          .where(eq(schema.memoryAssets.memoryId, memId))
          .all();
        expect(links).toHaveLength(1);
        expect(links[0].sortOrder).toBe(3);
        expect(links[0].role).toBe('highlight');

        const tagsNow = dbCtx.db
          .select()
          .from(schema.assetTags)
          .where(eq(schema.assetTags.assetId, assetId))
          .all();
        expect(tagsNow.map((t) => t.tagId)).toEqual([tagId]);

        // Existing derivatives stay intact and present on disk
        for (const v of variantsBefore) {
          expect(await storage.exists(v.storageKey)).toBe(true);
        }
      };

      // 1. Three consecutive corrupt JPEG replacements must all fail cleanly with 0 orphans
      for (let attempt = 1; attempt <= 3; attempt++) {
        await expect(
          replaceAssetOriginalVersion(dbCtx, storage, { assetId, newSourcePath: corruptSrc }),
        ).rejects.toThrow();
        await assertStateUnchanged();
      }
      // User-provided source file must remain untouched
      expect((await sha256File(corruptSrc)).sha256).toBe(corruptInputSha);

      // 2. Failure injection: derivative write error on 2nd variant write
      class FailingDerivStorage extends LocalFsStorageDriver {
        private writes = 0;
        async putBuffer(key: string, data: Buffer) {
          this.writes++;
          if (this.writes === 2) {
            throw new Error('INJECTED_DERIVATIVE_WRITE_FAILURE');
          }
          return super.putBuffer(key, data);
        }
      }
      await expect(
        replaceAssetOriginalVersion(dbCtx, new FailingDerivStorage(vaultDir), {
          assetId,
          newSourcePath: validV2Src,
        }),
      ).rejects.toThrow('INJECTED_DERIVATIVE_WRITE_FAILURE');
      await assertStateUnchanged();

      // 3. Failure injection: formal original promotion failure after staging
      class FailingPromoteStorage extends LocalFsStorageDriver {
        async putFileCopy(sourcePath: string, key: string) {
          if (key.startsWith('originals/')) {
            throw new Error('INJECTED_ORIGINAL_PROMOTE_FAILURE');
          }
          return super.putFileCopy(sourcePath, key);
        }
      }
      await expect(
        replaceAssetOriginalVersion(dbCtx, new FailingPromoteStorage(vaultDir), {
          assetId,
          newSourcePath: validV2Src,
        }),
      ).rejects.toThrow('INJECTED_ORIGINAL_PROMOTE_FAILURE');
      await assertStateUnchanged();

      // 4. Failure injection: SQLite transaction failure AFTER formal original & derivatives written
      dbCtx.sqlite.exec(`
        CREATE TRIGGER test_fail_version_insert
        BEFORE INSERT ON media_file_versions
        BEGIN
          SELECT RAISE(ABORT, 'INJECTED_DB_COMMIT_FAILURE');
        END;
      `);
      try {
        await expect(
          replaceAssetOriginalVersion(dbCtx, storage, { assetId, newSourcePath: validV2Src }),
        ).rejects.toThrow('INJECTED_DB_COMMIT_FAILURE');
      } finally {
        dbCtx.sqlite.exec('DROP TRIGGER IF EXISTS test_fail_version_insert;');
      }
      // Compensation MUST have removed the unreferenced promoted original & new derivatives
      await assertStateUnchanged();

      // 5. Subsequent valid original replacement succeeds cleanly!
      const validV2Sha = (await sha256File(validV2Src)).sha256;
      const replaced = await replaceAssetOriginalVersion(dbCtx, storage, {
        assetId,
        newSourcePath: validV2Src,
        notes: 'Recovered valid replacement',
      });
      expect(replaced.assetId).toBe(assetId);
      expect(replaced.versionNumber).toBe(2);
      expect(replaced.previousVersionId).toBe(baseVer.id);
      expect(replaced.sha256).toBe(validV2Sha);
      expect(replaced.width).toBe(1600);
      expect(replaced.height).toBe(1200);
      expect(await listFilesRecursive(stagingDir)).toEqual([]);

      // Verify exact vault/originals === DB referenced versions (0 orphans) & backup manifest consistency
      const finalVers = dbCtx.db.select().from(schema.mediaFileVersions).all();
      const referencedOriginalPaths = finalVers.map((v) => storage.resolveSafePath(v.storageKey)).sort();
      const actualOriginalPaths = await listFilesRecursive(originalsDir);
      expect(actualOriginalPaths).toEqual(referencedOriginalPaths);

      for (const v of finalVers) {
        expect((await sha256File(storage.resolveSafePath(v.storageKey))).sha256).toBe(v.sha256);
      }

      const backup = await createConsistentLocalBackup(dbCtx, storage, path.join(dataDir, 'backups'));
      expect(backup.manifest.missingOriginalCount).toBe(0);
      expect(backup.manifest.referencedOriginalVersions).toHaveLength(3); // sibling v1 + base v1 + base v2
      expect(backup.manifest.referencedOriginalVersions.every((v) => v.presentInVault)).toBe(true);
      expect(
        backup.manifest.referencedOriginalVersions.some(
          (v) => v.versionId === baseVer.id && !v.isCurrent && v.sha256 === baseVer.sha256,
        ),
      ).toBe(true);
      expect(
        backup.manifest.referencedOriginalVersions.some(
          (v) => v.versionId === replaced.newVersionId && v.isCurrent && v.sha256 === validV2Sha,
        ),
      ).toBe(true);
      // User-provided valid source file untouched
      expect((await sha256File(validV2Src)).sha256).toBe(validV2Sha);
    } finally {
      dbCtx.close();
    }
  }, 30_000);

  it('DATA-072-01 (post-rename EIO): cleans up newly promoted original on read-back EIO without harming existing files or DB consistency', async () => {
    const srcDir = makeTmpDir('moments-eio-src-');
    const dataDir = makeTmpDir('moments-eio-data-');
    const inputDir = makeTmpDir('moments-eio-inputs-');

    const v1Src = path.join(srcDir, 'base.jpg');
    const siblingSrc = path.join(srcDir, 'sibling.jpg');
    const faultV2Src = path.join(inputDir, 'fault-v2.jpg');
    const recoveryV2Src = path.join(inputDir, 'recovery-v2.jpg');

    await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 180, g: 80, b: 60 } } })
      .jpeg({ quality: 90 })
      .toFile(v1Src);
    await sharp({ create: { width: 320, height: 240, channels: 3, background: { r: 60, g: 120, b: 190 } } })
      .jpeg({ quality: 90 })
      .toFile(siblingSrc);
    await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 40, g: 150, b: 120 } } })
      .jpeg({ quality: 92 })
      .toFile(faultV2Src);
    await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 90, g: 140, b: 50 } } })
      .jpeg({ quality: 92 })
      .toFile(recoveryV2Src);

    const faultSrcSha = (await sha256File(faultV2Src)).sha256;
    const recoverySrcSha = (await sha256File(recoveryV2Src)).sha256;

    const listFilesRecursive = async (dir: string): Promise<string[]> => {
      if (!fs.existsSync(dir)) return [];
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const nested = await Promise.all(
        entries.map((e) =>
          e.isDirectory() ? listFilesRecursive(path.join(dir, e.name)) : [path.join(dir, e.name)],
        ),
      );
      return nested.flat().sort();
    };

    const dbCtx = openDatabase(path.join(dataDir, 'db', 'moments.db'));
    const vaultDir = path.join(dataDir, 'vault');
    const originalsDir = path.join(vaultDir, 'originals');
    const stagingDir = path.join(vaultDir, 'staging');
    const derivativesDir = path.join(vaultDir, 'derivatives');
    const storage = new LocalFsStorageDriver(vaultDir);

    try {
      await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
      const versBefore = dbCtx.db.select().from(schema.mediaFileVersions).all();
      const baseVer = versBefore.find((v) => v.originalFilename === 'base.jpg')!;
      const siblingVer = versBefore.find((v) => v.originalFilename === 'sibling.jpg')!;
      const assetId = baseVer.assetId;

      const originalsBefore = await listFilesRecursive(originalsDir);
      const derivativesBefore = await listFilesRecursive(derivativesDir);
      const existingSet = new Set(originalsBefore);

      // Inject EIO specifically during the real LocalFsStorageDriver's post-rename SHA-256 read-back
      const realCreateReadStream = fs.createReadStream;
      let injectedPath: string | null = null;
      const origPrefix = path.resolve(originalsDir) + path.sep;

      fs.createReadStream = ((file: fs.PathLike, options?: unknown) => {
        if (
          !injectedPath &&
          typeof file === 'string' &&
          file.startsWith(origPrefix) &&
          fs.existsSync(file) &&
          !existingSet.has(file)
        ) {
          injectedPath = file;
          return new Readable({
            read() {
              this.destroy(Object.assign(new Error('TEST_INJECTED_EIO_AFTER_RENAME'), { code: 'EIO' }));
            },
          }) as unknown as fs.ReadStream;
        }
        return realCreateReadStream(file, options as never);
      }) as typeof fs.createReadStream;

      try {
        await expect(
          replaceAssetOriginalVersion(dbCtx, storage, { assetId, newSourcePath: faultV2Src }),
        ).rejects.toThrow('TEST_INJECTED_EIO_AFTER_RENAME');
      } finally {
        fs.createReadStream = realCreateReadStream;
      }

      // Confirm EIO actually occurred AFTER atomic rename created the destination file
      expect(injectedPath).toBeTruthy();

      // Vault originals, derivatives, staging, DB, and user source file must be 100% consistent
      expect(await listFilesRecursive(originalsDir)).toEqual(originalsBefore);
      expect(await listFilesRecursive(derivativesDir)).toEqual(derivativesBefore);
      expect(await listFilesRecursive(stagingDir)).toEqual([]);
      expect((await sha256File(faultV2Src)).sha256).toBe(faultSrcSha);

      const versAfterEio = dbCtx.db.select().from(schema.mediaFileVersions).all();
      expect(versAfterEio.map((v) => [v.id, v.isCurrent, v.sha256])).toEqual(
        versBefore.map((v) => [v.id, v.isCurrent, v.sha256]),
      );
      expect((await sha256File(storage.resolveSafePath(baseVer.storageKey))).sha256).toBe(baseVer.sha256);
      expect((await sha256File(storage.resolveSafePath(siblingVer.storageKey))).sha256).toBe(siblingVer.sha256);

      // Verify LocalFsStorageDriver.putFileCopy never unlinks a pre-existing file if read-back fails
      const existingTargetPath = storage.resolveSafePath('scratch/preexisting.bin');
      await storage.putBuffer('scratch/preexisting.bin', Buffer.from('keep-me'));
      let preExistFaultFired = false;
      fs.createReadStream = ((file: fs.PathLike, options?: unknown) => {
        if (!preExistFaultFired && file === existingTargetPath) {
          preExistFaultFired = true;
          return new Readable({
            read() {
              this.destroy(Object.assign(new Error('TEST_PREEXISTING_EIO'), { code: 'EIO' }));
            },
          }) as unknown as fs.ReadStream;
        }
        return realCreateReadStream(file, options as never);
      }) as typeof fs.createReadStream;
      try {
        await expect(storage.putFileCopy(recoveryV2Src, 'scratch/preexisting.bin')).rejects.toThrow(
          'TEST_PREEXISTING_EIO',
        );
      } finally {
        fs.createReadStream = realCreateReadStream;
      }
      expect(preExistFaultFired).toBe(true);
      expect(await storage.exists('scratch/preexisting.bin')).toBe(true);
      await storage.delete('scratch/preexisting.bin');

      // Subsequent valid replacement & consistent backup must still succeed cleanly
      const replaced = await replaceAssetOriginalVersion(dbCtx, storage, {
        assetId,
        newSourcePath: recoveryV2Src,
      });
      expect(replaced.versionNumber).toBe(2);
      expect(replaced.sha256).toBe(recoverySrcSha);

      const finalVers = dbCtx.db.select().from(schema.mediaFileVersions).all();
      expect(await listFilesRecursive(originalsDir)).toEqual(
        finalVers.map((v) => storage.resolveSafePath(v.storageKey)).sort(),
      );
      const backup = await createConsistentLocalBackup(dbCtx, storage, path.join(dataDir, 'backups'));
      expect(backup.manifest.missingOriginalCount).toBe(0);
      expect(backup.manifest.referencedOriginalVersions).toHaveLength(3);
    } finally {
      dbCtx.close();
    }
  }, 30_000);
});
