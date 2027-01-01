import { FunctionsHttpError } from '@supabase/supabase-js'
import type { ImportedProduct } from './types'

/** Edge Function が返した、利用者向けの理由。なければ null */
export async function functionMessage(e: unknown): Promise<string | null> {
  if (!(e instanceof FunctionsHttpError)) return null
  const body: unknown = await (e.context as Response).json().catch(() => null)
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message
  return typeof message === 'string' ? message : null
}

/** Edge Function の失敗を、手入力に進めると分かる文言にする */
export async function importErrorMessage(e: unknown): Promise<string> {
  const message = (await functionMessage(e)) ?? '商品ページの読み取り機能につながりませんでした。'
  return `${message}下の欄に手で入力して保存できます。`
}

export async function siteImageErrorMessage(e: unknown): Promise<string> {
  return `サイトの画像を取得できませんでした。${(await functionMessage(e)) ?? ''}`
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** 応答の形を確かめる。想定外なら null */
export function parseImported(body: unknown): ImportedProduct | null {
  const p = (body as { product?: Record<string, unknown> } | null)?.product
  const url = text(p?.url)
  if (!p || !url) return null
  return {
    url,
    name: text(p.name),
    brand: text(p.brand),
    image_url: text(p.image_url),
    price: typeof p.price === 'number' && p.price >= 0 ? p.price : null,
    currency: text(p.currency),
    site_name: text(p.site_name),
  }
}

/** フォームの「購入価格（円）」に入れられる値。円以外の価格は入れない */
export function priceInYen(p: ImportedProduct): number | null {
  if (p.price === null || (p.currency !== null && p.currency !== 'JPY')) return null
  return Math.round(p.price)
}
