import { safeHttpUrl } from './format'
import { functionMessage } from './importUrl'
import type { RecognitionResult } from './recognize'
import type { ImportedProduct } from './types'

/** Edge Function find-product が返す、商品ページの候補 */
export type ProductCandidate = {
  title: string
  url: string
  shop: string | null
  /** 検索で見つかった画像。商品ページから写真を読み取れないときに使う */
  image_url: string | null
  /** 元の写真とどれだけ似ているか（0〜1）。見比べていなければ null */
  similarity: number | null
}

/** これより低ければ、別の商品かもしれないと知らせる。採点の基準では、0.4 が「柄も色も近いが別の商品」 */
export const LOW_SIMILARITY = 0.5

/**
 * 写真と見比べたのに、よく似た候補がなかったか。見比べていない候補が混ざっていても、似ているとは
 * 言えないので同じに扱う。1件も見比べていなければ、そのことを別に知らせているので false
 */
export function lacksCloseMatch(candidates: Pick<ProductCandidate, 'similarity'>[]): boolean {
  const scores = candidates.flatMap((c) => c.similarity ?? [])
  return scores.length > 0 && Math.max(...scores) < LOW_SIMILARITY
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

/** 名前も検索語もヒントもなければ、探しようがない */
export const canFindProducts = (r: RecognitionResult, hint = '') =>
  r.name !== null || r.search_keywords.length > 0 || hint !== ''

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
    const image_url = safeHttpUrl(text(c?.image_url))
    const score = c?.similarity
    const similarity =
      typeof score === 'number' && Number.isFinite(score) ? Math.min(1, Math.max(0, score)) : null
    found.set(url, { title, url, shop: text(c?.shop), image_url, similarity })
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
  return {
    title: product?.name ?? c.title,
    shop: product?.site_name ?? c.shop ?? new URL(c.url).hostname.replace(/^www\./, ''),
    image: safeHttpUrl(product?.image_url ?? null) ?? c.image_url,
  }
}

/**
 * 選んだ候補からフォームに入れる内容。商品ページを読み取れていればそれを使い、足りない写真だけを
 * 検索時のもので補う。読み取れなければ検索時の情報を使う
 */
export function toPickedProduct(c: ProductCandidate, product: ImportedProduct | null): ImportedProduct {
  if (product) return { ...product, image_url: safeHttpUrl(product.image_url) ?? c.image_url }
  return { url: c.url, name: c.title, brand: null, image_url: c.image_url, site_name: c.shop }
}
