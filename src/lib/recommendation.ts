import type { Json } from './database.types'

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
