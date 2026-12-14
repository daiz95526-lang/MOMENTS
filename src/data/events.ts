import type { EventDate, EventType, MemoryEvent, Place } from './types';

/**
 * SAMPLE ARCHIVE — Phase 06 demonstration content.
 *
 * These events reproduce the structure shown in the design mock-ups so that the
 * interaction model can be validated. They are NOT the owner's real memories:
 * photographs come from Wikimedia Commons (see CREDITS.md) and capture dates are
 * intentionally left unknown. Replace this file (or add `source: 'archive'`
 * events) when real photographs are imported.
 */

export const PLACES = {
  hongkong: { id: 'hongkong', name: '香港', region: '中国香港', lat: 22.29, lng: 114.17 },
  macau: { id: 'macau', name: '澳门', region: '中国澳门', lat: 22.19, lng: 113.54 },
  dengfeng: { id: 'dengfeng', name: '嵩山', region: '河南登封', lat: 34.48, lng: 113.03 },
  guangzhou: { id: 'guangzhou', name: '广州', region: '广东广州', lat: 23.13, lng: 113.26 },
  hangzhou: { id: 'hangzhou', name: '杭州', region: '浙江杭州', lat: 30.25, lng: 120.15 },
  dulles: { id: 'dulles', name: '华盛顿', region: '美国华盛顿', lat: 38.95, lng: -77.45 },
  bangkok: { id: 'bangkok', name: '曼谷', region: '泰国曼谷', lat: 13.69, lng: 100.75 },
  chiangmai: { id: 'chiangmai', name: '清迈', region: '泰国清迈', lat: 18.79, lng: 98.98 },
} satisfies Record<string, Place>;

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  travel: '旅行',
  city: '城市',
  nature: '自然',
  daily: '日常',
  campus: '校园',
};

interface SampleEventInput {
  id: string;
  title: string;
  shortTitle: string;
  type: EventType;
  date: EventDate;
  place?: Place;
  summary: string;
  tags: string[];
  count: number;
  coverIndex?: number;
  featured?: boolean;
  /** CSS object-position used when the cover is shown full-bleed. */
  focal?: string;
  captions: string[];
  /** Per-photo place override (index → place); `null` = location unknown. */
  mediaPlaces?: Record<number, Place | null>;
}

const SAMPLE: SampleEventInput[] = [
  {
    id: 'hk',
    title: '香港之旅',
    shortTitle: '香港',
    type: 'travel',
    date: { start: '2026-06-06', end: '2026-06-14', precision: 'day' },
    place: PLACES.hongkong,
    summary: '维港的晚风、渡轮与山顶夜色，还有这座城市独有的节奏。',
    tags: ['维港', '街道', '山顶', '夜色'],
    count: 9,
    featured: true,
    focal: '58% 44%',
    captions: ['维港黄昏，港岛天际线亮起', '黄昏时分的维多利亚港', '从山顶俯瞰摩天楼群', '港岛街头的叮叮车', '夜晚街头的霓虹招牌', '九龙的霓虹夜色', '暴雨中的弥敦道', '俯瞰热闹的街市', '山顶望向维港的夜景'],
  },
  {
    id: 'macau',
    title: '澳门漫步',
    shortTitle: '澳门',
    type: 'travel',
    date: { start: '2026-06-20', precision: 'day' },
    place: PLACES.macau,
    summary: '石板路、葡式建筑与庙宇香火，在老城里慢慢地走。',
    tags: ['大三巴', '老城', '庙宇', '夜色'],
    count: 9,
    featured: true,
    focal: '50% 42%',
    captions: ['夜色中的大三巴牌坊', '蓝调时刻的大三巴石阶', '仁慈堂与议事亭前地', '议事亭前地的人潮', '妈阁庙的屋檐', '妈阁庙里的香火', '南湾湖畔的夜色', '蓝调时刻的澳门塔与西湾大桥', '议事亭前地旁的街巷'],
  },
  {
    id: 'songshan',
    title: '嵩山徒步',
    shortTitle: '嵩山',
    type: 'nature',
    date: { start: '2026-06-28', precision: 'day' },
    place: PLACES.dengfeng,
    summary: '沿着太室山的石阶向上，看山脊与崖壁在云下展开。',
    tags: ['登山', '崖壁', '山野'],
    count: 6,
    featured: true,
    focal: '50% 45%',
    captions: ['嵩山陡峭的崖壁', '远眺嵩山群峰', '太室山上的登山者', '布满苔痕的石壁', '山脚下的嵩山', '覆满绿意的山坡'],
  },
  {
    id: 'daily',
    title: '日常随拍',
    shortTitle: '日常',
    type: 'daily',
    date: { start: '2026-01-01', end: '2026-11-20', precision: 'day', ongoing: true },
    summary: '咖啡、猫、书店与雨天，被随手留下的普通一天。',
    tags: ['咖啡', '猫', '书店', '雨天'],
    count: 8,
    focal: '50% 50%',
    captions: ['一杯拿铁', '午后打盹的猫', '晒太阳的黑白猫', '毯子上熟睡的猫', '书店的一角', '雨天的车窗', '早餐与一杯热茶', '湖边的黄昏'],
  },
  {
    id: 'guangzhou',
    title: '广州夜色',
    shortTitle: '广州',
    type: 'city',
    date: { start: '2026-04-01', precision: 'month' },
    place: PLACES.guangzhou,
    summary: '珠江两岸的灯火、广州塔，以及这座城市的夜晚。',
    tags: ['珠江', '广州塔', '夜色'],
    count: 6,
    focal: '50% 55%',
    captions: ['珠江两岸的夜色', '夜晚的广州塔', '从天河远眺白云山', '金沙洲大桥', '中山纪念堂前的广场', '夜晚亮着灯的写字楼'],
    mediaPlaces: { 5: null },
  },
  {
    id: 'flight',
    title: '云上旅途',
    shortTitle: '旅途',
    type: 'travel',
    date: { precision: 'unknown' },
    summary: '飞行途中的云海、机翼与日落。拍摄日期尚待整理。',
    tags: ['航班', '云海', '日落'],
    count: 8,
    focal: '50% 50%',
    captions: ['机翼之外的日落', '晚霞里的机翼', '云层之上', '落日余晖中的翼尖', '窗外的云海', '黄昏的航站楼', '暮色中的航站楼大厅', '清迈上空的日出'],
    mediaPlaces: { 5: PLACES.dulles, 6: PLACES.bangkok, 7: PLACES.chiangmai },
  },
  {
    id: 'hangzhou',
    title: '杭州西湖',
    shortTitle: '杭州',
    type: 'nature',
    date: { start: '2025-10-02', end: '2025-10-05', precision: 'day' },
    place: PLACES.hangzhou,
    summary: '湖上的游船、荷叶与雷峰塔，在西湖边慢下来的几天。',
    tags: ['西湖', '雷峰塔', '荷塘'],
    count: 7,
    focal: '50% 55%',
    captions: ['西湖上的游船', '荷叶与湖心的亭子', '山林间的雷峰塔', '俯瞰雷峰塔与西湖', '一朵西湖荷花', '荷塘边的亭子', '一杯桂花茶'],
  },
];

export interface EventPresentation {
  focal: string;
  captions: string[];
  mediaPlaces?: Record<number, Place | null>;
}

export const EVENT_PRESENTATION: Record<string, EventPresentation> = Object.fromEntries(
  SAMPLE.map((s) => [s.id, { focal: s.focal ?? '50% 50%', captions: s.captions, mediaPlaces: s.mediaPlaces }]),
);

export const SAMPLE_EVENTS: MemoryEvent[] = SAMPLE.map((s) => {
  const mediaIds = Array.from({ length: s.count }, (_, i) => `${s.id}-${String(i + 1).padStart(2, '0')}`);
  return {
    id: s.id,
    title: s.title,
    shortTitle: s.shortTitle,
    type: s.type,
    date: s.date,
    place: s.place,
    summary: s.summary,
    tags: s.tags,
    coverId: mediaIds[s.coverIndex ?? 0],
    mediaIds,
    featured: !!s.featured,
    visibility: 'private',
    source: 'sample',
  };
});

/** Curated order for the home page “最近的记忆” row (sample configuration). */
export const HOME_RECENT_ORDER = ['hk', 'macau', 'songshan', 'daily', 'guangzhou', 'hangzhou', 'flight'];
/** Hero scenes on the home page (in order). */
export const HOME_SCENES = ['hk', 'macau', 'songshan'];
