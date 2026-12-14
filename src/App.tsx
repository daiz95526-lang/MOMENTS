import {
  Component,
  Suspense,
  useEffect,
  useLayoutEffect,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { TopNav } from './components/nav/TopNav';
import { Toast } from './components/Toast';
import { GlobalAmbientStage } from './components/ambient/GlobalAmbientStage';
import { PrivateAccessGate } from './components/auth/PrivateAccessGate';
import { HomePage } from './pages/HomePage';
import { archiveRepository, DATA_MODE } from './data/archiveClient';
import { queryClient, queryKeys, useAuthMe } from './data/queries';
import { sessionLifecycle, useSessionLifecycle } from './auth/sessionLifecycle';
import { runRouteCleanups } from './motion/routeCleanup';
import { navStore } from './state/navStore';
import { ui } from './state/ui';
import { recoverableLazy, resetFailedLazyComponents } from './utils/recoverableLazy';
import { notifyRouteChanged } from './net/loadScheduler';
import { routeLoaders, scheduleIdleRoutePrefetch } from './navigation/routePrefetch';
import './components/AmbientBackdrop.css';

const ExplorePage = recoverableLazy(routeLoaders.explore);
const TimelinePage = recoverableLazy(routeLoaders.timeline);
const PlacesPage = recoverableLazy(routeLoaders.places);
const MemoriesPage = recoverableLazy(routeLoaders.memories);
const MemoryCinemaPlayPage = recoverableLazy(routeLoaders.cinema);
const MemoryDetailPage = recoverableLazy(routeLoaders.detail);
const StudioPage = recoverableLazy(routeLoaders.studio);

interface RouteErrorBoundaryProps {
  resetKey: string;
  onGoHome: () => void;
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  retryNonce: number;
}

class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { hasError: false, retryNonce: 0 };

  static getDerivedStateFromError(): Partial<RouteErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Ensure overlays/inert state are released if a route throws mid-transition
    runRouteCleanups();
    notifyRouteChanged();
    ui.setViewerOpen(false);
    ui.setCinemaActive(false);
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      resetFailedLazyComponents();
      this.setState({ hasError: false });
    }
  }

  private handleRetry = () => {
    resetFailedLazyComponents();
    this.setState((s) => ({ hasError: false, retryNonce: s.retryNonce + 1 }));
  };

  private handleGoHome = () => {
    resetFailedLazyComponents();
    this.setState({ hasError: false });
    this.props.onGoHome();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="private-gate" role="alert" data-testid="route-error-boundary">
          <div className="private-gate__card glass-strong" style={{ textAlign: 'center' }}>
            <h1 className="private-gate__title">页面加载遇到短暂中断</h1>
            <p className="private-gate__desc">
              模块资源未能及时完成切换，可点击下方按钮重新载入当前视图。
            </p>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn--primary"
                onClick={this.handleRetry}
              >
                重试加载
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={this.handleGoHome}
              >
                返回首页
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <div key={this.state.retryNonce}>{this.props.children}</div>;
  }
}

function RouteLoadingFallback({ label }: { label: string }) {
  return (
    <div className="private-gate" role="status" aria-live="polite">
      <div className="private-gate__card glass-strong" style={{ textAlign: 'center' }}>
        <p className="private-gate__desc" style={{ marginBottom: 0 }}>
          {label}
        </p>
      </div>
    </div>
  );
}

function RouteDocumentSync() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    // Tear down any imperative body-mounted viewer/flight overlays on SPA route changes
    // so Browser Back/Forward can never leave PhotoSwipe covering the screen or TopNav inert.
    runRouteCleanups();
    notifyRouteChanged();
    ui.setViewerOpen(false);
    if (!pathname.startsWith('/memories/play/')) {
      ui.setCinemaActive(false);
    }
  }, [pathname]);

  useEffect(() => {
    const title =
      pathname === '/'
        ? 'MOMENTS. 此刻'
        : pathname.startsWith('/explore')
          ? '探索 · 摄影艺术馆 — MOMENTS. 此刻'
          : pathname.startsWith('/timeline')
            ? '时光 · 人生时间图谱 — MOMENTS. 此刻'
            : pathname.startsWith('/places')
              ? '足迹 · 三维地理空间 — MOMENTS. 此刻'
              : pathname.startsWith('/memories/play/')
                ? '回忆放映 — MOMENTS. 此刻'
                : pathname.startsWith('/memories')
                  ? '回忆 · 私人放映厅 — MOMENTS. 此刻'
                  : pathname.startsWith('/memory/')
                    ? '记忆详情 — MOMENTS. 此刻'
                    : pathname.startsWith('/studio')
                      ? 'MOMENTS Studio — 档案工作空间'
                      : 'MOMENTS. 此刻';
    document.title = title;
  }, [pathname]);
  return null;
}

function RoutedContent() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <main id="main-content">
      <RouteErrorBoundary resetKey={pathname} onGoHome={() => navigate('/')}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route
            path="/explore"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在进入探索摄影艺术馆…" />}>
                <ExplorePage />
              </Suspense>
            }
          />
          <Route
            path="/timeline"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在展开人生时光长卷…" />}>
                <TimelinePage />
              </Suspense>
            }
          />
          <Route
            path="/places"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在加载三维地球足迹…" />}>
                <PlacesPage />
              </Suspense>
            }
          />
          <Route
            path="/memories"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在进入私人放映厅…" />}>
                <MemoriesPage />
              </Suspense>
            }
          />
          <Route
            path="/memories/play/:id"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在准备回忆影片放映…" />}>
                <MemoryCinemaPlayPage />
              </Suspense>
            }
          />
          <Route
            path="/memory/:id"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在打开记忆详情…" />}>
                <MemoryDetailPage />
              </Suspense>
            }
          />
          <Route
            path="/studio"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在打开 MOMENTS Studio 档案工作空间…" />}>
                <StudioPage />
              </Suspense>
            }
          />
          <Route
            path="/studio/:section"
            element={
              <Suspense fallback={<RouteLoadingFallback label="正在打开 MOMENTS Studio 档案工作空间…" />}>
                <StudioPage />
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </RouteErrorBoundary>
    </main>
  );
}

function AppShell() {
  const { data: auth, isLoading, isError, refetch } = useAuthMe();
  const { shellGeneration, transitioning, shieldState } = useSessionLifecycle();

  useEffect(() => {
    return sessionLifecycle.install({
      queryClient,
      authMeQueryKey: queryKeys.authMe,
      fetchAuthMe: () => archiveRepository.getAuthMe(),
      isApiMode: DATA_MODE === 'api',
    });
  }, []);

  // Synchronize DOM privacy shield strictly AFTER React commits the verified view or login gate
  useLayoutEffect(() => {
    if (DATA_MODE !== 'api') return;
    sessionLifecycle.syncDomShieldAfterCommit();
  }, [shieldState, transitioning, shellGeneration, auth?.authenticated, auth?.accessMode]);

  useEffect(() => {
    if (DATA_MODE !== 'api') {
      navStore.unlockPersist();
      return;
    }
    if (!transitioning && auth && (auth.authenticated || auth.accessMode === 'curated_public')) {
      navStore.unlockPersist();
    }
  }, [transitioning, auth]);

  useEffect(() => {
    if (DATA_MODE === 'api') {
      if (transitioning || isLoading || !auth) return;
      if (auth.accessMode === 'private_only' && !auth.authenticated) return;
    }
    scheduleIdleRoutePrefetch();
  }, [transitioning, isLoading, auth]);

  if (DATA_MODE === 'api') {
    if (transitioning || isLoading) {
      return (
        <div className="private-gate" role="status" aria-live="polite" data-testid="session-sync-mask">
          <div className="private-gate__card glass-strong" style={{ textAlign: 'center' }}>
            <div className="private-gate__brand" style={{ justifyContent: 'center' }}>
              <span className="private-gate__brand-en">MOMENTS.</span>
              <span className="private-gate__brand-zh">此刻</span>
            </div>
            <p className="private-gate__desc" style={{ marginBottom: 0 }}>
              {transitioning ? '正在同步会话状态…' : '正在连接本地记忆空间…'}
            </p>
          </div>
        </div>
      );
    }

    if (isError || !auth) {
      return (
        <div className="private-gate" role="alert">
          <div className="private-gate__card glass-strong" style={{ textAlign: 'center' }}>
            <h1 className="private-gate__title">暂时无法连接到记忆档案服务</h1>
            <p className="private-gate__desc">
              请确认本地后端服务已启动（默认端口 3001），随后重试连接。
            </p>
            <button type="button" className="btn btn--primary" onClick={() => refetch()}>
              重新连接
            </button>
          </div>
        </div>
      );
    }

    // Constraint B: In private_only mode, unauthenticated visitors see ONLY the private access gate.
    // Sample mode is NEVER used as a fallback.
    if (auth.accessMode === 'private_only' && !auth.authenticated) {
      return <PrivateAccessGate auth={auth} />;
    }
  }

  return (
    <BrowserRouter key={shellGeneration}>
      <RouteDocumentSync />
      <GlobalAmbientStage />
      <TopNav />
      <RoutedContent />
      <Toast />
    </BrowserRouter>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppShell />
    </QueryClientProvider>
  );
}
