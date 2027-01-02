import { FunctionsHttpError } from '@supabase/supabase-js'
import { parseColors } from './colors'
import { formatTempRange } from './format'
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
  /** 着るのに向く気温の目安（℃、整数）。分からない側は null */
  temp_min: number | null
  temp_max: number | null
  tags: AiTag[]
  search_keywords: string[]
  /** 項目ごとの確信度（0〜1）。分からなければ null */
  confidence: Record<ConfidenceKey, number | null>
}

/**
 * 画面で案内する1人1日の回数（認識と商品候補の検索の合計）。実際の上限は Secrets の
 * AI_RECOGNITION_DAILY_LIMIT で決まるので、変えるときは両方をそろえる
 */
export const AI_DAILY_LIMIT = 100

/** 写真をAIに送る操作のそばに必ず出す、送り先と無料枠の扱い */
export const AI_DISCLOSURE =
  '縮小した写真がGoogleのGemini APIに送信されます。無料枠では、送った内容がGoogleのサービス改善に使われることがあるため、人の顔や個人情報が写った写真は避けてください。'

/** AI認識の失敗。code は Edge Function が返したもので、届かなかったときは空文字 */
export class RecognitionError extends Error {
  code: string
  constructor(message: string, code = '') {
    super(message)
    this.code = code
  }
}

/** Edge Function の失敗を、利用者に見せる文言と、失敗の種類にする */
export async function toRecognitionError(e: unknown): Promise<RecognitionError> {
  if (e instanceof FunctionsHttpError) {
    const body: unknown = await (e.context as Response).json().catch(() => null)
    const { message, code } =
      (body as { error?: { message?: unknown; code?: unknown } } | null)?.error ?? {}
    if (typeof message === 'string') {
      return new RecognitionError(message, typeof code === 'string' ? code : '')
    }
  }
  return new RecognitionError('AI認識につながりませんでした。')
}

/** フォームで出すときに、手入力に進めると分かるようにする */
export const withManualHint = (message: string) =>
  message.includes('手で入力') ? message : `${message}下の欄に手で入力して保存できます。`

/** 回数の上限や設定の問題で、次の写真でも同じ失敗になるもの */
const BLOCKED_CODES = [
  'rate_limited',
  'ai_rate_limited',
  'usage_unavailable',
  'not_configured',
  'ai_config',
]
export const isAiBlocked = (e: unknown) =>
  e instanceof RecognitionError && BLOCKED_CODES.includes(e.code)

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
  const temperature = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= -20 && v <= 45 ? v : null
  const temp_min = temperature(r.temp_min)
  const temp_max = temperature(r.temp_max)
  const inverted = temp_min !== null && temp_max !== null && temp_min > temp_max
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
    temp_min: inverted ? null : temp_min,
    temp_max: inverted ? null : temp_max,
    tags: (array(r.tags) as ({ tag?: unknown; confidence?: unknown } | null)[])
      .flatMap((t) => {
        const tag = text(t?.tag)
        const sure = ratio(t?.confidence)
        return tag && sure !== null ? [{ tag, confidence: sure }] : []
      })
      .slice(0, 8),
    search_keywords: texts(r.search_keywords, 6),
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
  temp_min: string
  temp_max: string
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
 * 色と季節は選択済みのものに足し、同じものは重ねない（「紺」と「ネイビー」も同じとみなす）。
 * addToLists が false なら、色と季節も空のときだけ入れる。本人が確かめて外したものを戻さないため
 */
export function fillFromRecognition(
  current: FillTarget,
  r: RecognitionResult,
  { addToLists = true }: { addToLists?: boolean } = {},
): { next: FillTarget; rows: FillRow[] } {
  const next = { ...current }
  const rows: FillRow[] = []
  const add = (label: string, key: keyof FillTarget, value: string, filled: boolean) => {
    // フォーマル度と気温の確信度は届かない
    const sure =
      key === 'formality' || key === 'temp_min' || key === 'temp_max' ? null : r.confidence[key]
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
    const open = addToLists || before.length === 0
    if (open) next.colors = parseColors([...before, ...r.colors].join(','))
    add('色', 'colors', r.colors.join('・'), open && next.colors.length > before.length)
  }
  fill('柄', 'pattern', r.pattern)
  fill('素材', 'material', r.material)
  if (r.season.length > 0) {
    const chosen = seasonKeys(current.season)
    const open = addToLists || current.season.length === 0
    const added = open ? r.season.filter((s) => !chosen.includes(s)) : []
    next.season = [...current.season, ...added]
    add('季節', 'season', seasonsLabel(r.season), added.length > 0)
  }
  fill('ブランド', 'brand', r.brand)
  if (r.formality !== null) {
    fill('フォーマル度', 'formality', String(r.formality), formalityLabel(r.formality))
  }
  const range = formatTempRange(r.temp_min, r.temp_max)
  if (range) {
    const min = current.temp_min || String(r.temp_min ?? '')
    const max = current.temp_max || String(r.temp_max ?? '')
    // 片方だけ入力済みのとき、もう片方を足して上下が逆になるなら入れない
    const fits = !min || !max || Number(min) <= Number(max)
    const filled = fits && (min !== current.temp_min || max !== current.temp_max)
    if (filled) Object.assign(next, { temp_min: min, temp_max: max })
    add('気温の目安', 'temp_min', range, filled)
  }
  return { next, rows }
}

/**
 * 保存済みの写真を読み直した結果の入れ方。特徴（素材・柄・フォーマル度・気温）は新しい結果に
 * 替え、ほかは空のときだけ入れる。AIが読み取れなかった特徴は、前の値を消さずに残す
 */
export function refreshFromRecognition(current: FillTarget, r: RecognitionResult): FillTarget {
  const hasTemp = r.temp_min !== null || r.temp_max !== null
  return fillFromRecognition(
    {
      ...current,
      ...(r.material && { material: '' }),
      ...(r.pattern && { pattern: '' }),
      ...(r.formality !== null && { formality: '' }),
      // 新旧の上限と下限が混ざらないよう、2つまとめて替える
      ...(hasTemp && { temp_min: '', temp_max: '' }),
    },
    r,
    { addToLists: false },
  ).next
}
