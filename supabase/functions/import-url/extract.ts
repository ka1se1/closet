// 商品ページのHTMLから、名前・ブランド・画像・価格を読み取る純関数。
// vitest からも読み込むため、Deno 固有の API は使わない。

export type Product = {
  name: string | null
  brand: string | null
  image_url: string | null
  price: number | null
  currency: string | null
  site_name: string | null
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', yen: '¥', copy: '©', reg: '®',
  trade: '™', ndash: '–', mdash: '—', hellip: '…', middot: '·', eacute: 'é', uuml: 'ü', ouml: 'ö',
}

export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
}

const clean = (v: unknown, max = 200): string | null => {
  if (typeof v !== 'string') return null
  // 長大な文字列を正規表現にかけないよう、先に切る
  const s = decodeEntities(v.slice(0, 2000)).replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

/** タグの終わり（> の次）。引用符の中の > は無視する。閉じていなければ -1 */
function tagEnd(html: string, from: number): number {
  let quote = ''
  for (let i = from; i < html.length; i++) {
    const c = html[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i + 1
  }
  return -1
}

function attributes(tag: string): Map<string, string> {
  const out = new Map<string, string>()
  // 名前の長さに上限を付け、細工された長いタグでも処理時間が膨らまないようにする
  for (const m of tag.matchAll(/([^\s"'<>/=]{1,64})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const key = m[1].toLowerCase()
    if (!out.has(key)) out.set(key, m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

/** meta・title・JSON-LD だけを、先頭から1回なめて集める */
function scan(html: string) {
  const metas = new Map<string, string>()
  const jsonLd: string[] = []
  let title: string | null = null
  // 位置がずれないよう、長さの変わらない ASCII だけを小文字にする
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase())

  let pos = 0
  while ((pos = lower.indexOf('<', pos)) !== -1) {
    if (lower.startsWith('<!--', pos)) {
      const end = lower.indexOf('-->', pos + 4)
      if (end === -1) break
      pos = end + 3
      continue
    }
    const name = /^<(meta|title|script|style|noscript|template|svg)(?=[\s>/])/.exec(
      lower.slice(pos, pos + 12),
    )?.[1]
    if (!name) {
      pos++
      continue
    }
    const end = tagEnd(html, pos)
    if (end === -1) break
    const attrs = attributes(html.slice(pos, Math.min(end, pos + 10000)))
    pos = end
    if (name === 'meta') {
      const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase()
      const content = attrs.get('content')
      // 同じ名前が複数あるときは先頭を使う（og:image は先頭が代表画像）
      if (key && content?.trim() && !metas.has(key)) metas.set(key, content)
      continue
    }
    // 残りは中身をタグとして読まないもの。閉じタグまで飛ばす
    const close = lower.indexOf(`</${name}`, pos)
    if (close === -1) break
    if (name === 'title') title ??= html.slice(pos, close)
    if (name === 'script' && /^\s*application\/ld\+json/i.test(attrs.get('type') ?? '')) {
      jsonLd.push(html.slice(pos, close))
    }
    pos = close
  }
  return { metas, jsonLd, title }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])

function parseJson(raw: string): unknown {
  const text = raw
    .trim()
    .replace(/^(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/|<!\[CDATA\[)/, '')
    .replace(/(?:-->|\/\*\s*\]\]>\s*\*\/|\]\]>)$/, '')
    .trim()
    .replace(/;$/, '')
  try {
    return JSON.parse(text)
  } catch {
    try {
      // 文字列の中に生の改行やタブがあるだけの、よくある不正なJSONを救う
      return JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' ')) // oxlint-disable-line no-control-regex
    } catch {
      return null
    }
  }
}

/** @graph や入れ子の中から、Product（なければ ProductGroup）を探す */
function findProduct(roots: unknown[]): Obj | null {
  let group: Obj | null = null
  const queue = roots.map((node) => ({ node, depth: 0 }))
  for (let i = 0; i < queue.length && i < 5000; i++) {
    const { node, depth } = queue[i]
    if (depth > 6) continue
    if (Array.isArray(node)) {
      for (const n of node) queue.push({ node: n, depth: depth + 1 })
    } else if (isObj(node)) {
      const types = list(node['@type']).map((t) => String(t).replace(/^.*[/#:]/, ''))
      if (types.includes('Product')) return node
      if (types.includes('ProductGroup')) group ??= node
      // 関連商品を拾わないよう、ページの主題につながるキーだけをたどる
      for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage']) {
        if (node[key]) queue.push({ node: node[key], depth: depth + 1 })
      }
    }
  }
  return group
}

/** 「¥15,400」「15400.00」→ 15400。読めなければ null */
export function parsePrice(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null
  if (typeof v !== 'string') return null
  const s = v.slice(0, 100).normalize('NFKC').replace(/,/g, '')
  const m = /\d+(?:\.\d+)?/.exec(s)
  return m ? Number(m[0]) : null
}

function findOffer(product: Obj): { price: number | null; currency: string | null } {
  const variants = list(product.hasVariant).filter(isObj)
  const offers = [product, ...variants].flatMap((p) => list(p.offers)).filter(isObj)
  for (const offer of offers) {
    const specs = list(offer.priceSpecification).filter(isObj)
    for (const o of [offer, ...specs]) {
      const price = parsePrice(o.price ?? o.lowPrice)
      if (price !== null) {
        return { price, currency: clean(o.priceCurrency ?? offer.priceCurrency, 3) }
      }
    }
    // AggregateOffer の中に個別の offers がある形
    for (const o of list(offer.offers).filter(isObj)) {
      const price = parsePrice(o.price)
      if (price !== null) return { price, currency: clean(o.priceCurrency, 3) }
    }
  }
  return { price: null, currency: null }
}

/** 文字列・オブジェクト・配列のどの形でも、最初の値を返す */
function firstText(v: unknown, keys: string[]): string | null {
  for (const x of list(v)) {
    if (typeof x === 'string' && x.trim()) return x
    if (isObj(x)) {
      for (const key of keys) {
        const found = firstText(x[key], keys)
        if (found) return found
      }
    }
  }
  return null
}

/** 絶対URLにする。公開ページは https なので、http の画像も https として扱う */
function imageUrl(v: string | null, base: string): string | null {
  const s = v && decodeEntities(v).trim()
  if (!s || s.length > 2000) return null
  try {
    const u = new URL(s, base)
    if (u.protocol === 'http:') u.protocol = 'https:'
    return u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

/** 「商品名 | サイト名」からサイト名を外す */
function trimSite(title: string | null, site: string | null): string | null {
  if (!title || !site) return title
  for (const sep of ['|', '｜', '-', '–', '—', ':', '：', '/']) {
    const at = title.lastIndexOf(sep)
    if (at > 0 && title.slice(at + 1).trim() === site) return title.slice(0, at).trim() || title
  }
  return title
}

export function extractProduct(html: string, pageUrl: string): Product {
  const { metas, jsonLd, title } = scan(html)
  const meta = (...keys: string[]) => keys.map((k) => metas.get(k)).find(Boolean) ?? null
  const product = findProduct(jsonLd.map(parseJson)) ?? {}

  const site_name = clean(meta('og:site_name', 'application-name'), 100)
  const pageTitle = clean(meta('og:title')) ?? clean(meta('twitter:title')) ?? clean(title)
  const offer = findOffer(product)
  if (offer.price === null) {
    offer.price = parsePrice(meta('product:price:amount', 'og:price:amount'))
    offer.currency = clean(meta('product:price:currency', 'og:price:currency'), 3)
  }
  const images = [
    firstText(product.image, ['url', 'contentUrl', '@id']),
    meta('og:image:secure_url', 'og:image', 'og:image:url'),
    meta('twitter:image', 'twitter:image:src'),
  ]
  return {
    name: clean(firstText(product.name, ['@value'])) ?? trimSite(pageTitle, site_name),
    brand:
      clean(firstText(product.brand, ['name', '@value']), 100) ??
      clean(meta('product:brand', 'og:brand'), 100),
    image_url: images.map((v) => imageUrl(v, pageUrl)).find(Boolean) ?? null,
    price: offer.price,
    currency: offer.currency?.toUpperCase() ?? null,
    site_name,
  }
}

/** 文字コード。ヘッダー → meta の順に見て、分からなければ UTF-8 とする */
export function detectCharset(contentType: string, head: string): string {
  const found =
    /charset\s*=\s*["']?\s*([\w-]+)/i.exec(contentType) ??
    /<meta[^>]{0,200}?charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)
  return found?.[1].toLowerCase() ?? 'utf-8'
}

export function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(detectCharset(contentType, head))
  } catch {
    decoder = new TextDecoder()
  }
  return decoder.decode(bytes)
}
