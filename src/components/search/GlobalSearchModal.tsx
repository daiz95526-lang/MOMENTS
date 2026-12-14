import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  ArrowRight,
  Calendar,
  Clock,
  Compass,
  Film,
  Hash,
  Image as ImageIcon,
  Layers,
  MapPin,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { DATA_MODE } from '../../data/archiveClient';
import { useAuthMe, useGlobalSearch } from '../../data/queries';
import {
  buildExploreUrl,
  buildMemoriesUrl,
  buildMemoryDetailUrl,
  buildPlacesUrl,
  buildStudioUrl,
  buildTimelineUrl,
} from '../../navigation/memoryContext';
import { navStore } from '../../state/navStore';
import './GlobalSearchModal.css';

export interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
}

interface SearchActionItem {
  key: string;
  category: 'quick' | 'memory' | 'photo' | 'place' | 'tag' | 'year' | 'lifeStage';
  title: string;
  subtitle?: string;
  meta?: string;
  thumb?: string | null;
  isMilestone?: boolean;
  to: string;
  onBeforeNavigate?: () => void;
}

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (delayMs <= 0 || !value.trim()) {
      setDebounced(value);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function GlobalSearchModal({ open, onClose }: GlobalSearchModalProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data: auth } = useAuthMe();
  const isOwner = DATA_MODE === 'api' && Boolean(auth?.authenticated && auth.role === 'owner');

  const [rawQuery, setRawQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const debouncedQuery = useDebouncedValue(rawQuery, DATA_MODE === 'sample' ? 0 : 120);
  const trimmedQuery = debouncedQuery.trim();

  const { data, isFetching, isError, refetch } = useGlobalSearch(trimmedQuery, open, 8);

  const quickEntries = useMemo<SearchActionItem[]>(() => {
    const items: SearchActionItem[] = [
      {
        key: 'quick-explore',
        category: 'quick',
        title: '探索 · 摄影艺术馆',
        subtitle: '精选展厅、全部摄影作品与主题展墙',
        to: '/explore',
      },
      {
        key: 'quick-timeline',
        category: 'quick',
        title: '时光 · 人生时间图谱',
        subtitle: '人生全貌、年度轨道与事件长卷',
        to: '/timeline',
      },
      {
        key: 'quick-places',
        category: 'quick',
        title: '足迹 · 三维地理空间',
        subtitle: '在高清三维地球上重访足迹与地点记忆',
        to: '/places',
      },
      {
        key: 'quick-memories',
        category: 'quick',
        title: '回忆 · 私人放映厅',
        subtitle: '搭配配乐与胶片氛围的沉浸式记忆影片',
        to: buildMemoriesUrl(),
      },
    ];
    if (isOwner) {
      items.push({
        key: 'quick-studio',
        category: 'quick',
        title: 'MOMENTS Studio · 档案工作空间',
        subtitle: '导入照片、记忆策展、音乐管理与安全备份',
        to: buildStudioUrl(),
      });
    }
    return items;
  }, [isOwner]);

  const sections = useMemo(() => {
    if (!trimmedQuery || !data) return [];

    const memoryItems: SearchActionItem[] = data.memories.map((m) => ({
      key: `mem-${m.id}`,
      category: 'memory',
      title: m.title,
      subtitle: m.summary || undefined,
      meta: [m.dateLabel, m.placeName, `${m.mediaCount} 张影像`].filter(Boolean).join(' · '),
      thumb: m.thumb,
      isMilestone: m.isMilestone,
      to: buildMemoryDetailUrl(m.slug),
      onBeforeNavigate: () => {
        navStore.setFrom(
          pathname.startsWith('/timeline')
            ? 'timeline'
            : pathname.startsWith('/places')
              ? 'places'
              : pathname.startsWith('/memories')
                ? 'memories'
                : pathname.startsWith('/explore')
                  ? 'explore'
                  : 'home',
        );
      },
    }));

    const photoItems: SearchActionItem[] = data.photos.map((p) => ({
      key: `photo-${p.id}`,
      category: 'photo',
      title: p.galleryCaption || p.caption || p.memoryTitle || '摄影作品',
      subtitle:
        p.memoryTitle && (p.galleryCaption || p.caption)
          ? `所属记忆 · ${p.memoryTitle}`
          : undefined,
      meta: [p.takenLabel, p.tags.length > 0 ? `#${p.tags[0]}` : null].filter(Boolean).join(' · '),
      thumb: p.thumb,
      to: buildExploreUrl({ sublens: 'all', assetId: p.id }),
    }));

    const placeItems: SearchActionItem[] = data.places.map((pl) => ({
      key: `place-${pl.id}`,
      category: 'place',
      title: pl.name,
      subtitle: pl.region || '前往足迹地球定位',
      meta: `${pl.eventCount} 组记忆 · ${pl.photoCount} 张影像`,
      to: buildPlacesUrl({ locationId: pl.id }),
    }));

    const tagItems: SearchActionItem[] = data.tags.map((t) => ({
      key: `tag-${t.name}`,
      category: 'tag',
      title: `# ${t.name}`,
      meta: `${t.count} 项关联作品与记忆`,
      to: buildExploreUrl({ sublens: 'all', tag: t.name }),
    }));

    const yearItems: SearchActionItem[] = data.years.map((y) => ({
      key: `year-${y.year}`,
      category: 'year',
      title: `${y.year} 年`,
      subtitle: '打开该年份的时光年度轨道',
      meta: `${y.eventCount} 组记忆 · ${y.photoCount} 张影像`,
      to: buildTimelineUrl({ scale: 'month', year: y.year }),
    }));

    const stageItems: SearchActionItem[] = data.lifeStages.map((s) => ({
      key: `stage-${s.id}`,
      category: 'lifeStage',
      title: s.name,
      subtitle: s.periodLabel || s.description || '时光人生阶段筛选',
      meta: `${s.memoryCount} 组记忆`,
      to: buildTimelineUrl({ scale: 'year', lifeStage: s.name }),
    }));

    const groups: { id: string; label: string; items: SearchActionItem[] }[] = [];
    if (memoryItems.length > 0) groups.push({ id: 'memories', label: '记忆', items: memoryItems });
    if (photoItems.length > 0) groups.push({ id: 'photos', label: '摄影作品', items: photoItems });
    if (placeItems.length > 0) groups.push({ id: 'places', label: '地点', items: placeItems });
    if (tagItems.length > 0) groups.push({ id: 'tags', label: '标签', items: tagItems });
    if (yearItems.length > 0) groups.push({ id: 'years', label: '年份', items: yearItems });
    if (stageItems.length > 0) groups.push({ id: 'lifeStages', label: '人生阶段', items: stageItems });
    return groups;
  }, [trimmedQuery, data, pathname]);

  const flatItems = useMemo<SearchActionItem[]>(() => {
    if (!trimmedQuery) return quickEntries;
    return sections.flatMap((s) => s.items);
  }, [trimmedQuery, quickEntries, sections]);

  // Reset state & focus input when opened; clear query on close so next open starts fresh
  useEffect(() => {
    if (!open) {
      setRawQuery('');
      setActiveIndex(0);
      return;
    }
    setActiveIndex(0);
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // Clamp activeIndex when result count changes
  useEffect(() => {
    setActiveIndex((idx) => (flatItems.length === 0 ? 0 : Math.min(idx, flatItems.length - 1)));
  }, [flatItems.length]);

  const commitItem = useCallback(
    (item: SearchActionItem) => {
      item.onBeforeNavigate?.();
      onClose();
      setRawQuery('');
      navigate(item.to);
    },
    [navigate, onClose],
  );

  // Capture-phase keyboard handler for strict Escape & Arrow priority
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (flatItems.length > 0 ? (prev + 1) % flatItems.length : 0));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          flatItems.length > 0 ? (prev - 1 + flatItems.length) % flatItems.length : 0,
        );
        return;
      }
      if (e.key === 'Enter' && !e.isComposing) {
        const chosen = flatItems[activeIndex];
        if (chosen) {
          e.preventDefault();
          e.stopPropagation();
          commitItem(chosen);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, flatItems, activeIndex, commitItem]);

  // Keep keyboard-selected item visible inside scrollable results container
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>('[data-search-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, flatItems.length]);

  if (!open) return null;

  const renderIcon = (item: SearchActionItem) => {
    if (item.thumb) {
      return <img className="gsearch__thumb" src={item.thumb} alt="" loading="lazy" />;
    }
    switch (item.category) {
      case 'memory':
        return <Sparkles size={16} aria-hidden="true" />;
      case 'photo':
        return <ImageIcon size={16} aria-hidden="true" />;
      case 'place':
        return <MapPin size={16} aria-hidden="true" />;
      case 'tag':
        return <Hash size={16} aria-hidden="true" />;
      case 'year':
        return <Calendar size={16} aria-hidden="true" />;
      case 'lifeStage':
        return <Layers size={16} aria-hidden="true" />;
      case 'quick':
        if (item.key === 'quick-timeline') return <Clock size={16} aria-hidden="true" />;
        if (item.key === 'quick-places') return <MapPin size={16} aria-hidden="true" />;
        if (item.key === 'quick-memories') return <Film size={16} aria-hidden="true" />;
        if (item.key === 'quick-studio') return <Layers size={16} aria-hidden="true" />;
        return <Compass size={16} aria-hidden="true" />;
    }
  };

  let runningIndex = 0;

  return (
    <div
      className="gsearch-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="gsearch glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="全局记忆搜索"
        data-testid="global-search-modal"
      >
        <div className="gsearch__input-row">
          <Search size={18} className="gsearch__input-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="gsearch__input"
            value={rawQuery}
            onChange={(e) => {
              setRawQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="搜索记忆标题、摄影说明、地点、标签、年份或人生阶段…"
            aria-label="搜索本地记忆档案"
            data-testid="global-search-input"
            autoComplete="off"
            spellCheck={false}
          />
          {rawQuery && (
            <button
              type="button"
              className="icon-btn gsearch__clear"
              aria-label="清空搜索词"
              onClick={() => {
                setRawQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            className="gsearch__esc-btn"
            aria-label="关闭搜索面板"
            onClick={onClose}
          >
            Esc
          </button>
        </div>

        <div className="gsearch__body" ref={listRef} role="listbox" aria-label="搜索结果">
          {!trimmedQuery ? (
            <div className="gsearch__section">
              <div className="gsearch__section-head">
                <span>直达记忆空间</span>
                <span className="gsearch__hint">试试输入地点、年份、标签或「里程碑」</span>
              </div>
              {quickEntries.map((item, idx) => {
                const active = idx === activeIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-search-active={active ? 'true' : undefined}
                    data-testid={`search-item-${item.key}`}
                    className={`gsearch__item ${active ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => commitItem(item)}
                  >
                    <span className="gsearch__icon-box">{renderIcon(item)}</span>
                    <span className="gsearch__text">
                      <span className="gsearch__title">{item.title}</span>
                      {item.subtitle && <span className="gsearch__sub">{item.subtitle}</span>}
                    </span>
                    <ArrowRight size={14} className="gsearch__arrow" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ) : isError ? (
            <div className="gsearch__state" role="alert">
              <p>本地搜索暂时遇到问题，请重试。</p>
              <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
                重新搜索
              </button>
            </div>
          ) : isFetching && !data ? (
            <div className="gsearch__state" role="status" aria-live="polite">
              <p>正在本地档案中检索「{trimmedQuery}」…</p>
            </div>
          ) : sections.length === 0 ? (
            <div className="gsearch__state" data-testid="global-search-empty">
              <p>未在本地档案中找到与「{trimmedQuery}」相关的记忆或作品。</p>
              <span className="gsearch__state-sub">
                可尝试缩短关键词、改用年份（如 2025）、地点名称或摄影标签。
              </span>
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.id} className="gsearch__section" data-search-group={section.id}>
                <div className="gsearch__section-head">
                  <span>{section.label}</span>
                  <span className="gsearch__count">{section.items.length}</span>
                </div>
                {section.items.map((item) => {
                  const idx = runningIndex++;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-search-active={active ? 'true' : undefined}
                      data-search-category={item.category}
                      className={`gsearch__item ${active ? 'is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => commitItem(item)}
                    >
                      <span className={`gsearch__icon-box ${item.thumb ? 'has-thumb' : ''}`}>
                        {renderIcon(item)}
                      </span>
                      <span className="gsearch__text">
                        <span className="gsearch__title">
                          {item.isMilestone && (
                            <Star size={12} className="gsearch__milestone" aria-label="里程碑" />
                          )}
                          <span>{item.title}</span>
                        </span>
                        {item.subtitle && <span className="gsearch__sub">{item.subtitle}</span>}
                        {item.meta && <span className="gsearch__meta">{item.meta}</span>}
                      </span>
                      <ArrowRight size={14} className="gsearch__arrow" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="gsearch__foot">
          <span className="gsearch__privacy">
            {DATA_MODE === 'api' ? '本地私人档案搜索 · 数据仅留在当前设备' : '本地离线示意档案搜索'}
          </span>
          <span className="gsearch__keys" aria-hidden="true">
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 打开 · <kbd>Esc</kbd> 关闭
          </span>
        </div>
      </div>
    </div>
  );
}
