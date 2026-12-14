import type { CSSProperties, ImgHTMLAttributes } from 'react';
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaAssetDTO, MediaVariantDTO } from '../../../shared/types';
import {
  renderQualityEngine,
  useRenderQualitySnapshot,
  type PhotoQualityPolicy,
} from '../../quality/renderQuality';
import {
  evictPrivateMediaUrl,
  getCachedImageUrl,
  isConstrainedNetwork,
  isPrivateMediaUrl,
  loadImageHandle,
  markImageLoaded,
  retainPrivateMediaUrl,
  subscribeNetworkRecovery,
  type ImageLoadHandle,
  type LoadPriority,
} from '../../net/loadScheduler';

export type PhotoFidelityRole = 'standard' | 'hero' | 'showcase';

const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * Web-ready responsive variants for ordinary page browsing (`thumb` / `preview` / `display` / `viewer`).
 * Reserves `viewer_hd` (3840w) for explicitly permitted hero/showcase/lightbox slots under High/Ultra,
 * and NEVER includes `original` or `ambient` in page browsing srcsets.
 */
export const webVariants = (
  m: Pick<MediaAssetDTO, 'variants'>,
  options?: { allowViewerHd?: boolean; maxWidth?: number },
): MediaVariantDTO[] => {
  const allowHd = Boolean(options?.allowViewerHd);
  const base = m.variants
    .filter(
      (v) =>
        v.purpose !== 'original' &&
        v.purpose !== 'ambient' &&
        (allowHd || v.purpose !== 'viewer_hd'),
    )
    .sort((a, b) => a.w - b.w);

  if (!options?.maxWidth || base.length <= 1) return base;
  const maxW = options.maxWidth;
  const within = base.filter((v) => v.w <= maxW || (allowHd && v.purpose === 'viewer_hd'));
  return within.length > 0 ? within : [base[0]];
};

export function selectResponsiveVariantsForPolicy(
  m: Pick<MediaAssetDTO, 'variants'>,
  policy: PhotoQualityPolicy,
  fidelity: PhotoFidelityRole = 'standard',
): MediaVariantDTO[] {
  const allowViewerHd =
    (fidelity === 'hero' || fidelity === 'showcase') && policy.allowHeroViewerHd;
  const maxWidth =
    fidelity === 'hero' || fidelity === 'showcase'
      ? Math.max(policy.maxBrowsingWidth, 2560)
      : policy.maxBrowsingWidth;
  return webVariants(m, { allowViewerHd, maxWidth });
}

export const srcSetOf = (
  m: Pick<MediaAssetDTO, 'variants'>,
  options?: { allowViewerHd?: boolean; maxWidth?: number },
): string | undefined => {
  const list = webVariants(m, options);
  if (list.length === 0) return undefined;
  return list.map((v) => `${v.src} ${v.w}w`).join(', ');
};

export const pickVariant = (m: Pick<MediaAssetDTO, 'variants'>, cssWidth: number) => {
  const policy = renderQualityEngine.getSnapshot().photo;
  const dpr = Math.min(window.devicePixelRatio || 1, policy.photoDprCap);
  const need = cssWidth * dpr * 1.15;
  const list = selectResponsiveVariantsForPolicy(m, policy, 'standard');
  return list.find((v) => v.w >= need) ?? list[list.length - 1];
};

function parseLengthToken(token: string, vw: number): number {
  const trimmed = token.trim();
  const pxMatch = trimmed.match(/^(\d+(?:\.\d+)?)px$/i);
  if (pxMatch) return Number(pxMatch[1]);
  const vwMatch = trimmed.match(/^(\d+(?:\.\d+)?)vw$/i);
  if (vwMatch) return (Number(vwMatch[1]) / 100) * vw;
  return 0;
}

function estimateCssWidthFromSizes(sizes: string, targetWidth?: number): number {
  if (typeof targetWidth === 'number' && Number.isFinite(targetWidth) && targetWidth > 0) {
    return targetWidth;
  }
  const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
  if (!sizes) return vw;

  const parts = sizes.split(',').map((s) => s.trim());
  for (const part of parts) {
    const condMatch = part.match(/^\((max|min)-width:\s*(\d+)px\)\s+(.+)$/i);
    if (condMatch) {
      const bound = Number(condMatch[2]);
      const matched = condMatch[1].toLowerCase() === 'max' ? vw <= bound : vw >= bound;
      if (!matched) continue;
      const val = parseLengthToken(condMatch[3], vw);
      if (val > 0) return val;
    } else {
      const val = parseLengthToken(part, vw);
      if (val > 0) return val;
    }
  }
  return vw;
}

/**
 * Finds the highest-resolution variant >= `minWidth` already cached in the current session,
 * so returning from Lightbox/Detail never downgrades a card to a smaller derivative.
 */
function findAlreadyCachedVariant(
  variants: MediaVariantDTO[],
  minWidth: number,
): MediaVariantDTO | null {
  for (let i = variants.length - 1; i >= 0; i -= 1) {
    const v = variants[i];
    if (v.w >= minWidth && getCachedImageUrl(v.src)) {
      return v;
    }
  }
  return null;
}

export function selectProgressiveVariants(
  media: Pick<MediaAssetDTO, 'variants' | 'thumb' | 'lqip'> & { aspectRatio?: number },
  policy: PhotoQualityPolicy,
  fidelity: PhotoFidelityRole,
  sizes: string,
  targetWidth?: number,
  targetHeight?: number,
): { previewSrc: string; targetSrc: string; targetW: number; previewW: number } {
  const variants = selectResponsiveVariantsForPolicy(media, policy, fidelity);
  if (variants.length === 0) {
    const fallback = media.thumb || media.lqip || '';
    return { previewSrc: fallback, targetSrc: fallback, targetW: 0, previewW: 0 };
  }

  let cssWidth = estimateCssWidthFromSizes(sizes, targetWidth);
  const aspect =
    typeof media.aspectRatio === 'number' && Number.isFinite(media.aspectRatio) && media.aspectRatio > 0
      ? media.aspectRatio
      : 1.5;

  // Account for `object-fit: cover` crop magnification so wide photos in taller containers
  // (e.g. full-bleed 100vw hero on portrait/tall screens or square cards) never under-select resolution.
  if (typeof targetHeight === 'number' && Number.isFinite(targetHeight) && targetHeight > 0) {
    cssWidth = Math.max(cssWidth, targetHeight * aspect);
  } else if (fidelity === 'hero' && sizes.trim() === '100vw' && typeof window !== 'undefined') {
    const vh = window.innerHeight || 900;
    cssWidth = Math.max(cssWidth, vh * aspect);
  }

  const dpr =
    typeof window !== 'undefined'
      ? Math.min(window.devicePixelRatio || 1, policy.photoDprCap)
      : 1;
  // Optical sharpness margin (1.15x in balanced/high/ultra) prevents 480w Q74 soft mapping on ~420-480px cards
  const sharpnessMargin = policy.maxBrowsingWidth <= 1600 && !policy.allowHeroViewerHd ? 1.0 : 1.15;
  const neededPx = Math.max(180, Math.ceil(cssWidth * dpr * sharpnessMargin));

  let targetVariant =
    variants.find((v) => v.w >= neededPx) ?? variants[variants.length - 1];

  // If a variant >= targetVariant is already in session memory, reuse it immediately (0 network)
  const cachedTargetOrBetter = findAlreadyCachedVariant(variants, targetVariant.w);
  if (cachedTargetOrBetter) {
    targetVariant = cachedTargetOrBetter;
    return {
      previewSrc: targetVariant.src,
      targetSrc: targetVariant.src,
      targetW: targetVariant.w,
      previewW: targetVariant.w,
    };
  }

  const constrained = isConstrainedNetwork();
  const isPrivateTarget = isPrivateMediaUrl(targetVariant.src);

  // Adaptive 1-stage vs 2-stage strategy (never mechanically steps 480 -> 960 -> 1600 -> 2560):
  // 1. Private Edition (`/media/derivatives/*`): single-origin authenticated delivery (no public CDN).
  //    Always guarantee a fast recognizable Stage 1 first (`480w` ~31KB for browsing cards, `960w` ~124KB
  //    for Hero/Showcase — or `480w` on constrained links) so 100% of visible viewport cards appear
  //    immediately before HD Stage 2 upgrades (`960w`/`1600w`/`2560w`/`3840w`) stream in.
  // 2. Public Edition (CDN edge):
  //    - Hero / Showcase: direct to targetVariant (<= 2560w) on normal networks for crisp LCP;
  //      2-stage on 3840w or constrained networks.
  //    - Standard cards: direct 1-stage for <= 960w on normal networks; 2-stage for >= 1600w or constrained.
  let previewVariant = targetVariant;

  if (isPrivateTarget) {
    if (fidelity === 'hero' || fidelity === 'showcase') {
      if (targetVariant.w > 960) {
        previewVariant = constrained
          ? variants[0]
          : (variants.find((v) => v.w >= 720) ?? variants[0]);
      }
    } else if (targetVariant.w > 480) {
      previewVariant = variants[0];
    }
  } else if (fidelity === 'hero' || fidelity === 'showcase') {
    if (constrained && targetVariant.w > 960) {
      previewVariant = variants.find((v) => v.w >= 720) ?? variants[0];
    } else if (!constrained && targetVariant.w > 2560) {
      previewVariant = variants.find((v) => v.w >= 1400) ?? variants[0];
    }
  } else {
    if (constrained && targetVariant.w > 480) {
      const minW = cssWidth >= 560 ? 720 : 0;
      previewVariant = variants.find((v) => v.w >= minW) ?? variants[0];
    } else if (!constrained && targetVariant.w >= 1600) {
      const minW = cssWidth >= 420 ? 720 : 0;
      previewVariant = variants.find((v) => v.w >= minW) ?? variants[0];
    }
  }

  if (previewVariant.w > targetVariant.w) {
    previewVariant = targetVariant;
  }

  // If a better preview (>= previewVariant.w) is already cached, start from it immediately
  const cachedPreview = findAlreadyCachedVariant(variants, previewVariant.w);
  if (cachedPreview && cachedPreview.w <= targetVariant.w) {
    previewVariant = cachedPreview;
  }

  return {
    previewSrc: previewVariant.src,
    targetSrc: targetVariant.src,
    targetW: targetVariant.w,
    previewW: previewVariant.w,
  };
}

// Shared singleton IntersectionObservers to avoid creating one observer per <Photo>
type VisibilityCallback = (visible: boolean) => void;
const nearCallbacks = new WeakMap<Element, VisibilityCallback>();
const strictCallbacks = new WeakMap<Element, VisibilityCallback>();
let nearObserver: IntersectionObserver | null = null;
let strictObserver: IntersectionObserver | null = null;

function getNearObserver(): IntersectionObserver | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return null;
  if (!nearObserver) {
    nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          nearCallbacks.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: '260px 0px 300px 0px', threshold: 0.01 },
    );
  }
  return nearObserver;
}

function getStrictObserver(): IntersectionObserver | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return null;
  if (!strictObserver) {
    strictObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          strictCallbacks.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: '60px 0px 80px 0px', threshold: 0.01 },
    );
  }
  return strictObserver;
}

interface PhotoProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  media: MediaAssetDTO;
  sizes: string;
  priority?: boolean;
  position?: string;
  /** Visual prominence role: `hero` / `showcase` may utilize existing `viewer_hd` derivatives in High/Ultra */
  fidelity?: PhotoFidelityRole;
  /** Optional known rendered CSS width in px (e.g. from JustifiedPhotoWall) for exact derivative selection */
  targetWidth?: number;
  /** Optional known rendered CSS height in px for `object-fit: cover` crop magnification accuracy */
  targetHeight?: number;
}

interface DisplayBinding {
  /** Canonical derivative URL (e.g. `/media/derivatives/.../display` or `/media/hk-01/1600.webp`) */
  canonicalUrl: string;
  /** Actual `<img src>` (either canonical URL for public assets or volatile `blob:` URL for private assets) */
  resolvedSrc: string;
  isPrivate: boolean;
}

/**
 * Adaptive high-fidelity progressive photograph (Phase 09.2-E).
 *
 * Key guarantees:
 * 1. Zero double-downloads on Private Edition (session-isolated volatile Blob/ObjectURL reuse,
 *    synchronously revoked on logout/401/revocation).
 * 2. Zero abort-and-restart on scroll (in-place priority promotion P3 -> P1 via `loadImageHandle`).
 * 3. Direct P0 first-paint for priority public heroes on normal networks (fast crisp LCP).
 * 4. Aspect-ratio + sharpness-margin variant selection prevents soft/blurry cards.
 * 5. Explicit Stage 2 HD failure tracking + automatic recovery prevents cards staying stuck at preview.
 */
export const Photo = forwardRef<HTMLImageElement, PhotoProps>(function Photo(
  {
    media,
    sizes,
    priority,
    position = '50% 50%',
    fidelity = 'standard',
    targetWidth,
    targetHeight,
    className,
    style,
    alt,
    onLoad,
    onError,
    ...rest
  },
  forwardedRef,
) {
  const { photo: photoPolicy } = useRenderQualitySnapshot();
  const innerRef = useRef<HTMLImageElement | null>(null);
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const { previewSrc, targetSrc } = useMemo(
    () => selectProgressiveVariants(media, photoPolicy, fidelity, sizes, targetWidth, targetHeight),
    [media, photoPolicy, fidelity, sizes, targetWidth, targetHeight],
  );

  const [isNear, setIsNear] = useState<boolean>(() => Boolean(priority));
  const [isInView, setIsInView] = useState<boolean>(() => Boolean(priority));
  const [retryNonce, setRetryNonce] = useState(0);
  const [hdFailed, setHdFailed] = useState(false);
  const [directEagerFailed, setDirectEagerFailed] = useState(false);
  const [useThumbFallback, setUseThumbFallback] = useState(false);
  const autoRetryCountRef = useRef(0);

  // Effective Stage 1 source falls back to tiny 480w `thumb` if a larger Stage 1 variant fails
  const effectivePreviewSrc =
    useThumbFallback && media.thumb && media.thumb !== previewSrc ? media.thumb : previewSrc;

  // Direct fast-path for priority public 1-stage hero (bypassed cleanly on error so managed retry takes over)
  const directPublicEager = Boolean(
    !directEagerFailed &&
      !useThumbFallback &&
      priority &&
      effectivePreviewSrc &&
      effectivePreviewSrc === targetSrc &&
      !isPrivateMediaUrl(targetSrc),
  );

  const resolveInitialBinding = (): {
    binding: DisplayBinding | null;
    state: 'idle' | 'loading' | 'preview' | 'hd' | 'error';
  } => {
    if (targetSrc) {
      const cachedTarget = getCachedImageUrl(targetSrc);
      if (cachedTarget) {
        return {
          binding: {
            canonicalUrl: targetSrc,
            resolvedSrc: cachedTarget,
            isPrivate: isPrivateMediaUrl(targetSrc),
          },
          state: 'hd',
        };
      }
    }
    if (effectivePreviewSrc) {
      const cachedPreview = getCachedImageUrl(effectivePreviewSrc);
      if (cachedPreview) {
        return {
          binding: {
            canonicalUrl: effectivePreviewSrc,
            resolvedSrc: cachedPreview,
            isPrivate: isPrivateMediaUrl(effectivePreviewSrc),
          },
          state: effectivePreviewSrc === targetSrc ? 'hd' : 'preview',
        };
      }
    }
    if (directPublicEager && targetSrc) {
      return {
        binding: {
          canonicalUrl: targetSrc,
          resolvedSrc: targetSrc,
          isPrivate: false,
        },
        state: 'loading',
      };
    }
    return { binding: null, state: 'idle' };
  };

  const initial = resolveInitialBinding();
  const [binding, setBinding] = useState<DisplayBinding | null>(initial.binding);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'preview' | 'hd' | 'error'>(
    initial.state,
  );
  const bindingRef = useRef<DisplayBinding | null>(binding);
  bindingRef.current = binding;
  const targetSrcRef = useRef<string>(targetSrc);
  targetSrcRef.current = targetSrc;

  const lastMediaIdRef = useRef<string>(media.id);
  const mediaKey = `${media.id}|${effectivePreviewSrc}|${targetSrc}`;
  const lastMediaKeyRef = useRef<string>(mediaKey);
  if (lastMediaKeyRef.current !== mediaKey) {
    const sameAsset = lastMediaIdRef.current === media.id;
    lastMediaIdRef.current = media.id;
    lastMediaKeyRef.current = mediaKey;
    if (!sameAsset) {
      autoRetryCountRef.current = 0;
      setDirectEagerFailed(false);
      setUseThumbFallback(false);
      const nextInit = resolveInitialBinding();
      bindingRef.current = nextInit.binding;
      setBinding(nextInit.binding);
      setLoadState(nextInit.state);
      setHdFailed(false);
    } else {
      // Same asset resized or policy updated: NEVER blank an already-displayed image back to LQIP!
      const nextInit = resolveInitialBinding();
      if (nextInit.binding && nextInit.state === 'hd') {
        bindingRef.current = nextInit.binding;
        setBinding(nextInit.binding);
        setLoadState('hd');
      } else if (!bindingRef.current && nextInit.binding) {
        bindingRef.current = nextInit.binding;
        setBinding(nextInit.binding);
        setLoadState(nextInit.state);
      } else if (bindingRef.current && bindingRef.current.canonicalUrl !== targetSrc && loadState === 'hd') {
        setLoadState('preview');
      }
      setHdFailed(false);
    }
  }

  // Keep actively displayed private blob URL pinned against LRU eviction while mounted
  useEffect(() => {
    if (!binding || !binding.isPrivate) return;
    return retainPrivateMediaUrl(binding.canonicalUrl);
  }, [binding]);

  const setRefs = (node: HTMLImageElement | null) => {
    innerRef.current = node;
    if (typeof forwardedRef === 'function') {
      forwardedRef(node);
    } else if (forwardedRef) {
      forwardedRef.current = node;
    }
  };

  // Shared IntersectionObservers for viewport-first scheduling
  useEffect(() => {
    if (priority) {
      setIsNear(true);
      setIsInView(true);
      return;
    }
    const el = innerRef.current;
    if (!el) return;

    const nearObs = getNearObserver();
    const strictObs = getStrictObserver();
    if (!nearObs || !strictObs) {
      setIsNear(true);
      setIsInView(true);
      return;
    }

    nearCallbacks.set(el, (visible) => {
      setIsNear(visible);
    });
    strictCallbacks.set(el, (visible) => {
      setIsInView(visible);
      if (visible) {
        // Re-entering viewport automatically recovers any failed Stage 1 OR failed Stage 2 HD upgrade
        setLoadState((prev) => {
          if (prev === 'error') {
            setRetryNonce((n) => n + 1);
            return 'idle';
          }
          return prev;
        });
        setHdFailed((prev) => {
          if (prev) {
            setRetryNonce((n) => n + 1);
            return false;
          }
          return prev;
        });
      }
    });

    nearObs.observe(el);
    strictObs.observe(el);
    return () => {
      nearObs.unobserve(el);
      strictObs.unobserve(el);
      nearCallbacks.delete(el);
      strictCallbacks.delete(el);
    };
  }, [priority, media.id]);

  // Recover automatically on network online / tab visibility for BOTH Stage 1 error AND Stage 2 HD failure
  useEffect(() => {
    if (loadState !== 'error' && !hdFailed) return;
    return subscribeNetworkRecovery(() => {
      if (priority || isNear || isInView) {
        autoRetryCountRef.current = 0;
        setHdFailed(false);
        setRetryNonce((n) => n + 1);
      }
    });
  }, [loadState, hdFailed, priority, isNear, isInView]);

  // Bounded automatic backoff retry while a card remains visible in error state
  // (prevents visible Public/Private cards from getting permanently stuck on LQIP after transient drops)
  useEffect(() => {
    if (loadState !== 'error') return;
    if (!priority && !isInView) return;
    if (autoRetryCountRef.current >= 3) return;
    const delays = [2000, 5000, 10_000];
    const delay = delays[Math.min(autoRetryCountRef.current, delays.length - 1)];
    const timer = window.setTimeout(() => {
      autoRetryCountRef.current += 1;
      setRetryNonce((n) => n + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [loadState, priority, isInView, retryNonce]);

  const shouldLoadStage1 = Boolean(priority || isNear || isInView);
  const stage1HandleRef = useRef<ImageLoadHandle | null>(null);
  const stage2HandleRef = useRef<ImageLoadHandle | null>(null);

  // Stage 1: Load effectivePreviewSrc (or direct targetSrc) with in-place priority promotion (NO abort on scroll or resize!)
  useEffect(() => {
    if (!effectivePreviewSrc || !shouldLoadStage1) return;
    if (directPublicEager && loadState !== 'error') return;
    const cur = bindingRef.current;
    const curTarget = targetSrcRef.current;
    if (
      cur &&
      loadState !== 'error' &&
      (cur.canonicalUrl === curTarget || cur.canonicalUrl === effectivePreviewSrc)
    ) {
      return;
    }

    const isPriv = isPrivateMediaUrl(effectivePreviewSrc);
    const cached = getCachedImageUrl(effectivePreviewSrc, isPriv);
    if (cached) {
      const next: DisplayBinding = {
        canonicalUrl: effectivePreviewSrc,
        resolvedSrc: cached,
        isPrivate: isPriv,
      };
      bindingRef.current = next;
      setBinding(next);
      setLoadState(effectivePreviewSrc === curTarget ? 'hd' : 'preview');
      autoRetryCountRef.current = 0;
      return;
    }

    const ac = new AbortController();
    setLoadState('loading');

    const prio: LoadPriority = priority ? 0 : isInView ? 1 : 3;
    const handle = loadImageHandle({
      url: effectivePreviewSrc,
      priority: prio,
      signal: ac.signal,
      maxRetries: 3,
      timeoutMs: priority ? 20_000 : 18_000,
      isPrivate: isPriv,
    });
    stage1HandleRef.current = handle;

    let abortRetryTimer: number | null = null;
    handle.promise
      .then((resolvedSrc) => {
        if (ac.signal.aborted) return;
        const next: DisplayBinding = {
          canonicalUrl: effectivePreviewSrc,
          resolvedSrc,
          isPrivate: isPriv,
        };
        bindingRef.current = next;
        setBinding(next);
        setLoadState(effectivePreviewSrc === targetSrcRef.current ? 'hd' : 'preview');
        autoRetryCountRef.current = 0;
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        const isAbort = err instanceof Error && err.name === 'AbortError';
        if (isAbort) {
          // External cancellation (e.g. route generation bump while still mounted/visible):
          // NEVER hang silently in 'loading' forever — schedule clean re-enqueue.
          abortRetryTimer = window.setTimeout(() => {
            if (!ac.signal.aborted) {
              setRetryNonce((n) => n + 1);
            }
          }, 800);
          return;
        }
        // If a larger Stage 1 tier (e.g. 960w/1600w) failed, gracefully fall back to tiny 480w `thumb`
        if (!useThumbFallback && media.thumb && media.thumb !== effectivePreviewSrc) {
          setUseThumbFallback(true);
          return;
        }
        setLoadState('error');
      })
      .finally(() => {
        if (stage1HandleRef.current === handle) stage1HandleRef.current = null;
      });

    return () => {
      if (abortRetryTimer !== null) window.clearTimeout(abortRetryTimer);
      ac.abort();
      if (stage1HandleRef.current === handle) stage1HandleRef.current = null;
    };
    // Note: `isInView` & `targetSrc` intentionally omitted so scroll promotion and resize width nudges
    // NEVER abort and re-download an in-flight Stage 1 preview!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectivePreviewSrc, shouldLoadStage1, priority, directPublicEager, retryNonce]);

  // In-place priority promotion when card scrolls between near-viewport (P3) and viewport (P1)
  useEffect(() => {
    const prio: LoadPriority = priority ? 0 : isInView ? 1 : 3;
    stage1HandleRef.current?.setPriority(prio);
  }, [priority, isInView]);

  const stage1Ready = Boolean(
    binding && binding.canonicalUrl !== targetSrc && effectivePreviewSrc !== targetSrc,
  );

  // Stage 2: Seamless HD upgrade when Stage 1 is visible and element is in viewport (or priority)
  useEffect(() => {
    if (!targetSrc || targetSrc === effectivePreviewSrc) return;
    if (bindingRef.current?.canonicalUrl === targetSrc) return;

    const isPriv = isPrivateMediaUrl(targetSrc);
    const cached = getCachedImageUrl(targetSrc, isPriv);
    if (cached) {
      const next: DisplayBinding = { canonicalUrl: targetSrc, resolvedSrc: cached, isPrivate: isPriv };
      bindingRef.current = next;
      setBinding(next);
      setLoadState('hd');
      setHdFailed(false);
      return;
    }

    if (!stage1Ready) return;
    if (!priority && !isInView) return;

    const ac = new AbortController();
    const prio: LoadPriority = priority ? 1 : 2;
    const handle = loadImageHandle({
      url: targetSrc,
      priority: prio,
      signal: ac.signal,
      maxRetries: 2,
      timeoutMs: 28_000,
      isPrivate: isPriv,
    });
    stage2HandleRef.current = handle;

    let retryTimer: number | null = null;
    handle.promise
      .then((resolvedSrc) => {
        if (ac.signal.aborted) return;
        const next: DisplayBinding = { canonicalUrl: targetSrc, resolvedSrc, isPrivate: isPriv };
        bindingRef.current = next;
        setBinding(next);
        setLoadState('hd');
        setHdFailed(false);
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        // Mark HD failure so recovery listeners & re-entry ALWAYS retry (never stuck at 480w!)
        setHdFailed(true);
        const isAbort = err instanceof Error && err.name === 'AbortError';
        if (isAbort && (priority || isInView)) {
          // If aborted transiently by route generation bump while still mounted/visible, retry shortly
          retryTimer = window.setTimeout(() => {
            if (!ac.signal.aborted) {
              setHdFailed(false);
              setRetryNonce((n) => n + 1);
            }
          }, 1200);
        }
      })
      .finally(() => {
        if (stage2HandleRef.current === handle) stage2HandleRef.current = null;
      });

    return () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      ac.abort();
      if (stage2HandleRef.current === handle) stage2HandleRef.current = null;
    };
  }, [targetSrc, effectivePreviewSrc, priority, isInView, stage1Ready, retryNonce]);

  const s: CSSProperties = {
    ...(media.lqip ? { backgroundImage: `url(${media.lqip})` } : {}),
    objectPosition: position,
    backgroundPosition: position,
    ...style,
  };

  const activeSrc = binding?.resolvedSrc || TRANSPARENT_PIXEL;

  return (
    <img
      ref={setRefs}
      className={`photo ${className ?? ''}`}
      src={activeSrc}
      width={media.width}
      height={media.height}
      alt={alt ?? media.caption}
      decoding="async"
      loading="eager"
      fetchPriority={priority ? 'high' : isInView ? 'auto' : 'low'}
      draggable={false}
      data-load-state={loadState}
      style={s}
      onLoad={(e) => {
        if (binding) {
          if (!binding.isPrivate) markImageLoaded(binding.canonicalUrl);
          if (directPublicEager && binding.canonicalUrl === targetSrc) {
            setLoadState('hd');
          }
          onLoadRef.current?.(e);
        }
      }}
      onError={(e) => {
        if (binding) {
          if (binding.isPrivate) {
            evictPrivateMediaUrl(binding.canonicalUrl);
          }
          if (directPublicEager) {
            setDirectEagerFailed(true);
          }
          bindingRef.current = null;
          setBinding(null);
          setLoadState('error');
          onErrorRef.current?.(e);
        }
      }}
      {...rest}
    />
  );
});
