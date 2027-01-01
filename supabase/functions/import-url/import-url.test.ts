import { describe, expect, it, vi } from 'vitest'
import { decodeHtml, extractProduct, parsePrice } from './extract.ts'
import { checkAddresses, checkUrl, isPublicIp } from './guard.ts'
import { handle, LIMITS, type Deps } from './handler.ts'

const PAGE = 'https://shop.example.jp/items/1'
const ld = (v: unknown) => `<script type="application/ld+json">${JSON.stringify(v)}</script>`

describe('extractProduct', () => {
  it('JSON-LD の Product を優先する', () => {
    const html = `<html><head><title>別の題</title>
      <meta property="og:title" content="OGの題"><meta property="og:site_name" content="SHOP">
      ${ld({
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'BreadcrumbList', itemListElement: [{ item: { '@type': 'Product', name: '違う' } }] },
          {
            '@type': ['Product'],
            name: 'オックスフォード&amp;シャツ',
            brand: { '@type': 'Brand', name: 'ACME' },
            image: [{ '@type': 'ImageObject', url: '/img/1.jpg' }, 'https://x.jp/2.jpg'],
            offers: [{ '@type': 'Offer', price: '15,400', priceCurrency: 'jpy' }],
          },
        ],
      })}</head></html>`
    expect(extractProduct(html, PAGE)).toEqual({
      name: 'オックスフォード&シャツ',
      brand: 'ACME',
      image_url: 'https://shop.example.jp/img/1.jpg',
      price: 15400,
      currency: 'JPY',
      site_name: 'SHOP',
    })
  })
  it('価格の書き方の違いと ProductGroup に対応する', () => {
    const price = (offers: unknown) => extractProduct(ld({ '@type': 'Product', offers }), PAGE).price
    expect(price({ '@type': 'AggregateOffer', lowPrice: 1000, highPrice: 2000 })).toBe(1000)
    expect(price({ priceSpecification: [{ price: 300 }] })).toBe(300)
    expect(price({ '@type': 'AggregateOffer', offers: [{ price: '50' }] })).toBe(50)
    const group = { '@type': 'http://schema.org/ProductGroup', name: 'G', hasVariant: [{ offers: { price: 9 } }] }
    expect(extractProduct(ld(group), PAGE)).toMatchObject({ name: 'G', price: 9 })
    expect(parsePrice('¥１５,４００（税込）')).toBe(15400)
    expect(parsePrice('お問い合わせ')).toBeNull()
  })
  it('OG・twitter・title の順に補い、題からサイト名を外す', () => {
    const og = `<meta content='パンツ "黒" > 新作 | SHOP' property='og:title'>
      <meta property=og:site_name content=SHOP><meta property="og:image" content="http://i.jp/a.jpg?x=1&amp;y=2">
      <meta property="product:price:amount" content="1980"><meta property="product:price:currency" content="JPY">`
    expect(extractProduct(og, PAGE)).toMatchObject({
      name: 'パンツ "黒" > 新作', image_url: 'https://i.jp/a.jpg?x=1&y=2', price: 1980, currency: 'JPY',
    })
    const tw = '<title>t</title><meta name="twitter:title" content="TW"><meta name="twitter:image" content="/t.png">'
    expect(extractProduct(tw, PAGE)).toMatchObject({ name: 'TW', image_url: 'https://shop.example.jp/t.png' })
    expect(extractProduct('<TITLE>\n 靴 &#x2F; 白 </TITLE>', PAGE).name).toBe('靴 / 白')
  })
  it('壊れたJSON・コメント・スクリプトの中身に惑わされない', () => {
    const html = `<!-- <meta property="og:title" content="コメント"> -->
      <script>var a = '<meta property="og:title" content="スクリプト">'</script>
      <script type="application/ld+json">{ broken</script>
      <script type="application/ld+json">{"@type":"Product","name":"改行
あり"}</script>`
    expect(extractProduct(html, PAGE).name).toBe('改行 あり')
  })
  it('画像は http(s) だけにする', () => {
    for (const url of ['javascript:alert(1)', 'data:image/png;base64,xx']) {
      expect(extractProduct(`<meta property="og:image" content="${url}">`, PAGE).image_url).toBeNull()
    }
  })
  it('細工された大きな入力でも、すぐに終わる', () => {
    const size = LIMITS.maxBytes
    const start = performance.now()
    for (const part of ['<meta ', '<meta "', '<script>', '<title', '<!--', `<meta ${'a'.repeat(9000)}>`, '<meta a  =']) {
      extractProduct(part.repeat(Math.ceil(size / part.length)), PAGE)
    }
    expect(performance.now() - start).toBeLessThan(3000)
  })
  it('文字コードをヘッダーか meta から判断する', () => {
    const sjis = new Uint8Array([0x8c, 0x43]) // 「靴」
    expect(decodeHtml(sjis, 'text/html; charset=Shift_JIS')).toBe('靴')
    const meta = new TextEncoder().encode('<meta charset="shift_jis">')
    expect(decodeHtml(new Uint8Array([...meta, ...sjis]), 'text/html')).toContain('靴')
    expect(decodeHtml(new TextEncoder().encode('靴'), 'text/html; charset=unknown-x')).toBe('靴')
  })
})

describe('guard', () => {
  it('https の公開ホストだけを通す', () => {
    expect(checkUrl('https://shop.example.jp/a?b=1#c').href).toBe('https://shop.example.jp/a?b=1')
    for (const bad of [
      'http://shop.jp/', 'ftp://shop.jp/', 'file:///etc/passwd', 'not a url', '',
      'https://localhost/', 'https://localhost./', 'https://a.localhost/', 'https://intranet/',
      'https://db.internal/', 'https://metadata.google.internal/', 'https://printer.local/',
      'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://169.254.169.254/',
      'https://8.8.8.8/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/',
      'https://user:pass@shop.jp/', 'https://shop.jp:8443/', 'https://127.0.0.1./',
    ]) {
      expect(() => checkUrl(bad), bad).toThrow()
    }
  })
  it('公開アドレスだけを true にする', () => {
    for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700::1111', '2404:6800:4004::200e']) {
      expect(isPublicIp(ip), ip).toBe(true)
    }
    for (const ip of [
      '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
      '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:8.8.8.8',
      '::ffff:a00:1', 'fe80::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '64:ff9b::a00:1', '2002:a00:1::',
      '2001::1', '2001:db8::1', 'fe80::1%eth0', 'garbage', '1.2.3', '1:2', '1::2::3', '',
    ]) {
      expect(isPublicIp(ip), ip).toBe(false)
    }
  })
  it('1つでも内部アドレスが混ざれば拒否する', () => {
    expect(() => checkAddresses(['8.8.8.8', '10.0.0.1'])).toThrow()
    expect(() => checkAddresses([])).toThrow()
    expect(() => checkAddresses(['8.8.8.8'])).not.toThrow()
  })
})

describe('handle', () => {
  const html = (body: string, init: ResponseInit = {}) =>
    new Response(body, { headers: { 'content-type': 'text/html' }, ...init })
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })

  function setup(over: Partial<Deps> = {}) {
    const deps = {
      fetchPage: vi.fn<Deps['fetchPage']>(async () => html('<title>靴</title>')),
      resolve: vi.fn<Deps['resolve']>(async () => ['8.8.8.8']),
      verifyUser: vi.fn<Deps['verifyUser']>(async () => true),
      ...over,
    }
    const call = async (url: unknown = 'https://shop.jp/1', headers: Record<string, string> = {}, ms?: number) => {
      const res = await handle(
        new Request('https://fn.test/', {
          method: 'POST',
          headers: { authorization: 'Bearer t', origin: 'https://ka1se1.github.io', ...headers },
          body: JSON.stringify({ url }),
        }),
        deps,
        ms,
      )
      const body = await res.json()
      return { status: res.status, code: body.error?.code, product: body.product, headers: res.headers }
    }
    return { deps, call }
  }

  it('読み取った内容を返す', async () => {
    const r = await setup().call()
    expect(r).toMatchObject({ status: 200, product: { url: 'https://shop.jp/1', name: '靴' } })
    expect(r.headers.get('access-control-allow-origin')).toBe('https://ka1se1.github.io')
  })
  it('ログインしていなければ、取得せずに断る', async () => {
    const { deps, call } = setup({ verifyUser: async () => false })
    expect(await call()).toMatchObject({ status: 401, code: 'unauthorized' })
    expect(await call(undefined, { authorization: '' })).toMatchObject({ status: 401 })
    expect(deps.fetchPage).not.toHaveBeenCalled()
  })
  it('許可していないサイトからは使えない', async () => {
    const { deps, call } = setup()
    for (const origin of ['https://evil.test', 'https://ka1se1.github.io.evil.test', 'null']) {
      const r = await call(undefined, { origin })
      expect(r.status).toBe(403)
      expect(r.headers.get('access-control-allow-origin')).toBeNull()
    }
    expect(deps.verifyUser).not.toHaveBeenCalled()
    const preflight = await handle(
      new Request('https://fn.test/', { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } }),
      deps,
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })
  it('転送先も毎回検査し、3回まで追う', async () => {
    const inner = setup({ fetchPage: vi.fn(async () => redirect('https://169.254.169.254/latest/')) })
    expect(await inner.call()).toMatchObject({ code: 'blocked_url' })
    expect(inner.deps.fetchPage).toHaveBeenCalledTimes(1)
    const down = setup({ fetchPage: async () => redirect('http://shop.jp/') })
    expect(await down.call()).toMatchObject({ code: 'not_https' })

    const rebind = setup({
      fetchPage: vi.fn(async () => redirect('https://b.jp/')),
      resolve: async (host) => [host === 'b.jp' ? '10.0.0.1' : '8.8.8.8'],
    })
    expect(await rebind.call()).toMatchObject({ code: 'blocked_url' })
    expect(rebind.deps.fetchPage).toHaveBeenCalledTimes(1)

    const loop = setup({ fetchPage: vi.fn(async (u) => redirect(`/${u.pathname.length}x`)) })
    expect(await loop.call()).toMatchObject({ code: 'too_many_redirects' })
    expect(loop.deps.fetchPage).toHaveBeenCalledTimes(1 + LIMITS.maxRedirects)
  })
  it('名前解決を確認できないときは、取得しない', async () => {
    const { deps, call } = setup({ resolve: async () => { throw new Error('dns') } })
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    expect(await call()).toMatchObject({ status: 502, code: 'fetch_failed' })
    expect(deps.fetchPage).not.toHaveBeenCalled()
  })
  it('HTML以外・サイト側の拒否・情報なしを区別する', async () => {
    const code = async (res: Response) => (await setup({ fetchPage: async () => res }).call()).code
    expect(await code(Response.json({}))).toBe('not_html')
    expect(await code(html('', { status: 403 }))).toBe('refused')
    expect(await code(html('', { status: 404 }))).toBe('not_found')
    expect(await code(html('<p>なし</p>'))).toBe('no_product')
    expect((await setup().call(123)).code).toBe('invalid_url')
  })
  it('上限で読むのをやめ、そこまでの内容を使う', async () => {
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        const chunk = new Uint8Array(100_000).fill(32)
        if (sent === 0) chunk.set(new TextEncoder().encode('<title>big</title>'))
        sent += chunk.length
        c.enqueue(chunk)
      },
    })
    const res = new Response(body, { headers: { 'content-type': 'text/html' } })
    expect((await setup({ fetchPage: async () => res }).call()).product.name).toBe('big')
    expect(sent).toBeLessThan(LIMITS.maxBytes + 300_000)
  })
  it('時間切れで打ち切る', async () => {
    const { call } = setup({ fetchPage: () => new Promise(() => {}) })
    expect(await call(undefined, {}, 20)).toMatchObject({ status: 504, code: 'timeout' })
  })
})
