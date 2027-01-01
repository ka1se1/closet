export const BASE_CATEGORIES = ['tops', 'outer', 'bottoms', 'shoes']

export function categoryLabel(category: string): string {
  return category ? category.charAt(0).toUpperCase() + category.slice(1) : '未分類'
}

/** 基本4カテゴリ＋実データにだけあるカテゴリ（登場順） */
export function categoryList(items: { category: string }[]): string[] {
  return [...new Set([...BASE_CATEGORIES, ...items.map((i) => i.category)])]
}

export const SEASONS: [string, string][] = [
  ['spring', '春'],
  ['summer', '夏'],
  ['autumn', '秋'],
  ['winter', '冬'],
]

export function seasonLabel(season: string): string {
  return SEASONS.find(([v]) => v === season)?.[1] ?? season
}

/** 「春・秋」。四季すべてなら「オールシーズン」、未設定なら空文字 */
export function seasonsLabel(seasons: string[]): string {
  if (SEASONS.every(([v]) => seasons.includes(v))) return 'オールシーズン'
  return seasons.map(seasonLabel).join('・')
}

export const FORMALITY: [number, string][] = [
  [1, 'とてもカジュアル'],
  [2, 'カジュアル'],
  [3, 'きれいめ'],
  [4, 'ビジネス'],
  [5, 'フォーマル'],
]

export function formalityLabel(n: number): string {
  return FORMALITY.find(([v]) => v === n)?.[1] ?? `レベル ${n}`
}

const REC_TYPES = new Map([
  ['today', '今日のコーデ'],
  ['trip', '旅行コーデ'],
])

export function recommendationLabel(type: string | null): string {
  return (type && REC_TYPES.get(type)) || type || 'おすすめ'
}

const LOOK_ORDER = new Map([
  ['outer', 0],
  ['top', 1],
  ['tops', 1],
  ['bottom', 2],
  ['bottoms', 2],
  ['shoes', 3],
])

/** コーデ内の並び順。アウターを先頭（大きいマス）に置き、小物などは最後 */
export function lookOrder(roleOrCategory: string): number {
  return LOOK_ORDER.get(roleOrCategory) ?? 4
}
