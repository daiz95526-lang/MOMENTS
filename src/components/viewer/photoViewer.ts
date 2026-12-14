import PhotoSwipe, { type PhotoSwipeOptions } from 'photoswipe';
import 'photoswipe/style.css';
import type { MediaAssetDTO, MemoryEventDTO } from '../../../shared/types';
import { resolveAmbientPalette } from '../../../shared/ambient';
import { formatTakenAt } from '../../../shared/format';
import { ambientEngine } from '../../ambient/ambientEngine';
import { prefersReducedMotion } from '../../motion/tokens';
import { registerRouteCleanup } from '../../motion/routeCleanup';
import { applyAmbient } from '../AmbientBackdrop';
import { renderQualityEngine } from '../../quality/renderQuality';
import { getCachedImageUrl } from '../../net/loadScheduler';
import { ui } from '../../state/ui';
import './photoViewer.css';

export interface OpenViewerOptions {
  event: MemoryEventDTO;
  photos: MediaAssetDTO[];
  startIndex: number;
  /** Element to restore keyboard focus to after closing. */
  triggerFocusEl?: HTMLElement | null;
  /** Resolve a currently visible DOM <img> element for `index` (used for open & close zoom bounds). */
  getThumbEl: (index: number) => HTMLImageElement | null;
  /** Optional fallback <img> lookup for already-decoded `msrc` even if off-screen. */
  getMsrcEl?: (index: number) => HTMLImageElement | null;
  onClose?: (lastIndex: number) => void;
}

type ViewerLifecycleState = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING';

interface ActiveViewerSession {
  pswp: PhotoSwipe;
  getState: () => ViewerLifecycleState;
  requestClose: () => void;
  forceDestroyImmediate: () => void;
}

let activeSession: ActiveViewerSession | null = null;
let pendingReopenOptions: OpenViewerOptions | null = null;

/**
 * Immediately tears down any active PhotoSwipe viewer on route transitions (e.g. Browser Back/Forward)
 * across ALL lifecycle states — including mid-OPENING (`!opener.isOpen`, where PhotoSwipe's own
 * `close()` / `destroy()` would silently no-op!) — so body-mounted overlays and `ui.viewerOpen`
 * (inert TopNav) can never linger across routes (RS-002).
 */
export function closePhotoViewerImmediate(): void {
  pendingReopenOptions = null;
  const session = activeSession;
  if (!session) {
    ui.setViewerOpen(false);
    return;
  }
  activeSession = null;
  ui.setViewerOpen(false);
  ambientEngine.clearSource('viewer-overlay');
  session.forceDestroyImmediate();
}

registerRouteCleanup(closePhotoViewerImmediate);

const EYE_OFF_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_RESTORE_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;

/**
 * Open the unified MOMENTS PhotoSwipe viewer with deterministic lifecycle & Photo Continuity:
 * - Explicit `CLOSED | OPENING | OPEN | CLOSING` state machine preventing duplicate instances
 * - Immediate (<16ms) visual feedback and fast teardown (<350ms) when ESC or Close is pressed during OPENING (BUG-001)
 * - Safe slide-selection intent queue during OPENING so PhotoSwipe initializes neighbor holders before switching,
 *   plus thumbnail `msrc` placeholder for all slides so main content is never blank (BUG-004)
 * - Resolves visible matching thumbnail by `(eventId, mediaId)` on close, or fades cleanly if off-screen (UX-003)
 * - Supports explicit desktop & keyboard Focus Mode (`F` / toolbar button / corner restore pill) while preserving click-to-zoom & touch tap (UX-004)
 * - Localized Chinese error UI & button labels with full exit safety (UX-006)
 */
export function openPhotoViewer(opts: OpenViewerOptions): PhotoSwipe | null {
  const { event, photos, startIndex, triggerFocusEl, getThumbEl, getMsrcEl, onClose } = opts;
  if (photos.length === 0) return null;

  // Single-instance guard across all lifecycle states (CLOSED | OPENING | OPEN | CLOSING)
  if (activeSession && !activeSession.pswp.isDestroying) {
    const prevState = activeSession.getState();
    if (prevState === 'OPENING') {
      // Ignore duplicate rapid open clicks while current instance is still opening
      return activeSession.pswp;
    }
    if (prevState === 'CLOSING') {
      // Queue latest reopen intent so rapid close -> reopen never creates overlapping instances or drops click
      pendingReopenOptions = opts;
      return activeSession.pswp;
    }
    if (prevState === 'OPEN') {
      pendingReopenOptions = opts;
      activeSession.requestClose();
      return activeSession.pswp;
    }
  } else if (activeSession && activeSession.pswp.isDestroying) {
    pendingReopenOptions = opts;
    return activeSession.pswp;
  }

  pendingReopenOptions = null;

  const savedFocusEl =
    triggerFocusEl ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const reduced = prefersReducedMotion();
  const isCompact = window.innerWidth < 768;
  const qualityPhoto = renderQualityEngine.getSnapshot().photo;

  const dataSource = photos.map((m, idx) => {
    const thumbImg = getThumbEl(idx) ?? getMsrcEl?.(idx) ?? null;
    // Select tiers strictly by explicit `purpose` — never guess by filename (Constraint A & D).
    // Honors unified RenderQuality policy while NEVER preloading archive originals.
    const web = m.variants.filter((v) => v.purpose !== 'original' && v.purpose !== 'ambient');
    const ecoMode = qualityPhoto.maxBrowsingWidth <= 1600 && !qualityPhoto.preferLightboxHd;
    const primaryTier =
      isCompact || ecoMode
        ? web.find((v) => v.purpose === 'display' || v.w >= 1600) ?? web[web.length - 1]
        : web.find((v) => v.purpose === 'viewer') ??
          web.find((v) => v.purpose === 'display') ??
          web[web.length - 1];
    const hdTier =
      !isCompact && qualityPhoto.preferLightboxHd
        ? web.find((v) => v.purpose === 'viewer_hd')
        : undefined;
    const fallbackRaw = primaryTier?.src || m.thumb || m.lqip;
    const fallbackSrc = getCachedImageUrl(fallbackRaw) || fallbackRaw;
    const primaryW = primaryTier?.w ?? m.width;
    const cachedHd = hdTier ? getCachedImageUrl(hdTier.src) : null;
    const srcsetEntries = primaryTier ? [`${getCachedImageUrl(primaryTier.src) || primaryTier.src} ${primaryW}w`] : [];
    if (hdTier && hdTier.src !== primaryTier?.src) {
      srcsetEntries.push(`${cachedHd || hdTier.src} ${hdTier.w}w`);
    }
    // Only include sample original when wider than selected web tiers; archive originals are owner on-demand only
    if (m.hasOriginalAccess && m.originalUrl && m.width > (hdTier?.w ?? primaryW) && m.source === 'sample') {
      srcsetEntries.push(`${m.originalUrl} ${m.width}w`);
    }
    const srcset = srcsetEntries.length > 0 ? srcsetEntries.join(', ') : undefined;
    const cachedThumb = getCachedImageUrl(m.thumb) || m.thumb;
    return {
      src: fallbackSrc,
      srcset,
      msrc: thumbImg?.currentSrc || cachedThumb,
      width: m.width,
      height: m.height,
      alt: m.caption || event.title,
      media: m,
    };
  });

  const options: PhotoSwipeOptions = {
    dataSource,
    index: Math.max(0, Math.min(startIndex, photos.length - 1)),
    bgOpacity: 0.98,
    showHideAnimationType: reduced ? 'none' : 'zoom',
    showAnimationDuration: reduced ? 0 : 260,
    hideAnimationDuration: reduced ? 0 : 260,
    zoomAnimationDuration: reduced ? 0 : 280,
    wheelToZoom: true,
    pinchToClose: true,
    closeOnVerticalDrag: true,
    returnFocus: true,
    escKey: false, // Managed explicitly by our wrapper so ESC works reliably during OPENING & Focus Mode
    errorMsg: '图片暂时无法加载，可按 ESC 或点击右上角返回',
    closeTitle: '关闭查看器 (ESC)',
    zoomTitle: '缩放照片',
    arrowPrevTitle: '上一张照片',
    arrowNextTitle: '下一张照片',
    paddingFn: (vp) => ({
      top: vp.x < 768 ? 58 : 72,
      bottom: vp.x < 768 ? 96 : 112,
      left: vp.x < 768 ? 10 : 56,
      right: vp.x < 768 ? 10 : 56,
    }),
    initialZoomLevel: 'fit',
    secondaryZoomLevel: 2,
    maxZoomLevel: 4,
    arrowPrev: true,
    arrowNext: true,
    counter: true,
    zoom: true,
    close: true,
    mainClass: 'moments-pswp',
  };

  const pswp = new PhotoSwipe(options);

  let state: ViewerLifecycleState = 'OPENING';
  let canSwitchSlide = false;
  let pendingTargetIndex: number | null = null;
  let infoOpen = false;
  let chromeHidden = false;
  let infoDirty = true;

  let infoPanel: HTMLDivElement | null = null;
  let stripEl: HTMLDivElement | null = null;
  let stripTrackEl: HTMLDivElement | null = null;
  let infoBtnEl: HTMLButtonElement | null = null;
  let focusBtnEl: HTMLButtonElement | null = null;
  let focusRestoreBtnEl: HTMLButtonElement | null = null;
  let prevArrowEl: HTMLButtonElement | null = null;
  let nextArrowEl: HTMLButtonElement | null = null;

  const setInert = (el: HTMLElement | null | undefined, inert: boolean) => {
    if (!el) return;
    // Use native `inert` property + attribute so hidden controls are completely excluded from Tab order & AT
    (el as HTMLElement & { inert: boolean }).inert = inert;
    if (inert) {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.removeAttribute('aria-hidden');
    }
  };

  const syncInfoPanelAccessibility = () => {
    if (!infoPanel) return;
    setInert(infoPanel, !infoOpen || chromeHidden);
  };

  const syncFocusModeAccessibility = () => {
    setInert(pswp.topBar, chromeHidden);
    setInert(stripEl, chromeHidden);
    setInert(prevArrowEl, chromeHidden);
    setInert(nextArrowEl, chromeHidden);
    syncInfoPanelAccessibility();
    if (focusRestoreBtnEl) {
      setInert(focusRestoreBtnEl, !chromeHidden);
      focusRestoreBtnEl.tabIndex = chromeHidden ? 0 : -1;
    }
  };

  const setViewerState = (next: ViewerLifecycleState) => {
    state = next;
    pswp.element?.setAttribute('data-viewer-state', next.toLowerCase());
  };

  const syncPendingStripMarker = (targetIdx: number | null) => {
    if (!stripEl) return;
    const items = stripEl.querySelectorAll<HTMLButtonElement>('.mp-strip__item');
    items.forEach((btn, i) => {
      btn.classList.toggle('is-pending', targetIdx !== null && i === targetIdx && i !== pswp.currIndex);
    });
    if (targetIdx !== null) {
      stripEl.setAttribute('aria-busy', 'true');
    } else {
      stripEl.removeAttribute('aria-busy');
    }
  };

  const requestClose = () => {
    if (state === 'CLOSED' || state === 'CLOSING' || pswp.isDestroying) return;
    setViewerState('CLOSING');
    pendingTargetIndex = null;
    syncPendingStripMarker(null);
    ui.setViewerOpen(false);

    if (pswp.opener.isOpen) {
      pswp.close();
    } else {
      // Immediate visual closing feedback (<16ms): fade root & chrome immediately so user never waits blindly;
      // actual PhotoSwipe teardown executes cleanly with 0ms hide duration once opening completes (BUG-001).
      pswp.element?.classList.add('moments-pswp--closing-pending');
    }
  };

  const normalizeSlideIndex = (rawIndex: number): number => {
    const count = photos.length;
    if (count <= 1) return 0;
    if (pswp.canLoop()) {
      return ((rawIndex % count) + count) % count;
    }
    return Math.max(0, Math.min(rawIndex, count - 1));
  };

  const requestSlideChange = (targetIndex: number) => {
    if (state === 'CLOSING' || state === 'CLOSED' || pswp.isDestroying || photos.length <= 1) return;
    const normalized = normalizeSlideIndex(targetIndex);
    if (!canSwitchSlide) {
      // PhotoSwipe has not yet populated/unhidden neighbor itemHolders[0/2] during OPENING;
      // record latest intent and execute safely immediately upon `bindEvents` (BUG-004).
      pendingTargetIndex = normalized;
      syncPendingStripMarker(normalized);
      return;
    }
    pendingTargetIndex = null;
    syncPendingStripMarker(null);
    if (normalized !== pswp.currIndex) {
      pswp.goTo(normalized);
    }
  };

  const forceDestroyImmediate = () => {
    setViewerState('CLOSED');
    canSwitchSlide = false;
    pendingTargetIndex = null;
    window.removeEventListener('keydown', onKey, true);
    ambientEngine.clearSource('viewer-overlay');
    ui.setViewerOpen(false);
    try {
      pswp.options.showHideAnimationType = 'none';
      pswp.options.hideAnimationDuration = 0;
      // PhotoSwipe's `destroy()` delegates to `close()` when `!isDestroying`, which silently no-ops
      // while `!opener.isOpen` (mid-OPENING). Setting `isDestroying = true` forces full teardown.
      pswp.isDestroying = true;
      pswp.destroy();
    } catch {
      // Fallback DOM removal below
    }
    if (pswp.element?.isConnected) {
      pswp.element.remove();
    }
  };

  const session: ActiveViewerSession = {
    pswp,
    getState: () => state,
    requestClose,
    forceDestroyImmediate,
  };
  activeSession = session;

  // Keep decoded thumbnail placeholder available on ALL slides (not only the initial slide) so rapid
  // or slow-network switches never present a blank stage while the high-res image loads (BUG-004).
  pswp.addFilter('placeholderSrc', (_src, content) => {
    return content.data.msrc || false;
  });

  // Localized Chinese error card when media fails to load (UX-006)
  pswp.addFilter('contentErrorElement', () => {
    const wrap = document.createElement('div');
    wrap.className = 'pswp__error-msg mp-error';
    wrap.setAttribute('role', 'alert');
    wrap.innerHTML = `
      <p class="mp-error__title">图片暂时无法加载</p>
      <p class="mp-error__desc">该影像资源加载异常，可切换其他照片或按 ESC 退出查看器。</p>
    `;
    return wrap;
  });

  // PhotoSwipe v5 thumbBounds filter: return live visible rect for current slide, or undefined for clean fade-out (UX-003)
  pswp.addFilter('thumbBounds', (_bounds, _itemData, idx) => {
    const el = getThumbEl(idx);
    if (!el) return undefined as unknown as NonNullable<typeof _bounds>;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) {
      return undefined as unknown as NonNullable<typeof _bounds>;
    }
    return { x: r.left, y: r.top, w: r.width };
  });

  const updateInfoPanel = (idx: number) => {
    const m = photos[idx];
    if (!m || !infoPanel) return;
    const placeName = m.place ? `${m.place.region ?? m.place.name}` : '未记录';
    const dateText = m.takenAt
      ? formatTakenAt(m.takenAt, m.takenPrecision, m.takenTzOffset)
      : m.source === 'sample'
        ? '未记录（示意素材）'
        : '未记录';
    const cameraLine = m.exif
      ? [m.exif.model, m.exif.lens, m.exif.focalLength, m.exif.aperture, m.exif.shutter, m.exif.iso ? `ISO ${m.exif.iso}` : null]
          .filter(Boolean)
          .join(' · ')
      : '';
    const liveBadge =
      m.kind === 'live_photo' || m.hasLiveVideo
        ? '<div><dt>影像类型</dt><dd>实况照片（静态呈现 · 动态播放将于后续开放）</dd></div>'
        : '';
    const hdrBadge = m.isHdr
      ? '<div><dt>动态范围</dt><dd>HDR（SDR 派生展示 · 原件无损保留）</dd></div>'
      : '';
    const originalRow =
      m.hasOriginalAccess && m.originalUrl && m.source === 'archive'
        ? `<div><dt>无损原件</dt><dd><a href="${escapeAttr(m.originalUrl)}" target="_blank" rel="noreferrer">按需查看原始文件</a></dd></div>`
        : '';
    const exifRow = cameraLine ? `<div><dt>拍摄参数</dt><dd>${escapeHtml(cameraLine)}</dd></div>` : '';
    const creditRow = m.credit?.sourceUrl
      ? `<div><dt>素材来源</dt><dd><a href="${escapeAttr(m.credit.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(m.credit.author)} · ${escapeHtml(m.credit.license)}</a></dd></div>`
      : '';
    infoPanel.innerHTML = `
      <div class="mp-info__head">
        <span class="mp-info__event">${escapeHtml(event.title)}</span>
        <span class="mp-info__idx">${idx + 1} / ${photos.length}</span>
      </div>
      ${m.caption ? `<p class="mp-info__caption">${escapeHtml(m.caption)}</p>` : ''}
      <dl class="mp-info__list">
        <div><dt>拍摄时间</dt><dd>${escapeHtml(dateText)}</dd></div>
        <div><dt>地点</dt><dd>${escapeHtml(placeName)}</dd></div>
        <div><dt>原始尺寸</dt><dd>${m.width} × ${m.height}</dd></div>
        ${liveBadge}
        ${hdrBadge}
        ${exifRow}
        ${originalRow}
        <div><dt>快捷键</dt><dd>F 专注模式 · I 照片信息 · ESC 退出</dd></div>
        ${creditRow}
      </dl>
    `;
    infoDirty = false;
  };

  const setFocusMode = (nextHidden: boolean, moveKeyboardFocus = false) => {
    chromeHidden = nextHidden;
    pswp.element?.classList.toggle('moments-pswp--focus', chromeHidden);
    focusBtnEl?.classList.toggle('is-active', chromeHidden);
    focusBtnEl?.setAttribute('aria-pressed', chromeHidden ? 'true' : 'false');
    if (chromeHidden && infoOpen) {
      infoOpen = false;
      infoPanel?.classList.remove('is-open');
      infoBtnEl?.classList.remove('is-active');
      infoBtnEl?.setAttribute('aria-expanded', 'false');
    }

    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusInsideHidingChrome =
      chromeHidden &&
      !!activeEl &&
      (pswp.topBar?.contains(activeEl) ||
        stripEl?.contains(activeEl) ||
        infoPanel?.contains(activeEl) ||
        activeEl === prevArrowEl ||
        activeEl === nextArrowEl);
    const focusOnRestorePill = !chromeHidden && activeEl === focusRestoreBtnEl;

    // Exclude hidden controls from keyboard Tab order & accessibility tree BEFORE moving focus (UX-004, UX-007)
    syncFocusModeAccessibility();

    if (moveKeyboardFocus || focusInsideHidingChrome || focusOnRestorePill) {
      const targetBtn = chromeHidden ? focusRestoreBtnEl : focusBtnEl;
      if (targetBtn) {
        // Flush visibility style synchronously so immediate Tab/focus never gets dropped by hidden->visible transition
        void targetBtn.offsetWidth;
        targetBtn.focus({ preventScroll: true });
      }
    }
  };

  const syncStrip = (idx: number, animateScroll = true) => {
    if (!stripEl || !stripTrackEl) return;
    const items = stripEl.querySelectorAll<HTMLButtonElement>('.mp-strip__item');
    items.forEach((btn, i) => {
      const active = i === idx;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    });
    // Center active item in filmstrip without forcing full-document synchronous `scrollIntoView` during init
    const targetLeft = Math.max(0, idx * 64 - stripTrackEl.clientWidth / 2 + 28);
    if (animateScroll && !reduced) {
      stripTrackEl.scrollTo({ left: targetLeft, behavior: 'smooth' });
    } else {
      stripTrackEl.scrollLeft = targetLeft;
    }
  };

  pswp.on('uiRegister', () => {
    // Desktop & Touch Focus Mode toggle button in top bar (UX-004)
    pswp.ui?.registerElement({
      name: 'focus-toggle',
      order: 7,
      isButton: true,
      tagName: 'button',
      className: 'pswp__button pswp__button--focus-toggle',
      title: '专注模式 · 隐藏控制栏 (F)',
      ariaLabel: '切换专注模式（快捷键 F）',
      html: EYE_OFF_ICON,
      onInit: (el) => {
        focusBtnEl = el as HTMLButtonElement;
        focusBtnEl.setAttribute('aria-pressed', 'false');
        focusBtnEl.dataset.pswpFocusToggle = 'true';
      },
      onClick: () => {
        setFocusMode(!chromeHidden, true);
      },
    });

    // Info toggle button in top bar
    pswp.ui?.registerElement({
      name: 'info-toggle',
      order: 8,
      isButton: true,
      tagName: 'button',
      title: '照片信息 (I)',
      ariaLabel: '查看照片信息',
      html: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
      onInit: (el) => {
        infoBtnEl = el as HTMLButtonElement;
        infoBtnEl.setAttribute('aria-expanded', 'false');
      },
      onClick: () => {
        infoOpen = !infoOpen;
        if (infoOpen && infoDirty) updateInfoPanel(pswp.currIndex);
        infoPanel?.classList.toggle('is-open', infoOpen);
        infoBtnEl?.classList.toggle('is-active', infoOpen);
        infoBtnEl?.setAttribute('aria-expanded', infoOpen ? 'true' : 'false');
        syncInfoPanelAccessibility();
      },
    });

    // Low-distraction floating restore pill shown ONLY while Focus Mode hides main chrome (UX-004)
    pswp.ui?.registerElement({
      name: 'focus-restore',
      order: 19,
      isButton: false,
      appendTo: 'root',
      tagName: 'button',
      className: 'mp-focus-restore',
      onInit: (el) => {
        const btn = el as HTMLButtonElement;
        btn.type = 'button';
        btn.tabIndex = -1;
        btn.setAttribute('aria-hidden', 'true');
        btn.setAttribute('aria-label', '退出专注模式，显示控制栏（快捷键 F）');
        btn.title = '显示控制栏 (F)';
        btn.innerHTML = `${EYE_RESTORE_ICON}<span>显示控件</span>`;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          setFocusMode(false, true);
        });
        focusRestoreBtnEl = btn;
      },
    });

    // Floating Info Popover
    pswp.ui?.registerElement({
      name: 'info-panel',
      order: 20,
      isButton: false,
      appendTo: 'root',
      className: 'mp-info glass-strong',
      onInit: (el) => {
        infoPanel = el as HTMLDivElement;
        infoDirty = true;
      },
    });

    // Bottom Thumbnail Filmstrip (UI-07)
    pswp.ui?.registerElement({
      name: 'thumb-strip',
      order: 21,
      isButton: false,
      appendTo: 'root',
      className: 'mp-strip',
      onInit: (el) => {
        stripEl = el as HTMLDivElement;
        const inner = document.createElement('div');
        inner.className = 'mp-strip__track glass';
        stripTrackEl = inner;
        const frag = document.createDocumentFragment();
        photos.forEach((m, i) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `mp-strip__item${i === startIndex ? ' is-active' : ''}`;
          b.setAttribute('aria-label', `第 ${i + 1} 张：${m.caption || event.title}`);
          b.setAttribute('aria-current', i === startIndex ? 'true' : 'false');
          const im = document.createElement('img');
          im.src = m.thumb;
          im.alt = '';
          im.loading = 'lazy';
          im.decoding = 'async';
          b.appendChild(im);
          b.addEventListener('click', (ev) => {
            ev.stopPropagation();
            requestSlideChange(i);
          });
          frag.appendChild(b);
        });
        inner.appendChild(frag);
        stripEl.appendChild(inner);
      },
    });
  });

  // Intercept close & prev/next arrow clicks during OPENING so inputs are never lost or misrouted (BUG-001, BUG-004)
  pswp.on('afterInit', () => {
    setViewerState(state);
    const rootEl = pswp.element;
    if (!rootEl) return;

    const closeBtn = rootEl.querySelector<HTMLButtonElement>('.pswp__button--close');
    closeBtn?.addEventListener(
      'click',
      (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        requestClose();
      },
      true,
    );

    const prevBtn = rootEl.querySelector<HTMLButtonElement>('.pswp__button--arrow--prev');
    prevArrowEl = prevBtn;
    prevBtn?.addEventListener(
      'click',
      (ev) => {
        if (!canSwitchSlide) {
          ev.preventDefault();
          ev.stopPropagation();
          const base = pendingTargetIndex ?? pswp.currIndex;
          requestSlideChange(base - 1);
        }
      },
      true,
    );

    const nextBtn = rootEl.querySelector<HTMLButtonElement>('.pswp__button--arrow--next');
    nextArrowEl = nextBtn;
    nextBtn?.addEventListener(
      'click',
      (ev) => {
        if (!canSwitchSlide) {
          ev.preventDefault();
          ev.stopPropagation();
          const base = pendingTargetIndex ?? pswp.currIndex;
          requestSlideChange(base + 1);
        }
      },
      true,
    );

    // Initialize inert/aria-hidden state for closed info panel & restore pill right after DOM creation
    syncFocusModeAccessibility();
  });

  // `bindEvents` fires right AFTER PhotoSwipe's own `openingAnimationEnd` handler has populated and
  // revealed `itemHolders[0]` & `itemHolders[2]` and called `appendHeavy()`. Safe point for queued close/switch!
  pswp.on('bindEvents', () => {
    if (state === 'CLOSING' && !pswp.isDestroying) {
      // Overlay has already visibly faded out during `.moments-pswp--closing-pending`;
      // complete teardown immediately without playing a second redundant exit transition (BUG-001).
      queueMicrotask(() => {
        if (!pswp.isDestroying) {
          pswp.options.showHideAnimationType = 'none';
          pswp.options.hideAnimationDuration = 0;
          pswp.close();
        }
      });
      return;
    }

    setViewerState('OPEN');
    canSwitchSlide = true;

    if (pendingTargetIndex !== null) {
      const target = pendingTargetIndex;
      pendingTargetIndex = null;
      syncPendingStripMarker(null);
      if (target !== pswp.currIndex) {
        pswp.goTo(target);
      }
    } else {
      syncPendingStripMarker(null);
    }

    if (infoDirty) updateInfoPanel(pswp.currIndex);
    syncStrip(pswp.currIndex, false);
  });

  // Touch single-tap on photo canvas toggles distraction-free focus viewing (preserves mobile gesture)
  pswp.on('tapAction', (e) => {
    const orig = e.originalEvent as PointerEvent | MouseEvent | undefined;
    const target = orig?.target as HTMLElement | null;
    if (target?.closest('.mp-strip, .mp-info, .mp-focus-restore, .pswp__top-bar, .pswp__button')) return;
    e.preventDefault();
    setFocusMode(!chromeHidden, false);
  });

  // Keyboard shortcuts (capture phase so ESC & Arrow keys behave deterministically across OPENING, OPEN & Focus Mode)
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      requestClose();
      return;
    }
    if (state === 'CLOSING' || state === 'CLOSED' || pswp.isDestroying) return;

    if (!canSwitchSlide && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      e.stopPropagation();
      const base = pendingTargetIndex ?? pswp.currIndex;
      requestSlideChange(base + (e.key === 'ArrowRight' ? 1 : -1));
      return;
    }

    // In Focus Mode, keep Tab / Shift+Tab cleanly focused on the visible restore pill so focus
    // never drops onto invisible controls or leaks behind the modal dialog (UX-007).
    if (chromeHidden && e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      focusRestoreBtnEl?.focus({ preventScroll: true });
      return;
    }

    if (e.key === 'i' || e.key === 'I') {
      if (chromeHidden) setFocusMode(false, false);
      infoOpen = !infoOpen;
      if (infoOpen && infoDirty) updateInfoPanel(pswp.currIndex);
      infoPanel?.classList.toggle('is-open', infoOpen);
      infoBtnEl?.classList.toggle('is-active', infoOpen);
      infoBtnEl?.setAttribute('aria-expanded', infoOpen ? 'true' : 'false');
      syncInfoPanelAccessibility();
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      const shouldMoveFocus =
        !chromeHidden ||
        document.activeElement === focusRestoreBtnEl ||
        document.activeElement === pswp.element ||
        document.activeElement === document.body;
      setFocusMode(!chromeHidden, shouldMoveFocus);
    }
  };

  const applyViewerPalette = (m: MediaAssetDTO | undefined) => {
    if (!m) return;
    applyAmbient(m, {
      layer: 'viewer-overlay',
      label: m.caption || event.title,
      immediate: true,
    });
    const pal = resolveAmbientPalette(m);
    const el = pswp.element;
    if (!el) return;
    el.style.setProperty('--pswp-ambient', `rgb(${pal.primary.join(' ')})`);
    el.style.setProperty('--pswp-rich', pal.primaryRich.join(' '));
    el.style.setProperty('--pswp-secondary', pal.secondary.join(' '));
    el.style.setProperty('--pswp-highlight', pal.highlight.join(' '));
  };

  pswp.on('beforeOpen', () => {
    ui.setViewerOpen(true);
    window.addEventListener('keydown', onKey, true);
    applyViewerPalette(photos[options.index ?? 0]);
  });

  pswp.on('change', () => {
    const idx = pswp.currIndex;
    applyViewerPalette(photos[idx]);
    // Defensive invariant: ensure active slide holder is visible whenever `change` fires in OPEN state
    if (canSwitchSlide && pswp.currSlide?.holderElement && pswp.currSlide.holderElement.style.display === 'none') {
      pswp.currSlide.holderElement.style.display = 'block';
    }
    if (infoOpen) updateInfoPanel(idx);
    else infoDirty = true;
    syncStrip(idx, pswp.opener.isOpen);
  });

  pswp.on('close', () => {
    setViewerState('CLOSING');
    canSwitchSlide = false;
    pendingTargetIndex = null;
    window.removeEventListener('keydown', onKey, true);
    ambientEngine.clearSource('viewer-overlay');
    ui.setViewerOpen(false);
    onClose?.(pswp.currIndex);
  });

  pswp.on('destroy', () => {
    setViewerState('CLOSED');
    canSwitchSlide = false;
    pendingTargetIndex = null;
    window.removeEventListener('keydown', onKey, true);
    ambientEngine.clearSource('viewer-overlay');
    if (activeSession === session) activeSession = null;

    const nextOpen = pendingReopenOptions;
    pendingReopenOptions = null;

    queueMicrotask(() => {
      if (nextOpen) {
        openPhotoViewer(nextOpen);
        return;
      }
      if (
        savedFocusEl &&
        savedFocusEl.isConnected &&
        (document.activeElement === document.body || !document.activeElement || !document.activeElement.isConnected)
      ) {
        savedFocusEl.focus({ preventScroll: true });
      }
    });
  });

  pswp.init();
  return pswp;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function escapeAttr(s: string) {
  return escapeHtml(s);
}
