import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createApp } from '../app';
import { createOwnerSession, SESSION_COOKIE_NAME } from '../auth/service';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema } from '../db';
import { LocalFsStorageDriver, sha256File } from '../media/storage';
import {
  createStudioBackup,
  executeIsolatedRestore,
  validateIsolatedRestoreTarget,
} from './protectionService';
import {
  createConsistentLocalBackup,
  validateBackupTargetDirectory,
  verifyBackupBundle,
  verifyRestoredArchiveConsistency,
} from '../media/backup';
import { isPhysicalSubPath } from '../media/pathGuard';
import { sanitizeAuditMeta } from './auditService';
import type {
  BackupsOverviewDTO,
  BackupSummaryDTO,
  BackupVerificationDTO,
  CinemaOverviewDTO,
  DerivativeRebuildResultDTO,
  HomePayloadDTO,
  IntegrityCheckResultDTO,
  IsolatedRestoreResultDTO,
  RestoreDryRunResultDTO,
  SecurityOverviewDTO,
  StorageOverviewDTO,
  StudioImportBatchResultDTO,
  TrashImpactDTO,
  TrashOverviewDTO,
  TrashRestoreResultDTO,
} from '../../shared/types';

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

const tmpDirs: string[] = [];
const openDbs: Array<{ close: () => void }> = [];

function makeTempEnv() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-protect-test-'));
  tmpDirs.push(dataDir);
  const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  openDbs.push(dbCtx);
  const storage = new LocalFsStorageDriver(config.vaultDir);
  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });
  return { dataDir, config, dbCtx, storage, app };
}

async function makeSyntheticJpeg(w: number, h: number, rgb: [number, number, number]): Promise<Buffer> {
  return sharp({
    create: {
      width: w,
      height: h,
      channels: 3,
      background: { r: rgb[0], g: rgb[1], b: rgb[2] },
    },
  })
    .jpeg({ quality: 88 })
    .toBuffer();
}

function makeSyntheticWav(durationSec = 1): Buffer {
  const sampleRate = 8000;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 7000), 44 + i * 2);
  }
  return buf;
}

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // already closed
    }
  }
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore transient Windows handle release
    }
  }
});

describe('Phase 08.4.3 Archive Protection (Trash, Backups v2, Safe Restore, Health, Audit & Security)', () => {
  it('enforces 401 unauthorized isolation & path-traversal protection across all protection endpoints', async () => {
    const { dbCtx, app } = makeTempEnv();
    try {
      const unauthChecks = await Promise.all([
        app.request('/api/v1/studio/trash'),
        app.request('/api/v1/studio/trash/impact/asset/fake'),
        app.request('/api/v1/studio/trash/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entityType: 'asset', entityId: 'fake' }),
        }),
        app.request('/api/v1/studio/trash/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: [{ entityType: 'asset', entityId: 'fake' }] }),
        }),
        app.request('/api/v1/studio/trash/preview/fake'),
        app.request('/api/v1/studio/backups'),
        app.request('/api/v1/studio/backups', { method: 'POST' }),
        app.request('/api/v1/studio/backups/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ backupId: 'backup-1' }),
        }),
        app.request('/api/v1/studio/restore/dry-run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ backupId: 'backup-1' }),
        }),
        app.request('/api/v1/studio/restore/isolated', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            backupId: 'backup-1',
            targetDir: path.join(os.tmpdir(), 'x'),
            confirmPhrase: 'RESTORE_ISOLATED',
          }),
        }),
        app.request('/api/v1/studio/health/storage'),
        app.request('/api/v1/studio/health/check', { method: 'POST' }),
        app.request('/api/v1/studio/health/rebuild-derivatives', { method: 'POST' }),
        app.request('/api/v1/studio/security'),
      ]);
      for (const res of unauthChecks) {
        expect(res.status).toBe(401);
      }

      // Audit sanitizer strictly removes sensitive fields
      const sanitized = sanitizeAuditMeta({
        password: 'plain',
        sessionToken: 'abc',
        gpsLat: 22.3,
        gpsLng: 114.1,
        safeCount: 5,
      });
      expect(sanitized).toEqual({ safeCount: 5 });
    } finally {
      dbCtx.close();
    }
  });

  it('supports safe soft-delete with impact preview, lossless original preservation, graceful fallback & restore', async () => {
    const { dbCtx, storage, app } = makeTempEnv();
    try {
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'protect-secret-2026', displayName: 'Owner' }),
      });
      const cookie = setupRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      const authHeaders = { Cookie: cookie };
      const jsonHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      // Import 2 photos, create memory, feature photo 1, bind audio, save home curation & cinema config
      const fd = new FormData();
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1600, 1000, [190, 120, 80])], 'cover-photo.jpg', {
          type: 'image/jpeg',
        }),
      );
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1500, 1000, [70, 110, 150])], 'second-photo.jpg', {
          type: 'image/jpeg',
        }),
      );
      const imp = await readJson<StudioImportBatchResultDTO>(
        await app.request('/api/v1/studio/assets/import', { method: 'POST', headers: authHeaders, body: fd }),
      );
      const [a1, a2] = imp.items.map((i) => i.asset!);

      await app.request(`/api/v1/studio/assets/${a1.id}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ isFeatured: true, caption: '主视觉照片' }),
      });

      const mem = await readJson<{ memoryId: string; slug: string }>(
        await app.request('/api/v1/studio/memories', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            title: '保护测试记忆',
            eventType: 'travel',
            summary: '用于软删除与恢复验证',
            assetIds: [a1.id, a2.id],
            coverAssetId: a1.id,
          }),
        }),
      );

      await app.request('/api/v1/studio/home-curation', {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({
          heroEyebrow: 'MOMENTS',
          heroTitle: '测试首页',
          heroSubtitle: '副标题',
          narrativeCaption: '过渡',
          recentTitle: '最近',
          recentDescription: '最近描述',
          recentEnabled: true,
          rediscoverTitle: '重访',
          rediscoverDescription: '重访描述',
          rediscoverEnabled: true,
          scenes: [
            {
              memoryId: mem.slug,
              enabled: true,
              coverAssetId: a1.id,
              coverFocal: { x: 0.5, y: 0.5 },
              coverMobileFocal: null,
            },
          ],
          stageMemoryIds: [mem.slug],
          recentMemoryIds: [mem.slug],
        }),
      });

      const wavFd = new FormData();
      wavFd.append('file', new File([makeSyntheticWav(1)], 'theme-score.wav', { type: 'audio/wav' }));
      wavFd.append('title', '专属测试配乐');
      wavFd.append('boundTheme', 'urban_light');
      const audioTrack = await readJson<{ id: string }>(
        await app.request('/api/v1/studio/cinema/audio', {
          method: 'POST',
          headers: authHeaders,
          body: wavFd,
        }),
      );

      await app.request(`/api/v1/studio/cinema/memories/${mem.slug}`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({
          theme: 'urban_light',
          pace: 'balanced',
          musicTrackId: audioTrack.id,
          assetOrder: [a1.id, a2.id],
          highlightIds: [a1.id],
        }),
      });

      // 1. Check delete impact of a1 (cover + featured + home curation + cinema)
      const impactRes = await app.request(`/api/v1/studio/trash/impact/asset/${a1.id}`, {
        headers: authHeaders,
      });
      expect(impactRes.status).toBe(200);
      const impact = await readJson<TrashImpactDTO>(impactRes);
      expect(impact.affectedMemories[0].isCover).toBe(true);
      expect(impact.affectedFeaturedGallery).toBe(true);
      expect(impact.affectedHomeCuration).toBe(true);
      expect(impact.affectedCinemaConfigs.length).toBe(1);

      const [origVer] = dbCtx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.assetId, a1.id))
        .all();

      // 2. Soft-delete a1 -> vault original MUST remain intact, front-stage & home degrade gracefully!
      const delA1 = await app.request('/api/v1/studio/trash/delete', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ entityType: 'asset', entityId: a1.id }),
      });
      expect(delA1.status).toBe(200);
      expect(await storage.exists(origVer.storageKey)).toBe(true);

      // Normal derivative route must return 404 while owner trash preview returns 200
      expect((await app.request(`/media/derivatives/${a1.id}/thumb`, { headers: authHeaders })).status).toBe(
        404,
      );
      expect(
        (await app.request(`/api/v1/studio/trash/preview/${a1.id}`, { headers: authHeaders })).status,
      ).toBe(200);

      // Home & Cinema remain fully functional with a2 fallback (no blank home, no broken cinema)
      const homeAfter = await readJson<HomePayloadDTO>(
        await app.request('/api/v1/home', { headers: authHeaders }),
      );
      expect(homeAfter.scenes.length).toBe(1);
      expect(homeAfter.scenes[0].coverId).toBe(a2.id);

      // 3. Soft-delete Memory -> linked photo a2 MUST remain visible in Media Library!
      const delMem = await app.request('/api/v1/studio/trash/delete', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ entityType: 'memory', entityId: mem.memoryId }),
      });
      expect(delMem.status).toBe(200);
      const a2StillActive = await app.request(`/api/v1/studio/assets/${a2.id}`, { headers: authHeaders });
      expect(a2StillActive.status).toBe(200);

      // 4. Soft-delete custom audio -> theme falls back cleanly & audio file remains in vault
      const [audioRow] = dbCtx.db
        .select()
        .from(schema.cinemaAudioTracks)
        .where(eq(schema.cinemaAudioTracks.id, audioTrack.id))
        .all();
      const delAudio = await app.request('/api/v1/studio/trash/delete', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ entityType: 'audio', entityId: audioTrack.id }),
      });
      expect(delAudio.status).toBe(200);
      expect(await storage.exists(audioRow.storageKey)).toBe(true);

      // Verify Trash lists all 3 items
      const trashList = await readJson<TrashOverviewDTO>(
        await app.request('/api/v1/studio/trash', { headers: authHeaders }),
      );
      expect(trashList.counts.total).toBe(3);

      // 5. Batch restore all 3 items -> clean recovery!
      const restoreRes = await app.request('/api/v1/studio/trash/restore', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          items: [
            { entityType: 'memory', entityId: mem.memoryId },
            { entityType: 'asset', entityId: a1.id },
            { entityType: 'audio', entityId: audioTrack.id },
          ],
        }),
      });
      expect(restoreRes.status).toBe(200);
      const restored = await readJson<TrashRestoreResultDTO>(restoreRes);
      expect(restored.restoredCount).toBe(3);

      const cinemaAfter = await readJson<CinemaOverviewDTO>(
        await app.request('/api/v1/cinema/overview', { headers: authHeaders }),
      );
      expect(cinemaAfter.items.length).toBe(1);
      expect(cinemaAfter.items[0].event.mediaCount).toBe(2);
    } finally {
      dbCtx.close();
    }
  });

  it('creates v2 backups (DB + photos + audio), rejects unsafe/recursive paths & corrupt backups, handles interruption rollback, and passes isolated restore + health check', { timeout: 15_000 }, async () => {
    const { dataDir, config, dbCtx, storage, app } = makeTempEnv();
    try {
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'backup-secret-2026', displayName: 'Owner' }),
      });
      const cookie = setupRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      const authHeaders = { Cookie: cookie };
      const jsonHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      // Seed 1 photo, 1 memory, 1 WAV audio track
      const fd = new FormData();
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1200, 800, [90, 130, 170])], 'lake.jpg', { type: 'image/jpeg' }),
      );
      const imp = await readJson<StudioImportBatchResultDTO>(
        await app.request('/api/v1/studio/assets/import', { method: 'POST', headers: authHeaders, body: fd }),
      );
      const asset = imp.items[0].asset!;

      await app.request('/api/v1/studio/memories', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ title: '备份测试记忆', assetIds: [asset.id] }),
      });

      const wavFd = new FormData();
      wavFd.append('file', new File([makeSyntheticWav(1)], 'lake-score.wav', { type: 'audio/wav' }));
      wavFd.append('title', '湖畔配乐');
      wavFd.append('boundTheme', 'into_nature');
      await app.request('/api/v1/studio/cinema/audio', { method: 'POST', headers: authHeaders, body: wavFd });

      // 1. Reject recursive/unsafe backup targets (vault dir, parent dir containing dataDir, relative path)
      const badVaultRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ targetDir: config.vaultDir }),
      });
      expect(badVaultRes.status).toBe(400);

      const badParentRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ targetDir: path.dirname(dataDir) }),
      });
      expect(badParentRes.status).toBe(400);

      // 2. Simulate interrupted backup -> must NOT leave half-written backup dir!
      await expect(
        createStudioBackup(dbCtx, storage, config, { simulateFailureAfterCopy: true }),
      ).rejects.toThrow('SIMULATED_BACKUP_INTERRUPTION');
      const dirsAfterFail = fs.readdirSync(config.backupsDir);
      expect(
        dirsAfterFail.filter((d) => d.startsWith('.staging-backup-') || d.startsWith('backup-')),
      ).toHaveLength(0);

      // 3. Create valid v2 backup via API
      const createRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({}),
      });
      expect(createRes.status).toBe(201);
      const created = await readJson<{ backup: BackupSummaryDTO; verification: BackupVerificationDTO }>(
        createRes,
      );
      expect(created.backup.manifestVersion).toBe(2);
      expect(created.backup.includesAudio).toBe(true);
      expect(created.verification.ok).toBe(true);
      expect(created.verification.verifiedPhotoFiles).toBe(1);
      expect(created.verification.verifiedAudioFiles).toBe(1);

      // 4. Run Restore Dry-Run in temp dir
      const dryRunRes = await app.request('/api/v1/studio/restore/dry-run', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ backupId: created.backup.id }),
      });
      expect(dryRunRes.status).toBe(200);
      const dryRun = await readJson<RestoreDryRunResultDTO>(dryRunRes);
      expect(dryRun.ok).toBe(true);
      expect(dryRun.restoredDbCounts?.assets).toBe(1);
      expect(dryRun.restoredDbCounts?.audioTracks).toBe(1);

      // 5. Reject live archive overwrite via isolated restore API
      const liveRejectRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: created.backup.id,
          targetDir: dataDir,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(liveRejectRes.status).toBe(400);

      // 6. Simulate mid-restore interruption -> atomic rollback must leave targetDir absent/empty!
      const rollbackDir = path.join(os.tmpdir(), `moments-restore-rb-${Date.now()}`);
      tmpDirs.push(rollbackDir);
      await expect(
        executeIsolatedRestore(dbCtx, config, {
          backupId: created.backup.id,
          targetDir: rollbackDir,
          simulateFailureMidRestore: true,
        }),
      ).rejects.toThrow('SIMULATED_RESTORE_INTERRUPTION');
      expect(fs.existsSync(rollbackDir)).toBe(false);

      // 7. Execute real Isolated Directory Restore & verify restored DB + files!
      const isolatedDir = path.join(os.tmpdir(), `moments-restore-ok-${Date.now()}`);
      tmpDirs.push(isolatedDir);
      const restoreRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: created.backup.id,
          targetDir: isolatedDir,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(restoreRes.status).toBe(201);
      const restored = await readJson<IsolatedRestoreResultDTO>(restoreRes);
      expect(restored.ok).toBe(true);
      expect(restored.verifiedPhotoFiles).toBe(1);
      expect(restored.verifiedAudioFiles).toBe(1);
      const restoredDb = openDatabase(restored.dbPath);
      expect(restoredDb.db.select().from(schema.memories).all()).toHaveLength(1);
      expect(restoredDb.db.select().from(schema.cinemaAudioTracks).all()).toHaveLength(1);
      restoredDb.close();

      // 8. Corrupt a photo inside the backup -> verify BOTH verify & isolated restore REJECT it!
      const origVaultDir = path.join(created.backup.bundleDir, 'vault', 'originals');
      const walkFirstFile = (dir: string): string => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, ent.name);
          if (ent.isDirectory()) return walkFirstFile(p);
          return p;
        }
        throw new Error('no file');
      };
      const backedPhoto = walkFirstFile(origVaultDir);
      fs.appendFileSync(backedPhoto, Buffer.from('CORRUPT'));

      const verifyBad = await readJson<BackupVerificationDTO>(
        await app.request('/api/v1/studio/backups/verify', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ backupId: created.backup.id }),
        }),
      );
      expect(verifyBad.ok).toBe(false);
      expect(verifyBad.corruptPhotoFiles).toBe(1);

      const badRestoreDir = path.join(os.tmpdir(), `moments-restore-bad-${Date.now()}`);
      tmpDirs.push(badRestoreDir);
      const rejectCorruptRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: created.backup.id,
          targetDir: badRestoreDir,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(rejectCorruptRes.status).toBe(400);
      expect(fs.existsSync(badRestoreDir)).toBe(false);

      // 9. Health Check: orphan file reported (NEVER auto-deleted!) & missing derivative detected + controlled rebuild
      const orphanPath = path.join(config.vaultDir, 'originals', 'orphan-test.bin');
      fs.writeFileSync(orphanPath, Buffer.from('unreferenced-bytes'));

      const [thumbVariant] = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.assetId, asset.id))
        .all();
      const [origVersion] = dbCtx.db
        .select()
        .from(schema.mediaFileVersions)
        .where(eq(schema.mediaFileVersions.assetId, asset.id))
        .all();
      const origHashBefore = (await sha256File(storage.resolveSafePath(origVersion.storageKey))).sha256;

      // Remove one derivative file to simulate missing cache
      fs.unlinkSync(storage.resolveSafePath(thumbVariant.storageKey));

      const storageOv = await readJson<StorageOverviewDTO>(
        await app.request('/api/v1/studio/health/storage', { headers: authHeaders }),
      );
      expect(storageOv.originals.count).toBe(1);
      expect(storageOv.audio.count).toBe(1);

      const health = await readJson<IntegrityCheckResultDTO>(
        await app.request('/api/v1/studio/health/check', { method: 'POST', headers: authHeaders }),
      );
      expect(health.originalsValid).toBe(1);
      expect(health.audioValid).toBe(1);
      expect(health.unreferencedFiles.some((u) => u.relativePath.includes('orphan-test.bin'))).toBe(true);
      // Read-only check MUST NOT delete orphan file!
      expect(fs.existsSync(orphanPath)).toBe(true);
      expect(health.missingDerivativeAssets.length).toBe(1);

      // Controlled derivative rebuild restores missing derivative without modifying original
      const rebuild = await readJson<DerivativeRebuildResultDTO>(
        await app.request('/api/v1/studio/health/rebuild-derivatives', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({}),
        }),
      );
      expect(rebuild.rebuiltCount).toBe(1);
      const [rebuiltVariant] = dbCtx.db
        .select()
        .from(schema.mediaVariants)
        .where(eq(schema.mediaVariants.id, thumbVariant.id))
        .all();
      expect(await storage.exists(rebuiltVariant.storageKey)).toBe(true);
      const healthAfterRebuild = await readJson<IntegrityCheckResultDTO>(
        await app.request('/api/v1/studio/health/check', { method: 'POST', headers: authHeaders }),
      );
      expect(healthAfterRebuild.missingDerivativeAssets).toHaveLength(0);
      const origHashAfter = (await sha256File(storage.resolveSafePath(origVersion.storageKey))).sha256;
      expect(origHashAfter).toBe(origHashBefore);

      // 10. Security overview & audit log persistence across DB close/reopen (server restart)
      const sec = await readJson<SecurityOverviewDTO>(
        await app.request('/api/v1/studio/security', { headers: authHeaders }),
      );
      expect(sec.privateOnlyEnforced).toBe(true);
      expect(sec.permanentDeleteEnabled).toBe(false);
      expect(sec.logs.length).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(sec.logs)).not.toContain('backup-secret-2026');

      const backupsOv = await readJson<BackupsOverviewDTO>(
        await app.request('/api/v1/studio/backups', { headers: authHeaders }),
      );
      expect(backupsOv.recentRuns.some((r) => r.status === 'failed')).toBe(true);
    } finally {
      dbCtx.close();
    }
  });

  it('enforces Phase 08.4-R1 blocking fixes (IA-01..IA-06 & audio SHA-256 baseline audit)', { timeout: 15_000 }, async () => {
    const { config, dbCtx, storage, app } = makeTempEnv();
    try {
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'r1-blocking-secret-2026', displayName: 'Owner' }),
      });
      const cookie = setupRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      const authHeaders = { Cookie: cookie };
      const jsonHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      // Seed 2 photos, 1 memory, 1 bound audio track
      const fd = new FormData();
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1000, 700, [140, 100, 80])], 'r1-a.jpg', { type: 'image/jpeg' }),
      );
      fd.append(
        'files',
        new File([await makeSyntheticJpeg(1000, 700, [60, 110, 150])], 'r1-b.jpg', { type: 'image/jpeg' }),
      );
      const imp = await readJson<StudioImportBatchResultDTO>(
        await app.request('/api/v1/studio/assets/import', { method: 'POST', headers: authHeaders, body: fd }),
      );
      const [a1, a2] = imp.items.map((i) => i.asset!);
      const mem = await readJson<{ memoryId: string; slug: string }>(
        await app.request('/api/v1/studio/memories', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ title: 'R1 验收记忆', assetIds: [a1.id, a2.id], coverAssetId: a1.id }),
        }),
      );

      const wavFd = new FormData();
      wavFd.append('file', new File([makeSyntheticWav(1)], 'r1-theme.wav', { type: 'audio/wav' }));
      wavFd.append('title', 'R1 主题配乐');
      wavFd.append('boundTheme', 'urban_light');
      const audioTrack = await readJson<{ id: string }>(
        await app.request('/api/v1/studio/cinema/audio', {
          method: 'POST',
          headers: authHeaders,
          body: wavFd,
        }),
      );

      const baseBackup = await readJson<{ backup: BackupSummaryDTO; verification: BackupVerificationDTO }>(
        await app.request('/api/v1/studio/backups', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({}),
        }),
      );
      expect(baseBackup.verification.ok).toBe(true);
      const baseManifest = JSON.parse(
        fs.readFileSync(path.join(baseBackup.backup.bundleDir, 'manifest.json'), 'utf-8'),
      );

      // IA-01 (a): Manifest omission (audio removed from manifest & disk while still in SQLite snapshot) MUST FAIL verify, dry-run, and restore!
      const omittedDir = path.join(config.backupsDir, 'backup-2099-01-01T00-00-00-101Z');
      fs.cpSync(baseBackup.backup.bundleDir, omittedDir, { recursive: true });
      const omittedManifest = structuredClone(baseManifest);
      const removedAudio = omittedManifest.referencedAudioTracks.pop();
      fs.unlinkSync(path.join(omittedDir, removedAudio.backupRelativePath));
      fs.writeFileSync(path.join(omittedDir, 'manifest.json'), JSON.stringify(omittedManifest));

      const omittedVerify = await verifyBackupBundle(omittedDir, path.basename(omittedDir));
      expect(omittedVerify.ok).toBe(false);
      expect(omittedVerify.missingAudioFiles).toBe(1);
      expect(omittedVerify.totalAudioFiles).toBe(1);

      const omittedDry = await readJson<RestoreDryRunResultDTO>(
        await app.request('/api/v1/studio/restore/dry-run', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ backupId: path.basename(omittedDir) }),
        }),
      );
      expect(omittedDry.ok).toBe(false);

      const omittedTarget = path.join(os.tmpdir(), `moments-r1-omit-${Date.now()}`);
      tmpDirs.push(omittedTarget);
      const omittedRestore = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: path.basename(omittedDir),
          targetDir: omittedTarget,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(omittedRestore.status).toBe(400);
      expect(fs.existsSync(omittedTarget)).toBe(false);

      // IA-01 (b): Legacy Manifest v1 with audio rows in snapshot DB MUST be flagged partial & rejected from full restore!
      const v1Dir = path.join(config.backupsDir, 'backup-2099-01-01T00-00-00-102Z');
      fs.cpSync(baseBackup.backup.bundleDir, v1Dir, { recursive: true });
      const v1Manifest = structuredClone(omittedManifest);
      delete v1Manifest.referencedAudioTracks;
      delete v1Manifest.includesAudio;
      v1Manifest.manifestVersion = 1;
      fs.unlinkSync(path.join(v1Dir, removedAudio.backupRelativePath));
      fs.writeFileSync(path.join(v1Dir, 'manifest.json'), JSON.stringify(v1Manifest));

      const v1Verify = await verifyBackupBundle(v1Dir, path.basename(v1Dir));
      expect(v1Verify.ok).toBe(false);
      expect(v1Verify.isPartialBackup).toBe(true);
      expect(v1Verify.uncoveredAudioCount).toBe(1);
      const v1Target = path.join(os.tmpdir(), `moments-r1-v1-${Date.now()}`);
      tmpDirs.push(v1Target);
      const v1Restore = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: path.basename(v1Dir),
          targetDir: v1Target,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(v1Restore.status).toBe(400);
      expect(fs.existsSync(v1Target)).toBe(false);

      // IA-02: Concurrent write during backup copy MUST NOT cause manifest to diverge from SQLite snapshot!
      let enteredCopy!: () => void;
      let releaseWrite!: () => void;
      const copyStarted = new Promise<void>((r) => {
        enteredCopy = r;
      });
      const waitWrite = new Promise<void>((r) => {
        releaseWrite = r;
      });
      const origExists = storage.exists.bind(storage);
      let pausedOnce = false;
      storage.exists = async (key: string) => {
        if (!pausedOnce) {
          pausedOnce = true;
          enteredCopy();
          await waitWrite;
        }
        return origExists(key);
      };
      const racingBackup = createConsistentLocalBackup(dbCtx, storage, config.backupsDir, {
        includeOriginals: true,
      });
      await Promise.race([copyStarted, racingBackup]);
      const delDuringBackup = await app.request('/api/v1/studio/trash/delete', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ entityType: 'audio', entityId: audioTrack.id }),
      });
      expect(delDuringBackup.status).toBe(200);
      releaseWrite();
      const raced = await racingBackup;
      storage.exists = origExists;
      expect(raced.manifest.referencedAudioTracks?.[0].deletedAt).toBeNull();
      expect((await verifyBackupBundle(raced.bundleDir!)).ok).toBe(true);

      // Restore audio before IA-05 test
      await app.request('/api/v1/studio/trash/restore', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ items: [{ entityType: 'audio', entityId: audioTrack.id }] }),
      });

      // IA-03: Concurrent same-target restores (including path-case alias on Windows) -> 1 succeeds (201), others 409, zero corruption!
      for (let round = 0; round < 3; round++) {
        const colliding = path.join(os.tmpdir(), `moments-r1-race-${Date.now()}-${round}`);
        tmpDirs.push(colliding);
        const aliasTarget = process.platform === 'win32' ? colliding.toUpperCase() : colliding;
        const responses = await Promise.all([
          app.request('/api/v1/studio/restore/isolated', {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({
              backupId: baseBackup.backup.id,
              targetDir: colliding,
              confirmPhrase: 'RESTORE_ISOLATED',
            }),
          }),
          app.request('/api/v1/studio/restore/isolated', {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({
              backupId: baseBackup.backup.id,
              targetDir: aliasTarget,
              confirmPhrase: 'RESTORE_ISOLATED',
            }),
          }),
          app.request('/api/v1/studio/restore/isolated', {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify({
              backupId: baseBackup.backup.id,
              targetDir: colliding,
              confirmPhrase: 'RESTORE_ISOLATED',
            }),
          }),
        ]);
        const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
        expect(statuses).toEqual([201, 409, 409]);
        const restoredDb = openDatabase(path.join(colliding, 'db', 'moments.db'));
        try {
          expect(restoredDb.db.select().from(schema.mediaFileVersions).all()).toHaveLength(2);
          expect(restoredDb.db.select().from(schema.cinemaAudioTracks).all()).toHaveLength(1);
        } finally {
          restoredDb.close();
        }
      }

      // IA-04: Reject Windows directory junction, UNC path, and device path for BOTH backup and restore!
      const guards = {
        dataDir: config.dataDir,
        vaultDir: config.vaultDir,
        dbDir: path.dirname(config.dbPath),
        stagingDir: path.join(config.dataDir, 'staging'),
      };
      expect(() => validateBackupTargetDirectory('\\\\invalid-host.invalid\\qa', guards)).toThrow();
      expect(() => validateBackupTargetDirectory('\\\\?\\C:\\temp-device', guards)).toThrow();
      expect(() =>
        validateIsolatedRestoreTarget('\\\\invalid-host.invalid\\qa', config, baseBackup.backup.bundleDir),
      ).toThrow();

      if (process.platform === 'win32') {
        const vaultSub = path.join(config.vaultDir, 'r1-junction-sub');
        fs.mkdirSync(vaultSub, { recursive: true });
        const junctionAlias = path.join(os.tmpdir(), `moments-r1-junc-${Date.now()}`);
        fs.symlinkSync(vaultSub, junctionAlias, 'junction');
        try {
          expect(() => validateBackupTargetDirectory(junctionAlias, guards)).toThrow(
            /REPARSE_POINT_REJECTED/,
          );
          expect(() =>
            validateIsolatedRestoreTarget(junctionAlias, config, baseBackup.backup.bundleDir),
          ).toThrow(/REPARSE_POINT_REJECTED/);
        } finally {
          fs.rmdirSync(junctionAlias);
        }
      }

      // IA-05: Legacy DELETE /api/v1/studio/cinema/audio/:trackId MUST create trash snapshot & preserve boundTheme on restore!
      const snapsBefore = dbCtx.db
        .select()
        .from(schema.trashSnapshots)
        .where(eq(schema.trashSnapshots.entityType, 'audio'))
        .all().length;
      const legacyDel = await app.request(`/api/v1/studio/cinema/audio/${audioTrack.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      expect(legacyDel.status).toBe(200);
      const snapsAfter = dbCtx.db
        .select()
        .from(schema.trashSnapshots)
        .where(eq(schema.trashSnapshots.entityType, 'audio'))
        .all().length;
      expect(snapsAfter).toBe(snapsBefore + 1);
      const legacyRestore = await readJson<TrashRestoreResultDTO>(
        await app.request('/api/v1/studio/trash/restore', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ items: [{ entityType: 'audio', entityId: audioTrack.id }] }),
        }),
      );
      expect(legacyRestore.restoredCount).toBe(1);
      const [restoredTrackRow] = dbCtx.db
        .select()
        .from(schema.cinemaAudioTracks)
        .where(eq(schema.cinemaAudioTracks.id, audioTrack.id))
        .all();
      expect(restoredTrackRow.boundTheme).toBe('urban_light');

      // IA-06: Failed derivative write keeps original + memory link & surfaces originalSaved + assetId; retry rebuilds cleanly
      const ioBuf = await makeSyntheticJpeg(900, 600, [50, 90, 130]);
      const origPutBuf = storage.putBuffer.bind(storage);
      let failOnce = false;
      storage.putBuffer = async (key: string, data: Buffer) => {
        if (key.startsWith('derivatives/') && !failOnce) {
          failOnce = true;
          throw new Error('R1 synthetic derivative fault');
        }
        return origPutBuf(key, data);
      };
      const ioFd = new FormData();
      ioFd.append('files', new File([ioBuf], 'io-r1.jpg', { type: 'image/jpeg' }));
      ioFd.append('memoryId', mem.memoryId);
      const failedImp = await readJson<StudioImportBatchResultDTO>(
        await app.request('/api/v1/studio/assets/import', {
          method: 'POST',
          headers: authHeaders,
          body: ioFd,
        }),
      );
      storage.putBuffer = origPutBuf;
      expect(failedImp.failed).toBe(1);
      expect(failedImp.items[0].originalSaved).toBe(true);
      expect(failedImp.items[0].assetId).toBeTruthy();
      const linkedAfterPartial = dbCtx.db
        .select()
        .from(schema.memoryAssets)
        .where(eq(schema.memoryAssets.assetId, failedImp.items[0].assetId!))
        .all();
      expect(linkedAfterPartial).toHaveLength(1);

      const retryFd = new FormData();
      retryFd.append('files', new File([ioBuf], 'io-r1.jpg', { type: 'image/jpeg' }));
      retryFd.append('memoryId', mem.memoryId);
      const retryImp = await readJson<StudioImportBatchResultDTO>(
        await app.request('/api/v1/studio/assets/import', {
          method: 'POST',
          headers: authHeaders,
          body: retryFd,
        }),
      );
      expect(retryImp.rebuilt).toBe(1);

      // Supplemental Audio SHA-256 baseline check: distinguish null DB sha256 from file corruption without mutating DB!
      dbCtx.sqlite.prepare('UPDATE cinema_audio_tracks SET sha256 = NULL WHERE id = ?').run(audioTrack.id);
      const healthNullSha = await readJson<IntegrityCheckResultDTO>(
        await app.request('/api/v1/studio/health/check', { method: 'POST', headers: authHeaders }),
      );
      expect(healthNullSha.corruptAudio).toHaveLength(0);
      expect(healthNullSha.audioMissingSha256Baseline).toHaveLength(1);
      expect(healthNullSha.status).toBe('warning');
      const [stillNullRow] = dbCtx.db
        .select()
        .from(schema.cinemaAudioTracks)
        .where(eq(schema.cinemaAudioTracks.id, audioTrack.id))
        .all();
      expect(stillNullRow.sha256).toBeNull();
    } finally {
      dbCtx.close();
    }
  });

  it('Phase 08.4-R2 regressions: IA-03 lock metadata I/O cleanup & IA-04 dotted subdirectory boundary guard', { timeout: 15_000 }, async () => {
    const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-r2-'));
    tmpDirs.push(workRoot);
    const repoRoot = path.join(workRoot, 'repo');
    const sourceMedia = path.join(workRoot, 'MOMENTS-Media');
    const dataDir = path.join(workRoot, 'data');
    fs.mkdirSync(repoRoot, { recursive: true });
    fs.mkdirSync(sourceMedia, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const config = loadServerConfig({
      dataDir,
      repoRoot,
      host: '127.0.0.1',
      port: 0,
      minFreeBytes: 1024,
    });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    try {
      const { app } = createApp({ dbCtx, config, storage });
      const { rawToken } = createOwnerSession(dbCtx, { ttlHours: 1 });
      const authHeaders = { Cookie: `${SESSION_COOKIE_NAME}=${rawToken}` };
      const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

      // Seed 1 photo + 1 audio track and create a verified v2 backup
      const photoBuf = await makeSyntheticJpeg(900, 600, [140, 120, 100]);
      const fd = new FormData();
      fd.append('files', new File([photoBuf], 'r2-photo.jpg', { type: 'image/jpeg' }));
      const impRes = await app.request('/api/v1/studio/assets/import', {
        method: 'POST',
        headers: authHeaders,
        body: fd,
      });
      expect(impRes.status).toBe(201);

      const audioFd = new FormData();
      audioFd.append('file', new File([makeSyntheticWav(1)], 'r2.wav', { type: 'audio/wav' }));
      audioFd.append('title', 'R2 Audio');
      const audRes = await app.request('/api/v1/studio/cinema/audio', {
        method: 'POST',
        headers: authHeaders,
        body: audioFd,
      });
      expect(audRes.status).toBe(201);

      const backupRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({}),
      });
      expect(backupRes.status).toBe(201);
      const createdBackup = await readJson<{
        backup: BackupSummaryDTO;
        verification: BackupVerificationDTO;
      }>(backupRes);
      expect(createdBackup.verification.ok).toBe(true);
      const manifest = JSON.parse(
        fs.readFileSync(path.join(createdBackup.backup.bundleDir, 'manifest.json'), 'utf-8'),
      );

      // --- IA-03 (R1-01): Catchable I/O failure during lock metadata write must clean up the lock & allow direct retry ---
      const lockWorkDir = path.join(workRoot, 'restore-work');
      fs.mkdirSync(lockWorkDir, { recursive: true });
      const lockTarget = path.join(lockWorkDir, 'lock-metadata-failure');
      const origWriteFileSync = fs.writeFileSync.bind(fs);
      let injected = false;
      (fs as { writeFileSync: typeof fs.writeFileSync }).writeFileSync = ((
        file: fs.PathOrFileDescriptor,
        data: string | NodeJS.ArrayBufferView,
        options?: fs.WriteFileOptions,
      ) => {
        if (
          typeof file === 'number' &&
          typeof data === 'string' &&
          data.includes('startedAt') &&
          JSON.parse(data).targetDir === lockTarget
        ) {
          injected = true;
          throw Object.assign(new Error('R2 injected EIO on lock metadata write'), { code: 'EIO' });
        }
        return origWriteFileSync(file, data, options);
      }) as typeof fs.writeFileSync;

      let failRes: Response;
      try {
        failRes = await app.request('/api/v1/studio/restore/isolated', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            backupId: createdBackup.backup.id,
            targetDir: lockTarget,
            confirmPhrase: 'RESTORE_ISOLATED',
          }),
        });
      } finally {
        (fs as { writeFileSync: typeof fs.writeFileSync }).writeFileSync = origWriteFileSync;
      }

      expect(injected).toBe(true);
      expect(failRes.status).toBe(500);
      expect(fs.existsSync(lockTarget)).toBe(false);
      // Zero leftover lock or staging files after catchable lock metadata failure
      const residueAfterFailure = fs
        .readdirSync(lockWorkDir)
        .filter((n) => n.endsWith('.moments-restore.lock') || n.startsWith('.moments-restore-stage-'));
      expect(residueAfterFailure).toEqual([]);

      // Direct retry on the exact same target MUST succeed without manual lock deletion!
      const retryRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: createdBackup.backup.id,
          targetDir: lockTarget,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(retryRes.status).toBe(201);
      const postVerify = await verifyRestoredArchiveConsistency(lockTarget, manifest);
      expect(postVerify.ok).toBe(true);
      expect(postVerify.verifiedPhotoFiles).toBe(1);
      expect(postVerify.verifiedAudioFiles).toBe(1);
      expect(
        fs
          .readdirSync(lockWorkDir)
          .filter((n) => n.endsWith('.moments-restore.lock') || n.startsWith('.moments-restore-stage-')),
      ).toEqual([]);

      // Foreign process lock MUST NOT be deleted when a conflicting request receives 409
      const foreignTarget = path.join(lockWorkDir, 'foreign-locked');
      const foreignLockFile = path.join(lockWorkDir, '.foreign-locked.moments-restore.lock');
      const foreignPayload = JSON.stringify({
        opId: 'FOREIGN-OP-ID',
        pid: 999999,
        targetDir: foreignTarget,
        startedAt: new Date().toISOString(),
      });
      fs.writeFileSync(foreignLockFile, foreignPayload, 'utf-8');
      const conflictRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: createdBackup.backup.id,
          targetDir: foreignTarget,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(conflictRes.status).toBe(409);
      expect(fs.existsSync(foreignLockFile)).toBe(true);
      expect(fs.readFileSync(foreignLockFile, 'utf-8')).toBe(foreignPayload);
      fs.unlinkSync(foreignLockFile);

      // --- IA-04 (R1-02): Whole-segment path containment for `..photos`, `..backup`, `..draft` ---
      expect(isPhysicalSubPath(config.dataDir, path.join(config.dataDir, '..draft'))).toBe(true);
      expect(isPhysicalSubPath(config.dataDir, path.join(config.dataDir, '..photos', 'sub'))).toBe(true);
      expect(isPhysicalSubPath(config.dataDir, path.join(config.dataDir, '..'))).toBe(false);
      expect(isPhysicalSubPath(config.dataDir, path.join(workRoot, 'data-sibling'))).toBe(false);
      if (process.platform === 'win32') {
        expect(isPhysicalSubPath('C:\\Archive', 'c:\\archive\\..backup')).toBe(true);
        expect(isPhysicalSubPath('C:\\Archive', 'D:\\Archive\\..backup')).toBe(false);
      }

      const guards = {
        dataDir: config.dataDir,
        vaultDir: config.vaultDir,
        dbDir: path.dirname(config.dbPath),
        stagingDir: path.join(config.dataDir, 'staging'),
        repoRoot: config.repoRoot,
      };
      const externalBackupDir = path.join(workRoot, 'external-backups', 'backup-2099-01-01');
      const dottedVault = path.join(config.vaultDir, '..backup');
      const dottedLive = path.join(config.dataDir, '..photos');
      const dottedMedia = path.join(sourceMedia, '..draft');
      const dottedBundle = path.join(externalBackupDir, '..draft');
      for (const dir of [dottedVault, dottedLive, dottedMedia, dottedBundle]) {
        fs.mkdirSync(dir, { recursive: true });
      }

      // Direct guard matrix: dotted children and their non-existent descendants MUST be rejected
      expect(() => validateBackupTargetDirectory(dottedVault, guards)).toThrow(/UNSAFE_BACKUP_TARGET/);
      expect(() => validateBackupTargetDirectory(path.join(dottedVault, 'new'), guards)).toThrow(
        /UNSAFE_BACKUP_TARGET/,
      );
      expect(() => validateBackupTargetDirectory(dottedMedia, guards)).toThrow(/UNSAFE_BACKUP_TARGET/);
      expect(() => validateBackupTargetDirectory(path.join(dottedMedia, 'new'), guards)).toThrow(
        /UNSAFE_BACKUP_TARGET/,
      );
      expect(() => validateBackupTargetDirectory(dottedBundle, guards)).toThrow(/RECURSIVE_BACKUP_TARGET/);

      expect(() =>
        validateIsolatedRestoreTarget(dottedVault, config, externalBackupDir),
      ).toThrow(/LIVE_ARCHIVE_PROTECTED/);
      expect(() =>
        validateIsolatedRestoreTarget(dottedLive, config, externalBackupDir),
      ).toThrow(/LIVE_ARCHIVE_PROTECTED/);
      expect(() =>
        validateIsolatedRestoreTarget(path.join(dottedLive, 'new'), config, externalBackupDir),
      ).toThrow(/LIVE_ARCHIVE_PROTECTED/);
      expect(() =>
        validateIsolatedRestoreTarget(dottedMedia, config, externalBackupDir),
      ).toThrow(/UNSAFE_RESTORE_TARGET/);
      expect(() =>
        validateIsolatedRestoreTarget(dottedBundle, config, externalBackupDir),
      ).toThrow(/UNSAFE_RESTORE_TARGET/);
      expect(() =>
        validateIsolatedRestoreTarget(path.join(dottedBundle, 'new'), config, externalBackupDir),
      ).toThrow(/UNSAFE_RESTORE_TARGET/);

      // End-to-end API rejection + filesystem zero-write verification
      const badBackupRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ targetDir: dottedMedia }),
      });
      expect(badBackupRes.status).toBe(400);
      expect(fs.readdirSync(dottedMedia)).toEqual([]);

      const badVaultBackupRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ targetDir: dottedVault }),
      });
      expect(badVaultBackupRes.status).toBe(400);
      expect(fs.readdirSync(dottedVault)).toEqual([]);

      const badRestoreRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: createdBackup.backup.id,
          targetDir: dottedLive,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(badRestoreRes.status).toBe(400);
      expect(fs.readdirSync(dottedLive)).toEqual([]);

      // Legitimate external independent directories (even named `..external-*`) MUST still succeed!
      const legalExternalBackup = path.join(workRoot, '..external-backups');
      const legalBackupRes = await app.request('/api/v1/studio/backups', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ targetDir: legalExternalBackup }),
      });
      expect(legalBackupRes.status).toBe(201);

      const legalExternalRestore = path.join(workRoot, '..external-restore');
      const legalRestoreRes = await app.request('/api/v1/studio/restore/isolated', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          backupId: createdBackup.backup.id,
          targetDir: legalExternalRestore,
          confirmPhrase: 'RESTORE_ISOLATED',
        }),
      });
      expect(legalRestoreRes.status).toBe(201);
      expect((await verifyRestoredArchiveConsistency(legalExternalRestore, manifest)).ok).toBe(true);
    } finally {
      dbCtx.close();
    }
  });
});
