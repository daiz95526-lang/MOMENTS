import { desc, isNull } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { DbContext } from '../db';
import { schema } from '../db';
import type { ServerConfig } from '../config';
import type {
  AuditLogCategory,
  AuditLogItemDTO,
  SecurityOverviewDTO,
  SiteAccessMode,
} from '../../shared/types';
import { getSiteConfigRow } from './archiveService';

const SENSITIVE_KEY_RE = /pass(word|code)?|token|secret|cookie|auth(orization)?|hash|session|gps(lat|lng)?/i;

function sanitizeMetaValue(val: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    return val.length > 300 ? `${val.slice(0, 300)}…` : val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    return val.slice(0, 30).map((item) => sanitizeMetaValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) continue;
      out[k] = sanitizeMetaValue(v, depth + 1);
    }
    return out;
  }
  return String(val);
}

export function sanitizeAuditMeta(
  meta: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!meta) return null;
  const cleaned = sanitizeMetaValue(meta) as Record<string, unknown>;
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

export function recordAuditLog(
  dbCtx: DbContext,
  entry: {
    action: string;
    category: AuditLogCategory;
    targetType?: string | null;
    targetId?: string | null;
    summary: string;
    status?: 'ok' | 'warning' | 'failed';
    meta?: Record<string, unknown> | null;
  },
): string {
  const id = ulid();
  const safeMeta = sanitizeAuditMeta(entry.meta);
  dbCtx.db
    .insert(schema.studioAuditLogs)
    .values({
      id,
      action: entry.action,
      category: entry.category,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      summary: entry.summary.slice(0, 260),
      status: entry.status ?? 'ok',
      metaJson: safeMeta ? JSON.stringify(safeMeta) : null,
      createdAt: new Date().toISOString(),
    })
    .run();
  return id;
}

export function recordSystemRun(
  dbCtx: DbContext,
  entry: {
    kind: 'backup_run' | 'health_check' | 'restore_drill';
    status: 'ok' | 'warning' | 'failed';
    summary: string;
    details: Record<string, unknown>;
  },
): string {
  const id = ulid();
  dbCtx.db
    .insert(schema.studioSystemRecords)
    .values({
      id,
      kind: entry.kind,
      status: entry.status,
      summary: entry.summary.slice(0, 260),
      detailsJson: JSON.stringify(sanitizeAuditMeta(entry.details) ?? {}),
      createdAt: new Date().toISOString(),
    })
    .run();
  return id;
}

export function listAuditLogs(
  dbCtx: DbContext,
  options: { category?: AuditLogCategory | 'all'; limit?: number } = {},
): { items: AuditLogItemDTO[]; total: number } {
  const limit = Math.min(Math.max(options.limit ?? 80, 1), 300);
  const allRows = dbCtx.db
    .select()
    .from(schema.studioAuditLogs)
    .orderBy(desc(schema.studioAuditLogs.createdAt))
    .all();

  const filtered =
    options.category && options.category !== 'all'
      ? allRows.filter((r) => r.category === options.category)
      : allRows;

  const items: AuditLogItemDTO[] = filtered.slice(0, limit).map((r) => {
    let meta: Record<string, unknown> | null = null;
    if (r.metaJson) {
      try {
        meta = JSON.parse(r.metaJson) as Record<string, unknown>;
      } catch {
        meta = null;
      }
    }
    return {
      id: r.id,
      action: r.action,
      category: r.category as AuditLogCategory,
      targetType: r.targetType ?? null,
      targetId: r.targetId ?? null,
      summary: r.summary,
      status: (r.status as AuditLogItemDTO['status']) || 'ok',
      meta,
      createdAt: r.createdAt,
    };
  });

  return { items, total: filtered.length };
}

export function getSecurityOverview(
  dbCtx: DbContext,
  config: ServerConfig,
  options: { category?: AuditLogCategory | 'all'; limit?: number } = {},
): SecurityOverviewDTO {
  const siteCfg = getSiteConfigRow(dbCtx);
  const nowIso = new Date().toISOString();
  const activeSessions = dbCtx.db
    .select({ id: schema.sessions.id, expiresAt: schema.sessions.expiresAt })
    .from(schema.sessions)
    .where(isNull(schema.sessions.revokedAt))
    .all()
    .filter((s) => s.expiresAt > nowIso);

  const { items, total } = listAuditLogs(dbCtx, options);

  return {
    accessMode: siteCfg.accessMode as SiteAccessMode,
    privateOnlyEnforced: siteCfg.accessMode === 'private_only',
    hostBinding: config.host,
    port: config.port,
    dataDir: config.dataDir,
    permanentDeleteEnabled: false,
    autoEmptyTrashEnabled: false,
    activeSessionCount: activeSessions.length,
    logs: items,
    totalLogs: total,
  };
}
