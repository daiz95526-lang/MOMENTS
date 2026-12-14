import type { SiteAccessMode, Visibility } from '../../shared/types';
import type { RequestActor } from './service';

/**
 * Default-deny access control & permission precedence engine (Constraint B):
 *
 * Precedence order:
 * 1. Soft-deleted check (`deletedAt === null`) — deleted items are never readable via public/read APIs.
 * 2. Owner session — authenticated owner can read all non-deleted memories, assets, derivatives, and originals.
 * 3. Site access mode:
 *    - `private_only` (default D-01): unauthenticated guests are denied catalog/memory/asset access unless
 *      holding a valid, non-revoked, non-expired share link matching the requested resource scope.
 *    - `curated_public`: unauthenticated guests may only read resources explicitly marked `visibility = 'public'`.
 * 4. Parent-child strictness:
 *    - A `public` memory NEVER automatically exposes a child asset whose own `visibility === 'private'`.
 *    - A `shared` link for a memory NEVER exposes `visibility === 'private'` child assets.
 * 5. Originals:
 *    - Owner-only by default; guests are always denied (`401`/`403`). Share links require explicit `allowOriginal = true`.
 */

export function isOwnerActor(actor: RequestActor): boolean {
  return Boolean(actor.authenticated && actor.role === 'owner');
}

export function canReadCatalog(actor: RequestActor, siteMode: SiteAccessMode): boolean {
  if (isOwnerActor(actor)) return true;
  return siteMode === 'curated_public';
}

/**
 * Persisted `life_stages` rows contain owner-authored descriptions, period labels,
 * and unused/private stage definitions without an explicit publication flag.
 * Under conservative minimal disclosure (IA085-01), only the authenticated owner
 * may read raw persisted life-stage metadata; guests only receive stage names
 * derived strictly from their visible public memories.
 */
export function canReadPersistedLifeStageMetadata(actor: RequestActor): boolean {
  return isOwnerActor(actor);
}

export function canReadMemory(
  actor: RequestActor,
  siteMode: SiteAccessMode,
  memory: { id: string; visibility: string; deletedAt: string | null },
): boolean {
  if (memory.deletedAt) return false;
  if (actor.authenticated && actor.role === 'owner') return true;

  // Check active share link grant targeting this memory
  if (
    actor.shareGrant &&
    actor.shareGrant.scopeType === 'memory' &&
    actor.shareGrant.scopeId === memory.id &&
    memory.visibility !== 'private'
  ) {
    return true;
  }

  if (siteMode === 'curated_public' && memory.visibility === 'public') {
    return true;
  }

  return false;
}

export function canReadAsset(
  actor: RequestActor,
  siteMode: SiteAccessMode,
  asset: { id: string; visibility: string; deletedAt: string | null },
  linkedMemories: Array<{ id: string; visibility: string; deletedAt: string | null }> = [],
): boolean {
  if (asset.deletedAt) return false;
  if (actor.authenticated && actor.role === 'owner') return true;

  // Constraint B: private assets are NEVER exposed even if linked inside a public/shared memory!
  if (asset.visibility === 'private') return false;

  if (actor.shareGrant) {
    if (actor.shareGrant.scopeType === 'asset' && actor.shareGrant.scopeId === asset.id) {
      return true;
    }
    if (
      actor.shareGrant.scopeType === 'memory' &&
      linkedMemories.some(
        (m) => !m.deletedAt && m.id === actor.shareGrant!.scopeId && m.visibility !== 'private',
      )
    ) {
      return true;
    }
  }

  if (siteMode === 'curated_public' && asset.visibility === 'public') {
    // Either asset is directly public in a public memory or standalone public asset
    if (linkedMemories.length === 0) return true;
    return linkedMemories.some((m) => !m.deletedAt && m.visibility === 'public');
  }

  return false;
}

export function canReadOriginal(
  actor: RequestActor,
  siteMode: SiteAccessMode,
  asset: { id: string; visibility: string; deletedAt: string | null },
  linkedMemories: Array<{ id: string; visibility: string; deletedAt: string | null }> = [],
): boolean {
  if (asset.deletedAt) return false;
  if (actor.authenticated && actor.role === 'owner') return true;

  if (
    actor.shareGrant &&
    actor.shareGrant.allowOriginal &&
    canReadAsset(actor, siteMode, asset, linkedMemories)
  ) {
    return true;
  }

  return false;
}

export function isEffectivelyPublicAsset(
  siteMode: SiteAccessMode,
  assetVisibility: Visibility | string,
  linkedMemories: Array<{ visibility: string; deletedAt: string | null }> = [],
): boolean {
  if (siteMode !== 'curated_public') return false;
  if (assetVisibility !== 'public') return false;
  if (linkedMemories.length === 0) return true;
  return linkedMemories.some((m) => !m.deletedAt && m.visibility === 'public');
}

/**
 * Cache-Control policy for revocable archive media (Constraint B · Phase 08.5-R3):
 *
 * Security invariant: Any personal archive media whose visibility or access mode
 * can be tightened or revoked MUST NEVER be served with fresh HTTP caching
 * (`public, max-age=...`) that allows browsers or proxies to bypass current
 * origin authorization.
 * - Originals (`/media/originals/*`): `no-store`
 * - Derivatives (`/media/derivatives/*`) & custom audio (`/media/audio/*`):
 *   `private, no-store` for both private and curated-public visibility so
 *   revocation (mode switch, asset/memory tightening, soft-delete, logout)
 *   takes effect immediately on the very next HTTP request and offline fetches
 *   cannot reuse unverified cached bytes.
 *
 * Static site assets (Vite hashed bundles, globe textures, CC0 fallback audio,
 * and sample demo media) live outside these permission-gated routes and retain
 * normal static caching.
 */
export function cacheControlForMedia(
  kind: 'original' | 'derivative' | 'audio',
  _effectivelyPublic = false,
): string {
  void _effectivelyPublic;
  if (kind === 'original') return 'no-store';
  return 'private, no-store';
}
