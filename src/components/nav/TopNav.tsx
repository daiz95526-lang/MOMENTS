import { Component, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Clock, Compass, Film, Home, LogOut, MapPin, Plus, Search, X } from 'lucide-react';
import { comingSoon, useUI } from '../../state/ui';
import { useAuthMe, useLogout } from '../../data/queries';
import { DATA_MODE } from '../../data/archiveClient';
import { AmbientControlPopover } from '../ambient/AmbientControlPopover';
import { RenderQualityPopover } from '../quality/RenderQualityPopover';
import { recoverableLazy } from '../../utils/recoverableLazy';
import { prefetchRoutePath, routeLoaders } from '../../navigation/routePrefetch';
import { isRouteTransitioning, subscribeRouteTransition } from '../../net/loadScheduler';
import './TopNav.css';

const GlobalSearchModal = recoverableLazy(routeLoaders.search);

class SearchModalErrorBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { hasError: boolean; retryNonce: number }
> {
  state = { hasError: false, retryNonce: 0 };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="private-gate"
          role="alert"
          data-testid="search-modal-error-boundary"
          style={{ position: 'fixed', inset: 0, zIndex: 1200 }}
        >
          <div className="private-gate__card glass-strong" style={{ textAlign: 'center' }}>
            <h2 className="private-gate__title">搜索模块加载中断</h2>
            <p className="private-gate__desc">请重试加载或稍后再试。</p>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  GlobalSearchModal.reset();
                  this.setState((s) => ({ hasError: false, retryNonce: s.retryNonce + 1 }));
                }}
              >
                重试加载
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  GlobalSearchModal.reset();
                  this.setState({ hasError: false });
                  this.props.onClose();
                }}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <div key={this.state.retryNonce}>{this.props.children}</div>;
  }
}

interface NavItem {
  id: 'home' | 'explore' | 'timeline' | 'places' | 'memories';
  label: string;
  to?: string;
  icon: typeof Home;
  available: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: '首页', to: '/', icon: Home, available: true },
  { id: 'explore', label: '探索', to: '/explore', icon: Search, available: true },
  { id: 'timeline', label: '时光', to: '/timeline', icon: Clock, available: true },
  { id: 'places', label: '足迹', to: '/places', icon: MapPin, available: true },
  { id: 'memories', label: '回忆', to: '/memories', icon: Film, available: true },
];

export function TopNav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const viewerOpen = useUI((s) => s.viewerOpen);
  const cinemaActive = useUI((s) => s.cinemaActive);
  const navSection = useUI((s) => s.navSection);
  const navLuma = useUI((s) => s.navLuma);
  const [profileOpen, setProfileOpen] = useState(false);
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const routeLoading = useSyncExternalStore(subscribeRouteTransition, isRouteTransitioning);

  const inStudio = pathname.startsWith('/studio');
  const navHidden = viewerOpen || cinemaActive || inStudio;

  // Close transient popovers on route change to avoid stale overlays
  useEffect(() => {
    setProfileOpen(false);
    setAmbientOpen(false);
    setQualityOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  // Global Ctrl+K / Cmd+K shortcut for Local Memory Search (guarded against inputs, cinema, viewer)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key.toLowerCase() !== 'k') return;
      if (cinemaActive || viewerOpen) return;
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditable && !searchOpen) return;
      e.preventDefault();
      setProfileOpen(false);
      setAmbientOpen(false);
      setQualityOpen(false);
      setSearchOpen((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cinemaActive, viewerOpen, searchOpen]);

  const { data: auth } = useAuthMe();
  const logoutMutation = useLogout();

  const activeId: NavItem['id'] =
    pathname === '/'
      ? 'home'
      : pathname.startsWith('/explore')
        ? 'explore'
        : pathname.startsWith('/timeline')
          ? 'timeline'
          : pathname.startsWith('/places')
            ? 'places'
            : pathname.startsWith('/memories')
              ? 'memories'
              : pathname.startsWith('/memory/')
                ? navSection ?? 'explore'
                : 'home';

  const pillRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  const measure = () => {
    const pill = pillRef.current;
    const el = itemRefs.current[activeId];
    if (!pill || !el) return;
    const pr = pill.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    setIndicator({ x: er.left - pr.left, w: er.width, ready: true });
  };

  useLayoutEffect(() => {
    measure();
    document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeId]);

  useEffect(() => {
    if (!profileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setProfileOpen(false);
      }
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.topnav__profile-wrap')) setProfileOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [profileOpen]);

  const avatarMedia = auth?.avatarUrl ?? undefined;
  const adaptiveBg = `rgba(20, 23, 30, ${Math.min(0.68, Math.max(0.32, 0.28 + navLuma * 0.52)).toFixed(2)})`;

  return (
    <>
      {routeLoading && <div className="topnav__progress" aria-hidden="true" />}
      <header
        className={`topnav ${navHidden ? 'topnav--hidden' : ''}`}
        style={{ '--nav-adaptive-bg': adaptiveBg } as React.CSSProperties}
        aria-hidden={navHidden || undefined}
        inert={navHidden || undefined}
      >
        {/* Left: Brand */}
        <Link to="/" className="topnav__brand" aria-label="MOMENTS. 此刻 首页">
          <span className="topnav__brand-en">MOMENTS.</span>
          <span className="topnav__brand-zh">此刻</span>
        </Link>

        {/* Center: Floating translucent capsule */}
        <nav className="topnav__capsule" aria-label="主导航" ref={pillRef}>
          {indicator.ready && (
            <span
              className="topnav__indicator"
              aria-hidden="true"
              style={{
                width: `${indicator.w}px`,
                transform: `translate3d(${indicator.x}px, 0, 0)`,
              }}
            />
          )}
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            if (item.available && item.to) {
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  ref={(el) => {
                    itemRefs.current[item.id] = el;
                  }}
                  className={`topnav__item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onMouseEnter={() => prefetchRoutePath(item.to!)}
                  onFocus={() => prefetchRoutePath(item.to!)}
                  onPointerDown={() => prefetchRoutePath(item.to!)}
                >
                  <Icon size={15} strokeWidth={active ? 2.1 : 1.75} aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            }
            return (
              <button
                key={item.id}
                type="button"
                ref={(el) => {
                  itemRefs.current[item.id] = el;
                }}
                className="topnav__item is-upcoming"
                aria-disabled="true"
                title={`${item.label} · 即将开放`}
                onClick={() => comingSoon(item.label)}
              >
                <Icon size={15} strokeWidth={1.65} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Utility actions */}
        <div className="topnav__actions">
          <RenderQualityPopover
            open={qualityOpen}
            onOpenChange={(next) => {
              setQualityOpen(next);
              if (next) {
                setAmbientOpen(false);
                setProfileOpen(false);
                setSearchOpen(false);
              }
            }}
          />
          <AmbientControlPopover
            open={ambientOpen}
            onOpenChange={(next) => {
              setAmbientOpen(next);
              if (next) {
                setQualityOpen(false);
                setProfileOpen(false);
                setSearchOpen(false);
              }
            }}
          />
          <button
            ref={searchTriggerRef}
            type="button"
            className="icon-btn topnav__circle"
            aria-label="全局搜索记忆 (Ctrl+K)"
            title="全局搜索记忆 (Ctrl+K)"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            data-testid="global-search-trigger"
            onClick={() => {
              setProfileOpen(false);
              setAmbientOpen(false);
              setQualityOpen(false);
              setSearchOpen(true);
            }}
          >
            <Search size={16} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="icon-btn topnav__circle"
            aria-label={DATA_MODE === 'api' && auth?.authenticated ? '导入照片或进入 Studio' : '档案管理（需连接本地服务）'}
            title={DATA_MODE === 'api' && auth?.authenticated ? '打开 MOMENTS Studio 导入照片' : '档案导入与添加 · 需连接本地服务'}
            onClick={() => {
              if (DATA_MODE === 'api' && auth?.authenticated) {
                navigate('/studio?action=import');
              } else {
                comingSoon('档案导入与添加');
              }
            }}
          >
            <Plus size={17} strokeWidth={1.75} />
          </button>
          <div className="topnav__profile-wrap">
            <button
              type="button"
              className="topnav__avatar"
              aria-label="个人记忆空间信息"
              aria-expanded={profileOpen}
              onClick={() => {
                setProfileOpen((v) => {
                  const next = !v;
                  if (next) {
                    setAmbientOpen(false);
                    setQualityOpen(false);
                    setSearchOpen(false);
                  }
                  return next;
                });
              }}
            >
              {avatarMedia ? <img src={avatarMedia} alt="" /> : <Compass size={16} />}
            </button>

            {profileOpen && (
              <div className="topnav__popover glass-strong" role="dialog" aria-label="关于 MOMENTS. 此刻">
                <div className="topnav__popover-head">
                  <div>
                    <div className="topnav__popover-title">MOMENTS. 此刻</div>
                    <div className="topnav__popover-sub">
                      {DATA_MODE === 'api'
                        ? auth?.accessMode === 'private_only'
                          ? '私人档案空间 · 已连接本地服务'
                          : '精选公开模式 · 已连接本地服务'
                        : '示意体验模式 · 离线演示档案'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn topnav__popover-close"
                    aria-label="关闭"
                    onClick={() => setProfileOpen(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
                <p className="topnav__popover-note">
                  {DATA_MODE === 'api' ? (
                    '当前由本地 SQLite 与受控媒体服务提供数据，原件与派生资源严格隔离。'
                  ) : (
                    <>
                      当前展示为许可明确的示意影像档案，用于验证首页滚动叙事、空间探索、View Morph 及全屏查看器交互。{' '}
                      <a
                        href="/credits.html"
                        style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '3px' }}
                      >
                        素材许可与署名
                      </a>
                    </>
                  )}
                </p>
                <div className="topnav__popover-meta">
                  <span>档案管理 Studio</span>
                  {DATA_MODE === 'api' && auth?.authenticated ? (
                    <span className="soon-badge" style={{ color: '#f2c38f', borderColor: 'rgba(242,195,143,0.35)' }}>
                      已就绪
                    </span>
                  ) : (
                    <span className="soon-badge">本地档案可用</span>
                  )}
                </div>
                <div className="topnav__popover-foot" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {DATA_MODE === 'api' && auth?.authenticated && (
                    <button
                      type="button"
                      className="btn btn--primary topnav__popover-btn"
                      onClick={() => {
                        setProfileOpen(false);
                        navigate('/studio');
                      }}
                    >
                      打开 MOMENTS Studio
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost topnav__popover-btn"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/explore');
                    }}
                  >
                    前往探索空间
                  </button>
                  {DATA_MODE === 'api' && auth?.authenticated && (
                    <button
                      type="button"
                      className="btn btn--ghost topnav__popover-btn"
                      disabled={logoutMutation.isPending}
                      onClick={async () => {
                        setProfileOpen(false);
                        await logoutMutation.mutateAsync();
                        navigate('/');
                      }}
                    >
                      <LogOut size={14} />
                      <span>退出私人空间</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {searchOpen && (
        <SearchModalErrorBoundary
          onClose={() => {
            setSearchOpen(false);
            requestAnimationFrame(() => searchTriggerRef.current?.focus());
          }}
        >
          <Suspense fallback={null}>
            <GlobalSearchModal
              open={searchOpen}
              onClose={() => {
                setSearchOpen(false);
                requestAnimationFrame(() => searchTriggerRef.current?.focus());
              }}
            />
          </Suspense>
        </SearchModalErrorBoundary>
      )}

      {/* Mobile bottom capsule navigation */}
      <nav
        className={`mobilenav ${navHidden ? 'mobilenav--hidden' : ''}`}
        aria-label="移动端主导航"
        aria-hidden={navHidden || undefined}
        inert={navHidden || undefined}
      >
        <div className="mobilenav__capsule glass-strong">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeId;
            if (item.available && item.to) {
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  className={`mobilenav__item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={18} strokeWidth={active ? 2.1 : 1.7} />
                  <span>{item.label}</span>
                </Link>
              );
            }
            return (
              <button
                key={item.id}
                type="button"
                className="mobilenav__item is-upcoming"
                aria-disabled="true"
                onClick={() => comingSoon(item.label)}
              >
                <Icon size={18} strokeWidth={1.65} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
