import { resolveColor } from './colors'
import type { Json } from './database.types'
import { daysSince } from './format'
import { seasonKeys, slotOf, type Slot } from './labels'
import type { ClosetItem, Recommendation } from './types'
import type { Weather } from './weather'

export type ParsedRecommendation = {
  itemIds: string[]
  roles: Map<string, string>
  score: number | null
  matchRate: number | null
  colorNote: string | null
  reason: string | null
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/** payload は自由形式の jsonb なので、想定外の形でも落ちないように読む */
export function parsePayload(payload: Json | null): ParsedRecommendation {
  const p = obj(payload)
  const roles = new Map<string, string>()
  for (const [k, v] of Object.entries(obj(p.roles))) {
    if (typeof v === 'string') roles.set(k.replace(/^#/, ''), v)
  }
  const ids = Array.isArray(p.item_ids) ? p.item_ids : []
  const rate = num(p.match_rate)
  return {
    itemIds: [...new Set(ids.filter((x): x is string => typeof x === 'string'))],
    roles,
    score: num(p.score),
    matchRate: rate === null ? null : Math.round(rate <= 1 ? rate * 100 : rate),
    colorNote: str(p.color_note),
    reason: str(p.reason),
  }
}

/** 今日（端末の日付）に作られた「今日のコーデ」か。旅行など、ほかの種類は含めない */
export const isTodayRecommendation = (
  rec: Pick<Recommendation, 'type' | 'created_at'>,
  now = new Date(),
) => rec.type === 'today' && daysSince(rec.created_at, now) === 0

// ---------------------------------------------------------------- ルールベースの提案
//
// 条件（気温・季節・フォーマル度）に合わない服を外し、残りの組み合わせを採点して上位を返す。
// 点数は組み合わせどうしを比べるための目安で、絶対的な良し悪しではない。

export type Style = 'casual' | 'smart' | 'formal'

export const STYLES: [Style, string][] = [
  ['casual', '普段'],
  ['smart', 'きれいめ'],
  ['formal', 'フォーマル'],
]

/** フォーマル度（1〜5）の狙いと、許す範囲 */
const STYLE_RANGE: Record<Style, { target: number; min: number; max: number }> = {
  casual: { target: 2, min: 1, max: 3 },
  smart: { target: 3, min: 2, max: 4 },
  formal: { target: 5, min: 3, max: 5 },
}

export type Suggestion = {
  /** アイテムIDをつないだもの。同じ組み合わせなら同じ値 */
  key: string
  items: ClosetItem[]
  score: number
  reasons: string[]
  /** 気温の目安が未入力で、カテゴリや素材から推定した服 */
  estimated: ClosetItem[]
}

export type SuggestResult = {
  suggestions: Suggestion[]
  /** 候補が足りない理由。組めた場合でも、合うアウターがないときなどに入る */
  shortages: string[]
}

type Range = [min: number, max: number]
type Rule = [pattern: RegExp, range: Range]

// 名前と素材から当てる気温の目安。上から順に、最初に当たったものを使う
const TEMP_RULES: Record<Slot, { rules: Rule[]; fallback: Range }> = {
  top: {
    rules: [
      [/ニット|セーター|ウール|カシミヤ|フリース|スウェット|パーカー|裏起毛|wool|knit/i, [-5, 18]],
      [/半袖|tシャツ|ポロ|タンク|リネン|麻|ユニフォーム|t-shirt|linen/i, [18, 40]],
    ],
    fallback: [3, 28],
  },
  onepiece: {
    rules: [
      [/ニット|ウール|wool|knit/i, [-5, 18]],
      [/リネン|麻|ノースリーブ|linen/i, [20, 40]],
    ],
    fallback: [10, 30],
  },
  bottom: {
    rules: [
      [/ショート|ハーフ|短パン|リネン|麻|shorts|linen/i, [20, 40]],
      [/ウール|コーデュロイ|フリース|裏起毛|wool|corduroy/i, [-10, 20]],
    ],
    fallback: [-5, 30],
  },
  outer: {
    rules: [
      [/ダウン|ウール|カシミヤ|ボア|フリース|コート|中綿|down|wool|coat/i, [-10, 13]],
      [/ナイロン|デニム|リネン|カーディガン|シャツジャケット|アンセム|nylon|denim/i, [6, 21]],
    ],
    fallback: [0, 17],
  },
  shoes: {
    rules: [
      [/サンダル|sandal/i, [22, 40]],
      [/ブーツ|boot/i, [-10, 22]],
    ],
    fallback: [-10, 40],
  },
}

const FORMALITY_RULES: [RegExp, number][] = [
  [/スーツ|礼服|タキシード|袴|喪服|suit/i, 5],
  [/スラックス|革靴|ローファー|ネクタイ|ブレザー|slacks|loafer/i, 4],
  [/オックスフォード|ブラウス|コート|テーパード|ジャケパン|チノ|oxford|coat/i, 3],
  [/ユニフォーム|ジャージ|スウェット|パーカー|サンダル|ショート|uniform|hoodie/i, 1],
  [/スニーカー|デニム|ジーンズ|tシャツ|ボンバー|サンバ|sneaker|denim|jeans/i, 2],
]

const describe = (item: ClosetItem) => `${item.name ?? ''} ${item.material ?? ''}`

/** 気温の目安。片側だけ入力されているときは、その側だけを制限とみなす */
export function tempRange(item: ClosetItem, slot: Slot): { range: Range; estimated: boolean } {
  if (item.temp_min !== null || item.temp_max !== null) {
    return { range: [item.temp_min ?? -50, item.temp_max ?? 60], estimated: false }
  }
  const { rules, fallback } = TEMP_RULES[slot]
  const hit = rules.find(([pattern]) => pattern.test(describe(item)))
  return { range: hit ? hit[1] : fallback, estimated: true }
}

const formalityOf = (item: ClosetItem) =>
  item.formality ?? FORMALITY_RULES.find(([p]) => p.test(describe(item)))?.[1] ?? null

/** 今の季節と、変わり目の月だけ許す隣の季節 */
function seasonsOf(now: Date): { current: string; near: string | null } {
  const order = ['winter', 'spring', 'summer', 'autumn']
  const month = now.getMonth() // 0 = 1月
  const index = Math.floor(((month + 1) % 12) / 3)
  const position = ((month + 1) % 12) % 3 // 0 = 季節の最初の月
  const near = position === 0 ? order[(index + 3) % 4] : position === 2 ? order[(index + 1) % 4] : null
  return { current: order[index], near }
}

type Candidate = {
  item: ClosetItem
  slot: Slot
  score: number
  formality: number | null
  estimated: boolean
  idleDays: number | null
  /** 気温の目安からのずれ。正なら今日は暑すぎ、負なら寒すぎ、0なら範囲内 */
  tempGap: number
  color: string | null
  neutral: boolean
}
type Rejection = '気温' | '季節' | 'フォーマル度'
type Conditions = { weather: Weather; style: Style; now: Date }

const NEUTRALS = new Set([
  '白', 'オフホワイト', '黒', 'グレー', 'チャコール', 'ライトグレー', 'シルバー',
  'ネイビー', 'ベージュ', 'インディゴ', '茶', 'キャメル',
])

/** 一日の気温の代表値。最高と最低の中間 */
const dayMean = (w: Weather) => (w.high + w.low) / 2

function evaluate(item: ClosetItem, slot: Slot, c: Conditions): Candidate | Rejection {
  let score = 0

  const { range, estimated } = tempRange(item, slot)
  const mean = dayMean(c.weather)
  const gap = Math.max(range[0] - mean, mean - range[1], 0)
  // 目安は幅のあるものなので少しは許し、外れた分だけ減点する。推定値は当てにならない分ゆるめる
  if (gap > (estimated ? 6 : 3)) return '気温'
  score -= gap * 3

  const seasons = seasonKeys(item.season)
  const { current, near } = seasonsOf(c.now)
  if (seasons.length === 0) score -= 2
  else if (!seasons.includes(current)) {
    if (!near || !seasons.includes(near)) return '季節'
    score -= 5
  }

  const formality = formalityOf(item)
  const style = STYLE_RANGE[c.style]
  if (formality === null) score -= 3
  else if (formality < style.min || formality > style.max) return 'フォーマル度'
  else score -= Math.abs(formality - style.target) * 4

  // 靴とアウターは続けて使うのが普通なので、減点を弱める
  const weight = slot === 'shoes' || slot === 'outer' ? 0.3 : 1
  const idleDays = daysSince(item.last_worn_at, c.now)
  if (idleDays === null) score += item.wear_count ? 0 : 5
  else if (idleDays <= 1) score -= 15 * weight
  else if (idleDays <= 3) score -= 10 * weight
  else if (idleDays <= 6) score -= 4 * weight
  else if (idleDays >= 30) score += 6

  if (c.weather.rainy) {
    if (/防水|撥水|ゴアテックス|レイン|gore|rain/i.test(describe(item))) score += 6
    else if (slot === 'shoes' && /レザー|革|スエード|サンダル|leather|suede/i.test(describe(item))) {
      score -= 12
    }
  }

  const color = item.colors?.[0] ? resolveColor(item.colors[0]).label : null
  return {
    item,
    slot,
    score,
    formality,
    estimated,
    idleDays,
    tempGap: mean > range[1] ? gap : -gap,
    color,
    neutral: color !== null && NEUTRALS.has(color),
  }
}

const SLOT_LABEL: Record<Slot, string> = {
  top: 'トップス',
  bottom: 'ボトムス',
  shoes: '靴',
  outer: 'アウター',
  onepiece: 'ワンピース',
}

/** 組み合わせの数が増えすぎないよう、役割ごとに点の高いものだけを使う */
const MAX_PER_SLOT = 12

function scoreLook(parts: Candidate[], c: Conditions): Suggestion {
  let score = 75 + parts.reduce((sum, p) => sum + p.score, 0)
  const reasons: string[] = []

  const outer = parts.find((p) => p.slot === 'outer')
  const range = `最高${c.weather.high}℃・最低${c.weather.low}℃`
  reasons.push(
    outer
      ? `${range}なので、${outer.item.name || 'アウター'}を重ねます。`
      : `${range}の日向けの組み合わせです。`,
  )
  const off = parts.find((p) => p.tempGap !== 0)
  if (off) {
    const name = off.item.name || SLOT_LABEL[off.slot]
    reasons.push(`${name}は、今日には少し${off.tempGap > 0 ? '暑い' : '寒い'}かもしれません。`)
  }

  const strong = [...new Set(parts.filter((p) => p.color && !p.neutral).map((p) => p.color!))]
  const unknownColor = parts.some((p) => p.color === null)
  if (strong.length > 1) {
    score -= 8 * (strong.length - 1)
    reasons.push(`${strong.join('と')}を合わせた、色の多い組み合わせです。`)
  } else if (strong.length === 1) {
    score += 5
    reasons.push(`${strong[0]}を1点だけ効かせた配色です。`)
  } else if (!unknownColor) {
    score += 5
    reasons.push('落ち着いた色だけでまとめた配色です。')
  }

  const top = parts.find((p) => p.slot === 'top')
  const bottom = parts.find((p) => p.slot === 'bottom')
  if (top?.formality && bottom?.formality) {
    const diff = Math.abs(top.formality - bottom.formality)
    if (diff >= 2) {
      score -= (diff - 1) * 10
      reasons.push('上下のきちんと感に差があります。')
    }
  }

  // 久しぶりの服を1点だけ紹介する
  const rested = parts
    .filter((p) => (p.idleDays === null ? !p.item.wear_count : p.idleDays >= 30))
    .sort((a, b) => (b.idleDays ?? Infinity) - (a.idleDays ?? Infinity))[0]
  if (rested) {
    const name = rested.item.name || SLOT_LABEL[rested.slot]
    reasons.push(
      rested.idleDays === null
        ? `${name}は、まだ着た記録がありません。`
        : `${name}は${rested.idleDays}日ぶりです。`,
    )
  }
  if (c.weather.rainy) {
    const chance = c.weather.rain === null ? '雨の予定です' : `降水確率${c.weather.rain}%`
    reasons.push(`${chance}。傘を忘れずに。`)
  }

  return {
    key: parts.map((p) => p.item.id).join('+'),
    items: parts.map((p) => p.item),
    score: Math.max(0, Math.min(100, Math.round(score))),
    reasons,
    estimated: parts.filter((p) => p.estimated).map((p) => p.item),
  }
}

export function suggestOutfits(
  items: ClosetItem[],
  { weather, style, now = new Date() }: { weather: Weather; style: Style; now?: Date },
  limit = 3,
): SuggestResult {
  const c: Conditions = { weather, style, now }
  const pools: Record<Slot, Candidate[]> = { outer: [], top: [], onepiece: [], bottom: [], shoes: [] }
  const rejected: Record<Slot, Rejection[]> = { outer: [], top: [], onepiece: [], bottom: [], shoes: [] }
  for (const item of items) {
    const slot = slotOf(item.category)
    if (!slot) continue
    const result = evaluate(item, slot, c)
    if (typeof result === 'string') rejected[slot].push(result)
    else pools[slot].push(result)
  }
  for (const slot of Object.keys(pools) as Slot[]) {
    pools[slot] = pools[slot].sort((a, b) => b.score - a.score).slice(0, MAX_PER_SLOT)
  }

  function shortage(slot: Slot): string {
    const reasons = rejected[slot]
    if (reasons.length === 0) return `${SLOT_LABEL[slot]}が登録されていません。`
    const counts = [...new Set(reasons)].map(
      (r) => `${r} ${reasons.filter((x) => x === r).length}点`,
    )
    return `${SLOT_LABEL[slot]}は${reasons.length}点ありますが、条件に合いません（合わない理由: ${counts.join('、')}）。`
  }

  const shortages: string[] = []
  // ワンピースがあれば、トップスとボトムスはなくても組める
  const bases: Candidate[][] = [
    ...pools.top.flatMap((t) => pools.bottom.map((b) => [t, b])),
    ...pools.onepiece.map((o) => [o]),
  ]
  if (bases.length === 0) {
    if (pools.top.length === 0) shortages.push(shortage('top'))
    if (pools.bottom.length === 0) shortages.push(shortage('bottom'))
  }
  if (pools.shoes.length === 0) shortages.push(shortage('shoes'))

  const mean = dayMean(weather)
  const needsOuter = mean < 13
  let outers: (Candidate | null)[] = [null]
  if (needsOuter && pools.outer.length > 0) outers = pools.outer
  else if (needsOuter) shortages.push(shortage('outer'))
  else if (mean < 18) outers = [null, ...pools.outer]

  const ranked = bases
    .flatMap((base) =>
      pools.shoes.flatMap((shoes) =>
        outers.map((outer) => scoreLook([...(outer ? [outer] : []), ...base, shoes], c)),
      ),
    )
    .sort((a, b) => b.score - a.score)

  // 靴だけ違うような似た案が並ばないよう、すでに選んだ服と重なる分を引きながら選ぶ
  const suggestions: Suggestion[] = []
  const rest = [...ranked]
  while (suggestions.length < limit && rest.length > 0) {
    const used = new Set(suggestions.flatMap((s) => s.items.map((i) => i.id)))
    const value = (s: Suggestion) => s.score - 6 * s.items.filter((i) => used.has(i.id)).length
    let best = 0
    for (let i = 1; i < rest.length; i++) if (value(rest[i]) > value(rest[best])) best = i
    suggestions.push(...rest.splice(best, 1))
  }
  if (suggestions.length > 0 && suggestions.length < limit) {
    shortages.push(`条件に合う組み合わせは${suggestions.length}通りだけでした。`)
  }
  return { suggestions, shortages }
}
