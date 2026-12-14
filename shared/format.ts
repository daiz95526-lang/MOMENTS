import type {
  CoordSource,
  EventDate,
  EventType,
  FocalPoint,
  FrameClass,
  GeoPrecision,
  MemoryEventDTO,
  SortKey,
  TagCategory,
  TakenSource,
} from './types';

export const TAKEN_SOURCE_LABEL: Record<TakenSource, string> = {
  exif: 'EXIF 原始拍摄日期',
  manual: '用户确认拍摄日期',
  unknown: '拍摄日期未知',
};

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  travel: '旅行',
  city: '城市',
  nature: '自然',
  daily: '日常',
  campus: '校园',
  milestone: '里程碑',
};

export const TAG_CATEGORY_LABEL: Record<TagCategory, string> = {
  theme: '主题',
  subject: '景物/题材',
  mood: '氛围',
  style: '影调/风格',
  place: '地点印象',
  general: '通用标签',
};

export const COORD_SOURCE_LABEL: Record<CoordSource, string> = {
  photo_gps: '照片原生 GPS',
  manual_confirmed: '人工确认坐标',
  reference_gazetteer: '离线地名参考坐标',
  unknown: '尚未定位',
};

export const GEO_PRECISION_LABEL: Record<GeoPrecision, string> = {
  exact: '精确点位',
  city: '城市级参考',
  region: '区域级参考',
  country: '国家级参考',
  unknown: '未知精度',
};

export function formatByteSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const SORT_LABEL: Record<SortKey, string> = {
  newest: '最新排序',
  oldest: '最早排序',
  most: '照片最多',
};

export function classifyAspectRatio(width: number, height: number): FrameClass {
  const ratio = width / Math.max(1, height);
  if (ratio >= 2.1) return 'panorama';
  if (ratio >= 1.15) return 'landscape';
  if (ratio >= 0.85) return 'square';
  if (ratio >= 0.5) return 'portrait';
  return 'ultra_tall';
}

export function focalToCss(focal: FocalPoint | undefined | null): string {
  if (!focal) return '50% 50%';
  const x = Math.max(0, Math.min(1, focal.x));
  const y = Math.max(0, Math.min(1, focal.y));
  return `${Math.round(x * 100)}% ${Math.round(y * 100)}%`;
}

export function parseCssFocal(focal: string | undefined | null): FocalPoint {
  if (!focal) return { x: 0.5, y: 0.5 };
  const parts = focal.trim().split(/\s+/);
  const fx = parts[0]?.endsWith('%') ? parseFloat(parts[0]) / 100 : 0.5;
  const fy = parts[1]?.endsWith('%') ? parseFloat(parts[1]) / 100 : 0.5;
  return {
    x: Number.isFinite(fx) ? Math.max(0, Math.min(1, fx)) : 0.5,
    y: Number.isFinite(fy) ? Math.max(0, Math.min(1, fy)) : 0.5,
  };
}

export function eventSortDate(date: EventDate): string | null {
  return date.precision === 'unknown' ? null : (date.end ?? date.start);
}

export function eventYear(date: EventDate): string | null {
  return date.precision === 'unknown' ? null : date.start.slice(0, 4);
}

const md = (iso: string) => {
  const parts = iso.split('-').map(Number);
  const m = parts[1];
  const d = parts[2];
  if (!m) return `${parts[0]}年`;
  if (!d) return `${m}月`;
  return `${m}月${d}日`;
};

export function formatEventDateShort(e: Pick<MemoryEventDTO, 'date'>): string {
  const d = e.date;
  if (d.precision === 'unknown') return '日期未知';
  if (d.ongoing) return '最近更新';
  if (d.precision === 'year') return `${d.start.slice(0, 4)}年`;
  if (d.precision === 'month') return `${d.start.slice(0, 4)}年${Number(d.start.slice(5, 7))}月`;
  return d.end && d.end !== d.start ? `${md(d.start)} – ${md(d.end)}` : md(d.start);
}

export function formatEventDateLong(e: Pick<MemoryEventDTO, 'date'>): string {
  const d = e.date;
  if (d.precision === 'unknown') return '日期未知';
  const y = d.start.slice(0, 4);
  if (d.precision === 'year') return `${y}年`;
  if (d.precision === 'month') return `${y}年${Number(d.start.slice(5, 7))}月`;
  const start = `${y}年${md(d.start)}`;
  if (d.ongoing) return `${start}起 · 持续更新至 ${md(d.end ?? d.start)}`;
  if (!d.end || d.end === d.start) return start;
  return d.end.slice(0, 4) === y
    ? `${start} – ${md(d.end)}`
    : `${start} – ${d.end.slice(0, 4)}年${md(d.end)}`;
}

export function formatTakenAt(
  takenAt: string | null,
  precision: 'exact' | 'day' | 'month' | 'year' | 'unknown' = 'unknown',
  tzOffset?: string | null,
): string {
  if (!takenAt || precision === 'unknown') return '未记录';
  const match = takenAt.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!match) return takenAt;
  const [, y, m, d, hh, mm] = match;
  if (precision === 'year') return `${y}年`;
  if (precision === 'month') return `${y}年${Number(m)}月`;
  if (precision === 'day' || !hh || !mm) return `${y}年${Number(m)}月${Number(d)}日`;
  const tz = tzOffset ? ` (UTC${tzOffset})` : '';
  return `${y}年${Number(m)}月${Number(d)}日 ${hh}:${mm}${tz}`;
}

export const photoCountLabel = (e: { mediaCount?: number; mediaIds?: string[] }) =>
  `${e.mediaCount ?? e.mediaIds?.length ?? 0} 张`;

export const typeLabel = (t: EventType) => EVENT_TYPE_LABEL[t] ?? t;
