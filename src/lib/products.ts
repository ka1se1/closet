import { formatPrice, safeHttpUrl } from './format'
import { functionMessage, priceInYen } from './importUrl'
import type { RecognitionResult } from './recognize'
import type { ImportedProduct } from './types'

/** Edge Function find-product が返す、商品ページの候補 */
export type ProductCandidate = {
  title: string
  url: string
  shop: string | null
  /** 円。検索結果の抜粋から読んだ値なので、表示だけに使い、フォームには入れない */
  price: number | null
  /** 検索で見つかった画像。商品ページから写真を読み取れないときに使う */
  image_url: string | null
}

export type FoundProducts = {
  candidates: ProductCandidate[]
  /** Google の Search Suggestions のHTML。隔離した枠の中にだけ表示する。今の検索（Tavily）では常に空 */
  suggestions: string[]
}

/** 検索の手がかりにする、認識結果の要約 */
export function toProductQuery(r: RecognitionResult) {
  const { name, brand, category, pattern, material, colors, search_keywords } = r
  return {
    name, brand, category, pattern, material, colors, search_keywords,
    tags: r.tags.map((t) => t.tag),
  }
}

/** 名前も検索語もなければ、探しようがない */
export const canFindProducts = (r: RecognitionResult) =>
  r.name !== null || r.search_keywords.length > 0

/** 応答の形を確かめる。想定外なら null */
export function parseProducts(body: unknown): FoundProducts | null {
  const { candidates: list, search_suggestions: html } = (body ?? {}) as Record<string, unknown>
  if (!Array.isArray(list)) return null
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const found = new Map<string, ProductCandidate>()
  for (const c of list as (Record<string, unknown> | null)[]) {
    const title = text(c?.title)
    const url = safeHttpUrl(text(c?.url))
    if (!title || !url || found.has(url)) continue
    const price = typeof c?.price === 'number' && c.price > 0 ? Math.round(c.price) : null
    const image_url = safeHttpUrl(text(c?.image_url))
    found.set(url, { title, url, shop: text(c?.shop), price, image_url })
  }
  return {
    candidates: [...found.values()].slice(0, 5),
    suggestions: Array.isArray(html)
      ? html.filter((h): h is string => typeof h === 'string' && h.trim() !== '')
      : [],
  }
}

/**
 * Search Suggestions を iframe の srcDoc に入れる文書にする。HTML自体は変えない。
 * リンクは新しいタブで開く（Google のページは枠の中に表示できないため）
 */
export const suggestionDocument = (html: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:"><base target="_blank"><style>body{margin:0}</style></head><body>${html}</body></html>`

/** Edge Function の失敗を、ほかの探し方に進めると分かる文言にする */
export async function productsErrorMessage(e: unknown): Promise<string> {
  const message = (await functionMessage(e)) ?? '商品候補の検索につながりませんでした。'
  return `${message}下のリンクから探して、商品ページのURLを貼ることもできます。`
}

/** 候補の表示内容。商品ページを読み取れていれば、そちらを優先する */
export function describeCandidate(c: ProductCandidate, product: ImportedProduct | null) {
  const price = product && priceInYen(product)
  return {
    title: product?.name ?? c.title,
    shop: product?.site_name ?? c.shop ?? new URL(c.url).hostname.replace(/^www\./, ''),
    price:
      formatPrice(price) ?? (c.price === null ? null : `${formatPrice(c.price)}（検索時の情報）`),
    image: safeHttpUrl(product?.image_url ?? null) ?? c.image_url,
  }
}

/**
 * 選んだ候補からフォームに入れる内容。商品ページを読み取れていればそれを使い、足りない写真だけを
 * 検索時のもので補う。読み取れなければ検索時の情報を使うが、価格は今の価格とは限らないので入れない
 */
export function toPickedProduct(c: ProductCandidate, product: ImportedProduct | null): ImportedProduct {
  if (product) return { ...product, image_url: safeHttpUrl(product.image_url) ?? c.image_url }
  return {
    url: c.url, name: c.title, brand: null, image_url: c.image_url,
    price: null, currency: null, site_name: c.shop,
  }
}
