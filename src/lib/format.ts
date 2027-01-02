function parseDate(value: string | null): Date | null {
  if (!value) return null
  // 日付のみの文字列は、タイムゾーンでずれないよう端末の時刻として組み立てる
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

export function formatDate(value: string | null): string | null {
  const d = parseDate(value)
  if (!d) return value || null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`
}

/** 端末の日付を YYYY-MM-DD で返す。DB の current_date は UTC なので使わない */
export function dateKey(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** value から now までの日数（日付単位）。読めない値は null */
export function daysSince(value: string | null, now = new Date()): number | null {
  const d = parseDate(value)
  if (!d) return null
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())
  return Math.round((day(now) - day(d)) / 86400000)
}

/** 曜日1文字（日〜土） */
export function weekday(value: string | null): string | null {
  const d = parseDate(value)
  return d && '日月火水木金土'[d.getDay()]
}

/** 「1月1日 金曜日」。今年以外は年も付ける */
export function formatLongDate(value: string | null, now = new Date()): string | null {
  const d = parseDate(value)
  if (!d) return null
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}年`
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${weekday(value)}曜日`
}

/** 「1月1日 9:05」。今年以外は年も付ける */
export function formatDateTime(time: number, now = new Date()): string {
  const d = new Date(time)
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}年`
  const minutes = String(d.getMinutes()).padStart(2, '0')
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${minutes}`
}

/** 1回着るごとの金額。価格が未登録か、まだ着ていなければ null */
export function costPerWear(price: number | null, wearCount: number | null): number | null {
  return price === null || !wearCount ? null : Math.round(price / wearCount)
}

export function formatPrice(value: number | null): string | null {
  return value === null ? null : `¥${value.toLocaleString('ja-JP')}`
}

export function formatTempRange(min: number | null, max: number | null): string | null {
  if (min === null && max === null) return null
  if (min === null) return `${max}℃ 以下`
  if (max === null) return `${min}℃ 以上`
  return `${min} – ${max}℃`
}

/** http(s) の URL だけを返す（javascript: 等をリンクにしない） */
export function safeHttpUrl(value: string | null): string | null {
  if (!value) return null
  try {
    const u = new URL(value.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}
