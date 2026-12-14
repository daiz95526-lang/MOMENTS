import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { ensureDataLayout, loadServerConfig } from '../config';
import { openDatabase, schema, type DbContext } from '../db';
import { LocalFsStorageDriver } from '../media/storage';
import { ingestDirectory } from '../media/ingest';
import { createApp } from '../app';
import {
  DERIVATIVE_CACHE_POLICY_REV,
  buildAudioUrl,
  buildDerivativeUrl,
  buildOriginalUrl,
  buildTrashPreviewUrl,
  inspectDerivativeUrl,
  isCompliantDerivativeUrl,
} from '../../shared/mediaUrls';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

/**
 * Explicit, reviewable allowlist for raw `/media/derivatives/` references in
 * production source files (`server/`, `shared/`, `src/`).
 *
 * - `shared/mediaUrls.ts`: the single source of truth that constructs and
 *   validates all derivative URLs and owns `DERIVATIVE_CACHE_POLICY_REV`.
 * - `server/app.ts`: HTTP route registration `'/media/derivatives/:assetId/:purpose'`
 *   only (must NEVER construct outbound derivative URLs).
 */
const DERIVATIVE_URL_BUILDER_FILE = 'shared/mediaUrls.ts';
const DERIVATIVE_ROUTE_DEFINITION_FILE = 'server/app.ts';
const ALLOWED_ROUTE_PATTERN_LITERAL = '/media/derivatives/:assetId/:purpose';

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

function stripJsComments(source: string): string {
  // Remove block comments and line comments while keeping string/template literals intact.
  let out = '';
  let i = 0;
  let quote: '"' | "'" | '`' | null = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

interface SourceViolation {
  file: string;
  line: number;
  snippet: string;
  reason: string;
}

function scanSourceForMediaUrlViolations(relPosixPath: string, rawContent: string): SourceViolation[] {
  if (relPosixPath === DERIVATIVE_URL_BUILDER_FILE) {
    return [];
  }
  const stripped = stripJsComments(rawContent);
  const lines = stripped.split(/\r?\n/);
  const violations: SourceViolation[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (line.includes('/media/derivatives/')) {
      const isAllowedRouteDef =
        relPosixPath === DERIVATIVE_ROUTE_DEFINITION_FILE &&
        line.includes(`'${ALLOWED_ROUTE_PATTERN_LITERAL}'`) &&
        !line.includes('`');
      if (!isAllowedRouteDef) {
        violations.push({
          file: relPosixPath,
          line: idx + 1,
          snippet: line.trim(),
          reason: 'Raw `/media/derivatives/` URL construction outside `shared/mediaUrls.ts`',
        });
      }
    }
    if (/[?&]cp=/.test(line)) {
      violations.push({
        file: relPosixPath,
        line: idx + 1,
        snippet: line.trim(),
        reason: 'Hardcoded `cp=` cache-policy query param outside `shared/mediaUrls.ts`',
      });
    }
  }
  return violations;
}

function walkProductionSourceFiles(dirAbs: string, out: string[] = []): string[] {
  if (!fs.existsSync(dirAbs)) return out;
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      walkProductionSourceFiles(full, out);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue;
    if (/\.test\.(ts|tsx)$/.test(entry.name)) continue;
    if (entry.name.endsWith('.d.ts')) continue;
    out.push(full);
  }
  return out;
}

interface DtoUrlFinding {
  path: string;
  url: string;
  compliant: boolean;
  reason?: string;
}

function auditPayloadDerivativeUrls(payload: unknown): {
  compliant: DtoUrlFinding[];
  violations: DtoUrlFinding[];
} {
  const compliant: DtoUrlFinding[] = [];
  const violations: DtoUrlFinding[] = [];

  const visit = (value: unknown, jsonPath: string) => {
    if (typeof value === 'string') {
      const inspection = inspectDerivativeUrl(value);
      if (inspection.isDerivativeUrl) {
        const finding: DtoUrlFinding = {
          path: jsonPath,
          url: value,
          compliant: inspection.compliant,
          reason: inspection.reason,
        };
        if (inspection.compliant) {
          compliant.push(finding);
        } else {
          violations.push(finding);
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${jsonPath}[${index}]`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        visit(v, jsonPath ? `${jsonPath}.${k}` : k);
      }
    }
  };

  visit(payload, '$');
  return { compliant, violations };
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

describe('Phase 08.5-R4 — Unified Media URL Contract & Anti-Regression Guardrails', () => {
  it('builds deterministic, properly encoded controlled media URLs and rejects legacy bare derivative URLs', () => {
    expect(buildDerivativeUrl('asset-01', 'thumb', 'deadbeef1234')).toBe(
      `/media/derivatives/asset-01/thumb?v=deadbeef1234&cp=${DERIVATIVE_CACHE_POLICY_REV}`,
    );
    expect(buildDerivativeUrl({ assetId: 'asset-01', purpose: 'ambient', versionHash: 'abcd' })).toBe(
      `/media/derivatives/asset-01/ambient?v=abcd&cp=${DERIVATIVE_CACHE_POLICY_REV}`,
    );
    expect(buildDerivativeUrl({ assetId: 'asset-01', purpose: 'thumb' })).toBe(
      `/media/derivatives/asset-01/thumb?cp=${DERIVATIVE_CACHE_POLICY_REV}`,
    );
    expect(buildDerivativeUrl('asset/1', 'thumb', 'hash&x=1')).toBe(
      `/media/derivatives/asset%2F1/thumb?v=hash%26x%3D1&cp=${DERIVATIVE_CACHE_POLICY_REV}`,
    );
    expect(() => buildDerivativeUrl('', 'thumb', 'abc')).toThrow();
    expect(() => buildDerivativeUrl('asset-01', 'invalid_purpose', 'abc')).toThrow();

    expect(buildOriginalUrl('asset-01')).toBe('/media/originals/asset-01');
    expect(buildAudioUrl('track-01')).toBe('/media/audio/track-01');
    expect(buildTrashPreviewUrl('asset-01')).toBe('/api/v1/studio/trash/preview/asset-01');

    // Positive compliance checks
    expect(
      isCompliantDerivativeUrl(`/media/derivatives/a1/thumb?v=1234&cp=${DERIVATIVE_CACHE_POLICY_REV}`),
    ).toBe(true);
    expect(isCompliantDerivativeUrl(`/media/derivatives/a1/thumb?cp=${DERIVATIVE_CACHE_POLICY_REV}`)).toBe(
      true,
    );

    // Negative checks: bare legacy URLs, pre-R3 `?v=` URLs, stale `cp=1`, invalid purpose
    expect(isCompliantDerivativeUrl('/media/derivatives/a1/thumb')).toBe(false);
    expect(inspectDerivativeUrl('/media/derivatives/a1/thumb').compliant).toBe(false);
    expect(inspectDerivativeUrl('/media/derivatives/a1/thumb?v=1234').compliant).toBe(false);
    expect(inspectDerivativeUrl('/media/derivatives/a1/thumb?v=1234&cp=1').compliant).toBe(false);
    expect(
      inspectDerivativeUrl(`/media/derivatives/a1/bogus?v=1234&cp=${DERIVATIVE_CACHE_POLICY_REV}`).compliant,
    ).toBe(false);

    // Non-derivative URLs are out of derivative scope
    expect(inspectDerivativeUrl('/api/v1/studio/trash/preview/a1').isDerivativeUrl).toBe(false);
    expect(inspectDerivativeUrl('/media/originals/a1').isDerivativeUrl).toBe(false);
    expect(inspectDerivativeUrl('/media/audio/t1').isDerivativeUrl).toBe(false);
    expect(inspectDerivativeUrl('/media/globe/1200.webp').isDerivativeUrl).toBe(false);
  });

  it('prevents any production module in server/, shared/, or src/ from bypassing shared/mediaUrls.ts', () => {
    const roots = ['server', 'shared', 'src'].map((dir) => path.join(REPO_ROOT, dir));
    const files = roots.flatMap((dir) => walkProductionSourceFiles(dir));
    expect(files.length).toBeGreaterThan(30);

    const allViolations: SourceViolation[] = [];
    for (const fileAbs of files) {
      const relPosix = path.relative(REPO_ROOT, fileAbs).replace(/\\/g, '/');
      const content = fs.readFileSync(fileAbs, 'utf8');
      allViolations.push(...scanSourceForMediaUrlViolations(relPosix, content));
    }

    expect(allViolations).toEqual([]);

    // Self-check: scanner MUST catch omitted unified builder, hardcoded cp=2, and frontend reconstruction
    expect(
      scanSourceForMediaUrlViolations(
        'server/services/someService.ts',
        'export const u = (id: string) => `/media/derivatives/${id}/thumb`;',
      ).length,
    ).toBeGreaterThan(0);

    expect(
      scanSourceForMediaUrlViolations(
        'server/services/someService.ts',
        'export const u = (id: string, h: string) => `/media/derivatives/${id}/thumb?v=${h}&cp=2`;',
      ).length,
    ).toBeGreaterThan(0);

    expect(
      scanSourceForMediaUrlViolations(
        'src/components/studio/SomeWidget.tsx',
        'const src = "/media/derivatives/" + assetId + "/thumb";',
      ).length,
    ).toBeGreaterThan(0);

    expect(
      scanSourceForMediaUrlViolations(
        'src/components/studio/SomeWidget.tsx',
        'const src = `${baseUrl}&cp=2`;',
      ).length,
    ).toBeGreaterThan(0);
  });

  it('emits only compliant cp=2 derivative URLs across all archive, cinema, and Studio trash API DTOs', async () => {
    // Negative self-check for the recursive DTO payload auditor
    const syntheticLegacyAudit = auditPayloadDerivativeUrls({
      items: [{ entityType: 'memory', thumbUrl: '/media/derivatives/legacy-asset/thumb' }],
    });
    expect(syntheticLegacyAudit.violations).toHaveLength(1);

    const dataDir = makeTmpDir('moments-r4-contract-data-');
    const srcDir = makeTmpDir('moments-r4-contract-src-');

    await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 215, g: 135, b: 82 } } })
      .jpeg({ quality: 86 })
      .toFile(path.join(srcDir, 'r4-public.jpg'));
    await sharp({ create: { width: 1000, height: 750, channels: 3, background: { r: 62, g: 110, b: 175 } } })
      .jpeg({ quality: 86 })
      .toFile(path.join(srcDir, 'r4-trashed.jpg'));

    const config = loadServerConfig({ dataDir, minFreeBytes: 1024 });
    ensureDataLayout(config);
    const dbCtx = openDatabase(config.dbPath);
    openDbs.push(dbCtx);
    const storage = new LocalFsStorageDriver(config.vaultDir);

    await ingestDirectory(dbCtx, storage, { sourceDir: srcDir });
    const versions = dbCtx.db.select().from(schema.mediaFileVersions).all();
    const pubAssetId = versions.find((v) => v.originalFilename === 'r4-public.jpg')!.assetId;
    const trashedAssetId = versions.find((v) => v.originalFilename === 'r4-trashed.jpg')!.assetId;
    const now = new Date().toISOString();

    const activeMemId = ulid();
    const trashedMemId = ulid();

    dbCtx.db
      .update(schema.mediaAssets)
      .set({ visibility: 'public', caption: 'R4 统一契约测试图', isFeatured: 1 })
      .where(eq(schema.mediaAssets.id, pubAssetId))
      .run();

    dbCtx.db
      .insert(schema.memories)
      .values([
        {
          id: activeMemId,
          slug: 'r4-active-memory',
          title: 'R4 活跃记忆',
          shortTitle: 'R4 活跃',
          eventType: 'travel',
          datePrecision: 'day',
          dateStart: '2026-09-01',
          coverAssetId: pubAssetId,
          visibility: 'public',
          sourceOrigin: 'archive',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: trashedMemId,
          slug: 'r4-trashed-memory',
          title: 'R4 回收站记忆',
          shortTitle: 'R4 回收',
          eventType: 'daily',
          datePrecision: 'day',
          dateStart: '2026-09-02',
          coverAssetId: pubAssetId,
          visibility: 'public',
          sourceOrigin: 'archive',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    dbCtx.db
      .insert(schema.memoryAssets)
      .values([
        { memoryId: activeMemId, assetId: pubAssetId, sortOrder: 0, role: 'hero', createdAt: now },
        { memoryId: trashedMemId, assetId: pubAssetId, sortOrder: 0, role: 'hero', createdAt: now },
      ])
      .run();

    dbCtx.db
      .update(schema.siteConfig)
      .set({ accessMode: 'curated_public', ownerAvatarAssetId: pubAssetId, updatedAt: now })
      .where(eq(schema.siteConfig.id, 1))
      .run();

    const { app } = createApp({ dbCtx, storage, config, authRateLimitMax: 100 });

    const setupRes = await app.request('/api/v1/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'r4-owner-password-2026', displayName: 'Owner' }),
    });
    expect(setupRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(setupRes);
    const ownerHeaders = { Cookie: ownerCookie };

    // Upload a custom audio track so Cinema audio paths are also exercised
    const audioForm = new FormData();
    audioForm.append('file', new Blob([makeTinyWavBuffer()], { type: 'audio/wav' }), 'r4-audio.wav');
    const audioRes = await app.request('/api/v1/studio/cinema/audio', {
      method: 'POST',
      headers: ownerHeaders,
      body: audioForm,
    });
    expect(audioRes.status).toBe(201);

    // Move trashed memory (keeping cover photo alive) & second photo into Studio Trash
    const delMemRes = await app.request('/api/v1/studio/trash/delete', {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entityType: 'memory', entityId: trashedMemId }),
    });
    expect(delMemRes.status).toBe(200);

    const delAssetRes = await app.request('/api/v1/studio/trash/delete', {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entityType: 'asset', entityId: trashedAssetId }),
    });
    expect(delAssetRes.status).toBe(200);

    const endpoints: Array<{ url: string; headers?: Record<string, string>; expectMinUrls: number }> = [
      { url: '/api/v1/auth/me', expectMinUrls: 1 },
      { url: '/api/v1/auth/me', headers: ownerHeaders, expectMinUrls: 1 },
      { url: '/api/v1/home', expectMinUrls: 2 },
      { url: '/api/v1/home', headers: ownerHeaders, expectMinUrls: 2 },
      { url: '/api/v1/memories', expectMinUrls: 2 },
      { url: '/api/v1/memories/r4-active-memory', expectMinUrls: 2 },
      { url: '/api/v1/memories/r4-active-memory/assets', expectMinUrls: 2 },
      { url: `/api/v1/assets/${pubAssetId}`, expectMinUrls: 2 },
      { url: '/api/v1/gallery/overview', expectMinUrls: 0 },
      { url: '/api/v1/gallery/assets', expectMinUrls: 2 },
      { url: '/api/v1/timeline/overview', expectMinUrls: 0 },
      { url: '/api/v1/timeline/events', expectMinUrls: 2 },
      { url: '/api/v1/places/overview', expectMinUrls: 0 },
      { url: '/api/v1/search?q=R4', expectMinUrls: 1 },
      { url: '/api/v1/cinema/overview', expectMinUrls: 2 },
      { url: `/api/v1/cinema/memories/${activeMemId}`, expectMinUrls: 2 },
      { url: '/api/v1/studio/overview', headers: ownerHeaders, expectMinUrls: 0 },
      { url: '/api/v1/studio/assets', headers: ownerHeaders, expectMinUrls: 2 },
      { url: `/api/v1/studio/assets/${pubAssetId}`, headers: ownerHeaders, expectMinUrls: 2 },
      { url: '/api/v1/studio/memories', headers: ownerHeaders, expectMinUrls: 2 },
      { url: '/api/v1/studio/home-curation', headers: ownerHeaders, expectMinUrls: 0 },
      { url: '/api/v1/studio/gallery', headers: ownerHeaders, expectMinUrls: 2 },
      { url: '/api/v1/studio/life', headers: ownerHeaders, expectMinUrls: 2 },
      { url: '/api/v1/studio/audio', headers: ownerHeaders, expectMinUrls: 0 },
      { url: '/api/v1/studio/trash', headers: ownerHeaders, expectMinUrls: 1 },
    ];

    for (const ep of endpoints) {
      const res = await app.request(ep.url, ep.headers ? { headers: ep.headers } : undefined);
      expect(res.status, `GET ${ep.url} should return 200`).toBe(200);
      const body = await res.json();
      const audit = auditPayloadDerivativeUrls(body);
      expect(audit.violations, `Non-compliant derivative URLs in GET ${ep.url}`).toEqual([]);
      expect(
        audit.compliant.length,
        `Expected >= ${ep.expectMinUrls} compliant derivative URLs in GET ${ep.url}`,
      ).toBeGreaterThanOrEqual(ep.expectMinUrls);

      if (ep.url === '/api/v1/home') {
        const pool = (body as { lightTableAssets?: unknown[] }).lightTableAssets;
        expect(Array.isArray(pool), 'GET /api/v1/home must emit lightTableAssets array').toBe(true);
        expect(
          pool!.length,
          'GET /api/v1/home lightTableAssets must be non-empty in media contract fixture',
        ).toBeGreaterThan(0);
        const poolAudit = auditPayloadDerivativeUrls(pool);
        expect(poolAudit.violations, 'Non-compliant derivative URLs in home.lightTableAssets').toEqual([]);
        expect(
          poolAudit.compliant.length,
          'home.lightTableAssets must emit compliant derivative URLs',
        ).toBeGreaterThanOrEqual(2);
      }
    }

    // Specific Studio Trash contract assertions
    const trashRes = await app.request('/api/v1/studio/trash', { headers: ownerHeaders });
    const trashJson = (await trashRes.json()) as {
      items: Array<{ entityType: string; entityId: string; thumbUrl: string | null }>;
    };
    const trashedMemItem = trashJson.items.find(
      (it) => it.entityType === 'memory' && it.entityId === trashedMemId,
    );
    const trashedAssetItem = trashJson.items.find(
      (it) => it.entityType === 'asset' && it.entityId === trashedAssetId,
    );

    expect(trashedMemItem?.thumbUrl).toBeTruthy();
    const memThumbCheck = inspectDerivativeUrl(trashedMemItem!.thumbUrl!);
    expect(memThumbCheck.isDerivativeUrl).toBe(true);
    expect(memThumbCheck.compliant).toBe(true);
    expect(memThumbCheck.cp).toBe(DERIVATIVE_CACHE_POLICY_REV);
    expect(memThumbCheck.versionHash).toBeTruthy();

    // Valid owner can fetch trashed memory cover with private, no-store
    const coverRes = await app.request(trashedMemItem!.thumbUrl!, { headers: ownerHeaders });
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get('cache-control')).toBe('private, no-store');
    expect(coverRes.headers.get('vary')).toContain('Cookie');

    // Trashed photo uses owner-only trash preview route
    expect(trashedAssetItem?.thumbUrl).toBe(buildTrashPreviewUrl(trashedAssetId));
    const trashPrevRes = await app.request(trashedAssetItem!.thumbUrl!, { headers: ownerHeaders });
    expect(trashPrevRes.status).toBe(200);
    expect(trashPrevRes.headers.get('cache-control')).toBe('private, no-store');

    // Soft-deleting the cover photo causes the previously emitted trash cover URL to 404,
    // and fresh Studio Trash DTO drops thumbUrl cleanly to null
    const delCoverRes = await app.request('/api/v1/studio/trash/delete', {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entityType: 'asset', entityId: pubAssetId }),
    });
    expect(delCoverRes.status).toBe(200);

    const coverAfterDel = await app.request(trashedMemItem!.thumbUrl!, { headers: ownerHeaders });
    expect(coverAfterDel.status).toBe(404);
    expect(coverAfterDel.headers.get('cache-control')).toBe('no-store');

    const trashAfterCoverDel = (await (
      await app.request('/api/v1/studio/trash', { headers: ownerHeaders })
    ).json()) as {
      items: Array<{ entityType: string; entityId: string; thumbUrl: string | null }>;
    };
    const memAfterCoverDel = trashAfterCoverDel.items.find(
      (it) => it.entityType === 'memory' && it.entityId === trashedMemId,
    );
    expect(memAfterCoverDel?.thumbUrl).toBeNull();
  });
});
