import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { RotateCcw } from 'lucide-react';
import type { CinemaConfigDTO, CinemaThemeId } from '../../shared/types';
import { CinemaCurationDrawer } from '../components/cinema/CinemaCurationDrawer';
import { CinemaPlayer } from '../components/cinema/CinemaPlayer';
import { ambientEngine } from '../ambient/ambientEngine';
import { DATA_MODE } from '../data/archiveClient';
import { useAuthMe, useCinemaFilm } from '../data/queries';
import { expectsShared, land } from '../motion/shared';
import { navStore, type NavOrigin } from '../state/navStore';
import { ui } from '../state/ui';

interface PlayLocationState {
  from?: NavOrigin;
  returnPath?: string;
  autoplay?: boolean;
}

function resolveExitLabel(from: NavOrigin, returnPath: string): string {
  if (returnPath.startsWith('/memory/')) return '返回详情';
  switch (from) {
    case 'home':
      return '返回首页';
    case 'timeline':
      return '返回时光';
    case 'places':
      return '返回足迹';
    case 'explore':
      return '返回探索';
    case 'memories':
      return '亮灯返场';
    default:
      return '退出放映';
  }
}

export function MemoryCinemaPlayPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const state = (location.state as PlayLocationState | null) ?? null;
  const presetParam = searchParams.get('preset') || undefined;
  const themeParam = searchParams.get('theme') as CinemaThemeId | null;

  const { data: authMe } = useAuthMe();
  const canCurate =
    DATA_MODE === 'api' && Boolean(authMe?.authenticated && authMe.role === 'owner');

  const { data: film, isLoading, isError, refetch } = useCinemaFilm(id, presetParam);
  const [themeOverride, setThemeOverride] = useState<CinemaThemeId | null>(
    themeParam === 'urban_light' || themeParam === 'into_nature' || themeParam === 'everyday_moments'
      ? themeParam
      : null,
  );
  const [curateOpen, setCurateOpen] = useState(false);
  const stageLandingRef = useRef<HTMLDivElement>(null);

  // Continuous photographic handoff when entering playback from the Screening Room
  const filmSlug = film?.event.slug || film?.event.id;
  useLayoutEffect(() => {
    if (!filmSlug) return;
    const sharedKey = `cinema-stage-${filmSlug}`;
    if (expectsShared(sharedKey) && stageLandingRef.current) {
      land(sharedKey, stageLandingRef.current, { radius: 0 });
    }
  }, [filmSlug]);

  // Record return path in navStore if passed via router state; fallback cleanly to persisted store
  useEffect(() => {
    if (state?.returnPath && state?.from) {
      navStore.setCinemaReturn(state.returnPath, state.from);
    }
  }, [state?.returnPath, state?.from]);

  // Hide global TopNav & MobileNav during immersive cinema playback
  useEffect(() => {
    ui.setCinemaActive(true);
    ui.setNavSection('memories');
    return () => {
      ui.setCinemaActive(false);
    };
  }, []);

  const effectiveReturn = useMemo(() => {
    if (state?.returnPath && state?.from) {
      return { path: state.returnPath, from: state.from };
    }
    const stored = navStore.get();
    return {
      path: stored.cinemaReturnPath || '/memories',
      from: stored.cinemaReturnFrom || 'memories',
    };
  }, [state?.returnPath, state?.from]);

  const effectiveConfig: CinemaConfigDTO | null = useMemo(() => {
    if (!film) return null;
    if (!themeOverride) return film.activeConfig;
    return {
      ...film.activeConfig,
      theme: themeOverride,
    };
  }, [film, themeOverride]);

  if (isLoading && !film) {
    return (
      <div className="detail-missing page">
        <p style={{ color: 'rgba(255,255,255,0.72)' }}>正在准备回忆影片…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="detail-missing page">
        <h1>回忆影片加载失败</h1>
        <p>暂时无法连接本地档案服务，请检查服务后重试。</p>
        <button type="button" className="btn btn--ghost" onClick={() => refetch()}>
          <RotateCcw size={14} />
          <span>重新加载</span>
        </button>
      </div>
    );
  }

  if (!film || !effectiveConfig) {
    return (
      <div className="detail-missing page">
        <h1>未找到该回忆影片</h1>
        <p>该记忆事件可能不存在或当前无权访问。</p>
        <Link to="/memories" className="btn btn--ghost">
          返回回忆放映厅
        </Link>
      </div>
    );
  }

  const handleExit = () => {
    ambientEngine.clearSource('cinema-playback');
    ui.setCinemaActive(false);
    navigate(effectiveReturn.path, {
      state:
        effectiveReturn.path.startsWith('/memory/')
          ? { from: navStore.get().from === 'direct' ? 'memories' : navStore.get().from }
          : undefined,
    });
  };

  const handleOpenDetail = () => {
    ambientEngine.clearSource('cinema-playback');
    ui.setCinemaActive(false);
    navStore.setFrom('memories');
    navigate(`/memory/${encodeURIComponent(film.event.slug || film.event.id)}`, {
      state: { from: 'memories' },
    });
  };

  const handleBackToList = () => {
    ambientEngine.clearSource('cinema-playback');
    ui.setCinemaActive(false);
    navigate('/memories');
  };

  return (
    <div ref={stageLandingRef} style={{ position: 'fixed', inset: 0, zIndex: 95 }}>
      <CinemaPlayer
        event={film.event}
        assets={film.assets}
        config={effectiveConfig}
        tracks={film.tracks}
        autoStart={Boolean(state?.autoplay)}
        canCurate={canCurate}
        exitLabel={resolveExitLabel(effectiveReturn.from, effectiveReturn.path)}
        onThemePreviewChange={(nextTheme) => {
          setThemeOverride(nextTheme);
          if (effectiveReturn.from === 'memories' && filmSlug) {
            const current = navStore.get().memories;
            navStore.patchMemories({
              selectedSlug: filmSlug,
              themeOverrides: { ...current.themeOverrides, [filmSlug]: nextTheme },
            });
          }
        }}
        onOpenCuration={() => setCurateOpen(true)}
        onExit={handleExit}
        onOpenDetail={handleOpenDetail}
        onBackToList={handleBackToList}
      />

      {canCurate && (
        <CinemaCurationDrawer
          open={curateOpen}
          onClose={() => setCurateOpen(false)}
          event={film.event}
          assets={film.assets}
          activeConfig={effectiveConfig}
          configs={film.configs}
          tracks={film.tracks}
          onPresetSelected={(nextPresetKey) => {
            setThemeOverride(null);
            const nextParams = new URLSearchParams(searchParams);
            if (nextPresetKey === 'default') nextParams.delete('preset');
            else nextParams.set('preset', nextPresetKey);
            nextParams.delete('theme');
            setSearchParams(nextParams, { replace: true });
          }}
        />
      )}
    </div>
  );
}
