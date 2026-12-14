/**
 * Unified Media URL Contract (Phase 08.5-R4)
 *
 * Single source of truth for all controlled archive media URLs emitted by
 * MOMENTS. 此刻 business services.
 *
 * Core invariant:
 *   Every derivative URL emitted by current application code MUST be built
 *   through `buildDerivativeUrl(...)` so it carries the active cache-policy
 *   namespace (`cp=<DERIVATIVE_CACHE_POLICY_REV>`) and properly encoded
 *   parameters. No business service or frontend module may hand-concatenate
 *   `/media/derivatives/...` or hardcode `cp=2`.
 */

export const DERIVATIVE_URL_PREFIX = '/media/derivatives/';
export const ORIGINAL_URL_PREFIX = '/media/originals/';
export const AUDIO_URL_PREFIX = '/media/audio/';
export const TRASH_PREVIEW_URL_PREFIX = '/api/v1/studio/trash/preview/';

export const DERIVATIVE_VERSION_PARAM = 'v';
export const DERIVATIVE_CACHE_POLICY_PARAM = 'cp';

/**
 * Deterministic cache-policy namespace revision for emitted derivative URLs
 * (introduced in Phase 08.5-R3, unified across all services in Phase 08.5-R4).
 *
 * Upgraded clients emit `?v=<hash>&cp=2` (or `?cp=2` if no version hash exists)
 * so they immediately bypass legacy pre-R3 24-hour `public, max-age=86400`
 * browser cache entries. Server routes still accept legacy URLs for backward
 * compatibility and respond with `private, no-store`.
 */
export const DERIVATIVE_CACHE_POLICY_REV = '2';

export const DERIVATIVE_PURPOSES = [
  'thumb',
  'preview',
  'display',
  'viewer',
  'viewer_hd',
  'ambient',
  'poster',
] as const;

export type DerivativePurpose = (typeof DERIVATIVE_PURPOSES)[number];

export const ALLOWED_DERIVATIVE_PURPOSES: ReadonlySet<string> = new Set<string>(DERIVATIVE_PURPOSES);

export interface DerivativeUrlInput {
  assetId: string;
  purpose: string;
  versionHash?: string | null;
}

export function buildDerivativeUrl(
  assetId: string,
  purpose: string,
  versionHash?: string | null,
): string;
export function buildDerivativeUrl(input: DerivativeUrlInput): string;
export function buildDerivativeUrl(
  assetIdOrInput: string | DerivativeUrlInput,
  purposeArg?: string,
  versionHashArg?: string | null,
): string {
  const assetId = (
    typeof assetIdOrInput === 'string' ? assetIdOrInput : assetIdOrInput.assetId
  ).trim();
  const purpose = (
    typeof assetIdOrInput === 'string' ? (purposeArg ?? '') : assetIdOrInput.purpose
  ).trim();
  const rawHash =
    typeof assetIdOrInput === 'string' ? versionHashArg : assetIdOrInput.versionHash;
  const versionHash = rawHash?.trim() ?? '';

  if (!assetId) {
    throw new Error('buildDerivativeUrl: assetId is required');
  }
  if (!ALLOWED_DERIVATIVE_PURPOSES.has(purpose)) {
    throw new Error(`buildDerivativeUrl: unsupported derivative purpose "${purpose}"`);
  }

  const params = new URLSearchParams();
  if (versionHash) {
    params.set(DERIVATIVE_VERSION_PARAM, versionHash);
  }
  params.set(DERIVATIVE_CACHE_POLICY_PARAM, DERIVATIVE_CACHE_POLICY_REV);

  return `${DERIVATIVE_URL_PREFIX}${encodeURIComponent(assetId)}/${encodeURIComponent(purpose)}?${params.toString()}`;
}

export function buildOriginalUrl(assetId: string): string {
  const id = assetId.trim();
  if (!id) {
    throw new Error('buildOriginalUrl: assetId is required');
  }
  return `${ORIGINAL_URL_PREFIX}${encodeURIComponent(id)}`;
}

export function buildAudioUrl(trackId: string): string {
  const id = trackId.trim();
  if (!id) {
    throw new Error('buildAudioUrl: trackId is required');
  }
  return `${AUDIO_URL_PREFIX}${encodeURIComponent(id)}`;
}

export function buildTrashPreviewUrl(assetId: string): string {
  const id = assetId.trim();
  if (!id) {
    throw new Error('buildTrashPreviewUrl: assetId is required');
  }
  return `${TRASH_PREVIEW_URL_PREFIX}${encodeURIComponent(id)}`;
}

export interface DerivativeUrlInspection {
  isDerivativeUrl: boolean;
  compliant: boolean;
  reason?: string;
  assetId?: string;
  purpose?: string;
  versionHash?: string | null;
  cp?: string | null;
}

/**
 * Inspect whether a URL targets `/media/derivatives/*` and complies with the
 * active cache-policy namespace contract (`cp=<DERIVATIVE_CACHE_POLICY_REV>`).
 */
export function inspectDerivativeUrl(url: string): DerivativeUrlInspection {
  if (!url.startsWith(DERIVATIVE_URL_PREFIX)) {
    return { isDerivativeUrl: false, compliant: true };
  }

  try {
    const parsed = new URL(url, 'http://moments.local');
    if (!parsed.pathname.startsWith(DERIVATIVE_URL_PREFIX)) {
      return { isDerivativeUrl: false, compliant: true };
    }
    const rest = parsed.pathname.slice(DERIVATIVE_URL_PREFIX.length);
    const segments = rest.split('/').filter(Boolean);
    if (segments.length !== 2) {
      return {
        isDerivativeUrl: true,
        compliant: false,
        reason: `Expected /media/derivatives/:assetId/:purpose, got "${parsed.pathname}"`,
      };
    }

    const assetId = decodeURIComponent(segments[0]);
    const purpose = decodeURIComponent(segments[1]);
    if (!ALLOWED_DERIVATIVE_PURPOSES.has(purpose)) {
      return {
        isDerivativeUrl: true,
        compliant: false,
        assetId,
        purpose,
        reason: `Unsupported derivative purpose "${purpose}"`,
      };
    }

    const versionHash = parsed.searchParams.get(DERIVATIVE_VERSION_PARAM);
    const cp = parsed.searchParams.get(DERIVATIVE_CACHE_POLICY_PARAM);
    if (cp !== DERIVATIVE_CACHE_POLICY_REV) {
      return {
        isDerivativeUrl: true,
        compliant: false,
        assetId,
        purpose,
        versionHash,
        cp,
        reason: `Expected ${DERIVATIVE_CACHE_POLICY_PARAM}=${DERIVATIVE_CACHE_POLICY_REV}, got ${cp ?? 'missing'}`,
      };
    }

    return {
      isDerivativeUrl: true,
      compliant: true,
      assetId,
      purpose,
      versionHash,
      cp,
    };
  } catch {
    return {
      isDerivativeUrl: true,
      compliant: false,
      reason: `Malformed derivative URL "${url}"`,
    };
  }
}

export function isCompliantDerivativeUrl(url: string): boolean {
  const result = inspectDerivativeUrl(url);
  return result.isDerivativeUrl && result.compliant;
}
