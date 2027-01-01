// フォームの「変えたかどうか」の判定。離脱の確認と、変えた項目だけの保存の両方で使う。

/** 空文字・空の配列・null を同じ「未入力」とみなし、前後の空白は無視する */
function comparable(v: unknown): unknown {
  if (typeof v === 'string') return v.trim() || null
  if (Array.isArray(v)) return v.length > 0 ? JSON.stringify(v) : null
  return v ?? null
}

export const sameValue = (a: unknown, b: unknown) => comparable(a) === comparable(b)

/** next のうち、previous と違う項目だけを返す */
export function changedFields<T extends object>(previous: T, next: T): Partial<T> {
  const changed: Partial<T> = {}
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (!sameValue(previous[key], next[key])) changed[key] = next[key]
  }
  return changed
}

export const hasChanges = <T extends object>(previous: T, next: T) =>
  Object.keys(changedFields(previous, next)).length > 0
