import { FunctionsHttpError } from '@supabase/supabase-js'
import { parseColors } from './colors'
import { categoryLabel, formalityLabel, seasonKeys, SEASONS, seasonsLabel } from './labels'

export type AiTag = { tag: string; confidence: number }

const CONFIDENCE_KEYS = ['name', 'category', 'colors', 'pattern', 'material', 'season', 'brand'] as const
type ConfidenceKey = (typeof CONFIDENCE_KEYS)[number]

/** Edge Function recognize-item が返す、写真から読み取った内容 */
export type RecognitionResult = {
  name: string | null
  category: string | null
  colors: string[]
  pattern: string | null
  material: string | null
  season: string[]
  brand: string | null
  formality: number | null
  tags: AiTag[]
  search_keywords: string[]
  /** 項目ごとの確信度（0〜1）。分からなければ null */
  confidence: Record<ConfidenceKey, number | null>
}

/** Edge Function の失敗を、手入力に進めると分かる文言にする */
export async function recognizeErrorMessage(e: unknown): Promise<string> {
  const manual = '下の欄に手で入力して保存できます。'
  if (e instanceof FunctionsHttpError) {
    const body: unknown = await (e.context as Response).json().catch(() => null)
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message
    if (typeof message === 'string') {
      return message.includes('手で入力') ? message : `${message}${manual}`
    }
  }
  return `AI認識につながりませんでした。${manual}`
}

const CATEGORIES = ['tops', 'outer', 'bottoms', 'shoes', 'onepiece', 'accessory', 'other']

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const ratio = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const texts = (v: unknown, count: number) =>
  [...new Set(array(v).flatMap((x) => text(x) ?? []))].slice(0, count)

/** 応答の形を確かめる。想定外なら null */
export function parseRecognition(body: unknown): RecognitionResult | null {
  const r = (body as { recognition?: Record<string, unknown> } | null)?.recognition
  if (typeof r !== 'object' || r === null) return null
  const confidence = (r.confidence ?? {}) as Record<string, unknown>
  const formality = r.formality
  return {
    name: text(r.name),
    category: CATEGORIES.find((c) => c === r.category) ?? null,
    colors: texts(r.colors, 5),
    pattern: text(r.pattern),
    material: text(r.material),
    season: SEASONS.map(([s]) => s).filter((s) => array(r.season).includes(s)),
    brand: text(r.brand),
    formality:
      typeof formality === 'number' && Number.isInteger(formality) && formality >= 1 && formality <= 5
        ? formality
        : null,
    tags: (array(r.tags) as ({ tag?: unknown; confidence?: unknown } | null)[])
      .flatMap((t) => {
        const tag = text(t?.tag)
        const sure = ratio(t?.confidence)
        return tag && sure !== null ? [{ tag, confidence: sure }] : []
      })
      .slice(0, 8),
    search_keywords: texts(r.search_keywords, 4),
    confidence: Object.fromEntries(
      CONFIDENCE_KEYS.map((k) => [k, ratio(confidence[k])]),
    ) as RecognitionResult['confidence'],
  }
}

/** functions.invoke の JSON に入れるための base64（data: の前置きは付けない） */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  // 大きな写真でも引数の上限に当たらないよう、少しずつ文字列にする
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

// ------------------------------------------------------------- 商品ページ探し

const SHOPS: [string, (q: string) => string][] = [
  ['Googleショッピング', (q) => `https://www.google.com/search?tbm=shop&q=${q}`],
  ['楽天市場', (q) => `https://search.rakuten.co.jp/search/mall/${q}/`],
  ['ユニクロ', (q) => `https://www.uniqlo.com/jp/ja/search?q=${q}`],
]

export type SearchLinks = { keyword: string; links: { site: string; url: string }[] }

export function buildSearchLinks(keywords: string[]): SearchLinks[] {
  return keywords.map((keyword) => ({
    keyword,
    links: SHOPS.map(([site, url]) => ({ site, url: url(encodeURIComponent(keyword)) })),
  }))
}

/** 写真のURLを渡して似た商品を探す、Googleレンズのページ */
export function buildLensUrl(imageUrl: string): string {
  return `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(imageUrl)}`
}

// ------------------------------------------------------------- フォームへの反映

/** 認識結果を入れる先の、フォームの現在の値 */
export type FillTarget = {
  name: string
  category: string
  pattern: string
  material: string
  formality: string
  colors: string[]
  season: string[]
  brand: string
}

export type FillRow = {
  key: keyof FillTarget
  label: string
  /** AIが読み取った値（表示用） */
  value: string
  /** false なら、入力済みのため変えていない */
  filled: boolean
  lowConfidence: boolean
}

export const LOW_CONFIDENCE = 0.6

/**
 * 認識結果をどう入れるかを決める。入力済みの項目は変えない。
 * 色と季節は選択済みのものに足し、同じものは重ねない（「紺」と「ネイビー」も同じとみなす）
 */
export function fillFromRecognition(
  current: FillTarget,
  r: RecognitionResult,
): { next: FillTarget; rows: FillRow[] } {
  const next = { ...current }
  const rows: FillRow[] = []
  const add = (label: string, key: keyof FillTarget, value: string, filled: boolean) => {
    const sure = key === 'formality' ? null : r.confidence[key] // フォーマル度の確信度は届かない
    rows.push({ key, label, value, filled, lowConfidence: sure !== null && sure < LOW_CONFIDENCE })
  }
  const fill = (
    label: string,
    key: 'name' | 'category' | 'pattern' | 'material' | 'formality' | 'brand',
    value: string | null,
    shown = value,
  ) => {
    if (!value || !shown) return
    const empty = !current[key].trim()
    if (empty) next[key] = value
    add(label, key, shown, empty)
  }

  fill('名前', 'name', r.name)
  fill('カテゴリ', 'category', r.category, r.category && categoryLabel(r.category))
  if (r.colors.length > 0) {
    const before = parseColors(current.colors.join(','))
    next.colors = parseColors([...before, ...r.colors].join(','))
    add('色', 'colors', r.colors.join('・'), next.colors.length > before.length)
  }
  fill('柄', 'pattern', r.pattern)
  fill('素材', 'material', r.material)
  if (r.season.length > 0) {
    const chosen = seasonKeys(current.season)
    const added = r.season.filter((s) => !chosen.includes(s))
    next.season = [...current.season, ...added]
    add('季節', 'season', seasonsLabel(r.season), added.length > 0)
  }
  fill('ブランド', 'brand', r.brand)
  if (r.formality !== null) {
    fill('フォーマル度', 'formality', String(r.formality), formalityLabel(r.formality))
  }
  return { next, rows }
}
