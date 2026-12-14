import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Music2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatCinemaDuration } from '../../../shared/cinema';
import { formatByteSize } from '../../../shared/format';
import { useUpdateCinemaAudio, useUploadCinemaAudio } from '../../data/queries';
import {
  useRestoreThemeFallbackAudio,
  useStudioAudioLibrary,
} from '../../data/studioClient';
import { analyzeAudioFileOffline } from '../cinema/audioAnalyzer';
import type { CinemaThemeId, StudioAudioTrackItemDTO } from '../../../shared/types';

interface StudioAudioWorkspaceProps {
  onRequestDeleteAudio?: (trackId: string) => void;
  onNotify: (msg: string) => void;
}

const THEME_LABELS: Record<CinemaThemeId, string> = {
  urban_light: '城市光影 · City Lights',
  into_nature: '山野之间 · Beyond the Mountains',
  everyday_moments: '如常岁月 · The Days We Keep',
};

export function StudioAudioWorkspace({
  onRequestDeleteAudio,
  onNotify,
}: StudioAudioWorkspaceProps) {
  const { data: library, isLoading } = useStudioAudioLibrary(true);
  const uploadAudio = useUploadCinemaAudio();
  const updateAudio = useUpdateCinemaAudio();
  const restoreFallback = useRestoreThemeFallbackAudio();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [uploadTargetTheme, setUploadTargetTheme] = useState<CinemaThemeId | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const [playingTrack, setPlayingTrack] = useState<StudioAudioTrackItemDTO | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audioRef.current = audio;

    const onTime = () => setCurrentTimeSec(audio.currentTime || 0);
    const onMeta = () => setDurationSec(Number.isFinite(audio.duration) ? audio.duration : 0);
    const onEnded = () => setIsPlaying(false);
    const onPause = () => setIsPlaying(false);
    const onPlay = () => setIsPlaying(true);

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('play', onPlay);
      audio.src = '';
    };
  }, []);

  const handleTogglePlay = async (track: StudioAudioTrackItemDTO) => {
    const audio = audioRef.current;
    if (!audio) return;

    if (playingTrack?.id === track.id) {
      if (isPlaying) {
        audio.pause();
      } else {
        try {
          await audio.play();
        } catch {
          onNotify('音频播放被浏览器阻止，请再次点击试听');
        }
      }
      return;
    }

    audio.pause();
    audio.src = track.src;
    audio.currentTime = 0;
    setPlayingTrack(track);
    setCurrentTimeSec(0);
    setDurationSec(track.durationMs ? track.durationMs / 1000 : 0);
    try {
      await audio.play();
    } catch {
      onNotify('无法启动音频试听，请检查本地音频文件');
    }
  };

  const handleSeek = (nextSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = nextSec;
    setCurrentTimeSec(nextSec);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setAnalyzing(true);
    try {
      const analysis = await analyzeAudioFileOffline(file);
      const created = await uploadAudio.mutateAsync({
        file,
        boundTheme: uploadTargetTheme,
        durationMs: analysis?.durationMs ?? null,
        analysis: analysis
          ? {
              bpm: analysis.bpm,
              beatMarkersMs: analysis.beatMarkersMs,
              accentMarkersMs: analysis.accentMarkersMs,
              energyPeaksMs: analysis.energyPeaksMs,
              recommendedSegmentStartMs: analysis.recommendedSegmentStartMs,
            }
          : null,
      });
      onNotify(
        uploadTargetTheme
          ? `已导入「${created.title}」并绑定至 ${THEME_LABELS[uploadTargetTheme]}`
          : `已导入本地配乐「${created.title}」`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入音频失败');
    } finally {
      setAnalyzing(false);
      setUploadTargetTheme(null);
    }
  };

  const busy = uploadAudio.isPending || updateAudio.isPending || restoreFallback.isPending || analyzing;

  const renderTrackCard = (track: StudioAudioTrackItemDTO) => {
    const active = playingTrack?.id === track.id;
    const fmt = track.mimeType.split('/')[1]?.toUpperCase() || 'AUDIO';
    return (
      <div
        key={track.id}
        className={`st-audio-row ${active ? 'is-playing' : ''}`}
        data-testid={`studio-audio-track-${track.id}`}
      >
        <button
          type="button"
          className="st-audio-play-btn"
          aria-label={active && isPlaying ? `暂停 ${track.title}` : `试听 ${track.title}`}
          onClick={() => void handleTogglePlay(track)}
        >
          {active && isPlaying ? <Pause size={15} /> : <Play size={15} />}
        </button>

        <div className="st-audio-row__main">
          <div className="st-audio-row__title-line">
            <strong>{track.title}</strong>
            <span className="st-pill-subtle">{track.source === 'custom' ? '正式配乐' : '内置备用'}</span>
            {track.boundTheme && (
              <span className="st-badge st-badge--accent">
                {THEME_LABELS[track.boundTheme]}
              </span>
            )}
          </div>
          <div className="st-audio-row__meta">
            <span>{track.artist}</span>
            <span>· {fmt}</span>
            {track.durationMs && <span>· {formatCinemaDuration(track.durationMs)}</span>}
            {track.byteSize !== null && <span>· {formatByteSize(track.byteSize)}</span>}
            {track.sha256 && (
              <span className="st-mono" title={track.sha256}>
                · SHA {track.sha256.slice(0, 8)}
              </span>
            )}
          </div>
          <div className="st-audio-row__analysis">
            <Activity size={12} />
            {track.analyzed || track.bpm ? (
              <span>
                离线节拍辅助参考：{track.bpm ? `${Math.round(track.bpm)} BPM` : '未测速'}
                {track.beatMarkersMs?.length ? ` · ${track.beatMarkersMs.length} 节拍点` : ''}
                {track.accentMarkersMs?.length ? ` · ${track.accentMarkersMs.length} 强拍` : ''}
                {track.energyPeaksMs?.length ? ` · ${track.energyPeaksMs.length} 能量峰` : ''}
              </span>
            ) : (
              <span>暂无离线节拍数据（按原样自然播放，不强行重编）</span>
            )}
          </div>
          {track.usedByMemories.length > 0 && (
            <div className="st-audio-row__usage">
              <span className="st-muted">当前使用：</span>
              {track.usedByMemories.map((u) => (
                <span key={u.memoryId} className="st-pill-tiny">
                  {u.title}（{u.usage === 'explicit' ? '指定' : '主题默认'}）
                </span>
              ))}
            </div>
          )}
        </div>

        {track.source === 'custom' && (
          <div className="st-audio-row__actions">
            <select
              aria-label={`绑定 ${track.title} 到影片主题`}
              value={track.boundTheme ?? ''}
              disabled={busy}
              data-testid={`studio-audio-bind-${track.id}`}
              onChange={async (e) => {
                const next = (e.target.value || null) as CinemaThemeId | null;
                await updateAudio.mutateAsync({
                  trackId: track.id,
                  patch: { boundTheme: next },
                });
                onNotify(
                  next
                    ? `已将「${track.title}」绑定至 ${THEME_LABELS[next]}`
                    : `已解除「${track.title}」的主题绑定`,
                );
              }}
            >
              <option value="">不绑定主题槽位</option>
              <option value="urban_light">绑定：城市光影</option>
              <option value="into_nature">绑定：山野之间</option>
              <option value="everyday_moments">绑定：如常岁月</option>
            </select>
            {onRequestDeleteAudio && (
              <button
                type="button"
                className="st-mini-btn st-mini-btn--warn"
                title="移入回收站（原音频文件保留在保险库，可随时恢复）"
                data-testid={`studio-audio-trash-${track.id}`}
                onClick={() => onRequestDeleteAudio(track.id)}
              >
                <Trash2 size={12} />
                <span>回收站</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="st-curation-page">
      <div className="st-curation-header">
        <div>
          <h2>私人音乐库</h2>
          <p className="st-muted">
            统一管理回忆影片专属配乐与内置备用音轨；所有音乐保存在本地保险库，本阶段不开放永久删除音频文件。
          </p>
        </div>
        <div className="st-curation-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/mpeg,audio/wav,.mp3,.wav,.ogg,.m4a,.aac,.flac"
            className="sr-only"
            data-testid="studio-audio-file-input"
            onChange={(e) => {
              void handleImportFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="st-btn st-btn--primary st-btn--sm"
            disabled={busy}
            data-testid="studio-audio-import-btn"
            onClick={() => {
              setUploadTargetTheme(null);
              fileInputRef.current?.click();
            }}
          >
            <Upload size={14} />
            <span>{analyzing ? '离线分析并导入中…' : '导入 MP3 / WAV'}</span>
          </button>
        </div>
      </div>

      {/* Persistent Audition Player Bar */}
      {playingTrack && (
        <div className="st-audio-player-bar" data-testid="studio-audio-player">
          <button
            type="button"
            className="st-audio-play-btn"
            aria-label={isPlaying ? '暂停试听' : '继续试听'}
            onClick={() => void handleTogglePlay(playingTrack)}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <div className="st-audio-player-bar__info">
            <strong>{playingTrack.title}</strong>
            <span className="st-muted">{playingTrack.artist}</span>
          </div>
          <div className="st-audio-player-bar__seek">
            <span className="st-mono st-muted">{formatCinemaDuration(currentTimeSec * 1000)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, durationSec)}
              step={0.2}
              value={Math.min(currentTimeSec, Math.max(1, durationSec))}
              aria-label="音乐试听进度"
              onChange={(e) => handleSeek(Number(e.target.value))}
            />
            <span className="st-mono st-muted">{formatCinemaDuration(durationSec * 1000)}</span>
          </div>
        </div>
      )}

      {isLoading || !library ? (
        <div className="st-empty-state">正在加载私人音乐库…</div>
      ) : (
        <>
          {/* 3 Theme Soundtrack Slots */}
          <section className="st-panel">
            <div className="st-panel__head">
              <h3>三种电影风格主题配乐绑定</h3>
              <p className="st-muted">
                保留当前正式主题配乐绑定关系；可随时替换新曲或恢复为内置备用音轨，离线节拍分析仅作辅助参考。
              </p>
            </div>
            <div className="st-audio-slot-grid">
              {library.themeSlots.map((slot) => (
                <div
                  key={slot.theme}
                  className="st-audio-slot-card"
                  data-testid={`studio-audio-slot-${slot.theme}`}
                >
                  <div className="st-audio-slot-card__top">
                    <strong>{slot.themeNameZh}</strong>
                    <span className="st-muted">{slot.slotTitle}</span>
                  </div>
                  <div className="st-audio-slot-card__status">
                    {slot.boundTrackTitle ? (
                      <>
                        <span className="st-status-pill is-imported">已绑定正式配乐</span>
                        <div className="st-audio-slot-card__track">{slot.boundTrackTitle}</div>
                      </>
                    ) : (
                      <>
                        <span className="st-status-pill">当前使用内置备用音轨</span>
                        <div className="st-audio-slot-card__track">{slot.fallbackTrackTitle}</div>
                      </>
                    )}
                  </div>
                  <div className="st-audio-slot-card__btns">
                    <button
                      type="button"
                      className="st-mini-btn st-mini-btn--accent"
                      disabled={busy}
                      onClick={() => {
                        setUploadTargetTheme(slot.theme);
                        fileInputRef.current?.click();
                      }}
                    >
                      <Upload size={12} />
                      <span>{slot.boundTrackId ? '导入替换' : '导入绑定'}</span>
                    </button>
                    {slot.boundTrackId && (
                      <button
                        type="button"
                        className="st-mini-btn"
                        disabled={busy}
                        data-testid={`studio-audio-restore-${slot.theme}`}
                        onClick={async () => {
                          await restoreFallback.mutateAsync(slot.theme);
                          onNotify(`「${slot.themeNameZh}」已解除绑定并恢复内置备用音轨（原音频文件保留）`);
                        }}
                      >
                        <RotateCcw size={12} />
                        <span>恢复内置备用</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Imported Private Tracks */}
          <section className="st-panel">
            <div className="st-panel__head st-panel__head--row">
              <div>
                <h3>
                  <Music2 size={15} /> 已导入正式音乐（{library.customTracks.length} 首）
                </h3>
                <p className="st-muted">受本地私有权限保护，支持试听、进度定位与主题绑定切换。</p>
              </div>
              <span className="st-safety-note">
                <ShieldCheck size={14} /> 本地私有隔离存储 · 无外部音乐生成服务调用
              </span>
            </div>
            {library.customTracks.length === 0 ? (
              <div className="st-empty-state">尚未导入本地音乐，点击右上角「导入 MP3 / WAV」添加。</div>
            ) : (
              <div className="st-audio-list">{library.customTracks.map(renderTrackCard)}</div>
            )}
          </section>

          {/* Built-in Fallback Tracks */}
          <section className="st-panel">
            <div className="st-panel__head">
              <h3>内置备用音轨（{library.builtinTracks.length} 首）</h3>
              <p className="st-muted">当对应电影主题未绑定专属音乐时自动作为离线兜底配乐。</p>
            </div>
            <div className="st-audio-list">{library.builtinTracks.map(renderTrackCard)}</div>
          </section>
        </>
      )}
    </div>
  );
}
