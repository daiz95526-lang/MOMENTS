import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Image, Star, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { EVENT_TYPE_LABEL } from '../../../shared/format';
import type {
  AssetRole,
  DatePrecision,
  EventType,
  MediaAssetDTO,
  MemoryEventDTO,
} from '../../../shared/types';
import './MemoryCurationDrawer.css';

interface MemoryCurationDrawerProps {
  open: boolean;
  onClose: () => void;
  event: MemoryEventDTO;
  photos: MediaAssetDTO[];
}

async function studioRequest(url: string, method: 'PATCH' | 'PUT', body: unknown): Promise<void> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = `保存失败 (HTTP ${res.status})`;
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      if (data?.error?.message) msg = data.error.message;
    } catch {}
    throw new Error(msg);
  }
}

export function MemoryCurationDrawer({ open, onClose, event, photos }: MemoryCurationDrawerProps) {
  const qc = useQueryClient();

  const [title, setTitle] = useState(event.title);
  const [shortTitle, setShortTitle] = useState(event.shortTitle);
  const [summary, setSummary] = useState(event.summary);
  const [eventType, setEventType] = useState<EventType>(event.type);
  const [homeSceneRank, setHomeSceneRank] = useState<string>(
    event.homeSceneRank ? String(event.homeSceneRank) : '',
  );
  const [datePrecision, setDatePrecision] = useState<DatePrecision>(event.date.precision);
  const [dateStart, setDateStart] = useState(
    event.date.precision === 'unknown' ? '' : event.date.start,
  );
  const [dateEnd, setDateEnd] = useState(
    event.date.precision === 'unknown' ? '' : event.date.end ?? '',
  );
  const [placeName, setPlaceName] = useState(event.place?.name ?? '');
  const [placeRegion, setPlaceRegion] = useState(event.place?.region ?? '');
  const [placeLat, setPlaceLat] = useState(
    event.place?.coordSource === 'manual_confirmed' && event.place?.lat !== undefined
      ? String(event.place.lat)
      : '',
  );
  const [placeLng, setPlaceLng] = useState(
    event.place?.coordSource === 'manual_confirmed' && event.place?.lng !== undefined
      ? String(event.place.lng)
      : '',
  );

  const [deskX, setDeskX] = useState(Math.round(event.coverFocal.x * 100));
  const [deskY, setDeskY] = useState(Math.round(event.coverFocal.y * 100));
  const [mobX, setMobX] = useState(
    Math.round((event.coverMobileFocal?.x ?? event.coverFocal.x) * 100),
  );
  const [mobY, setMobY] = useState(
    Math.round((event.coverMobileFocal?.y ?? event.coverFocal.y) * 100),
  );

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setTitle(event.title);
    setShortTitle(event.shortTitle);
    setSummary(event.summary);
    setEventType(event.type);
    setHomeSceneRank(event.homeSceneRank ? String(event.homeSceneRank) : '');
    setDatePrecision(event.date.precision);
    setDateStart(event.date.precision === 'unknown' ? '' : event.date.start);
    setDateEnd(event.date.precision === 'unknown' ? '' : event.date.end ?? '');
    setPlaceName(event.place?.name ?? '');
    setPlaceRegion(event.place?.region ?? '');
    setPlaceLat(
      event.place?.coordSource === 'manual_confirmed' && event.place?.lat !== undefined
        ? String(event.place.lat)
        : '',
    );
    setPlaceLng(
      event.place?.coordSource === 'manual_confirmed' && event.place?.lng !== undefined
        ? String(event.place.lng)
        : '',
    );
    setDeskX(Math.round(event.coverFocal.x * 100));
    setDeskY(Math.round(event.coverFocal.y * 100));
    setMobX(Math.round((event.coverMobileFocal?.x ?? event.coverFocal.x) * 100));
    setMobY(Math.round((event.coverMobileFocal?.y ?? event.coverFocal.y) * 100));
  }, [event]);

  if (!open) return null;

  const invalidateArchive = async () => {
    await qc.invalidateQueries({ queryKey: ['archive'] });
  };

  const handleSaveMemory = async () => {
    setSaving(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const rankNum = homeSceneRank.trim() ? Number(homeSceneRank) : null;
      const latTrim = placeLat.trim();
      const lngTrim = placeLng.trim();
      let parsedLat: number | null | undefined;
      let parsedLng: number | null | undefined;
      if (latTrim !== '' || lngTrim !== '') {
        const latNum = Number(latTrim);
        const lngNum = Number(lngTrim);
        if (
          !Number.isFinite(latNum) ||
          !Number.isFinite(lngNum) ||
          latNum < -90 ||
          latNum > 90 ||
          lngNum < -180 ||
          lngNum > 180
        ) {
          setErrMsg('请输入有效的经纬度范围（纬度 -90~90，经度 -180~180）。');
          setSaving(false);
          return;
        }
        parsedLat = latNum;
        parsedLng = lngNum;
      } else if (event.place?.coordSource === 'manual_confirmed') {
        parsedLat = null;
        parsedLng = null;
      }

      await studioRequest(`/api/v1/studio/memories/${encodeURIComponent(event.slug)}`, 'PATCH', {
        title: title.trim() || event.title,
        shortTitle: shortTitle.trim() || title.trim() || event.shortTitle,
        summary,
        eventType,
        homeSceneRank: rankNum && Number.isFinite(rankNum) ? rankNum : null,
        coverFocal: { x: deskX / 100, y: deskY / 100 },
        coverMobileFocal: { x: mobX / 100, y: mobY / 100 },
        datePrecision,
        dateStart: datePrecision === 'unknown' ? null : dateStart.trim() || null,
        dateEnd: datePrecision === 'day' ? dateEnd.trim() || null : null,
        placeName: placeName.trim() || null,
        placeRegion: placeRegion.trim() || null,
        ...(parsedLat !== undefined ? { placeLat: parsedLat, placeLng: parsedLng } : {}),
      });
      await invalidateArchive();
      setStatusMsg('已保存记忆设置与双端焦点。');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSetCover = async (assetId: string) => {
    setSaving(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      await studioRequest(`/api/v1/studio/memories/${encodeURIComponent(event.slug)}`, 'PATCH', {
        coverAssetId: assetId,
      });
      await invalidateArchive();
      setStatusMsg('已更新封面照片。');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '更新封面失败');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleHighlight = async (m: MediaAssetDTO) => {
    setSaving(true);
    setErrMsg(null);
    setStatusMsg(null);
    const nextRole: AssetRole = m.role === 'highlight' || m.role === 'hero' ? 'normal' : 'highlight';
    try {
      await studioRequest(
        `/api/v1/studio/memories/${encodeURIComponent(event.slug)}/assets/${encodeURIComponent(m.id)}`,
        'PATCH',
        { role: nextRole },
      );
      await invalidateArchive();
      setStatusMsg(nextRole === 'highlight' ? '已标记为精选照片。' : '已取消精选标记。');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '更新精选状态失败');
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= photos.length) return;
    const ids = photos.map((p) => p.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setSaving(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      await studioRequest(`/api/v1/studio/memories/${encodeURIComponent(event.slug)}/order`, 'PUT', {
        assetIds: ids,
      });
      await invalidateArchive();
      setStatusMsg('已更新照片顺序。');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : '调整顺序失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="curate-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="记忆基础策划配置"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="curate-drawer glass-strong">
        <div className="curate-drawer__head">
          <h2 className="curate-drawer__title">整理记忆 · {event.title}</h2>
          <button
            type="button"
            className="curate-drawer__close"
            aria-label="关闭整理面板"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <section className="curate-section">
          <span className="curate-section__title">标题、日期与地点</span>
          <div className="curate-row">
            <label className="curate-field">
              <span>事件标题</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
            </label>
            <label className="curate-field">
              <span>短标题</span>
              <input
                value={shortTitle}
                onChange={(e) => setShortTitle(e.target.value)}
                maxLength={40}
              />
            </label>
          </div>
          <label className="curate-field">
            <span>简介说明</span>
            <textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="可选：简短记录这次经历"
              maxLength={400}
            />
          </label>
          <div className="curate-row">
            <label className="curate-field">
              <span>事件类型</span>
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as EventType)}
              >
                {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((k) => (
                  <option key={k} value={k}>
                    {EVENT_TYPE_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="curate-field">
              <span>首页场景顺序</span>
              <select value={homeSceneRank} onChange={(e) => setHomeSceneRank(e.target.value)}>
                <option value="">不置顶首页</option>
                <option value="1">首页场景 01</option>
                <option value="2">首页场景 02</option>
                <option value="3">首页场景 03</option>
                <option value="4">首页场景 04</option>
                <option value="5">首页场景 05</option>
              </select>
            </label>
          </div>
          <div className="curate-row">
            <label className="curate-field">
              <span>日期精度</span>
              <select
                value={datePrecision}
                onChange={(e) => setDatePrecision(e.target.value as DatePrecision)}
              >
                <option value="unknown">日期未知（待确认）</option>
                <option value="day">精确到日</option>
                <option value="month">精确到月</option>
                <option value="year">精确到年</option>
              </select>
            </label>
            <label className="curate-field">
              <span>地点名称</span>
              <input
                value={placeName}
                onChange={(e) => setPlaceName(e.target.value)}
                placeholder="例如：香港 / 澳门"
              />
            </label>
          </div>
          {datePrecision !== 'unknown' && (
            <div className="curate-row">
              <label className="curate-field">
                <span>开始日期</span>
                <input
                  value={dateStart}
                  onChange={(e) => setDateStart(e.target.value)}
                  placeholder={
                    datePrecision === 'year'
                      ? 'YYYY（如 2026）'
                      : datePrecision === 'month'
                        ? 'YYYY-MM（如 2026-06）'
                        : 'YYYY-MM-DD'
                  }
                />
              </label>
              {datePrecision === 'day' && (
                <label className="curate-field">
                  <span>结束日期（可选）</span>
                  <input
                    value={dateEnd}
                    onChange={(e) => setDateEnd(e.target.value)}
                    placeholder="YYYY-MM-DD"
                  />
                </label>
              )}
            </div>
          )}
          <label className="curate-field">
            <span>详细区域（可选）</span>
            <input
              value={placeRegion}
              onChange={(e) => setPlaceRegion(e.target.value)}
              placeholder="例如：广东 · 深圳"
            />
          </label>
          <div className="curate-row">
            <label className="curate-field">
              <span>手动纬度（可选）</span>
              <input
                value={placeLat}
                onChange={(e) => setPlaceLat(e.target.value)}
                placeholder="留空自动匹配参考坐标"
                inputMode="decimal"
              />
            </label>
            <label className="curate-field">
              <span>手动经度（可选）</span>
              <input
                value={placeLng}
                onChange={(e) => setPlaceLng(e.target.value)}
                placeholder="例如：114.1694"
                inputMode="decimal"
              />
            </label>
          </div>
        </section>

        <section className="curate-section">
          <span className="curate-section__title">封面视觉焦点（桌面 / 移动独立）</span>
          <div className="curate-focal-grid">
            <div className="curate-focal-box">
              <label>
                <span>桌面横向 X</span>
                <span>{deskX}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={deskX}
                onChange={(e) => setDeskX(Number(e.target.value))}
              />
              <label>
                <span>桌面纵向 Y</span>
                <span>{deskY}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={deskY}
                onChange={(e) => setDeskY(Number(e.target.value))}
              />
            </div>
            <div className="curate-focal-box">
              <label>
                <span>移动横向 X</span>
                <span>{mobX}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={mobX}
                onChange={(e) => setMobX(Number(e.target.value))}
              />
              <label>
                <span>移动纵向 Y</span>
                <span>{mobY}%</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={mobY}
                onChange={(e) => setMobY(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="curate-actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={saving}
              onClick={handleSaveMemory}
            >
              <Check size={15} />
              <span>{saving ? '保存中…' : '保存事件配置'}</span>
            </button>
          </div>
          {statusMsg && <p className="curate-status">{statusMsg}</p>}
          {errMsg && <p style={{ color: '#ffb4b4', fontSize: '0.78rem' }}>{errMsg}</p>}
        </section>

        <section className="curate-section">
          <span className="curate-section__title">照片顺序、封面与精选（共 {photos.length} 张）</span>
          <div className="curate-photo-list">
            {photos.map((m, idx) => {
              const isCover = event.coverId === m.id;
              const isHighlighted = m.role === 'highlight' || m.role === 'hero';
              const orientLabel =
                m.frameClass === 'landscape'
                  ? '横图'
                  : m.frameClass === 'portrait'
                    ? '竖图'
                    : m.frameClass === 'panorama'
                      ? '全景'
                      : '方图';
              return (
                <div key={m.id} className={`curate-photo-row${isCover ? ' is-cover' : ''}`}>
                  <img
                    src={m.thumb}
                    alt=""
                    className="curate-photo-row__thumb"
                    loading="lazy"
                    decoding="async"
                  />
                  <div className="curate-photo-row__info">
                    <span>
                      #{idx + 1} · {orientLabel} {m.width}×{m.height}
                    </span>
                    <span className="curate-photo-row__sub">
                      {isCover ? '当前封面 · ' : ''}
                      {isHighlighted ? '精选' : '常规'}
                    </span>
                  </div>
                  <div className="curate-photo-row__btns">
                    <button
                      type="button"
                      className={`curate-mini-btn${isCover ? ' is-active' : ''}`}
                      disabled={saving || isCover}
                      title="设为封面"
                      onClick={() => handleSetCover(m.id)}
                    >
                      <Image size={12} />
                      <span>封面</span>
                    </button>
                    <button
                      type="button"
                      className={`curate-mini-btn${isHighlighted ? ' is-active' : ''}`}
                      disabled={saving}
                      title="切换精选"
                      onClick={() => handleToggleHighlight(m)}
                    >
                      <Star size={12} />
                    </button>
                    <button
                      type="button"
                      className="curate-mini-btn"
                      disabled={saving || idx === 0}
                      title="上移"
                      onClick={() => handleMove(idx, -1)}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="curate-mini-btn"
                      disabled={saving || idx === photos.length - 1}
                      title="下移"
                      onClick={() => handleMove(idx, 1)}
                    >
                      <ArrowDown size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </aside>
    </div>
  );
}
