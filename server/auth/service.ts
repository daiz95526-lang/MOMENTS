import { eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import { generateOpaqueToken, hashPassword, hashToken, verifyPassword } from './crypto';

export const SESSION_COOKIE_NAME = 'moments_session';

export interface ActiveSession {
  id: string;
  role: 'owner';
  expiresAt: string;
}

export interface ActiveShareGrant {
  shareLinkId: string;
  policyId: string;
  scopeType: 'memory' | 'collection' | 'asset';
  scopeId: string;
  allowOriginal: boolean;
  exposeExif: boolean;
  exposeGpsLevel: 'none' | 'city' | 'exact';
}

export interface RequestActor {
  role: 'owner' | 'guest';
  authenticated: boolean;
  sessionId?: string;
  shareGrant?: ActiveShareGrant | null;
}

export function isOwnerConfigured(dbCtx: DbContext): boolean {
  const rows = dbCtx.db.select({ id: schema.ownerCredentials.id }).from(schema.ownerCredentials).all();
  return rows.length > 0;
}

export async function setupOwner(
  dbCtx: DbContext,
  password: string,
  displayName = 'Owner',
): Promise<{ created: boolean }> {
  if (isOwnerConfigured(dbCtx)) {
    throw new Error('OWNER_ALREADY_CONFIGURED');
  }
  const passwordHash = await hashPassword(password);
  const now = new Date().toISOString();
  dbCtx.db
    .insert(schema.ownerCredentials)
    .values({
      id: 1,
      displayName,
      passwordHash,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return { created: true };
}

export async function loginOwner(
  dbCtx: DbContext,
  password: string,
  meta: { userAgent?: string; ipAddress?: string; ttlHours: number },
): Promise<{ rawToken: string; session: ActiveSession } | null> {
  const [owner] = dbCtx.db.select().from(schema.ownerCredentials).all();
  if (!owner) return null;

  const valid = await verifyPassword(password, owner.passwordHash);
  if (!valid) return null;

  return createOwnerSession(dbCtx, meta);
}

export function createOwnerSession(
  dbCtx: DbContext,
  meta: { userAgent?: string; ipAddress?: string; ttlHours: number },
): { rawToken: string; session: ActiveSession } {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + meta.ttlHours * 3600 * 1000).toISOString();
  const id = ulid();
  const nowIso = now.toISOString();

  dbCtx.db
    .insert(schema.sessions)
    .values({
      id,
      tokenHash,
      role: 'owner',
      userAgent: meta.userAgent ?? null,
      ipAddress: meta.ipAddress ?? null,
      createdAt: nowIso,
      expiresAt,
      lastSeenAt: nowIso,
    })
    .run();

  return {
    rawToken,
    session: { id, role: 'owner', expiresAt },
  };
}

export function resolveSession(dbCtx: DbContext, rawToken: string | undefined): ActiveSession | null {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const [row] = dbCtx.db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, tokenHash))
    .all();

  if (!row || row.revokedAt) return null;
  const nowIso = new Date().toISOString();
  if (row.expiresAt <= nowIso) return null;

  dbCtx.db
    .update(schema.sessions)
    .set({ lastSeenAt: nowIso })
    .where(eq(schema.sessions.id, row.id))
    .run();

  return {
    id: row.id,
    role: 'owner',
    expiresAt: row.expiresAt,
  };
}

export function revokeSession(dbCtx: DbContext, rawToken: string | undefined): boolean {
  if (!rawToken) return false;
  const tokenHash = hashToken(rawToken);
  const nowIso = new Date().toISOString();
  const res = dbCtx.db
    .update(schema.sessions)
    .set({ revokedAt: nowIso })
    .where(eq(schema.sessions.tokenHash, tokenHash))
    .run();
  return res.changes > 0;
}

export function resolveShareGrant(
  dbCtx: DbContext,
  rawShareToken: string | undefined,
): ActiveShareGrant | null {
  if (!rawShareToken || rawShareToken.length < 16) return null;
  const tokenHash = hashToken(rawShareToken);
  const [link] = dbCtx.db
    .select()
    .from(schema.shareLinks)
    .where(eq(schema.shareLinks.tokenHash, tokenHash))
    .all();
  if (!link || link.revokedAt) return null;
  if (link.expiresAt && link.expiresAt <= new Date().toISOString()) return null;

  const [policy] = dbCtx.db
    .select()
    .from(schema.accessPolicies)
    .where(eq(schema.accessPolicies.id, link.policyId))
    .all();
  if (!policy) return null;

  return {
    shareLinkId: link.id,
    policyId: policy.id,
    scopeType: policy.scopeType as ActiveShareGrant['scopeType'],
    scopeId: policy.scopeId,
    allowOriginal: policy.allowOriginal === 1,
    exposeExif: policy.exposeExif === 1,
    exposeGpsLevel: policy.exposeGpsLevel as ActiveShareGrant['exposeGpsLevel'],
  };
}
