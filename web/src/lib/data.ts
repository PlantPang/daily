// collector 가 만든 data/<source>/<YYYY-MM-DD>.json 을 읽는다.

export interface NewsItem {
  rank: number;
  naver_order: number;
  title: string;
  url: string;
  press: string;
  lede: string;
  thumb: string;
  related_count: number;
  related_url: string;
  first_seen: string; // 이 기사를 처음 수집한 시각
}

export interface Snapshot {
  source: string;
  name: string;
  source_url: string;
  collected_at: string; // 그날 마지막 수집 시각
  collections: string[]; // 그날 수집한 시각들 (오래된 순)
  items: NewsItem[];
  date: string; // 파일 이름에서 가져온 YYYY-MM-DD
}

const naverItFiles = import.meta.glob<Snapshot>('../../../data/naver_it/*.json', {
  eager: true,
  import: 'default',
});

/** 최신 날짜가 앞에 오도록 정렬된 스냅샷 목록 */
export const naverIt: Snapshot[] = Object.entries(naverItFiles)
  .map(([path, snap]) => ({
    ...snap,
    date: path.match(/(\d{4}-\d{2}-\d{2})\.json$/)![1],
    collections: snap.collections ?? [snap.collected_at],
    items: snap.items.map((it) => ({ ...it, first_seen: it.first_seen ?? snap.collected_at })),
  }))
  .sort((a, b) => b.date.localeCompare(a.date));

/**
 * 그날 두 번 이상 수집했다면, 마지막 수집에서 처음 나온 기사(fresh)와 그 전부터 있던 기사(kept)로 나눈다.
 * 하루 첫 수집이면 fresh 는 null (전부 kept).
 */
export function splitFresh(snap: Snapshot): { fresh: NewsItem[] | null; kept: NewsItem[] } {
  if (snap.collections.length < 2) return { fresh: null, kept: snap.items };
  return {
    fresh: snap.items.filter((it) => it.first_seen === snap.collected_at),
    kept: snap.items.filter((it) => it.first_seen !== snap.collected_at),
  };
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** "2026-12-08" -> "12월 8일 (화)" */
export function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}월 ${d}일 (${wd})`;
}

/** ISO 시각 -> "오전 8:03" (KST 기준으로 저장된 값을 그대로 사용) */
export function formatTime(iso: string): string {
  const [hh, mm] = iso.slice(11, 16).split(':').map(Number);
  const ampm = hh < 12 ? '오전' : '오후';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${ampm} ${h12}:${String(mm).padStart(2, '0')}`;
}
