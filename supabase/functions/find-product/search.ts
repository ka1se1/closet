// 検索に使う手がかりの検査、検索語の組み立て、検索結果からの候補の取り出し。

export const MAX = {
  name: 80,
  short: 40,
  keyword: 60,
  colors: 5,
  tags: 8,
  keywords: 4,
  title: 120,
  url: 2000,
  candidates: 5,
}

/** 写真の認識結果の要約。上限は recognize-item が返す長さと件数に合わせてある */
export type ProductQuery = {
  name: string | null
  brand: string | null
  category: string | null
  pattern: string | null
  material: string | null
  colors: string[]
  tags: string[]
  search_keywords: string[]
}

export type Candidate = {
  title: string
  url: string
  /** 名前を知っている店だけ。ほかは null（画面ではドメインを出す） */
  shop: string | null
  /** 円。検索結果の抜粋から読んだ値なので、今の価格とは限らない */
  price: number | null
  /** 検索サービスがページから見つけた画像。商品の写真とは限らない */
  image_url: string | null
}

const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

// ------------------------------------------------------------- 入力の検査

/**
 * 検索の手がかりを取り出す。切り詰めずに、長すぎるもの・多すぎるもの・改行を含むものは
 * 全体を断る（null）。認識結果にはありえない形で、別の指示を混ぜ込もうとしたものとみなす
 */
export function parseQuery(body: unknown): ProductQuery | null {
  const q = record(record(body).query)
  let valid = true
  const text = (v: unknown, max: number): string | null => {
    if (v === null || v === undefined) return null
    if (typeof v !== 'string' || [...v].length > max || /[\p{Cc}\u2028\u2029]/u.test(v)) {
      valid = false
      return null
    }
    return v.trim() || null
  }
  const texts = (v: unknown, max: number, count: number): string[] => {
    if (v === null || v === undefined) return []
    if (!Array.isArray(v) || v.length > count) {
      valid = false
      return []
    }
    return v.flatMap((x) => text(x, max) ?? [])
  }
  const query: ProductQuery = {
    name: text(q.name, MAX.name),
    brand: text(q.brand, MAX.short),
    category: text(q.category, MAX.short),
    pattern: text(q.pattern, MAX.short),
    material: text(q.material, MAX.short),
    colors: texts(q.colors, MAX.short, MAX.colors),
    tags: texts(q.tags, MAX.short, MAX.tags),
    search_keywords: texts(q.search_keywords, MAX.keyword, MAX.keywords),
  }
  return valid && (query.name || query.search_keywords.length > 0) ? query : null
}

/**
 * 検索語。ブランド・名前・1つめの検索語をつなぎ、同じ語は1回にする。
 * 素材や柄まで足すと絞りすぎるので、色だけを、検索語がないときに補う。
 * 「通販」は、紹介記事より日本の商品ページを出やすくするため
 */
export function buildSearchText(query: ProductQuery): string {
  const words = new Map<string, string>()
  for (const part of [query.brand, query.name, query.search_keywords[0] ?? query.colors[0], '通販']) {
    for (const word of part?.split(/\s+/).filter(Boolean) ?? []) {
      const key = word.normalize('NFKC').toLowerCase()
      if (!words.has(key)) words.set(key, word)
    }
  }
  return [...words.values()].join(' ')
}

// ------------------------------------------------------------- URLの選別

/** 商品ページを置いていないサイト。サブドメインも含む */
const EXCLUDED_HOSTS = [
  'google.com', 'google.co.jp', 'youtube.com', 'youtu.be', 'instagram.com', 'facebook.com',
  'twitter.com', 'x.com', 'threads.net', 'threads.com', 'tiktok.com', 'pinterest.com',
  'pinterest.jp', 'line.me', 'reddit.com', 'note.com', 'ameblo.jp', 'hatenablog.com',
  'wikipedia.org',
]
const PRODUCT_SEGMENT = /^(?:products?|goods|items?|detail|dp)$/i
const SEARCH_SEGMENT = /^(?:search|searches|blogs?|news|magazine|articles?)$/i
const LISTING_SEGMENT = /^(?:s|lists?|category|categories|collections?|ranking|brands?|tags?|features?)$/i
const SEARCH_PARAM = /^(?:q|query|keywords?|search|search_?word)$/i
/** 広告などの計測用。同じページが別のURLに見えるのを防ぐ */
const TRACKING_PARAM = /^(?:utm_.+|gclid|gbraid|wbraid|fbclid|yclid|srsltid)$/i

/** 商品ページらしいURLなら、計測用の部分を除いて返す。違えば null */
export function productUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || input.length > MAX.url) return null
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  // import-url が読み取れる形に合わせる
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
  const host = url.hostname.toLowerCase()
  if (EXCLUDED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null
  if (host.startsWith('search.')) return null

  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key)
  }
  const segments = url.pathname.split('/').filter(Boolean)
  const params = [...url.searchParams.keys()]
  if (segments.length === 0 && params.length === 0) return null // トップページ
  if (segments.some((s) => SEARCH_SEGMENT.test(s))) return null
  // 「/products」で終わり、商品を指す引数もなければ一覧
  if (params.length === 0 && /^(?:products|goods|items)$/i.test(segments.at(-1) ?? '')) return null
  // 「/collections/x/products/y」や「/dp/x?keywords=…」は商品ページ
  if (!segments.some((s) => PRODUCT_SEGMENT.test(s))) {
    if (segments.some((s) => LISTING_SEGMENT.test(s))) return null
    if (params.some((p) => SEARCH_PARAM.test(p))) return null
  }
  return url
}

/** 場所（ドメインとパス）を比べるための形。www・末尾の/・文字の表し方の違いを無視する */
function placeKey(url: URL): string {
  let path = url.pathname.replace(/\/+$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // 読めない表記は、そのまま比べる
  }
  return `${url.hostname.toLowerCase().replace(/^www\./, '')}${path}`
}

/** 同じページかを比べるための形。placeKey に加えて、引数の順の違いを無視する */
function urlKey(url: URL): string {
  const params = new URLSearchParams(url.searchParams)
  params.sort()
  return `${placeKey(url)}?${params}`
}

// ------------------------------------------------------------- 応答の読み取り

function clean(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  if (!s || /^(?:null|none|n\/a|unknown|不明|なし)$/i.test(s)) return null
  return [...s].slice(0, max).join('').trim()
}

/** ドメインから名前が分かる店。サブドメインも含み、先に合ったものを使う */
const SHOPS: [host: string, name: string][] = [
  ['brandavenue.rakuten.co.jp', 'Rakuten Fashion'],
  ['item.rakuten.co.jp', '楽天市場'],
  ['shopping.yahoo.co.jp', 'Yahoo!ショッピング'],
  ['amazon.co.jp', 'Amazon'],
  ['zozo.jp', 'ZOZOTOWN'],
  ['uniqlo.com', 'ユニクロ'],
  ['gu-global.com', 'GU'],
  ['mercari.com', 'メルカリ'],
]

function shopName({ hostname }: URL): string | null {
  return SHOPS.find(([host]) => hostname === host || hostname.endsWith(`.${host}`))?.[1] ?? null
}

/**
 * 抜粋から価格を読む。書かれている金額が1つだけで、「価格」か「税込」が添えてあるときに限る。
 * 送料・値引き・ほかの商品の金額と取り違えるくらいなら、null にする
 */
export function readPrice(content: unknown): number | null {
  if (typeof content !== 'string') return null
  const text = content.normalize('NFKC') // 全角の数字と記号を半角にそろえる
  const amounts = new Set<number>()
  let labeled = false
  for (const m of text.matchAll(/(?<![\d,.万千])(?:¥\s*(\d[\d,]*)(?![\d,.万千])|(\d[\d,]*)\s*円)/g)) {
    const before = text.slice(Math.max(0, m.index - 12), m.index)
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 12)
    amounts.add(Number((m[1] ?? m[2]).replaceAll(',', '')))
    if (/送料|(?:参考|通常|小売|元の?)価格[^\d]*$|CN$/.test(before)) return null
    if (/^\s*(?:\(?税込み?\)?)?\s*(?:以上|以下|未満|~|〜|から|OFF|オフ|引|割|分|相当)/i.test(after)) return null
    if (/(?:価格|税込み?)[\s:)]*$/.test(before) || /^\s*\(?税込/.test(after)) labeled = true
  }
  const [price] = amounts
  return labeled && amounts.size === 1 && price > 0 && price < 1e8 ? price : null
}

/** 商品の写真ではない画像（ロゴ・アイコン・読み込み中の仮の画像など）に使われる言葉 */
const NOT_PHOTO =
  /logo|icon(?!ic)|sprite|placeholder|spacer|blank(?!et)|loading|dummy|no[-_]?(?:image|img|photo)|now[-_]?printing|coming[-_]?soon|\.(?:svg|ico)$/i

/** 宣伝やお知らせの画像に使われる言葉。商品の写真のこともあるので、品番が同じなら後回しにとどめる */
const PROMOTION = /pop[-_]?up|banner|bnr|campaign|promo|coupon/
/** お知らせの小窓。素材の名前（モダール）でもあるので、商品用の置き場所のものも後回しにとどめる */
const MODAL = /modal/

/** 画像ではないファイルの拡張子。拡張子のない画像や、.php などで画像を返すURLもあるので、確かなものだけ */
const NOT_IMAGE_FILE = /\.(?:html?|pdf|js|css|json|xml|mp4|webm|mov)$/i

/** ページのURLにある品番らしい部分（JI2725 など）。画像のURLにもあれば、その商品の写真とみなせる */
function productCodes({ pathname, search }: URL): string[] {
  const text = `${pathname} ${search}`.toLowerCase().replace(/%[\da-f]{2}/g, ' ')
  const words = (text.match(/[a-z\d]{5,}/g) ?? []).filter((w) => /\d/.test(w))
  return [...words, ...(text.match(/\d{5,}/g) ?? [])]
}

/**
 * ページの画像から、商品の写真らしいものを1つ選ぶ。品番が同じもの、商品用の置き場所のもの、の順に
 * 優先し、差がなければ先にあるもの。宣伝などの画像しかなければ null。images は、URLの配列と { url } の配列のどちらでもよい
 */
export function pickImage(images: unknown, page: URL): string | null {
  if (!Array.isArray(images)) return null
  const codes = productCodes(page)
  const pagePlace = placeKey(page)
  let best: { href: string; score: number } | null = null
  for (const image of images as unknown[]) {
    const input = typeof image === 'string' ? image : record(image).url
    if (typeof input !== 'string' || input.length > MAX.url) continue
    let url: URL
    try {
      url = new URL(input.trim())
    } catch {
      continue
    }
    // import-url が取得できる形に合わせる
    if (url.protocol !== 'https:' || url.port || url.username || url.password) continue
    if (url.href.length > MAX.url) continue
    // ページ自身のURLが混ざることがある。計測用などの引数だけが違っても、ページとみなす
    if (placeKey(url) === pagePlace || NOT_IMAGE_FILE.test(url.pathname)) continue
    // 店のドメイン名に含まれる言葉では判断しない
    if (NOT_PHOTO.test(url.pathname) || NOT_PHOTO.test(url.search)) continue
    const path = `${url.pathname}${url.search}`.toLowerCase()
    const sameCode = codes.some((c) => path.includes(c))
    const productPlace = /product|goods|item/.test(path)
    const promotion = PROMOTION.test(path)
    const modal = MODAL.test(path)
    if (!sameCode && (promotion || (modal && !productPlace))) continue
    const score =
      (sameCode ? 4 : 0) +
      (productPlace ? 2 : 0) -
      (promotion || modal || path.includes('avatar') ? 3 : 0) -
      (/thumb/.test(path) ? 1 : 0)
    if (!best || score > best.score) best = { href: url.href, score }
  }
  return best?.href ?? null
}

/** 検索結果の件数（ログ用）と、商品ページらしいものだけの候補。形が想定外なら null */
export function readResults(body: unknown): { found: number; candidates: Candidate[] } | null {
  const { results } = record(body)
  if (!Array.isArray(results)) return null
  const out = new Map<string, Candidate>()
  for (const r of results.map(record)) {
    const url = productUrl(r.url)
    const title = clean(r.title, MAX.title)
    if (!url || !title || out.has(urlKey(url))) continue
    out.set(urlKey(url), {
      title,
      url: url.href,
      shop: shopName(url),
      price: readPrice(r.content),
      image_url: pickImage(r.images, url),
    })
    if (out.size === MAX.candidates) break
  }
  return { found: results.length, candidates: [...out.values()] }
}
