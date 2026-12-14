import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { loadServerConfig, ensureDataLayout } from './config';
import { openDatabase, schema } from './db';
import { LocalFsStorageDriver, sha256Buffer } from './media/storage';
import { createApp } from './app';
import { ingestDirectory } from './media/ingest';

const tmpDirs: string[] = [];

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

async function createTestHarness(authRateLimitMax = 50) {
  const dataDir = makeTmpDir('moments-api-data-');
  const srcDir = makeTmpDir('moments-api-src-');

  await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 120, b: 80 } } })
    .jpeg({ quality: 88 })
    .toFile(path.join(srcDir, 'public-photo.jpg'));
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 40, g: 70, b: 140 } } })
    .jpeg({ quality: 88 })
    .toFile(path.join(srcDir, 'private-photo.jpg'));

  const config = loadServerConfig({
    dataDir,
    minFreeBytes: 1024,
  });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
  const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
  const pubAssetId = versions.find((v) => v.originalFilename === 'public-photo.jpg')!.assetId;
  const privAssetId = versions.find((v) => v.originalFilename === 'private-photo.jpg')!.assetId;

  const now = new Date().toISOString();
  const publicMemId = ulid();
  const privateMemId = ulid();

  // Set pubAsset public, privAsset private
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'public', caption: '公开照片' })
    .where(eq(schema.mediaAssets.id, pubAssetId))
    .run();
  dbCtx.db
    .update(schema.mediaAssets)
    .set({ visibility: 'private', caption: '私人子照片' })
    .where(eq(schema.mediaAssets.id, privAssetId))
    .run();

  // Public memory containing BOTH a public asset and a private child asset!
  dbCtx.db
    .insert(schema.memories)
    .values([
      {
        id: publicMemId,
        slug: 'public-trip',
        title: '公开旅行事件',
        shortTitle: '公开旅行',
        eventType: 'travel',
        datePrecision: 'day',
        dateStart: '2026-06-06',
        coverAssetId: pubAssetId,
        visibility: 'public',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: privateMemId,
        slug: 'private-diary',
        title: '私密日记事件',
        shortTitle: '私密日记',
        eventType: 'daily',
        datePrecision: 'day',
        dateStart: '2026-07-01',
        coverAssetId: privAssetId,
        visibility: 'private',
        sourceOrigin: 'archive',
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  dbCtx.db
    .insert(schema.memoryAssets)
    .values([
      { memoryId: publicMemId, assetId: pubAssetId, sortOrder: 0, role: 'highlight', createdAt: now },
      // Deliberately link a PRIVATE child asset inside the PUBLIC memory (Constraint B test!)
      { memoryId: publicMemId, assetId: privAssetId, sortOrder: 1, role: 'normal', createdAt: now },
      { memoryId: privateMemId, assetId: privAssetId, sortOrder: 0, role: 'highlight', createdAt: now },
    ])
    .run();

  const { app } = createApp({ dbCtx, storage, config, authRateLimitMax });
  return { app, dbCtx, storage, pubAssetId, privAssetId, publicMemId, privateMemId, srcDir };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Track C: Hono API, Owner Auth, Default-Deny Access Control & Media Security', () => {
  it('enforces default private_only mode, owner bootstrap/login/logout, cache headers, and original protection', async () => {
    const { app, dbCtx, pubAssetId, privAssetId, srcDir } = await createTestHarness();
    try {
      // 1. Unauthenticated checks in default private_only mode -> all 401
      const meAnon = await app.request('/api/v1/auth/me');
      expect(meAnon.status).toBe(200);
      expect(meAnon.headers.get('cache-control')).toBe('no-store');
      const meJson = (await meAnon.json()) as {
        authenticated: boolean;
        ownerConfigured: boolean;
        accessMode: string;
      };
      expect(meJson.authenticated).toBe(false);
      expect(meJson.ownerConfigured).toBe(false);
      expect(meJson.accessMode).toBe('private_only');

      expect((await app.request('/api/v1/home')).status).toBe(401);
      expect((await app.request('/api/v1/memories')).status).toBe(401);
      expect((await app.request('/api/v1/memories/facets')).status).toBe(401);
      expect((await app.request('/api/v1/memories/public-trip')).status).toBe(401);
      expect((await app.request(`/api/v1/assets/${pubAssetId}`)).status).toBe(401);
      expect((await app.request(`/media/derivatives/${pubAssetId}/thumb`)).status).toBe(401);
      expect((await app.request(`/media/derivatives/${privAssetId}/thumb`)).status).toBe(401);
      expect((await app.request(`/media/originals/${pubAssetId}`)).status).toBe(401);

      // 2. Owner bootstrap setup
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'strong-password-2026', displayName: 'Owner' }),
      });
      expect(setupRes.status).toBe(201);
      const cookie = extractSessionCookie(setupRes);
      expect(cookie).toContain('moments_session=');
      expect(setupRes.headers.get('set-cookie')).toContain('HttpOnly');

      // Duplicate setup must be rejected with 409
      const dupSetup = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'another-password-2026' }),
      });
      expect(dupSetup.status).toBe(409);

      // 3. Authenticated owner can read catalog, private memories, derivatives (private, no-cache + ETag 304) and originals (no-store)
      const homeRes = await app.request('/api/v1/home', { headers: { Cookie: cookie } });
      expect(homeRes.status).toBe(200);
      const homeData = (await homeRes.json()) as { recent: unknown[] };
      expect(homeData.recent).toHaveLength(2);

      const derivRes = await app.request(`/media/derivatives/${privAssetId}/thumb`, {
        headers: { Cookie: cookie },
      });
      expect(derivRes.status).toBe(200);
      expect(derivRes.headers.get('cache-control')).toBe('private, no-store');
      expect(derivRes.headers.get('x-content-type-options')).toBe('nosniff');
      const etag = derivRes.headers.get('etag')!;
      expect(etag).toBeTruthy();

      // Conditional ETag 304 revalidation works for authenticated owner
      const revalRes = await app.request(`/media/derivatives/${privAssetId}/thumb`, {
        headers: { Cookie: cookie, 'If-None-Match': etag },
      });
      expect(revalRes.status).toBe(304);
      expect(revalRes.headers.get('cache-control')).toBe('private, no-store');

      // Original download returns exact bytes with Cache-Control: no-store
      const origRes = await app.request(`/media/originals/${pubAssetId}`, {
        headers: { Cookie: cookie },
      });
      expect(origRes.status).toBe(200);
      expect(origRes.headers.get('cache-control')).toBe('no-store');
      const origBuf = Buffer.from(await origRes.arrayBuffer());
      const srcBuf = fs.readFileSync(path.join(srcDir, 'public-photo.jpg'));
      expect(sha256Buffer(origBuf)).toBe(sha256Buffer(srcBuf));

      // 4. Logout immediately revokes session — previous cookie can no longer read API or direct media URL!
      const logoutRes = await app.request('/api/v1/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(logoutRes.status).toBe(200);

      expect((await app.request('/api/v1/home', { headers: { Cookie: cookie } })).status).toBe(401);
      expect(
        (await app.request(`/media/derivatives/${privAssetId}/thumb`, { headers: { Cookie: cookie } })).status,
      ).toBe(401);
      expect(
        (await app.request(`/media/originals/${pubAssetId}`, { headers: { Cookie: cookie } })).status,
      ).toBe(401);

      // 5. Wrong password returns 401; correct password creates new session
      const badLogin = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' }),
      });
      expect(badLogin.status).toBe(401);

      const goodLogin = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'strong-password-2026' }),
      });
      expect(goodLogin.status).toBe(200);
      const newCookie = extractSessionCookie(goodLogin);
      expect(newCookie).not.toBe(cookie);

      // 6. Expired session is immediately rejected
      dbCtx.db
        .update(schema.sessions)
        .set({ expiresAt: '2000-01-01T00:00:00.000Z' })
        .run();
      expect((await app.request('/api/v1/home', { headers: { Cookie: newCookie } })).status).toBe(401);
    } finally {
      dbCtx.close();
    }
  });

  it('prevents public events from exposing private child assets, blocks guest originals, hides soft-deleted items, and enforces permission tightening', async () => {
    const { app, dbCtx, pubAssetId, privAssetId, publicMemId } = await createTestHarness();
    try {
      // Switch site to curated_public
      dbCtx.db
        .update(schema.siteConfig)
        .set({ accessMode: 'curated_public' })
        .where(eq(schema.siteConfig.id, 1))
        .run();

      // Guest sees ONLY public memory; private memory is completely excluded from list & facets
      const listRes = await app.request('/api/v1/memories');
      expect(listRes.status).toBe(200);
      const listData = (await listRes.json()) as {
        items: Array<{ slug: string; mediaCount: number }>;
      };
      expect(listData.items.map((m: { slug: string }) => m.slug)).toEqual(['public-trip']);
      expect(listData.items[0].mediaCount).toBe(1); // MUST NOT count private child asset!

      // Guest requesting private memory gets 404
      expect((await app.request('/api/v1/memories/private-diary')).status).toBe(404);

      // Guest requesting public memory detail sees ONLY public child asset, NOT private child asset!
      const detailRes = await app.request('/api/v1/memories/public-trip');
      expect(detailRes.status).toBe(200);
      const detailData = (await detailRes.json()) as {
        assets: Array<{ id: string; originalUrl: string | null }>;
      };
      expect(detailData.assets.map((a: { id: string }) => a.id)).toEqual([pubAssetId]);
      expect(detailData.assets[0].originalUrl).toBeNull();

      // Direct URL to private child asset MUST BE BLOCKED even though it belongs to a public memory!
      expect((await app.request(`/api/v1/assets/${privAssetId}`)).status).toBe(404);
      expect((await app.request(`/media/derivatives/${privAssetId}/thumb`)).status).toBe(401);

      // Guest can read public photo derivative, but CANNOT read original (403)!
      const pubDeriv = await app.request(`/media/derivatives/${pubAssetId}/thumb`);
      expect(pubDeriv.status).toBe(200);
      const pubOrig = await app.request(`/media/originals/${pubAssetId}`);
      expect(pubOrig.status).toBe(403);

      // Permission tightening: change public photo to private -> immediate denial!
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ visibility: 'private' })
        .where(eq(schema.mediaAssets.id, pubAssetId))
        .run();
      expect((await app.request(`/media/derivatives/${pubAssetId}/thumb`)).status).toBe(401);

      // Soft-delete memory & asset -> hidden even after owner logs in
      const setupRes = await app.request('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'owner-password-2026' }),
      });
      const ownerCookie = extractSessionCookie(setupRes);

      const deletedAt = new Date().toISOString();
      dbCtx.db
        .update(schema.memories)
        .set({ deletedAt })
        .where(eq(schema.memories.id, publicMemId))
        .run();
      dbCtx.db
        .update(schema.mediaAssets)
        .set({ deletedAt })
        .where(eq(schema.mediaAssets.id, pubAssetId))
        .run();

      expect(
        (await app.request('/api/v1/memories/public-trip', { headers: { Cookie: ownerCookie } })).status,
      ).toBe(404);
      expect(
        (await app.request(`/media/derivatives/${pubAssetId}/thumb`, { headers: { Cookie: ownerCookie } })).status,
      ).toBe(404);
      expect(
        (await app.request(`/media/originals/${pubAssetId}`, { headers: { Cookie: ownerCookie } })).status,
      ).toBe(404);
    } finally {
      dbCtx.close();
    }
  });

  it('enforces auth rate limiting and rejects malformed/traversal route parameters', async () => {
    const { app, dbCtx } = await createTestHarness(3);
    try {
      expect((await app.request('/api/v1/memories/..%2Fetc')).status).toBe(400);
      expect((await app.request('/media/derivatives/abc/invalid_purpose')).status).toBe(400);

      // Trigger rate limiter on 4th auth attempt
      for (let i = 0; i < 3; i++) {
        await app.request('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'bad' }),
        });
      }
      const limited = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'bad' }),
      });
      expect(limited.status).toBe(429);
    } finally {
      dbCtx.close();
    }
  });
});
