import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema, type DbContext } from '../db';
import { LocalFsStorageDriver, sha256Buffer } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import { cacheControlForMedia } from '../auth/permissions';
import { DERIVATIVE_CACHE_POLICY_REV } from './archiveService';

const tmpDirs: string[] = [];
const openDbs: DbContext[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/moments_session=([^;]+)/);
  return match ? `moments_session=${match[1]}` : '';
}

function makeTinyWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 800;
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
  return buf;
}

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore cleanup close error
    }
  }
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 08.5-R3 — Media Cache Revocation & HTTP Cache-Control Security', () => {
  it('enforces non-fresh private, no-store policy on all revocable archive media kinds', () => {
    expect(cacheControlForMedia('derivative', true)).toBe('private, no-store');
    expect(cacheControlForMedia('derivative', false)).toBe('private, no-store');
    expect(cacheControlForMedia('audio', true)).toBe('private, no-store');
    expect(cacheControlForMedia('audio', false)).toBe('private, no-store');
    expect(cacheControlForMedia('original', false)).toBe('no-store');
    expect(cacheControlForMedia('original', true)).toBe('no-store');
  });

  it('prevents fresh caching on public derivatives, rejects stale ETag after revocation, and emits cp=2 URLs', async () => {
    const dataDir = makeTmpDir('moments-r3-cache-data-');
    const srcDir = makeTmpDir('moments-r3-cache-src-');

    await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 210, g: 130, b: 85 } } })
      .jpeg({ quality: 88 })
      .toFile(path.join(srcDir, 'r3-pub.jpg'));

    const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    openDbs.push(dbCtx);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
    const assetId = dbCtx.db.select().from(schema.mediaAssets).all()[0].id;
    const now = new Date().toISOString();
    const memId = ulid();

    dbCtx.db
      .update(schema.mediaAssets)
      .set({ visibility: 'public', caption: 'R3 公开可撤权测试图' })
      .where(eq(schema.mediaAssets.id, assetId))
      .run();

    dbCtx.db
      .insert(schema.memories)
      .values({
        id: memId,
        slug: 'r3-pub-mem',
        title: 'R3 公开记忆',
        shortTitle: 'R3 公开',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2026-08-08',
        coverAssetId: assetId,
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    dbCtx.db
      .insert(schema.memoryAssets)
      .values({ memoryId: memId, assetId, sortOrder: 0, role: 'hero', createdAt: now })
      .run();

    dbCtx.db
      .update(schema.siteConfig)
      .set({ accessMode: 'curated_public', ownerAvatarAssetId: assetId, updatedAt: now })
      .where(eq(schema.siteConfig.id, 1))
      .run();

    const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });

    const setupRes = await app.request('/api/v1/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'r3-owner-password-2026', displayName: 'Owner' }),
    });
    expect(setupRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(setupRes);

    // Upload private audio track
    const audioForm = new FormData();
    audioForm.append('file', new Blob([makeTinyWavBuffer()], { type: 'audio/wav' }), 'r3-audio.wav');
    const audioUpload = await app.request('/api/v1/studio/cinema/audio', {
      method: 'POST',
      headers: { Cookie: ownerCookie },
      body: audioForm,
    });
    expect(audioUpload.status).toBe(201);
    const track = (await audioUpload.json()) as { id: string };

    // 1. Emitted DTO URLs carry deterministic cache-policy namespace (`cp=2`)
    const assetJson = (await (await app.request(`/api/v1/assets/${assetId}`)).json()) as {
      thumb: string;
      ambientSrc: string;
      variants: Array<{ purpose: string; src: string }>;
    };
    expect(assetJson.thumb).toContain(`&cp=${DERIVATIVE_CACHE_POLICY_REV}`);
    expect(assetJson.ambientSrc).toContain(`&cp=${DERIVATIVE_CACHE_POLICY_REV}`);
    expect(assetJson.variants.every((v) => v.src.includes(`&cp=${DERIVATIVE_CACHE_POLICY_REV}`))).toBe(true);

    const meJson = (await (await app.request('/api/v1/auth/me')).json()) as { avatarUrl: string | null };
    expect(meJson.avatarUrl).toContain(`&cp=${DERIVATIVE_CACHE_POLICY_REV}`);

    // 2. All generated derivative purposes return `private, no-store` + `Vary: Cookie` even in curated_public
    const purposes = [...new Set([...assetJson.variants.map((v) => v.purpose), 'ambient'])];
    expect(purposes).toContain('thumb');
    expect(purposes).toContain('ambient');
    let thumbEtag = '';
    let thumbSha = '';
    for (const p of purposes) {
      const r = await app.request(`/media/derivatives/${assetId}/${p}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe('private, no-store');
      expect(r.headers.get('vary')).toContain('Cookie');
      expect(r.headers.get('cache-control')).not.toContain('public');
      expect(r.headers.get('cache-control')).not.toContain('max-age');
      if (p === 'thumb') {
        thumbEtag = r.headers.get('etag') ?? '';
        thumbSha = sha256Buffer(Buffer.from(await r.arrayBuffer()));
      }
    }
    expect(thumbEtag.length).toBeGreaterThan(2);

    // 3. Matching ETag while authorized still works (304 with private, no-store)
    const authReval = await app.request(`/media/derivatives/${assetId}/thumb`, {
      headers: { 'If-None-Match': thumbEtag },
    });
    expect(authReval.status).toBe(304);
    expect(authReval.headers.get('cache-control')).toBe('private, no-store');

    // 4. Site mode switch -> private_only: matching stale ETag MUST return 401 + no-store (NEVER 304!)
    await app.request('/api/v1/studio/site-config', {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessMode: 'private_only' }),
    });
    const staleModeEtag = await app.request(`/media/derivatives/${assetId}/thumb`, {
      headers: { 'If-None-Match': thumbEtag },
    });
    expect(staleModeEtag.status).toBe(401);
    expect(staleModeEtag.headers.get('cache-control')).toBe('no-store');
    expect(staleModeEtag.headers.get('vary')).toContain('Cookie');

    // Reopen curated_public -> parent memory tightened to private -> matching ETag MUST return 401!
    await app.request('/api/v1/studio/site-config', {
      method: 'PATCH',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessMode: 'curated_public' }),
    });
    dbCtx.db.update(schema.memories).set({ visibility: 'private' }).where(eq(schema.memories.id, memId)).run();
    const afterMemPriv = await app.request(`/media/derivatives/${assetId}/thumb`, {
      headers: { 'If-None-Match': thumbEtag },
    });
    expect(afterMemPriv.status).toBe(401);
    expect(afterMemPriv.headers.get('cache-control')).toBe('no-store');

    // Restore memory -> tighten single asset to private -> 401!
    dbCtx.db.update(schema.memories).set({ visibility: 'public' }).where(eq(schema.memories.id, memId)).run();
    dbCtx.db
      .update(schema.mediaAssets)
      .set({ visibility: 'private' })
      .where(eq(schema.mediaAssets.id, assetId))
      .run();
    const afterAssetPriv = await app.request(`/media/derivatives/${assetId}/thumb`, {
      headers: { 'If-None-Match': thumbEtag },
    });
    expect(afterAssetPriv.status).toBe(401);
    expect(afterAssetPriv.headers.get('cache-control')).toBe('no-store');

    // Restore asset -> soft-delete asset -> 404 + no-store (even with matching ETag!)
    dbCtx.db
      .update(schema.mediaAssets)
      .set({ visibility: 'public' })
      .where(eq(schema.mediaAssets.id, assetId))
      .run();
    const delRes = await app.request('/api/v1/studio/trash/delete', {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entityType: 'asset', entityId: assetId }),
    });
    expect(delRes.status).toBe(200);
    const afterTrash = await app.request(`/media/derivatives/${assetId}/thumb`, {
      headers: { 'If-None-Match': thumbEtag },
    });
    expect(afterTrash.status).toBe(404);
    expect(afterTrash.headers.get('cache-control')).toBe('no-store');

    // Restore from trash -> public access recovers with identical WebP bytes & private, no-store
    const restoreRes = await app.request('/api/v1/studio/trash/restore', {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ entityType: 'asset', entityId: assetId }] }),
    });
    expect(restoreRes.status).toBe(200);
    const restoredRead = await app.request(assetJson.thumb);
    expect(restoredRead.status).toBe(200);
    expect(restoredRead.headers.get('cache-control')).toBe('private, no-store');
    expect(sha256Buffer(Buffer.from(await restoredRead.arrayBuffer()))).toBe(thumbSha);

    // Owner audio & logout revocation
    const ownerAudio = await app.request(`/media/audio/${track.id}`, {
      headers: { Cookie: ownerCookie },
    });
    expect(ownerAudio.status).toBe(200);
    expect(ownerAudio.headers.get('cache-control')).toBe('private, no-store');
    expect(ownerAudio.headers.get('vary')).toContain('Cookie');

    await app.request('/api/v1/auth/logout', { method: 'POST', headers: { Cookie: ownerCookie } });
    const afterLogoutAudio = await app.request(`/media/audio/${track.id}`, {
      headers: { Cookie: ownerCookie },
    });
    expect(afterLogoutAudio.status).toBe(401);
    expect(afterLogoutAudio.headers.get('cache-control')).toBe('no-store');

    // Invalid parameter 400 also carries no-store
    const badParam = await app.request('/media/derivatives/bad!id/thumb');
    expect(badParam.status).toBe(400);
    expect(badParam.headers.get('cache-control')).toBe('no-store');
  });
});
